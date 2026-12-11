/**
 * Ferramentas de LEITURA da IA (spec 67 §10.3 e §22.6 passo 2). Cada uma chama a própria API do Gesthor com o token de quem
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
      description: "Resumo das vendas num período: total vendido, quantidade de vendas, ticket médio, canceladas e total por forma de pagamento. Use para 'quanto vendi', comparações entre dias, semanas ou meses. Com 'agrupar' devolve o detalhe por operador de caixa/vendedor ('qual caixa vendeu mais'), por produto, por hora do dia, por dia ou por canal (mesas, totem, delivery, pedidos, balcão).",
      parameters: obj({ de: data, ate: data, agrupar: { type: "string", enum: ["operador", "produto", "hora", "dia", "canal"], description: "Opcional: detalhar por operador, produto, hora, dia ou canal (mesas, totem, delivery, pedidos, balcão)." } }, ["de", "ate"]),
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
      name: "consultar_agenda",
      description: "Agenda de um dia: quem está marcado com cada profissional (atendimentos, visitas e bloqueios), horário, serviço e situação (marcado, confirmado, faltou...).",
      parameters: obj({ dia: data }, ["dia"]),
    },
  },
  {
    type: "function",
    function: {
      name: "acerto_entregadores",
      description: "Acerto do dia com os entregadores do delivery: entregas de cada um, taxas de entrega, comissão a pagar e dinheiro que o entregador recebeu dos clientes (a devolver para a loja).",
      parameters: obj({ dia: data }, ["dia"]),
    },
  },
  {
    type: "function",
    function: {
      name: "comparar_fornecedores",
      description: "De qual fornecedor comprar um produto para pagar menos (imposto e preço): compara as notas de compra recebidas, com o custo por unidade, o crédito de ICMS de cada nota e o custo real conforme o regime da empresa. Use SEMPRE que perguntarem qual fornecedor é melhor, crédito de ICMS ou custo real: não calcule de cabeça. Valores em centavos.",
      parameters: obj({ produto: { type: "string", description: "Nome do produto como aparece na nota (ex.: arroz)" } }, ["produto"]),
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
  {
    type: "function",
    function: {
      name: "buscar_ncm",
      description: "Procura na tabela OFICIAL de NCM da Receita (Siscomex, vigente) pelo nome do produto ou pelo começo do código. Use sempre que perguntarem o NCM de um produto: nunca invente um NCM.",
      parameters: obj({ termo: { type: "string", description: "Nome do produto (ex.: biscoito recheado) ou começo do código (ex.: 1905)" } }, ["termo"]),
    },
  },
  {
    type: "function",
    function: {
      name: "tributacao_do_ncm",
      description:
        "Para um NCM de 8 números: descrição oficial, CEST previsto no Convênio ICMS 142/18 (substituição tributária) e se a LC 214/2025 dá redução do IBS/CBS (anexo, % e cClassTrib oficial). Use para dizer como tributar um produto na reforma.",
      parameters: obj({ ncm: { type: "string", description: "NCM com 8 números (pontos são ignorados)" } }, ["ncm"]),
    },
  },
  {
    type: "function",
    function: {
      name: "consultar_cclasstrib",
      description: "Tabela oficial de cClassTrib do IBS/CBS (Portal NF-e): procura por código (ex.: 200034) ou por palavra (ex.: alimentos, medicamentos) e devolve o CST, o % de redução e se vale na NFC-e.",
      parameters: obj({ termo: { type: "string" } }, ["termo"]),
    },
  },
  {
    type: "function",
    function: {
      name: "conferir_tributacao_produto",
      description: "Confere o cadastro fiscal de um produto da loja (NCM, CEST, modelo tributário em uso) contra as tabelas oficiais e aponta o que falta ou o que a reforma sugere.",
      parameters: obj({ termo: { type: "string", description: "Nome ou código do produto" } }, ["termo"]),
    },
  },
];

/** A IA monta relatório como o cliente faz na tela (spec 79 §2): qualquer fonte, agrupada e calculada. */
export const FERRAMENTA_MONTAR: FerramentaModelo = {
  type: "function",
  function: {
    name: "montar_relatorio",
    description:
      "Monta um relatório agrupado com os dados da empresa (o mesmo montador da tela Relatórios). Fontes e campos: vendas (data, numero, loja, vendedor, cliente, situacao, subtotal, desconto, total); itens (data, produto, codigo, categoria, marca, loja, vendedor, quantidade, preco, desconto, total, custo, margem); pagamentos (data, forma, loja, valor); receber (vencimento, cliente, parcela, forma, situacao, loja, valor); pagar (vencimento, descricao, fornecedor, categoria, situacao, loja, valor); estoque (produto, codigo, categoria, marca, localizacao, loja, saldo, minimo, custo, preco, valor_custo, valor_venda); clientes (nome, telefone, email, cidade, uf, bairro, compras, total, ultima); os (data, numero, situacao, cliente, equipamento, responsavel, loja, pecas, servicos, total); agenda (data, profissional, servico, cliente, situacao, via, duracao). Use para contar, somar e comparar (ex.: OS entregues no mês por situação; faturamento por categoria; atendimentos por profissional).",
    parameters: obj(
      {
        fonte: { type: "string", enum: ["vendas", "itens", "pagamentos", "receber", "pagar", "estoque", "clientes", "os", "agenda"] },
        de: { type: "string", description: "AAAA-MM-DD (início do período; padrão: 30 dias atrás)" },
        ate: { type: "string", description: "AAAA-MM-DD (fim do período; padrão: hoje)" },
        agrupar: { type: "string", description: "campo para agrupar (ex.: situacao, vendedor, categoria, data)" },
        grao: { type: "string", enum: ["dia", "semana", "mes", "ano", "hora", "dia_semana"], description: "quando agrupar por data" },
        calcular: { type: "string", description: "lista 'agregacao:campo' separada por vírgula. Agregações: contar, soma, media, maximo, minimo, distintos. Ex.: 'contar,soma:total'" },
        filtro_campo: { type: "string", description: "campo para filtrar (opcional)" },
        filtro_valor: { type: "string", description: "valor que o campo deve conter (ex.: Entregue)" },
      },
      ["fonte"],
    ),
  },
};
export async function executarMontar(argumentosJson: string, chamar: ChamarApi): Promise<{ resumo: string; conteudo: string }> {
  let a: Record<string, unknown> = {};
  try {
    a = JSON.parse(argumentosJson || "{}");
  } catch {
    a = {};
  }
  const t = (k: string) => (typeof a[k] === "string" ? (a[k] as string).trim() : "");
  const de = diaMs(t("de"), false);
  const ate = diaMs(t("ate"), true);
  const medidas = (t("calcular") || "contar").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 4).map((x) => {
    const [agregacao, campo] = x.split(":").map((y) => y.trim());
    return { agregacao: agregacao || "contar", ...(campo ? { campo } : {}) };
  });
  const corpo = {
    fonte: t("fonte"),
    ...(de !== null ? { de } : {}),
    ...(ate !== null ? { ate } : {}),
    ...(t("agrupar") ? { agrupar: [{ campo: t("agrupar"), ...(t("grao") ? { grao: t("grao") } : {}) }] } : {}),
    medidas,
    ...(t("filtro_campo") && t("filtro_valor") ? { filtros: [{ campo: t("filtro_campo"), op: "contem", valor: t("filtro_valor") }] } : {}),
    limite: 60,
  };
  const r = await chamar("/v1/montador/consulta", "POST", corpo);
  if (r.status >= 300) return { resumo: "relatório recusado", conteudo: JSON.stringify(r.json).slice(0, 600) };
  const x = r.json as { colunas: { nome: string }[]; linhas: unknown[][]; totais: unknown[]; total_linhas: number };
  return { resumo: `relatório: ${t("fonte")}${t("agrupar") ? ` por ${t("agrupar")}` : ""}`, conteudo: JSON.stringify({ colunas: x.colunas.map((c) => c.nome), linhas: x.linhas.slice(0, 60), totais: x.totais, linhas_total: x.total_linhas, valores_em_reais: true }) };
}

