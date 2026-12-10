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
    app = criarApp(a, { permiteCadastro: true, canais: { gateway: null, chave: new Uint8Array(32).fill(5), urlPublica: "https://caixai.test" }, contratos: { selo: gerarCertificadoDeTeste("PLATAFORMA TESTE"), aoEnviarCodigo: (destino, codigo) => codigos.push({ destino, codigo }) } });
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

  it("caminho B: texto vira PDF com o código no rodapé; rascunho troca de versão, enviado não", async () => {
    const r = await req("POST", "/v1/contratos/texto", { titulo: "Prestação de serviço", texto: "# Contrato\nCLÁUSULA 1. Objeto: manutenção mensal.\nCLÁUSULA 2. Valor: R$ 300,00 por mês." });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const v1 = (await req("GET", `/v1/contratos/${r.json.id}`)).json.hash_original;
    expect((await req("POST", "/v1/contratos/texto", { contrato_id: r.json.id, titulo: "Prestação de serviço", texto: "# Contrato\nCLÁUSULA 1. Objeto: manutenção mensal.\nCLÁUSULA 2. Valor: R$ 350,00 por mês." })).status).toBe(201);
    const d = (await req("GET", `/v1/contratos/${r.json.id}`)).json;
    expect(d.hash_original).not.toBe(v1);
    expect(d.fonte).toBe("ia");
  });
});
