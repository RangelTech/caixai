import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../api";
import { Aviso, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Vazio } from "../ui/busca";
import { reais } from "../ui/numeros";
import { useContextoIa } from "../ia/contexto";

const PERIODOS = [
  ["hoje", "Hoje"],
  ["7d", "7 dias"],
  ["30d", "30 dias"],
  ["mes", "Este mês"],
  ["mes_passado", "Mês passado"],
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

function baixarCsv(nome: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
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

export function Relatorios() {
  const [aba, setAba] = useState<"vendas" | "abc" | "posicao" | "parado" | "devem" | "comissao">("vendas");
  const [filtroPos, setFiltroPos] = useState<"todos" | "baixo" | "zerado" | "sem_custo">("todos");
  const [periodo, setPeriodo] = useState<Periodo>("30d");
  const [agrupar, setAgrupar] = useState<"dia" | "produto" | "forma" | "operador" | "hora" | "canal">("dia");
  const [pct, setPct] = useState(3);
  // congela o "agora" quando o período é escolhido: sem isso a chave da consulta muda a cada render e a tela nunca carrega
  const { de, ate } = useMemo(() => intervalo(periodo), [periodo]);
  const q = `de=${de}&ate=${ate}`;
  const vendas = useQuery({ queryKey: ["rel-vendas", q, agrupar], queryFn: () => api<{ resumo: { total: number; vendas: number; ticket_medio: number; canceladas: number; descontos: number }; linhas: { chave: string; nome: string; quantidade?: number; vendas?: number; total: number }[] }>("GET", `/v1/relatorios/vendas?${q}&agrupar=${agrupar}`), enabled: aba === "vendas" });
  const abc = useQuery({ queryKey: ["rel-abc", q], queryFn: () => api<{ descricao: string; quantidade: number; faturamento: number; margem: number | null; percentual: number; acumulado: number; classe: string }[]>("GET", `/v1/relatorios/abc?${q}`), enabled: aba === "abc" });
  const parado = useQuery({ queryKey: ["rel-parado"], queryFn: () => api<{ dias: number; itens: { descricao: string; saldo: number; valor_custo: number | null; valor_venda: number; ultima_venda: number | null }[] }>("GET", "/v1/relatorios/estoque-parado?dias=60"), enabled: aba === "parado" });
  type ItemPos = { produto_id: string; codigo: string; descricao: string; categoria: string | null; unidade: string; por_peso: boolean; localizacao: string | null; saldo: number; estoque_minimo: number | null; abaixo_minimo: boolean; custo: number | null; valor_custo: number | null; valor_venda: number };
  const posicao = useQuery({ queryKey: ["rel-posicao"], queryFn: () => api<{ totais: { produtos: number; valor_custo: number; valor_venda: number; abaixo_minimo: number; zerados: number; sem_custo: number }; itens: ItemPos[] }>("GET", "/v1/relatorios/estoque-posicao"), enabled: aba === "posicao" });
  const itensPos = (posicao.data?.itens ?? []).filter((l) => (filtroPos === "baixo" ? l.abaixo_minimo : filtroPos === "zerado" ? l.saldo <= 0 : filtroPos === "sem_custo" ? l.custo === null && l.saldo > 0 : true));
  const devem = useQuery({ queryKey: ["rel-devem"], queryFn: () => api<{ nome: string; telefone: string | null; titulos: number; devido: number; mais_antigo: string; dias_atraso: number }[]>("GET", "/v1/relatorios/inadimplencia"), enabled: aba === "devem" });
  const comissao = useQuery({ queryKey: ["rel-comissao", q, pct], queryFn: () => api<{ linhas: { nome: string; vendas: number; total: number; comissao: number }[] }>("GET", `/v1/relatorios/comissao?${q}&percentual_bp=${pct * 100}`), enabled: aba === "comissao" });
  useContextoIa({ tela: "relatorios", titulo: "Relatórios", dados: { aba, periodo, resumo: vendas.data?.resumo ?? null }, sugestoes: ["O que mais vendeu e o que dá mais margem?", "Quanto dinheiro está parado no estoque?", "Quem está me devendo há mais tempo?"] });
  const chip = (ativo: boolean) => cn("h-11 rounded-xl border px-4 text-sm font-medium", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700");
  const exportar = () => {
    if (aba === "vendas" && vendas.data) baixarCsv(`vendas-${agrupar}.csv`, paraCsv(["Item", "Quantidade/Vendas", "Total (R$)"], vendas.data.linhas.map((l) => [l.nome, l.quantidade !== undefined ? l.quantidade / 1000 : (l.vendas ?? ""), din(l.total)])));
    if (aba === "abc" && abc.data) baixarCsv("curva-abc.csv", paraCsv(["Produto", "Classe", "Quantidade", "Faturamento (R$)", "Margem (R$)", "% do total", "% acumulado"], abc.data.map((l) => [l.descricao, l.classe, l.quantidade / 1000, din(l.faturamento), din(l.margem), l.percentual, l.acumulado])));
    if (aba === "posicao" && posicao.data) baixarCsv("posicao-estoque.csv", paraCsv(["Código", "Produto", "Categoria", "Onde fica", "Saldo", "Mínimo", "Custo unit. (R$)", "Valor de custo (R$)", "Valor de venda (R$)"], itensPos.map((l) => [l.codigo, l.descricao, l.categoria, l.localizacao, l.saldo / 1000, l.estoque_minimo === null ? "" : l.estoque_minimo / 1000, din(l.custo), din(l.valor_custo), din(l.valor_venda)])));
    if (aba === "parado" && parado.data) baixarCsv("estoque-parado.csv", paraCsv(["Produto", "Saldo", "Valor de custo (R$)", "Valor de venda (R$)"], parado.data.itens.map((l) => [l.descricao, l.saldo / 1000, din(l.valor_custo), din(l.valor_venda)])));
    if (aba === "devem" && devem.data) baixarCsv("quem-deve.csv", paraCsv(["Cliente", "Telefone", "Títulos", "Devido (R$)", "Vencido desde", "Dias de atraso"], devem.data.map((l) => [l.nome, l.telefone, l.titulos, din(l.devido), l.mais_antigo, l.dias_atraso])));
    if (aba === "comissao" && comissao.data) baixarCsv("comissao.csv", paraCsv(["Vendedor", "Vendas", "Vendido (R$)", "Comissão (R$)"], comissao.data.linhas.map((l) => [l.nome, l.vendas, din(l.total), din(l.comissao)])));
  };
  return (
    <>
      <Titulo titulo="Relatórios" descricao="Como a loja está indo, em números." acao={<button type="button" onClick={exportar} className="flex h-11 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium active:bg-zinc-50"><Download className="size-4" aria-hidden /> Exportar CSV</button>} />
      <div className="mb-4 flex flex-wrap gap-1 rounded-2xl bg-zinc-100 p-1">
        {(
          [
            ["vendas", "Vendas"],
            ["abc", "Mais vendidos"],
            ["posicao", "Estoque"],
            ["parado", "Estoque parado"],
            ["devem", "Quem deve"],
            ["comissao", "Comissão"],
          ] as const
        ).map(([v, n]) => (
          <button key={v} type="button" onClick={() => setAba(v)} className={cn("h-11 flex-1 rounded-xl px-4 text-sm font-medium", aba === v ? "bg-white shadow-sm" : "text-zinc-600")}>
            {n}
          </button>
        ))}
      </div>
      {(aba === "vendas" || aba === "abc" || aba === "comissao") && (
        <div className="mb-6 flex flex-wrap gap-2">
          {PERIODOS.map(([v, n]) => (
            <button key={v} type="button" onClick={() => setPeriodo(v)} className={chip(periodo === v)}>{n}</button>
          ))}
        </div>
      )}

      {[vendas, abc, parado, devem, comissao].some((x) => x.isError) && <Aviso>Não foi possível carregar o relatório. Tente de novo.</Aviso>}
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
  );
}
