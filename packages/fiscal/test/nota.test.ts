import { describe, expect, it } from "vitest";
import {
  NOME_HOMOLOGACAO,
  TEXTO_HOMOLOGACAO,
  assinarXml,
  assinaturaConfere,
  autorizar,
  certificadoDeTeste,
  chaveValida,
  envelope,
  gerarNota,
  lerPfx,
  statusServico,
  urlServico,
  modeloDoCorpo,
  URLS_NFCE,
  valorTag,
  type DadosNota,
  type Transporte,
} from "../src/index.js";

const pfx = certificadoDeTeste();
const cert = lerPfx(pfx, "teste");

const emitente: DadosNota["emitente"] = {
  cnpj: "65.505.647/0001-10",
  razao: "Padaria São João & Filhos Ltda",
  fantasia: "Padaria São João",
  ie: "10.123.456-7",
  regime: "simples",
  endereco: { logradouro: "Av. Rio Grande do Sul", numero: "343", complemento: "Sala 03", bairro: "Setor Campinas", cMun: "5208707", municipio: "Goiânia", uf: "GO", cep: "74.520-070", fone: "(62) 98418-1172" },
};
const refri = { codigo: "7894900011517", descricao: "Refrigerante <lata> 350ml", gtin: "7894900011517", unidade: "un", entrada: { ncm: "22021000", cest: "0300700", origem: 0, quantidade: 2000, valor_unitario: 550, perfil: { icms: "st_anterior" as const, pis_cofins: "monofasico" as const } } };
const pao = { codigo: "P01", descricao: "Pão francês", unidade: "kg", entrada: { ncm: "19052090", origem: 0, quantidade: 350, valor_unitario: 1690, perfil: { icms: "tributado" as const, aliq_icms_bp: 1900, pis_cofins: "tributado" as const } } };

const nfce = (extra: Partial<DadosNota> = {}): DadosNota => ({
  ambiente: 2,
  modelo: 65,
  serie: 1,
  numero: 42,
  cNF: 12345678,
  dhEmi: "2026-11-26T16:50:00-03:00",
  emitente,
  itens: [refri, pao],
  pagamentos: [{ tPag: "01", valor: 2000 }],
  ...extra,
});

describe("certificado", () => {
  it("abre o pfx e acha o CNPJ do titular", () => {
    expect(cert.cnpj).toBe("65505647000110");
    expect(cert.certBase64.length).toBeGreaterThan(100);
    expect(() => lerPfx(pfx, "errada")).toThrow(/senha errada/);
  });
});

