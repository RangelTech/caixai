import { OFERTAS_TESTE_CARTAO } from "@caixai/core";
import { semearNcm } from "./servicos/ncmApelido.js";
import { criarPonteVoz, limiteVozTeste } from "./servicos/voz.js";
import { createHash } from "node:crypto";
import { criarCakto } from "./rotas/checkout.js";
import { fileURLToPath } from "node:url";
import { correioSmtp } from "./servicos/email.js";
import { consultarCnpjBrasilApi } from "./servicos/documento.js";
/**
 * Servidor da nuvem (API + telas web).
 *   PG_URL         Postgres de produção (banco caixai). Sem ela: PGlite em CAIXAI_PGLITE (só desenvolvimento).
 *   CAIXAI_PORTA   porta (padrão 8080)
 *   CAIXAI_WEB     pasta das telas compiladas (apps/web/dist)
 */
import { clienteGateway } from "./servicos/canais.js";
import { serve } from "@hono/node-server";
import { criarArmazem, gerarDdl, kyselyPglite, kyselyPostgres, migrarPostgres, type Armazem } from "@caixai/db";
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { seloDoPfx } from "@caixai/assinatura";
import { Readable } from "node:stream";
import { join, resolve } from "node:path";
import { atualizarPerfisPadrao } from "./servicos/empresa.js";
import { criarApp } from "./app.js";
import { modeloOpenAi } from "./servicos/ia.js";
import { servirEstaticos } from "./estaticos.js";

import { SITE_GESTHOR, paginaSeo, sitemapGesthor } from "./seo.js";
const porta = Number(process.env.CAIXAI_PORTA ?? 8080);
let armazem: Armazem;
if (process.env.PG_URL) {
  const { db } = kyselyPostgres(process.env.PG_URL);
  await migrarPostgres(db);
  armazem = criarArmazem("postgres", db, { no: "nuvem" });
} else {
  // a nuvem multitenant é SEMPRE Postgres; PGlite (Postgres em WASM) só serve para desenvolvimento
  if (process.env.CAIXAI_AMBIENTE === "producao" || process.env.NODE_ENV === "production") throw new Error("Nuvem em produção exige Postgres: defina PG_URL.");
  // desenvolvimento: Postgres embutido em pasta (nunca em produção)
  const pasta = resolve(process.env.CAIXAI_PGLITE ?? "./dados-nuvem");
  const { PGlite } = await import("@electric-sql/pglite");
  const pgl = new PGlite(pasta);
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  armazem = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem" });
  console.log(`(desenvolvimento) banco PGlite em ${pasta}`);
}

const chaveFiscal = process.env.CAIXAI_CHAVE_FISCAL;
if (chaveFiscal && !/^[0-9a-f]{64}$/i.test(chaveFiscal)) throw new Error("CAIXAI_CHAVE_FISCAL precisa ter 64 caracteres hexadecimais");
// IA: Hermes dos produtos (spec 67 §22.5). CAIXAI_IA_URL ex.: http://rt-hermes-produtos:8642/v1
const ia = process.env.CAIXAI_IA_URL && process.env.CAIXAI_IA_CHAVE ? modeloOpenAi({ url: process.env.CAIXAI_IA_URL, chave: process.env.CAIXAI_IA_CHAVE, modelo: process.env.CAIXAI_IA_MODELO ?? "hermes-produtos" }) : undefined;
// IA por empresa no 9Router multi-tenant (spec 67 §22.5): cada empresa vira um tenant com a IA da casa e chave própria
const chaveCofre = process.env.CAIXAI_CHAVE_COFRE ?? chaveFiscal;
const tokenRoteador = process.env.CAIXAI_ROTEADOR_TOKEN_FILE ? readFileSync(process.env.CAIXAI_ROTEADOR_TOKEN_FILE, "utf8").trim() : process.env.CAIXAI_ROTEADOR_TOKEN;
const roteador =
  process.env.CAIXAI_ROTEADOR_URL && tokenRoteador && process.env.CAIXAI_IA_CASA_URL && process.env.CAIXAI_IA_CASA_CHAVE && chaveCofre && /^[0-9a-f]{64}$/i.test(chaveCofre)
    ? {
        url: process.env.CAIXAI_ROTEADOR_URL,
        adminToken: tokenRoteador,
        casa: { url: process.env.CAIXAI_IA_CASA_URL, chave: process.env.CAIXAI_IA_CASA_CHAVE, modelo: process.env.CAIXAI_IA_CASA_MODELO ?? "hermes-produtos" },
        // as perguntas vão ao /v1 do próprio 9Router com a chave do tenant (o combo decide o provedor); outro endereço só se pedido
        ...(process.env.CAIXAI_ROTEADOR_MODELO_URL ? { urlModelo: process.env.CAIXAI_ROTEADOR_MODELO_URL } : {}),
        chaveCofre: Buffer.from(chaveCofre, "hex"),
      }
    : undefined;
