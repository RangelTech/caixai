import { serve } from "@hono/node-server";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { criarApp, type AppCaixai } from "../src/index.js";
import { criarPonteVoz, segundosDeVozHoje, type QuemFala } from "../src/servicos/voz.js";

/** Relay de voz falso (mesmo protocolo do 9Router): guarda a chave usada; responde texto ao áudio. */
function relayFalso(o: { recusar?: string } = {}) {
  const wss = new WebSocketServer({ port: 0 });
  const chaves: string[] = [];
  const parametros: string[] = [];
  wss.on("connection", (ws, req) => {
    const chave = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
    chaves.push(chave);
    parametros.push(req.url ?? "");
    if (o.recusar && chave === o.recusar) return ws.close(1011, "conta");
    let n = 0;
    ws.on("message", (raw, bin) => {
      if (bin) ws.send(JSON.stringify({ type: "TranscriptText", data: `fala ${++n}` }));
      else if (String(raw).includes("CloseStream")) ws.send(JSON.stringify({ type: "TranscriptEndpoint" }));
    });
  });
  return { wss, chaves, parametros, url: () => `ws://127.0.0.1:${(wss.address() as AddressInfo).port}` };
}

describe("voz ao vivo: ponte /v1/voz → relay do 9Router (spec 89 §9.2)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  let tenant = "";
  let porta = 0;
  let servidor: ReturnType<typeof serve>;
  const relay = relayFalso({ recusar: "chave-empresa-ruim" });
  let limiteTeste: number | null = null;
  let chaveEmpresa = "chave-empresa";
  const provedores: { provider: string }[] = [];

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, voz: { aoVivo: true, stt: { url: "http://stt.test/v1", chave: "k", fetch: (async () => new Response(JSON.stringify({ text: " lança a conta de luz " }))) as unknown as typeof fetch } } });
    const r = await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Padaria da Voz", nome: "Vera", email: "vera@v.com", senha: "senha-forte-1" }) })).json();
    tk = r.token;
    tenant = r.tenantId ?? (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow())).id;
    // 9Router falso: provedores da empresa e a criação da chave de voz
    const roteadorFetch = (async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/provider-nodes")) return new Response(JSON.stringify({ nodes: [{ id: "no-casa", prefix: "casa" }] }));
      if (url.endsWith("/api/providers")) return new Response(JSON.stringify({ connections: provedores.map((p, i) => ({ id: `c${i}`, provider: p.provider })) }));
      if (url.endsWith("/api/keys") && init?.method === "POST") return new Response(JSON.stringify({ key: chaveEmpresa }));
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    const conferir = async (token: string): Promise<QuemFala | null> => {
      const r2 = await app.request("/v1/eu", { headers: { authorization: `Bearer ${token}` } });
      if (r2.status !== 200) return null;
      const eu = (await r2.json()) as { empresa: { id: string } };
      return { tenantId: eu.empresa.id, liberado: true, limiteSegundosDia: limiteTeste };
    };
    const ponte = criarPonteVoz(a, { url: relay.url(), chaveCasa: "chave-casa", maxPorEmpresa: 1, roteador: { url: "http://9router.test", adminToken: "x".repeat(32), casa: { url: "", chave: "", modelo: "" }, fetch: roteadorFetch }, chaveCofre: new Uint8Array(32).fill(3) }, conferir);
    servidor = serve({ fetch: app.fetch, port: 0 });
    servidor.on("upgrade", (req, socket, head) => {
      if (!ponte.upgrade(req, socket, head)) socket.destroy();
    });
    await new Promise((r2) => servidor.once("listening", r2));
    porta = (servidor.address() as AddressInfo).port;
  });
  afterAll(async () => {
    servidor.close();
    relay.wss.close();
    await a.fechar();
  });

  /** Abre a voz, autentica e junta as mensagens. */
  async function falar(token: string | null, o: { pacotes?: number; esperarMs?: number } = {}) {
    const ws = new WebSocket(`ws://127.0.0.1:${porta}/v1/voz`);
    const msgs: { type: string; data?: string; voz?: string }[] = [];
    ws.on("message", (raw) => msgs.push(JSON.parse(String(raw))));
    await new Promise((r) => ws.once("open", r));
    if (token !== null) ws.send(JSON.stringify({ type: "Auth", token }));
    await new Promise((r) => setTimeout(r, 150));
    for (let i = 0; i < (o.pacotes ?? 0); i++) ws.send(Buffer.alloc(3200));
    await new Promise((r) => setTimeout(r, o.esperarMs ?? 300));
    return { ws, msgs };
  }

  it("sem sessão ou com sessão inválida, a voz não abre", async () => {
    const r = await falar("token-falso");
    expect(r.msgs[0]).toMatchObject({ type: "Error", data: "Entre novamente." });
    const sem = new WebSocket(`ws://127.0.0.1:${porta}/v1/voz`);
    const m: string[] = [];
    sem.on("message", (raw) => m.push(String(raw)));
    await new Promise((r2) => sem.once("open", r2));
    sem.send(Buffer.alloc(10));
    await new Promise((r2) => setTimeout(r2, 200));
    expect(m[0]).toContain("Sessão não informada");
  });

  it("empresa sem conta Claude: voz da casa; áudio vai e o texto volta; os segundos contam", async () => {
    const r = await falar(tk, { pacotes: 3 });
    expect(r.msgs[0]).toEqual({ type: "Pronto", voz: "casa" });
    expect(r.msgs.filter((m) => m.type === "TranscriptText").map((m) => m.data)).toEqual(["fala 1", "fala 2", "fala 3"]);
    expect(relay.chaves.at(-1)).toBe("chave-casa");
    expect(relay.parametros.at(-1)).toContain("language=pt");
    expect(relay.parametros.at(-1)).toContain("sample_rate=16000");
    r.ws.send(JSON.stringify({ type: "CloseStream" }));
    await new Promise((x) => setTimeout(x, 200));
    expect(r.msgs.at(-1)).toEqual({ type: "TranscriptEndpoint" });
    r.ws.close();
    await new Promise((x) => setTimeout(x, 200));
    expect(await segundosDeVozHoje(a, tenant)).toBeGreaterThan(0);
  });

  it("limite por empresa: a segunda voz ao mesmo tempo é recusada", async () => {
    const um = await falar(tk);
    const dois = await falar(tk);
    expect(dois.msgs[0]?.data).toContain("Muitos ditados ao mesmo tempo");
    um.ws.close();
    await new Promise((x) => setTimeout(x, 200));
  });

  it("empresa com conta Claude própria: a voz vai pela chave da empresa (guardada cifrada)", async () => {
    provedores.push({ provider: "claude" });
    const r = await falar(tk, { pacotes: 1 });
    expect(r.msgs[0]).toEqual({ type: "Pronto", voz: "empresa" });
    expect(relay.chaves.at(-1)).toBe("chave-empresa");
    const t = await a.semTenant((tx) => tx.selectFrom("tenant").select("voz_chave_cifrada").where("id", "=", tenant).executeTakeFirstOrThrow());
    expect(t.voz_chave_cifrada).toBeTruthy();
    expect(t.voz_chave_cifrada).not.toContain("chave-empresa");
    r.ws.close();
    await new Promise((x) => setTimeout(x, 200));
  });

  it("a conta da empresa falhou antes do 1º texto: cai para a voz da casa", async () => {
    await a.semTenant((tx) => tx.updateTable("tenant").set({ voz_chave_cifrada: null }).where("id", "=", tenant).execute());
    chaveEmpresa = "chave-empresa-ruim";
    const r = await falar(tk, { pacotes: 0, esperarMs: 500 });
    r.ws.send(Buffer.alloc(3200));
    await new Promise((x) => setTimeout(x, 300));
    expect(relay.chaves.slice(-2)).toEqual(["chave-empresa-ruim", "chave-casa"]);
    expect(r.msgs.some((m) => m.type === "TranscriptText")).toBe(true);
    r.ws.close();
    await new Promise((x) => setTimeout(x, 200));
  });

  it("teste: minutos de voz do dia acabados, a voz não abre", async () => {
    limiteTeste = 1; // 1 s por dia; já falou mais que isso
    const r = await falar(tk);
    expect(r.msgs[0]?.data).toContain("minutos de voz do teste acabaram");
    limiteTeste = null;
  });

  it("plano B: a gravação inteira vira texto (Whisper); o áudio não é guardado", async () => {
    const fd = new FormData();
    fd.append("arquivo", new File([new Uint8Array(8000)], "fala.webm", { type: "audio/webm" }));
    const r = await app.request("/v1/voz/transcrever", { method: "POST", headers: { authorization: `Bearer ${tk}` }, body: fd });
    expect(await r.json()).toEqual({ texto: "lança a conta de luz" });
    expect((await (await app.request("/v1/voz/disponivel", { headers: { authorization: `Bearer ${tk}` } })).json())).toEqual({ ao_vivo: true, gravacao: true });
  });
});
