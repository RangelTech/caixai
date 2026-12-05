/**
 * A IA gera a planilha (spec 73 §8.4): "me gera um Excel com os clientes de São Paulo". A ferramenta busca a lista pela
 * API como o próprio usuário (mesmas permissões e filtros da tela), monta o .xlsx (ou .csv) e guarda por 1 hora atrás de
 * um link aleatório. O chat mostra o botão de baixar; o arquivo nunca passa pelo modelo.
 */
import { randomBytes } from "node:crypto";
import { gerarCsv, gerarXlsx, type Celula, type Planilha } from "@caixai/core";
import type { FerramentaModelo } from "./ia.js";
import type { ChamarApi } from "./ferramentas.js";

const LISTAS = ["clientes", "fornecedores", "produtos", "estoque", "contas_a_receber", "contas_a_pagar", "vendas", "notas", "pedidos", "ordens_servico"] as const;
type Lista = (typeof LISTAS)[number];

export const FERRAMENTA_EXPORTAR: FerramentaModelo = {
  type: "function",
  function: {
    name: "exportar_lista",
    description:
      "Gera um arquivo Excel (.xlsx) ou CSV com uma lista do sistema para o usuário baixar (clientes, fornecedores, produtos, estoque, contas a receber/pagar, vendas, notas, pedidos, OS). Use quando ele pedir planilha, Excel, arquivo ou 'exportar'. O link de download aparece sozinho no chat: não escreva o link, só diga o que foi gerado e quantas linhas.",
    parameters: {
      type: "object",
      properties: {
        lista: { type: "string", enum: [...LISTAS] },
        formato: { type: "string", enum: ["xlsx", "csv"], description: "xlsx (padrão) ou csv" },
        busca: { type: "string", description: "Texto livre (nome, código, documento)" },
        inicial: { type: "string", description: "Clientes/fornecedores: nome começa com" },
        uf: { type: "string", description: "Clientes: UF (2 letras), ex.: SP" },
        cidade: { type: "string", description: "Clientes: cidade" },
        bairro: { type: "string", description: "Clientes: bairro" },
        situacao: { type: "string", description: "clientes: ativos|inativos|bloqueados; contas a pagar: aberto|vencido|pago; notas: autorizada|cancelada|rejeitada|pendente" },
        com_email: { type: "boolean" },
        com_telefone: { type: "boolean" },
        abaixo_minimo: { type: "boolean", description: "Estoque: só o que está abaixo do mínimo" },
        de: { type: "string", description: "Vendas: data inicial AAAA-MM-DD" },
        ate: { type: "string", description: "Vendas: data final AAAA-MM-DD" },
      },
      required: ["lista"],
      additionalProperties: false,
    },
  },
};

interface Guardado {
  nome: string;
  tipo: string;
  dados: Uint8Array;
  tenant: string;
  expira: number;
}
const GUARDADOS = new Map<string, Guardado>();
const VALIDADE = 60 * 60 * 1000;

function limpar(agora: number) {
  for (const [k, v] of GUARDADOS) if (v.expira < agora) GUARDADOS.delete(k);
}

/** Guarda um arquivo gerado (planilha do agente, por exemplo) e devolve o caminho de download (vale 1 hora). */
export function guardarArquivo(nome: string, dados: Uint8Array, tenant: string, agora = Date.now()): string {
  limpar(agora);
  const token = randomBytes(24).toString("base64url");
  const ext = nome.split(".").pop()?.toLowerCase() ?? "";
  const tipo = ext === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : ext === "csv" ? "text/csv; charset=utf-8" : ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : "application/octet-stream";
  GUARDADOS.set(token, { nome, tipo, dados, tenant, expira: agora + VALIDADE });
  return `/v1/ia/arquivo/${token}`;
}

/** Entrega o arquivo guardado (rota pública com token aleatório de 32 caracteres; some em 1 hora). */
export function arquivoGuardado(token: string, agora = Date.now()): Guardado | null {
  limpar(agora);
  return GUARDADOS.get(token) ?? null;
}

const dia = (d: string, fim: boolean) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return null;
  const base = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 3);
  return fim ? base + 86_400_000 - 1 : base;
};
const reais = (c: unknown) => (typeof c === "number" ? c / 100 : null);
const dataHora = (t: unknown) => (typeof t === "number" ? new Date(t - 3 * 3_600_000).toISOString().slice(0, 16).replace("T", " ").split(" ").map((p, i) => (i ? p : p.split("-").reverse().join("/"))).join(" ") : "");
const dataBr = (d: unknown) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10).split("-").reverse().join("/") : "");
type R = Record<string, unknown>;
const t = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** Busca todas as páginas (até 20 mil linhas) de uma listagem paginada. */
async function paginado(chamar: ChamarApi, base: string): Promise<R[]> {
  const todos: R[] = [];
  for (let pagina = 0; pagina < 100; pagina++) {
    const r = await chamar(`${base}${base.includes("?") ? "&" : "?"}limite=200&pagina=${pagina}`);
    if (r.status !== 200) throw Object.assign(new Error("sem_acesso"), { status: r.status });
    const l = (Array.isArray(r.json) ? r.json : []) as R[];
    todos.push(...l);
    if (l.length < 200) break;
  }
  return todos;
}