describe("XML da NFC-e", () => {
  const n = gerarNota(nfce());
  it("monta chave, totais e troco", () => {
    expect(chaveValida(n.chave)).toBe(true);
    expect(n.chave.slice(20, 22)).toBe("65");
    // 2 x 5,50 + 0,350 x 16,90 = 11,00 + 5,92 (5,915 arredonda para cima) = 16,92
    expect(n.calculo.totais.vNF).toBe(1692);
    expect(n.troco).toBe(308);
    expect(n.xml).toContain(`<infNFe Id="NFe${n.chave}" versao="4.00">`);
    expect(n.xml).toContain("<vNF>16.92</vNF>");
    expect(n.xml).toContain("<vTroco>3.08</vTroco>");
  });

  it("segue o leiaute: homologação no 1º item, escape, acento fora, CSOSN, GTIN", () => {
    expect(valorTag(n.xml, "xProd")).toBe(TEXTO_HOMOLOGACAO);
    expect(n.xml).toContain("<xProd>Pao frances</xProd>");
    expect(n.xml).toContain("<xNome>Padaria Sao Joao &amp; Filhos Ltda</xNome>");
    expect(n.xml).toContain("<ICMSSN500><orig>0</orig><CSOSN>500</CSOSN></ICMSSN500>");
    expect(n.xml).toContain("<ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102>");
    expect(n.xml).toContain("<PISNT><CST>04</CST></PISNT>");
    expect(n.xml).toContain("<cEAN>SEM GTIN</cEAN>");
    expect(n.xml).toContain("<qCom>0.3500</qCom><vUnCom>16.90</vUnCom><vProd>5.92</vProd>");
    expect(n.xml).toContain("<tpImp>4</tpImp>");
    expect(n.xml).toContain("<indPres>1</indPres><indIntermed>0</indIntermed>");
    expect(n.xml).toContain("<IE>101234567</IE><CRT>1</CRT>");
    expect(n.xml).not.toMatch(/>\s+</);
    // ordem do ide
    const ide = valorTag(n.xml, "ide")!;
    const ordem = ["cUF", "cNF", "natOp", "mod", "serie", "nNF", "dhEmi", "tpNF", "idDest", "cMunFG", "tpImp", "tpEmis", "cDV", "tpAmb", "finNFe", "indFinal", "indPres"];
    expect(ordem.map((t) => ide.indexOf(`<${t}>`))).toEqual([...ordem.map((t) => ide.indexOf(`<${t}>`))].sort((a, b) => a - b));
  });

  it("cartão e Pix levam o grupo card; pagamento curto é recusado", () => {
    expect(gerarNota(nfce({ pagamentos: [{ tPag: "17", valor: 1692 }] })).xml).toContain("<tPag>17</tPag><vPag>16.92</vPag><card><tpIntegra>2</tpIntegra></card>");
    expect(() => gerarNota(nfce({ pagamentos: [{ tPag: "01", valor: 100 }] }))).toThrow(/não cobrem/);
  });

  it("contingência offline exige justificativa e marca tpEmis 9 na chave", () => {
    expect(() => gerarNota(nfce({ tpEmis: 9 }))).toThrow(/justificativa/);
    const c = gerarNota(nfce({ tpEmis: 9, contingencia: { dhCont: "2026-11-26T16:49:00-03:00", xJust: "Sem internet na loja no momento da venda" } }));
    expect(c.chave[34]).toBe("9");
    expect(c.xml).toContain("<dhCont>2026-11-26T16:49:00-03:00</dhCont><xJust>Sem internet na loja no momento da venda</xJust>");
  });

  it("NFC-e não sai para fora do estado e NF-e exige destinatário", () => {
    expect(() => gerarNota(nfce({ destino: "interestadual" }))).toThrow(/dentro do estado/);
    expect(() => gerarNota(nfce({ modelo: 55 }))).toThrow(/destinatário/);
  });
});

describe("XML da NF-e", () => {
  it("leva destinatário com texto de homologação, dhSaiEnt e regime normal", () => {
    const n = gerarNota(
      nfce({
        modelo: 55,
        emitente: { ...emitente, regime: "presumido" },
        destinatario: { cnpj: "11222333000181", nome: "Mercado Bom Preço", indIEDest: 9, endereco: emitente.endereco },
        itens: [pao],
        pagamentos: [{ tPag: "15", valor: 592 }],
        respTec: { cnpj: "65505647000110", contato: "Lucas", email: "contato@rangeltech.net", fone: "62984181172" },
      }),
    );
    expect(n.xml).toContain(`<dest><CNPJ>11222333000181</CNPJ><xNome>${NOME_HOMOLOGACAO}</xNome><enderDest>`);
    expect(n.xml).toContain("<dhSaiEnt>");
    expect(n.xml).toContain("<ICMS00><orig>0</orig><CST>00</CST><modBC>3</modBC><vBC>5.92</vBC><pICMS>19.00</pICMS><vICMS>1.12</vICMS></ICMS00>");
    expect(n.xml).toContain("<PISAliq><CST>01</CST>");
    expect(n.xml).toContain("<infRespTec><CNPJ>65505647000110</CNPJ>");
    expect(n.xml).toContain("<tpImp>1</tpImp>");
  });
});

describe("assinatura", () => {
  it("assina o infNFe e a assinatura confere; alterar o XML quebra", () => {
    const { xml } = gerarNota(nfce());
    const ass = assinarXml(xml, "infNFe", cert);
    expect(ass).toMatch(/<\/infNFe><Signature xmlns="http:\/\/www.w3.org\/2000\/09\/xmldsig#">/);
    expect(ass).toContain('<Reference URI="#NFe');
    expect(ass).toContain(`<X509Certificate>${cert.certBase64}</X509Certificate>`);
    expect(assinaturaConfere(ass)).toBe(true);
    expect(assinaturaConfere(ass.replace("<vNF>16.92</vNF>", "<vNF>1.00</vNF>"))).toBe(false);
  });
});

