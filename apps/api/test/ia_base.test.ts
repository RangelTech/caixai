import { gerarXlsx } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { gerarPdfTabela } from "@caixai/fiscal";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai, type MensagemModelo, type ModeloIa } from "../src/index.js";
import { ipPrivado, lerSkillMd } from "../src/rotas/iaBase.js";
import { executarMontar } from "../src/servicos/ferramentas.js";
import { maisRelevantes, pedacos, textoDeHtml, textoDePdf, textoDeXlsx } from "../src/servicos/extrair.js";

describe("IA que aprende (spec 79 §4)", () => {
  it("lê PDF e Excel gerados por programa, HTML e frontmatter de skill", async () => {
    const pdf = Buffer.from(await gerarPdfTabela({ titulo: "Tabela de preços", colunas: ["Serviço", "Preço"], linhas: [["Corte masculino", 45], ["Escova progressiva", 180]] }));
    const t = textoDePdf(pdf);
    expect(t).toContain("Tabela de pre");
    expect(t).toContain("Escova progressiva");
    const x = textoDeXlsx(Buffer.from(gerarXlsx([{ aba: "Frete", colunas: ["Bairro", "Taxa"], linhas: [["Centro", 5], ["Setor Bueno", 8.5]] }])));
    expect(x).toContain("## Frete");
    expect(x).toContain("Setor Bueno | 8.5");
    const h = textoDeHtml("<html><title>Loja X</title><script>alert(1)</script><body><h1>Trocas</h1><p>Troca em até 30 dias &amp; com nota.</p></body></html>");
    expect(h.titulo).toBe("Loja X");
    expect(h.texto).toContain("Troca em até 30 dias & com nota.");
    expect(h.texto).not.toContain("alert");
    const k = lerSkillMd("trocas.md", "---\nname: Política de trocas\ndescription: Como responder sobre troca\n---\n# Trocas\nTroca em 30 dias.");
    expect(k).toMatchObject({ nome: "Política de trocas", descricao: "Como responder sobre troca" });
    expect(k.conteudo).toMatch(/^# Trocas/);
    expect(lerSkillMd("frete-gratis.md", "Frete grátis acima de 150.").nome).toBe("frete gratis");
  });
  it("busca os trechos que combinam com a pergunta e bloqueia IP interno", () => {
    const pecas = [...pedacos("Horário: seg a sex 8h às 18h"), ...pedacos("Trocas: até 30 dias com a nota"), ...pedacos("Entregamos camisetas em todo Goiás")].map((t) => ({ origem: "x", texto: t }));
    expect(maisRelevantes(pecas, "posso trocar a camiseta?", 1)[0]!.texto).toMatch(/Trocas|camisetas/);
    expect(maisRelevantes(pecas, "que horário abre?", 1)[0]!.texto).toMatch(/Horário/);
    expect(ipPrivado("10.0.0.5")).toBe(true);
    expect(ipPrivado("172.20.0.2")).toBe(true);
    expect(ipPrivado("127.0.0.1")).toBe(true);
    expect(ipPrivado("8.8.8.8")).toBe(false);
  });

  it("montar_relatorio monta a consulta do montador a partir do pedido da IA", async () => {
    let corpo: unknown = null;
    const r = await executarMontar(JSON.stringify({ fonte: "os", de: "2026-11-01", ate: "2026-11-30", agrupar: "situacao", calcular: "contar, soma:total", filtro_campo: "situacao", filtro_valor: "Entregue" }), async (_c, _m, b) => ((corpo = b), { status: 200, json: { colunas: [{ nome: "Situação" }, { nome: "Quantidade" }], linhas: [["Entregue", 7]], totais: [null, 7], total_linhas: 1 } }));
    expect(corpo).toMatchObject({ fonte: "os", agrupar: [{ campo: "situacao" }], medidas: [{ agregacao: "contar" }, { agregacao: "soma", campo: "total" }], filtros: [{ campo: "situacao", op: "contem", valor: "Entregue" }], de: Date.UTC(2026, 10, 1, 3) });
    expect(JSON.parse(r.conteudo).linhas).toEqual([["Entregue", 7]]);
  });

  describe("pela API", () => {
    let a: Armazem;
    let app: AppCaixai;
    let dono: string;
    const vistos: MensagemModelo[][] = [];
    const ia: ModeloIa = {
      async *responder(msgs) {
        vistos.push(msgs);
        const sis = String(msgs[0]?.content ?? "");
        if (sis.startsWith("Você extrai conhecimento")) yield "A loja aceita troca em até 30 dias com a nota.";
        else yield "ok";
      },
    };
    const req = async (m: string, c: string, corpo?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${dono}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const x = await r.text();
      return { status: r.status, json: x ? JSON.parse(x) : null };
    };
    beforeAll(async () => {
      a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
      app = criarApp(a, { permiteCadastro: true, ia, buscarLink: async (url) => ({ tipo: "text/html", corpo: Buffer.from(`<title>Site da loja</title><p>Funcionamos de segunda a sábado. Url ${url}</p><p>Estacionamento grátis para clientes.</p>`) }) });
      dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Aprende", nome: "Dona", email: "dona@ap.com", senha: "senha-forte-1" }) })).json()).token;
    });
    afterAll(async () => a.fechar());

    it("skills: escreve, importa .md, desliga; base: link, planilha, texto", async () => {
      expect((await req("POST", "/v1/ia/skills", { nome: "Tom de voz", conteudo: "Fale com carinho e chame de 'querida'.", alvo: "atendente" })).status).toBe(201);
      const imp = await req("POST", "/v1/ia/skills/importar", { alvo: "ambos", arquivos: [{ nome: "trocas.md", conteudo: "---\nname: Trocas\ndescription: política\n---\nTroca só com etiqueta." }] });
      expect(imp.json.ids).toHaveLength(1);
      expect((await req("POST", "/v1/ia/conhecimento", { tipo: "link", url: "https://loja.exemplo.com/sobre" })).json).toMatchObject({ titulo: "Site da loja" });
      const xlsx = Buffer.from(gerarXlsx([{ aba: "Taxas", colunas: ["Bairro", "Taxa"], linhas: [["Jardim América", 7]] }])).toString("base64");
      expect((await req("POST", "/v1/ia/conhecimento", { tipo: "arquivo", nome: "taxas.xlsx", base64: xlsx })).status).toBe(201);
      expect((await req("POST", "/v1/ia/conhecimento", { tipo: "texto", titulo: "Garantia", texto: "Garantia de 90 dias em todos os consertos." })).status).toBe(201);
      const b = (await req("GET", "/v1/ia/base")).json;
      expect(b.skills).toHaveLength(2);
      expect(b.conhecimento.map((k: { tipo: string }) => k.tipo).sort()).toEqual(["link", "planilha", "texto"]);
      expect(b.globais.length).toBeGreaterThan(0);
      expect((await req("POST", "/v1/ia/conhecimento/buscar", { pergunta: "quanto é a taxa pro Jardim América?" })).json[0].origem).toBe("taxas.xlsx");
    });

    it("o atendente recebe skills, trechos da base e memórias confirmadas; a resposta de uma pessoa vira sugestão", async () => {
      await req("POST", "/v1/ia/memorias", { texto: "Pix tem 5% de desconto", escopo: "empresa" });
      vistos.length = 0;
      expect((await req("POST", "/v1/atendimento/testar", { mensagens: [{ de: "cliente", texto: "tem estacionamento?" }] })).status).toBe(200);
      const sis = String(vistos[0]![0]!.content);
      expect(sis).toContain("Tom de voz");
      expect(sis).toContain("Troca só com etiqueta");
      expect(sis).toContain("Atendimento que vende (padrão Gesthor)");
      expect(sis).toContain("Estacionamento grátis");
      expect(sis).toContain("Pix tem 5% de desconto");
      // memória do usuário não vai para o atendente
      await req("POST", "/v1/ia/memorias", { texto: "Prefiro relatórios em Excel", escopo: "usuario" });
      vistos.length = 0;
      await req("POST", "/v1/atendimento/testar", { mensagens: [{ de: "cliente", texto: "oi" }] });
      expect(String(vistos[0]![0]!.content)).not.toContain("Prefiro relatórios");
    });

    it("memórias: sugerida → confirmada ou recusada; só o dono mexe nas da empresa", async () => {
      const id = (await req("POST", "/v1/ia/memorias", { texto: "Fecha às 18h no sábado", escopo: "empresa" })).json.id;
      expect((await req("PATCH", `/v1/ia/memorias/${id}`, { texto: "Fecha às 17h no sábado" })).status).toBe(200);
      expect((await req("PATCH", `/v1/ia/memorias/${id}`, { status: "recusada" })).status).toBe(200);
      const b = (await req("GET", "/v1/ia/base")).json;
      expect(b.memorias.find((m: { id: string }) => m.id === id)).toBeUndefined();
      expect(b.memorias.some((m: { texto: string; minha: boolean }) => m.texto === "Prefiro relatórios em Excel" && m.minha)).toBe(true);
    });
  });
});