async function uma(chamar: ChamarApi, caminho: string): Promise<unknown> {
  const r = await chamar(caminho);
  if (r.status !== 200) throw Object.assign(new Error("sem_acesso"), { status: r.status });
  return r.json;
}

/** Monta a planilha da lista pedida, chamando a API como o usuário. */
export async function montarPlanilha(lista: Lista, a: R, chamar: ChamarApi): Promise<{ planilha: Planilha; descricao: string }> {
  const s = (k: string) => (typeof a[k] === "string" ? (a[k] as string).trim() : "");
  const q = encodeURIComponent(s("busca"));
  switch (lista) {
    case "clientes":
    case "fornecedores": {
      const p = new URLSearchParams();
      if (s("busca")) p.set("q", s("busca"));
      for (const k of ["inicial", "uf", "cidade", "bairro", "situacao"]) if (s(k)) p.set(k, s(k));
      if (a.com_email) p.set("com_email", "1");
      if (a.com_telefone) p.set("com_telefone", "1");
      const l = await paginado(chamar, `/v1/${lista}?${p.toString()}`);
      const e = (x: R) => (x.endereco && typeof x.endereco === "object" ? (x.endereco as R) : {});
      return {
        descricao: lista === "clientes" ? "clientes" : "fornecedores",
        planilha: {
          aba: lista === "clientes" ? "Clientes" : "Fornecedores",
          colunas: ["Nome", "CPF/CNPJ", "Telefone", "E-mail", "Endereço", "Bairro", "Cidade", "UF", "CEP", "Limite de crédito (R$)", "Situação"],
          linhas: l.map((x) => [t(x.nome), t(x.documento), t(x.telefone), t(x.email), [t(e(x).logradouro), t(e(x).numero)].filter(Boolean).join(", "), t(e(x).bairro), t(e(x).municipio), t(e(x).uf), t(e(x).cep), reais(x.limite_credito), x.bloqueado ? "Bloqueado" : x.ativo ? "Ativo" : "Inativo"]),
        },
      };
    }
    case "produtos": {
      const l = await paginado(chamar, `/v1/produtos?q=${q}`);
      return { descricao: "produtos", planilha: { aba: "Produtos", colunas: ["Código", "Descrição", "Unidade", "Preço (R$)", "Custo (R$)", "Estoque", "Estoque mínimo"], linhas: l.map((x) => [t(x.codigo), t(x.descricao), t(x.unidade), reais(x.preco), reais(x.custo), typeof x.saldo === "number" ? x.saldo / 1000 : null, typeof x.estoque_minimo === "number" ? x.estoque_minimo / 1000 : null]) } };
    }
    case "estoque": {
      const l = (await uma(chamar, `/v1/estoque?q=${q}${a.abaixo_minimo ? "&abaixo_minimo=1" : ""}`)) as R[];
      return { descricao: a.abaixo_minimo ? "produtos abaixo do mínimo" : "estoque", planilha: { aba: "Estoque", colunas: ["Código", "Descrição", "Unidade", "Saldo", "Mínimo", "Custo (R$)"], linhas: l.map((x) => [t(x.codigo), t(x.descricao), t(x.unidade), (x.saldo as number) / 1000, typeof x.estoque_minimo === "number" ? x.estoque_minimo / 1000 : null, reais(x.custo)]) } };
    }
    case "contas_a_receber": {
      const r = (await uma(chamar, `/v1/receber/clientes?q=${q}${s("situacao") === "vencido" ? "&situacao=vencido" : ""}`)) as { clientes: R[] };
      return { descricao: "contas a receber por cliente", planilha: { aba: "A receber", colunas: ["Cliente", "Telefone", "Em aberto (R$)", "Vencido (R$)", "Próximo vencimento", "Dias de atraso"], linhas: r.clientes.map((x) => [t(x.nome), t(x.telefone), reais(x.em_aberto), reais(x.vencido), dataBr(x.proximo), x.atraso as number]) } };
    }
    case "contas_a_pagar": {
      const sit = ["aberto", "vencido", "pago"].includes(s("situacao")) ? s("situacao") : "aberto";
      const r = (await uma(chamar, `/v1/pagar?situacao=${sit}&q=${q}`)) as { contas: R[] };
      return { descricao: `contas a pagar (${sit})`, planilha: { aba: "A pagar", colunas: ["Vencimento", "Descrição", "Fornecedor", "Categoria", "Situação", "Valor (R$)", "Saldo (R$)"], linhas: r.contas.map((x) => [dataBr(x.vencimento), t(x.descricao), t(x.fornecedor), t(x.categoria), t(x.situacao), reais(x.valor), reais(x.saldo)]) } };
    }
    case "vendas": {
      const de = dia(s("de"), false) ?? Date.now() - 30 * 86_400_000;
      const ate = dia(s("ate"), true) ?? Date.now();
      const l = (await uma(chamar, `/v1/vendas?de=${de}&ate=${ate}`)) as R[];
      return { descricao: "vendas do período", planilha: { aba: "Vendas", colunas: ["Número", "Data", "Operador", "Cliente", "Situação", "Desconto (R$)", "Total (R$)"], linhas: l.map((x) => [x.numero as number, dataHora(x.momento), t(x.operador), t(x.cliente), t(x.status), reais(x.desconto), reais(x.total)]) } };
    }
    case "notas": {
      const l = (await uma(chamar, `/v1/notas${s("situacao") ? `?status=${encodeURIComponent(s("situacao"))}` : ""}`)) as R[];
      return { descricao: "notas fiscais", planilha: { aba: "Notas", colunas: ["Data", "Modelo", "Série", "Número", "Situação", "Total (R$)", "Chave"], linhas: l.map((x) => [dataHora(x.momento), x.modelo === 65 ? "NFC-e" : x.modelo === 55 ? "NF-e" : "NFS-e", x.serie as number, x.numero as number, t(x.status), reais(x.total), t(x.chave)]) } };
    }
    case "pedidos": {
      const l = (await uma(chamar, `/v1/pedidos${s("busca") ? `?q=${q}` : ""}`)) as R[];
      return { descricao: "pedidos", planilha: { aba: "Pedidos", colunas: ["Número", "Data", "Cliente", "Vendedor", "Situação", "Total (R$)"], linhas: l.map((x) => [x.numero as number, dataHora(x.momento), t(x.cliente), t(x.vendedor), t(x.status), reais(x.total)]) } };
    }
    case "ordens_servico": {
      const l = (await uma(chamar, `/v1/os?status=todas${s("busca") ? `&q=${q}` : ""}`)) as R[];
      return { descricao: "ordens de serviço", planilha: { aba: "OS", colunas: ["Número", "Abertura", "Cliente", "Equipamento", "Defeito", "Situação", "Total (R$)"], linhas: l.map((x) => [x.numero as number, dataHora(x.momento), t(x.cliente_nome), t(x.equipamento), t(x.defeito), t(x.status), reais(x.total)]) } };
    }
  }
}

