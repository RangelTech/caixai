/**
 * Rotas do montador de relatórios (spec 79 §2): catálogo de fontes (só as que o perfil enxerga), consulta e relatórios
 * salvos. Cada fonte carrega no máximo LIMITE linhas do período, já resolvidas para nomes (vendedor, cliente, categoria).
 */
import { podeAcessar, uuidv7, type Tela } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { Consulta, executarConsulta, type CampoFonte, type LinhaFonte } from "../servicos/montador.js";
import { saldos } from "./estoque.js";
import { vendedorDas } from "./relatorios.js";

const LIMITE = 50_000;
const FORMA: Record<string, string> = { dinheiro: "Dinheiro", pix: "Pix", cartao_credito: "Cartão de crédito", cartao_debito: "Cartão de débito", crediario: "Crediário", boleto: "Boleto", vale: "Vale", outro: "Outro" };
const SIT_OS: Record<string, string> = { aberta: "Aberta", orcamento: "Orçamento enviado", aprovada: "Aprovada", recusada: "Recusada", execucao: "Em execução", pronta: "Pronta", entregue: "Entregue", cancelada: "Cancelada" };
const SIT_AGENDA: Record<string, string> = { marcado: "Marcado", confirmado: "Confirmado", atendimento: "Em atendimento", em_atendimento: "Em atendimento", concluido: "Concluído", faltou: "Faltou", cancelado: "Cancelado", bloqueio: "Bloqueio" };
const SIT: Record<string, string> = { concluida: "Concluída", cancelada: "Cancelada", aberto: "Em aberto", pago: "Pago", vencido: "Vencido", cancelado: "Cancelado", baixado: "Pago" };
/** "2026-12-03" → ms do meio-dia em Brasília (data pura não tem fuso). */
const dataPura = (t: string | null) => (t && /^\d{4}-\d{2}-\d{2}/.test(t) ? Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1, Number(t.slice(8, 10)), 15) : null);
const isoDia = (ms: number) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 10);

interface Fonte {
  id: string;
  nome: string;
  descricao: string;
  tela: Tela;
  /** sem período: retrato de agora (estoque, clientes) */
  periodo: boolean;
  campos: CampoFonte[];
  /** sugestões de pergunta pronta (atalhos da tela) */
  exemplos: { nome: string; consulta: Record<string, unknown>; visual: string }[];
  carregar(tx: Tx, tenantId: string, lojas: string[], de: number, ate: number): Promise<LinhaFonte[]>;
}

async function nomes(tx: Tx, tenantId: string, tabela: "usuario" | "cliente" | "loja" | "categoria" | "fornecedor" | "categoria_financeira" | "agenda_profissional", ids: (string | null)[]) {
  const u = [...new Set(ids.filter((x): x is string => !!x))];
  const m = new Map<string, string>();
  for (let i = 0; i < u.length; i += 900) {
    const lote = u.slice(i, i + 900);
    const r = await (tx as unknown as { selectFrom: (t: string) => any }).selectFrom(tabela).select(["id", "nome"]).where("tenant_id", "=", tenantId).where("id", "in", lote).execute() as { id: string; nome: string }[];
    for (const x of r) m.set(x.id, x.nome);
  }
  return m;
}

const F = (id: string, nome: string, tipo: CampoFonte["tipo"]): CampoFonte => ({ id, nome, tipo });

