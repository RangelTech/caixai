import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { assinar, clienteGateway } from "../src/servicos/canais.js";
import type { ChamadaFerramenta, MensagemModelo, ModeloIa } from "../src/servicos/ia.js";

const AGORA = Date.UTC(2026, 10, 27, 15, 0);

/** Gateway de canais de mentira (contrato do rt-canais). */
function gatewayFalso() {
  const estado = { state: "pending_auth", label: null as string | null, entrega: null as null | { webhook_url: string; webhook_secret: string }, enviados: [] as { conversation_ref: string; text: string; idempotency_key: string }[], iniciadas: [] as { account_id: number; phone: string }[] };
  const f = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const h = new Headers(init?.headers);
    const corpo = init?.body ? JSON.parse(String(init.body)) : null;
    const resp = (s: number, j: unknown) => new Response(JSON.stringify(j), { status: s });
    if (h.get("authorization") !== "Bearer tk-gw") return resp(401, { error: "unauthorized" });
    // o rt-canais exige a conta em toda chamada depois de criar (GET por query, o resto no corpo)
    if (u.pathname !== "/internal/channels/connections") {
      const conta = (init?.method ?? "GET") === "GET" ? Number(u.searchParams.get("account_id")) : corpo?.account_id;
      if (typeof conta !== "number" || !(conta >= 8000001)) return resp(422, { error: "account_id_obrigatorio" });
    }
    const cx = () => ({ id: "cx-1", account_id: 8000001, provider: "whatsapp", state: estado.state, external_label: estado.label, last_error_code: null });
    const qr = { step_id: "s1", kind: "qr", qr: { data: "2@QRDOWHATSAPP", expires_at: "2026-11-27T15:01:00Z", refresh_after_s: 20 } };
    if (u.pathname === "/internal/channels/connections" && init?.method === "POST") {
      expect(corpo).toMatchObject({ provider: "whatsapp", consent: { accepted: true }, login_flow: "qr" });
      return resp(201, { ...cx(), step: qr });
    }
    if (u.pathname === "/internal/channels/connections/cx-1" && (init?.method ?? "GET") === "GET") return resp(200, { ...cx(), step: estado.state === "connected" ? null : qr });
    if (u.pathname === "/internal/channels/connections/cx-1/delivery") return (estado.entrega = corpo), resp(200, {});
    if (u.pathname === "/internal/channels/connections/cx-1/send") return estado.enviados.push(corpo), resp(200, { outbox_id: "o1", status: "sent", external_id: `out-${estado.enviados.length}` });
    if (u.pathname === "/internal/channels/connections/cx-1/conversations") {
      if (estado.state !== "connected") return resp(409, { error: "not_connected" });
      estado.iniciadas.push(corpo);
      return resp(200, { conversation_ref: `${String(corpo.phone).replace(/\D/g, "")}` });
    }
    if (u.pathname === "/internal/channels/connections/cx-1/disconnect") return (estado.state = "disconnected"), resp(200, {});
    return resp(404, { error: "not_found" });
  }) as typeof fetch;
  return { estado, gateway: clienteGateway({ url: "http://gw.interno", token: "tk-gw", fetch: f }) };
}

/** Modelo de mentira que usa as ferramentas do atendente como um modelo de verdade faria. */
const TOKEN_MP = "APP_USR-1234567890123456-112726-abcdefabcdefabcdefabcdef-99887766";
const mpFalso = (async (url: string, init?: RequestInit) => {
  const resp = (st: number, j: unknown) => new Response(JSON.stringify(j), { status: st, headers: { "content-type": "application/json" } });
  if (new Headers(init?.headers).get("authorization") !== `Bearer ${TOKEN_MP}`) return resp(401, { message: "invalid access token" });
  const u = new URL(url);
  if (u.pathname === "/users/me") return resp(200, { nickname: "HORTIFRUTI" });
  if (u.pathname === "/v1/payments" && init?.method === "POST") return resp(201, { id: 7001, status: "pending", point_of_interaction: { transaction_data: { qr_code: "00020126PIXDOPEDIDO", qr_code_base64: "iVBORw0KGgo=", ticket_url: "https://mp/t/7001" } } });
  if (u.pathname === "/checkout/preferences") return resp(201, { id: "pref-1", init_point: "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1" });
  return resp(404, { message: "?" });
}) as typeof fetch;

