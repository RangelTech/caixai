import { gerarCertificadoDeTeste, textoParaPdf, verificarPdf } from "@caixai/assinatura";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** Contratos e assinatura (spec 92): subir, mandar, assinar pelo link com código, fechar com selo, verificar. */
describe("contratos (spec 92)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  const codigos: { destino: string; codigo: string }[] = [];
  const ids: Record<string, string> = {};
  const req = async (m: string, c: string, corpo?: unknown, t: string | null = tk) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", "user-agent": "vitest", ...(t ? { authorization: `Bearer ${t}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const txt = await r.text();
    let json: unknown = null;
    try {
      json = txt ? JSON.parse(txt) : null;
    } catch {
      json = txt;
    }
    return { status: r.status, json: json as any };
  };
  const tokenDo = (link: string) => link.split("/#/assinar/")[1]!;
  const ultimoCodigo = () => codigos.at(-1)!.codigo;
  async function assinar(token: string, nome: string, documento: string | null) {
    expect((await req("GET", `/v1/publico/assinar/${token}`, undefined, null)).status).toBe(200);
    expect((await req("POST", `/v1/publico/assinar/${token}/codigo`, {}, null)).status).toBe(200);
    return req("POST", `/v1/publico/assinar/${token}`, { codigo: ultimoCodigo(), nome, documento, aceite: true, desenho: null }, null);
  }

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    // Sócio falso: conversa devolve a ficha com as parcelas somando errado; redação devolve um texto com as parcelas da ficha
    const ia = {
      async *responder(msgs: { role: string; content: unknown }[]) {
        const sis = String(msgs[0]!.content);
        const usr = String(msgs.at(-1)!.content);
        if (sis.includes("FICHA ATUAL")) {
          if (usr.includes("Carla")) return void (yield JSON.stringify({ ficha: { tipo: "prestacao_servico", consumidor: true, partes: [{ papel: "Contratante", nome: "Carla Mendes", documento: "529.982.247-25" }, { papel: "Contratada", nome: "Imobiliária Lar", documento: "11.222.333/0001-81", representante: "Paula Dona" }], objeto: { descricao: "Administração do aluguel" }, pagamento: { total_centavos: 100000, parcelas: [{ valor_centavos: 30000 }, { valor_centavos: 30000 }, { valor_centavos: 30000 }] }, multa_pct: 10, foro: "Goiânia/GO", testemunhas: 0 }, pergunta: "Qual o prazo do contrato?", resumo: "Contrato de administração para a Carla, 3 parcelas." }));
          return void (yield '{"ficha":null,"pergunta":"Quem é o cliente?","resumo":""}');
        }
        const f = JSON.parse(usr.replace("FICHA: ", ""));
        yield `Aqui está: ${JSON.stringify({ titulo: "Contrato de administração", texto: `CLÁUSULA 1 - OBJETO
${f.objeto.descricao}.
CLÁUSULA 2 - PAGAMENTO
Parcelas: ${f.pagamento.parcelas.map((p: { valor_centavos: number }) => p.valor_centavos / 100).join(", ")}. Multa de ${f.multa_pct}%.` })}`;
      },
    };
    app = criarApp(a, { permiteCadastro: true, ia: ia as never, canais: { gateway: null, chave: new Uint8Array(32).fill(5), urlPublica: "https://caixai.test" }, contratos: { selo: gerarCertificadoDeTeste("PLATAFORMA TESTE"), aoEnviarCodigo: (destino, codigo) => codigos.push({ destino, codigo }) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Imobiliária Lar", nome: "Paula Dona", email: "paula@lar.com", senha: "senha-forte-1" }) })).json()).token;
  }, 60_000);
  afterAll(async () => {
    await a.fechar();
  });

  it("caminho A: sobe o PDF, escolhe quem assina; a empresa assina ao enviar e cada um recebe o link", async () => {
    const pdf = await textoParaPdf("Contrato de locação", "CLÁUSULA 1. O locatário paga R$ 1.500 por mês.\nCLÁUSULA 2. Prazo de 30 meses.", { emissor: "Imobiliária Lar", codigo: "x" });
    const r = await req("POST", "/v1/contratos", { titulo: "Locação Rua das Flores, 10", pdf_base64: Buffer.from(pdf).toString("base64") });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    ids.ct = r.json.id;
    ids.codigo = r.json.codigo;
    expect(ids.codigo).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect((await req("POST", "/v1/contratos", { titulo: "Lixo", pdf_base64: Buffer.from("não é pdf".repeat(20)).toString("base64") })).status).toBe(422);
    expect((await req("PUT", `/v1/contratos/${ids.ct}/signatarios`, [{ papel: "Locatária", nome: "Maria Silva", documento: "111.111.111-11", email: "maria@x.com" }])).status).toBe(422); // CPF inválido
    expect((await req("PUT", `/v1/contratos/${ids.ct}/signatarios`, [{ papel: "Locatária", nome: "Maria Silva" }])).status).toBe(422); // sem contato
    expect((await req("PUT", `/v1/contratos/${ids.ct}/signatarios`, [{ papel: "Locatária", nome: "Maria Silva", documento: "529.982.247-25", email: "maria@x.com" }, { papel: "Testemunha", nome: "João Santos", telefone: "(62) 99999-0000" }])).status).toBe(200);
    const env = await req("POST", `/v1/contratos/${ids.ct}/enviar`, { ordem: "paralela" });
    expect(env.status, JSON.stringify(env.json)).toBe(200);
    expect(env.json.links).toHaveLength(2);
    expect(env.json.links[0].link).toContain("https://caixai.test/#/assinar/");
    ids.tMaria = tokenDo(env.json.links[0].link);
    ids.tJoao = tokenDo(env.json.links[1].link);
    const d = (await req("GET", `/v1/contratos/${ids.ct}`)).json;
    expect(d.estado).toBe("enviado");
    expect(d.signatarios.map((x: { nome: string; estado: string }) => `${x.nome}:${x.estado}`)).toEqual(["Paula Dona (Imobiliária Lar):assinado", "Maria Silva:aberto", "João Santos:aberto"]);
    expect((await req("PUT", `/v1/contratos/${ids.ct}/signatarios`, [{ papel: "Outra parte", nome: "Outro Nome", email: "o@x.com" }])).status).toBe(409);
  });

  it("quem assina: código pelo outro canal, CPF e nome conferidos, código errado é pego", async () => {
    const pag = (await req("GET", `/v1/publico/assinar/${ids.tMaria}`, undefined, null)).json;
    expect(pag).toMatchObject({ emissor: "Imobiliária Lar", titulo: "Locação Rua das Flores, 10", voce: { nome: "Maria Silva", pede_documento: true } });
    const pdf = await app.request(`/v1/publico/assinar/${ids.tMaria}/pdf`);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect((await req("POST", `/v1/publico/assinar/${ids.tMaria}/codigo`, {}, null)).json.enviado_para).toBe("m***@x.com");
    expect((await req("POST", `/v1/publico/assinar/${ids.tMaria}`, { codigo: ultimoCodigo() === "000000" ? "111111" : "000000", nome: "Maria Silva", documento: "52998224725", aceite: true }, null)).status).toBe(422);
    expect((await req("POST", `/v1/publico/assinar/${ids.tMaria}`, { codigo: ultimoCodigo(), nome: "Maria Silva", documento: "12345678909", aceite: true }, null)).json.erro).toBe("cpf");
    expect((await req("POST", `/v1/publico/assinar/${ids.tMaria}`, { codigo: ultimoCodigo(), nome: "Maria Souza", documento: "52998224725", aceite: true }, null)).json.erro).toBe("nome");
    const ok = await req("POST", `/v1/publico/assinar/${ids.tMaria}`, { codigo: ultimoCodigo(), nome: "maria  silva", documento: "529.982.247-25", aceite: true }, null);
    expect(ok.json).toEqual({ ok: true, concluido: false });
    expect((await req("POST", `/v1/publico/assinar/${ids.tMaria}`, { codigo: ultimoCodigo(), nome: "Maria Silva", documento: "52998224725", aceite: true }, null)).status).toBe(409);
  });

  it("último a assinar fecha: PDF final com páginas extras e selo válido; verificação pública confere", async () => {
    const r = await assinar(ids.tJoao!, "João Santos", null);
    expect(r.json).toEqual({ ok: true, concluido: true });
    const d = (await req("GET", `/v1/contratos/${ids.ct}`)).json;
    expect(d).toMatchObject({ estado: "concluido", selo: "A1 da plataforma (Rangel Tech)", cadeia_integra: true });
    expect(d.eventos.map((e: { tipo: string }) => e.tipo)).toEqual(expect.arrayContaining(["criado", "enviado", "empresa_assinou", "link_enviado", "aberto", "codigo_enviado", "codigo_errado", "assinado", "concluido"]));
    const fin = new Uint8Array(await (await app.request(`/v1/contratos/${ids.ct}/pdf?final=1`, { headers: { authorization: `Bearer ${tk}` } })).arrayBuffer());
    const v = verificarPdf(fin);
    expect(v.assinaturas).toEqual([expect.objectContaining({ valida: true, cobreTudo: true, titular: "PLATAFORMA TESTE" })]);
    const pub = (await req("GET", `/v1/publico/verificar/${ids.codigo!.toLowerCase()}`, undefined, null)).json;
    expect(pub).toMatchObject({ emissor: "Imobiliária Lar", estado: "concluido", trilha_integra: true });
    expect(pub.signatarios).toHaveLength(3);
    expect(JSON.stringify(pub)).not.toContain("52998224725"); // sem CPF na verificação pública
    expect((await req("POST", `/v1/publico/verificar/${ids.codigo}`, { pdf_base64: Buffer.from(fin).toString("base64") }, null)).json).toMatchObject({ confere: true, selo_valido: true });
    const mexido = Buffer.from(fin);
    mexido[200] = mexido[200] === 0x20 ? 0x21 : 0x20;
    expect((await req("POST", `/v1/publico/verificar/${ids.codigo}`, { pdf_base64: mexido.toString("base64") }, null)).json.confere).toBe(false);
    expect((await req("POST", `/v1/contratos/${ids.ct}/cancelar`, { motivo: "teste" })).status).toBe(409);
  });

  it("ordem sequencial: o segundo só recebe o link depois que o primeiro assina; recusa fecha o contrato", async () => {
    const pdf = await textoParaPdf("Termo", "Texto do termo com mais de vinte letras.", { emissor: "Imobiliária Lar", codigo: "x" });
    const id = (await req("POST", "/v1/contratos", { titulo: "Termo de vistoria", pdf_base64: Buffer.from(pdf).toString("base64") })).json.id;
    await req("PUT", `/v1/contratos/${id}/signatarios`, [{ papel: "Locatário", nome: "Ana Lima", email: "ana@x.com" }, { papel: "Fiador", nome: "Beto Lima", email: "beto@x.com" }]);
    const env = await req("POST", `/v1/contratos/${id}/enviar`, { ordem: "sequencial", empresa_assina: false });
    expect(env.json.links.map((l: { nome: string }) => l.nome)).toEqual(["Ana Lima"]);
    expect((await assinar(tokenDo(env.json.links[0].link), "Ana Lima", null)).json.concluido).toBe(false);
    const d = (await req("GET", `/v1/contratos/${id}`)).json;
    expect(d.signatarios.find((x: { nome: string }) => x.nome === "Beto Lima").estado).toBe("aberto");
    // o link do Beto saiu agora: pega pelo lembrete
    const lem = await req("POST", `/v1/contratos/${id}/lembrar`);
    const tBeto = tokenDo(lem.json.links[0].link);
    expect((await req("POST", `/v1/publico/assinar/${tBeto}/recusar`, { motivo: "Valor errado" }, null)).status).toBe(200);
    expect((await req("GET", `/v1/contratos/${id}`)).json).toMatchObject({ estado: "recusado", motivo: "Beto Lima: Valor errado" });
  });

  it("modelos por ramo (spec 94): lista com o do ramo primeiro, cobra o obrigatório e gera o rascunho em PDF", async () => {
    const l = (await req("GET", "/v1/contratos/modelos")).json;
    expect(l.empresa.empresa_nome).toBe("Imobiliária Lar");
    expect(l.recomendados.length + l.outros.length).toBe(8);
    expect((await req("POST", "/v1/contratos/modelos/nao-existe", { valores: {} })).status).toBe(404);
    const falta = await req("POST", "/v1/contratos/modelos/locacao-imovel", { valores: { contratante_nome: "Carla Mendes" } });
    expect(falta.status).toBe(422);
    expect(falta.json.mensagem).toContain("Aluguel mensal");
    const r = await req("POST", "/v1/contratos/modelos/locacao-imovel", {
      valores: { contratante_nome: "Carla Mendes", contratante_documento: "529.982.247-25", imovel: "Apartamento 302, Rua 5, nº 100, Goiânia/GO", finalidade: "residencial", prazo: "30 meses", valor: "2.300,00", vencimento: "5", garantia: "caução de 3 aluguéis" },
      empresa: { cidade: "Goiânia/GO" },
    });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const d = (await req("GET", `/v1/contratos/${r.json.id}`)).json;
    expect(d).toMatchObject({ fonte: "modelo", estado: "rascunho", titulo: "Aluguel de imóvel - Carla Mendes" });
    expect(d.texto).toContain("Lei nº 8.245/1991");
    expect(d.texto).toContain("foro da comarca de Goiânia/GO");
    expect(d.texto).toContain("CONTRATADA: Imobiliária Lar");
    expect(d.ficha).toEqual({ modelo: "locacao-imovel" });
    const pdf = await app.request(`/v1/contratos/${r.json.id}/pdf`, { headers: { authorization: `Bearer ${tk}` } });
    expect(pdf.headers.get("content-type")).toContain("pdf");
  });

  it("caminho B: texto vira PDF com o código no rodapé; rascunho troca de versão, enviado não", async () => {
    const r = await req("POST", "/v1/contratos/texto", { titulo: "Prestação de serviço", texto: "# Contrato\nCLÁUSULA 1. Objeto: manutenção mensal.\nCLÁUSULA 2. Valor: R$ 300,00 por mês." });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const v1 = (await req("GET", `/v1/contratos/${r.json.id}`)).json.hash_original;
    expect((await req("POST", "/v1/contratos/texto", { contrato_id: r.json.id, titulo: "Prestação de serviço", texto: "# Contrato\nCLÁUSULA 1. Objeto: manutenção mensal.\nCLÁUSULA 2. Valor: R$ 350,00 por mês." })).status).toBe(201);
    const d = (await req("GET", `/v1/contratos/${r.json.id}`)).json;
    expect(d.hash_original).not.toBe(v1);
    expect(d.fonte).toBe("ia");
  });

  it("caminho B com o Sócio: conversa preenche a ficha, o código acusa, 'Ajustar sozinho' corrige e reescreve", async () => {
    const c1 = await req("POST", "/v1/contratos/ia/conversa", { mensagem: "Contrato de administração do aluguel para a Carla Mendes, CPF 529.982.247-25, 3 vezes, total mil reais, multa de 10%" });
    expect(c1.status, JSON.stringify(c1.json)).toBe(200);
    expect(c1.json.pergunta).toBe("Qual o prazo do contrato?");
    const cods = c1.json.alertas.map((x: { codigo: string }) => x.codigo);
    expect(cods).toEqual(expect.arrayContaining(["soma_parcelas", "multa_cdc", "testemunhas"]));
    const id = c1.json.contrato_id;
    const g = await req("POST", `/v1/contratos/ia/${id}/gerar`);
    expect(g.status, JSON.stringify(g.json)).toBe(200);
    expect(g.json.texto).toContain("Parcelas: 300, 300, 300");
    expect(g.json.parecer).toContain("não é aconselhamento jurídico");
    const aj = await req("POST", `/v1/contratos/ia/${id}/ajustar`, { codigo: "soma_parcelas" });
    expect(aj.status, JSON.stringify(aj.json)).toBe(200);
    expect(aj.json.mudou).toContain("3 de R$");
    expect(aj.json.antes).toContain("300, 300, 300");
    expect(aj.json.texto).toContain("333.33, 333.33, 333.34");
    expect(aj.json.alertas.map((x: { codigo: string }) => x.codigo)).not.toContain("soma_parcelas");
    expect((await req("POST", `/v1/contratos/ia/${id}/ajustar`, { codigo: "testemunhas" })).json.erro).toBe("nao_ajustavel");
    const m = await req("POST", `/v1/contratos/ia/${id}/ajustar`, { codigo: "multa_cdc" });
    expect(m.json.texto).toContain("Multa de 2%");
    // o "Eu ajusto": edição manual vira nova versão
    expect((await req("PUT", `/v1/contratos/ia/${id}/texto`, { titulo: "Contrato de administração", texto: "CLÁUSULA 1 - OBJETO\nAdministração do aluguel, editado à mão pela dona." })).status).toBe(200);
    expect((await req("GET", `/v1/contratos/${id}`)).json.texto).toContain("editado à mão");
  });
});