/** A IA aprende (spec 79 §4): guarda uma regra da empresa ou uma preferência de quem está falando. */
export const FERRAMENTA_ABRIR_SKILL: FerramentaModelo = {
  type: "function",
  function: {
    name: "abrir_skill",
    description: "Abre o texto completo de uma skill da lista 'Skills disponíveis' (cálculo de imposto, regras de nota, termos, procedimentos da empresa). Use só quando a pergunta precisar daquele assunto.",
    parameters: obj({ nome: { type: "string", description: "Nome exato da skill na lista" } }, ["nome"]),
  },
};

export const FERRAMENTA_LEMBRAR: FerramentaModelo = {
  type: "function",
  function: {
    name: "lembrar",
    description: "Guarda algo que o usuário ensinou para valer nas próximas conversas. Use quando ele disser 'lembra que', 'sempre', 'de agora em diante', 'nunca' ou explicar uma regra da empresa (escopo empresa) ou uma preferência dele (escopo usuario). Escreva o fato curto e claro.",
    parameters: obj({ texto: { type: "string", description: "O fato, curto, em terceira pessoa. Ex.: 'Entrega grátis acima de R$ 150 no centro'." }, escopo: { type: "string", enum: ["empresa", "usuario"], description: "empresa: vale para a loja toda (inclusive a IA que atende clientes); usuario: só para esta pessoa" } }, ["texto", "escopo"]),
  },
};
export async function executarLembrar(argumentosJson: string, chamar: ChamarApi): Promise<{ resumo: string; conteudo: string }> {
  let a: { texto?: unknown; escopo?: unknown } = {};
  try {
    a = JSON.parse(argumentosJson || "{}");
  } catch {
    a = {};
  }
  const texto = typeof a.texto === "string" ? a.texto.trim().slice(0, 600) : "";
  if (texto.length < 3) return { resumo: "nada para lembrar", conteudo: "Faltou o que lembrar." };
  const escopo = a.escopo === "empresa" ? "empresa" : "usuario";
  const r = await chamar("/v1/ia/memorias", "POST", { texto, escopo, origem: "assistente" });
  if (r.status >= 300) return { resumo: "não guardou", conteudo: "Não consegui guardar agora." };
  const st = (r.json as { status?: string }).status;
  return { resumo: `feito: ${st === "sugerida" ? "Anotei para o dono aprovar" : "Vou lembrar"}: ${texto}`, conteudo: st === "sugerida" ? "Guardado como sugestão: o dono precisa aprovar em IA > O que aprendeu." : "Guardado. Vale a partir de agora." };
}

