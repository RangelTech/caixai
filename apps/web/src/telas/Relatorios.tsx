import { useQuery } from "@tanstack/react-query";
import { BarChart3, Boxes, FileText, Landmark, Pill, UserRound, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../api";
import { Aviso, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Vazio } from "../ui/busca";
import { reais } from "../ui/numeros";
import { Exportar, type DadosExportar } from "../ui/Exportar";
import { useContextoIa } from "../ia/contexto";
import { JANELAS, janela, Montador, type Janela } from "./Montador";

const PERIODOS = [
  ["hoje", "Hoje"],
  ["7d", "7 dias"],
  ["30d", "30 dias"],
  ["mes", "Este mês"],
  ["mes_passado", "Mês passado"],
  ["90d", "90 dias"],
  ["ano", "Este ano"],
] as const;
type Periodo = (typeof PERIODOS)[number][0];

/** Início e fim (ms) do período em Brasília (UTC−3). */
export function intervalo(p: Periodo, agora = Date.now()): { de: number; ate: number } {
  const br = new Date(agora - 3 * 3600_000);
  const y = br.getUTCFullYear();
  const m = br.getUTCMonth();
  const d = br.getUTCDate();
  const dia = (yy: number, mm: number, dd: number) => Date.UTC(yy, mm, dd, 3);
  if (p === "hoje") return { de: dia(y, m, d), ate: agora };
  if (p === "7d") return { de: dia(y, m, d - 6), ate: agora };
  if (p === "30d") return { de: dia(y, m, d - 29), ate: agora };
  if (p === "mes") return { de: dia(y, m, 1), ate: agora };
  if (p === "90d") return { de: dia(y, m, d - 89), ate: agora };
  if (p === "ano") return { de: dia(y, 0, 1), ate: agora };
  return { de: dia(y, m - 1, 1), ate: dia(y, m, 1) - 1 };
}

/** CSV com ponto e vírgula (o Excel em português abre direto). */
export function paraCsv(cabecalho: string[], linhas: (string | number | null)[][]): string {
  const cel = (v: string | number | null) => {
    const t = v === null ? "" : String(v);
    return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return "﻿" + [cabecalho, ...linhas].map((l) => l.map(cel).join(";")).join("\r\n");
}

const din = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2).replace(".", ","));
const NOME_FORMA: Record<string, string> = { dinheiro: "Dinheiro", pix: "Pix", cartao_credito: "Crédito", cartao_debito: "Débito", crediario: "Crediário", outro: "Outro" };

function Barras({ linhas }: { linhas: { nome: string; total: number; extra?: string }[] }) {
  const max = Math.max(1, ...linhas.map((l) => l.total));
  return (
    <div className="flex flex-col gap-2">
      {linhas.map((l, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,180px)_1fr_auto] items-center gap-3 text-[15px]">
          <span className="truncate">{l.nome}</span>
          <div className="h-3 rounded-full bg-zinc-100"><div className="h-3 rounded-full bg-zinc-900" style={{ width: `${Math.max(2, (l.total / max) * 100)}%` }} /></div>
          <span className="w-32 text-right tabular-nums">{reais(l.total)}{l.extra ? <span className="block text-xs text-zinc-500">{l.extra}</span> : null}</span>
        </div>
      ))}
    </div>
  );
}

type Aba = "vendas" | "abc" | "melhores" | "sumidos" | "devem" | "posicao" | "parado" | "vencendo" | "financeiro" | "fiscal" | "controlados" | "comissao";

/** Catálogo por assunto (spec 73 §8.3): cada relatório com o que mostra, em uma frase. */
const CATALOGO: { assunto: string; icone: typeof BarChart3; itens: [Aba, string, string][] }[] = [
  { assunto: "Vendas", icone: BarChart3, itens: [["vendas", "Vendas do período", "Total, ticket e evolução por dia, produto, forma, vendedor, hora ou canal"], ["abc", "Mais vendidos e margem", "Curva ABC: o que faz 80% do faturamento e quanto sobra de cada"]] },
  { assunto: "Clientes", icone: Users, itens: [["melhores", "Melhores clientes", "Quem mais comprou no período e o ticket de cada um"], ["sumidos", "Clientes sumidos", "Compravam e não voltam há mais de 60 dias"], ["devem", "Quem deve", "Parcelas e boletos vencidos por cliente"]] },
  { assunto: "Estoque", icone: Boxes, itens: [["posicao", "Posição do estoque", "Quanto vale o estoque, o que está abaixo do mínimo e zerado"], ["parado", "Estoque parado", "Com saldo e sem venda nos últimos 60 dias"], ["vencendo", "Vencendo", "Lotes que vencem nos próximos 90 dias e os já vencidos"]] },
  { assunto: "Financeiro", icone: Landmark, itens: [["financeiro", "Entradas e saídas", "O que entrou, o que saiu por categoria e o que vence em 30 dias"]] },
  { assunto: "Fiscal", icone: FileText, itens: [["fiscal", "Notas do período", "NFC-e, NF-e e NFS-e por situação, com os valores"]] },
  { assunto: "Farmácia", icone: Pill, itens: [["controlados", "Livro de controlados", "Entradas e saídas dos controlados com lote e receita (SNGPC)"]] },
  { assunto: "Equipe", icone: UserRound, itens: [["comissao", "Comissão", "Vendido e comissão de cada vendedor"]] },
];
const COM_PERIODO: Aba[] = ["vendas", "abc", "melhores", "financeiro", "fiscal", "controlados", "comissao"];