describe("SEFAZ (transporte falso)", () => {
  it("endereços e envelope", () => {
    expect(urlServico("GO", 2, "NFeStatusServico4")).toBe("https://homolog.sefaz.go.gov.br/nfe/services/NFeStatusServico4");
    expect(urlServico("TO", 2, "NFeAutorizacao4")).toContain("svrs.rs.gov.br");
    expect(envelope("NFeStatusServico4", "<x/>")).toContain('<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4"><x/></nfeDadosMsg>');
  });

  it("status e autorização leem a resposta", async () => {
    const pedidos: string[] = [];
    const falso = (resp: string): Transporte => async (url, soap) => (pedidos.push(url + " " + soap), resp);
    const s = await statusServico({ uf: "GO", ambiente: 2, cert, transporte: falso("<soap:Envelope><retConsStatServ><cStat>107</cStat><xMotivo>Servico em Operacao</xMotivo></retConsStatServ></soap:Envelope>") });
    expect(s).toMatchObject({ cStat: "107", xMotivo: "Servico em Operacao" });
    expect(pedidos[0]).toContain("<tpAmb>2</tpAmb><cUF>52</cUF><xServ>STATUS</xServ>");

    const { xml, chave } = gerarNota(nfce());
    const ass = assinarXml(xml, "infNFe", cert);
    const prot = `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><nProt>152260000000001</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>`;
    const a = await autorizar({ uf: "GO", ambiente: 2, cert, transporte: falso(`<Envelope><retEnviNFe><cStat>104</cStat><xMotivo>Lote processado</xMotivo>${prot}</retEnviNFe></Envelope>`) }, ass, 1);
    expect(a).toMatchObject({ autorizada: true, cStat: "100", protocolo: "152260000000001" });
    expect(a.nfeProc).toContain("<nfeProc");
    expect(a.nfeProc).toContain(prot);
    expect(pedidos[1]).toContain("<idLote>1</idLote><indSinc>1</indSinc><NFe");

    const rej = await autorizar({ uf: "GO", ambiente: 2, cert, transporte: falso("<Envelope><retEnviNFe><cStat>225</cStat><xMotivo>Rejeicao: Falha no Schema XML</xMotivo></retEnviNFe></Envelope>") }, ass, 2);
    expect(rej).toMatchObject({ autorizada: false, cStat: "225", nfeProc: null });
  });
});

describe("dados do DANFCE", () => {
  it("lê do XML autorizado o que o cupom imprime", async () => {
    const { dadosDanfce, inserirSupl, montarQrCode } = await import("../src/index.js");
    const { xml, chave } = gerarNota(nfce({ destinatario: { cpf: "52998224725" } }));
    const ass = inserirSupl(assinarXml(xml, "infNFe", cert), montarQrCode({ uf: "GO", ambiente: 2, chave, csc: { id: "1", token: "X".repeat(32) } }));
    const proc = `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${ass}<protNFe versao="4.00"><infProt><nProt>152260000000123</nProt><dhRecbto>2026-11-26T16:50:03-03:00</dhRecbto><cStat>100</cStat></infProt></protNFe></nfeProc>`;
    const d = dadosDanfce(proc);
    expect(d).toMatchObject({ chave, numero: 42, serie: 1, vNF: 1692, troco: 308, protocolo: "152260000000123", consumidor: "52998224725", homologacao: true, contingencia: false, urlChave: "www.sefaz.go.gov.br/nfce/consulta" });
    expect(d.emitente).toMatchObject({ razao: "Padaria Sao Joao & Filhos Ltda", cnpj: "65505647000110", ie: "101234567" });
    expect(d.emitente.endereco).toBe("Av. Rio Grande do Sul, 343 Sala 03, Setor Campinas, Goiania - GO");
    expect(d.itens[1]).toMatchObject({ codigo: "P01", descricao: "Pao frances", quantidade: "0,35", unidade: "KG", unitario: 1690, total: 592 });
    expect(d.pagamentos).toEqual([{ tPag: "01", valor: 2000 }]);
    expect(d.qrCode).toMatch(/^https:\/\/nfewebhomolog.*\?p=\d{44}\|2\|2\|1\|[0-9A-F]{40}$/);
  });
});

