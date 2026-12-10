/**
 * Voz ao vivo (spec 89 §9.2): ponte entre o navegador (ou o caixa instalado) e o relay de voz do 9Router
 * (`/api/ws/speech_to_text/voice_stream`, o mesmo do Cérebro Pro). O navegador não manda cabeçalho em websocket e a chave
 * nunca vai para ele: a primeira mensagem traz o token da sessão; a ponte confere a sessão e abre o relay com a chave certa:
 *  - empresa com conta Claude própria ligada (IA > Provedores) → chave de voz DA EMPRESA (o relay escolhe a conta dela);
 *  - sem conta própria (ou a dela falhou antes do 1º texto) → chave de voz DA CASA.
 * Nada muda no 9Router. Limite de vozes por empresa e no total (o gateway inteiro aceita 64; o Gesthor usa no máximo 40),
 * segundos contados por dia (cota do teste). O áudio não é guardado em lugar nenhum.
 * Protocolo (igual ao relay): frames binários PCM16 mono 16 kHz; {"type":"KeepAlive"}; {"type":"CloseStream"}; volta
 * {"type":"TranscriptText","data":"<texto acumulado>"}, {"type":"TranscriptEndpoint"} e {"type":"Error","data":"..."}.
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { COTA_TESTE, hojeEm, uuidv7 } from "@caixai/core";
import type { Armazem } from "@caixai/db";
import WebSocket, { WebSocketServer } from "ws";
import { cifrar, decifrar } from "./cofre.js";
import { listarProvedores, type OpcoesRoteador } from "./roteador.js";

export const VOZ_URL_PADRAO = "wss://gw.rangeltech.net/api/ws/speech_to_text/voice_stream";
export const PARAMETROS_VOZ = { encoding: "linear16", sample_rate: "16000", channels: "1", endpointing_ms: "300", utterance_end_ms: "1000", language: "pt", use_conversation_engine: "true" };

export interface OpcoesVoz {
  url?: string;
  /** Chave de voz da casa (a do Cérebro Pro, no cofre `9router-voz.env`). */
  chaveCasa: string;
  /** 9Router de gerenciamento (para a chave de voz da empresa com conta Claude própria). */
  roteador?: OpcoesRoteador | null;
  /** Chave para cifrar a chave de voz da empresa. */
  chaveCofre?: Uint8Array | null;
  maxPorEmpresa?: number;
  maxTotal?: number;
  /** Sessão de até 6 min (limite do relay). */
  maxSessaoMs?: number;
}

export interface QuemFala {
  tenantId: string;
  liberado: boolean;
  /** No teste: até N segundos de voz por dia. */
  limiteSegundosDia: number | null;
}

/** Confere o token da primeira mensagem (o app passa a própria função, que usa /v1/eu). */
export type ConferirSessao = (token: string) => Promise<QuemFala | null>;

const ehClaude = (provedor: string) => /claude|anthropic/i.test(provedor);

export async function segundosDeVozHoje(a: Armazem, tenantId: string, agora = a.agora()) {
  const dia = hojeEm("America/Sao_Paulo", agora);
  const r = await a.semTenant((tx) => tx.selectFrom("uso_diario").select("quantidade").where("tenant_id", "=", tenantId).where("dia", "=", dia).where("recurso", "=", "voz_s").executeTakeFirst());
  return r?.quantidade ?? 0;
}

export async function somarSegundosDeVoz(a: Armazem, tenantId: string, s: number) {
  if (s <= 0) return;
  const dia = hojeEm("America/Sao_Paulo", a.agora());
  await a.semTenant(async (tx) => {
    const ja = await tx.selectFrom("uso_diario").select(["id", "quantidade"]).where("tenant_id", "=", tenantId).where("dia", "=", dia).where("recurso", "=", "voz_s").executeTakeFirst();
    if (ja) await tx.updateTable("uso_diario").set({ quantidade: ja.quantidade + s }).where("id", "=", ja.id).execute();
    else await tx.insertInto("uso_diario").values({ id: uuidv7(), tenant_id: tenantId, dia, recurso: "voz_s", quantidade: s }).execute();
  });
}