export function Relatorios() {
  const [modo, setModo] = useState<"prontos" | "montar">("prontos");
  const [aba, setAba] = useState<Aba>("vendas");
  const [filtroPos, setFiltroPos] = useState<"todos" | "baixo" | "zerado" | "sem_custo">("todos");
  const [periodo, setPeriodo] = useState<Janela>("30d");
  const [dataDe, setDataDe] = useState("");
  const [dataAte, setDataAte] = useState("");
  const [agrupar, setAgrupar] = useState<"dia" | "produto" | "forma" | "operador" | "hora" | "canal">("dia");
  const [pct, setPct] = useState(3);
  // congela o "agora" quando o período é escolhido: sem isso a chave da consulta muda a cada render e a tela nunca carrega
  const { de, ate } = useMemo(() => janela(periodo, Date.now(), dataDe, dataAte), [periodo, dataDe, dataAte]);
  const q = `de=${de}&ate=${ate}`;
  const vendas = useQuery({ queryKey: ["rel-vendas", q, agrupar], queryFn: () => api<{ resumo: { total: number; vendas: number; ticket_medio: number; canceladas: number; descontos: number }; linhas: { chave: string; nome: string; quantidade?: number; vendas?: number; total: number }[] }>("GET", `/v1/relatorios/vendas?${q}&agrupar=${agrupar}`), enabled: aba === "vendas" });
  const abc = useQuery({ queryKey: ["rel-abc", q], queryFn: () => api<{ descricao: string; quantidade: number; faturamento: number; margem: number | null; percentual: number; acumulado: number; classe: string }[]>("GET", `/v1/relatorios/abc?${q}`), enabled: aba === "abc" });
  const parado = useQuery({ queryKey: ["rel-parado"], queryFn: () => api<{ dias: number; itens: { descricao: string; saldo: number; valor_custo: number | null; valor_venda: number; ultima_venda: number | null }[] }>("GET", "/v1/relatorios/estoque-parado?dias=60"), enabled: aba === "parado" });
  type LinhaCli = { cliente_id: string; nome: string; telefone: string | null; compras: number; total: number; ticket_medio: number; ultima_compra: number; compras_total: number; total_historico: number };
  type ItemPos = { produto_id: string; codigo: string; descricao: string; categoria: string | null; unidade: string; por_peso: boolean; localizacao: string | null; saldo: number; estoque_minimo: number | null; abaixo_minimo: boolean; custo: number | null; valor_custo: number | null; valor_venda: number };
  const posicao = useQuery({ queryKey: ["rel-posicao"], queryFn: () => api<{ totais: { produtos: number; valor_custo: number; valor_venda: number; abaixo_minimo: number; zerados: number; sem_custo: number }; itens: ItemPos[] }>("GET", "/v1/relatorios/estoque-posicao"), enabled: aba === "posicao" });
  const itensPos = (posicao.data?.itens ?? []).filter((l) => (filtroPos === "baixo" ? l.abaixo_minimo : filtroPos === "zerado" ? l.saldo <= 0 : filtroPos === "sem_custo" ? l.custo === null && l.saldo > 0 : true));
  const devem = useQuery({ queryKey: ["rel-devem"], queryFn: () => api<{ nome: string; telefone: string | null; titulos: number; devido: number; mais_antigo: string; dias_atraso: number }[]>("GET", "/v1/relatorios/inadimplencia"), enabled: aba === "devem" });
  const clientes = useQuery({
    queryKey: ["rel-clientes", q],
    queryFn: () => api<{ dias_sumido: number; identificadas: number; melhores: LinhaCli[]; sumidos: (LinhaCli & { dias_sem_comprar: number })[] }>("GET", `/v1/relatorios/clientes?${q}&dias_sumido=60`),
    enabled: aba === "melhores" || aba === "sumidos",
  });
  const fin = useQuery({
    queryKey: ["rel-fin", q],
    queryFn: () => api<{ entradas: { origem: string; total: number }[]; saidas: { categoria: string; total: number }[]; resumo: { entradas: number; saidas: number; saldo: number; vendido_a_prazo: number }; previsto: { receber_vencido: number; receber_30_dias: number; pagar_vencido: number; pagar_30_dias: number } }>("GET", `/v1/relatorios/financeiro?${q}`),
    enabled: aba === "financeiro",
    retry: false,
  });
  const fiscal = useQuery({
    queryKey: ["rel-fiscal", q],
    queryFn: () => api<{ linhas: { modelo: string; status: string; quantidade: number; total: number }[]; resumo: { notas: number; autorizadas: number; valor_autorizado: number; canceladas: number; rejeitadas: number } }>("GET", `/v1/relatorios/fiscal?${q}`),
    enabled: aba === "fiscal",
  });
  const vencendo = useQuery({
    queryKey: ["rel-vencendo"],
    queryFn: () => api<{ dias: number; vencidos: number; itens: { produto: string; lote: string; validade: string; dias: number; saldo: number; valor_custo: number | null; valor_venda: number }[] }>("GET", "/v1/relatorios/vencendo?dias=90"),
    enabled: aba === "vencendo",
    retry: false,
  });
  const controlados = useQuery({
    queryKey: ["rel-controlados", q],
    queryFn: () => api<{ produtos: number; linhas: { momento: number; produto: string; registro_ms: string | null; lista: string | null; movimento: string; tipo: string; quantidade: number; lote: string | null; validade: string | null; prescritor: string | null; data_receita: string | null; paciente: string | null; comprador: string | null }[] }>("GET", `/v1/farmacia/livro?${q}`),
    enabled: aba === "controlados",
  });
  const comissao = useQuery({ queryKey: ["rel-comissao", q, pct], queryFn: () => api<{ linhas: { nome: string; vendas: number; total: number; comissao: number }[] }>("GET", `/v1/relatorios/comissao?${q}&percentual_bp=${pct * 100}`), enabled: aba === "comissao" });
  useContextoIa({ tela: "relatorios", titulo: "Relatórios", dados: { aba, periodo, resumo: vendas.data?.resumo ?? null }, sugestoes: ["O que mais vendeu e o que dá mais margem?", "Quais clientes sumiram e o que eles compravam?", "Me gera um Excel com os clientes que mais compraram"] });
  const chip = (ativo: boolean) => cn("h-11 rounded-xl border px-4 text-sm font-medium", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700");
  const nomePeriodo = JANELAS.find(([v]) => v === periodo)?.[1] ?? "";
  const dataBr = (t: number) => new Date(t).toLocaleDateString("pt-BR");
  const exportar = (): DadosExportar => {
    const sub = COM_PERIODO.includes(aba) ? `Período: ${nomePeriodo} (${dataBr(de)} a ${dataBr(ate)})` : undefined;
    const r = (c: number | null) => (c === null ? null : c / 100);
    switch (aba) {
      case "vendas":
        return { nome: `Vendas por ${agrupar}`, subtitulo: sub, colunas: ["Item", "Quantidade/Vendas", "Total (R$)"], linhas: (vendas.data?.linhas ?? []).map((l) => [agrupar === "forma" ? (NOME_FORMA[l.nome] ?? l.nome) : l.nome, l.quantidade !== undefined ? l.quantidade / 1000 : (l.vendas ?? null), r(l.total)]) };
      case "abc":
        return { nome: "Curva ABC", subtitulo: sub, colunas: ["Produto", "Classe", "Quantidade", "Faturamento (R$)", "Margem (R$)", "% do total", "% acumulado"], linhas: (abc.data ?? []).map((l) => [l.descricao, l.classe, l.quantidade / 1000, r(l.faturamento), r(l.margem), l.percentual, l.acumulado]) };
      case "melhores":
        return { nome: "Melhores clientes", subtitulo: sub, colunas: ["Cliente", "Telefone", "Compras", "Total (R$)", "Ticket médio (R$)", "Última compra"], linhas: (clientes.data?.melhores ?? []).map((l) => [l.nome, l.telefone ?? "", l.compras, r(l.total), r(l.ticket_medio), dataBr(l.ultima_compra)]) };
      case "sumidos":
        return { nome: "Clientes sumidos", subtitulo: "Sem comprar há mais de 60 dias", colunas: ["Cliente", "Telefone", "Última compra", "Dias sem comprar", "Compras no total", "Total histórico (R$)"], linhas: (clientes.data?.sumidos ?? []).map((l) => [l.nome, l.telefone ?? "", dataBr(l.ultima_compra), l.dias_sem_comprar, l.compras_total, r(l.total_historico)]) };
      case "devem":
        return { nome: "Quem deve", colunas: ["Cliente", "Telefone", "Títulos", "Devido (R$)", "Vencido desde", "Dias de atraso"], linhas: (devem.data ?? []).map((l) => [l.nome, l.telefone ?? "", l.titulos, r(l.devido), l.mais_antigo.split("-").reverse().join("/"), l.dias_atraso]) };
      case "posicao":
        return { nome: "Posição do estoque", colunas: ["Código", "Produto", "Categoria", "Onde fica", "Saldo", "Mínimo", "Custo unit. (R$)", "Valor de custo (R$)", "Valor de venda (R$)"], linhas: itensPos.map((l) => [l.codigo, l.descricao, l.categoria ?? "", l.localizacao ?? "", l.saldo / 1000, l.estoque_minimo === null ? null : l.estoque_minimo / 1000, r(l.custo), r(l.valor_custo), r(l.valor_venda)]) };
      case "parado":
        return { nome: "Estoque parado", subtitulo: "Sem venda nos últimos 60 dias", colunas: ["Produto", "Saldo", "Última venda", "Valor de custo (R$)", "Valor de venda (R$)"], linhas: (parado.data?.itens ?? []).map((l) => [l.descricao, l.saldo / 1000, l.ultima_venda ? dataBr(l.ultima_venda) : "nunca", r(l.valor_custo), r(l.valor_venda)]) };
      case "vencendo":
        return { nome: "Vencendo", subtitulo: "Lotes que vencem em até 90 dias e vencidos", colunas: ["Produto", "Lote", "Validade", "Dias", "Saldo", "Valor de custo (R$)", "Valor de venda (R$)"], linhas: (vencendo.data?.itens ?? []).map((l) => [l.produto, l.lote, l.validade.split("-").reverse().join("/"), l.dias, l.saldo / 1000, r(l.valor_custo), r(l.valor_venda)]) };
      case "controlados":
        return { nome: "Livro de controlados", subtitulo: sub, colunas: ["Data", "Produto", "Registro MS", "Lista", "Movimento", "Quantidade", "Lote", "Validade", "Prescritor", "Data da receita", "Paciente", "Comprador"], linhas: (controlados.data?.linhas ?? []).map((l) => [new Date(l.momento).toLocaleString("pt-BR"), l.produto, l.registro_ms ?? "", l.lista ?? "", l.movimento, l.quantidade / 1000, l.lote ?? "", l.validade ? l.validade.split("-").reverse().join("/") : "", l.prescritor ?? "", l.data_receita ? l.data_receita.split("-").reverse().join("/") : "", l.paciente ?? "", l.comprador ?? ""]) };
      case "financeiro": {
        const f = fin.data;
        return { nome: "Entradas e saídas", subtitulo: sub, colunas: ["Tipo", "Origem / categoria", "Valor (R$)"], linhas: [...(f?.entradas ?? []).map((e) => ["Entrada", e.origem, r(e.total)]), ...(f?.saidas ?? []).map((x) => ["Saída", x.categoria, r(x.total)]), ["Saldo", "Entradas menos saídas", r(f?.resumo.saldo ?? 0)]] };
      }
      case "fiscal":
        return { nome: "Notas do período", subtitulo: sub, colunas: ["Modelo", "Situação", "Quantidade", "Valor (R$)"], linhas: (fiscal.data?.linhas ?? []).map((l) => [l.modelo, l.status, l.quantidade, r(l.total)]) };
      case "comissao":
        return { nome: `Comissão de ${pct}%`, subtitulo: sub, colunas: ["Vendedor", "Vendas", "Vendido (R$)", "Comissão (R$)"], linhas: (comissao.data?.linhas ?? []).map((l) => [l.nome, l.vendas, r(l.total), r(l.comissao)]) };
    }
  };
  return (
    <>
      <Titulo titulo="Relatórios" descricao="Como a empresa está indo, por assunto. Escolha o relatório e o período, ou monte o seu. Exporte em Excel ou PDF e envie por WhatsApp ou e-mail." acao={modo === "prontos" ? <Exportar dados={exportar} /> : undefined} />
      <div className="mb-6 inline-flex rounded-2xl border border-zinc-200 bg-white p-1" role="tablist">
        {(
          [
            ["prontos", "Relatórios prontos"],
            ["montar", "Montar o meu"],
          ] as const
        ).map(([v, n]) => (
          <button key={v} type="button" role="tab" aria-selected={modo === v} onClick={() => setModo(v)} className={cn("h-10 rounded-xl px-5 text-sm font-medium transition", modo === v ? "bg-zinc-900 text-white shadow-sm" : "text-zinc-600 hover:text-zinc-900")}>
            {n}
          </button>
        ))}
      </div>
      {modo === "montar" ? (
        <Montador />
      ) : (
      <>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {CATALOGO.map((g) => (
          <div key={g.assunto} className="rounded-2xl border border-zinc-200 bg-white p-3">
            <div className="mb-2 flex items-center gap-2 px-2 pt-1 text-xs font-bold uppercase tracking-wide text-zinc-500">
              <g.icone className="size-4" aria-hidden /> {g.assunto}
            </div>
            {g.itens.map(([v, n, d]) => (
              <button key={v} type="button" onClick={() => setAba(v)} aria-pressed={aba === v} className={cn("flex w-full flex-col rounded-xl px-3 py-2.5 text-left transition", aba === v ? "bg-zinc-900 text-white" : "hover:bg-zinc-50")}>
                <span className="text-[15px] font-semibold">{n}</span>
                <span className={cn("text-xs leading-snug", aba === v ? "text-zinc-300" : "text-zinc-500")}>{d}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      {COM_PERIODO.includes(aba) && (
        <div className="mb-6 flex flex-wrap gap-2">
          {JANELAS.map(([v, n]) => (
            <button key={v} type="button" onClick={() => setPeriodo(v)} className={chip(periodo === v)}>{n}</button>
          ))}
          {periodo === "personalizado" && (
            <span className="flex items-center gap-2 text-sm">
              <input type="date" value={dataDe} onChange={(e) => setDataDe(e.target.value)} aria-label="De" className="h-11 rounded-xl border border-zinc-200 bg-white px-3" />
              até
              <input type="date" value={dataAte} onChange={(e) => setDataAte(e.target.value)} aria-label="Até" className="h-11 rounded-xl border border-zinc-200 bg-white px-3" />
            </span>
          )}
        </div>
      )}

      {[vendas, abc, parado, devem, comissao, clientes, fiscal, fin, posicao, vencendo, controlados].some((x) => x.isLoading) && (
        <div className="flex flex-col gap-3" aria-busy="true">
          <div className="grid gap-4 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="esqueleto h-24" />)}</div>
          {[0, 1, 2, 3, 4].map((i) => <div key={i} className="esqueleto h-12" style={{ width: `${100 - i * 8}%` }} />)}
        </div>
      )}
      {[vendas, abc, parado, devem, comissao, clientes, fiscal].some((x) => x.isError) && <Aviso>Não foi possível carregar o relatório. Tente de novo.</Aviso>}
      {fin.isError && aba === "financeiro" && <Aviso>Esse relatório precisa do acesso a Contas a pagar. Peça ao dono.</Aviso>}
      {aba === "vendas" && vendas.data && (
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-4">
            <Cartao><div className="text-sm text-zinc-500">Vendido</div><div className="mt-1 text-2xl font-bold tabular-nums">{reais(vendas.data.resumo.total)}</div></Cartao>
            <Cartao><div className="text-sm text-zinc-500">Vendas</div><div className="mt-1 text-2xl font-bold tabular-nums">{vendas.data.resumo.vendas}</div></Cartao>
            <Cartao><div className="text-sm text-zinc-500">Ticket médio</div><div className="mt-1 text-2xl font-bold tabular-nums">{reais(vendas.data.resumo.ticket_medio)}</div></Cartao>
            <Cartao><div className="text-sm text-zinc-500">Descontos</div><div className="mt-1 text-2xl font-bold tabular-nums">{reais(vendas.data.resumo.descontos)}</div>{vendas.data.resumo.canceladas > 0 && <div className="text-sm text-zinc-500">{vendas.data.resumo.canceladas} cancelada(s)</div>}</Cartao>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["dia", "Por dia"],
                ["produto", "Por produto"],
                ["forma", "Por forma de pagamento"],
                ["operador", "Por vendedor"],
                ["hora", "Por hora do dia"],
                ["canal", "Por canal"],
              ] as const
            ).map(([v, n]) => (
              <button key={v} type="button" onClick={() => setAgrupar(v)} className={chip(agrupar === v)}>{n}</button>
            ))}
          </div>
          <Cartao>
            {vendas.data.linhas.length ? (
              <Barras linhas={vendas.data.linhas.slice(0, 40).map((l) => ({ nome: agrupar === "forma" ? (NOME_FORMA[l.nome] ?? l.nome) : l.nome, total: l.total, ...(l.quantidade !== undefined ? { extra: `${(l.quantidade / 1000).toLocaleString("pt-BR")} un.` } : l.vendas !== undefined ? { extra: `${l.vendas} venda(s)` } : {}) }))} />
            ) : (
              <Vazio>Sem vendas no período.</Vazio>
            )}
          </Cartao>
        </div>
      )}

      {aba === "abc" && (
        <div className="flex flex-col gap-2">
          <p className="text-[15px] text-zinc-500">Classe A: os produtos que fazem 80% do faturamento — nunca podem faltar. Margem = vendido menos o custo cadastrado.</p>
          {(abc.data ?? []).map((l, i) => (
            <div key={i} className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3">
              <Selo tom={l.classe === "A" ? "marca" : l.classe === "B" ? "neutro" : "alerta"}>{l.classe}</Selo>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{l.descricao}</div>
                <div className="text-sm text-zinc-500">{(l.quantidade / 1000).toLocaleString("pt-BR")} un. · {l.percentual.toLocaleString("pt-BR")}% do total</div>
              </div>
              <div className="text-right tabular-nums">
                <div className="font-semibold">{reais(l.faturamento)}</div>
                <div className={cn("text-sm", l.margem !== null && l.margem < 0 ? "text-red-700" : "text-zinc-500")}>{l.margem === null ? "sem custo" : `margem ${reais(l.margem)}`}</div>
              </div>
            </div>
          ))}
          {abc.isSuccess && !abc.data.length && <Vazio>Sem vendas no período.</Vazio>}
        </div>
      )}

      {aba === "posicao" && posicao.data && (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-sm text-zinc-500">Valor em estoque (custo)</div>
              <div className="text-2xl font-bold tabular-nums">{reais(posicao.data.totais.valor_custo)}</div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-sm text-zinc-500">Se vender tudo (preço de venda)</div>
              <div className="text-2xl font-bold tabular-nums">{reais(posicao.data.totais.valor_venda)}</div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-sm text-zinc-500">Produtos que controlam estoque</div>
              <div className="text-2xl font-bold tabular-nums">{posicao.data.totais.produtos}</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["todos", "Todos"],
                ["baixo", `Abaixo do mínimo (${posicao.data.totais.abaixo_minimo})`],
                ["zerado", `Zerados ou negativos (${posicao.data.totais.zerados})`],
                ["sem_custo", `Sem custo cadastrado (${posicao.data.totais.sem_custo})`],
              ] as const
            ).map(([v, n]) => (
              <button key={v} type="button" onClick={() => setFiltroPos(v)} className={cn("h-10 rounded-full border px-4 text-sm", filtroPos === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700")}>
                {n}
              </button>
            ))}
          </div>
          {itensPos.map((l) => (
            <div key={l.produto_id} className={cn("flex items-center justify-between gap-3 rounded-2xl border bg-white px-4 py-3", l.abaixo_minimo || l.saldo <= 0 ? "border-amber-200" : "border-zinc-200")}>
              <div className="min-w-0">
                <div className="truncate font-medium">{l.descricao}</div>
                <div className="truncate text-sm text-zinc-500">
                  {(l.saldo / 1000).toLocaleString("pt-BR")} {l.unidade.toLowerCase()}
                  {l.estoque_minimo !== null ? ` · mínimo ${(l.estoque_minimo / 1000).toLocaleString("pt-BR")}` : ""}
                  {l.categoria ? ` · ${l.categoria}` : ""}
                  {l.localizacao ? ` · ${l.localizacao}` : ""}
                </div>
              </div>
              <div className="text-right tabular-nums">
                <div className="font-semibold">{l.valor_custo === null ? "sem custo" : reais(l.valor_custo)}</div>
                <div className="text-sm text-zinc-500">vende por {reais(l.valor_venda)}</div>
              </div>
            </div>
          ))}
          {!itensPos.length && <Vazio>Nada nesta lista.</Vazio>}
        </div>
      )}

      {aba === "parado" && parado.data && (
        <div className="flex flex-col gap-2">
          <p className="text-[15px] text-zinc-500">Com estoque e sem nenhuma venda nos últimos {parado.data.dias} dias. Total parado (custo): <span className="font-semibold text-zinc-900">{reais(parado.data.itens.reduce((t, l) => t + (l.valor_custo ?? 0), 0))}</span></p>
          {parado.data.itens.map((l, i) => (
            <div key={i} className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3">
              <div className="min-w-0">
                <div className="truncate font-medium">{l.descricao}</div>
                <div className="text-sm text-zinc-500">{(l.saldo / 1000).toLocaleString("pt-BR")} em estoque · {l.ultima_venda ? `última venda ${new Date(l.ultima_venda).toLocaleDateString("pt-BR")}` : "nunca vendeu"}</div>
              </div>
              <div className="text-right tabular-nums"><div className="font-semibold">{l.valor_custo === null ? "—" : reais(l.valor_custo)}</div><div className="text-sm text-zinc-500">vende por {reais(l.valor_venda)}</div></div>
            </div>
          ))}
          {!parado.data.itens.length && <Vazio>Nada parado. Bom giro!</Vazio>}
        </div>
      )}

      {aba === "devem" && (
        <div className="flex flex-col gap-2">
          {(devem.data ?? []).map((l, i) => (
            <div key={i} className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3">
              <div className="min-w-0">
                <div className="truncate font-medium">{l.nome}</div>
                <div className="text-sm text-zinc-500">{l.titulos} parcela(s) · {l.dias_atraso} dias de atraso{l.telefone ? ` · ${l.telefone}` : ""}</div>
              </div>
              <div className="font-semibold tabular-nums text-red-700">{reais(l.devido)}</div>
            </div>
          ))}
          {devem.isSuccess && !devem.data.length && <Vazio>Ninguém atrasado.</Vazio>}
        </div>
      )}

      {(aba === "melhores" || aba === "sumidos") && clientes.data && (
        <div className="flex flex-col gap-2">
          <p className="text-[15px] text-zinc-500">
            {aba === "melhores" ? `Vendas com o cliente identificado no período: ${clientes.data.identificadas}. Identifique o cliente no caixa (F4) para este relatório ficar completo.` : `Clientes que compravam e não voltam há mais de ${clientes.data.dias_sumido} dias. Bons para uma mensagem ou uma oferta.`}
          </p>
          {(aba === "melhores" ? clientes.data.melhores : clientes.data.sumidos).map((l, i) => (
            <div key={l.cliente_id} className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3">
              {aba === "melhores" && <span className="grid size-8 shrink-0 place-items-center rounded-full bg-zinc-100 text-sm font-bold tabular-nums">{i + 1}</span>}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{l.nome}</div>
                <div className="text-sm text-zinc-500">
                  {aba === "melhores" ? `${l.compras} compra(s) · ticket ${reais(l.ticket_medio)}` : `última compra ${dataBr(l.ultima_compra)} · ${"dias_sem_comprar" in l ? l.dias_sem_comprar : 0} dias`}
                  {l.telefone ? ` · ${l.telefone}` : ""}
                </div>
              </div>
              <div className="text-right font-semibold tabular-nums">{reais(aba === "melhores" ? l.total : l.total_historico)}</div>
            </div>
          ))}
          {!(aba === "melhores" ? clientes.data.melhores : clientes.data.sumidos).length && <Vazio>{aba === "melhores" ? "Nenhuma venda com cliente identificado no período." : "Nenhum cliente sumido. Ótimo!"}</Vazio>}
        </div>
      )}

      {aba === "vencendo" && vencendo.data && (
        <div className="flex flex-col gap-2">
          <p className="text-[15px] text-zinc-500">
            Lotes com saldo que vencem nos próximos {vencendo.data.dias} dias{vencendo.data.vencidos ? `; ${vencendo.data.vencidos} já vencido(s): separe e não venda (o caixa bloqueia)` : ""}. A entrada com lote fica em Estoque.
          </p>
          {vencendo.data.itens.map((l) => (
            <div key={`${l.produto}-${l.lote}`} className={cn("flex items-center justify-between gap-3 rounded-2xl border bg-white px-4 py-3", l.dias < 0 ? "border-red-200" : l.dias <= 30 ? "border-amber-200" : "border-zinc-200")}>
              <div className="min-w-0">
                <div className="truncate font-medium">{l.produto}</div>
                <div className="text-sm text-zinc-500">
                  Lote {l.lote} · vence {l.validade.split("-").reverse().join("/")} · {(l.saldo / 1000).toLocaleString("pt-BR")} em estoque
                </div>
              </div>
              <div className={cn("text-right font-semibold tabular-nums", l.dias < 0 ? "text-red-700" : l.dias <= 30 ? "text-amber-700" : "")}>{l.dias < 0 ? `vencido há ${-l.dias} d` : `${l.dias} dias`}</div>
            </div>
          ))}
          {!vencendo.data.itens.length && <Vazio>Nada vencendo nos próximos {vencendo.data.dias} dias.</Vazio>}
        </div>
      )}
      {aba === "vencendo" && vencendo.isError && <Aviso>Esse relatório precisa do acesso ao Estoque.</Aviso>}

      {aba === "controlados" && controlados.data && (
        <div className="flex flex-col gap-2">
          <p className="text-[15px] text-zinc-500">{controlados.data.produtos ? `${controlados.data.produtos} medicamento(s) controlado(s). Exporte em Excel para a escrituração; cada saída traz o lote e a receita.` : "Nenhum medicamento marcado como controlado. Marque em Produtos › Medicamento."}</p>
          {controlados.data.linhas.slice(0, 300).map((l, i) => (
            <div key={i} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3">
              <div className="min-w-0">
                <div className="truncate font-medium">
                  {l.produto} <span className="text-sm font-normal text-zinc-500">· {l.lista}</span>
                </div>
                <div className="text-sm text-zinc-500">
                  {new Date(l.momento).toLocaleDateString("pt-BR")} · lote {l.lote ?? "sem lote"}
                  {l.paciente ? ` · ${l.paciente} · ${l.prescritor}` : ""}
                </div>
              </div>
              <Selo tom={l.movimento === "Entrada" ? "marca" : "neutro"}>
                {l.movimento} {(l.quantidade / 1000).toLocaleString("pt-BR")}
              </Selo>
            </div>
          ))}
          {controlados.isSuccess && controlados.data.produtos > 0 && !controlados.data.linhas.length && <Vazio>Sem movimento de controlados no período.</Vazio>}
        </div>
      )}

      {aba === "financeiro" && fin.data && (
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <Cartao><div className="text-sm text-zinc-500">Entrou</div><div className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">{reais(fin.data.resumo.entradas)}</div></Cartao>
            <Cartao><div className="text-sm text-zinc-500">Saiu</div><div className="mt-1 text-2xl font-bold tabular-nums text-red-700">{reais(fin.data.resumo.saidas)}</div></Cartao>
            <Cartao><div className="text-sm text-zinc-500">Saldo do período</div><div className="mt-1 text-2xl font-bold tabular-nums">{reais(fin.data.resumo.saldo)}</div>{fin.data.resumo.vendido_a_prazo > 0 && <div className="text-sm text-zinc-500">+ {reais(fin.data.resumo.vendido_a_prazo)} vendido a prazo</div>}</Cartao>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Cartao>
              <div className="mb-4 font-semibold">De onde veio</div>
              {fin.data.entradas.length ? <Barras linhas={fin.data.entradas.map((e) => ({ nome: e.origem.replace(/^Vendas: (\w+)/, (_, f: string) => `Vendas: ${NOME_FORMA[f] ?? f}`), total: e.total }))} /> : <Vazio>Nada entrou no período.</Vazio>}
            </Cartao>
            <Cartao>
              <div className="mb-4 font-semibold">Para onde foi</div>
              {fin.data.saidas.length ? <Barras linhas={fin.data.saidas.map((x) => ({ nome: x.categoria, total: x.total }))} /> : <Vazio>Nenhuma conta paga no período.</Vazio>}
            </Cartao>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {(
              [
                ["A receber vencido", fin.data.previsto.receber_vencido, "text-red-700"],
                ["A receber em 30 dias", fin.data.previsto.receber_30_dias, ""],
                ["A pagar vencido", fin.data.previsto.pagar_vencido, "text-red-700"],
                ["A pagar em 30 dias", fin.data.previsto.pagar_30_dias, ""],
              ] as const
            ).map(([t, v, cor]) => (
              <div key={t} className="rounded-2xl border border-zinc-200 bg-white p-4">
                <div className="text-sm text-zinc-500">{t}</div>
                <div className={cn("text-xl font-bold tabular-nums", v > 0 ? cor : "")}>{reais(v)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {aba === "fiscal" && fiscal.data && (
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-4">
            <Cartao><div className="text-sm text-zinc-500">Notas emitidas</div><div className="mt-1 text-2xl font-bold tabular-nums">{fiscal.data.resumo.notas}</div></Cartao>
            <Cartao><div className="text-sm text-zinc-500">Autorizadas</div><div className="mt-1 text-2xl font-bold tabular-nums">{fiscal.data.resumo.autorizadas}</div><div className="text-sm text-zinc-500">{reais(fiscal.data.resumo.valor_autorizado)}</div></Cartao>
            <Cartao><div className="text-sm text-zinc-500">Canceladas</div><div className="mt-1 text-2xl font-bold tabular-nums">{fiscal.data.resumo.canceladas}</div></Cartao>
            <Cartao><div className="text-sm text-zinc-500">Rejeitadas</div><div className={cn("mt-1 text-2xl font-bold tabular-nums", fiscal.data.resumo.rejeitadas ? "text-red-700" : "")}>{fiscal.data.resumo.rejeitadas}</div></Cartao>
          </div>
          <div className="flex flex-col gap-2">
            {fiscal.data.linhas.map((l) => (
              <div key={`${l.modelo}-${l.status}`} className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3">
                <div className="flex items-center gap-3">
                  <Selo tom={l.status === "autorizada" ? "marca" : l.status === "rejeitada" ? "alerta" : "neutro"}>{l.status}</Selo>
                  <span className="font-medium">{l.modelo}</span>
                  <span className="text-sm text-zinc-500">{l.quantidade} nota(s)</span>
                </div>
                <div className="font-semibold tabular-nums">{reais(l.total)}</div>
              </div>
            ))}
            {!fiscal.data.linhas.length && <Vazio>Nenhuma nota no período.</Vazio>}
          </div>
        </div>
      )}

      {aba === "comissao" && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 text-[15px]">
            Comissão de
            {[1, 2, 3, 5, 10].map((p) => (
              <button key={p} type="button" onClick={() => setPct(p)} className={chip(pct === p)}>{p}%</button>
            ))}
            sobre o vendido
          </div>
          {(comissao.data?.linhas ?? []).map((l, i) => (
            <div key={i} className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3">
              <div><div className="font-medium">{l.nome}</div><div className="text-sm text-zinc-500">{l.vendas} venda(s) · vendeu {reais(l.total)}</div></div>
              <div className="text-xl font-bold tabular-nums">{reais(l.comissao)}</div>
            </div>
          ))}
          {comissao.isSuccess && !comissao.data.linhas.length && <Vazio>Sem vendas no período.</Vazio>}
        </div>
      )}
      </>
      )}
    </>
  );
}