describe("resposta da SEFAZ em Latin-1", () => {
  it("decodifica acento certo nos dois casos", async () => {
    const { decodificarResposta } = await import("../src/index.js");
    const txt = "<xMotivo>Rejeição: Erro não catalogado</xMotivo>";
    expect(decodificarResposta(Buffer.from(txt, "latin1"), "application/soap+xml")).toBe(txt);
    expect(decodificarResposta(Buffer.from(txt, "latin1"), "text/xml; charset=ISO-8859-1")).toBe(txt);
    expect(decodificarResposta(Buffer.from(txt, "utf8"), "application/soap+xml; charset=utf-8")).toBe(txt);
  });
});

describe("XML com IBS/CBS", () => {
  it("grupo IBSCBS no item depois do COFINS e IBSCBSTot depois do ICMSTot", async () => {
    const { aliquotasReforma } = await import("../src/index.js");
    const n = gerarNota(nfce({ modelo: 55, emitente: { ...emitente, regime: "presumido" }, destinatario: { cnpj: "11222333000181", nome: "x", indIEDest: 9, endereco: emitente.endereco }, itens: [pao], pagamentos: [{ tPag: "15", valor: 592 }], reforma: aliquotasReforma(2026) }));
    expect(n.xml).toMatch(/<\/COFINS><IBSCBS><CST>000<\/CST><cClassTrib>000001<\/cClassTrib><gIBSCBS><vBC>[\d.]+<\/vBC><gIBSUF><pIBSUF>0\.1000<\/pIBSUF>/);
    expect(n.xml).toMatch(/<\/ICMSTot><IBSCBSTot><vBCIBSCBS>/);
    // Simples: sem grupo em 2026
    expect(gerarNota(nfce({ reforma: aliquotasReforma(2026) })).xml).not.toContain("IBSCBS");
  });

  it("tpRegimeIBSCBS (NT 2026.005): Simples optante destaca IBS/CBS; combinações erradas barradas", async () => {
    const { aliquotasReforma, ibscbsRegular } = await import("../src/index.js");
    const r = aliquotasReforma(2026);
    const x = gerarNota(nfce({ emitente: { ...emitente, tpRegimeIBSCBS: 1 }, reforma: r })).xml;
    expect(x).toMatch(/<CRT>1<\/CRT><tpRegimeIBSCBS>1<\/tpRegimeIBSCBS><\/emit>/);
    expect(x).toContain("<IBSCBS><CST>000</CST>");
    // regime normal com opção pendente pelo Simples, sem regime regular: não destaca
    const p = gerarNota(nfce({ emitente: { ...emitente, regime: "presumido", tpRegimeIBSCBS: 2 }, reforma: r })).xml;
    expect(p).toContain("<tpRegimeIBSCBS>2</tpRegimeIBSCBS>");
    expect(p).not.toContain("<IBSCBS>");
    expect(ibscbsRegular("presumido", 4)).toBe(true);
    expect(ibscbsRegular("real", null)).toBe(true);
    expect(() => gerarNota(nfce({ emitente: { ...emitente, regime: "mei", tpRegimeIBSCBS: 1 } }))).toThrow(/MEI não pode/);
    expect(() => gerarNota(nfce({ emitente: { ...emitente, tpRegimeIBSCBS: 3 } }))).toThrow(/regime normal/);
  });
});