// Instaladores do app: links fixos por variável ou, sem elas, o arquivo mais novo na pasta CAIXAI_DOWNLOADS (servida em /baixar/)
const pastaDownloads = process.env.CAIXAI_DOWNLOADS ?? null;
const arquivoMaisNovo = (re: RegExp): string | null => {
  if (!pastaDownloads || !existsSync(pastaDownloads)) return null;
  const fs = readdirSync(pastaDownloads).filter((f) => re.test(f)).map((f) => ({ f, t: statSync(join(pastaDownloads, f)).mtimeMs }));
  return fs.sort((x, y) => y.t - x.t)[0]?.f ?? null;
};
// sha256 de cada instalador (calculado uma vez por arquivo e data de modificação)
const cacheSha = new Map<string, string>();
const shaDe = (f: string | null): string | null => {
  if (!f || !pastaDownloads) return null;
  const caminho = join(pastaDownloads, f);
  if (!existsSync(caminho)) return null;
  const k = `${f}:${statSync(caminho).mtimeMs}`;
  const ja = cacheSha.get(k);
  if (ja) return ja;
  const h = createHash("sha256").update(readFileSync(caminho)).digest("hex");
  cacheSha.set(k, h);
  return h;
};
const urlDe = (f: string | null) => (f ? `${(process.env.CAIXAI_URL_PUBLICA ?? "").replace(/\/$/, "")}/baixar/${encodeURIComponent(f)}` : undefined);
const downloads = {
  get versao() {
    return process.env.CAIXAI_DOWNLOAD_VERSAO ?? /_(\d+\.\d+\.\d+)_/.exec(arquivoMaisNovo(/\.exe$/i) ?? "")?.[1];
  },
  get windows() {
    return process.env.CAIXAI_DOWNLOAD_WINDOWS ?? urlDe(arquivoMaisNovo(/setup\.exe$|\.exe$/i));
  },
  get mac() {
    return process.env.CAIXAI_DOWNLOAD_MAC ?? urlDe(arquivoMaisNovo(/aarch64\.dmg$/i) ?? arquivoMaisNovo(/\.dmg$/i));
  },
  get linux() {
    return process.env.CAIXAI_DOWNLOAD_LINUX ?? urlDe(arquivoMaisNovo(/\.AppImage$/i) ?? arquivoMaisNovo(/\.deb$/i));
  },
  // app Android (spec 97 §4.7): pacote das telas (gesthor-web-X.Y.Z.zip) e APK (Gesthor-X.Y.Z.apk) na mesma pasta
  get android() {
    const arq = (re: RegExp) => {
      const f = arquivoMaisNovo(re);
      const v = f ? re.exec(f)?.[1] : null;
      const url = urlDe(f);
      return f && v && url ? { versao: v, url, sha256: shaDe(f) } : null;
    };
    return { web: arq(/^gesthor-web-(\d+\.\d+\.\d+)\.zip$/i), apk: arq(/^Gesthor-(\d+\.\d+\.\d+)\.apk$/i), web_minima: process.env.CAIXAI_APP_WEB_MINIMA ?? null };
  },
  get sha256() {
    return {
      windows: process.env.CAIXAI_DOWNLOAD_WINDOWS ? null : shaDe(arquivoMaisNovo(/setup\.exe$|\.exe$/i)),
      mac: process.env.CAIXAI_DOWNLOAD_MAC ? null : shaDe(arquivoMaisNovo(/aarch64\.dmg$/i) ?? arquivoMaisNovo(/\.dmg$/i)),
      linux: process.env.CAIXAI_DOWNLOAD_LINUX ? null : shaDe(arquivoMaisNovo(/\.AppImage$/i) ?? arquivoMaisNovo(/\.deb$/i)),
    };
  },
};
// Mercado Pago: o token de cada loja fica cifrado com a chave do cofre; o aviso chega no endereço público da API
// e-mail automático ao cliente da loja (comercial@rangeltech.net, SMTP da Hostinger)
const correio =
  process.env.CAIXAI_SMTP_USUARIO && process.env.CAIXAI_SMTP_SENHA
    ? correioSmtp({ host: process.env.CAIXAI_SMTP_HOST ?? "smtp.hostinger.com", porta: Number(process.env.CAIXAI_SMTP_PORTA ?? 465), usuario: process.env.CAIXAI_SMTP_USUARIO, senha: process.env.CAIXAI_SMTP_SENHA })
    : null;
// aplicação Marketplace do Gesthor no Mercado Pago (conta da Rangel Tech): o cliente conecta com um clique e a comissão sai de cada pagamento
const marketplace =
  process.env.CAIXAI_MP_CLIENT_ID && process.env.CAIXAI_MP_CLIENT_SECRET && process.env.CAIXAI_URL_PUBLICA
    ? {
        clientId: process.env.CAIXAI_MP_CLIENT_ID,
        clientSecret: process.env.CAIXAI_MP_CLIENT_SECRET,
        // o endereço de retorno é o cadastrado no app do Mercado Pago (caixai.rangeltech.net); o usuário volta para a URL pública
        retorno: `${(process.env.CAIXAI_MP_RETORNO_BASE ?? process.env.CAIXAI_URL_PUBLICA).replace(/\/$/, "")}/v1/pagamentos/mp/retorno`,
        comissaoCentavos: Number(process.env.CAIXAI_MP_COMISSAO_CENTAVOS ?? 2),
        comissaoBp: Number(process.env.CAIXAI_MP_COMISSAO_BP ?? 0),
        donoId: process.env.CAIXAI_MP_DONO_ID ?? null,
      }
    : null;
const pagamentos = chaveCofre && /^[0-9a-f]{64}$/i.test(chaveCofre) && process.env.CAIXAI_URL_PUBLICA ? { chave: Buffer.from(chaveCofre, "hex"), urlPublica: process.env.CAIXAI_URL_PUBLICA, marketplace } : undefined;
// canais: gateway da casa (rt-canais) na rede interna; o aviso volta pelo endereço público da API
const canais =
  chaveCofre && /^[0-9a-f]{64}$/i.test(chaveCofre) && process.env.CAIXAI_URL_PUBLICA
    ? {
        gateway: process.env.CAIXAI_CANAIS_URL && process.env.CAIXAI_CANAIS_TOKEN ? clienteGateway({ url: process.env.CAIXAI_CANAIS_URL, token: process.env.CAIXAI_CANAIS_TOKEN }) : null,
        chave: Buffer.from(chaveCofre, "hex"),
        urlPublica: process.env.CAIXAI_URL_PUBLICA,
      }
    : undefined;