/** Chave de voz da empresa (só quem tem conta Claude própria ligada); criada uma vez no 9Router, guardada cifrada. */
export async function chaveDeVozDaEmpresa(a: Armazem, o: OpcoesVoz, tenantId: string): Promise<string | null> {
  if (!o.roteador || !o.chaveCofre) return null;
  const f = o.roteador.fetch ?? fetch;
  const provs = await listarProvedores(o.roteador, tenantId).catch(() => []);
  if (!provs.some((p) => ehClaude(p.provedor) && !p.erro)) return null;
  const t = await a.semTenant((tx) => tx.selectFrom("tenant").select("voz_chave_cifrada").where("id", "=", tenantId).executeTakeFirst());
  if (t?.voz_chave_cifrada) return decifrar(o.chaveCofre, t.voz_chave_cifrada).toString("utf8");
  // chave LIVRE do tenant (sem allowedCombos: o relay recusa chave restrita), só para a voz; nunca vai ao navegador
  const r = await f(`${o.roteador.url.replace(/\/$/, "")}/api/keys`, { method: "POST", headers: { "content-type": "application/json", "x-admin-token": o.roteador.adminToken, "x-tenant-id": tenantId }, body: JSON.stringify({ name: "caixai-voz" }) });
  const j = (await r.json().catch(() => ({}))) as { key?: string };
  if (!r.ok || !j.key) return null;
  await a.semTenant((tx) => tx.updateTable("tenant").set({ voz_chave_cifrada: cifrar(o.chaveCofre!, j.key!) }).where("id", "=", tenantId).execute());
  return j.key;
}

export function criarPonteVoz(a: Armazem, o: OpcoesVoz, conferir: ConferirSessao) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  const porEmpresa = new Map<string, number>();
  let total = 0;
  const maxEmpresa = o.maxPorEmpresa ?? 3;
  const maxTotal = o.maxTotal ?? 40;
  const url = `${o.url ?? VOZ_URL_PADRAO}?${new URLSearchParams(PARAMETROS_VOZ)}`;
  const erro = (cli: WebSocket, msg: string) => {
    if (cli.readyState === WebSocket.OPEN) cli.send(JSON.stringify({ type: "Error", data: msg }));
    cli.close(1008, "voz");
  };

  wss.on("connection", (cli: WebSocket) => {
    let autenticado: QuemFala | null = null;
    let up: WebSocket | null = null;
    let fila: Buffer[] = [];
    let inicio = 0;
    let fim: NodeJS.Timeout | null = null;
    let primeiroTexto = false;
    let contou = false;
    const autenticar = setTimeout(() => !autenticado && erro(cli, "Sessão não informada."), 5000);

    const abrir = (chave: string, daEmpresa: boolean) => {
      const u = new WebSocket(url, { headers: { Authorization: `Bearer ${chave}`, "x-app": "caixai" }, handshakeTimeout: 10000 });
      up = u;
      u.on("open", () => {
        for (const b of fila) u.send(b);
        fila = [];
      });
      u.on("message", (raw, binario) => {
        if (binario || cli.readyState !== WebSocket.OPEN) return;
        const t = String(raw);
        if (/TranscriptText|TranscriptInterim/.test(t)) primeiroTexto = true;
        cli.send(t);
      });
      const caiu = async () => {
        // a conta da empresa falhou antes do 1º texto: tenta a voz da casa uma vez
        if (daEmpresa && !primeiroTexto && cli.readyState === WebSocket.OPEN) return abrir(o.chaveCasa, false);
        if (cli.readyState === WebSocket.OPEN) cli.close(1000, "fim");
      };
      u.on("error", () => undefined);
      u.on("close", () => void caiu());
    };

    cli.on("message", async (raw, binario) => {
      if (!autenticado) {
        if (binario) return erro(cli, "Sessão não informada.");
        let m: { type?: string; token?: string } = {};
        try {
          m = JSON.parse(String(raw));
        } catch {
          return erro(cli, "Mensagem inválida.");
        }
        if (m.type !== "Auth" || !m.token) return erro(cli, "Sessão não informada.");
        const q = await conferir(m.token).catch(() => null);
        clearTimeout(autenticar);
        if (!q) return erro(cli, "Entre novamente.");
        if (!q.liberado) return erro(cli, "O ditado libera com a assinatura.");
        if (q.limiteSegundosDia !== null && (await segundosDeVozHoje(a, q.tenantId)) >= q.limiteSegundosDia) return erro(cli, "Os minutos de voz do teste acabaram por hoje. Com o plano, a voz é à vontade.");
        if ((porEmpresa.get(q.tenantId) ?? 0) >= maxEmpresa) return erro(cli, "Muitos ditados ao mesmo tempo nesta empresa. Termine um e tente de novo.");
        if (total >= maxTotal) return erro(cli, "O ditado está cheio agora. Tente em instantes.");
        autenticado = q;
        contou = true;
        porEmpresa.set(q.tenantId, (porEmpresa.get(q.tenantId) ?? 0) + 1);
        total++;
        inicio = Date.now();
        const limite = Math.min(o.maxSessaoMs ?? 6 * 60_000, q.limiteSegundosDia !== null ? (q.limiteSegundosDia - (await segundosDeVozHoje(a, q.tenantId))) * 1000 : Infinity);
        fim = setTimeout(() => cli.close(1000, "tempo"), limite);
        const daEmpresa = await chaveDeVozDaEmpresa(a, o, q.tenantId).catch(() => null);
        abrir(daEmpresa ?? o.chaveCasa, !!daEmpresa);
        cli.send(JSON.stringify({ type: "Pronto", voz: daEmpresa ? "empresa" : "casa" }));
        return;
      }
      const atual = up as WebSocket | null;
      if (binario) {
        const b = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
        if (atual?.readyState === WebSocket.OPEN) atual.send(b);
        else if (fila.length < 300) fila.push(b);
        return;
      }
      const t = String(raw);
      if (/^\{"type":"(KeepAlive|CloseStream)"\}$/.test(t.replace(/\s/g, "")) && atual?.readyState === WebSocket.OPEN) atual.send(t);
    });

    cli.on("close", () => {
      clearTimeout(autenticar);
      if (fim) clearTimeout(fim);
      const atual = up as WebSocket | null;
      if (atual && atual.readyState === WebSocket.OPEN) {
        atual.send(JSON.stringify({ type: "CloseStream" }));
        setTimeout(() => atual.terminate(), 2000).unref();
      }
      if (contou && autenticado) {
        porEmpresa.set(autenticado.tenantId, Math.max(0, (porEmpresa.get(autenticado.tenantId) ?? 1) - 1));
        total = Math.max(0, total - 1);
        void somarSegundosDeVoz(a, autenticado.tenantId, Math.ceil((Date.now() - inicio) / 1000)).catch(() => undefined);
      }
    });
  });

  return {
    /** Ligar no servidor HTTP: server.on("upgrade", ponte.upgrade). Só atende /v1/voz. */
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
      if (!(req.url ?? "").startsWith("/v1/voz")) return false;
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
      return true;
    },
    get emUso() {
      return { total, porEmpresa: Object.fromEntries(porEmpresa) };
    },
  };
}