export const FONTES: Fonte[] = [
  {
    id: "vendas",
    nome: "Vendas",
    descricao: "Cada venda: data, loja, vendedor, cliente, situação e valores",
    tela: "relatorios",
    periodo: true,
    campos: [F("data", "Data", "data"), F("numero", "Número", "numero"), F("loja", "Loja", "texto"), F("vendedor", "Vendedor", "texto"), F("cliente", "Cliente", "texto"), F("situacao", "Situação", "texto"), F("subtotal", "Subtotal", "dinheiro"), F("desconto", "Desconto", "dinheiro"), F("total", "Total", "dinheiro")],
    exemplos: [
      { nome: "Faturamento por mês", consulta: { fonte: "vendas", agrupar: [{ campo: "data", grao: "mes" }], medidas: [{ agregacao: "soma", campo: "total" }], filtros: [{ campo: "situacao", op: "igual", valor: "Concluída" }] }, visual: "linhas" },
      { nome: "Ticket médio por vendedor", consulta: { fonte: "vendas", agrupar: [{ campo: "vendedor" }], medidas: [{ agregacao: "media", campo: "total" }, { agregacao: "contar" }], filtros: [{ campo: "situacao", op: "igual", valor: "Concluída" }] }, visual: "barras" },
      { nome: "Movimento por dia da semana", consulta: { fonte: "vendas", agrupar: [{ campo: "data", grao: "dia_semana" }], medidas: [{ agregacao: "soma", campo: "total" }], filtros: [{ campo: "situacao", op: "igual", valor: "Concluída" }] }, visual: "barras" },
    ],
    async carregar(tx, t, lojas, de, ate) {
      const v = await tx.selectFrom("venda").select(["id", "numero", "loja_id", "operador_id", "cliente_id", "status", "subtotal", "desconto", "total", "momento"]).where("tenant_id", "=", t).where("loja_id", "in", lojas).where("momento", ">=", de).where("momento", "<=", ate).orderBy("momento").limit(LIMITE).execute();
      const quem = await vendedorDas(tx, t, v);
      const [us, cs, ls] = await Promise.all([nomes(tx, t, "usuario", [...quem.values(), ...v.map((x) => x.operador_id)]), nomes(tx, t, "cliente", v.map((x) => x.cliente_id)), nomes(tx, t, "loja", v.map((x) => x.loja_id))]);
      return v.map((x) => ({ data: x.momento, numero: x.numero, loja: ls.get(x.loja_id) ?? null, vendedor: us.get(quem.get(x.id) ?? x.operador_id) ?? null, cliente: x.cliente_id ? (cs.get(x.cliente_id) ?? null) : null, situacao: SIT[x.status] ?? x.status, subtotal: x.subtotal, desconto: x.desconto, total: x.total }));
    },
  },
  {
    id: "itens",
    nome: "Itens vendidos",
    descricao: "Cada produto vendido: quantidade, preço, custo e margem (vendas canceladas ficam de fora)",
    tela: "relatorios",
    periodo: true,
    campos: [F("data", "Data", "data"), F("produto", "Produto", "texto"), F("codigo", "Código", "texto"), F("categoria", "Categoria", "texto"), F("marca", "Marca", "texto"), F("loja", "Loja", "texto"), F("vendedor", "Vendedor", "texto"), F("quantidade", "Quantidade", "quantidade"), F("preco", "Preço unitário", "dinheiro"), F("desconto", "Desconto", "dinheiro"), F("total", "Total", "dinheiro"), F("custo", "Custo total", "dinheiro"), F("margem", "Margem", "dinheiro")],
    exemplos: [
      { nome: "Mais vendidos (quantidade)", consulta: { fonte: "itens", agrupar: [{ campo: "produto" }], medidas: [{ agregacao: "soma", campo: "quantidade" }, { agregacao: "soma", campo: "total" }], limite: 20 }, visual: "barras" },
      { nome: "Margem por categoria", consulta: { fonte: "itens", agrupar: [{ campo: "categoria" }], medidas: [{ agregacao: "soma", campo: "total" }, { agregacao: "soma", campo: "margem" }] }, visual: "barras" },
      { nome: "Venda por categoria (fatia)", consulta: { fonte: "itens", agrupar: [{ campo: "categoria" }], medidas: [{ agregacao: "soma", campo: "total" }] }, visual: "pizza" },
    ],
    async carregar(tx, t, lojas, de, ate) {
      const v = await tx.selectFrom("venda").select(["id", "loja_id", "operador_id", "momento"]).where("tenant_id", "=", t).where("loja_id", "in", lojas).where("status", "=", "concluida").where("momento", ">=", de).where("momento", "<=", ate).limit(LIMITE).execute();
      if (!v.length) return [];
      const porVenda = new Map(v.map((x) => [x.id, x]));
      const itens: { venda_id: string; produto_id: string; codigo: string; descricao: string; quantidade: number; preco_unitario: number; desconto: number; total: number }[] = [];
      const ids = v.map((x) => x.id);
      for (let i = 0; i < ids.length; i += 900) itens.push(...(await tx.selectFrom("venda_item").select(["venda_id", "produto_id", "codigo", "descricao", "quantidade", "preco_unitario", "desconto", "total"]).where("tenant_id", "=", t).where("venda_id", "in", ids.slice(i, i + 900)).execute()));
      const pids = [...new Set(itens.map((x) => x.produto_id))];
      const prods = new Map<string, { custo: number | null; categoria_id: string | null; marca: string | null }>();
      for (let i = 0; i < pids.length; i += 900) for (const p of await tx.selectFrom("produto").select(["id", "custo", "categoria_id", "marca"]).where("tenant_id", "=", t).where("id", "in", pids.slice(i, i + 900)).execute()) prods.set(p.id, p);
      const quem = await vendedorDas(tx, t, v);
      const [us, ks, ls] = await Promise.all([nomes(tx, t, "usuario", [...quem.values(), ...v.map((x) => x.operador_id)]), nomes(tx, t, "categoria", [...prods.values()].map((p) => p.categoria_id)), nomes(tx, t, "loja", v.map((x) => x.loja_id))]);
      return itens.slice(0, LIMITE).map((i) => {
        const vv = porVenda.get(i.venda_id)!;
        const p = prods.get(i.produto_id);
        const custo = p?.custo != null ? Math.round((p.custo * i.quantidade) / 1000) : null;
        return { data: vv.momento, produto: i.descricao, codigo: i.codigo, categoria: p?.categoria_id ? (ks.get(p.categoria_id) ?? null) : null, marca: p?.marca ?? null, loja: ls.get(vv.loja_id) ?? null, vendedor: us.get(quem.get(vv.id) ?? vv.operador_id) ?? null, quantidade: i.quantidade, preco: i.preco_unitario, desconto: i.desconto, total: i.total, custo, margem: custo === null ? null : i.total - custo };
      });
    },
  },
  {
    id: "pagamentos",
    nome: "Formas de pagamento",
    descricao: "Como os clientes pagaram: Pix, cartão, dinheiro, crediário",
    tela: "relatorios",
    periodo: true,
    campos: [F("data", "Data", "data"), F("forma", "Forma", "texto"), F("loja", "Loja", "texto"), F("valor", "Valor", "dinheiro")],
    exemplos: [{ nome: "Recebido por forma", consulta: { fonte: "pagamentos", agrupar: [{ campo: "forma" }], medidas: [{ agregacao: "soma", campo: "valor" }] }, visual: "pizza" }],
    async carregar(tx, t, lojas, de, ate) {
      const r = await tx.selectFrom("pagamento as p").innerJoin("venda as v", "v.id", "p.venda_id").select(["p.forma", "p.valor", "v.momento", "v.loja_id"]).where("p.tenant_id", "=", t).where("v.loja_id", "in", lojas).where("v.status", "=", "concluida").where("v.momento", ">=", de).where("v.momento", "<=", ate).limit(LIMITE).execute();
      const ls = await nomes(tx, t, "loja", r.map((x) => x.loja_id));
      return r.map((x) => ({ data: x.momento, forma: FORMA[x.forma] ?? x.forma, loja: ls.get(x.loja_id) ?? null, valor: x.valor }));
    },
  },
  {
    id: "receber",
    nome: "Contas a receber",
    descricao: "Parcelas de crediário e boletos pelo vencimento",
    tela: "contas_receber",
    periodo: true,
    campos: [F("vencimento", "Vencimento", "data"), F("cliente", "Cliente", "texto"), F("parcela", "Parcela", "texto"), F("forma", "Forma", "texto"), F("situacao", "Situação", "texto"), F("loja", "Loja", "texto"), F("valor", "Valor", "dinheiro")],
    exemplos: [{ nome: "A receber por mês", consulta: { fonte: "receber", agrupar: [{ campo: "vencimento", grao: "mes" }], medidas: [{ agregacao: "soma", campo: "valor" }] }, visual: "barras" }],
    async carregar(tx, t, lojas, de, ate) {
      const r = await tx.selectFrom("titulo_receber").select(["cliente_id", "parcela", "parcelas", "vencimento", "valor", "status", "forma", "loja_id"]).where("tenant_id", "=", t).where("loja_id", "in", lojas).where("vencimento", ">=", isoDia(de)).where("vencimento", "<=", isoDia(ate)).where("apagado_em", "is", null).limit(LIMITE).execute();
      const [cs, ls] = await Promise.all([nomes(tx, t, "cliente", r.map((x) => x.cliente_id)), nomes(tx, t, "loja", r.map((x) => x.loja_id))]);
      const hoje = isoDia(Date.now());
      return r.map((x) => ({ vencimento: dataPura(x.vencimento), cliente: cs.get(x.cliente_id) ?? null, parcela: `${x.parcela}/${x.parcelas}`, forma: x.forma === "boleto" ? "Boleto" : "Crediário", situacao: x.status === "aberto" && x.vencimento < hoje ? "Vencido" : (SIT[x.status] ?? x.status), loja: ls.get(x.loja_id) ?? null, valor: x.valor }));
    },
  },
  {
    id: "pagar",
    nome: "Contas a pagar",
    descricao: "Despesas pelo vencimento, por fornecedor e categoria",
    tela: "contas_pagar",
    periodo: true,
    campos: [F("vencimento", "Vencimento", "data"), F("descricao", "Descrição", "texto"), F("fornecedor", "Fornecedor", "texto"), F("categoria", "Categoria", "texto"), F("situacao", "Situação", "texto"), F("loja", "Loja", "texto"), F("valor", "Valor", "dinheiro")],
    exemplos: [
      { nome: "Despesas por categoria", consulta: { fonte: "pagar", agrupar: [{ campo: "categoria" }], medidas: [{ agregacao: "soma", campo: "valor" }] }, visual: "pizza" },
      { nome: "Despesas por mês", consulta: { fonte: "pagar", agrupar: [{ campo: "vencimento", grao: "mes" }], medidas: [{ agregacao: "soma", campo: "valor" }] }, visual: "barras" },
    ],
    async carregar(tx, t, lojas, de, ate) {
      const r = await tx.selectFrom("titulo_pagar").select(["descricao", "fornecedor_id", "categoria_id", "vencimento", "valor", "status", "loja_id"]).where("tenant_id", "=", t).where("loja_id", "in", lojas).where("vencimento", ">=", isoDia(de)).where("vencimento", "<=", isoDia(ate)).where("apagado_em", "is", null).limit(LIMITE).execute();
      const [fs, ks, ls] = await Promise.all([nomes(tx, t, "fornecedor", r.map((x) => x.fornecedor_id)), nomes(tx, t, "categoria_financeira", r.map((x) => x.categoria_id)), nomes(tx, t, "loja", r.map((x) => x.loja_id))]);
      const hoje = isoDia(Date.now());
      return r.map((x) => ({ vencimento: dataPura(x.vencimento), descricao: x.descricao, fornecedor: x.fornecedor_id ? (fs.get(x.fornecedor_id) ?? null) : null, categoria: x.categoria_id ? (ks.get(x.categoria_id) ?? null) : null, situacao: x.status === "aberto" && x.vencimento < hoje ? "Vencido" : (SIT[x.status] ?? x.status), loja: ls.get(x.loja_id) ?? null, valor: x.valor }));
    },
  },
  {
    id: "estoque",
    nome: "Estoque agora",
    descricao: "Saldo de cada produto, custo e quanto vale (retrato de agora)",
    tela: "estoque",
    periodo: false,
    campos: [F("produto", "Produto", "texto"), F("codigo", "Código", "texto"), F("categoria", "Categoria", "texto"), F("marca", "Marca", "texto"), F("localizacao", "Onde fica", "texto"), F("loja", "Loja", "texto"), F("saldo", "Saldo", "quantidade"), F("minimo", "Mínimo", "quantidade"), F("custo", "Custo unitário", "dinheiro"), F("preco", "Preço", "dinheiro"), F("valor_custo", "Valor de custo", "dinheiro"), F("valor_venda", "Valor de venda", "dinheiro")],
    exemplos: [{ nome: "Valor do estoque por categoria", consulta: { fonte: "estoque", agrupar: [{ campo: "categoria" }], medidas: [{ agregacao: "soma", campo: "valor_custo" }, { agregacao: "soma", campo: "valor_venda" }] }, visual: "barras" }],
    async carregar(tx, t, lojas) {
      const prods = await tx.selectFrom("produto").select(["id", "codigo", "descricao", "categoria_id", "marca", "localizacao", "custo", "preco", "estoque_minimo"]).where("tenant_id", "=", t).where("apagado_em", "is", null).where("ativo", "=", 1).where("controla_estoque", "=", 1).limit(LIMITE).execute();
      const [ks, ls] = await Promise.all([nomes(tx, t, "categoria", prods.map((p) => p.categoria_id)), nomes(tx, t, "loja", lojas)]);
      const out: LinhaFonte[] = [];
      for (const l of lojas) {
        const sal = await saldos(tx, t, l);
        for (const p of prods) {
          const saldo = sal.get(p.id) ?? 0;
          const pos = Math.max(0, saldo);
          out.push({ produto: p.descricao, codigo: p.codigo, categoria: p.categoria_id ? (ks.get(p.categoria_id) ?? null) : null, marca: p.marca, localizacao: p.localizacao, loja: ls.get(l) ?? null, saldo, minimo: p.estoque_minimo, custo: p.custo, preco: p.preco, valor_custo: p.custo === null ? null : Math.round((p.custo * pos) / 1000), valor_venda: Math.round((p.preco * pos) / 1000) });
        }
      }
      return out;
    },
  },
  {
    id: "clientes",
    nome: "Clientes",
    descricao: "Cadastro com cidade e quanto cada um comprou no período",
    tela: "relatorios",
    periodo: true,
    campos: [F("nome", "Cliente", "texto"), F("telefone", "Telefone", "texto"), F("email", "E-mail", "texto"), F("cidade", "Cidade", "texto"), F("uf", "UF", "texto"), F("bairro", "Bairro", "texto"), F("compras", "Compras no período", "numero"), F("total", "Comprado no período", "dinheiro"), F("ultima", "Última compra", "data")],
    exemplos: [
      { nome: "Clientes por cidade", consulta: { fonte: "clientes", agrupar: [{ campo: "cidade" }], medidas: [{ agregacao: "contar" }, { agregacao: "soma", campo: "total" }] }, visual: "barras" },
      { nome: "Quem mais comprou", consulta: { fonte: "clientes", colunas: ["nome", "telefone", "compras", "total", "ultima"], filtros: [{ campo: "compras", op: "maior", valor: 0 }], ordenar: { coluna: 3, desc: true }, limite: 50 }, visual: "tabela" },
    ],
    async carregar(tx, t, lojas, de, ate) {
      const cs = await tx.selectFrom("cliente").select(["id", "nome", "telefone", "email", "endereco_json"]).where("tenant_id", "=", t).where("apagado_em", "is", null).limit(LIMITE).execute();
      const v = await tx.selectFrom("venda").select(["cliente_id", "total", "momento"]).where("tenant_id", "=", t).where("loja_id", "in", lojas).where("status", "=", "concluida").where("cliente_id", "is not", null).where("momento", ">=", de).where("momento", "<=", ate).execute();
      const ag = new Map<string, { n: number; total: number; ultima: number }>();
      for (const x of v) {
        const a = ag.get(x.cliente_id!) ?? { n: 0, total: 0, ultima: 0 };
        a.n++;
        a.total += x.total;
        a.ultima = Math.max(a.ultima, x.momento);
        ag.set(x.cliente_id!, a);
      }
      return cs.map((c) => {
        let e: Record<string, string | undefined> = {};
        try {
          e = c.endereco_json ? (typeof c.endereco_json === "string" ? JSON.parse(c.endereco_json) : c.endereco_json) : {};
        } catch {
          e = {};
        }
        const a = ag.get(c.id);
        return { nome: c.nome, telefone: c.telefone, email: c.email, cidade: e.cidade ?? null, uf: e.uf ?? null, bairro: e.bairro ?? null, compras: a?.n ?? 0, total: a?.total ?? 0, ultima: a?.ultima || null };
      });
    },
  },
  {
    id: "os",
    nome: "Ordens de serviço",
    descricao: "OS abertas no período: situação, técnico, equipamento e valor",
    tela: "ordens_servico",
    periodo: true,
    campos: [F("data", "Abertura", "data"), F("numero", "Número", "numero"), F("situacao", "Situação", "texto"), F("cliente", "Cliente", "texto"), F("equipamento", "Equipamento", "texto"), F("responsavel", "Técnico", "texto"), F("loja", "Loja", "texto"), F("pecas", "Peças", "dinheiro"), F("servicos", "Serviços", "dinheiro"), F("total", "Total", "dinheiro")],
    exemplos: [{ nome: "OS por situação", consulta: { fonte: "os", agrupar: [{ campo: "situacao" }], medidas: [{ agregacao: "contar" }, { agregacao: "soma", campo: "total" }] }, visual: "barras" }],
    async carregar(tx, t, lojas, de, ate) {
      const r = await tx.selectFrom("ordem_servico").select(["id", "numero", "status", "cliente_nome", "equipamento", "responsavel_id", "tecnico_id", "loja_id", "momento"]).where("tenant_id", "=", t).where("loja_id", "in", lojas).where("momento", ">=", de).where("momento", "<=", ate).where("apagado_em", "is", null).limit(LIMITE).execute();
      const tot = new Map<string, { p: number; s: number }>();
      const ids = r.map((x) => x.id);
      for (let i = 0; i < ids.length; i += 900)
        for (const it of await tx.selectFrom("os_item").select(["os_id", "tipo", "total"]).where("tenant_id", "=", t).where("os_id", "in", ids.slice(i, i + 900)).where("apagado_em", "is", null).execute()) {
          const a = tot.get(it.os_id) ?? { p: 0, s: 0 };
          if (it.tipo === "servico") a.s += it.total;
          else a.p += it.total;
          tot.set(it.os_id, a);
        }
      const [us, ls] = await Promise.all([nomes(tx, t, "usuario", r.flatMap((x) => [x.responsavel_id, x.tecnico_id])), nomes(tx, t, "loja", r.map((x) => x.loja_id))]);
      return r.map((x) => {
        const a = tot.get(x.id) ?? { p: 0, s: 0 };
        return { data: x.momento, numero: x.numero, situacao: SIT_OS[x.status] ?? x.status, cliente: x.cliente_nome, equipamento: x.equipamento, responsavel: x.tecnico_id ? (us.get(x.tecnico_id) ?? null) : x.responsavel_id ? (us.get(x.responsavel_id) ?? null) : null, loja: ls.get(x.loja_id) ?? null, pecas: a.p, servicos: a.s, total: a.p + a.s };
      });
    },
  },
  {
    id: "campo",
    nome: "Técnico em campo",
    descricao: "Atendimentos na rua: técnico, situação, tempo até chegar e no local, primeira visita, motivo de não atendida, cobrado e avaliação",
    tela: "campo_despacho",
    periodo: true,
    campos: [
      F("data", "Abertura", "data"), F("numero", "OS", "numero"), F("tecnico", "Técnico", "texto"), F("situacao", "Situação", "texto"), F("motivo", "Motivo (não atendida)", "texto"),
      F("cliente", "Cliente", "texto"), F("bairro", "Bairro", "texto"), F("cidade", "Cidade", "texto"), F("prioridade", "Prioridade", "texto"), F("cobranca", "Cobrança", "texto"),
      F("ate_chegar", "Até chegar (min)", "numero"), F("no_local", "No local (min)", "numero"), F("primeira_visita", "Resolvido na 1ª visita", "texto"), F("avaliacao", "Avaliação", "numero"), F("cobrado", "Cobrado", "dinheiro"),
    ],
    exemplos: [
      { nome: "Atendimentos por técnico", consulta: { fonte: "campo", agrupar: [{ campo: "tecnico" }], medidas: [{ agregacao: "contar" }, { agregacao: "soma", campo: "cobrado" }] }, visual: "barras" },
      { nome: "Não atendidas por motivo", consulta: { fonte: "campo", agrupar: [{ campo: "motivo" }], medidas: [{ agregacao: "contar" }] }, visual: "pizza" },
    ],
    async carregar(tx, t, lojas, de, ate) {
      const r = await tx
        .selectFrom("os_campo")
        .innerJoin("ordem_servico", "ordem_servico.id", "os_campo.os_id")
        .select(["ordem_servico.numero", "ordem_servico.cliente_nome", "ordem_servico.momento", "ordem_servico.venda_id", "os_campo.tecnico_id", "os_campo.etapa", "os_campo.nao_atendida_motivo", "os_campo.endereco_json", "os_campo.prioridade", "os_campo.cobranca", "os_campo.criado_em", "os_campo.chegada_em", "os_campo.concluida_em", "os_campo.visitas", "os_campo.avaliacao"])
        .where("os_campo.tenant_id", "=", t)
        .where("ordem_servico.loja_id", "in", lojas)
        .where("ordem_servico.momento", ">=", de)
        .where("ordem_servico.momento", "<=", ate)
        .where("os_campo.apagado_em", "is", null)
        .limit(LIMITE)
        .execute();
      const us = await nomes(tx, t, "usuario", r.map((x) => x.tecnico_id));
      const vendas = r.filter((x) => x.venda_id).map((x) => x.venda_id!);
      const tot = new Map<string, number>();
      for (let i = 0; i < vendas.length; i += 900) for (const v of await tx.selectFrom("venda").select(["id", "total"]).where("tenant_id", "=", t).where("id", "in", vendas.slice(i, i + 900)).execute()) tot.set(v.id, v.total);
      const ETAPA: Record<string, string> = { agendada: "Agendada", aceita: "Aceita", a_caminho: "A caminho", no_local: "No local", concluida: "Concluída", nao_atendida: "Não atendida" };
      const MOTIVO: Record<string, string> = { cliente_ausente: "Cliente ausente", endereco_errado: "Endereço errado", falta_material: "Falta material", chuva: "Chuva", acesso_negado: "Sem acesso", outro: "Outro" };
      const COB: Record<string, string> = { nao_cobrar: "Não cobrar", na_hora: "Na hora", depois: "Depois (boleto)" };
      const min = (x: number | null, y: number | null) => (x && y && y > x ? Math.round((y - x) / 60_000) : null);
      return r.map((x) => {
        const e = JSON.parse(x.endereco_json) as { bairro?: string; cidade?: string };
        return {
          data: x.momento, numero: x.numero, tecnico: x.tecnico_id ? (us.get(x.tecnico_id) ?? null) : "Sem técnico", situacao: ETAPA[x.etapa] ?? x.etapa, motivo: x.nao_atendida_motivo ? (MOTIVO[x.nao_atendida_motivo] ?? x.nao_atendida_motivo) : null,
          cliente: x.cliente_nome, bairro: e.bairro ?? null, cidade: e.cidade ?? null, prioridade: x.prioridade === "urgente" ? "Urgente" : "Normal", cobranca: COB[x.cobranca] ?? x.cobranca,
          ate_chegar: min(x.criado_em, x.chegada_em), no_local: min(x.chegada_em, x.concluida_em), primeira_visita: x.etapa === "concluida" ? (x.visitas <= 1 ? "Sim" : "Não") : null, avaliacao: x.avaliacao, cobrado: x.venda_id ? (tot.get(x.venda_id) ?? 0) : 0,
        };
      });
    },
  },
  {
    id: "agenda",
    nome: "Agenda",
    descricao: "Horários marcados: profissional, serviço, cliente, como marcou e se compareceu",
    tela: "agenda",
    periodo: true,
    campos: [F("data", "Horário", "data"), F("profissional", "Profissional", "texto"), F("servico", "Serviço", "texto"), F("cliente", "Cliente", "texto"), F("situacao", "Situação", "texto"), F("via", "Marcado por", "texto"), F("duracao", "Duração (min)", "numero")],
    exemplos: [
      { nome: "Atendimentos por profissional", consulta: { fonte: "agenda", agrupar: [{ campo: "profissional" }], medidas: [{ agregacao: "contar" }] }, visual: "barras" },
      { nome: "Horário mais procurado", consulta: { fonte: "agenda", agrupar: [{ campo: "data", grao: "hora" }], medidas: [{ agregacao: "contar" }] }, visual: "barras" },
    ],
    async carregar(tx, t, lojas, de, ate) {
      const r = await tx.selectFrom("agendamento").select(["profissional_id", "titulo", "cliente_nome", "status", "via", "inicio", "fim", "tipo"]).where("tenant_id", "=", t).where("loja_id", "in", lojas).where("inicio", ">=", de).where("inicio", "<=", ate).where("apagado_em", "is", null).limit(LIMITE).execute();
      const ps = await nomes(tx, t, "agenda_profissional", r.map((x) => x.profissional_id));
      const VIA: Record<string, string> = { link: "Link (cliente)", sistema: "Sistema", ia: "IA no WhatsApp", whatsapp: "WhatsApp" };
      return r.filter((x) => x.tipo !== "bloqueio").map((x) => ({ data: x.inicio, profissional: ps.get(x.profissional_id) ?? null, servico: x.titulo, cliente: x.cliente_nome, situacao: SIT_AGENDA[x.status] ?? x.status, via: VIA[x.via] ?? x.via, duracao: Math.round((x.fim - x.inicio) / 60_000) }));
    },
  },
];

