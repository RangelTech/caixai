import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Farmácia: o farmacêutico lança no balcão (com a receita), o caixa puxa a pré-venda, junta a perfumaria e recebe;
// o período vai ao SNGPC pela API da ANVISA.
describe("farmácia: balcão -> caixa -> SNGPC", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let loja: string;
  let clona: string;
  let shampoo: string;
  const agora = Date.UTC(2026, 11, 2, 15);
  const chamadas: { url: string; corpo: string | null; auth: string | null }[] = [];
  const anvisa = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    chamadas.push({ url: u, corpo: (init?.body as string) ?? null, auth: (init?.headers as Record<string, string> | undefined)?.authorization ?? null });
    if (u.endsWith("/v1/Authentication/GetToken")) return new Response(JSON.parse(String(init!.body)).password === "certa" ? "tok-123" : "", { status: JSON.parse(String(init!.body)).password === "certa" ? 200 : 401 });
    if (u.endsWith("/v1/FileXml/EnviarArquivoXmlSNGPC")) return Response.json({ sucess: true, result: { message: "Arquivo recebido com sucesso", statusCode: 200, retorno: "HASH-ABC" } });
    if (u.includes("/ConsultaDadosArquivoXml/")) return Response.json({ sucess: true, result: { message: "ok", statusCode: 200, retorno: { hash: "HASH-ABC", validado: "S" } } });
    return new Response("?", { status: 404 });
  }) as typeof fetch;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(t);
    } catch {
      json = t;
    }
    return { status: r.status, json };
  };
  const receita = {
    produto_id: "",
    prescritor: "Dr. Paulo Reis",
    conselho: "CRM",
    numero_conselho: "8899",
    uf_conselho: "GO",
    data_receita: "2026-12-01",
    paciente: "Carla Mendes",
    comprador_documento: "4455667",
    comprador_tipo_doc: "2",
    comprador_orgao: "SSP",
    comprador_uf: "GO",
    numero_notificacao: "GO0012345",
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 9) }, sngpc: { base: "https://anvisa.teste", fetch: anvisa } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Drogaria Central", nome: "Rita", email: "rita@d.com", senha: "senha-forte-1" }) })).json()).token;
    await req("PUT", "/v1/fiscal/config", { cnpj: "65.505.647/0001-10", ie: "110042490114", regime: "simples", razao_social: "Drogaria Central Ltda", endereco: { logradouro: "Rua A", numero: "1", bairro: "Centro", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74000-000" } });
    const t = await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow());
    loja = (await a.semTenant((tx) => tx.selectFrom("loja").select("id").where("tenant_id", "=", t.id).executeTakeFirstOrThrow())).id;
    clona = (await req("POST", "/v1/produtos", { descricao: "Clonazepam 2mg 30 comp", preco: 1890, ncm: "30049069" })).json.id;
    shampoo = (await req("POST", "/v1/produtos", { descricao: "Shampoo anticaspa 200ml", preco: 2490, ncm: "33051000" })).json.id;
    await req("PUT", `/v1/produtos/${clona}/farmacia`, { registro_ms: "1.0235.0352.012-2", tarja: "preta", lista_344: "B1", unidade_sngpc: "1" });
    // entrada pela NF de compra do distribuidor (lote L77)
    const usuario = (await a.semTenant((tx) => tx.selectFrom("usuario").select("id").executeTakeFirstOrThrow())).id;
    await a.emTenant(t.id, async (tx) => {
      const forn = uuidv7();
      await tx.insertInto("fornecedor").values({ id: forn, tenant_id: t.id, nome: "Distribuidora Saúde", documento: "11222333000181", telefone: null, email: null, observacao: null, ativo: 1, busca: "distribuidora saude", banco_json: null, ...a.controle() }).execute();
      const nota = uuidv7();
      await tx.insertInto("entrada_nota").values({ id: nota, tenant_id: t.id, loja_id: loja, fornecedor_id: forn, chave: "5".repeat(44), numero: 7781, serie: 1, emissao: "2026-12-01T10:00:00-03:00", total: 100000, status: "lancada", xml: "<x/>", usuario_id: usuario, momento: agora - 3_600_000, lancada_em: agora - 3_600_000, ...a.controle() }).execute();
      const lote = uuidv7();
      await tx.insertInto("estoque_lote").values({ id: lote, tenant_id: t.id, loja_id: loja, produto_id: clona, lote: "L77", fabricacao: null, validade: "2028-01-31", momento: agora - 3_600_000, ...a.controle() }).execute();
      await tx.insertInto("estoque_mov").values({ id: uuidv7(), tenant_id: t.id, loja_id: loja, produto_id: clona, tipo: "entrada", quantidade: 10_000, custo_unitario: 900, origem_tipo: "entrada_nota", origem_id: nota, motivo: null, usuario_id: usuario, momento: agora - 3_600_000, lote_id: lote, ...a.controle() }).execute();
    });
  });
  afterAll(async () => a.fechar());

  it("balcão: sem receita não sai; com receita gera a pré-venda numerada", async () => {
    expect((await req("POST", "/v1/prevendas", { itens: [{ produto_id: clona, quantidade: 2_000 }] })).json.erro).toBe("receita_obrigatoria");
    const r = await req("POST", "/v1/prevendas", { itens: [{ produto_id: clona, quantidade: 2_000 }], receitas: [{ ...receita, produto_id: clona }] });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ numero: 1, total: 3780 });
    expect((await req("GET", "/v1/prevendas")).json).toHaveLength(1);
  });

  it("caixa: puxa a pré-venda pelo número, junta o shampoo e recebe; a pré-venda fecha", async () => {
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    const pv = (await req("GET", "/v1/prevendas/numero/1")).json;
    expect(pv.itens[0]).toMatchObject({ quantidade: 2_000, produto: { id: clona, descricao: "Clonazepam 2mg 30 comp" } });
    expect(pv.receitas[0]).toMatchObject({ produto_id: clona, numero_notificacao: "GO0012345" });
    const v = await req("POST", "/v1/vendas", { id: uuidv7(), prevenda_id: pv.id, itens: [...pv.itens.map((i: any) => ({ produto_id: i.produto.id, quantidade: i.quantidade })), { produto_id: shampoo, quantidade: 1_000 }], pagamentos: [{ forma: "dinheiro", valor: 3780 + 2490 }], receitas: pv.receitas });
    expect(v.status).toBe(201);
    expect((await req("GET", "/v1/prevendas/numero/1")).json.erro).toBe("prevenda_fechada");
    expect((await req("GET", "/v1/prevendas")).json).toHaveLength(0);
  });

  it("SNGPC: prévia sem pendência, arquivo no leiaute, envio e validação pelo hash", async () => {
    const pr = (await req("GET", "/v1/farmacia/sngpc/previa?inicio=2026-12-01&fim=2026-12-07")).json;
    expect(pr).toMatchObject({ entradas: 1, vendas: 1, perdas: 0, pendencias: [] });
    expect((await req("POST", "/v1/farmacia/sngpc/enviar", { inicio: "2026-12-01", fim: "2026-12-07" })).json.erro).toBe("sngpc_sem_config");
    expect((await req("PUT", "/v1/farmacia/sngpc/config", { cpf_rt: "123.456.789-09", nome_rt: "Rita Farm", email: "rt@d.com", usuario: "rita.rt", senha: "certa" })).status).toBe(200);
    expect((await req("GET", "/v1/farmacia/sngpc/config")).json).toMatchObject({ cpf_rt: "12345678909", tem_senha: true });
    const arq = await req("GET", "/v1/farmacia/sngpc/arquivo?inicio=2026-12-01&fim=2026-12-07");
    expect(arq.json).toContain("<notaFiscalEntradaMedicamento><numeroNotaFiscal>7781</numeroNotaFiscal><tipoOperacaoNotaFiscal>1</tipoOperacaoNotaFiscal><dataNotaFiscal>2026-12-01</dataNotaFiscal><cnpjOrigem>11222333000181</cnpjOrigem><cnpjDestino>65505647000110</cnpjDestino>");
    expect(arq.json).toContain("<tipoReceituarioMedicamento>2</tipoReceituarioMedicamento><numeroNotificacaoMedicamento>GO0012345</numeroNotificacaoMedicamento>");
    expect(arq.json).toContain("<numeroLoteMedicamento>L77</numeroLoteMedicamento><quantidadeMedicamento>2</quantidadeMedicamento>");
    expect(arq.json).not.toContain("Shampoo");
    const env = await req("POST", "/v1/farmacia/sngpc/enviar", { inicio: "2026-12-01", fim: "2026-12-07" });
    expect(env.status).toBe(201);
    expect(env.json).toMatchObject({ status: "enviado", hash: "HASH-ABC" });
    const envio = chamadas.find((c) => c.url.endsWith("EnviarArquivoXmlSNGPC"))!;
    expect(envio.auth).toBe("Bearer tok-123");
    expect(Buffer.from(JSON.parse(envio.corpo!), "base64").toString("latin1")).toContain("<cnpjEmissor>65505647000110</cnpjEmissor><cpfTransmissor>12345678909</cpfTransmissor>");
    const cons = await req("POST", `/v1/farmacia/sngpc/envios/${env.json.id}/consultar`);
    expect(cons.json.status).toBe("validado");
    expect(chamadas.at(-1)!.url).toBe("https://anvisa.teste/v1/FileXml/ConsultaDadosArquivoXml/rt%40d.com/65505647000110/HASH-ABC");
    expect((await req("GET", "/v1/farmacia/sngpc/envios")).json[0]).toMatchObject({ status: "validado", tipo: "movimentacao" });
  });

  it("perda de controlado vai ao SNGPC com o motivo; inventário pelo saldo do lote", async () => {
    const lote = (await req("GET", `/v1/estoque/lotes?produto_id=${clona}`)).json[0];
    expect(lote).toMatchObject({ lote: "L77", saldo: 8_000 });
    expect((await req("POST", "/v1/farmacia/perda", { produto_id: clona, lote_id: lote.lote_id, quantidade: 1_000, motivo: "2" })).status).toBe(201);
    const arq = await req("GET", "/v1/farmacia/sngpc/arquivo?inicio=2026-12-01&fim=2026-12-07");
    expect(arq.json).toContain("<saidaMedicamentoPerda><motivoPerdaMedicamento>2</motivoPerdaMedicamento>");
    const inv = await req("GET", "/v1/farmacia/sngpc/arquivo?tipo=inventario&inicio=2026-12-02");
    expect(inv.json).toContain("<mensagemSNGPCInventario");
    expect(inv.json).toContain("<numeroLoteMedicamento>L77</numeroLoteMedicamento><quantidadeMedicamento>7</quantidadeMedicamento>");
  });

  it("venda sem documento do comprador aparece como pendência e o envio trava", async () => {
    await req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: clona, quantidade: 1_000 }], pagamentos: [{ forma: "dinheiro", valor: 1890 }], receitas: [{ ...receita, produto_id: clona, comprador_documento: null, comprador_tipo_doc: null }] });
    const pr = (await req("GET", "/v1/farmacia/sngpc/previa?inicio=2026-12-01&fim=2026-12-07")).json;
    expect(pr.pendencias[0]).toMatchObject({ produto: "Clonazepam 2mg 30 comp", falta: ["documento de quem comprou"] });
    expect((await req("POST", "/v1/farmacia/sngpc/enviar", { inicio: "2026-12-01", fim: "2026-12-07" })).json.erro).toBe("sngpc_pendente");
  });

  it("casos ruins: receita vencida, número que não existe, pré-venda cancelada, balconista não recebe", async () => {
    const amox = (await req("POST", "/v1/produtos", { descricao: "Amoxicilina 500mg", preco: 2590, ncm: "30042099" })).json.id;
    await req("PUT", `/v1/produtos/${amox}/farmacia`, { registro_ms: "1057301230015", tarja: "vermelha_retencao", lista_344: "ANTIMICROBIANO" });
    const venc = await req("POST", "/v1/prevendas", { itens: [{ produto_id: amox, quantidade: 1_000 }], receitas: [{ ...receita, produto_id: amox, data_receita: "2026-11-10" }] });
    expect(venc.json.erro).toBe("receita_invalida");
    expect(venc.json.mensagem).toMatch(/10 dias/);
    expect((await req("GET", "/v1/prevendas/numero/999")).status).toBe(404);
    const pv = (await req("POST", "/v1/prevendas", { itens: [{ produto_id: shampoo, quantidade: 1_000 }] })).json;
    expect((await req("POST", `/v1/prevendas/${pv.id}/cancelar`)).status).toBe(200);
    expect((await req("GET", `/v1/prevendas/numero/${pv.numero}`)).json.erro).toBe("prevenda_fechada");
    expect((await req("POST", "/v1/vendas", { id: uuidv7(), prevenda_id: pv.id, itens: [{ produto_id: shampoo, quantidade: 1_000 }], pagamentos: [{ forma: "dinheiro", valor: 2490 }] })).json.erro).toBe("prevenda_fechada");
    // balconista: lança pré-venda, mas não vende nem abre o caixa
    const perfis = (await req("GET", "/v1/perfis")).json as { id: string; nome: string }[];
    const balc = perfis.find((p) => p.nome.startsWith("Balcão"))!;
    expect((await req("POST", "/v1/usuarios", { nome: "Paulo", email: "paulo@d.com", senha: "Balcao#2026x", perfis: [balc.id], lojas: [loja] })).status).toBe(201);
    const dono = tk;
    tk = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "paulo@d.com", senha: "Balcao#2026x" }) })).json()).token;
    expect((await req("GET", "/v1/pdv/produto?codigo=" + encodeURIComponent((await a.semTenant((tx) => tx.selectFrom("produto").select("codigo").where("id", "=", shampoo).executeTakeFirstOrThrow())).codigo))).status).toBe(200);
    expect((await req("POST", "/v1/prevendas", { itens: [{ produto_id: shampoo, quantidade: 2_000 }] })).status).toBe(201);
    expect((await req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: shampoo, quantidade: 1_000 }], pagamentos: [{ forma: "dinheiro", valor: 2490 }] })).status).toBe(403);
    expect((await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 })).status).toBe(403);
    expect((await req("GET", "/v1/farmacia/sngpc/config")).status).toBe(403);
    tk = dono;
  });
});