export const limiteVozTeste = () => COTA_TESTE.vozMinutosDia * 60;

/** Endpoint de transcrição de arquivo (llm-access /v1, Whisper; gravação inteira). */
export interface SttVoz {
  url: string;
  chave: string;
  fetch?: typeof fetch;
}

export class ErroTranscricao extends Error {}

/** Áudio inteiro → texto (pt). O áudio não é guardado em lugar nenhum. */
export async function transcreverAudio(stt: SttVoz, arquivo: Blob, nome: string): Promise<string> {
  const fd = new FormData();
  fd.append("file", arquivo, nome || "audio.webm");
  fd.append("model", "whisper-1");
  fd.append("language", "pt");
  const r = await (stt.fetch ?? fetch)(`${stt.url.replace(/\/$/, "")}/audio/transcriptions`, { method: "POST", headers: { authorization: `Bearer ${stt.chave}` }, body: fd, signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new ErroTranscricao(`transcrição recusou (${r.status})`);
  const j = (await r.json().catch(() => ({}))) as { text?: string };
  return (j.text ?? "").trim();
}

/** Extensão pelo tipo (o Whisper reconhece o formato pelo nome do arquivo). WhatsApp manda ogg/opus. */
export function nomeDoAudio(mime: string | null | undefined, nome?: string | null): string {
  if (nome && /\.[a-z0-9]{2,4}$/i.test(nome)) return nome;
  const m = (mime ?? "").toLowerCase();
  if (m.includes("ogg") || m.includes("opus")) return "audio.ogg";
  if (m.includes("mp4") || m.includes("aac") || m.includes("m4a")) return "audio.m4a";
  if (m.includes("mpeg") || m.includes("mp3")) return "audio.mp3";
  if (m.includes("wav")) return "audio.wav";
  return "audio.webm";
}

/** Áudio que chegou por URL (anexo do WhatsApp/Instagram; a URL do gateway expira): baixa na hora, até 25 MB. */
export async function transcreverAudioDaUrl(stt: SttVoz, url: string, mime: string | null | undefined, nome?: string | null, baixar: typeof fetch = fetch): Promise<{ texto: string; segundos: number }> {
  const r = await baixar(url, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new ErroTranscricao(`download do áudio falhou (${r.status})`);
  const tamanho = Number(r.headers.get("content-length") ?? 0);
  if (tamanho > 25 * 1024 * 1024) throw new ErroTranscricao("áudio grande demais");
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf.byteLength > 25 * 1024 * 1024) throw new ErroTranscricao("áudio grande demais");
  const tipo = mime || r.headers.get("content-type") || "audio/ogg";
  const texto = await transcreverAudio(stt, new Blob([buf], { type: tipo }), nomeDoAudio(tipo, nome));
  // ogg/opus do WhatsApp ~16 kbps
  return { texto, segundos: Math.max(1, Math.ceil(buf.byteLength / 2000)) };
}