describe("cBenef (GO exige no CST com benefício)", () => {
  const arroz = (cbenef?: string) => ({ codigo: "ARZ", descricao: "Arroz 5kg", unidade: "un", entrada: { ncm: "10063021", origem: 0, quantidade: 1000, valor_unitario: 2500, perfil: { icms: "reducao" as const, aliq_icms_bp: 1900, reducao_bc_bp: 6316, pis_cofins: "aliquota_zero" as const, ...(cbenef ? { cbenef } : {}) } } });
  const real = { ...emitente, regime: "real" as const };
  it("sem o código: recusa antes de transmitir, dizendo o produto e onde informar", () => {
    expect(() => gerarNota(nfce({ emitente: real, itens: [arroz()], pagamentos: [{ tPag: "01", valor: 2500 }] }))).toThrow(/Arroz 5kg.*CST 20.*cBenef/);
  });
  it("com o código: vai no <prod> logo depois do CEST/NCM", () => {
    const { xml } = gerarNota(nfce({ emitente: real, itens: [arroz("GO821005")], pagamentos: [{ tPag: "01", valor: 2500 }] }));
    expect(xml).toContain("<NCM>10063021</NCM><cBenef>GO821005</cBenef><CFOP>");
  });
  it("Simples (CSOSN) não exige", () => {
    expect(() => gerarNota(nfce({ itens: [arroz()], pagamentos: [{ tPag: "01", valor: 2500 }] }))).not.toThrow();
  });
});

describe("medicamento (farmácia): grupos rastro e med", () => {
  const amox = { codigo: "AMX", descricao: "Amoxicilina 500 mg 21 capsulas", unidade: "un", entrada: { ncm: "30041019", origem: 0, quantidade: 2000, valor_unitario: 2890, perfil: { icms: "tributado" as const, aliq_icms_bp: 1900, pis_cofins: "tributado" as const } }, medicamento: { registro: "1234567890123", pmc: 3290 }, lotes: [{ lote: "AX2401", quantidade: 1000, fabricacao: "2025-01-10", validade: "2026-12-20" }, { lote: "AX2405", quantidade: 1000, fabricacao: "2025-05-02", validade: "2027-09-01" }] };
  it("lote, fabricação e validade de cada lote e o registro ANVISA com o PMC, depois de indTot", () => {
    const { xml } = gerarNota(nfce({ itens: [amox], pagamentos: [{ tPag: "17", valor: 5780 }] }));
    expect(xml).toContain("<indTot>1</indTot><rastro><nLote>AX2401</nLote><qLote>1.000</qLote><dFab>2025-01-10</dFab><dVal>2026-12-20</dVal></rastro><rastro><nLote>AX2405</nLote>");
    expect(xml).toContain("</rastro><med><cProdANVISA>1234567890123</cProdANVISA><vPMC>32.90</vPMC></med></prod>");
  });
  it("sem registro na ANVISA sai ISENTO com o motivo; sem PMC usa o preço de venda", () => {
    const { xml } = gerarNota(nfce({ itens: [{ ...amox, medicamento: { registro: null, pmc: null }, lotes: null }], pagamentos: [{ tPag: "17", valor: 5780 }] }));
    expect(xml).toContain("<indTot>1</indTot><med><cProdANVISA>ISENTO</cProdANVISA><xMotivoIsencao>");
    expect(xml).toContain("<vPMC>28.90</vPMC></med>");
  });
});

