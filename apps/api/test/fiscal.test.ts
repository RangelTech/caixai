import { PGlite } from "@electric-sql/pglite";
import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { assinaturaConfere, certificadoDeTeste, gerarNota, type Transporte } from "@caixai/fiscal";
import { decodificar } from "@caixai/impressao";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 10, 26, 19, 0);
const CHAVE_CIFRA = Buffer.alloc(32, 7);
const CSC = "ABCDEF0123456789ABCDEF0123456789";
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};

/** SEFAZ falsa: responde com o cStat da vez e guarda o que recebeu. */
const emailsNota: { para: string; assunto: string; anexos?: { nome: string }[]; botao?: { url: string } | null }[] = [];
function sefazFalsa() {
  const f = { cStat: "100", recebidos: [] as string[], fora: false };
  const t: Transporte = async (_url, soap) => {
    if (f.fora) throw new Error("timeout");
    f.recebidos.push(soap);
    if (soap.includes("<inutNFe")) return `<Envelope><retInutNFe versao="4.00"><infInut><cStat>${f.cStat === "100" ? "102" : f.cStat}</cStat><xMotivo>Inutilizacao de numero homologado</xMotivo><nProt>152260000000999</nProt></infInut></retInutNFe></Envelope>`;
    if (soap.includes("<envEvento")) return `<Envelope><retEnvEvento><cStat>128</cStat><retEvento versao="1.00"><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><nProt>152260000000777</nProt></infEvento></retEvento></retEnvEvento></Envelope>`;
    const chave = /Id="NFe(\d{44})"/.exec(soap)![1];
    if (f.cStat !== "100") return `<Envelope><retEnviNFe><cStat>104</cStat><protNFe versao="4.00"><infProt><chNFe>${chave}</chNFe><cStat>${f.cStat}</cStat><xMotivo>Rejeicao: teste</xMotivo></infProt></protNFe></retEnviNFe></Envelope>`;
    return `<Envelope><retEnviNFe><cStat>104</cStat><protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><nProt>152260000000123</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></retEnviNFe></Envelope>`;
  };
  return { f, t };
}

