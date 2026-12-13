import { createHash } from "node:crypto";
import type { FabricaMotorTef } from "@caixai/api";
import { criarFabricaTefDial } from "./tef/tefDial.js";
import { fabricaEmThread } from "./tef/emThread.js";
import { noBun } from "./tef/ffi.js";
import { spawn } from "node:child_process";
import { sql } from "kysely";
import { ErroApi, conferirSenha, criarApp, hashSenha, type AppCaixai, type PerifericosLocais, type ProvedorLogin } from "@caixai/api";
import { FUNCOES_COMPUTADOR, INFO_FUNCAO, funcaoDe, uuidv7 } from "@caixai/core";
import type { Armazem } from "@caixai/db";
import { enviarRede, enviarSerial, enviarWindows, lerBalancaRede, lerBalancaSerial, listarImpressorasWindows, listarPortasSerie, type ProtocoloBalanca } from "@caixai/impressao";
import { Hono, type Context } from "hono";
import { createPrivateKey, generateKeyPairSync, sign as assinar } from "node:crypto";
import { hostname, networkInterfaces, platform, tmpdir } from "node:os";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { aparelhosEmMemoria, bloqueioEmMemoria, kitEmMemoria, redeEmMemoria, redeLojaEmMemoria, type Bloqueio, type GuardaBloqueio, type GuardaConfig, type GuardaKit } from "./config.js";
import { Sincronizador } from "./sincronizador.js";
import { ErroTransporte, criarHubLoja, transporteHttp, type LinhaSync, type Transporte } from "@caixai/sync";

export interface OpcoesServidorLocal {
  /** Motores de TEF extras ou trocados (testes: DLL falsa, gerenciador simulado). */
  tefFabricas?: Partial<Record<"paygo_dll" | "sitef_dll" | "tef_dial" | "simulador", FabricaMotorTef>>;
  armazem: Armazem;
  config: GuardaConfig;
  /** fetch usado para falar com a nuvem (troca nos testes). */
  fetch?: typeof fetch;
  versaoApp?: string;
  /** App Android: a sincronização manda x-gesthor-app: android/<versão> (a nuvem recusa abaixo da mínima). */
  appAndroid?: boolean;
  /** Troca o envio à impressora (testes). */
  imprimir?: (impressora: { tipo: string; endereco: string }, dados: Uint8Array) => Promise<void>;
  /** Troca balança e listas do Windows (testes). */
  perifericos?: PerifericosLocais;
  /** Tempo máximo esperando a nuvem no login antes de cair para o verificador local. */
  tempoLoginNuvemMs?: number;
  /** Onde fica o kit de contingência da NFC-e (cifrado em arquivo no app; memória nos testes). */
  kit?: GuardaKit;
  /** Trava por assinatura/fraude (arquivo no app; memória nos testes). */
  bloqueio?: GuardaBloqueio;
  /** Fraude: guarda uma cópia do banco antes de limpar. Devolve onde guardou. */
  copiarBanco?: () => Promise<string | null>;
  /** Certificados do Windows para assinar (diploma digital com A3); troca nos testes. */
  certificados?: import("./certificadosWindows.js").CertificadosLocais;
  /** Aparelhos já validados pela nuvem (servidor da loja aceita sem internet); arquivo no app, memória nos testes. */
  aparelhos?: import("./config.js").GuardaAparelhos;
  /** Escolha "servidor da loja" (arquivo no app). */
  rede?: import("./config.js").GuardaRede;
  /** Servidor da loja que ESTE aparelho usa sem internet (celular ou outro computador; lido do QR). */
  redeLoja?: import("./config.js").GuardaRedeLoja;
  /** Endereço e porta em que este servidor está escutando agora. */
  escuta?: { host: string; porta: number };
}

/** Renova o kit (certificado pode ter sido trocado na nuvem) a cada 12 h. */
const RENOVA_KIT_MS = 12 * 3_600_000;

const sistema = (): "windows" | "macos" | "linux" => (platform() === "win32" ? "windows" : platform() === "darwin" ? "macos" : "linux");

class SemRede extends Error {}

/** Impressora de rede (9100) pelo próprio servidor; USB pelo spooler do Windows; serial pela porta COM. */
async function imprimirPadrao(i: { tipo: string; endereco: string }, dados: Uint8Array): Promise<void> {
  try {
    if (i.tipo === "rede") return await enviarRede(i.endereco, dados);
    if (platform() !== "win32") throw new ErroApi(422, "tipo_nao_suportado", "Impressora USB e serial: por enquanto só no Windows. Use uma impressora de rede.");
    if (i.tipo === "usb") return await enviarWindows(i.endereco, dados);
    if (i.tipo === "serial") {
      const [porta, baud] = i.endereco.split(":");
      return await enviarSerial(porta!, Number(baud ?? 9600), dados);
    }
    throw new ErroApi(422, "tipo_nao_suportado", `Tipo de impressora desconhecido: ${i.tipo}.`);
  } catch (e) {
    if (e instanceof ErroApi) throw e;
    throw new ErroApi(422, "impressora", e instanceof Error ? e.message : "Falha ao imprimir.");
  }
}

/** Balança e listas do Windows feitas pelo próprio computador do caixa. */
export const perifericosPadrao: PerifericosLocais = {
  lerBalanca: async (b) => {
    if (b.tipo === "rede") return lerBalancaRede(b.endereco, b.protocolo as ProtocoloBalanca);
    if (platform() !== "win32") throw new ErroApi(422, "tipo_nao_suportado", "Balança na porta serial: por enquanto só no Windows. Use um conversor serial-rede.");
    return lerBalancaSerial(b.endereco, b.baud, b.protocolo as ProtocoloBalanca);
  },
  listar: async () =>
    platform() === "win32"
      ? {
          impressoras: await listarImpressorasWindows(),
          portas: await listarPortasSerie(),
        }
      : { impressoras: [], portas: [] },
};

/**
 * Servidor local do instalado: a MESMA API da nuvem sobre o SQLite, mais as rotas /local/*
 * (ativação e estado da sincronização) e o login que funciona sem internet.
 */
export interface ServidorLocal {
  app: Hono;
  api: AppCaixai;
  sincronizador: Sincronizador;
  /** Sobe as NFC-e emitidas sem internet (o app chama de tempos em tempos). */
  transmitirContingencias: () => Promise<number>;
  /** Pergunta à nuvem se a empresa pode usar e se este computador é conhecido (o app chama de tempos em tempos). */
  verificarLicenca: () => Promise<"ok" | "bloqueado" | "fraude" | "sem_rede" | "nao_ativado">;
  /** Atualização automática (spec 81 item 15): baixa a versão nova e aplica com o caixa fechado e o sistema parado. */
  cicloAtualizacao: () => Promise<EstadoAtualizacao["estado"]>;
}

