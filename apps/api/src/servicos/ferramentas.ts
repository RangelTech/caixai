/**
 * Ferramentas de LEITURA da IA (spec 67 §10.3 e §22.6 passo 2). Cada uma chama a própria API do Caixaí com o token de quem
 * pergunta: a permissão por tela e o isolamento por empresa valem do mesmo jeito que na tela. Nada aqui escreve.
 */
import type { FerramentaModelo } from "./ia.js";

const obj = (props: Record<string, unknown>, obrig: string[] = []) => ({ type: "object", properties: props, required: obrig, additionalProperties: false });
const data = { type: "string", description: "Data no formato AAAA-MM-DD (horário de Brasília)" };

export const FERRAMENTAS_LEITURA: FerramentaModelo[] = [
  {
    type: "function",
    function: {
      name: "consultar_vendas",
      description: "Resumo das vendas num período: total vendido, quantidade de vendas, ticket médio, canceladas e total por forma de pagamento. Use para 'quanto vendi', comparações entre dias, semanas ou meses.",
      parameters: obj({ de: data, ate: data }, ["de", "ate"]),
    },
  },
  {
    type: "function",
    function: {
      name: "buscar_produto",
      description: "Procura produtos pelo nome, código ou código de barras e devolve preço, custo, unidade, NCM e se controla estoque.",
      parameters: obj({ termo: { type: "string", description: "Parte do nome, código ou código de barras" } }, ["termo"]),
    },
  },
  {
    type: "function",
    function: {
      name: "consultar_estoque",
      description: "Saldo de estoque dos produtos. Com abaixo_minimo=true traz só o que está abaixo do estoque mínimo (o que precisa repor).",
      parameters: obj({ termo: { type: "string", description: "Filtro opcional pelo nome ou código" }, abaixo_minimo: { type: "boolean" } }),
    },
  },
  {
    type: "function",
    function: {
      name: "contas_a_receber",
      description: "Clientes com dinheiro a receber (crediário/fiado): quanto cada um deve, quanto está vencido e o vencimento mais antigo.",
      parameters: obj({}),
    },
  },
  {
    type: "function",
    function: {
      name: "contas_a_pagar",
      description: "Contas a pagar da loja (fornecedores, despesas) por situação: aberto (a vencer e vencidas), vencido ou pago.",
      parameters: obj({ situacao: { type: "string", enum: ["aberto", "vencido", "pago"] } }),
    },
  },
  {
    type: "function",
    function: {
      name: "consultar_notas",
      description: "Notas fiscais emitidas (NFC-e, NF-e, NFS-e) com situação, número, valor e motivo da rejeição quando houver.",
      parameters: obj({ status: { type: "string", enum: ["autorizada", "pendente", "rejeitada", "cancelada"] } }),
    },
  },
];

/** Chamada interna à API (GET) com o token do usuário. */
export type ChamarApi = (caminho: string) => Promise<{ status: number; json: unknown }>;

/** Início e fim (ms) de um dia em Brasília (UTC−3). */
function diaMs(d: string, fim: boolean): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d ?? "");
  if (!m) return null;
  const base = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 3);
  return fim ? base + 86_400_000 - 1 : base;
}

/** Corta listas e textos para não estourar o contexto do modelo. */
function enxugar(v: unknown, max = 25): unknown {
  if (Array.isArray(v)) return v.slice(0, max).map((x) => enxugar(x, max));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => !/xml|hash|token|cifrad|senha/i.test(k)).map(([k, x]) => [k, enxugar(x, max)]));
  if (typeof v === "string" && v.length > 300) return `${v.slice(0, 300)}…`;
  return v;
}

const br = (d: string) => d.split("-").reverse().join("/");

/**
 * Executa a ferramenta. Devolve o conteúdo para o modelo (JSON) e o resumo para mostrar ao usuário ("consultei as vendas de 01/11 a 26/11").
 * Valores de dinheiro vêm em centavos e quantidades em milésimos: o conteúdo avisa o modelo.
 */
export async function executarFerramenta(nome: string, argumentosJson: string, chamar: ChamarApi): Promise<{ resumo: string; conteudo: string }> {
  let args: Record<string, unknown> = {};
  try {
    args = argumentosJson ? (JSON.parse(argumentosJson) as Record<string, unknown>) : {};
  } catch {
    return { resumo: "pedido inválido", conteudo: JSON.stringify({ erro: "Argumentos inválidos (JSON)." }) };
  }
  let caminho: string;
  let resumo: string;
  const s = (k: string) => (typeof args[k] === "string" ? (args[k] as string).trim() : "");
  switch (nome) {
    case "consultar_vendas": {
      const de = diaMs(s("de"), false);
      const ate = diaMs(s("ate"), true);
      if (de === null || ate === null || ate < de) return { resumo: "período inválido", conteudo: JSON.stringify({ erro: "Informe de e ate no formato AAAA-MM-DD." }) };
      caminho = `/v1/vendas/resumo?de=${de}&ate=${ate}`;
      resumo = s("de") === s("ate") ? `vendas de ${br(s("de"))}` : `vendas de ${br(s("de"))} a ${br(s("ate"))}`;
      break;
    }
    case "buscar_produto":
      caminho = `/v1/produtos?limite=10&q=${encodeURIComponent(s("termo"))}`;
      resumo = `produtos "${s("termo")}"`;
      break;
    case "consultar_estoque":
      caminho = `/v1/estoque?${args.abaixo_minimo ? "abaixo_minimo=1&" : ""}${s("termo") ? `q=${encodeURIComponent(s("termo"))}` : ""}`;
      resumo = args.abaixo_minimo ? "produtos abaixo do estoque mínimo" : s("termo") ? `estoque de "${s("termo")}"` : "estoque";
      break;
    case "contas_a_receber":
      caminho = "/v1/receber/clientes";
      resumo = "contas a receber dos clientes";
      break;
    case "contas_a_pagar": {
      const sit = ["aberto", "vencido", "pago"].includes(s("situacao")) ? s("situacao") : "aberto";
      caminho = `/v1/pagar?situacao=${sit}`;
      resumo = `contas a pagar (${sit})`;
      break;
    }
    case "consultar_notas":
      caminho = `/v1/notas${s("status") ? `?status=${encodeURIComponent(s("status"))}` : ""}`;
      resumo = s("status") ? `notas fiscais ${s("status")}s` : "notas fiscais";
      break;
    default:
      return { resumo: "ferramenta desconhecida", conteudo: JSON.stringify({ erro: `Ferramenta ${nome} não existe.` }) };
  }
  const r = await chamar(caminho);
  if (r.status === 403) return { resumo: `${resumo} (sem acesso)`, conteudo: JSON.stringify({ erro: "Este usuário não tem acesso a essa informação. Diga isso e sugira pedir ao dono." }) };
  if (r.status >= 400) return { resumo: `${resumo} (falhou)`, conteudo: JSON.stringify({ erro: `A consulta falhou (${r.status}).`, detalhe: enxugar(r.json) }) };
  return { resumo, conteudo: JSON.stringify({ observacao: "Valores de dinheiro em centavos (divida por 100). Quantidades em milésimos (divida por 1000).", dados: enxugar(r.json) }) };
}