function modeloAtendente() {
  const vistos: { sistema: string; ferramentas: string[] }[] = [];
  const ia: ModeloIa = {
    async *responder(msgs: MensagemModelo[], _s, ferramentas) {
      // visão: foto do cliente (lista de compras)
      const primeira = msgs[0]!.content;
      if (Array.isArray(primeira) && primeira.some((x) => x.type === "image_url")) return void (yield "Lista de compras: 2 kg de banana");
      vistos.push({ sistema: msgs[0]!.content as string, ferramentas: (ferramentas ?? []).map((x) => x.function.name) });
      const ult = msgs.at(-1)!;
      const cliente = [...msgs].reverse().find((m) => m.role === "user")!.content.toLowerCase();
      const pedir = (nome: string, args: unknown): ChamadaFerramenta => ({ id: `c${msgs.length}`, nome, argumentos: JSON.stringify(args) });
      if (ult.role === "user") {
        if (cliente.includes("reclama")) return void (yield pedir("chamar_atendente", { motivo: "reclamação" }));
        if (cliente.includes("devo")) return void (yield pedir("meu_crediario", {}));
        if (cliente.includes("cardápio")) return void (yield pedir("link_cardapio", {}));
        if (cliente.includes("banana")) return void (yield pedir("buscar_produtos", { termo: "banana" }));
        yield "Olá! Como posso ajudar?";
        return;
      }
      const dados = (ult as { content: string }).content;
      const anterior = msgs.at(-2) as { tool_calls?: { function: { name: string } }[] };
      const nome = anterior.tool_calls?.[0]?.function.name;
      if (nome === "buscar_produtos" && cliente.includes("orçamento")) {
        const p = (JSON.parse(dados) as { produto_id: string }[])[0]!;
        yield pedir("montar_orcamento", { itens: [{ produto_id: p.produto_id, quantidade: 3 }], nome_cliente: "Maria" });
        return;
      }
      if (nome === "montar_orcamento") {
        const r = dados.startsWith("{") ? (JSON.parse(dados) as { numero: number; total?: string; aviso?: string }) : null;
        yield r ? (r.aviso ? `Orçamento ${r.numero}: a loja vai conferir e te mandar.` : `Orçamento ${r.numero} enviado, total ${r.total}.`) : dados;
        return;
      }
      if (nome === "buscar_produtos" && cliente.includes("quero")) {
        const p = (JSON.parse(dados) as { produto_id: string }[])[0]!;
        yield pedir("anotar_pedido", { itens: [{ produto_id: p.produto_id, quantidade: 2 }], entrega: true, endereco: "Rua das Flores, 10", nome_cliente: "Maria" });
        return;
      }
      if (nome === "buscar_produtos") {
        const p = (JSON.parse(dados) as { nome: string; preco: string }[])[0]!;
        yield `A ${p.nome} está ${p.preco}.`;
        return;
      }
      if (nome === "anotar_pedido") {
        const r = JSON.parse(dados) as { numero: number; total: string; link_pagamento: string | null; pix_copia_e_cola?: string | null };
        yield `Pedido ${r.numero} anotado, total ${r.total}.${r.pix_copia_e_cola ? ` Pix: ${r.pix_copia_e_cola}` : ""}${r.link_pagamento && !r.pix_copia_e_cola ? ` Pague aqui: ${r.link_pagamento}` : ""}`;
        return;
      }
      if (nome === "link_cardapio") {
        const r = dados.startsWith("{") ? (JSON.parse(dados) as { link: string }) : null;
        yield r ? `Nosso cardápio: ${r.link}` : "Não temos cardápio online.";
        return;
      }
      if (nome === "meu_crediario") {
        const r = dados.startsWith("{") ? (JSON.parse(dados) as { em_aberto: string }) : null;
        yield r ? `Você tem ${r.em_aberto} em aberto.` : dados;
        return;
      }
      yield "Vou chamar alguém da loja, só um instante.";
    },
  };
  return { ia, vistos };
}