const Salvo = z.object({ nome: z.string().trim().min(2).max(80), definicao: Consulta, visual: z.enum(["tabela", "barras", "linhas", "pizza", "numero"]), compartilhado: z.boolean().default(false) });

export function registrarMontador({ a, rota, corpo, idDaRota }: Contexto) {
  const visiveis = (s: Sessao) => FONTES.filter((f) => podeAcessar(s.acesso, f.tela));
  const lojasDo = async (s: Sessao, pedida?: string) => {
    if (pedida) {
      if (!s.acesso.dono && !s.acesso.lojas.includes(pedida)) throw new ErroApi(403, "sem_loja", "Você não tem acesso a esta loja.");
      return [pedida];
    }
    if (!s.acesso.dono) return [...s.acesso.lojas];
    return (await a.emTenant(s.tenantId, (tx) => tx.selectFrom("loja").select("id").where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute())).map((l) => l.id);
  };

  rota("GET", "/v1/montador/fontes", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    return c.json(visiveis(s).map(({ carregar: _c, ...f }) => f));
  });

  async function rodar(s: Sessao, q: z.infer<typeof Consulta>) {
    const f = visiveis(s).find((x) => x.id === q.fonte);
    if (!f) throw new ErroApi(404, "fonte_desconhecida", "Essa fonte não existe ou seu perfil não tem acesso a ela.");
    const ate = q.ate ?? a.agora();
    const de = q.de ?? ate - 30 * 86_400_000;
    if (f.periodo && (ate < de || ate - de > 800 * 86_400_000)) throw new ErroApi(422, "periodo_invalido", "Escolha um período de até 2 anos.");
    const lojas = await lojasDo(s, q.loja);
    if (!lojas.length) return { colunas: [], linhas: [], total_linhas: 0, truncado: false, totais: [] };
    const linhas = await a.emTenant(s.tenantId, (tx) => f.carregar(tx, s.tenantId, lojas, de, ate));
    try {
      return executarConsulta(linhas, f.campos, q);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("campo_desconhecido:")) throw new ErroApi(422, "campo_desconhecido", `Campo desconhecido: ${e.message.slice(19)}`);
      throw e;
    }
  }

  rota("POST", "/v1/montador/consulta", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    return c.json(await rodar(s, await corpo(c, Consulta)));
  });

  // ---------- salvos ----------
  rota("GET", "/v1/montador/salvos", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("relatorio_salvo").selectAll().where("tenant_id", "=", s.tenantId).where((w) => w.or([w("usuario_id", "=", s.usuarioId), w("compartilhado", "=", 1)])).orderBy("atualizado_em", "desc").execute());
    return c.json(r.map((x) => ({ id: x.id, nome: x.nome, visual: x.visual, compartilhado: x.compartilhado === 1, meu: x.usuario_id === s.usuarioId, definicao: JSON.parse(x.definicao_json), atualizado_em: x.atualizado_em })));
  });
  rota("POST", "/v1/montador/salvos", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, Salvo);
    const id = uuidv7();
    await a.emTenant(s.tenantId, (tx) => tx.insertInto("relatorio_salvo").values({ id, tenant_id: s.tenantId, usuario_id: s.usuarioId, nome: e.nome, definicao_json: JSON.stringify(e.definicao), visual: e.visual, compartilhado: e.compartilhado ? 1 : 0, criado_em: a.agora(), atualizado_em: a.agora() }).execute());
    return c.json({ id }, 201);
  });
  rota("PUT", "/v1/montador/salvos/:id", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, Salvo);
    const n = await a.emTenant(s.tenantId, (tx) => tx.updateTable("relatorio_salvo").set({ nome: e.nome, definicao_json: JSON.stringify(e.definicao), visual: e.visual, compartilhado: e.compartilhado ? 1 : 0, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("usuario_id", "=", s.usuarioId).executeTakeFirst());
    if (!Number(n.numUpdatedRows)) throw naoEncontrado("Relatório");
    return c.json({ ok: true });
  });
  rota("DELETE", "/v1/montador/salvos/:id", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const n = await a.emTenant(s.tenantId, (tx) => tx.deleteFrom("relatorio_salvo").where("tenant_id", "=", s.tenantId).where("id", "=", id).where("usuario_id", "=", s.usuarioId).executeTakeFirst());
    if (!Number(n.numDeletedRows)) throw naoEncontrado("Relatório");
    return c.json({ ok: true });
  });

  return { rodar, FONTES };
}