// banco do lojista pela API NeXT (spec 72): CNPJ e token da Rangel Tech; ambiente 1 = produção
const banco =
  process.env.CAIXAI_NEXT_CNPJ && process.env.CAIXAI_NEXT_TOKEN && chaveCofre && /^[0-9a-f]{64}$/i.test(chaveCofre)
    ? { next: { cnpjSh: process.env.CAIXAI_NEXT_CNPJ, tokenSh: process.env.CAIXAI_NEXT_TOKEN, ambiente: (Number(process.env.CAIXAI_NEXT_AMBIENTE ?? 1) || 1) as 1 | 2 | 3 }, chave: Buffer.from(chaveCofre, "hex") }
    : null;
// conexão DIRETA com a API do banco (spec 95), segunda opção ao lado da NeXT: só precisa da chave do cofre
// CAIXAI_BANCO_FALSO (só desenvolvimento, nunca com PG_URL): manda as chamadas dos bancos para um banco falso local (E2E)
const bancoFalso = process.env.CAIXAI_BANCO_FALSO && !process.env.PG_URL ? process.env.CAIXAI_BANCO_FALSO.replace(/\/$/, "") : null;
const bancoDireto = chaveCofre && /^[0-9a-f]{64}$/i.test(chaveCofre)
  ? {
      chave: Buffer.from(chaveCofre, "hex"),
      ...(bancoFalso
        ? {
            fetch: (url: string, init: RequestInit & { tls?: unknown }) => {
              const u = new URL(url);
              const { tls, ...resto } = init;
              return fetch(`${bancoFalso}${u.pathname}${u.search}`, { ...resto, headers: { ...(init.headers as Record<string, string>), "x-banco-host": u.host, ...(tls ? { "x-mtls": "1" } : {}) } });
            },
          }
        : {}),
    }
  : null;