describe("atendimento nacional: endereço da SEFAZ de cada estado", () => {
  const UFS = ["AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO"];
  const SERV = ["NFeStatusServico4", "NFeAutorizacao4", "NFeRetAutorizacao4", "NFeConsultaProtocolo4", "NFeRecepcaoEvento4", "NFeInutilizacao4"] as const;
  it("os 27 estados têm todos os serviços de NF-e e NFC-e nos dois ambientes, e QR Code da NFC-e", () => {
    for (const uf of UFS)
      for (const mod of [55, 65] as const)
        for (const amb of [1, 2] as const) for (const s of SERV) expect(urlServico(uf, amb, s, mod)).toMatch(/^https:\/\//);
    for (const uf of UFS) expect(URLS_NFCE[uf]?.producao.qr, uf).toMatch(/^https?:\/\//);
  });
  it("cada estado vai para o autorizador certo", () => {
    expect(urlServico("GO", 1, "NFeAutorizacao4", 65)).toBe("https://nfe.sefaz.go.gov.br/nfe/services/NFeAutorizacao4");
    expect(urlServico("SP", 1, "NFeAutorizacao4", 65)).toBe("https://nfce.fazenda.sp.gov.br/ws/NFeAutorizacao4.asmx");
    expect(urlServico("SP", 1, "NFeAutorizacao4", 55)).toContain("nfe.fazenda.sp.gov.br");
    expect(urlServico("MG", 1, "NFeAutorizacao4", 55)).toContain("fazenda.mg.gov.br");
    expect(urlServico("MA", 1, "NFeAutorizacao4", 55)).toContain("sefazvirtual.fazenda.gov.br"); // SVAN
    expect(urlServico("SC", 1, "NFeAutorizacao4", 65)).toContain("svrs.rs.gov.br");
    expect(urlServico("BA", 1, "NFeAutorizacao4", 55)).toContain("sefaz.ba.gov.br");
    expect(urlServico("BA", 1, "NFeAutorizacao4", 65)).toContain("svrs.rs.gov.br"); // BA: NF-e própria, NFC-e na SVRS
  });
  it("o modelo sai do próprio XML enviado (mod ou chave)", () => {
    expect(modeloDoCorpo("<ide><mod>65</mod></ide>")).toBe(65);
    expect(modeloDoCorpo("<chNFe>52261267650454000189558800000000011068645592</chNFe>")).toBe(55);
    expect(modeloDoCorpo("<consStatServ/>")).toBeNull();
  });
});

describe("IBS/CBS por estado", () => {
  it("AM: Simples leva o grupo IBS/CBS (a SEFAZ-AM recusa sem ele); GO segue sem", () => {
    const am = gerarNota(nfce({ emitente: { ...emitente, endereco: { ...emitente.endereco, uf: "AM", cMun: "1302603", municipio: "Manaus" } } }));
    expect(am.xml).toContain("<IBSCBS>");
    expect(am.xml).toContain("<IBSCBSTot>");
    const go = gerarNota(nfce());
    expect(go.xml).not.toContain("<IBSCBS>");
  });
});

describe("SEFAZ com erro interno", () => {
  it("soap:Fault vira motivo legível", async () => {
    const { motivoDaFalha } = await import("../src/sefaz.js");
    expect(motivoDaFalha('<soap:Envelope><soap:Body><soap:Fault><soap:Reason><soap:Text xml:lang="en">Server was unable to process request. ---&gt; 2997 - Erro</soap:Text></soap:Reason></soap:Fault></soap:Body></soap:Envelope>')).toMatch(/^SEFAZ com erro interno \(Server was unable/);
    expect(motivoDaFalha("<retEnviNFe><cStat>104</cStat></retEnviNFe>")).toBeNull();
  });
});

describe("cupom da NFC-e em PDF (spec 97: loja sem impressora manda pelo celular)", () => {
  it("gera PDF de 80 mm com o QR; contingência sai com o aviso", async () => {
    const { gerarDanfcePdf, inserirSupl, montarQrCode } = await import("../src/index.js");
    const { PDFDocument } = await import("pdf-lib");
    const { xml, chave } = gerarNota(nfce({ destinatario: { cpf: "52998224725" } }));
    const ass = inserirSupl(assinarXml(xml, "infNFe", cert), montarQrCode({ uf: "GO", ambiente: 2, chave, csc: { id: "1", token: "X".repeat(32) } }));
    const proc = `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${ass}<protNFe versao="4.00"><infProt><nProt>152260000000123</nProt><dhRecbto>2026-11-26T16:50:03-03:00</dhRecbto><cStat>100</cStat></infProt></protNFe></nfeProc>`;
    const pdf = await gerarDanfcePdf(proc);
    expect(Buffer.from(pdf.subarray(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(pdf);
    expect(doc.getPageCount()).toBe(1);
    expect(Math.round(doc.getPage(0).getWidth())).toBe(226);
    expect(doc.getPage(0).getHeight()).toBeGreaterThan(300);
    const cont = await gerarDanfcePdf(ass.replace("<tpEmis>1</tpEmis>", "<tpEmis>9</tpEmis>"));
    expect(cont.length).toBeGreaterThan(1000);
  });
});