/** Executa a ferramenta: gera, guarda e devolve o resumo "arquivo: nome|url" (o chat mostra o botão de baixar). */
export async function executarExportar(argumentosJson: string, chamar: ChamarApi, tenant: string, agora = Date.now()): Promise<{ resumo: string; conteudo: string }> {
  let a: R = {};
  try {
    a = argumentosJson ? (JSON.parse(argumentosJson) as R) : {};
  } catch {
    return { resumo: "pedido inválido", conteudo: JSON.stringify({ erro: "Argumentos inválidos (JSON)." }) };
  }
  const lista = a.lista as Lista;
  if (!LISTAS.includes(lista)) return { resumo: "lista inválida", conteudo: JSON.stringify({ erro: `Lista deve ser uma de: ${LISTAS.join(", ")}.` }) };
  let m: Awaited<ReturnType<typeof montarPlanilha>>;
  try {
    m = await montarPlanilha(lista, a, chamar);
  } catch (e) {
    const st = (e as { status?: number }).status;
    return { resumo: "sem acesso à lista", conteudo: JSON.stringify({ erro: st === 403 ? "O usuário não tem acesso a essa tela. Sugira pedir ao dono." : "Não deu para ler a lista agora." }) };
  }
  const csv = a.formato === "csv";
  const dados = csv ? new TextEncoder().encode(gerarCsv(m.planilha)) : gerarXlsx([m.planilha]);
  const nome = `${m.planilha.aba.toLowerCase().replace(/\s+/g, "-")}-${new Date(agora - 3 * 3_600_000).toISOString().slice(0, 10)}.${csv ? "csv" : "xlsx"}`;
  limpar(agora);
  const token = randomBytes(24).toString("base64url");
  GUARDADOS.set(token, { nome, tipo: csv ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", dados, tenant, expira: agora + VALIDADE });
  const amostra: Celula[][] = m.planilha.linhas.slice(0, 3);
  return {
    resumo: `arquivo: ${nome}|/v1/ia/arquivo/${token}`,
    conteudo: JSON.stringify({ gerado: true, arquivo: nome, linhas: m.planilha.linhas.length, colunas: m.planilha.colunas, amostra, aviso: "O botão de baixar já aparece no chat. Diga em uma frase o que tem no arquivo e quantas linhas; não escreva link." }),
  };
}