/** O que a atualização automática está fazendo (aparece em /local/atualizacao). */
export interface EstadoAtualizacao {
  estado: "em_dia" | "baixando" | "pronta" | "aplicando" | "desligada" | "erro";
  versao: string | null;
  arquivo: string | null;
  mensagem: string | null;
}

/** Tempo sem ninguém usar o sistema antes de aplicar a atualização. */
export const OCIOSO_PARA_ATUALIZAR_MS = 10 * 60_000;

/**
 * Pode instalar a versão nova agora? Só no Windows (instalador silencioso), com o arquivo já baixado e conferido,
 * o caixa deste computador fechado e ninguém mexendo no sistema há 10 minutos. Nunca no meio de uma venda.
 */
export function podeAplicarAtualizacao(x: { preparada: boolean; caixaAberto: boolean; ociosoMs: number; plataforma: string; ligada: boolean }): boolean {
  return x.ligada && x.preparada && !x.caixaAberto && x.ociosoMs >= OCIOSO_PARA_ATUALIZAR_MS && x.plataforma === "windows";
}

/**
 * Script do Windows que troca a versão: espera o servidor local responder, fecha o app e o servidor local, roda o
 * instalador em modo silencioso (/S) e abre o app de novo.
 */
export function scriptAtualizacaoWindows(instalador: string, app: string | null): string {
  return [
    "@echo off",
    "timeout /t 3 /nobreak >nul",
    "taskkill /IM caixai.exe /F >nul 2>&1",
    "taskkill /IM caixai-local.exe /F >nul 2>&1",
    "taskkill /IM caixai-local-x86_64-pc-windows-msvc.exe /F >nul 2>&1",
    "timeout /t 2 /nobreak >nul",
    `"${instalador}" /S`,
    app ? `start "" "${app}"` : "rem sem caminho do app: abre pelo atalho",
    "",
  ].join("\r\n");
}

/**
 * Onde está a thread do TEF: no executável compilado (bun build --compile com src/main.ts e src/tef/worker.ts) o caminho
 * é relativo à raiz das entradas; rodando do código-fonte, relativo a este arquivo. Conferido num executável de verdade.
 */
export function caminhoThreadTef(url = import.meta.url): string | URL {
  return url.includes("%7EBUN") || url.includes("~BUN") ? "./tef/worker.ts" : new URL("./tef/worker.ts", url);
}

