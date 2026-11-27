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

// ---------------- provedores do cliente (tela IA > Provedores) ----------------

/** Provedores que o Caixaí oferece na tela, com o id do 9Router e o modelo padrão (nomes que o dono reconhece). */
export const CATALOGO_PROVEDORES = [
  { id: "openai", nome: "ChatGPT (OpenAI)", modelo: "gpt-5.4-mini", ajuda: "Chave em platform.openai.com > API keys" },
  { id: "anthropic", nome: "Claude (Anthropic)", modelo: "claude-sonnet-4-20250514", ajuda: "Chave em console.anthropic.com > API Keys" },
  { id: "gemini", nome: "Gemini (Google)", modelo: "gemini-3.8-flash", ajuda: "Chave em aistudio.google.com > Get API key" },
  { id: "deepseek", nome: "DeepSeek", modelo: "deepseek-v4-pro", ajuda: "Chave em platform.deepseek.com > API keys" },
  { id: "openrouter", nome: "OpenRouter", modelo: "openai/gpt-5.4-mini", ajuda: "Chave em openrouter.ai > Keys (dá acesso a vários modelos)" },
] as const;

export interface ProvedorCliente {
  id: string;
  provedor: string;
  nome: string;
  modelo: string | null;
  situacao: string | null;
  erro: string | null;
}

interface Conexao {
  id: string;
  provider: string;
  name?: string;
  defaultModel?: string | null;
  testStatus?: string | null;
  lastError?: string | null;
}

async function conexoes(o: OpcoesRoteador, tenantId: string) {
  const api = cliente(o);
  const nos = (await api<{ nodes?: { id: string; prefix: string }[] }>("GET", "/api/provider-nodes", undefined, tenantId)).json.nodes ?? [];
  const casa = nos.find((n) => n.prefix === PREFIXO_CASA)?.id ?? null;
  const lista = (await api<{ connections?: Conexao[] }>("GET", "/api/providers", undefined, tenantId)).json.connections ?? [];
  return { casa, lista };
}

/** Provedores do cliente (sem a IA da casa e nunca com a chave). */
export async function listarProvedores(o: OpcoesRoteador, tenantId: string): Promise<ProvedorCliente[]> {
  const { casa, lista } = await conexoes(o, tenantId);
  return lista
    .filter((c) => c.provider !== casa)
    .map((c) => ({ id: c.id, provedor: c.provider, nome: c.name ?? c.provider, modelo: c.defaultModel ?? null, situacao: c.testStatus ?? null, erro: motivoProvedor(c.lastError) }));
}

/** Último erro do provedor em português (o 9Router devolve o corpo cru do provedor). */
export function motivoProvedor(erro: string | null | undefined): string | null {
  if (!erro) return null;
  if (/\b401\b|\b403\b|api key|unauthorized|invalid.*key/i.test(erro)) return "O provedor recusou a chave. Confira se copiou a chave inteira e se ela está ativa.";
  if (/\b402\b|quota|billing|insufficient|credit/i.test(erro)) return "A conta no provedor está sem crédito ou estourou a cota.";
  if (/\b429\b|rate.?limit/i.test(erro)) return "O provedor está limitando as perguntas agora. Enquanto isso, a IA da casa responde.";
  if (/\b404\b|model.*not.*found|does not exist/i.test(erro)) return "O provedor não tem esse modelo. Troque o modelo ou use o padrão.";
  return "O provedor não respondeu. Enquanto isso, a IA da casa responde.";
}

/** O combo do Caixaí: provedores do cliente primeiro (na ordem em que foram ligados), a IA da casa por último como reserva. */
export async function reconstruirCombo(o: OpcoesRoteador, tenantId: string) {
  const api = cliente(o);
  const { casa, lista } = await conexoes(o, tenantId);
  const modelos = lista.filter((c) => c.provider !== casa && c.defaultModel).map((c) => `${c.provider}/${c.defaultModel}`);
  modelos.push(`${PREFIXO_CASA}/${o.casa.modelo}`);
  const combo = ((await api<{ combos?: { id: string; name: string }[] }>("GET", "/api/combos", undefined, tenantId)).json.combos ?? []).find((c) => c.name === COMBO_CAIXAI);
  if (!combo) throw new ErroRoteador("combo do Caixaí não existe neste tenant");
  await api("PUT", `/api/combos/${combo.id}`, { name: COMBO_CAIXAI, models: [...new Set(modelos)], strategy: { fallbackStrategy: "fallback" } }, tenantId);
  return modelos;
}

/** Liga um provedor do cliente pela chave de API e o põe na frente da IA da casa. */
export async function adicionarProvedor(o: OpcoesRoteador, tenantId: string, p: { provedor: string; chave: string; modelo?: string | null }) {
  const cat = CATALOGO_PROVEDORES.find((x) => x.id === p.provedor);
  if (!cat) throw new ErroRoteador(`provedor fora do catálogo: ${p.provedor}`);
  const api = cliente(o);
  const r = await api<{ connection?: { id: string } }>("POST", "/api/providers", { provider: cat.id, apiKey: p.chave, name: cat.nome, defaultModel: p.modelo?.trim() || cat.modelo }, tenantId);
  await reconstruirCombo(o, tenantId);
  return { id: r.json.connection?.id ?? null };
}

export async function removerProvedor(o: OpcoesRoteador, tenantId: string, id: string) {
  const { casa, lista } = await conexoes(o, tenantId);
  const c = lista.find((x) => x.id === id);
  if (!c || c.provider === casa) throw new ErroRoteador("provedor não encontrado");
  await cliente(o)("DELETE", `/api/providers/${id}`, undefined, tenantId);
  await reconstruirCombo(o, tenantId);
}