// Smart POS (ConnectTEF): chave de parceiro da Rangel Tech; CAIXAI_CONNECTTEF_DOC só no teste (cliente de teste fixo)
const connecttef = process.env.CAIXAI_CONNECTTEF_KEY
  ? {
      apiKey: process.env.CAIXAI_CONNECTTEF_KEY,
      webhookToken: process.env.CAIXAI_CONNECTTEF_WEBHOOK_TOKEN ?? null,
      documentoFixo: process.env.CAIXAI_CONNECTTEF_DOC || null,
      tenants: (process.env.CAIXAI_CONNECTTEF_TENANTS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
      ...(process.env.CAIXAI_CONNECTTEF_URL ? { base: process.env.CAIXAI_CONNECTTEF_URL } : {}),
      // empresas de demonstração seguem no simulador com a chave de homologação
      teste: process.env.CAIXAI_CONNECTTEF_TESTE_KEY && process.env.CAIXAI_CONNECTTEF_TESTE_DOC
        ? { apiKey: process.env.CAIXAI_CONNECTTEF_TESTE_KEY, documentoFixo: process.env.CAIXAI_CONNECTTEF_TESTE_DOC, tenants: (process.env.CAIXAI_CONNECTTEF_TESTE_TENANTS ?? "").split(",").map((x) => x.trim()).filter(Boolean) }
        : null,
    }
  : null;
// Servidor exclusivo (spec 74): credenciais da Contabo (CONTABO_*), imagem de cada versão em CAIXAI_ARTEFATOS.
// Criar máquina só com CAIXAI_EXCLUSIVO_AUTO=1. Produto por plano: CAIXAI_EXCLUSIVO_PRODUTOS="essencial:V153,pro:V153".
const contabo = process.env.CONTABO_CLIENT_ID && process.env.CONTABO_CLIENT_SECRET && process.env.CONTABO_API_USER && process.env.CONTABO_API_PASSWORD
  ? { client_id: process.env.CONTABO_CLIENT_ID, client_secret: process.env.CONTABO_CLIENT_SECRET, api_user: process.env.CONTABO_API_USER, api_password: process.env.CONTABO_API_PASSWORD }
  : null;
const exclusivo = {
  contabo,
  auto: process.env.CAIXAI_EXCLUSIVO_AUTO === "1",
  produto: Object.fromEntries((process.env.CAIXAI_EXCLUSIVO_PRODUTOS ?? "").split(",").map((x) => x.trim().split(":")).filter((x) => x.length === 2 && x[0] && x[1])),
  regiao: process.env.CAIXAI_EXCLUSIVO_REGIAO ?? "US-east",
  chaveSsh: Number(process.env.CAIXAI_EXCLUSIVO_SSH ?? "") || null,
  urlPublica: (process.env.CAIXAI_URL_PUBLICA ?? "").replace(/\/$/, ""),
  artefatos: process.env.CAIXAI_ARTEFATOS ?? null,
  avisoDono: process.env.CAIXAI_EXCLUSIVO_AVISO ?? null,
  dnsChave: process.env.CAIXAI_HOSTINGER_API_KEY ?? null,
  // pilha completa da máquina (spec 80): arquivos, o que a central entrega e onde guarda o backup
  pilha: process.env.CAIXAI_EXCLUSIVO_PILHA ?? fileURLToPath(new URL("../exclusivo-pilha", import.meta.url)),
  ambiente: Object.fromEntries(
    (
      [
        ["CAIXAI_SMTP_HOST", process.env.CAIXAI_SMTP_HOST],
        ["CAIXAI_SMTP_PORTA", process.env.CAIXAI_SMTP_PORTA],
        ["CAIXAI_SMTP_USUARIO", process.env.CAIXAI_SMTP_USUARIO],
        ["CAIXAI_SMTP_SENHA", process.env.CAIXAI_SMTP_SENHA],
        ["CAIXAI_IA_CASA_URL", process.env.CAIXAI_IA_CASA_URL],
        ["CAIXAI_IA_CASA_CHAVE", process.env.CAIXAI_IA_CASA_CHAVE],
        ["CAIXAI_IA_CASA_MODELO", process.env.CAIXAI_IA_CASA_MODELO],
        ["SP_PROXY_URL", process.env.CAIXAI_EXCLUSIVO_SP_PROXY],
      ] as [string, string | undefined][]
    ).filter((x): x is [string, string] => !!x[1]),
  ),
  backups: process.env.CAIXAI_EXCLUSIVO_BACKUPS ?? null,
};
// App Shape dos alunos (spec 76 §3): token de parceiro do Gesthor no Shape
const shape = process.env.CAIXAI_SHAPE_TOKEN ? { url: process.env.CAIXAI_SHAPE_URL ?? "https://shape.rangeltech.net", token: process.env.CAIXAI_SHAPE_TOKEN } : null;
const painel = process.env.RT_ADMIN_USUARIO && process.env.RT_ADMIN_SENHA
  ? {
      usuario: process.env.RT_ADMIN_USUARIO,
      senha: process.env.RT_ADMIN_SENHA,
      ...(process.env.CAIXAI_PAINEL_SEGREDO ? { segredo: process.env.CAIXAI_PAINEL_SEGREDO } : {}),
      artefatos: process.env.CAIXAI_ARTEFATOS ?? null,
      maquinasCasa: JSON.parse(process.env.CAIXAI_PAINEL_MAQUINAS ?? '[{"nome":"VPS central (Contabo)","papel":"Nuvem do Gesthor e demais produtos (rateio)","custo":150}]') as { nome: string; papel: string; custo: number }[],
      produtoPorPlano: exclusivo.produto,
    }
  : null;
// cobrança da Smart POS (spec 81 itens 18 a 23): produto e oferta de R$ 45/mês na Cakto do Gesthor
const smartposCakto =
  process.env.CAIXAI_SMARTPOS_PRODUTO && process.env.CAIXAI_SMARTPOS_OFERTA
    ? {
        produto: process.env.CAIXAI_SMARTPOS_PRODUTO,
        oferta: process.env.CAIXAI_SMARTPOS_OFERTA,
        ...(process.env.CAIXAI_CAKTO_CLIENT_ID && process.env.CAIXAI_CAKTO_CLIENT_SECRET
          ? { cancelar: (id: string) => criarCakto({ clientId: process.env.CAIXAI_CAKTO_CLIENT_ID!, clientSecret: process.env.CAIXAI_CAKTO_CLIENT_SECRET! }).cancelarAssinatura(id) }
          : {}),
      }
    : null;
// agente de IA (spec 86 §8): executor do harness na mesma VM; sem as variáveis, só o laço rápido responde
const agente =
  process.env.CAIXAI_AGENTE_URL && process.env.CAIXAI_AGENTE_TOKEN && process.env.CAIXAI_AGENTE_TOKEN.length >= 32 && roteador
    ? {
        url: process.env.CAIXAI_AGENTE_URL,
        token: process.env.CAIXAI_AGENTE_TOKEN,
        mcpUrl: process.env.CAIXAI_AGENTE_MCP_URL ?? "http://caixai:8080/v1/ia/mcp",
        modeloUrl: process.env.CAIXAI_AGENTE_MODELO_URL ?? roteador.url,
      }
    : null;
// combo de planejamento (spec 94 §10): um combo só, editado no painel do 9Router, atende os pedidos difíceis de todas as empresas
const planejador = roteador && process.env.CAIXAI_PLANEJAR_CHAVE ? { url: roteador.url, chave: process.env.CAIXAI_PLANEJAR_CHAVE, combo: process.env.CAIXAI_PLANEJAR_COMBO ?? "casa-rt-planejar", ...(process.env.CAIXAI_LEVE_COMBO ? { comboLeve: process.env.CAIXAI_LEVE_COMBO } : {}), ...(process.env.CAIXAI_PLANEJAR_PARTE ? { parteDaMensalidade: Number(process.env.CAIXAI_PLANEJAR_PARTE) } : {}) } : null;
console.log(planejador ? `ia: combo de planejamento ligado (${planejador.combo})` : "ia: sem combo de planejamento (tudo no modelo do dia a dia)");
console.log(agente ? `ia: agente ligado (${agente.url})` : "ia: agente desligado (só o laço rápido)");

if (!process.env.CAIXAI_TRAVA_SEGREDO) console.warn("teste grátis: CAIXAI_TRAVA_SEGREDO ausente (usando o segredo de desenvolvimento nas travas)");
// iFood (spec 88 §4): app centralizado da Rangel Tech; CAIXAI_IFOOD_SIMULADOR=1 usa o iFood simulado (desenvolvimento e E2E)
const ifood =
  process.env.CAIXAI_IFOOD_SIMULADOR === "1"
    ? (await import("./servicos/ifoodSimulador.js")).criarSimuladorIfood()
    : process.env.CAIXAI_IFOOD_CLIENT_ID && process.env.CAIXAI_IFOOD_CLIENT_SECRET
      ? (await import("./servicos/ifood.js")).criarClienteIfood({ clientId: process.env.CAIXAI_IFOOD_CLIENT_ID, clientSecret: process.env.CAIXAI_IFOOD_CLIENT_SECRET, proxy: process.env.CAIXAI_IFOOD_PROXY || null })
      : // servidor exclusivo: o iFood vem por repasse da central (a chave do iFood nunca sai de lá)
        process.env.CAIXAI_IFOOD_REPASSE_URL && process.env.CAIXAI_IFOOD_REPASSE_CHAVE
        ? (await import("./servicos/ifoodRepasse.js")).criarClienteRepasse({ url: process.env.CAIXAI_IFOOD_REPASSE_URL, chave: process.env.CAIXAI_IFOOD_REPASSE_CHAVE })
        : null;
// voz (spec 89 §9): chave de voz da casa (a mesma do Cérebro Pro, cofre 9router-voz.env) e o Whisper do plano B
// (llm-access /v1; sem CAIXAI_STT_URL usa a IA da casa)
const chaveVozCasa = process.env.CAIXAI_VOZ_CHAVE_FILE ? readFileSync(process.env.CAIXAI_VOZ_CHAVE_FILE, "utf8").trim() : process.env.CAIXAI_VOZ_CHAVE;
const sttVoz = (process.env.CAIXAI_STT_URL ?? process.env.CAIXAI_IA_CASA_URL) && (process.env.CAIXAI_STT_CHAVE ?? process.env.CAIXAI_IA_CASA_CHAVE) ? { url: (process.env.CAIXAI_STT_URL ?? process.env.CAIXAI_IA_CASA_URL)!, chave: (process.env.CAIXAI_STT_CHAVE ?? process.env.CAIXAI_IA_CASA_CHAVE)! } : null;
// teste grátis com cartão (spec 89 §2.1): ofertas da Cakto com 3 dias de teste, "essencial:abc123,pro:def456"
for (const par of (process.env.CAIXAI_OFERTAS_TESTE_CARTAO ?? "").split(",")) {
  const [plano, oferta] = par.split(":").map((x) => x.trim());
  if (plano && oferta && plano in OFERTAS_TESTE_CARTAO) OFERTAS_TESTE_CARTAO[plano as keyof typeof OFERTAS_TESTE_CARTAO] = oferta;
}
// selo dos contratos quando a empresa não tem A1 (spec 92 §4.3): A1 da plataforma (com a cadeia), opcional.
// Produção: CAIXAI_SELO_PFX_B64 + CAIXAI_SELO_SENHA (Infisical rt-produtos/caixai-selo); local: os _FILE.
const seloContratos = (() => {
  const b64 = process.env.CAIXAI_SELO_PFX_B64;
  const arq = process.env.CAIXAI_SELO_PFX_FILE;
  const senha = process.env.CAIXAI_SELO_SENHA ?? (process.env.CAIXAI_SELO_SENHA_FILE ? readFileSync(process.env.CAIXAI_SELO_SENHA_FILE, "utf8").trim() : undefined);
  if ((!b64 && !arq) || !senha) return null;
  try {
    const c = seloDoPfx(b64 ? Buffer.from(b64, "base64") : readFileSync(arq!), senha);
    console.log(`contratos: selo da plataforma ${c.titular}, válido até ${c.validoAte.toISOString().slice(0, 10)}, cadeia ${c.cadeiaPem?.length ?? 0}`);
    return { chavePem: c.chavePem, certPem: c.certPem, cadeiaPem: c.cadeiaPem ?? [] };
  } catch {
    console.warn("contratos: selo da plataforma não abriu (senha ou arquivo); contratos saem sem selo");
    return null;
  }
})();
const app = criarApp(armazem, { ...(planejador ? { planejador } : {}), contratos: { selo: seloContratos, tsaUrl: process.env.CAIXAI_TSA_URL || null, ...(process.env.CAIXAI_LOG_CODIGO === "1" && !process.env.PG_URL ? { aoEnviarCodigo: (d: string, cod: string) => console.log(`[contratos] código ${cod} para ${d}`) } : {}) }, painel, exclusivo, connecttef, shape, ifood, voz: { aoVivo: !!chaveVozCasa, stt: sttVoz }, ...(process.env.CAIXAI_HORARIO_URL ? { horario: { url: process.env.CAIXAI_HORARIO_URL, ...(process.env.CAIXAI_HORARIO_TOKEN ? { token: process.env.CAIXAI_HORARIO_TOKEN } : {}) } } : {}), tef: { fabricas: { paygo_api: (await import("./servicos/tefControlPay.js")).criarFabricaControlPay() } }, ...(smartposCakto ? { smartposCakto } : {}), ...(banco ? { banco } : {}), ...(bancoDireto ? { bancoDireto } : {}), lojaOnline: { base: process.env.CAIXAI_LOJA_BASE ?? "loja.rangeltech.net", ...(process.env.CAIXAI_LOJA_URL ? { url: process.env.CAIXAI_LOJA_URL } : {}) }, ...(process.env.CAIXAI_CAKTO_SEGREDO ? { caktoSegredo: process.env.CAIXAI_CAKTO_SEGREDO } : {}), ...(pagamentos ? { pagamentos } : {}), ...(canais ? { canais } : {}), downloads, ...(process.env.CAIXAI_CAKTO_CLIENT_ID && process.env.CAIXAI_CAKTO_CLIENT_SECRET ? { checkout: { clientId: process.env.CAIXAI_CAKTO_CLIENT_ID, clientSecret: process.env.CAIXAI_CAKTO_CLIENT_SECRET } } : {}), permiteCadastro: true, ...(process.env.CAIXAI_TRAVA_SEGREDO || process.env.CAIXAI_LOG_CODIGO === "1" ? { testeGratis: { segredo: process.env.CAIXAI_TRAVA_SEGREDO ?? "caixai-trava-desenvolvimento", ...(process.env.CAIXAI_LOG_CODIGO === "1" && !process.env.PG_URL ? { aoEnviarCodigo: (email: string, codigo: string) => console.log(`[teste grátis] código ${codigo} para ${email}`) } : {}) } } : {}), cobranca: process.env.CAIXAI_COBRANCA === "1", consultarCnpj: consultarCnpjBrasilApi, correio, ...(chaveFiscal ? { fiscal: { chave: Buffer.from(chaveFiscal, "hex"), ambientePadrao: process.env.CAIXAI_AMBIENTE === "producao" ? 1 : 2 } } : {}), ...(ia ? { ia } : {}), ...(roteador ? { roteador } : {}), agente, ...(process.env.CAIXAI_SNGPC_URL ? { sngpc: { base: process.env.CAIXAI_SNGPC_URL } } : {}) });
// perfis prontos de empresas antigas ganham as telas e perfis novos (só acrescenta)
void atualizarPerfisPadrao(armazem).then((r) => console.log(`perfis prontos: ${r.perfis} criados, ${r.telas} telas novas em ${r.empresas} empresas`)).catch((e) => console.error("perfis prontos:", e));
// servidor exclusivo: cria a máquina paga, acompanha a instalação, desliga quem parou de pagar (a cada minuto)
if (contabo) setInterval(() => void app.exclusivo.ciclo().catch((e) => console.error("exclusivo:", e instanceof Error ? e.message : e)), 60_000);
// régua de cobrança: de hora em hora entre 8h e 20h de Brasília (cada parcela recebe cada etapa uma vez só)
setInterval(() => {
  const h = Number(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo", hour: "numeric", hour12: false }));
  if (h >= 8 && h < 20) void app.regua().catch((e) => console.error("regua:", e instanceof Error ? e.message : e));
}, 60 * 60_000);

// loja online, mensagens automáticas (spec 99 §6.1): carrinho esquecido, pós-compra e reconquista, de hora em hora 9h–20h
setInterval(() => {
  const h = Number(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo", hour: "numeric", hour12: false }));
  if (h >= 9 && h < 20) void app.lojaOnline.reguas().catch((e) => console.error("reguas loja:", e instanceof Error ? e.message : e));
}, 60 * 60_000);
// loja online: pedido não pago em 30 min cai e o estoque reservado volta (a vitrine também limpa ao abrir)
// Pix "Meu banco" pendentes: confere no banco a cada minuto (delivery, loja online e links não têm ninguém olhando)
// boletos: emite os "a emitir" a cada 5 min; baixa os pagos às 10h, 14h, 18h e 22h (consulta não gasta cota)
setInterval(() => void app.bancos.emitirBoletos().catch((e) => console.error("boleto emitir:", e instanceof Error ? e.message : e)), 5 * 60_000);
// cancelamento agendado (BB só aceita baixa 30 min depois de registrar): tenta a cada 5 min
setInterval(() => void app.bancos.baixasAgendadas().catch((e) => console.error("boleto baixa agendada:", e instanceof Error ? e.message : e)), 5 * 60_000);
let ultimaBaixaBoleto = -1;
setInterval(() => {
  const h = Number(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo", hour: "numeric", hour12: false }));
  if ([10, 14, 18, 22].includes(h) && h !== ultimaBaixaBoleto) {
    ultimaBaixaBoleto = h;
    void app.bancos.baixarBoletos().catch((e) => console.error("boleto baixa:", e instanceof Error ? e.message : e));
  }
  // conciliação: extrato de manhã, no almoço e no fim do dia
  if ([8, 13, 19].includes(h) && h !== ultimaBaixaBoleto) {
    ultimaBaixaBoleto = h;
    void app.bancos.importarExtratos().catch((e) => console.error("extrato:", e instanceof Error ? e.message : e));
  }
}, 5 * 60_000);
// notas contra o CNPJ na SEFAZ: de 6 em 6 horas (spec 81 item 40); a primeira 10 min depois de subir
setTimeout(() => void app.notasSefaz.buscarTodas().catch((e) => console.error("sefaz dfe:", e instanceof Error ? e.message : e)), 10 * 60_000);
setInterval(() => void app.notasSefaz.buscarTodas().catch((e) => console.error("sefaz dfe:", e instanceof Error ? e.message : e)), 6 * 60 * 60_000);
// registro das chamadas aos bancos: guarda 30 dias (spec 81 item 74)
setInterval(() => void armazem.semTenant((tx) => tx.deleteFrom("banco_chamada").where("momento", "<", Date.now() - 30 * 86_400_000).execute()).catch(() => undefined), 6 * 60 * 60_000);
setInterval(() => void app.bancos.conferirPix().catch((e) => console.error("pix banco:", e instanceof Error ? e.message : e)), 60_000);
// pagamentos de contas pela conexão direta (spec 95): confere a situação no banco e dá baixa nos pagos
setInterval(() => void app.bancos.conferirPagamentos().catch((e) => console.error("pagar banco:", e instanceof Error ? e.message : e)), 15 * 60_000);
setInterval(() => void app.lojaOnline.expirar().catch((e) => console.error("loja-online:", e instanceof Error ? e.message : e)), 5 * 60_000);
// cobrança recorrente (mensalidades): gera os títulos dos próximos 10 dias, de hora em hora (não repete)
setInterval(() => void app.recorrencias.gerar().catch((e) => console.error("recorrencia:", e instanceof Error ? e.message : e)), 60 * 60_000);
// Shape: renova quem pagou, vence quem atrasou (depois de gerar os títulos da hora)
setInterval(() => void app.shape.sincronizar().catch((e) => console.error("shape:", e instanceof Error ? e.message : e)), 60 * 60_000 + 5 * 60_000);
// delivery "pagar agora" sem pagamento em 30 min: cancela (nunca chegou ao quadro nem à cozinha)
// polling do iFood a cada 30 s (é isso que mantém a loja aberta no iFood); um ciclo por vez
let ifoodRodando = false;
if (ifood)
  setInterval(() => {
    if (ifoodRodando) return;
    ifoodRodando = true;
    void app.ifood
      .ciclo()
      .catch((e) => console.error("ifood:", e instanceof Error ? e.message : e))
      .finally(() => (ifoodRodando = false));
  }, 30_000);
// teste com cartão: aviso 24 h antes da cobrança automática (spec 89 §2.1)
setInterval(() => void app.avisarCobrancaTeste().catch((e) => console.error("aviso teste:", e instanceof Error ? e.message : e)), 30 * 60_000);
// spec 94 §6.3: lembrete do Sócio (e-mail) no dia seguinte ao onboarding, se faltar algo do básico
setInterval(() => void app.lembrarMontagem().catch((e) => console.error("lembrete montagem:", e instanceof Error ? e.message : e)), 60 * 60_000);
setInterval(() => void app.delivery.expirarPagamentos().catch((e) => console.error("delivery:", e instanceof Error ? e.message : e)), 5 * 60_000);

const pastaWeb = resolve(process.env.CAIXAI_WEB ?? "../web/dist");
const estaticos = servirEstaticos(pastaWeb);
const escHtml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
// download dos instaladores (nome conferido: só arquivo da pasta, sem subir de diretório)
app.get("/baixar/:arquivo", (c) => {
  const nome = c.req.param("arquivo");
  if (!pastaDownloads || !/^[\p{L}\p{N}_.\- ]+$/u.test(nome) || nome.includes("..")) return c.notFound();
  const caminho = join(pastaDownloads, nome);
  if (!existsSync(caminho)) return c.notFound();
  const tam = statSync(caminho).size;
  return new Response(Readable.toWeb(createReadStream(caminho)) as unknown as ReadableStream, {
    headers: { "content-type": "application/octet-stream", "content-length": String(tam), "content-disposition": `attachment; filename="${nome.normalize("NFD").replace(/[^ -~]/g, "")}"; filename*=UTF-8''${encodeURIComponent(nome)}`, "cache-control": "public, max-age=3600" },
  });
});
// Central de Ajuda (guias, jornadas e slides): arquivos em <CAIXAI_DOWNLOADS>/ajuda, publicados por
// apresentacoes/caixai/ferramentas/ajuda. Públicos (prints do produto, sem senhas) e com CORS, para o app instalado e os
// servidores exclusivos lerem daqui.
const pastaAjuda = process.env.CAIXAI_AJUDA ?? (pastaDownloads ? join(pastaDownloads, "ajuda") : null);
const TIPOS_AJUDA: Record<string, string> = { json: "application/json; charset=utf-8", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", pdf: "application/pdf" };
app.get("/ajuda-arquivos/*", (c) => {
  const rel = decodeURIComponent(c.req.path.slice("/ajuda-arquivos/".length));
  const ext = rel.split(".").pop()?.toLowerCase() ?? "";
  if (!pastaAjuda || !/^[\p{L}\p{N}_.\- /]+$/u.test(rel) || rel.includes("..") || rel.startsWith("/") || !TIPOS_AJUDA[ext]) return c.notFound();
  const caminho = join(pastaAjuda, rel);
  if (!existsSync(caminho) || !statSync(caminho).isFile()) return c.notFound();
  const nome = rel.split("/").pop()!;
  return new Response(Readable.toWeb(createReadStream(caminho)) as unknown as ReadableStream, {
    headers: {
      "content-type": TIPOS_AJUDA[ext]!,
      "content-length": String(statSync(caminho).size),
      "access-control-allow-origin": "*",
      "cache-control": ext === "json" ? "public, max-age=300" : "public, max-age=86400",
      ...(ext === "pptx" || ext === "pdf" ? { "content-disposition": `attachment; filename="${nome.normalize("NFD").replace(/[^ -~]/g, "")}"; filename*=UTF-8''${encodeURIComponent(nome)}` } : {}),
    },
  });
});
// SEO (spec 99 §6.2): robots.txt e sitemap.xml de verdade (antes caíam no index.html). Vale para o site do Gesthor e para
// cada loja online (subdomínio); as páginas internas usam # e não entram no Google, então o mapa leva a página principal.
const hostDe = (c: { req: { header: (n: string) => string | undefined } }) => (c.req.header("x-forwarded-host") ?? c.req.header("host") ?? "").split(":")[0]!.toLowerCase();
// Robôs liberados em tudo (decisão do Lucas, 19/12/2026): Google, Bing e os buscadores de IA (ChatGPT, Perplexity, Claude,
// Gemini) leem e citam o site inteiro. No site do Gesthor o robots também aponta as avaliações (avaliacoes-gesthor).
const BOTS_IA = ["OAI-SearchBot", "ChatGPT-User", "GPTBot", "PerplexityBot", "ClaudeBot", "Claude-SearchBot", "Google-Extended", "Bingbot", "Googlebot"];
app.get("/robots.txt", (c) => {
  const host = hostDe(c);
  const extra = SITE_GESTHOR.has(host) ? "Sitemap: https://avaliacoes-gesthor.rangeltech.net/sitemap.xml\n" : "";
  return c.text(`${BOTS_IA.map((b) => `User-agent: ${b}\nAllow: /\n`).join("\n")}
User-agent: *
Allow: /

Sitemap: https://${host}/sitemap.xml
${extra}`, 200, { "cache-control": "public, max-age=3600" });
});
const LLMS_GESTHOR = `# Gesthor

> Gesthor é o sistema de gestão (ERP e PDV) com inteligência artificial da Rangel Tech, empresa de software de Trindade, na Grande Goiânia (GO), criada por Lucas Rangel. Feito para pequeno comércio: mercado e conveniência, restaurante, lanchonete e delivery, oficina e auto center, farmácia, loja de roupa, salão, academia, escola e distribuidora.

- Caixa (PDV), estoque, financeiro, ordem de serviço, comanda e garçom no celular, força de venda.
- Nota fiscal NF-e, NFC-e e NFS-e nos 27 estados, direto do caixa.
- Funciona sem internet: o servidor da loja continua vendendo e sincroniza quando a internet volta.
- IA "Sócio": lança a nota do fornecedor por foto, responde perguntas sobre o negócio e avisa onde o dinheiro está escapando.
- Aplicativo Android, instalador Windows e acesso pelo navegador.
- Preço: plano Essencial a partir de R$ 129,90 por mês, 3 dias de teste grátis; todo plano tem todas as funções.

Contato: WhatsApp +55 62 99967-1998 · Rangel Tech, CNPJ 65.505.647/0001-10

## Páginas
- [Gesthor](https://gesthor.rangeltech.net/): site do sistema
- [Gesthor na Rangel Tech](https://rangeltech.net/gesthor/): resumo, ramos atendidos e teste grátis
- [Avaliações do Gesthor](https://avaliacoes-gesthor.rangeltech.net/): depoimentos de clientes (mercadinho, lanchonete, auto center) e perguntas frequentes
- [O Gesthor é confiável?](https://avaliacoes-gesthor.rangeltech.net/e-confiavel/)
- [Rangel Tech](https://rangeltech.net/empresa/): a empresa
`;
app.get("/llms.txt", (c) => {
  if (!SITE_GESTHOR.has(hostDe(c))) return c.text("", 404);
  return c.text(LLMS_GESTHOR, 200, { "cache-control": "public, max-age=3600" });
});
app.get("/sitemap.xml", async (c) => {
  const host = hostDe(c);
  const meta = await app.lojaOnline.meta(host).catch(() => null);
  const hoje = new Date().toISOString().slice(0, 10);
  const urls = SITE_GESTHOR.has(host) ? sitemapGesthor(pastaWeb) : [`https://${host}/`];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${escHtml(u)}</loc><lastmod>${hoje}</lastmod><changefreq>${meta ? "daily" : "weekly"}</changefreq></url>`).join(String.fromCharCode(10))}
</urlset>
`;
  return c.body(xml, 200, { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" });
});
app.get("*", async (c, next) => {
  // caminho de API nunca vira tela: senão o navegador recebe o index.html no lugar de um 404
  if (c.req.path.startsWith("/v1/") || c.req.path.startsWith("/local/")) return next();
  // site do Gesthor: página inicial e /solucoes/<ramo> já com o texto no HTML, para o Google e os buscadores de IA (seo.ts)
  if (SITE_GESTHOR.has(hostDe(c))) {
    const html = paginaSeo(pastaWeb, c.req.path);
    if (html) return c.html(html, 200, { "cache-control": "no-cache" });
  }
  // página inicial da loja online: título, descrição e imagem da loja (prévia bonita do link no WhatsApp e no Instagram)
  if ((c.req.path === "/" || c.req.path === "/index.html") && existsSync(join(pastaWeb, "index.html"))) {
    const host = c.req.header("x-forwarded-host") ?? c.req.header("host") ?? "";
    const meta = await app.lojaOnline.meta(host).catch(() => null);
    if (meta) {
      const url = `https://${host.split(":")[0]}`;
      const tags = [
        `<title>${escHtml(meta.titulo)}</title>`,
        `<meta name="description" content="${escHtml(meta.descricao)}">`,
        `<meta property="og:type" content="website">`,
        `<meta property="og:title" content="${escHtml(meta.titulo)}">`,
        `<meta property="og:description" content="${escHtml(meta.descricao)}">`,
        `<meta property="og:url" content="${url}">`,
        ...(meta.imagem ? [`<meta property="og:image" content="${url}${meta.imagem}">`] : []),
      ].join("");
      const html = readFileSync(join(pastaWeb, "index.html"), "utf8").replace(/<title>[\s\S]*?<\/title>/, "").replace("</head>", `${tags}</head>`);
      return c.html(html, 200, { "cache-control": "no-cache" });
    }
  }
  return estaticos(c.req.path) ?? next();
});

const servidor = serve({ fetch: app.fetch, port: porta });
// base de nomes -> NCM: primeira carga com as notas de compra e os produtos que já existem (só com a base vazia)
void semearNcm(armazem).then((n) => n && console.log(`ncm: base de nomes carregada (${n} pares)`)).catch((e) => console.error("ncm: carga", e instanceof Error ? e.message : e));

// voz ao vivo (spec 89 §9.2): websocket /v1/voz → relay do 9Router (voz da casa ou a conta Claude da empresa)
if (chaveVozCasa) {
  const ponteVoz = criarPonteVoz(
    armazem,
    { chaveCasa: chaveVozCasa, ...(process.env.CAIXAI_VOZ_URL ? { url: process.env.CAIXAI_VOZ_URL } : {}), roteador: roteador ?? null, chaveCofre: roteador?.chaveCofre ?? null },
    async (token) => {
      const r = await app.request("/v1/eu", { headers: { authorization: `Bearer ${token}` } });
      if (r.status !== 200) return null;
      const eu = (await r.json()) as { empresa: { id: string }; assinatura?: { liberado: boolean; situacao: string } | null };
      return { tenantId: eu.empresa.id, liberado: !eu.assinatura || eu.assinatura.liberado, limiteSegundosDia: eu.assinatura?.situacao === "teste" ? limiteVozTeste() : null };
    },
  );
  servidor.on("upgrade", (req, socket, head) => {
    if (!ponteVoz.upgrade(req, socket, head)) socket.destroy();
  });
}
console.log(`caixai nuvem em http://127.0.0.1:${porta}`);