/** Chamada interna à API (GET) com o token do usuário. */
/** Chama a API do Gesthor como o usuário (GET por padrão; as ações usam POST/PATCH com corpo). */
export type ChamarApi = (caminho: string, metodo?: "GET" | "POST" | "PATCH" | "PUT", corpo?: unknown) => Promise<{ status: number; json: unknown }>;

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
      const agrupar = ["operador", "produto", "hora", "dia", "canal"].includes(s("agrupar")) ? s("agrupar") : "";
      caminho = agrupar ? `/v1/relatorios/vendas?de=${de}&ate=${ate}&agrupar=${agrupar}` : `/v1/vendas/resumo?de=${de}&ate=${ate}`;
      resumo = (s("de") === s("ate") ? `vendas de ${br(s("de"))}` : `vendas de ${br(s("de"))} a ${br(s("ate"))}`) + (agrupar ? ` por ${agrupar}` : "");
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
    case "consultar_agenda": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s("dia"))) return { resumo: "dia inválido", conteudo: JSON.stringify({ erro: "Informe o dia no formato AAAA-MM-DD." }) };
      caminho = `/v1/agenda?de=${s("dia")}&ate=${s("dia")}`;
      resumo = `agenda de ${br(s("dia"))}`;
      break;
    }
    case "acerto_entregadores": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s("dia"))) return { resumo: "dia inválido", conteudo: JSON.stringify({ erro: "Informe o dia no formato AAAA-MM-DD." }) };
      caminho = `/v1/delivery/acerto?dia=${s("dia")}`;
      resumo = `acerto dos entregadores de ${br(s("dia"))}`;
      break;
    }
    case "comparar_fornecedores":
      caminho = `/v1/entradas/comparar?q=${encodeURIComponent(s("produto"))}`;
      resumo = `fornecedores de "${s("produto")}" (custo e crédito de ICMS)`;
      break;
    case "consultar_notas":
      caminho = `/v1/notas${s("status") ? `?status=${encodeURIComponent(s("status"))}` : ""}`;
      resumo = s("status") ? `notas fiscais ${s("status")}s` : "notas fiscais";
      break;
    case "buscar_ncm":
      caminho = `/v1/fiscal/ncm?q=${encodeURIComponent(s("termo"))}`;
      resumo = `tabela de NCM: "${s("termo")}"`;
      break;
    case "consultar_cclasstrib":
      caminho = `/v1/fiscal/cclasstrib?q=${encodeURIComponent(s("termo"))}`;
      resumo = `tabela cClassTrib: "${s("termo")}"`;
      break;
    case "tributacao_do_ncm": {
      const ncm = s("ncm").replace(/\D/g, "");
      if (ncm.length !== 8) return { resumo: "NCM inválido", conteudo: JSON.stringify({ erro: "O NCM tem 8 números." }) };
      const [n, cest, reforma] = await Promise.all([chamar(`/v1/fiscal/ncm/${ncm}`), chamar(`/v1/fiscal/cest?ncm=${ncm}`), chamar(`/v1/fiscal/reforma?ncm=${ncm}`)]);
      return {
        resumo: `tributação do NCM ${ncm.slice(0, 4)}.${ncm.slice(4, 6)}.${ncm.slice(6)}`,
        conteudo: JSON.stringify({
          observacao: "Fontes oficiais: NCM do Siscomex, CEST do Convênio ICMS 142/18, reforma pela LC 214/2025 e tabela cClassTrib do Portal NF-e. Redução de anexo é SUGESTÃO: o texto do item diz a condição.",
          ncm: n.status === 404 ? { erro: "Esse NCM não existe na tabela vigente." } : enxugar(n.json),
          cest: enxugar(cest.json),
          reforma: enxugar(reforma.json),
          sem_reducao_vale: "Sem anexo: tributação integral (CST 000, cClassTrib 000001).",
        }),
      };
    }
    case "conferir_tributacao_produto": {
      const ps = await chamar(`/v1/produtos?limite=3&q=${encodeURIComponent(s("termo"))}`);
      const lista = Array.isArray(ps.json) ? (ps.json as { id: string; descricao: string }[]) : [];
      if (ps.status >= 400 || !lista.length) return { resumo: `produto "${s("termo")}" (não achei)`, conteudo: JSON.stringify({ erro: "Produto não encontrado." }) };
      const p = (await chamar(`/v1/produtos/${lista[0]!.id}`)).json as { descricao: string; ncm: string | null; cest: string | null; modelo_tributario_id: string | null; tipo: string };
      const modelos = ((await chamar("/v1/fiscal/modelos")).json ?? []) as { id: string; nome: string; padrao: boolean; perfil: Record<string, unknown> }[];
      const modelo = modelos.find((m) => m.id === p.modelo_tributario_id) ?? modelos.find((m) => m.padrao) ?? null;
      const ncm = (p.ncm ?? "").replace(/\D/g, "");
      const [cest, reforma, oficial] = ncm.length === 8 ? await Promise.all([chamar(`/v1/fiscal/cest?ncm=${ncm}`), chamar(`/v1/fiscal/reforma?ncm=${ncm}`), chamar(`/v1/fiscal/ncm/${ncm}`)]) : [null, null, null];
      const problemas = [
        ...(p.tipo === "servico" ? [] : ncm.length !== 8 ? ["sem NCM: a nota não sai"] : oficial?.status === 404 ? ["NCM não existe na tabela vigente"] : []),
        ...(!modelo ? ["sem modelo tributário (nem padrão)"] : []),
      ];
      return {
        resumo: `cadastro fiscal de "${p.descricao}"`,
        conteudo: JSON.stringify({
          produto: { descricao: p.descricao, ncm: p.ncm, cest: p.cest, tipo: p.tipo },
          modelo_em_uso: modelo ? { nome: modelo.nome, perfil: modelo.perfil, eh_o_padrao: !p.modelo_tributario_id } : null,
          problemas,
          cest_previsto: cest ? enxugar(cest.json) : null,
          reforma_sugerida: reforma ? enxugar(reforma.json) : null,
          como_corrigir: "Na ficha do produto (Produtos > o produto > Nota fiscal) dá para escolher o NCM pela tabela, tocar no CEST sugerido e em 'Usar essa tributação' da reforma.",
        }),
      };
    }
    default:
      return { resumo: "ferramenta desconhecida", conteudo: JSON.stringify({ erro: `Ferramenta ${nome} não existe.` }) };
  }
  const r = await chamar(caminho);
  if (r.status === 403) return { resumo: `${resumo} (sem acesso)`, conteudo: JSON.stringify({ erro: "Este usuário não tem acesso a essa informação. Diga isso e sugira pedir ao dono." }) };
  if (r.status >= 400) return { resumo: `${resumo} (falhou)`, conteudo: JSON.stringify({ erro: `A consulta falhou (${r.status}).`, detalhe: enxugar(r.json) }) };
  return { resumo, conteudo: JSON.stringify({ observacao: "Valores de dinheiro em centavos (divida por 100). Quantidades em milésimos (divida por 1000).", dados: enxugar(r.json) }) };
}