export function criarServidorLocal(o: OpcoesServidorLocal): ServidorLocal {
  const a = o.armazem;
  const f = o.fetch ?? fetch;
  const guardaRedeLoja = o.redeLoja ?? redeLojaEmMemoria();
  const sincronizador = new Sincronizador(a, o.config, { ...(o.fetch ? { fetch: o.fetch } : {}), loja: () => guardaRedeLoja.ler().url, ...(o.appAndroid && o.versaoApp ? { cabecalhos: { "x-gesthor-app": `android/${o.versaoApp}` } } : {}) });
  const guardaKit = o.kit ?? kitEmMemoria();
  const guardaBloqueio = o.bloqueio ?? bloqueioEmMemoria();

  const nuvem = async (caminho: string, init: RequestInit & { token?: string; tempoMs?: number } = {}) => {
    const c = o.config.ler();
    const base = (init.headers as Record<string, string> | undefined)?.["x-base"] ?? c?.nuvem_url;
    if (!base) throw new ErroApi(409, "nao_ativado", "Ative este computador primeiro.");
    let r: Response;
    try {
      r = await f(`${base.replace(/\/$/, "")}${caminho}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        },
        ...(init.tempoMs ? { signal: AbortSignal.timeout(init.tempoMs) } : {}),
      });
    } catch {
      throw new SemRede();
    }
    if (r.status >= 500) throw new SemRede();
    const texto = await r.text();
    return {
      status: r.status,
      json: texto ? (JSON.parse(texto) as Record<string, any>) : {},
    };
  };

  const guardarVerificador = async (tenantId: string, email: string, senha: string) => {
    const verificador = await hashSenha(senha);
    await a.semTenant(async (tx) => {
      await tx.deleteFrom("verificador_local").where("tenant_id", "=", tenantId).where("email", "=", email).execute();
      await tx
        .insertInto("verificador_local")
        .values({
          id: uuidv7(),
          tenant_id: tenantId,
          email,
          verificador,
          atualizado_em: a.agora(),
        })
        .execute();
    });
  };

  const login: ProvedorLogin = {
    async buscar(email) {
      const c = o.config.ler();
      if (!c) return [];
      const u = await a.emTenant(c.tenant_id, (tx) =>
        tx.selectFrom("usuario").select("id").where("tenant_id", "=", c.tenant_id).where("email", "=", email).where("apagado_em", "is", null).executeTakeFirst(),
      );
      // app velho demais (T18): a nuvem recusou sincronizar e os usuários nunca chegaram; "senha errada" enganaria
      if (!u && sincronizador.estado.atualizarApp) throw new ErroApi(426, "app_desatualizado", "Esta versão do app Gesthor ficou antiga. Atualize o app para entrar.");
      return u ? [{ tenant_id: c.tenant_id, usuario_id: u.id, nome: c.empresa }] : [];
    },
    async conferir(d) {
      // 1) com internet, a nuvem é quem decide (e renova o verificador local)
      try {
        const r = await nuvem("/v1/sessoes", {
          method: "POST",
          body: JSON.stringify({
            email: d.email,
            senha: d.senha,
            tenant_id: d.tenantId,
          }),
          tempoMs: o.tempoLoginNuvemMs ?? 3000,
        });
        if (r.status === 201) {
          await guardarVerificador(d.tenantId, d.email, d.senha);
          void nuvem("/v1/sessoes/atual", {
            method: "DELETE",
            token: String(r.json.token),
          }).catch(() => {});
          return true;
        }
        if (r.status === 401) {
          // senha trocada ou usuário desativado na nuvem: o verificador antigo deixa de valer
          await a.semTenant((tx) => tx.deleteFrom("verificador_local").where("tenant_id", "=", d.tenantId).where("email", "=", d.email).execute());
          return false;
        }
        if (r.status === 429) throw new ErroApi(429, "muitas_tentativas", "Muitas tentativas. Espere 5 minutos.");
        if (r.status === 403 && r.json.erro === "assinatura_necessaria") {
          const d = (r.json.detalhe ?? {}) as Partial<Bloqueio>;
          guardaBloqueio.gravar({ motivo: "assinatura", mensagem: String(r.json.mensagem), checkout: d.checkout ?? null, plano: d.plano ?? null, em: a.agora() });
          throw new ErroApi(403, "assinatura_necessaria", String(r.json.mensagem), r.json.detalhe);
        }
      } catch (e) {
        if (!(e instanceof SemRede)) throw e;
      }
      // 2) sem internet: vale a senha usada da última vez que esta pessoa entrou online neste computador
      const v = await a.semTenant((tx) => tx.selectFrom("verificador_local").select("verificador").where("tenant_id", "=", d.tenantId).where("email", "=", d.email).executeTakeFirst());
      return conferirSenha(d.senha, v?.verificador ?? null);
    },
  };

  const api = criarApp(a, {
    permiteCadastro: false,
    login,
    aoGravar: () => sincronizador.pedir(),
    terminalLocal: () => o.config.ler()?.terminal_id ?? null,
    imprimir: o.imprimir ?? imprimirPadrao,
    perifericos: o.perifericos ?? perifericosPadrao,
    contingencia: { kit: () => guardaKit.ler()?.kit ?? null },
    // TEF no computador do caixa (spec 88 §2.3): troca de arquivos sempre; DLL da PayGo e do SiTef só dentro do Bun
    tef: {
      fabricas: {
        tef_dial: criarFabricaTefDial(),
        // DLL numa thread só dela: a chamada trava enquanto o cliente digita a senha e o servidor não pode parar
        ...(noBun()
          ? {
              // no Bun o servidor roda do código-fonte (e o bun build --compile leva tef/worker.ts como entrada extra)
              paygo_dll: fabricaEmThread({ worker: caminhoThreadTef() }),
              sitef_dll: fabricaEmThread({ worker: caminhoThreadTef() }),
            }
          : {}),
        ...o.tefFabricas,
      },
    },
  });
  const local = new Hono();

  local.get("/status", async (c) => {
    const cfg = o.config.ler();
    return c.json({
      bloqueio: guardaBloqueio.ler(),
      ...sincronizador.estado,
      ativado: !!cfg,
      versao_app: o.versaoApp ?? "dev",
      empresa: cfg?.empresa ?? null,
      terminal_id: cfg?.terminal_id ?? null,
      tenant_id: cfg?.tenant_id ?? null,
    });
  });

  const EntradaAtivacao = z.object({
    nuvem_url: z.url(),
    email: z.email().transform((x) => x.toLowerCase()),
    senha: z.string().min(1),
    nome_terminal: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .default(() => hostname().slice(0, 60) || "Caixa"),
    funcao: z.enum(FUNCOES_COMPUTADOR).default("livre"),
    tenant_id: z.uuid().optional(),
    loja_id: z.uuid().optional(),
  });

  local.post("/ativar", async (c) => {
    if (o.config.ler()) throw new ErroApi(409, "ja_ativado", "Este computador já está ativado.");
    const e = EntradaAtivacao.parse(await c.req.json().catch(() => ({})));
    const comBase = { "x-base": e.nuvem_url } as Record<string, string>;
    const chamar = async (caminho: string, init: RequestInit & { token?: string } = {}) => {
      try {
        return await nuvem(caminho, { ...init, headers: comBase });
      } catch (err) {
        if (err instanceof SemRede) throw new ErroApi(409, "sem_internet", "A primeira ativação precisa de internet.");
        throw err;
      }
    };

    const s = await chamar("/v1/sessoes", {
      method: "POST",
      body: JSON.stringify({
        email: e.email,
        senha: e.senha,
        ...(e.tenant_id ? { tenant_id: e.tenant_id } : {}),
      }),
    });
    if (s.status !== 201) return c.json(s.json, s.status as 401);
    const tokenWeb = String(s.json.token);
    const tenantId = String(s.json.tenant_id);
    try {
      const eu = await chamar("/v1/eu", { token: tokenWeb });
      if (!eu.json.telas?.includes("terminais")) throw new ErroApi(403, "sem_permissao", "Quem ativa o computador precisa ter a tela Terminais (normalmente o dono ou o gerente).");
      let lojaId = e.loja_id;
      if (!lojaId) {
        const lojas = await chamar("/v1/lojas", { token: tokenWeb });
        const lista = (lojas.status === 200 ? lojas.json : []) as unknown as {
          id: string;
          nome: string;
        }[];
        const doUsuario = lista.filter((l) => (eu.json.lojas as string[]).includes(l.id));
        if (doUsuario.length === 1) lojaId = doUsuario[0]!.id;
        else if (doUsuario.length === 0 && (eu.json.lojas as string[]).length === 1) lojaId = (eu.json.lojas as string[])[0];
        else throw new ErroApi(409, "escolher_loja", "Escolha em qual loja fica este computador.", doUsuario);
      }
      const { publicKey, privateKey } = generateKeyPairSync("ed25519");
      const t = await chamar("/v1/terminais", {
        method: "POST",
        token: tokenWeb,
        body: JSON.stringify({
          nome: e.nome_terminal,
          loja_id: lojaId,
          chave_publica: publicKey.export({ type: "spki", format: "pem" }).toString(),
          sistema: sistema(),
          versao_app: o.versaoApp ?? "dev",
          funcao: e.funcao,
        }),
      });
      if (t.status !== 201) return c.json(t.json, t.status as 403);
      guardaBloqueio.gravar(null);
      o.config.gravar({
        nuvem_url: e.nuvem_url,
        tenant_id: tenantId,
        empresa: String(eu.json.empresa?.nome ?? ""),
        loja_id: String(lojaId),
        terminal_id: String(t.json.id),
        token_terminal: String(t.json.token),
        chave_privada: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
        ativado_em: a.agora(),
        funcao: e.funcao,
      });
      await guardarVerificador(tenantId, e.email, e.senha);
      // a empresa não sincroniza como tabela: o instalado guarda a cópia dela na ativação
      await a.semTenant(async (tx) => {
        const ja = await tx.selectFrom("tenant").select("id").where("id", "=", tenantId).executeTakeFirst();
        if (!ja)
          await tx
            .insertInto("tenant")
            .values({
              id: tenantId,
              nome: String(eu.json.empresa?.nome ?? ""),
              documento: null,
              plano: String(eu.json.empresa?.plano ?? ""),
              ativo: 1,
              // empresa de demonstração: o caixa instalado também simula a SEFAZ (nunca emite de verdade)
              demonstracao: eu.json.empresa?.demonstracao === true ? 1 : 0,
              ...a.controle(),
            })
            .execute();
      });
      const estado = await sincronizador.executar();
      return c.json(
        {
          ok: true,
          tenant_id: tenantId,
          terminal_id: t.json.id,
          empresa: eu.json.empresa?.nome,
          sincronizacao: estado.ultimoResumo,
        },
        201,
      );
    } finally {
      void chamar("/v1/sessoes/atual", {
        method: "DELETE",
        token: tokenWeb,
      }).catch(() => {});
    }
  });

  local.post("/sincronizar", async (c) => c.json(await sincronizador.executar()));
  local.onError((err, c) => {
    if (err instanceof ErroApi) return c.json({ erro: err.codigo, mensagem: err.message, detalhe: err.detalhe }, err.status);
    if (err instanceof z.ZodError)
      return c.json(
        {
          erro: "dados_invalidos",
          mensagem: "Confira os campos.",
          campos: err.issues,
        },
        422,
      );
    console.error(err);
    return c.json({ erro: "interno", mensagem: "Algo deu errado." }, 500);
  });

  // ---------- NFC-e: o certificado fica só na nuvem; o caixa sobe a venda, pede a nota e guarda a nota que volta ----------
  const raiz = new Hono();
  // celular do app (https://localhost no WebView) sincronizando por este servidor da loja: CORS só para a origem do app
  const ORIGENS_APP = new Set(["https://localhost", "capacitor://localhost", "http://localhost"]);
  raiz.use("/v1/sync/*", async (c, next) => {
    const origem = c.req.header("origin");
    if (!origem || !ORIGENS_APP.has(origem)) return next();
    const cab = { "access-control-allow-origin": origem, "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": c.req.header("access-control-request-headers") ?? "authorization,content-type", "access-control-max-age": "600", vary: "origin" };
    if (c.req.method === "OPTIONS") return c.body(null, 204, cab);
    await next();
    for (const [k, v] of Object.entries(cab)) c.res.headers.set(k, v);
  });
  const exigirPdv = async (auth: string | undefined) => {
    const r = await api.request("/v1/eu", {
      headers: { authorization: auth ?? "" },
    });
    if (r.status !== 200) throw new ErroApi(401, "nao_autenticado", "Entre novamente.");
    const eu = (await r.json()) as { telas?: string[] };
    if (!eu.telas?.includes("pdv")) throw new ErroApi(403, "sem_acesso", "Seu perfil não usa a frente de caixa.");
    const cfg = o.config.ler();
    if (!cfg) throw new ErroApi(409, "nao_ativado", "Ative este computador primeiro.");
    return cfg;
  };
  // ---------- contingência: o caixa guarda uma cópia do certificado e emite sem internet (tpEmis 9) ----------
  const kitDaLoja = (lojaId: string) => {
    const k = guardaKit.ler();
    return k && k.kit.loja_id === lojaId ? k : null;
  };
  /** Busca (ou renova) o kit na nuvem. Falha em silêncio: sem kit o caixa só fica sem a contingência. */
  const renovarKit = async (cfg: { loja_id: string; token_terminal: string }, forcar = false) => {
    const k = kitDaLoja(cfg.loja_id);
    if (k && !forcar && a.agora() - k.recebido_em < RENOVA_KIT_MS) return;
    try {
      const r = await nuvem(`/v1/fiscal/contingencia/kit?loja=${cfg.loja_id}`, { method: "POST", token: cfg.token_terminal, tempoMs: 15_000 });
      if (r.status === 200) guardaKit.gravar({ kit: r.json as never, recebido_em: a.agora() });
      else if (r.status === 422) guardaKit.gravar(null); // certificado tirado da loja: apaga a cópia
    } catch {
      /* sem rede: tenta na próxima */
    }
  };
  /** Sobe as notas emitidas em contingência; a nuvem transmite com o certificado dela e a nota volta autorizada. */
  let transmitindo: Promise<number> | null = null;
  const transmitirContingencias = (cfg: { tenant_id: string; token_terminal: string }) =>
    (transmitindo ??= (async () => {
      let feitas = 0;
      try {
        const pend = await a.emTenant(cfg.tenant_id, (tx) => tx.selectFrom("nota_fiscal").selectAll().where("status", "=", "contingencia").where("apagado_em", "is", null).orderBy("momento").execute());
        if (!pend.length) return 0;
        await sincronizador.executar();
        for (const n of pend) {
          const r = await nuvem("/v1/fiscal/contingencia/transmitir", {
            method: "POST",
            token: cfg.token_terminal,
            tempoMs: 45_000,
            body: JSON.stringify({ id: n.id, venda_id: n.venda_id, serie: n.serie, numero: n.numero, chave: n.chave, xml: n.xml, momento: n.momento }),
          });
          const linha = (r.json as { linha?: Record<string, unknown> }).linha;
          if (linha?.id && linha.status !== "contingencia") {
            await a.emTenant(cfg.tenant_id, async (tx) => {
              await tx.deleteFrom("nota_fiscal").where("id", "=", String(linha.id)).execute();
              await tx.insertInto("nota_fiscal").values(linha as never).execute();
            });
            feitas++;
          }
        }
      } catch {
        /* sem rede no meio: o resto vai na próxima */
      } finally {
        transmitindo = null;
      }
      return feitas;
    })());

  /** Notas de contingência ainda neste caixa: a SEFAZ dá 24 h para transmitir (o caixa precisa de internet para isso). */
  const contingenciasParadas = async (tenantId: string) => {
    const l = await a.emTenant(tenantId, (tx) => tx.selectFrom("nota_fiscal").select("momento").where("status", "=", "contingencia").where("apagado_em", "is", null).execute());
    const antiga = l.length ? Math.min(...l.map((n) => Number(n.momento))) : null;
    return { contingencia_pendentes: l.length, contingencia_horas: antiga === null ? 0 : Math.floor((a.agora() - antiga) / 3_600_000) };
  };
  raiz.get("/v1/fiscal/pronto", async (c) => {
    const cfg = await exigirPdv(c.req.header("authorization"));
    const paradas = await contingenciasParadas(cfg.tenant_id);
    try {
      const r = await nuvem(`/v1/fiscal/pronto?loja=${cfg.loja_id}`, {
        token: cfg.token_terminal,
        tempoMs: 3000,
      });
      if (r.status === 200 && r.json.nfce) {
        await renovarKit(cfg);
        void transmitirContingencias(cfg);
      }
      return c.json(r.status === 200 ? { ...r.json, contingencia: !!kitDaLoja(cfg.loja_id), ...paradas } : { nfce: false, ...paradas });
    } catch {
      // sem internet: com o kit, o caixa continua emitindo (em contingência)
      return c.json(kitDaLoja(cfg.loja_id) ? { nfce: true, contingencia: true, ambiente: kitDaLoja(cfg.loja_id)!.kit.config.ambiente, motivo: "sem_rede", ...paradas } : { nfce: false, motivo: "sem_rede", ...paradas });
    }
  });
  raiz.post("/v1/vendas/:id/nfce", async (c) => {
    const cfg = await exigirPdv(c.req.header("authorization"));
    const id = c.req.param("id");
    await sincronizador.executar();
    let r;
    try {
      r = await nuvem(`/v1/vendas/${encodeURIComponent(id)}/nfce`, {
        method: "POST",
        token: cfg.token_terminal,
        tempoMs: 45_000,
      });
    } catch {
      if (kitDaLoja(cfg.loja_id)) {
        const off = await api.request(`/v1/vendas/${encodeURIComponent(id)}/nfce-contingencia`, { method: "POST", headers: { authorization: c.req.header("authorization") ?? "" } });
        return new Response(off.body, { status: off.status, headers: { "content-type": "application/json" } });
      }
      return c.json(
        {
          status: "pendente",
          motivo: "Sem internet: a nota não foi emitida. Tente de novo pela tela Vendas.",
        },
        202,
      );
    }
    // internet ok, mas a SEFAZ não respondeu: o cliente não pode sair sem cupom válido. Com o kit, emite em contingência;
    // a nuvem resolve a tentativa online depois (cancela por substituição se ela tiver sido autorizada).
    if (r.status === 202 && (r.json as { status?: string }).status === "pendente" && kitDaLoja(cfg.loja_id)) {
      const off = await api.request(`/v1/vendas/${encodeURIComponent(id)}/nfce-contingencia`, { method: "POST", headers: { authorization: c.req.header("authorization") ?? "" } });
      return new Response(off.body, { status: off.status, headers: { "content-type": "application/json" } });
    }
    const { linha, ...resto } = r.json as { linha?: Record<string, unknown> };
    if (linha?.id) {
      await a.emTenant(cfg.tenant_id, async (tx) => {
        await tx.deleteFrom("nota_fiscal").where("id", "=", String(linha.id)).execute();
        await tx
          .insertInto("nota_fiscal")
          .values(linha as never)
          .execute();
      });
    }
    return c.json(resto, r.status as 200);
  });
  local.post("/contingencia/transmitir", async (c) => {
    const cfg = o.config.ler();
    if (!cfg) throw new ErroApi(409, "nao_ativado", "Ative este computador primeiro.");
    return c.json({ transmitidas: await transmitirContingencias(cfg) });
  });
  // ---------- TEF pela internet (ControlPay) e configuração do TEF: a nuvem guarda a chave (cifrada com a chave dela) ----------
  const repassarTef = async (c: Context) => {
    const cfg = o.config.ler();
    if (!cfg) throw new ErroApi(409, "nao_ativado", "Ative este computador primeiro.");
    const u = new URL(c.req.url);
    const corpo = c.req.method === "GET" ? undefined : await c.req.text();
    try {
      const r = await nuvem(u.pathname + u.search, { method: c.req.method, token: cfg.token_terminal, tempoMs: 30_000, ...(corpo ? { body: corpo } : {}) });
      return c.json(r.json, r.status as 200);
    } catch (e) {
      if (e instanceof SemRede) return c.json({ erro: "sem_rede", mensagem: "Sem internet: o TEF pela internet precisa de conexão." }, 503);
      throw e;
    }
  };
  /** O TEF configurado para este caixa é o ControlPay? (a config vem da nuvem pela sincronização) */
  const tefPelaNuvem = async (auth: string) => {
    const r = await api.request("/v1/tef/config", { headers: { authorization: auth } });
    if (r.status !== 200) return false;
    return ((await r.json()) as { config: { provedor: string } | null }).config?.provedor === "paygo_api";
  };
  raiz.put("/v1/tef/config", async (c) => {
    const eu0 = await api.request("/v1/eu", { headers: { authorization: c.req.header("authorization") ?? "" } });
    if (eu0.status !== 200) throw new ErroApi(401, "nao_autenticado", "Entre novamente.");
    return repassarTef(c);
  });
  raiz.on(["GET", "POST"], ["/v1/tef/transacoes", "/v1/tef/transacoes/*", "/v1/tef/pendentes"], async (c, next) => {
    const auth = c.req.header("authorization") ?? "";
    if (!(await tefPelaNuvem(auth))) return next();
    return repassarTef(c);
  });

  // ---------- iFood (spec 88 §4): só a nuvem fala com o iFood; o caixa repassa com o token do terminal ----------
  // quem pede precisa usar o Delivery aqui (perfil local); a nuvem confere de novo pela sessão do terminal
  raiz.all("/v1/ifood/*", async (c) => {
    const eu0 = await api.request("/v1/eu", { headers: { authorization: c.req.header("authorization") ?? "" } });
    if (eu0.status !== 200) throw new ErroApi(401, "nao_autenticado", "Entre novamente.");
    const eu = (await eu0.json()) as { telas?: string[] };
    if (!eu.telas?.includes("delivery")) throw new ErroApi(403, "sem_acesso", "Seu perfil não usa o Delivery.");
    const cfg = o.config.ler();
    if (!cfg) throw new ErroApi(409, "nao_ativado", "Ative este computador primeiro.");
    const u = new URL(c.req.url);
    const corpo = c.req.method === "GET" || c.req.method === "HEAD" ? undefined : await c.req.text();
    try {
      const r = await nuvem(u.pathname + u.search, { method: c.req.method, token: cfg.token_terminal, tempoMs: 20_000, ...(corpo ? { body: corpo } : {}) });
      return c.json(r.json, r.status as 200);
    } catch (e) {
      if (e instanceof SemRede) return c.json({ erro: "sem_rede", mensagem: "Sem internet agora: os pedidos do iFood aparecem assim que a conexão voltar." }, 503);
      throw e;
    }
  });
  // ---------- ditado (spec 89 §9): a transcrição é da nuvem; sem internet, o microfone fica desligado ----------
  const exigirSessao = async (auth: string) => {
    const r = await api.request("/v1/eu", { headers: { authorization: auth } });
    if (r.status !== 200) throw new ErroApi(401, "nao_autenticado", "Entre novamente.");
  };
  raiz.get("/v1/voz/disponivel", async (c) => {
    await exigirSessao(c.req.header("authorization") ?? "");
    const cfg = o.config.ler();
    if (!cfg) return c.json({ ao_vivo: false, gravacao: false });
    try {
      const r = await nuvem("/v1/voz/disponivel", { token: cfg.token_terminal, tempoMs: 5000 });
      return c.json(r.json, r.status as 200);
    } catch (e) {
      if (e instanceof SemRede) return c.json({ erro: "sem_rede", mensagem: "O ditado precisa de internet." }, 503);
      throw e;
    }
  });
  raiz.post("/v1/voz/transcrever", async (c) => {
    await exigirSessao(c.req.header("authorization") ?? "");
    const cfg = o.config.ler();
    if (!cfg) throw new ErroApi(409, "nao_ativado", "Ative este computador primeiro.");
    try {
      const r = await f(`${cfg.nuvem_url.replace(/\/$/, "")}/v1/voz/transcrever`, {
        method: "POST",
        headers: { authorization: `Bearer ${cfg.token_terminal}`, "content-type": c.req.header("content-type") ?? "application/octet-stream" },
        body: await c.req.arrayBuffer(),
        signal: AbortSignal.timeout(120_000),
      });
      return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json" } });
    } catch {
      return c.json({ erro: "sem_rede", mensagem: "O ditado precisa de internet." }, 503);
    }
  });
  // ---------- licença: a nuvem decide; aqui só obedece (offline vale a última resposta) ----------
  async function limparPorFraude(mensagem: string) {
    const copia = await (o.copiarBanco?.() ?? Promise.resolve(null)).catch(() => null);
    const tabelas = a.dialeto === "sqlite" ? (await a.semTenant((tx) => sql<{ name: string }>`select name from sqlite_master where type = 'table' and name not like 'sqlite_%'`.execute(tx))).rows.map((r) => r.name) : [];
    await a.semTenant(async (tx) => {
      for (const t of tabelas) await sql`delete from ${sql.table(t)}`.execute(tx);
    });
    guardaKit.gravar(null);
    o.config.apagar?.();
    guardaBloqueio.gravar({ motivo: "fraude", mensagem: copia ? `${mensagem} Cópia guardada em ${copia}.` : mensagem, checkout: null, em: a.agora() });
  }
  async function verificarLicenca(): Promise<"ok" | "bloqueado" | "fraude" | "sem_rede" | "nao_ativado"> {
    const cfg = o.config.ler();
    if (!cfg) return "nao_ativado";
    const momento = a.agora();
    const assinatura = assinar(null, Buffer.from(`caixai-licenca:${cfg.terminal_id}:${momento}`), createPrivateKey(cfg.chave_privada)).toString("base64");
    let r;
    try {
      r = await nuvem("/v1/licenca/terminal", { method: "POST", tempoMs: 10_000, body: JSON.stringify({ tenant_id: cfg.tenant_id, terminal_id: cfg.terminal_id, momento, assinatura }) });
    } catch {
      return "sem_rede";
    }
    if (r.status !== 200) return "sem_rede";
    const j = r.json as { estado?: string; mensagem?: string; bloqueio?: { mensagem: string; checkout: Record<string, string>; plano: string | null } };
    if (j.estado === "desconhecido") {
      await limparPorFraude(j.mensagem ?? "Este computador não está ativado na empresa.");
      return "fraude";
    }
    if (j.estado === "bloqueado" && j.bloqueio) {
      guardaBloqueio.gravar({ motivo: "assinatura", mensagem: j.bloqueio.mensagem, checkout: j.bloqueio.checkout, plano: j.bloqueio.plano, em: a.agora() });
      return "bloqueado";
    }
    if (j.estado === "ok") guardaBloqueio.gravar(null);
    return "ok";
  }
  // certificado do computador (diploma digital com A3): só para o próprio app (mesma origem + cabeçalho próprio)
  const doApp = (c: { req: { header(n: string): string | undefined } }) => {
    const origem = c.req.header("origin");
    return c.req.header("x-caixai-app") === "1" && (!origem || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origem));
  };
  local.get("/certificados", async (c) => {
    if (!doApp(c)) return c.json({ erro: "proibido", mensagem: "Só o app do Gesthor usa os certificados." }, 403);
    try {
      return c.json(await (o.certificados ?? (await import("./certificadosWindows.js")).certificadosDoWindows).listar());
    } catch (e) {
      return c.json({ erro: "certificados", mensagem: (e as Error).message }, 503);
    }
  });
  local.post("/assinar", async (c) => {
    if (!doApp(c)) return c.json({ erro: "proibido", mensagem: "Só o app do Gesthor assina com o certificado." }, 403);
    const e = (await c.req.json().catch(() => ({}))) as { thumbprint?: string; dados_base64?: string };
    if (!e.thumbprint || !e.dados_base64) return c.json({ erro: "dados", mensagem: "Escolha o certificado." }, 422);
    try {
      return c.json({ assinatura_base64: await (o.certificados ?? (await import("./certificadosWindows.js")).certificadosDoWindows).assinar(e.thumbprint, e.dados_base64) });
    } catch (x) {
      return c.json({ erro: "assinar", mensagem: (x as Error).message }, 422);
    }
  });

  local.post("/licenca", async (c) => c.json({ resultado: await verificarLicenca(), bloqueio: guardaBloqueio.ler() }));

  // ---------- função do computador (spec 81 item 12): lida do terminal sincronizado, funciona sem internet ----------
  // a janela do app (Rust) pergunta se pode fechar: só depois do PIN de um gerente (vale 15 min)
  let liberadoAte = 0;
  local.post("/funcao/liberada", (c) => {
    liberadoAte = Date.now() + 15 * 60_000;
    return c.json({ ok: true });
  });
  local.get("/funcao", async (c) => {
    const cfg = o.config.ler();
    if (!cfg) return c.json({ terminal_id: null, funcao: "livre", setor: null, quiosque: false, inicia_com_sistema: false, liberada: true });
    const t = await a.emTenant(cfg.tenant_id, (tx) => tx.selectFrom("terminal").select(["funcao", "setor"]).where("tenant_id", "=", cfg.tenant_id).where("id", "=", cfg.terminal_id).executeTakeFirst());
    // a linha do terminal chega pela sincronização; até lá vale a função escolhida na ativação
    const funcao = funcaoDe(t ? t.funcao : cfg.funcao);
    return c.json({ terminal_id: cfg.terminal_id, funcao, setor: t?.setor ?? null, quiosque: INFO_FUNCAO[funcao].quiosque, inicia_com_sistema: INFO_FUNCAO[funcao].iniciaComSistema, liberada: !INFO_FUNCAO[funcao].sairComPin || Date.now() < liberadoAte });
  });

  // ---------- atualização MANUAL (spec 67 §27.2): mostra que há versão nova; o operador clica em "Atualizar sistema" ----------
  const plataforma = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "mac" : "linux";
  async function novidade() {
    const cfg = o.config.ler();
    if (!cfg) throw new ErroApi(409, "nao_ativado", "Ative este computador primeiro.");
    const r = await nuvem("/v1/downloads", { token: cfg.token_terminal, tempoMs: 10_000 });
    if (r.status !== 200) throw new ErroApi(503, "sem_nuvem", "Não consegui ver se há versão nova agora.");
    const j = r.json as { versao: string | null; windows: string | null; mac: string | null; linux: string | null; sha256?: Record<string, string | null> };
    const atual = o.versaoApp ?? "dev";
    const nova = j.versao ?? null;
    return { atual, nova, disponivel: !!nova && atual !== "dev" && versaoMaior(nova, atual), url: j[plataforma] ?? null, sha256: j.sha256?.[plataforma] ?? null };
  }
  local.get("/atualizacao", async (c) => {
    try {
      return c.json({ ...(await novidade()), automatica: estadoAuto });
    } catch (e) {
      if (e instanceof SemRede) return c.json({ atual: o.versaoApp ?? "dev", nova: null, disponivel: false, sem_rede: true, automatica: estadoAuto });
      throw e;
    }
  });

  // ---------- atualização AUTOMÁTICA (spec 81 item 15) ----------
  // Baixa e confere em segundo plano; aplica só no Windows, com o caixa deste computador fechado e 10 min sem uso.
  // CAIXAI_ATUALIZAR_SOZINHO=0 desliga (fica só o botão "Atualizar sistema").
  let ultimaAtividade = Date.now();
  const ligada = process.env.CAIXAI_ATUALIZAR_SOZINHO !== "0" && (o.versaoApp ?? "dev") !== "dev";
  let estadoAuto: EstadoAtualizacao = { estado: ligada ? "em_dia" : "desligada", versao: null, arquivo: null, mensagem: null };
  async function caixaAbertoAqui(): Promise<boolean> {
    const cfg = o.config.ler();
    if (!cfg) return false;
    const r = await a.emTenant(cfg.tenant_id, (tx) => tx.selectFrom("caixa_sessao").select("id").where("tenant_id", "=", cfg.tenant_id).where("terminal_id", "=", cfg.terminal_id).where("status", "=", "aberta").where("apagado_em", "is", null).executeTakeFirst());
    return !!r;
  }
  async function cicloAtualizacao(): Promise<EstadoAtualizacao["estado"]> {
    if (!ligada || !o.config.ler()) return estadoAuto.estado;
    try {
      const n = await novidade();
      if (!n.disponivel || !n.url) {
        estadoAuto = { estado: "em_dia", versao: null, arquivo: null, mensagem: null };
        return "em_dia";
      }
      if (estadoAuto.versao !== n.nova || !estadoAuto.arquivo || !existsSync(estadoAuto.arquivo)) {
        estadoAuto = { estado: "baixando", versao: n.nova, arquivo: null, mensagem: null };
        const r = await f(n.url, { signal: AbortSignal.timeout(30 * 60_000) });
        if (!r.ok) throw new Error(`download ${r.status}`);
        const bytes = Buffer.from(await r.arrayBuffer());
        if (n.sha256 && createHash("sha256").update(bytes).digest("hex") !== n.sha256) throw new Error("o arquivo baixado não confere com o publicado");
        const nome = decodeURIComponent(n.url.split("/").pop() ?? "caixai-setup").replace(/[^\w.\- ]/g, "_");
        const destino = join(tmpdir(), `caixai-${n.nova}-${nome}`);
        writeFileSync(destino, bytes);
        estadoAuto = { estado: "pronta", versao: n.nova, arquivo: destino, mensagem: plataforma === "windows" ? "Instala sozinha quando o caixa estiver fechado." : "Pronta: clique em Atualizar sistema." };
      }
      const pode = podeAplicarAtualizacao({ preparada: estadoAuto.estado === "pronta" && !!estadoAuto.arquivo, caixaAberto: await caixaAbertoAqui(), ociosoMs: Date.now() - ultimaAtividade, plataforma, ligada });
      if (!pode) return estadoAuto.estado;
      const app = join(dirname(process.execPath), "caixai.exe");
      const script = join(tmpdir(), `caixai-atualizar-${estadoAuto.versao}.cmd`);
      writeFileSync(script, scriptAtualizacaoWindows(estadoAuto.arquivo!, existsSync(app) ? app : null));
      estadoAuto = { ...estadoAuto, estado: "aplicando" };
      spawn("cmd", ["/c", script], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      return "aplicando";
    } catch (e) {
      if (e instanceof SemRede) return estadoAuto.estado;
      estadoAuto = { ...estadoAuto, estado: "erro", mensagem: e instanceof Error ? e.message : String(e) };
      return "erro";
    }
  }
  local.post("/atualizar", async (c) => {
    const cfg = o.config.ler();
    if (!cfg) throw new ErroApi(409, "nao_ativado", "Ative este computador primeiro.");
    // no meio do expediente, não: atualizar só com o caixa deste computador fechado
    const aberta = await a.emTenant(cfg.tenant_id, (tx) => tx.selectFrom("caixa_sessao").select("id").where("tenant_id", "=", cfg.tenant_id).where("terminal_id", "=", cfg.terminal_id).where("status", "=", "aberta").where("apagado_em", "is", null).executeTakeFirst());
    if (aberta) throw new ErroApi(409, "caixa_aberto", "Feche o caixa antes de atualizar o sistema.");
    const n = await novidade();
    if (!n.disponivel || !n.url) throw new ErroApi(409, "sem_novidade", "Este computador já está na versão mais nova.");
    let bytes: Buffer;
    try {
      const r = await f(n.url, { signal: AbortSignal.timeout(10 * 60_000) });
      if (!r.ok) throw new Error(String(r.status));
      bytes = Buffer.from(await r.arrayBuffer());
    } catch {
      throw new ErroApi(503, "download", "Não consegui baixar a versão nova. Confira a internet e tente de novo.");
    }
    // o instalador só abre se for exatamente o publicado (nada adulterado no caminho)
    if (n.sha256 && createHash("sha256").update(bytes).digest("hex") !== n.sha256) throw new ErroApi(422, "conferencia", "O arquivo baixado não confere com o publicado. Tente de novo.");
    const nome = decodeURIComponent(n.url.split("/").pop() ?? "caixai-setup").replace(/[^\w.\- ]/g, "_");
    const destino = join(tmpdir(), `caixai-${n.nova}-${nome}`);
    writeFileSync(destino, bytes);
    const abrir = plataforma === "windows" ? spawn("cmd", ["/c", "start", "", destino], { detached: true, stdio: "ignore" }) : spawn(plataforma === "mac" ? "open" : "xdg-open", [destino], { detached: true, stdio: "ignore" });
    abrir.unref();
    return c.json({ versao: n.nova, arquivo: destino });
  });

  // atualização automática: conta o tempo sem ninguém usar o sistema
  raiz.use("/v1/*", async (_c, next) => {
    ultimaAtividade = Date.now();
    return next();
  });

  // travado: as telas mostram o motivo e o checkout; nada além de /local/* e do login funciona
  raiz.use("/v1/*", async (c, next) => {
    const b = guardaBloqueio.ler();
    if (!b) return next();
    // login de quem já pagou: a nuvem confere de novo e destrava
    if (b.motivo === "assinatura" && c.req.path === "/v1/sessoes" && c.req.method === "POST") return next();
    return c.json({ erro: "assinatura_necessaria", mensagem: b.mensagem, detalhe: { mensagem: b.mensagem, checkout: b.checkout ?? null, plano: b.plano ?? null, fraude: b.motivo === "fraude" } }, 403);
  });

  raiz.onError((err, c) => {
    if (err instanceof ErroApi) return c.json({ erro: err.codigo, mensagem: err.message }, err.status);
    console.error(err);
    return c.json({ erro: "interno", mensagem: "Algo deu errado." }, 500);
  });
  // ---------------- servidor da loja (spec 97 B3): tela Aparelhos ----------------
  const guardaRede = o.rede ?? redeEmMemoria();
  const enderecosRede = () =>
    Object.values(networkInterfaces())
      .flat()
      .filter((i): i is NonNullable<typeof i> => !!i && i.family === "IPv4" && !i.internal)
      .map((i) => i.address);
  local.get("/servidor-loja", (c) => {
    const porta = o.escuta?.porta ?? 4517;
    const ativo = o.escuta?.host === "0.0.0.0";
    return c.json({ ligado: guardaRede.ler().servidor_loja, ativo_agora: ativo, porta, enderecos: ativo ? enderecosRede().map((ip) => `http://${ip}:${porta}`) : [] });
  });
  // ---- este aparelho usando o servidor da loja de outro computador (lê o QR do cartão "Servidor da loja") ----
  local.get("/rede-loja", (c) => c.json({ url: guardaRedeLoja.ler().url, usando_agora: !!sincronizador.estado.viaLoja }));
  local.post("/rede-loja", async (c) => {
    const eu = await api.request("/v1/eu", { headers: { authorization: c.req.header("authorization") ?? "" } });
    if (eu.status !== 200) throw new ErroApi(401, "nao_autenticado", "Entre novamente.");
    const e = (await c.req.json().catch(() => ({}))) as { url?: string | null };
    if (e.url === null || e.url === "") {
      guardaRedeLoja.gravar({ url: null });
      return c.json({ url: null });
    }
    const m = /^https?:\/\/[\w.-]+(:\d{2,5})?(\/[\w./-]*)?$/.exec(String(e.url ?? "").trim());
    if (!m) throw new ErroApi(422, "endereco_invalido", "Leia o QR do cartão Servidor da loja no computador da loja (algo como http://192.168.0.10:4517).");
    const url = String(e.url).trim().replace(/\/$/, "");
    // parear: uma rodada pelo servidor da loja; com internet ele confere este aparelho na nuvem e o guarda por 30 dias
    try {
      await sincronizador.pelaLoja(url);
    } catch (err) {
      throw new ErroApi(422, "loja_nao_respondeu", err instanceof ErroTransporte ? err.message : "O computador da loja não respondeu. Confira se este aparelho está no Wi-Fi da loja e se o servidor da loja está ligado.");
    }
    guardaRedeLoja.gravar({ url });
    return c.json({ url });
  });
  local.post("/servidor-loja", async (c) => {
    const eu = await api.request("/v1/eu", { headers: { authorization: c.req.header("authorization") ?? "" } });
    if (eu.status !== 200) throw new ErroApi(401, "nao_autenticado", "Entre novamente.");
    const telas = ((await eu.json()) as { telas?: string[] }).telas ?? [];
    if (!telas.includes("terminais")) throw new ErroApi(403, "sem_permissao", "Quem liga o servidor da loja precisa da tela Computadores (normalmente o dono ou o gerente).");
    const e = (await c.req.json().catch(() => ({}))) as { ligado?: boolean };
    guardaRede.gravar({ servidor_loja: !!e.ligado });
    const ativo = o.escuta?.host === "0.0.0.0";
    return c.json({ ligado: !!e.ligado, reiniciar: !!e.ligado !== ativo });
  });

  // ---------------- servidor da loja (spec 97 B3) ----------------
  // Celulares do app e outros computadores sincronizam por aqui quando estão na rede da loja: com internet, repassa à
  // nuvem (que confere o aparelho) e grava aqui também; sem internet, guarda como pendente e este computador sobe depois.
  const guardaAparelhos = o.aparelhos ?? aparelhosEmMemoria();
  const VALIDADE_APARELHO = 30 * 86_400_000;
  const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
  const hubDoPedido = async (c: { req: { header(n: string): string | undefined } }) => {
    const cfg = o.config.ler();
    if (!cfg) throw new ErroApi(409, "nao_ativado", "Este computador ainda não foi ativado como servidor da loja.");
    const token = (c.req.header("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!token) throw new ErroApi(401, "sem_token", "Aparelho sem credencial.");
    const nuvemDoAparelho = transporteHttp({ base: cfg.nuvem_url, token, ...(o.fetch ? { fetch: o.fetch } : {}) });
    const h = hashToken(token);
    // a nuvem respondeu ao aparelho: ele vale por 30 dias para quando a internet cair
    const lembrar = () => {
      guardaAparelhos.gravar({ ...guardaAparelhos.ler(), [h]: a.agora() });
      // a nuvem respondeu pelo aparelho: a internet voltou; este computador sobe o que guardou sem esperar
      if (sincronizador.estado.online === false) sincronizador.pedir();
    };
    const conhecido = () => {
      const v = guardaAparelhos.ler()[h];
      return typeof v === "number" && a.agora() - v < VALIDADE_APARELHO;
    };
    // sem internet a nuvem não confere o aparelho: só passa (e só grava) aparelho que a nuvem já aceitou antes
    const semRedeOuDesconhecido = (e: unknown): never => {
      const rede = !(e instanceof ErroTransporte) || e.status === 0 || e.status >= 500;
      if (rede && !conhecido()) throw new ErroTransporte(401, "aparelho_desconhecido", "Aparelho ainda não conferido pela nuvem: conecte-o à internet uma vez.");
      throw e;
    };
    const comLembranca: Transporte = {
      enviar: (l) => nuvemDoAparelho.enviar(l).then((r) => (lembrar(), r), semRedeOuDesconhecido),
      buscar: (cur) => nuvemDoAparelho.buscar(cur).then((r) => (lembrar(), r), semRedeOuDesconhecido),
    };
    return criarHubLoja({ a, tenantId: cfg.tenant_id, nuvem: comLembranca });
  };
  const respostaErro = (e: unknown) => {
    if (e instanceof ErroTransporte) throw new ErroApi(([400, 401, 403, 404, 409, 422, 429] as const).find((x) => x === e.status) ?? 503, e.codigo, e.message);
    throw e;
  };
  raiz.post("/v1/sync/linhas", async (c) => {
    const corpo = (await c.req.json().catch(() => ({}))) as { linhas?: LinhaSync[] };
    const h = await hubDoPedido(c);
    return c.json({ resultados: await h.enviar(corpo.linhas ?? []).catch(respostaErro), agora: a.agora() });
  });
  raiz.get("/v1/sync/mudancas", async (c) => {
    const h = await hubDoPedido(c);
    return c.json({ ...(await h.buscar(c.req.query("desde") ?? "0").catch(respostaErro)), agora: a.agora() });
  });

  raiz.route("/local", local);
  raiz.route("/", api);
  return { app: raiz, api, sincronizador, verificarLicenca, cicloAtualizacao, transmitirContingencias: async () => { const cfg = o.config.ler(); return cfg ? transmitirContingencias(cfg) : 0; } };
}

/** "0.1.60" > "0.1.59" (números por partes; sufixo de pré-lançamento conta como anterior). */
export function versaoMaior(a: string, b: string): boolean {
  const p = (v: string) => v.replace(/^v/, "").split("-")[0]!.split(".").map((x) => Number(x) || 0);
  const [x, y] = [p(a), p(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return a.includes("-") ? false : b.includes("-");
}
