import { describe, expect, it } from "vitest";
import { atalhoFoto, lerJsonFoto } from "../src/servicos/atalhoFoto.js";
import type { ModeloIa } from "../src/servicos/ia.js";
import { comReserva, criarPlanejador, custoDoUso, tirarCamuflagem, lerUsoAnthropic } from "../src/servicos/planejador.js";
import { ehDificil } from "../src/servicos/porteiro.js";

const fala = (t: string | (() => string)): ModeloIa => ({ async *responder() { yield typeof t === "string" ? t : t(); } });
const FOLHA = {
  assunto: "notas",
  itens: [
    { descricao: "Troca das pastilhas de freio", tipo: "servico", quantidade: 2, valor_unitario: 60, ncm: null },
    { descricao: "Serviço de torneiro", tipo: "servico", quantidade: 1, valor_unitario: 160, ncm: null },
    { descricao: "Filtro de combustível", tipo: "peca", quantidade: 1, valor_unitario: 30, ncm: "84212300" },
  ],
  somas: [{ valor: 120, de: "servico" }, { valor: 30, de: "peca" }],
  documento: null, cliente: null, pagamento: null, referencia: "Fiat Strada", duvidas: [],
};

/** API do Gesthor de mentira: guarda o que foi gravado. */
function gesthor() {
  const gravou: [string, unknown][] = [];
  const chamar = async (c: string, m = "GET", corpo?: unknown) => {
    if (m !== "GET") gravou.push([c, corpo]);
    if (c.startsWith("/v1/clientes?")) return { status: 200, json: [] };
    if (c.startsWith("/v1/cnpj/")) return { status: 200, json: { razao: "RF TUBOS LTDA", situacao: "ATIVA", telefone: null, email: null, ie: "201341859", endereco: { logradouro: "Rua A", uf: "GO" } } };
    if (c.startsWith("/v1/fiscal/ncm/")) return { status: c.endsWith("84212300") ? 200 : 404, json: {} };
    if (c === "/v1/fiscal/config") return { status: 200, json: { regime: "mei", ambiente: 1, certificado: {}, nfse: { ctribnac_padrao: "140101", ambiente: 1 } } };
    if (c === "/v1/fiscal/modelos" && m === "GET") return { status: 200, json: [{ padrao: 1 }] };
    if (c.startsWith("/v1/produtos?")) return { status: 200, json: [] };
    if (c === "/v1/vendas" && !gravou.some(([x]) => x === "/v1/caixa/abrir")) return { status: 409, json: { erro: "caixa_fechado" } };
    if (c.endsWith("/nfe") || c === "/v1/nfse") return { status: 201, json: { id: `n${c}`, status: "autorizada", chave: "5226" } };
    return { status: 201, json: { id: `id${gravou.length}` } };
  };
  return { gravou, chamar: chamar as never };
}

describe("foto do caderno vira nota de produto e de serviço", () => {
  const g = gesthor();
  const o = { quem: "a:b:c", chamar: g.chamar, pdf: async (id: string) => `/v1/ia/arquivo/${id}`, agora: 1, arquivos: [] as { nome: string; base64: string }[] };
  it("separa, aponta a soma que não bate e pede só o que falta", async () => {
    const r = await atalhoFoto({ ...o, modelo: fala("```json\n" + JSON.stringify(FOLHA) + "\n```"), mensagem: "emite as notas disso aqui para 50.588.514/0001-88", arquivos: [{ nome: "folha.jpg", base64: "AA==" }] });
    expect(r!.texto).toContain("RF TUBOS LTDA");
    expect(r!.texto).toMatch(/A soma não bate.*R\$\s120,00.*R\$\s280,00.*Serviço de torneiro/);
    expect(r!.texto).toContain("Como o cliente pagou?");
    expect(g.gravou).toHaveLength(0);
  });
  it("sem a forma de pagamento, 'pode' não emite; com Pix, mostra o total e espera o sim", async () => {
    await atalhoFoto({ ...o, modelo: fala("{}"), mensagem: "pode" });
    expect(g.gravou).toHaveLength(0);
    const r = await atalhoFoto({ ...o, modelo: fala("{}"), mensagem: "tudo no pix" });
    expect(r!.texto).toMatch(/Posso emitir\?.*R\$\s310,00/);
    expect(g.gravou).toHaveLength(0);
  });
  it("no sim, cadastra, vende e emite as duas uma vez só", async () => {
    const [r, outra] = await Promise.all([atalhoFoto({ ...o, modelo: fala("{}"), mensagem: "sim" }), atalhoFoto({ ...o, modelo: fala("{}"), mensagem: "sim" })]);
    expect(outra).toBeNull();
    expect(r!.texto).toMatch(/Nota de produto.*autorizada[\s\S]*Nota de serviço.*autorizada/);
    expect(r!.feitos.filter((x) => x.startsWith("arquivo: "))).toHaveLength(2);
    const venda = g.gravou.filter(([c]) => c === "/v1/vendas").at(-1)![1] as { pagamentos: { forma: string; valor: number }[]; itens: { quantidade: number }[] };
    expect(venda.pagamentos).toEqual([{ forma: "pix", valor: 31000 }]);
    expect(venda.itens[0]!.quantidade).toBe(2000);
    expect(g.gravou.filter(([c]) => c === "/v1/nfse" || c.endsWith("/nfe"))).toHaveLength(2);
  });
  it("nota de fornecedor e foto de outra coisa vão para o agente", async () => {
    const arquivos = [{ nome: "x.png", base64: "AA==" }];
    expect(await atalhoFoto({ ...o, modelo: fala(JSON.stringify(FOLHA)), mensagem: "lança essa nota de compra", arquivos })).toBeNull();
    expect(await atalhoFoto({ ...o, modelo: fala('{"assunto":"outro","itens":[]}'), mensagem: "o que é isso?", arquivos })).toBeNull();
    expect(lerJsonFoto("não consegui ler")).toBeNull();
  });
});

