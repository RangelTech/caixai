/**
 * Pix padrão do Banco Central (API Pix v2: /cob, /pix) com um perfil por banco: host, token, escopo, cabeçalhos e
 * diferenças de cada um. Perfis conferidos no brbank (MIT, kmee/brbank, adapters/pix_bacen.py) e na documentação.
 * BB e Sicoob validados no sandbox pelo brbank; os demais pela documentação (primeiro cliente valida).
 */
import { ClienteBanco, ErroBanco, reais, tokenOAuth, type ConfigToken } from "./http.js";
import type { Ambiente, PixCriado, PixSituacao, ProvedorDireto } from "./tipos.js";

interface PerfilPix {
  url: Record<Ambiente, string>;
  token: Record<Ambiente, string>;
  modo: ConfigToken["modo"];
  modoSandbox?: ConfigToken["modo"];
  /** escopo pedido no token (null = o banco não usa escopo) */
  escopo: string | null;
  mtlsSandbox: boolean;
  /** query param com a chave do app (BB) */
  appKey?: string;
  /** cabeçalho com o client_id (Sicoob) */
  cabecalhoClientId?: string;
  /** campo da resposta que traz o copia e cola, se não for `pixCopiaECola` */
  alias?: string;
  /** cria por POST /cob (sem txid na URL) no sandbox (Santander) */
  postSandbox?: boolean;
  /** host da revisão (PATCH) diferente (Santander v2) */
  revisao?: string;
}

const ESCOPOS = "cob.write cob.read pix.write pix.read";
/** Inter: token por escopo; a integração do lojista pode não ter pix.write (só recebe). */
const ESCOPOS_INTER = "cob.write cob.read";

export const PERFIS_PIX: Record<string, PerfilPix> = {
  inter: { url: { sandbox: "https://cdpj-sandbox.partners.uatinter.co/pix/v2", producao: "https://cdpj.partners.bancointer.com.br/pix/v2" }, token: { sandbox: "https://cdpj-sandbox.partners.uatinter.co/oauth/v2/token", producao: "https://cdpj.partners.bancointer.com.br/oauth/v2/token" }, modo: "form", escopo: ESCOPOS_INTER, mtlsSandbox: true },
  bb: { url: { sandbox: "https://api.hm.bb.com.br/pix/v2", producao: "https://api-pix.bb.com.br/pix/v2" }, token: { sandbox: "https://oauth.hm.bb.com.br/oauth/token", producao: "https://oauth.bb.com.br/oauth/token" }, modo: "basic", escopo: ESCOPOS, mtlsSandbox: false, appKey: "gw-dev-app-key", alias: "textoImagemQRcode" },
  sicoob: { url: { sandbox: "https://sandbox.sicoob.com.br/sicoob/sandbox/pix/api/v2", producao: "https://api.sicoob.com.br/pix/api/v2" }, token: { sandbox: "", producao: "https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token" }, modo: "sem_segredo", modoSandbox: "estatico", escopo: ESCOPOS, mtlsSandbox: false, cabecalhoClientId: "client_id", alias: "brcode" },
  sicredi: { url: { sandbox: "https://api-pix-h.sicredi.com.br/api/v2", producao: "https://api-pix.sicredi.com.br/api/v2" }, token: { sandbox: "https://api-pix-h.sicredi.com.br/oauth/token", producao: "https://api-pix.sicredi.com.br/oauth/token" }, modo: "basic", escopo: ESCOPOS, mtlsSandbox: true },
  itau: { url: { sandbox: "https://devportal.itau.com.br/sandboxapi/pix_recebimentos_ext_v2/v2", producao: "https://secure.api.itau/pix_recebimentos/v2" }, token: { sandbox: "https://devportal.itau.com.br/api/jwt", producao: "https://sts.itau.com.br/as/token.oauth2" }, modo: "form", escopo: null, mtlsSandbox: false },
  bradesco: { url: { sandbox: "https://openapisandbox.prebanco.com.br/v2", producao: "https://qrpix.bradesco.com.br/v2" }, token: { sandbox: "https://openapisandbox.prebanco.com.br/auth/server/oauth/token", producao: "https://qrpix.bradesco.com.br/auth/server/oauth/token" }, modo: "form", escopo: null, mtlsSandbox: true },
  santander: { url: { sandbox: "https://pix.santander.com.br/api/v1/sandbox", producao: "https://trust-pix.santander.com.br/api/v1" }, token: { sandbox: "https://pix.santander.com.br/sandbox/oauth/token?grant_type=client_credentials", producao: "https://trust-pix.santander.com.br/oauth/token?grant_type=client_credentials" }, modo: "form", escopo: null, mtlsSandbox: false, postSandbox: true, revisao: "https://trust-pix.santander.com.br/api/v2" },
  efi: { url: { sandbox: "https://pix-h.api.efipay.com.br/v2", producao: "https://pix.api.efipay.com.br/v2" }, token: { sandbox: "https://pix-h.api.efipay.com.br/oauth/token", producao: "https://pix.api.efipay.com.br/oauth/token" }, modo: "basic_json", escopo: null, mtlsSandbox: true },
};