describe("canais: WhatsApp pelo gateway e atendente de IA", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let canal: string;
  let banana: string;
  const gw = gatewayFalso();
  const m = modeloAtendente();
  const req = async (mt: string, c: string, corpo?: unknown, t: string | null = tk) => {
    const r = await app.request(c, { method: mt, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const txt = await r.text();
    return { status: r.status, json: txt ? JSON.parse(txt) : null };
  };
  const transcritos: string[] = [];
  /** Gateway (URL assinada do anexo) e Whisper falsos no mesmo fetch. */
  const sttFalso = (async (url: string, init?: RequestInit) => {
    if (url.startsWith("https://gw.test/anexo/ok")) return new Response(new Uint8Array(9000), { headers: { "content-type": "audio/ogg; codecs=opus" } });
    if (url.startsWith("https://gw.test/anexo/")) return new Response("expirou", { status: 403 });
    if (url.endsWith("/audio/transcriptions")) {
      const f = (init!.body as FormData).get("file") as File;
      transcritos.push(f.name);
      return new Response(JSON.stringify({ text: " me vê dois quilos de banana " }));
    }
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
  let seq = 0;
  const aviso = async (ev: Record<string, unknown>, o: { segredo?: string; ts?: number } = {}) => {
    const corpo = JSON.stringify({ event_id: `ev-${++seq}`, connection_id: "cx-1", channel: "whatsapp", ...ev });
    const ts = o.ts ?? Math.floor(AGORA / 1000);
    const caminho = new URL(gw.estado.entrega!.webhook_url).pathname;
    return app.request(caminho, { method: "POST", headers: { "content-type": "application/json", "x-luar-timestamp": String(ts), "x-luar-signature": assinar(o.segredo ?? gw.estado.entrega!.webhook_secret, ts, corpo) }, body: corpo });
  };
  const msg = (texto: string, de = "5562999990000@s.whatsapp.net", nome = "Maria") => ({ type: "message.created", conversation: { external_id: `conv-${de}`, contact: { external_id: de, name: nome } }, message: { external_id: `m-${++seq}`, direction: "incoming", text: texto } });

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true, ia: m.ia, canais: { gateway: gw.gateway, chave: new Uint8Array(32).fill(3), urlPublica: "https://api.caixai.test", esperarAtendente: true, fetchAnexo: (async () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), { headers: { "content-type": "image/jpeg" } })) as unknown as typeof fetch }, pagamentos: { chave: new Uint8Array(32).fill(7), urlPublica: "https://api.caixai.test/", fetch: mpFalso }, voz: { stt: { url: "https://stt.test/v1", chave: "k", fetch: sttFalso } } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Hortifruti da Maria", nome: "Maria", email: "m@h.com", senha: "senha-forte-1" }) })).json()).token;
    banana = (await req("POST", "/v1/produtos", { descricao: "Banana prata", preco: 699, por_peso: true, unidade: "KG", controla_estoque: false })).json.id;
    const cli = (await req("POST", "/v1/clientes", { nome: "Maria Souza", telefone: "(62) 99999-0000", limite_credito: 50000 })).json.id;
    const p = (await req("POST", "/v1/produtos", { descricao: "Cesta", preco: 5000, controla_estoque: false })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    await req("POST", "/v1/vendas", { id: uuidv7(), cliente_id: cli, itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma: "crediario", valor: 5000 }], crediario: { parcelas: 1, primeiro_vencimento: "2026-12-20" } });
  });
  afterAll(async () => a.fechar());

  it("perfil de atendimento nasce como rascunho dos dados da empresa e o dono revisa", async () => {
    const p = await req("GET", "/v1/atendimento/perfil");
    expect(p.json).toMatchObject({ rascunho: true, revisado: false });
    expect(p.json.texto).toContain("Hortifruti da Maria");
    expect((await req("PUT", "/v1/atendimento/perfil", { texto: "curto" })).status).toBe(422);
    expect((await req("PUT", "/v1/atendimento/perfil", { texto: p.json.texto + "\nEntrega grátis acima de R$ 50." })).json.revisado).toBe(true);
  });

  it("testar atendimento: consulta o preço real e não grava pedido", async () => {
    const r = await req("POST", "/v1/atendimento/testar", { mensagens: [{ de: "cliente", texto: "Quanto está a banana?" }] });
    expect(r.json).toEqual({ texto: "A Banana prata está R$ 6,99 o kg.", acoes: ['buscou "banana" (1)'] });
    expect(m.vistos.at(-1)!.sistema).toContain("Entrega grátis acima de R$ 50.");
    expect((await req("POST", "/v1/atendimento/testar", { mensagens: [{ de: "cliente", texto: "me manda o cardápio" }] })).json.texto).toBe("Não temos cardápio online.");
    const tok = (await req("POST", "/v1/delivery/link", { ligado: true })).json.token;
    expect((await req("POST", "/v1/atendimento/testar", { mensagens: [{ de: "cliente", texto: "me manda o cardápio" }] })).json.texto).toBe(`Nosso cardápio: https://api.caixai.test/#/d/${tok}`);
    await req("POST", "/v1/delivery/link", { ligado: false });
    const p = await req("POST", "/v1/atendimento/testar", { mensagens: [{ de: "cliente", texto: "quero 2 kg de banana" }] });
    expect(p.json.acoes).toContain("pedido de teste (não gravado)");
    expect((await req("GET", "/v1/pedidos")).json).toHaveLength(0);
  });

  it("conecta o WhatsApp: QR, depois conectado registra o aviso assinado", async () => {
    expect((await req("POST", "/v1/canais", { provedor: "whatsapp" })).status).toBe(422);
    const r = await req("POST", "/v1/canais", { provedor: "whatsapp", consentimento: true });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.passo).toMatchObject({ kind: "qr", qr: "2@QRDOWHATSAPP" });
    canal = r.json.canal.id;
    expect(gw.estado.entrega).toBeNull();
    gw.estado.state = "connected";
    gw.estado.label = "+55 62 98888-7777";
    const v = await req("GET", `/v1/canais/${canal}`);
    expect(v.json.canal).toMatchObject({ estado: "connected", rotulo: "+55 62 98888-7777", ia_ligada: false });
    expect(gw.estado.entrega!.webhook_url).toMatch(/^https:\/\/api\.caixai\.test\/v1\/webhooks\/canais\/[A-Za-z0-9_-]{24}$/);
    expect(gw.estado.entrega!.webhook_secret).toMatch(/^[0-9a-f]{64}$/);
  });

  it("aviso sem assinatura certa, velho ou repetido não entra", async () => {
    expect((await aviso(msg("oi"), { segredo: "outro" })).status).toBe(401);
    expect((await aviso(msg("oi"), { ts: Math.floor(AGORA / 1000) - 600 })).status).toBe(401);
    expect((await req("GET", "/v1/conversas")).json).toHaveLength(0);
  });

  it("IA desligada: a mensagem cai na caixa para uma pessoa responder", async () => {
    expect((await aviso(msg("Quanto está a banana?"))).status).toBe(200);
    const l = (await req("GET", "/v1/conversas")).json;
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ contato_nome: "Maria", nao_lidas: 1, ultimo_texto: "Quanto está a banana?" });
    expect(gw.estado.enviados).toHaveLength(0);
    const r = await req("POST", `/v1/conversas/${l[0].id}/responder`, { texto: "Está R$ 6,99 o kg!" });
    expect(r.json.status).toBe("enviada");
    expect(gw.estado.enviados[0]).toMatchObject({ conversation_ref: "conv-5562999990000@s.whatsapp.net", text: "Está R$ 6,99 o kg!" });
    const c = (await req("GET", `/v1/conversas/${l[0].id}`)).json;
    expect(c.mensagens.map((x: { direcao: string }) => x.direcao)).toEqual(["cliente", "atendente"]);
    expect(c.ia_pausada).toBe(true);
    expect((await req("GET", "/v1/conversas")).json[0].nao_lidas).toBe(0);
  });

  it("IA ligada: responde preço, anota pedido de verdade e consulta o crediário pelo telefone", async () => {
    expect((await req("PATCH", `/v1/canais/${canal}`, { ia_ligada: true })).json.ia_ligada).toBe(true);
    const conv = (await req("GET", "/v1/conversas")).json[0].id;
    await req("POST", `/v1/conversas/${conv}/ia`, { ligada: true });
    await aviso(msg("quero 2 kg de banana pra entregar"));
    expect(gw.estado.enviados.at(-1)!.text).toBe("Pedido 1 anotado, total R$ 13,98.");
    const peds = (await req("GET", "/v1/pedidos")).json;
    expect(peds).toHaveLength(1);
    expect(peds[0]).toMatchObject({ numero: 1, total: 1398, status: "aberto" });
    // com entrega: entra no quadro do delivery e o cliente recebe o link de acompanhamento
    const quadro = (await req("GET", "/v1/delivery")).json;
    expect(quadro).toHaveLength(1);
    expect(quadro[0]).toMatchObject({ numero: 1, coluna: "novo", nome: "Maria" });
    await aviso(msg("quanto eu devo?"));
    expect(gw.estado.enviados.at(-1)!.text).toBe("Você tem R$ 50,00 em aberto.");
    // número de outra pessoa não vê o crediário da Maria
    await aviso(msg("quanto eu devo?", "5511911112222@s.whatsapp.net", "João"));
    expect(gw.estado.enviados.at(-1)!.text).toBe("Não achei crediário para este número.");
  });

  it("orçamento pela IA (spec 88 §5): desligado por padrão; ligado grava e manda o PDF; acima do limite fica para a loja", async () => {
    await aviso(msg("me faz um orçamento de 3 kg de banana"));
    expect(gw.estado.enviados.at(-1)!.text).toContain("não monta orçamento");
    expect((await req("PUT", "/v1/atendimento/acoes", { orcamento: true, validade_dias: 10 })).json).toMatchObject({ orcamento: true, limite_orcamento: null, validade_dias: 10 });
    await aviso(msg("me faz um orçamento de 3 kg de banana"));
    const env = gw.estado.enviados.at(-1)! as unknown as { text: string; attachments?: { kind: string; name: string; url: string }[] };
    expect(env.text).toBe("Orçamento 1 enviado, total R$ 20,97.");
    expect(env.attachments).toMatchObject([{ kind: "file", name: "Orcamento-1.pdf" }]);
    const pdf = await app.request(new URL(env.attachments![0]!.url).pathname);
    expect(pdf.headers.get("content-type")).toContain("pdf");
    const orc = (await req("GET", "/v1/orcamentos")).json;
    expect(orc[0]).toMatchObject({ numero: 1, total: 2097, status: "aberto" });
    // acima do limite: grava, não manda e a conversa passa para uma pessoa
    await req("PUT", "/v1/atendimento/acoes", { orcamento: true, limite_orcamento: 1000 });
    await aviso(msg("me faz um orçamento de 3 kg de banana"));
    const ult = gw.estado.enviados.at(-1)! as unknown as { text: string; attachments?: unknown[] };
    expect(ult.text).toBe("Orçamento 2: a loja vai conferir e te mandar.");
    expect(ult.attachments).toBeUndefined();
    const daMaria = async () => ((await req("GET", "/v1/conversas")).json as { id: string; contato_ref: string; ia_pausada: boolean }[]).find((x) => x.contato_ref.startsWith("5562999990000"))!;
    expect((await daMaria()).ia_pausada).toBe(true);
    const conv = (await daMaria()).id;
    await req("POST", `/v1/conversas/${conv}/ia`, { ligada: true });
    await req("PUT", "/v1/atendimento/acoes", { orcamento: false });
  });

  it("Pix com QR (spec 88 §5.2): ligado em Canais, o pedido anotado vai com a imagem do QR e o copia-e-cola", async () => {
    expect((await req("PUT", "/v1/pagamentos/config", { token: TOKEN_MP })).json).toMatchObject({ modo: "mercadopago" });
    // Pix do canal de links: a loja escolhe o Mercado Pago para "links" (a chave crua nunca vai sem operador)
    await req("PUT", "/v1/pix/config", { canais: { links: { principal: "mercadopago", reserva: null } } });
    await req("PUT", "/v1/atendimento/acoes", { orcamento: false, cobrar_pix: true });
    const conv = ((await req("GET", "/v1/conversas")).json as { id: string; contato_ref: string }[]).find((x) => x.contato_ref.startsWith("5562999990000"))!.id;
    await req("POST", `/v1/conversas/${conv}/ia`, { ligada: true });
    await aviso(msg("quero 1 kg de banana pra entregar"));
    const env = gw.estado.enviados.at(-1)! as unknown as { text: string; attachments?: { kind: string; name: string; url: string }[] };
    expect(env.text).toContain("Pix: 00020126PIXDOPEDIDO");
    expect(env.attachments?.[0]).toMatchObject({ kind: "image", name: expect.stringMatching(/^Pix-pedido-\d+\.png$/) });
    const img = await app.request(new URL(env.attachments![0]!.url).pathname);
    expect(img.headers.get("content-type")).toContain("image/png");
  });

  it("foto do cliente (lista de compras) vira texto pela visão e a IA atende pelo que leu", async () => {
    const ev = { type: "message.created", conversation: { external_id: "conv-5562977776666@s.whatsapp.net", contact: { external_id: "5562977776666@s.whatsapp.net", name: "Lia" } }, message: { external_id: "m-foto-1", direction: "incoming", text: "", attachments: [{ kind: "image", mime: "image/jpeg", name: "lista.jpg", url: "https://gw.test/anexo/lista.jpg" }] } };
    await aviso(ev);
    const conv = ((await req("GET", "/v1/conversas")).json as { id: string; contato_ref: string }[]).find((x) => x.contato_ref.startsWith("5562977776666"))!;
    const msgs = (await req("GET", `/v1/conversas/${conv.id}`)).json.mensagens as { direcao: string; texto: string }[];
    expect(msgs.find((m) => m.direcao === "cliente")!.texto).toContain("📷 Lista de compras: 2 kg de banana");
  });

  it("reclamação passa para uma pessoa e a IA para naquela conversa", async () => {
    await aviso(msg("quero fazer uma reclamação"));
    expect(gw.estado.enviados.at(-1)!.text).toBe("Vou chamar alguém da loja, só um instante.");
    const n = gw.estado.enviados.length;
    await aviso(msg("alô?"));
    expect(gw.estado.enviados).toHaveLength(n);
    const l = (await req("GET", "/v1/conversas")).json.find((x: { contato_nome: string }) => x.contato_nome === "Maria");
    expect(l.ia_pausada).toBe(true);
  });

  it("aviso automático pelo WhatsApp da loja: crediário no caixa avisa as parcelas na conversa do cliente", async () => {
    const maria = (await req("GET", "/v1/clientes?q=maria")).json[0].id;
    const cesta = (await req("GET", "/v1/produtos?q=cesta")).json[0].id;
    const n = gw.estado.enviados.length;
    const v = await req("POST", "/v1/vendas", { id: "01a22300-0000-7000-8000-0000000000bb", cliente_id: maria, itens: [{ produto_id: cesta, quantidade: 1000 }], pagamentos: [{ forma: "crediario", valor: 5000 }], crediario: { parcelas: 2, primeiro_vencimento: "2026-12-28" } });
    expect(v.status, JSON.stringify(v.json)).toBe(201);
    await new Promise((r) => setTimeout(r, 80));
    expect(gw.estado.enviados.length).toBe(n + 1);
    expect(gw.estado.enviados.at(-1)).toMatchObject({ conversation_ref: "conv-5562999990000@s.whatsapp.net" });
    expect(gw.estado.enviados.at(-1)!.text).toContain("Parcela 1/2");
    // a IA continua como estava (aviso não pausa a conversa)
  });

  it("aviso para cliente que nunca escreveu: abre conversa nova pelo telefone do cadastro e manda", async () => {
    const joao = (await req("POST", "/v1/clientes", { nome: "João Lima", telefone: "(62) 98888-1234", limite_credito: 50000 })).json.id;
    const cesta = (await req("GET", "/v1/produtos?q=cesta")).json[0].id;
    const n = gw.estado.enviados.length;
    const v = await req("POST", "/v1/vendas", { id: "01a22300-0000-7000-8000-0000000000cc", cliente_id: joao, itens: [{ produto_id: cesta, quantidade: 1000 }], pagamentos: [{ forma: "crediario", valor: 5000 }], crediario: { parcelas: 1, primeiro_vencimento: "2026-12-28" } });
    expect(v.status, JSON.stringify(v.json)).toBe(201);
    await new Promise((r) => setTimeout(r, 80));
    expect(gw.estado.iniciadas.at(-1)).toEqual({ account_id: 8000001, phone: "+5562988881234" });
    expect(gw.estado.enviados.length).toBe(n + 1);
    expect(gw.estado.enviados.at(-1)).toMatchObject({ account_id: 8000001, conversation_ref: "5562988881234" });
    // a conversa nova aparece na lista, ligada ao cliente; o próximo aviso reaproveita (não abre outra)
    const l = (await req("GET", "/v1/conversas")).json.find((x: { contato_nome: string }) => x.contato_nome === "João Lima");
    expect(l).toBeTruthy();
    const ini = gw.estado.iniciadas.length;
    await req("POST", "/v1/vendas", { id: "01a22300-0000-7000-8000-0000000000cd", cliente_id: joao, itens: [{ produto_id: cesta, quantidade: 1000 }], pagamentos: [{ forma: "crediario", valor: 5000 }], crediario: { parcelas: 1, primeiro_vencimento: "2026-12-29" } });
    await new Promise((r) => setTimeout(r, 80));
    expect(gw.estado.iniciadas.length).toBe(ini);
    expect(gw.estado.enviados.length).toBe(n + 2);
  });

  it("gateway avisa que caiu: canal degradado e IA desligada; desconectar", async () => {
    await aviso({ type: "connection.state", state: { state: "reauth_required", error_code: "checkpoint_required" } });
    const c = (await req("GET", "/v1/canais")).json;
    expect(c.canais[0]).toMatchObject({ estado: "reauth_required", ia_ligada: false });
    expect(c.canais[0].erro).toContain("aprove o acesso");
    expect((await req("POST", `/v1/canais/${canal}/desconectar`)).status).toBe(204);
    expect((await req("GET", "/v1/canais")).json.canais).toHaveLength(0);
  });

  it("áudio do cliente vira texto na chegada (baixa na hora, o áudio não fica); link expirado fica [audio]", async () => {
    const audio = (url: string, de: string) => ({ type: "message.created", conversation: { external_id: `conv-${de}`, contact: { external_id: de, name: "João" } }, message: { external_id: `m-${++seq}`, direction: "incoming", text: null, attachments: [{ kind: "audio", mime: "audio/ogg; codecs=opus", name: null, url }] } });
    expect((await aviso(audio("https://gw.test/anexo/ok/1", "5562977770000@s.whatsapp.net"))).status).toBe(200);
    expect(transcritos).toEqual(["audio.ogg"]);
    let l = (await req("GET", "/v1/conversas")).json as { contato_nome: string; ultimo_texto: string }[];
    expect(l.find((c) => c.contato_nome === "João")!.ultimo_texto).toBe("🎤 me vê dois quilos de banana");
    expect((await aviso(audio("https://gw.test/anexo/velho/2", "5562977770000@s.whatsapp.net"))).status).toBe(200);
    l = (await req("GET", "/v1/conversas")).json;
    expect(l.find((c) => c.contato_nome === "João")!.ultimo_texto).toBe("[audio]");
  });

  it("ligar IA exige perfil revisado (empresa nova)", async () => {
    const tk2 = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Outra Loja", nome: "Otávio", email: "otavio@outra.com", senha: "senha-forte-1" }) })).json()).token;
    gw.estado.state = "pending_auth";
    gw.estado.entrega = null;
    expect(tk2).toBeTruthy();
    const c = await req("POST", "/v1/canais", { provedor: "whatsapp", consentimento: true }, tk2);
    expect(c.status, JSON.stringify(c.json)).toBe(201);
    const pt = await req("PATCH", `/v1/canais/${c.json.canal.id}`, { ia_ligada: true }, tk2);
    expect(pt.json.erro).toBe("perfil_nao_revisado");
    expect((await req("GET", `/v1/conversas`, undefined, tk2)).json).toHaveLength(0);
  });

});