describe("combo de planejamento", () => {
  it("separa o pedido difícil do dia a dia", () => {
    for (const t of ["De qual fornecedor eu compro para pagar menos imposto?", "Como aumentar a receita esse mês?", "Compare as vendas de novembro e outubro"]) expect(ehDificil(t), t).toBe(true);
    for (const t of ["quanto vendi hoje?", "cadastra a cliente Ana", "cancela a venda 12", "bom dia"]) expect(ehDificil(t), t).toBe(false);
  });
  it("mede o gasto; a IA da casa não gasta", () => {
    const sse = 'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-5-5","usage":{"input_tokens":1000,"cache_read_input_tokens":10000,"output_tokens":1}}}\n\ndata: {"type":"message_delta","usage":{"output_tokens":500}}\n';
    const { modelo, uso } = lerUsoAnthropic(sse);
    expect([modelo, uso.entrada, uso.saida, uso.cacheLeitura]).toEqual(["claude-sonnet-5-5", 1000, 500, 10000]);
    expect(custoDoUso(modelo, uso)).toBe(80); // US$ 0,0080
    expect(custoDoUso("claude-haiku-4-5-20251001", uso)).toBe(45);
    expect(custoDoUso("claude-haiku-5-5", uso)).toBe(5);
    expect(custoDoUso("rt-geral", uso)).toBe(0);
  });
  it("cai para o modelo do dia a dia quando o forte não responde", async () => {
    const quebrado: ModeloIa = { async *responder() { throw new Error("401"); } };
    let t = "";
    for await (const p of comReserva(quebrado, fala("oi")).responder([])) t += String(p);
    expect(t).toBe("oi");
  });
  it("agente: combo recusou, a tarefa segue com a chave da empresa; pedido malfeito volta como veio", async () => {
    const vistos: [string, string][] = [];
    let status = 401;
    const p = criarPlanejador({ agora: () => 0 } as never, { url: "http://r", chave: "forte", combo: "casa-rt-planejar", fetch: (async (_u: string, i: RequestInit) => {
      const ch = (i.headers as Record<string, string>)["x-api-key"]!;
      vistos.push([ch, JSON.parse(String(i.body)).model]);
      return new Response("{}", { status: ch === "forte" ? status : 200 });
    }) as never });
    const ir = () => p.repassar("t", "messages/count_tokens", { model: "x" }, new Headers(), undefined, async () => ({ chave: "empresa", combo: "caixai" }));
    expect((await ir()).status).toBe(200);
    expect(vistos).toEqual([["forte", "casa-rt-planejar"], ["empresa", "caixai"]]);
    status = 400;
    expect((await ir()).status).toBe(400);
    expect(vistos).toHaveLength(3);
  });
});

describe("porteiro: o sim não deixa passar mentira", async () => {
  const { avaliarLaco } = await import("../src/servicos/porteiro.js");
  it("depois do sim, 'lancei' sem gravar sobe para o agente", () => {
    expect(avaliarLaco({ pergunta: "Sim, pode fazer tudo.", texto: "Lancei a nota como conta a pagar: R$ 1.840,50.", feitos: 0, arquivos: 0 })).toBe("disse_fez_sem_fazer");
    expect(avaliarLaco({ pergunta: "Sim, pode fazer tudo.", texto: "Lancei a nota.", feitos: 1, arquivos: 0 })).toBeNull();
  });
});

describe("ferramentas camufladas do 9Router", () => {
  it("Read_ide volta a ser Read; texto comum fica igual", () => {
    expect(tirarCamuflagem('data: {"type":"content_block_start","content_block":{"type":"tool_use","id":"t1","name":"mcp__caixai__chamar_api_ide","input":{}}}')).toContain('"name":"mcp__caixai__chamar_api"');
    expect(tirarCamuflagem('{"name": "Read_ide"}')).toBe('{"name": "Read"}');
    expect(tirarCamuflagem('{"text":"arquivo Read_ide"}')).toBe('{"text":"arquivo Read_ide"}');
  });
});

describe("tipo da foto pelo conteúdo", async () => {
  const { tipoImagem } = await import("../src/servicos/atalhoFoto.js");
  it("PNG chamado de .jpeg continua PNG", () => {
    expect(tipoImagem(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]).toString("base64"), "jpeg")).toBe("image/png");
    expect(tipoImagem(Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64"), "png")).toBe("image/jpeg");
  });
});

describe("NCM resolvido na hora", async () => {
  const { resolverNcm } = await import("../src/servicos/atalhoFoto.js");
  const lista = { "8708": [{ codigo: "87083090", nome: "Freios (outros)" }, { codigo: "87089990", nome: "Outras partes (outros)" }] } as Record<string, { codigo: string; nome: string }[]>;
  const chamar = (async (c: string) => ({ status: 200, json: { itens: c.includes("apelido") ? [{ codigo: "11111111", nome: "x", apelido: "x" }] : (lista[decodeURIComponent(c.split("q=")[1]!)] ?? []) } })) as never;
  const fala = (...r: string[]): ModeloIa => { let i = 0; return { async *responder() { yield r[i++] ?? ""; } }; };
  it("posição pelo modelo e código só de dentro da lista oficial", async () => {
    expect(await resolverNcm("pastilha de freio dianteira", chamar, fala("8708", "87083090"))).toBe("87083090");
    expect(await resolverNcm("pastilha de freio dianteira", chamar, fala("8708", "99999999"))).toBeNull();
    expect(await resolverNcm("tem apelido", chamar, null)).toBe("11111111");
  });
});
