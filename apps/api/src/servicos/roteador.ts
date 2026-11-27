/**
 * IA por empresa no 9Router multi-tenant (spec 67 §22.5): cada empresa do Caixaí é um tenant, com a "IA da casa" como provedor
 * padrão e uma chave de consumo RESTRITA ao combo do Caixaí. O Caixaí fala com o gerenciamento (/api/*) pelo token de serviço
 * (x-admin-token) e sempre com x-tenant-id; as perguntas vão ao Hermes único (ou direto ao /v1 do 9Router) com a chave do tenant.
 * Contrato: repos/9router-multitenant/docs/multitenant/BFF-API.md.
 */
import { modeloOpenAi, type ModeloIa } from "./ia.js";

export interface OpcoesRoteador {
  /** Base do 9Router (rede interna), ex.: http://9router:20128 */
  url: string;
  /** Token de serviço (MT_ADMIN_TOKEN, ≥ 32 caracteres). */
  adminToken: string;
  /** IA da casa: endpoint OpenAI-compatível, chave e modelo que entram como provedor padrão de cada tenant. */
  casa: { url: string; chave: string; modelo: string };
  /** Onde as perguntas vão (o Hermes único, que repassa a chave ao 9Router). Padrão: o /v1 do próprio 9Router. */
  urlModelo?: string;
  fetch?: typeof fetch;
}

export const COMBO_CAIXAI = "caixai";
const PREFIXO_CASA = "casa";

export class ErroRoteador extends Error {}

function cliente(o: OpcoesRoteador) {
  const f = o.fetch ?? fetch;
  const base = o.url.replace(/\/$/, "");
  return async <T>(metodo: string, caminho: string, corpo?: unknown, tenant?: string): Promise<{ status: number; json: T }> => {
    const r = await f(`${base}${caminho}`, {
      method: metodo,
      headers: { "content-type": "application/json", "x-admin-token": o.adminToken, ...(tenant ? { "x-tenant-id": tenant } : {}) },
      ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
    });
    const t = await r.text();
    let json = {} as T;
    try {
      json = (t ? JSON.parse(t) : {}) as T;
    } catch {
      /* corpo não JSON */
    }
    if (r.status >= 400) throw new ErroRoteador(`9Router ${metodo} ${caminho} respondeu ${r.status}: ${(json as { error?: string }).error ?? t.slice(0, 120)}`);
    return { status: r.status, json };
  };
}

/**
 * Cria (ou completa) o tenant da empresa e devolve uma chave nova restrita ao combo do Caixaí. Idempotente nos passos:
 * tenant, nó "casa", conexão da casa e combo só são criados se faltarem.
 */
export async function provisionarTenant(o: OpcoesRoteador, tenantId: string, nome: string): Promise<{ chave: string; combo: string }> {
  const api = cliente(o);
  // o gateway exige x-tenant-id igual ao id até na criação (medido no 9Router real; o BFF-API.md diz "sem x-tenant-id")
  await api("POST", "/api/tenants", { id: tenantId, name: nome.slice(0, 80) || tenantId }, tenantId);

  const nos = (await api<{ nodes?: { id: string; prefix: string }[] }>("GET", "/api/provider-nodes", undefined, tenantId)).json.nodes ?? [];
  let no = nos.find((n) => n.prefix === PREFIXO_CASA);
  if (!no) no = (await api<{ node: { id: string; prefix: string } }>("POST", "/api/provider-nodes", { name: "IA da casa", prefix: PREFIXO_CASA, apiType: "chat", baseUrl: o.casa.url }, tenantId)).json.node;

  const conexoes = (await api<{ connections?: { provider: string }[] }>("GET", "/api/providers", undefined, tenantId)).json.connections ?? [];
  if (!conexoes.some((c) => c.provider === no!.id)) await api("POST", "/api/providers", { provider: no.id, apiKey: o.casa.chave, name: "IA da casa", defaultModel: o.casa.modelo }, tenantId);

  const combos = (await api<{ combos?: { name: string }[] }>("GET", "/api/combos", undefined, tenantId)).json.combos ?? [];
  if (!combos.some((c) => c.name === COMBO_CAIXAI)) await api("POST", "/api/combos", { name: COMBO_CAIXAI, models: [`${PREFIXO_CASA}/${o.casa.modelo}`] }, tenantId);

  const k = (await api<{ key?: string }>("POST", "/api/keys", { name: "caixai", allowedCombos: [COMBO_CAIXAI] }, tenantId)).json;
  if (!k.key) throw new ErroRoteador("9Router não devolveu a chave do tenant");
  return { chave: k.key, combo: COMBO_CAIXAI };
}

/** Modelo que fala com a IA usando a chave do tenant (o combo decide qual provedor responde). */
export function modeloDoTenant(o: OpcoesRoteador, chave: string, combo = COMBO_CAIXAI): ModeloIa {
  return modeloOpenAi({ url: o.urlModelo ?? `${o.url.replace(/\/$/, "")}/v1`, chave, modelo: combo, ...(o.fetch ? { fetch: o.fetch } : {}) });
}

/** Uso do tenant no período (totais do 9Router), para a cota do plano. */
export async function usoDoTenant(o: OpcoesRoteador, tenantId: string, desde: string, ate: string) {
  const api = cliente(o);
  const r = await api<{ requests?: number; promptTokens?: number; completionTokens?: number; cost?: number; errors?: number }>("GET", `/api/tenants/${tenantId}/usage?since=${encodeURIComponent(desde)}&until=${encodeURIComponent(ate)}`, undefined, tenantId);
  return { perguntas: r.json.requests ?? 0, tokens: (r.json.promptTokens ?? 0) + (r.json.completionTokens ?? 0), custo: r.json.cost ?? 0, erros: r.json.errors ?? 0 };
}