const endereco = { logradouro: "Av Rio Grande do Sul", numero: "343", bairro: "Setor Campinas", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74520-070" };

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`NFC-e da venda (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    const sefaz = sefazFalsa();
    let refri: string;
    let semNcm: string;
    const impressos: Uint8Array[] = [];
    const dpsEnviadas: string[] = [];
    // distribuição do ADN simulada: NSU 1 = NFS-e tomada pela loja, NSU 2 = evento que a cancela
    const dfeUrls: string[] = [];
    const chaveTomada = "5208707".padEnd(50, "3");
    const nfseTomada = `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infNFSe Id="NFS${chaveTomada}"><nNFSe>77</nNFSe><dhProc>2026-11-20T10:00:00-03:00</dhProc><emit><CNPJ>11222333000181</CNPJ><xNome>Contabilidade Silva</xNome></emit><valores><vLiq>350.00</vLiq></valores><DPS><infDPS><toma><CNPJ>65505647000110</CNPJ></toma><serv><cServ><xDescServ>Honorarios</xDescServ></cServ></serv></infDPS></DPS></infNFSe></NFSe>`;
    const dfeAdn = async (url: string) => {
      dfeUrls.push(url);
      const nsu = Number(/DFe\/(\d+)/.exec(url)![1]);
      const lote = [
        { NSU: 1, TipoDocumento: "NFSE", ChaveAcesso: chaveTomada, ArquivoXml: gzipSync(nfseTomada).toString("base64") },
        { NSU: 2, TipoDocumento: "EVENTO", TipoEvento: "CANCELAMENTO", ChaveAcesso: chaveTomada, ArquivoXml: gzipSync("<evento/>").toString("base64") },
      ].filter((d) => d.NSU > nsu);
      return lote.length
        ? { status: 200, corpo: JSON.stringify({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: lote }) }
        : { status: 404, corpo: JSON.stringify({ StatusProcessamento: "NENHUM_DOCUMENTO_LOCALIZADO", Erros: [{ Codigo: "E2220", Descricao: "Nenhum documento localizado" }] }) };
    };
    let sefinErro: string | null = null;

    const req = async (m: string, c: string, corpo?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      let json: any = null;
      try {
        json = t ? JSON.parse(t) : null;
      } catch {
        json = t;
      }
      return { status: r.status, json };
    };
    const vender = async (itens: { produto_id: string; quantidade?: number }[], total: number, extra: Record<string, unknown> = {}) => {
      const id = uuidv7();
      const r = await req("POST", "/v1/vendas", { id, itens, pagamentos: [{ forma: "pix", valor: total }], ...extra });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      return id;
    };

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true, correio: { enviar: async (m) => void emailsNota.push(m) }, fiscal: {
          chave: CHAVE_CIFRA,
          transporte: sefaz.t,
          transporteAdn: async (url) =>
            url.includes("/DFe/")
              ? dfeAdn(url)
              : url.endsWith("/convenio")
              ? { status: 200, corpo: JSON.stringify({ parametrosConvenio: { aderenteAmbienteNacional: 1, aderenteEmissorNacional: 1 } }) }
              : { status: 200, corpo: JSON.stringify({ aliquotas: { [url.split("/")[5]!]: [{ Incidencia: "SIM", Aliq: 3.5, DtIni: "2025-12-31T00:00:00" }] } }) },
          transporteNfse: async (url, corpo) => {
            if (url.endsWith("/eventos")) {
              const ped = gunzipSync(Buffer.from(JSON.parse(corpo).pedidoRegistroEventoXmlGZipB64, "base64")).toString();
              dpsEnviadas.push(ped);
              return { status: 201, corpo: JSON.stringify({ eventoXmlGZipB64: gzipSync(`<evento xmlns="http://www.sped.fazenda.gov.br/nfse">${ped}</evento>`).toString("base64") }) };
            }
            const dps = gunzipSync(Buffer.from(JSON.parse(corpo).dpsXmlGZipB64, "base64")).toString();
            dpsEnviadas.push(dps);
            if (sefinErro) return { status: 400, corpo: JSON.stringify({ erros: [{ Codigo: sefinErro, Descricao: "Rejeitada no teste" }] }) };
            const chave = "5208707".padEnd(50, "1");
            const nfse = `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infNFSe Id="NFS${chave}"><xLocEmi>Goiania</xLocEmi><nNFSe>1</nNFSe><emit><CNPJ>65505647000110</CNPJ><xNome>Mercadinho</xNome></emit><valores><vLiq>250.00</vLiq></valores>${dps.replace(/^<\?xml[^>]*>/, "")}</infNFSe></NFSe>`;
            return { status: 201, corpo: JSON.stringify({ chaveAcesso: "5208707".padEnd(50, "1"), nfseXmlGZipB64: gzipSync(nfse).toString("base64") }) };
          },
        }, imprimir: async (_i, d) => void impressos.push(d) });
      const r = await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" }) });
      tk = (await r.json()).token;
      await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    });
    afterAll(async () => a.fechar());

    it("sem chave de cifra as rotas fiscais ficam desligadas", async () => {
      const outro = criarApp(a, { permiteCadastro: false });
      const r = await outro.request("/v1/fiscal/config", { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, body: "{}" });
      expect(r.status).toBe(503);
    });

    it("configura a loja, o CSC e o certificado (segredos cifrados, nunca devolvidos)", async () => {
      expect((await req("GET", "/v1/fiscal/pronto")).json.nfce).toBe(false);
      const cfg = { cnpj: "65.505.647/0001-10", ie: "10.123.456-7", regime: "simples", razao_social: "Mercadinho da Ana Ltda", endereco, csc_id: "1", csc: CSC };
      expect((await req("PUT", "/v1/fiscal/config", cfg)).status).toBe(200);
      expect((await req("PUT", "/v1/fiscal/config", { ...cfg, ambiente: 1 })).status).toBe(200); // dono pode
      expect((await req("PUT", "/v1/fiscal/config", { ...cfg, ambiente: 2 })).status).toBe(200);

      expect((await req("POST", "/v1/fiscal/certificado", { pfx_base64: certificadoDeTeste("11222333000181").toString("base64"), senha: "teste" })).json.erro).toBe("certificado_outro_cnpj");
      expect((await req("POST", "/v1/fiscal/certificado", { pfx_base64: certificadoDeTeste().toString("base64"), senha: "errada" })).json.erro).toBe("certificado_invalido");
      const cert = await req("POST", "/v1/fiscal/certificado", { pfx_base64: certificadoDeTeste().toString("base64"), senha: "teste" });
      expect(cert.status, JSON.stringify(cert.json)).toBe(200);
      expect(cert.json.cnpj).toBe("65505647000110");

      const g = (await req("GET", "/v1/fiscal/config")).json;
      expect(g).toMatchObject({ cnpj: "65505647000110", ie: "101234567", regime: "simples", tem_csc: true, ambiente: 2, proximo_nfce: 1 });
      expect(g.certificado.titular).toContain("65505647000110");
      expect(JSON.stringify(g)).not.toContain(CSC);
      const linha = await a.emTenant((await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow())).id, (tx) => tx.selectFrom("config_fiscal").selectAll().executeTakeFirstOrThrow());
      expect(linha.csc_cifrado).toMatch(/^v1:/);
      expect(linha.csc_cifrado).not.toContain(CSC);
      expect(linha.senha_cifrada).not.toContain("teste");
      expect((await req("GET", "/v1/fiscal/pronto")).json).toEqual({ nfce: true, ambiente: 2 });
    });

    it("cadastra modelo tributário padrão e produtos", async () => {
      const m = await req("POST", "/v1/fiscal/modelos", { nome: "Revenda Simples", perfil: { icms: "tributado", aliq_icms_bp: 1900, pis_cofins: "tributado" }, padrao: true });
      expect(m.status).toBe(201);
      const st = (await req("POST", "/v1/fiscal/modelos", { nome: "Bebida ST", perfil: { icms: "st_anterior", pis_cofins: "monofasico" } })).json.id;
      expect((await req("GET", "/v1/fiscal/modelos")).json).toHaveLength(2);
      refri = (await req("POST", "/v1/produtos", { descricao: "Refrigerante lata", preco: 550, ncm: "22021000", cest: "0300700", modelo_tributario_id: st })).json.id;
      semNcm = (await req("POST", "/v1/produtos", { descricao: "Bala", preco: 100 })).json.id;
    });

    it("produto sem NCM não deixa emitir", async () => {
      const v = await vender([{ produto_id: semNcm }], 100);
      const r = await req("POST", `/v1/vendas/${v}/nfce`);
      expect(r.json.erro).toBe("produto_sem_fiscal");
      expect(r.json.mensagem).toContain("Bala: sem NCM");
    });

    let notaId: string;
    let nfeId: string;
    it("emite, autoriza e guarda o nfeProc com QR Code", async () => {
      const v = await vender([{ produto_id: refri, quantidade: 2000 }], 1100, { cpf_nota: "529.982.247-25" });
      const r = await req("POST", `/v1/vendas/${v}/nfce`);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ status: "autorizada", cstat: "100", protocolo: "152260000000123" });
      expect(r.json.chave).toMatch(/^5226116550564700011065001000000001\d{10}$/);
      expect(r.json.qrcode).toContain("nfewebhomolog.sefaz.go.gov.br");
      notaId = r.json.id;
      const enviado = sefaz.f.recebidos.at(-1)!;
      expect(enviado).toContain("<CPF>52998224725</CPF>");
      expect(enviado).toContain("<CSOSN>500</CSOSN>");
      expect(enviado).toContain("<infNFeSupl><qrCode>");
      expect(enviado).not.toContain(CSC);
      const xml = (await req("GET", `/v1/notas/${notaId}?xml=1`)).json as string;
      expect(xml).toContain("<nfeProc");
      expect(xml).toContain("<nProt>152260000000123</nProt>");
      expect(assinaturaConfere(/<NFe[\s\S]*<\/NFe>/.exec(xml)![0])).toBe(true);
      expect((await req("POST", `/v1/vendas/${v}/nfce`)).json.erro).toBe("ja_tem_nota");

      // a impressão da venda passa a sair como DANFCE
      expect((await req("POST", "/v1/impressoras", { nome: "Caixa 1", endereco: "192.168.0.50", so_este_computador: false })).status).toBe(201);
      const imp = await req("POST", `/v1/impressao/venda/${v}`, {});
      expect(imp.json, JSON.stringify(imp.json)).toMatchObject({ ok: true, documento: "danfce" });
      const d = decodificar(impressos.at(-1)!);
      const texto = d.linhas.join(" ");
      expect(texto).toContain("NFC-e nº 000000001 Série 001");
      expect(texto).toContain("152260000000123");
      expect(texto).toContain("CPF/CNPJ 529.982.247-25");
      expect(d.qrs[0]).toContain("nfewebhomolog.sefaz.go.gov.br");
    });

    it("rejeitada guarda o motivo e a nova tentativa usa o mesmo número", async () => {
      const v = await vender([{ produto_id: refri }], 550);
      sefaz.f.cStat = "225";
      const r = await req("POST", `/v1/vendas/${v}/nfce`);
      expect(r.status).toBe(422);
      expect(r.json).toMatchObject({ status: "rejeitada", cstat: "225" });
      sefaz.f.cStat = "100";
      const r2 = await req("POST", `/v1/vendas/${v}/nfce`);
      expect(r2.json.status).toBe("autorizada");
      expect(r2.json.id).toBe(r.json.id);
      expect(r2.json.chave.slice(25, 34)).toBe("000000002");
      expect((await req("GET", "/v1/fiscal/config")).json.proximo_nfce).toBe(3);
    });

    it("SEFAZ fora do ar deixa a nota pendente", async () => {
      const v = await vender([{ produto_id: refri }], 550);
      sefaz.f.fora = true;
      const r = await req("POST", `/v1/vendas/${v}/nfce`);
      sefaz.f.fora = false;
      expect(r.status).toBe(202);
      expect(r.json.status).toBe("pendente");
      expect((await req("GET", "/v1/notas?status=pendente")).json).toHaveLength(1);
    });

    it("NF-e para cliente identificado: exige documento e endereço, numera na série da NF-e e bloqueia a NFC-e", async () => {
      const cli = (await req("POST", "/v1/clientes", { nome: "Bar do Zé Ltda", documento: "11.222.333/0001-81" })).json.id;
      const v = await vender([{ produto_id: refri, quantidade: 4000 }], 2200, { cliente_id: cli });
      expect((await req("POST", `/v1/vendas/${v}/nfe`)).json.erro).toBe("cliente_sem_endereco");
      const end = { logradouro: "Rua Augusta", numero: "100", bairro: "Consolacao", cMun: "3550308", municipio: "Sao Paulo", uf: "SP", cep: "01305-000", ie: "110.042.490.114" };
      expect((await req("PATCH", `/v1/clientes/${cli}`, { endereco: end })).status).toBe(200);
      expect((await req("GET", "/v1/clientes?q=bar")).json[0].endereco).toMatchObject({ uf: "SP", ie: "110.042.490.114" });
      const r = await req("POST", `/v1/vendas/${v}/nfe`);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json.status).toBe("autorizada");
      expect(r.json.qrcode).toBeUndefined();
      expect(r.json.chave.slice(20, 34)).toBe("55001000000001");
      nfeId = r.json.id;
      nfeChave = r.json.chave;
      const xml = sefaz.f.recebidos.at(-1)!;
      expect(xml).toContain("<mod>55</mod>");
      expect(xml).toContain("<idDest>2</idDest>");
      expect(xml).toContain("<CFOP>6102</CFOP>");
      expect(xml).toContain("<dest><CNPJ>11222333000181</CNPJ><xNome>NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL</xNome>");
      expect(xml).toContain("<indIEDest>1</indIEDest><IE>110042490114</IE>");
      expect(xml).not.toContain("infNFeSupl");
      expect((await req("POST", `/v1/vendas/${v}/nfce`)).json.erro).toBe("ja_tem_nota");
      expect((await req("GET", "/v1/fiscal/config")).json).toMatchObject({ proximo_nfe: 2 });
      const pdf = await app.request(`/v1/notas/${r.json.id}?pdf=1`, { headers: { authorization: `Bearer ${tk}` } });
      expect(pdf.status).toBe(200);
      expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    });

    it("SPED Fiscal do mês sai com as notas e avisa quando falta o contador", async () => {
      expect((await req("GET", "/v1/fiscal/sped?mes=2026-13")).json.erro).toBe("mes_invalido");
      const r1 = await app.request("/v1/fiscal/sped?mes=2026-11", { headers: { authorization: `Bearer ${tk}` } });
      expect(r1.headers.get("x-caixai-aviso")).toBe("falta-contador-0100");
      const t1 = await r1.text();
      expect(t1.startsWith("|0000|020|0|01112026|30112026|Mercadinho da Ana Ltda|65505647000110|")).toBe(true);
      expect(t1.split("\r\n").filter((l) => l.startsWith("|C100|")).length).toBeGreaterThanOrEqual(3);
      const cfg = (await req("GET", "/v1/fiscal/config")).json;
      expect((await req("PUT", "/v1/fiscal/config", { cnpj: cfg.cnpj, ie: cfg.ie, regime: cfg.regime, razao_social: cfg.razao_social, endereco: cfg.endereco, csc_id: cfg.csc_id, contador: { nome: "Fulano Contador", cpf: "529.982.247-25", crc: "GO-012345/O" } })).status).toBe(200);
      const r2 = await app.request("/v1/fiscal/sped?mes=2026-11", { headers: { authorization: `Bearer ${tk}` } });
      expect(r2.headers.get("x-caixai-aviso")).toBe("rascunho-validar-no-pva");
      expect(await r2.text()).toContain("|0100|Fulano Contador|52998224725|GO-012345/O|");
      expect((await req("GET", "/v1/fiscal/config")).json.tem_csc).toBe(true); // salvar sem CSC mantém o CSC
      const sint = await app.request("/v1/fiscal/sintegra?mes=2026-11", { headers: { authorization: `Bearer ${tk}` } });
      expect(sint.headers.get("content-disposition")).toContain("SINTEGRA_65505647000110_2026-11.txt");
      const linhasS = (await sint.text()).trimEnd().split("\r\n");
      expect(linhasS.every((l) => l.length === 126)).toBe(true);
      expect(linhasS[0]!.startsWith("1065505647000110")).toBe(true);
      expect(linhasS.at(-1)!.startsWith("90")).toBe(true);
    });

    it("regime normal leva IBS/CBS de 2026 na nota", async () => {
      const cfg = (await req("GET", "/v1/fiscal/config")).json;
      expect(cfg.reforma_ano).toMatchObject({ ano: 2026, fase: "teste", soDestaque: true });
      const base = { cnpj: cfg.cnpj, ie: cfg.ie, razao_social: cfg.razao_social, endereco: cfg.endereco, csc_id: cfg.csc_id };
      expect((await req("PUT", "/v1/fiscal/config", { ...base, regime: "presumido" })).status).toBe(200);
      const v = await vender([{ produto_id: refri }], 550);
      const r = await req("POST", `/v1/vendas/${v}/nfce`);
      expect(r.json.status, JSON.stringify(r.json)).toBe("autorizada");
      const xml = sefaz.f.recebidos.at(-1)!;
      expect(xml).toContain("<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib>");
      expect(xml).toContain("<IBSCBSTot>");
      expect((await req("PUT", "/v1/fiscal/config", { ...base, regime: "simples" })).status).toBe(200);
      // salvar a configuração nunca volta a numeração; número já usado é recusado
      const depois = (await req("GET", "/v1/fiscal/config")).json;
      expect(depois.proximo_nfce).toBeGreaterThan(cfg.proximo_nfce);
      expect((await req("PUT", "/v1/fiscal/config", { ...base, regime: "simples", proximo_nfce: 1 })).json.erro).toBe("numeracao_usada");
      // Simples optante pelo regime regular do IBS/CBS (tpRegimeIBSCBS 1) destaca o grupo; MEI não pode optar
      expect((await req("PUT", "/v1/fiscal/config", { ...base, regime: "mei", tp_regime_ibscbs: 1 })).json.erro).toBe("tipo_regime_invalido");
      expect((await req("PUT", "/v1/fiscal/config", { ...base, regime: "simples", tp_regime_ibscbs: 1 })).status).toBe(200);
      expect((await req("GET", "/v1/fiscal/config")).json.tp_regime_ibscbs).toBe(1);
      const v2 = await vender([{ produto_id: refri }], 550);
      expect((await req("POST", `/v1/vendas/${v2}/nfce`)).json.status).toBe("autorizada");
      expect(sefaz.f.recebidos.at(-1)!).toMatch(/<CRT>1<\/CRT><tpRegimeIBSCBS>1<\/tpRegimeIBSCBS>[\s\S]*<IBSCBS><CST>000<\/CST>/);
      expect((await req("PUT", "/v1/fiscal/config", { ...base, regime: "simples", tp_regime_ibscbs: null })).status).toBe(200);
    });

    const saldo = async (produto: string) => {
      const t = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow())).id;
      const r = await a.emTenant(t, (tx) => tx.selectFrom("estoque_mov").select("quantidade").where("produto_id", "=", produto).execute());
      return r.reduce((s, m) => s + m.quantidade, 0);
    };

    it("devolução de venda: NF-e de entrada referenciando a nota, parcial, estoque volta", async () => {
      const antes = await saldo(refri);
      // o detalhe da nota traz os itens para escolher o que volta
      const it = (await req("GET", `/v1/notas/${nfeId}`)).json.itens;
      expect(it).toHaveLength(1);
      expect(it[0]).toMatchObject({ n: 1, unidade: "UN" });
      expect(it[0].quantidade).toBeGreaterThanOrEqual(2000);
      expect((await req("POST", "/v1/notas/devolucao", { tipo: "venda", origem_id: nfeId, itens: [{ n: 1, quantidade: 9000 }], motivo: "Cliente devolveu" })).json.erro).toBe("quantidade_maior");
      const r = await req("POST", "/v1/notas/devolucao", { tipo: "venda", origem_id: nfeId, itens: [{ n: 1, quantidade: 2000 }], motivo: "Produto avariado na entrega" });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      const xml = sefaz.f.recebidos.at(-1)!;
      expect(xml).toContain("<natOp>DEVOLUCAO DE VENDA</natOp>");
      expect(xml).toContain("<tpNF>0</tpNF>");
      expect(xml).toContain("<finNFe>4</finNFe>");
      expect(xml).toContain(`<NFref><refNFe>${nfeChave}</refNFe></NFref>`);
      expect(xml).toContain("<CFOP>2411</CFOP>"); // de SP, produto com ST
      expect(xml).toContain("<qCom>2.0000</qCom>");
      expect(xml).toContain("<tPag>90</tPag>");
      expect(await saldo(refri)).toBe(antes + 2000);
      const n = (await req("GET", `/v1/notas/${r.json.id}`)).json;
      expect(n).toMatchObject({ finalidade: 4, ref_chave: nfeChave, total: 1100 });
      // venda paga à vista: o valor devolvido vira conta a pagar ao cliente
      const t = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow())).id;
      const dev = await a.emTenant(t, (tx) => tx.selectFrom("titulo_pagar").select(["descricao", "valor", "status", "origem_tipo"]).where("origem_id", "=", r.json.id).execute());
      expect(dev).toHaveLength(1);
      expect(dev[0]).toMatchObject({ valor: 1100, status: "aberto", origem_tipo: "nota_devolucao" });
      expect(dev[0].descricao).toContain("Devolução ao cliente");
      // devolução não se devolve
      expect((await req("POST", "/v1/notas/devolucao", { tipo: "venda", origem_id: r.json.id, motivo: "teste de novo" })).json.erro).toBe("nao_devolvivel");
    });

    it("devolução de compra: NF-e de saída ao fornecedor, estoque sai na nossa unidade", async () => {
      const end = { logradouro: "Rua 9", numero: "1", bairro: "Centro", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74000000" };
      const { xml: compra, chave } = gerarNota({
        ambiente: 2, modelo: 55, serie: 1, numero: 777, cNF: 31, dhEmi: "2026-11-25T10:00:00-03:00",
        emitente: { cnpj: "33444555000172", razao: "Distribuidora Teste Ltda", ie: "101112223", regime: "presumido", endereco: end },
        destinatario: { cnpj: "65505647000110", nome: "x", indIEDest: 1, ie: "101234567", endereco: end },
        itens: [{ codigo: "CX12", descricao: "Refrigerante cx c/12", unidade: "CX", entrada: { ncm: "22021000", cest: "0300700", origem: 0, quantidade: 3000, valor_unitario: 4800, perfil: { icms: "st_anterior", pis_cofins: "monofasico" } } }],
        pagamentos: [{ tPag: "15", valor: 14400 }],
      });
      const imp = (await req("POST", "/v1/entradas/xml", { xml: compra })).json;
      expect((await req("POST", `/v1/entradas/${imp.id}/lancar`, { itens: [{ n: 1, produto_id: refri, fator: 12000 }], contas: "nenhuma" })).status).toBe(200);
      const antes = await saldo(refri);
      const r = await req("POST", "/v1/notas/devolucao", { tipo: "compra", origem_id: imp.id, itens: [{ n: 1, quantidade: 1000 }], motivo: "Lote vencido" });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      const xml = sefaz.f.recebidos.at(-1)!;
      expect(xml).toContain("<natOp>DEVOLUCAO DE COMPRA</natOp>");
      expect(xml).toContain("<tpNF>1</tpNF>");
      expect(xml).toContain(`<refNFe>${chave}</refNFe>`);
      expect(xml).toContain("<dest><CNPJ>33444555000172</CNPJ>");
      expect(xml).toContain("<CFOP>5411</CFOP>");
      expect(await saldo(refri)).toBe(antes - 12000);
    });

    it("NFS-e Nacional: exige código do serviço, emite pela Sefin e guarda a NFS-e", async () => {
      expect((await req("POST", "/v1/nfse", { tomador: { documento: "11.222.333/0001-81", nome: "Bar do Zé" }, descricao: "Instalação do sistema", valor: 25000 })).json.erro).toBe("sem_codigo_servico");
      const cfg = (await req("GET", "/v1/fiscal/config")).json;
      expect(cfg.nfse).toMatchObject({ serie_dps: 1, proximo_dps: 1, im: null });
      const base = { cnpj: cfg.cnpj, ie: cfg.ie, regime: "simples", razao_social: cfg.razao_social, endereco: cfg.endereco, csc_id: cfg.csc_id };
      expect((await req("PUT", "/v1/fiscal/config", { ...base, im: "123456", ctribnac_padrao: "010101", ptottribsn_bp: 600 })).status).toBe(200);
      const r = await req("POST", "/v1/nfse", { tomador: { documento: "11.222.333/0001-81", nome: "Bar do Zé" }, descricao: "Instalação e treinamento do sistema", valor: 25000 });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ status: "autorizada", chave: "5208707".padEnd(50, "1") });
      const dps = dpsEnviadas.at(-1)!;
      expect(dps).toContain('<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">');
      expect(dps).toContain("<serie>1</serie><nDPS>1</nDPS>");
      expect(dps).toContain("<CNPJ>65505647000110</CNPJ><IM>123456</IM>");
      expect(dps).toContain("<regTrib><opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN><regEspTrib>0</regEspTrib></regTrib>");
      expect(dps).toContain("<toma><CNPJ>11222333000181</CNPJ><xNome>Bar do Ze</xNome></toma><indDest>0</indDest>");
      expect(dps).toContain("<cTribNac>010101</cTribNac>");
      expect(dps).toContain("<vServ>250.00</vServ>");
      expect(dps).toContain("<pTotTribSN>6.00</pTotTribSN>");
      expect(dps).toMatch(/<\/infDPS><Signature/);
      const n = (await req("GET", `/v1/notas/${r.json.id}`)).json;
      expect(n).toMatchObject({ modelo: 0, status: "autorizada", total: 25000, numero: 1 });
      const pdfNfse = await app.request(`/v1/notas/${r.json.id}?pdf=1`, { headers: { authorization: `Bearer ${tk}` } });
      expect(pdfNfse.status).toBe(200);
      expect(Buffer.from(await pdfNfse.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
      expect((await req("GET", "/v1/fiscal/config")).json.nfse.proximo_dps).toBe(2);
      // ambiente da NFS-e é separado do da NF-e/NFC-e (o cliente testa um sem ligar o outro)
      expect(dps).toContain("<tpAmb>2</tpAmb>");
      expect((await req("PUT", "/v1/fiscal/config", { ...base, im: "123456", ambiente_nfse: 1 })).status).toBe(200);
      const cfgProd = (await req("GET", "/v1/fiscal/config")).json;
      expect([cfgProd.ambiente, cfgProd.nfse.ambiente]).toEqual([2, 1]);
      expect((await req("POST", "/v1/nfse", { tomador: { documento: "11.222.333/0001-81", nome: "Bar do Zé" }, descricao: "Instalação e treinamento do sistema", valor: 1000 })).status).toBe(201);
      expect(dpsEnviadas.at(-1)!).toContain("<tpAmb>1</tpAmb>");
      expect((await req("PUT", "/v1/fiscal/config", { ...base, im: "123456", ambiente_nfse: 2 })).status).toBe(200);
      // rejeição guarda o motivo da Sefin
      sefinErro = "E0244";
      const rej = await req("POST", "/v1/nfse", { tomador: { documento: "52998224725", nome: "Maria" }, descricao: "Suporte técnico mensal", valor: 9900 });
      sefinErro = null;
      expect(rej.status).toBe(422);
      expect((await req("GET", `/v1/notas/${rej.json.id}`)).json).toMatchObject({ status: "rejeitada", cstat: "E0244" });
      // regime normal (Presumido): PIS/COFINS, retenções, ISS retido e IBS/CBS na DPS
      // alíquota oficial do município (ADN) quando a empresa não cadastrou
      expect((await req("GET", "/v1/nfse/parametros?ctribnac=010101")).json).toMatchObject({ cmun: "5208707", aliquota_iss_bp: 350, aderente_emissor_nacional: true });
      expect((await req("PUT", "/v1/fiscal/config", { ...base, regime: "presumido", aliq_iss_bp: null })).status).toBe(200);
      await req("POST", "/v1/nfse", { tomador: { documento: "11.222.333/0001-81", nome: "Bar do Zé" }, descricao: "Consultoria em sistemas", valor: 10000 });
      expect(dpsEnviadas.at(-1)!).toContain("<pAliq>3.50</pAliq>");
      expect((await req("PUT", "/v1/fiscal/config", { ...base, regime: "presumido", aliq_iss_bp: 500 })).status).toBe(200);
      const rn = await req("POST", "/v1/nfse", { tomador: { documento: "11.222.333/0001-81", nome: "Bar do Zé" }, descricao: "Consultoria em sistemas", valor: 100000, iss_retido: true, retencoes: { irrf: 1500, csll: 1000 }, ibscbs: { cst: "000", cclass_trib: "000001", cindop: "030101" } });
      expect(rn.status, JSON.stringify(rn.json)).toBe(201);
      const dn = dpsEnviadas.at(-1)!;
      expect(dn).toContain("<regTrib><opSimpNac>1</opSimpNac><regEspTrib>0</regEspTrib></regTrib>");
      expect(dn).toContain("<tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>2</tpRetISSQN><pAliq>5.00</pAliq></tribMun>");
      expect(dn).toContain("<tribFed><piscofins><CST>01</CST><vBCPisCofins>1000.00</vBCPisCofins><pAliqPis>0.65</pAliqPis><pAliqCofins>3.00</pAliqCofins><vPis>6.50</vPis><vCofins>30.00</vCofins></piscofins><vRetIRRF>15.00</vRetIRRF><vRetCSLL>10.00</vRetCSLL></tribFed>");
      expect(dn).toContain("<totTrib><indTotTrib>0</indTotTrib></totTrib>");
      expect(dn).toContain("<IBSCBS><indFinal>0</indFinal><cIndOp>030101</cIndOp><valores><trib><CST>000</CST><cClassTrib>000001</cClassTrib></trib></valores></IBSCBS></infDPS>");
      expect((await req("PUT", "/v1/fiscal/config", { ...base, regime: "simples" })).status).toBe(200);
      // cancelamento da NFS-e vai como evento à Sefin
      const canc = await req("POST", `/v1/notas/${r.json.id}/cancelar`, { motivo: "Serviço lançado em duplicidade" });
      expect(canc.status, JSON.stringify(canc.json)).toBe(200);
      const ped = dpsEnviadas.at(-1)!;
      expect(ped).toContain(`<infPedReg Id="PRE${"5208707".padEnd(50, "1")}101101">`);
      expect(ped).toContain("<e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>9</cMotivo><xMotivo>Servico lancado em duplicidade</xMotivo></e101101>");
      expect((await req("GET", `/v1/notas/${r.json.id}`)).json).toMatchObject({ status: "cancelada", eventos: [{ tipo: "cancelamento", cstat: "101101" }] });
    });

    it("venda com serviço: NFS-e leva os serviços, NFC-e só a mercadoria", async () => {
      const srv = await req("POST", "/v1/produtos", { descricao: "Instalacao de antena", preco: 8000, tipo: "servico" });
      expect(srv.status, JSON.stringify(srv.json)).toBe(201);
      const mista = await vender([{ produto_id: refri }, { produto_id: srv.json.id }], 8550);
      const nfce = await req("POST", `/v1/vendas/${mista}/nfce`);
      expect(nfce.json.status, JSON.stringify(nfce.json)).toBe("autorizada");
      const x = sefaz.f.recebidos.at(-1)!;
      expect(x.match(/<det nItem=/g)).toHaveLength(1);
      expect(x).toContain("<NCM>22021000</NCM>");
      expect(x).not.toContain("antena");
      expect(x).toContain("<vNF>5.50</vNF>");
      const r = await req("POST", "/v1/nfse", { venda_id: mista });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(dpsEnviadas.at(-1)!).toContain("<xDescServ>Instalacao de antena</xDescServ>");
      expect(dpsEnviadas.at(-1)!).toContain("<vServ>80.00</vServ>");
      expect((await req("GET", `/v1/notas/${r.json.id}`)).json).toMatchObject({ modelo: 0, total: 8000, venda_id: mista });
      expect((await req("POST", "/v1/nfse", { venda_id: mista })).json.erro).toBe("venda_ja_tem_nfse");
      expect((await req("GET", `/v1/vendas/${mista}`)).json).toMatchObject({ tem_servico: true, tem_mercadoria: true, nota: { modelo: 65, status: "autorizada" }, nfse: { modelo: 0, status: "autorizada" } });
      // ordem inversa (OS da oficina): NFS-e da mão de obra primeiro, depois a NFC-e das peças
      const os = await vender([{ produto_id: refri }, { produto_id: srv.json.id }], 8550);
      expect((await req("POST", "/v1/nfse", { venda_id: os })).status).toBe(201);
      const depois = await req("POST", `/v1/vendas/${os}/nfce`);
      expect(depois.json.status, JSON.stringify(depois.json)).toBe("autorizada");
      expect((await req("GET", `/v1/vendas/${os}`)).json).toMatchObject({ nota: { modelo: 65, status: "autorizada" }, nfse: { modelo: 0, status: "autorizada" } });
      expect((await req("POST", `/v1/vendas/${os}/nfce`)).json.erro).toBe("ja_tem_nota");
      const soServico = await vender([{ produto_id: srv.json.id }], 8000);
      expect((await req("POST", `/v1/vendas/${soServico}/nfce`)).json.erro).toBe("venda_so_servico");
      const soProduto = await vender([{ produto_id: refri }], 550);
      expect((await req("POST", "/v1/nfse", { venda_id: soProduto })).json.erro).toBe("venda_sem_servico");
    });

    it("NF-e de pedido com transportadora: modFrete, transporta e volumes no XML (sem veículo em operação interestadual)", async () => {
      const cli = (await req("GET", "/v1/clientes?q=bar")).json[0].id;
      const t = await req("POST", "/v1/transportadoras", { nome: "Expresso Paulista", documento: "11222333000181", ie: "110042490114", endereco: "Rua das Cargas, 50", municipio: "Sao Paulo", uf: "SP", placa: "ABC1D23", placa_uf: "SP" });
      expect(t.status, JSON.stringify(t.json)).toBe(201);
      const p = await req("POST", "/v1/pedidos", { cliente_id: cli, itens: [{ produto_id: refri, quantidade: 2000 }], transporte: "transportadora", transportadora_id: t.json.id, frete: 2000, volumes: 2, peso_bruto_g: 12500 });
      expect(p.status, JSON.stringify(p.json)).toBe(201);
      const f = await req("POST", `/v1/pedidos/${p.json.id}/faturar`, { pagamentos: [{ forma: "pix", valor: p.json.total }] });
      expect(f.status, JSON.stringify(f.json)).toBe(201);
      const venda = (await req("GET", `/v1/pedidos/${p.json.id}`)).json.venda_id;
      const r = await req("POST", `/v1/vendas/${venda}/nfe`);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      const xml = sefaz.f.recebidos.at(-1)!;
      expect(xml).toContain("<transp><modFrete>1</modFrete><transporta><CNPJ>11222333000181</CNPJ><xNome>Expresso Paulista</xNome><IE>110042490114</IE><xEnder>Rua das Cargas, 50</xEnder><xMun>Sao Paulo</xMun><UF>SP</UF></transporta><vol><qVol>2</qVol><esp>VOLUMES</esp><pesoB>12.500</pesoB></vol></transp>");
      expect(xml).not.toContain("<veicTransp>");
    });

    it("serviço com código próprio: a NFS-e da venda usa o cTribNac do cadastro do serviço; códigos diferentes pedem notas separadas", async () => {
      const conserto = await req("POST", "/v1/produtos", { descricao: "Conserto de celular", preco: 12000, tipo: "servico", ctribnac: "140101" });
      expect(conserto.status, JSON.stringify(conserto.json)).toBe(201);
      expect((await req("GET", `/v1/produtos/${conserto.json.id}`)).json).toMatchObject({ ctribnac: "140101" });
      const v = await vender([{ produto_id: conserto.json.id }], 12000);
      const r = await req("POST", "/v1/nfse", { venda_id: v });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(dpsEnviadas.at(-1)!).toContain("<cTribNac>140101</cTribNac>");
      const outro = await req("POST", "/v1/produtos", { descricao: "Pelicula aplicada", preco: 3000, tipo: "servico", ctribnac: "140102" });
      const v2 = await vender([{ produto_id: conserto.json.id }, { produto_id: outro.json.id }], 15000);
      expect((await req("POST", "/v1/nfse", { venda_id: v2 })).json.erro).toBe("servicos_codigos_diferentes");
    });

    it("NFS-e recebidas: lê a distribuição do ADN do último NSU em diante e marca o cancelamento", async () => {
      const r = await req("POST", "/v1/nfse/recebidas/sincronizar", {});
      expect(r.json, JSON.stringify(r.json)).toEqual({ novos: 2, ultimo_nsu: 2 });
      expect(dfeUrls[0]).toContain("/DFe/0?cnpjConsulta=65505647000110");
      const l = (await req("GET", "/v1/nfse/recebidas?papel=tomada")).json;
      expect(l).toHaveLength(1);
      expect(l[0]).toMatchObject({ numero: "77", prestador_nome: "Contabilidade Silva", valor: 35000, papel: "tomada", cancelada: true });
      expect((await req("POST", "/v1/nfse/recebidas/sincronizar", {})).json).toEqual({ novos: 0, ultimo_nsu: 2 });
      expect(dfeUrls.at(-1)).toContain("/DFe/2?");
    });

    it("carta de correção só na NF-e autorizada, com sequência", async () => {
      const notas = (await req("GET", "/v1/notas")).json as { id: string; modelo: number; status: string }[];
      const nfe = notas.find((x) => x.modelo === 55 && x.status === "autorizada")!;
      const nfce = notas.find((x) => x.modelo === 65 && x.status === "autorizada")!;
      expect((await req("POST", `/v1/notas/${nfce.id}/correcao`, { texto: "Corrigir o endereco de entrega do cliente" })).json.erro).toBe("sem_cce");
      expect((await req("POST", `/v1/notas/${nfe.id}/correcao`, { texto: "curto" })).status).toBe(422);
      const r1 = await req("POST", `/v1/notas/${nfe.id}/correcao`, { texto: "Corrigir o endereco de entrega do cliente" });
      expect(r1.json, JSON.stringify(r1.json)).toMatchObject({ ok: true, seq: 1 });
      expect(sefaz.f.recebidos.at(-1)!).toContain("<tpEvento>110110</tpEvento><nSeqEvento>1</nSeqEvento>");
      expect(sefaz.f.recebidos.at(-1)!).toContain("<xCorrecao>Corrigir o endereco de entrega do cliente</xCorrecao>");
      expect((await req("POST", `/v1/notas/${nfe.id}/correcao`, { texto: "Corrigir tambem a placa do veiculo" })).json.seq).toBe(2);
      expect((await req("GET", `/v1/notas/${nfe.id}`)).json.eventos.filter((x: { tipo: string }) => x.tipo === "carta_correcao")).toHaveLength(2);
    });

    it("inutiliza faixa de numeração: recusa número já usado, marca rejeitada e pula a numeração", async () => {
      const cfg = (await req("GET", "/v1/fiscal/config")).json;
      expect((await req("POST", "/v1/fiscal/inutilizacoes", { modelo: 65, serie: cfg.serie_nfce, inicio: 1, fim: 1, justificativa: "Numero pulado por falha do sistema" })).json.erro).toBe("numero_usado");
      const p = cfg.proximo_nfce;
      const r = await req("POST", "/v1/fiscal/inutilizacoes", { modelo: 65, serie: cfg.serie_nfce, inicio: p, fim: p + 2, justificativa: "Numeracao pulada por falha do sistema" });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(sefaz.f.recebidos.at(-1)!).toContain(`<xServ>INUTILIZAR</xServ><cUF>52</cUF>`);
      expect(sefaz.f.recebidos.at(-1)!).toContain(`<nNFIni>${p}</nNFIni><nNFFin>${p + 2}</nNFFin>`);
      expect((await req("GET", "/v1/fiscal/config")).json.proximo_nfce).toBe(p + 3);
      expect((await req("GET", "/v1/fiscal/inutilizacoes")).json[0]).toMatchObject({ modelo: 65, inicio: p, fim: p + 2, status: "homologada", protocolo: "152260000000999" });
      expect((await req("POST", "/v1/fiscal/inutilizacoes", { modelo: 65, serie: 1, inicio: 9, fim: 3, justificativa: "Numeracao pulada por falha do sistema" })).status).toBe(422);
      // fora do SPED: o PVA 6.2.0 recusa C100 com COD_SIT 05
      const mes = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7);
      const sped = await (await app.request(`/v1/fiscal/sped?mes=${mes}`, { headers: { authorization: `Bearer ${tk}` } })).text();
      expect(sped).not.toContain(`|65|05|`);
    });

    it("cancela a nota autorizada", async () => {
      expect((await req("POST", `/v1/notas/${notaId}/cancelar`, { motivo: "curto" })).status).toBe(422);
      const r = await req("POST", `/v1/notas/${notaId}/cancelar`, { motivo: "Cliente desistiu da compra no caixa" });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.protocolo).toBe("152260000000777");
      const n = (await req("GET", `/v1/notas/${notaId}`)).json;
      expect(n.status).toBe("cancelada");
      expect(n.eventos[0]).toMatchObject({ tipo: "cancelamento", cstat: "135" });
      expect((await req("POST", `/v1/notas/${notaId}/cancelar`, { motivo: "Cliente desistiu da compra no caixa" })).json.erro).toBe("nao_autorizada");
    });
    it("nota autorizada vai sozinha por e-mail para o cliente da venda, com o XML e o link de consulta (spec 67 §27.5)", async () => {
      const cli = (await req("POST", "/v1/clientes", { nome: "Rosa Lima", email: "rosa@cliente.com" })).json.id;
      const v = await vender([{ produto_id: refri, quantidade: 1000 }], 550, { cliente_id: cli });
      emailsNota.length = 0;
      const r = await req("POST", `/v1/vendas/${v}/nfce`);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      await new Promise((ok) => setTimeout(ok, 80));
      const m = emailsNota.find((x) => x.para === "rosa@cliente.com");
      expect(m?.assunto).toMatch(/cupom fiscal \(NFC-e\)/);
      expect(m?.anexos?.[0]?.nome).toMatch(/\.xml$/);
      expect(m?.botao?.url).toContain("nfewebhomolog.sefaz.go.gov.br");
      const env = (await req("GET", `/v1/envios?tipo=nota&id=${r.json.id}`)).json;
      expect(env[0]).toMatchObject({ canal: "email", destino: "rosa@cliente.com", ok: true });
      // a loja desliga o envio automático por e-mail: a próxima nota não vai sozinha
      const loja = (await req("GET", "/v1/lojas")).json[0];
      await req("PATCH", `/v1/lojas/${loja.id}`, { aviso_email: false });
      const v2 = await vender([{ produto_id: refri, quantidade: 1000 }], 550, { cliente_id: cli });
      emailsNota.length = 0;
      await req("POST", `/v1/vendas/${v2}/nfce`);
      await new Promise((ok) => setTimeout(ok, 80));
      expect(emailsNota).toHaveLength(0);
      // mas dá para mandar à mão
      const n2 = (await req("GET", "/v1/notas")).json.find((n: { venda_id: string }) => n.venda_id === v2);
      expect((await req("POST", `/v1/notas/${n2.id}/enviar`, { canal: "email" })).status).toBe(200);
      expect(emailsNota.some((x) => x.para === "rosa@cliente.com")).toBe(true);
      await req("PATCH", `/v1/lojas/${loja.id}`, { aviso_email: true });
    });

    let nfeChave: string;
  });
}