/** Pix BCB de um banco. Usado sozinho (bancos só com Pix) ou dentro do adaptador completo (Inter). */
export function pixBcb(cli: ClienteBanco, banco: string, amb: Ambiente) {
  const p = PERFIS_PIX[banco];
  if (!p) throw new ErroBanco(`Sem Pix direto para ${banco}.`, 0);
  const mtls = amb === "producao" || p.mtlsSandbox;
  const base = p.url[amb];
  const q = (url: string) => (p.appKey && cli.cred.dev_app_key ? `${url}${url.includes("?") ? "&" : "?"}${p.appKey}=${encodeURIComponent(cli.cred.dev_app_key)}` : url);
  const cab = async () => {
    const tk = await tokenOAuth(cli, { url: p.token[amb], modo: amb === "sandbox" && p.modoSandbox ? p.modoSandbox : p.modo, escopo: p.escopo ?? undefined, mtls });
    return { authorization: `Bearer ${tk}`, ...(p.cabecalhoClientId && cli.cred.client_id ? { [p.cabecalhoClientId]: cli.cred.client_id } : {}) };
  };
  return {
    async criar(x: { txid: string; chave: string; valor: number; descricao: string; expiracaoSeg: number }): Promise<PixCriado> {
      const corpo = { calendario: { expiracao: Math.max(60, Math.round(x.expiracaoSeg)) }, valor: { original: reais(x.valor) }, chave: x.chave, solicitacaoPagador: x.descricao.slice(0, 140) };
      const porPost = amb === "sandbox" && p.postSandbox;
      const r = await cli.chamar<Record<string, unknown>>({ metodo: porPost ? "POST" : "PUT", url: q(porPost ? `${base}/cob` : `${base}/cob/${x.txid}`), operacao: "pix_criar", json: corpo, cabecalhos: await cab(), mtls });
      const copia = String(r.json?.pixCopiaECola ?? (p.alias ? r.json?.[p.alias] : "") ?? "");
      if (!copia) throw new ErroBanco("O banco não devolveu o Pix copia e cola.", r.status, r.json);
      return { txid: String(r.json?.txid ?? x.txid), copiaECola: copia, qrBase64: null };
    },
    async consultar(txid: string): Promise<PixSituacao> {
      const r = await cli.chamar<{ status?: string; pix?: { endToEndId?: string; valor?: string; horario?: string }[] }>({ metodo: "GET", url: q(`${base}/cob/${txid}`), operacao: "pix_consultar", cabecalhos: await cab(), mtls });
      const st = String(r.json?.status ?? "").toUpperCase();
      const pagos = r.json?.pix ?? [];
      // CONCLUIDA sem nenhum Pix na lista não prova recebimento (brbank): continua ativa
      if (st === "CONCLUIDA" && pagos.length) {
        const total = pagos.reduce((s, x) => s + Math.round(Number(x.valor ?? 0) * 100), 0);
        return { status: 2, e2e: pagos[0]!.endToEndId ?? null, valorPago: total, quando: pagos[0]!.horario ?? null };
      }
      if (st === "REMOVIDA_PELO_USUARIO_RECEBEDOR") return { status: 3, e2e: null, valorPago: null, quando: null };
      if (st === "REMOVIDA_PELO_PSP") return { status: 4, e2e: null, valorPago: null, quando: null };
      return { status: 1, e2e: null, valorPago: null, quando: null };
    },
    async cancelar(txid: string): Promise<void> {
      await cli.chamar({ metodo: "PATCH", url: q(`${p.revisao && amb === "producao" ? p.revisao : base}/cob/${txid}`), operacao: "pix_cancelar", json: { status: "REMOVIDA_PELO_USUARIO_RECEBEDOR" }, cabecalhos: await cab(), mtls });
    },
    /** Webhook do Pix (padrão do BC): o banco chama `url` a cada Pix recebido nessa chave. */
    async webhook(chave: string, url: string): Promise<void> {
      await cli.chamar({ metodo: "PUT", url: q(`${base}/webhook/${encodeURIComponent(chave)}`), operacao: "pix_webhook", json: { webhookUrl: url }, cabecalhos: await cab(), mtls });
    },
    /** prova de credencial: pega o token (e, no BB/Sicoob, uma consulta vazia) */
    async testar(): Promise<string> {
      await cab();
      return "token ok";
    },
  };
}

/** Aviso do Pix pelo padrão do BC (BB, Sicoob, Itaú, Santander, Bradesco, Sicredi, Efí, Inter). */
export function avisoPix(pix: { webhook(chave: string, url: string): Promise<void> }): NonNullable<ProvedorDireto["avisos"]> {
  return {
    async registrar(url, chavePix) {
      if (!chavePix) return [];
      await pix.webhook(chavePix, url);
      return ["pix"];
    },
  };
}

