/**
 * Montar relatório (spec 79 §2): quem não sabe SQL monta a própria pergunta. Escolhe a fonte, o período, por onde
 * agrupar, o que somar ou contar, os filtros e o gráfico. Salva com nome e abre de novo. Exporta e envia como os outros.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, ChartLine, ChartPie, Hash, Plus, Save, Sparkles, Table2, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Cartao, cn } from "../ui/base";
import { Exportar, type DadosExportar } from "../ui/Exportar";
import { GraficoBarras, GraficoLinhas, GraficoNumero, GraficoPizza, type Ponto } from "../ui/Graficos";

type TipoCampo = "texto" | "numero" | "dinheiro" | "quantidade" | "data";
type Campo = { id: string; nome: string; tipo: TipoCampo };
type Consulta = {
  fonte: string;
  de?: number;
  ate?: number;
  colunas?: string[];
  agrupar?: { campo: string; grao?: string }[];
  medidas?: { agregacao: string; campo?: string | undefined }[];
  filtros?: { campo: string; op: string; valor?: string | number; valor2?: string | number }[];
  ordenar?: { coluna: number; desc: boolean };
  limite?: number;
};
type Fonte = { id: string; nome: string; descricao: string; periodo: boolean; campos: Campo[]; exemplos: { nome: string; consulta: Consulta; visual: Visual }[] };
type Visual = "tabela" | "barras" | "linhas" | "pizza" | "numero";
type Resultado = { colunas: { nome: string; tipo: TipoCampo }[]; linhas: (string | number | null)[][]; total_linhas: number; truncado: boolean; totais: (string | number | null)[] };
type Salvo = { id: string; nome: string; visual: Visual; compartilhado: boolean; meu: boolean; definicao: Consulta };

export const JANELAS = [
  ["hoje", "Hoje"],
  ["ontem", "Ontem"],
  ["7d", "7 dias"],
  ["30d", "30 dias"],
  ["mes", "Este mês"],
  ["mes_passado", "Mês passado"],
  ["90d", "90 dias"],
  ["ano", "Este ano"],
  ["ano_passado", "Ano passado"],
  ["12m", "12 meses"],
  ["personalizado", "Escolher datas"],
] as const;
export type Janela = (typeof JANELAS)[number][0];

/** Início e fim (ms) em Brasília (UTC−3). "personalizado" usa as datas digitadas (AAAA-MM-DD). */
export function janela(p: Janela, agora = Date.now(), de?: string, ate?: string): { de: number; ate: number } {
  const br = new Date(agora - 3 * 3600_000);
  const y = br.getUTCFullYear();
  const m = br.getUTCMonth();
  const d = br.getUTCDate();
  const dia = (yy: number, mm: number, dd: number) => Date.UTC(yy, mm, dd, 3);
  switch (p) {
    case "hoje":
      return { de: dia(y, m, d), ate: agora };
    case "ontem":
      return { de: dia(y, m, d - 1), ate: dia(y, m, d) - 1 };
    case "7d":
      return { de: dia(y, m, d - 6), ate: agora };
    case "30d":
      return { de: dia(y, m, d - 29), ate: agora };
    case "mes":
      return { de: dia(y, m, 1), ate: agora };
    case "mes_passado":
      return { de: dia(y, m - 1, 1), ate: dia(y, m, 1) - 1 };
    case "90d":
      return { de: dia(y, m, d - 89), ate: agora };
    case "ano":
      return { de: dia(y, 0, 1), ate: agora };
    case "ano_passado":
      return { de: dia(y - 1, 0, 1), ate: dia(y, 0, 1) - 1 };
    case "12m":
      return { de: dia(y, m - 11, 1), ate: agora };
    case "personalizado": {
      const p2 = (t?: string) => (t && /^\d{4}-\d{2}-\d{2}$/.test(t) ? t.split("-").map(Number) : null);
      const a = p2(de);
      const b = p2(ate);
      if (!a || !b) return { de: dia(y, m, d - 29), ate: agora };
      return { de: dia(a[0]!, a[1]! - 1, a[2]!), ate: dia(b[0]!, b[1]! - 1, b[2]! + 1) - 1 };
    }
  }
}

const AGG: [string, string][] = [
  ["soma", "Somar"],
  ["contar", "Contar"],
  ["media", "Média"],
  ["maximo", "Maior"],
  ["minimo", "Menor"],
  ["distintos", "Contar diferentes"],
];
const GRAOS: [string, string][] = [
  ["dia", "dia"],
  ["semana", "semana"],
  ["mes", "mês"],
  ["ano", "ano"],
  ["hora", "hora do dia"],
  ["dia_semana", "dia da semana"],
];
const OPS: Record<TipoCampo, [string, string][]> = {
  texto: [["contem", "contém"], ["igual", "é igual a"], ["diferente", "é diferente de"], ["nao_contem", "não contém"], ["vazio", "está vazio"], ["preenchido", "está preenchido"]],
  numero: [["maior", "maior que"], ["menor", "menor que"], ["igual", "igual a"], ["entre", "entre"]],
  dinheiro: [["maior", "maior que (R$)"], ["menor", "menor que (R$)"], ["entre", "entre (R$)"]],
  quantidade: [["maior", "maior que"], ["menor", "menor que"], ["entre", "entre"]],
  data: [["preenchido", "tem data"], ["vazio", "sem data"]],
};
const VISUAIS: [Visual, typeof Table2, string][] = [
  ["tabela", Table2, "Tabela"],
  ["barras", BarChart3, "Barras"],
  ["linhas", ChartLine, "Linhas"],
  ["pizza", ChartPie, "Pizza"],
  ["numero", Hash, "Número"],
];

const fmtValor = (v: string | number | null, tipo: TipoCampo) => (v === null ? "—" : typeof v === "number" ? (tipo === "dinheiro" ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : v.toLocaleString("pt-BR", { maximumFractionDigits: 3 })) : v);
const sel = "h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]";

export function Montador() {
  const qc = useQueryClient();
  const fontes = useQuery({ queryKey: ["montador-fontes"], queryFn: () => api<Fonte[]>("GET", "/v1/montador/fontes") });
  const salvos = useQuery({ queryKey: ["montador-salvos"], queryFn: () => api<Salvo[]>("GET", "/v1/montador/salvos") });
  const [q, setQ] = useState<Consulta | null>(null);
  const [visual, setVisual] = useState<Visual>("tabela");
  const [jan, setJan] = useState<Janela>("30d");
  const [dataDe, setDataDe] = useState("");
  const [dataAte, setDataAte] = useState("");
  const [salvoId, setSalvoId] = useState<string | null>(null);
  const [nomeSalvar, setNomeSalvar] = useState<string | null>(null);
  const fonte = fontes.data?.find((f) => f.id === q?.fonte) ?? null;
  const per = useMemo(() => janela(jan, Date.now(), dataDe, dataAte), [jan, dataDe, dataAte]);
  const consulta = q ? { ...q, ...(fonte?.periodo ? { de: per.de, ate: per.ate } : {}) } : null;
  const chave = JSON.stringify(consulta);
  const [chaveDebounce, setChaveDebounce] = useState(chave);
  useEffect(() => {
    const t = setTimeout(() => setChaveDebounce(chave), 350);
    return () => clearTimeout(t);
  }, [chave]);
  const res = useQuery({ queryKey: ["montador", chaveDebounce], queryFn: () => api<Resultado>("POST", "/v1/montador/consulta", JSON.parse(chaveDebounce)), enabled: !!consulta && chaveDebounce === chave, retry: false });
  const salvar = useMutation({
    mutationFn: (nome: string) => (salvoId ? api("PUT", `/v1/montador/salvos/${salvoId}`, { nome, definicao: q, visual }) : api<{ id: string }>("POST", "/v1/montador/salvos", { nome, definicao: q, visual })),
    onSuccess: (r) => {
      if (r && typeof r === "object" && "id" in r) setSalvoId((r as { id: string }).id);
      setNomeSalvar(null);
      void qc.invalidateQueries({ queryKey: ["montador-salvos"] });
    },
  });
  const apagar = useMutation({ mutationFn: (id: string) => api("DELETE", `/v1/montador/salvos/${id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ["montador-salvos"] }) });

  const abrir = (c: Consulta, v: Visual, id: string | null = null) => {
    setQ({ agrupar: [], medidas: [], filtros: [], colunas: [], ...c });
    setVisual(v);
    setSalvoId(id);
  };
  const mudar = (p: Partial<Consulta>) => setQ((x) => (x ? { ...x, ...p } : x));

  if (!q || !fonte) {
    return (
      <div className="flex flex-col gap-8">
        {!!salvos.data?.length && (
          <section>
            <h2 className="mb-3 text-lg font-semibold">Seus relatórios</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {salvos.data.map((s) => (
                <div key={s.id} className="group flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-4 transition hover:-translate-y-0.5 hover:shadow-md">
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => abrir(s.definicao, s.visual, s.meu ? s.id : null)}>
                    {(() => {
                      const I = VISUAIS.find(([v]) => v === s.visual)?.[1] ?? Table2;
                      return <I className="size-5 shrink-0 text-zinc-500" aria-hidden />;
                    })()}
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{s.nome}</span>
                      <span className="text-xs text-zinc-500">{fontes.data?.find((f) => f.id === s.definicao.fonte)?.nome}{s.compartilhado ? " · da equipe" : ""}</span>
                    </span>
                  </button>
                  {s.meu && (
                    <button type="button" aria-label={`Apagar ${s.nome}`} onClick={() => window.confirm(`Apagar "${s.nome}"?`) && apagar.mutate(s.id)} className="grid size-9 place-items-center rounded-full text-zinc-400 opacity-0 transition hover:bg-zinc-100 hover:text-zinc-700 group-hover:opacity-100">
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
        <section>
          <h2 className="mb-1 text-lg font-semibold">Montar um relatório novo</h2>
          <p className="mb-4 text-[15px] text-zinc-500">Escolha de onde vêm os dados. Depois é só dizer como quer ver: por dia, por vendedor, somando, contando, em gráfico ou tabela.</p>
          {fontes.isLoading && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="esqueleto h-36" />
              ))}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {fontes.data?.map((f, i) => (
              <div key={f.id} className="entrar flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4" style={{ animationDelay: `${i * 40}ms` }}>
                <button type="button" onClick={() => abrir({ fonte: f.id, colunas: f.campos.slice(0, 6).map((c) => c.id) }, "tabela")} className="text-left">
                  <div className="font-semibold">{f.nome}</div>
                  <div className="text-sm leading-snug text-zinc-500">{f.descricao}</div>
                </button>
                <div className="flex flex-wrap gap-1.5">
                  {f.exemplos.map((e) => (
                    <button key={e.nome} type="button" onClick={() => abrir(e.consulta, e.visual)} className="flex items-center gap-1 rounded-full bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-200">
                      <Sparkles className="size-3" aria-hidden /> {e.nome}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  const agrupado = !!(q.agrupar?.length || q.medidas?.length);
  const camposNum = fonte.campos.filter((c) => c.tipo === "dinheiro" || c.tipo === "quantidade" || c.tipo === "numero");
  const r = res.data;
  const nDims = q.agrupar?.length ?? 0;
  const pontos: Ponto[] = r && agrupado && nDims ? r.linhas.map((l) => ({ rotulo: l.slice(0, nDims).map(String).join(" · "), valor: Number(l[nDims] ?? 0) })) : [];
  const tipoMedida = r?.colunas[nDims]?.tipo ?? "numero";
  const formato = (v: number) => String(fmtValor(v, tipoMedida));
  const dadosExportar = (): DadosExportar => ({
    nome: salvos.data?.find((s) => s.id === salvoId)?.nome ?? `${fonte.nome} - relatório montado`,
    subtitulo: fonte.periodo ? `Período: ${new Date(per.de).toLocaleDateString("pt-BR")} a ${new Date(per.ate).toLocaleDateString("pt-BR")}` : "Retrato de agora",
    colunas: r?.colunas.map((c) => c.nome) ?? [],
    linhas: r?.linhas ?? [],
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setQ(null)} className="flex h-10 items-center gap-1 rounded-full border border-zinc-200 bg-white px-4 text-sm hover:bg-zinc-50">
          <X className="size-4" aria-hidden /> Fechar
        </button>
        <span className="text-sm text-zinc-500">Fonte:</span>
        <select className={sel} value={q.fonte} onChange={(e) => abrir({ fonte: e.target.value, colunas: fontes.data!.find((f) => f.id === e.target.value)!.campos.slice(0, 6).map((c) => c.id) }, "tabela")} aria-label="Fonte">
          {fontes.data!.map((f) => (
            <option key={f.id} value={f.id}>{f.nome}</option>
          ))}
        </select>
        <div className="ml-auto flex gap-2">
          <Exportar dados={dadosExportar} />
          <Botao variante="secundario" onClick={() => setNomeSalvar(salvos.data?.find((s) => s.id === salvoId)?.nome ?? "")}>
            <Save className="size-4" aria-hidden /> Salvar
          </Botao>
        </div>
      </div>
      {nomeSalvar !== null && (
        <Cartao className="entrar flex flex-wrap items-end gap-3">
          <label className="flex min-w-[260px] flex-1 flex-col gap-1.5 text-sm font-medium">
            Nome do relatório
            <input autoFocus className={sel} value={nomeSalvar} onChange={(e) => setNomeSalvar(e.target.value)} placeholder="Ex.: Faturamento por mês" />
          </label>
          <Botao disabled={nomeSalvar.trim().length < 2} carregando={salvar.isPending} onClick={() => salvar.mutate(nomeSalvar.trim())}>
            {salvoId ? "Atualizar" : "Salvar"}
          </Botao>
          <Botao variante="fantasma" onClick={() => setNomeSalvar(null)}>Cancelar</Botao>
        </Cartao>
      )}

      {fonte.periodo && (
        <div className="flex flex-wrap items-center gap-2">
          {JANELAS.map(([v, n]) => (
            <button key={v} type="button" onClick={() => setJan(v)} className={cn("h-10 rounded-full border px-4 text-sm", jan === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700")}>{n}</button>
          ))}
          {jan === "personalizado" && (
            <span className="flex items-center gap-2 text-sm">
              <input type="date" className={sel} value={dataDe} onChange={(e) => setDataDe(e.target.value)} aria-label="De" />
              até
              <input type="date" className={sel} value={dataAte} onChange={(e) => setDataAte(e.target.value)} aria-label="Até" />
            </span>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <Cartao className="flex flex-col gap-5 self-start">
          <div>
            <div className="mb-2 text-sm font-semibold">Como ver</div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => mudar({ agrupar: [], medidas: [], colunas: fonte.campos.slice(0, 6).map((c) => c.id) })} className={cn("h-10 rounded-xl border text-sm", !agrupado ? "border-zinc-900 font-semibold" : "border-zinc-200 text-zinc-600")}>Lista</button>
              <button type="button" onClick={() => mudar({ agrupar: [{ campo: fonte.campos[0]!.id, ...(fonte.campos[0]!.tipo === "data" ? { grao: "dia" } : {}) }], medidas: [camposNum[0] ? { agregacao: "soma", campo: camposNum.at(-1)!.id } : { agregacao: "contar" }] })} className={cn("h-10 rounded-xl border text-sm", agrupado ? "border-zinc-900 font-semibold" : "border-zinc-200 text-zinc-600")}>Resumo</button>
            </div>
          </div>

          {!agrupado ? (
            <div>
              <div className="mb-2 text-sm font-semibold">Colunas</div>
              <div className="flex flex-wrap gap-1.5">
                {fonte.campos.map((c) => {
                  const on = (q.colunas ?? []).includes(c.id);
                  return (
                    <button key={c.id} type="button" onClick={() => mudar({ colunas: on ? q.colunas!.filter((x) => x !== c.id) : fonte.campos.map((x) => x.id).filter((x) => x === c.id || q.colunas!.includes(x)) })} className={cn("rounded-full border px-3 py-1.5 text-xs", on ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-600")}>{c.nome}</button>
                  );
                })}
              </div>
            </div>
          ) : (
            <>
              <div>
                <div className="mb-2 text-sm font-semibold">Agrupar por</div>
                <div className="flex flex-col gap-2">
                  {(q.agrupar ?? []).map((g, i) => {
                    const c = fonte.campos.find((x) => x.id === g.campo);
                    return (
                      <div key={i} className="flex gap-2">
                        <select className={cn(sel, "min-w-0 flex-1")} value={g.campo} onChange={(e) => mudar({ agrupar: q.agrupar!.map((x, j) => (j === i ? { campo: e.target.value, ...(fonte.campos.find((f) => f.id === e.target.value)?.tipo === "data" ? { grao: "dia" } : {}) } : x)) })} aria-label="Agrupar por">
                          {fonte.campos.filter((x) => x.tipo !== "dinheiro").map((x) => (
                            <option key={x.id} value={x.id}>{x.nome}</option>
                          ))}
                        </select>
                        {c?.tipo === "data" && (
                          <select className={sel} value={g.grao ?? "dia"} onChange={(e) => mudar({ agrupar: q.agrupar!.map((x, j) => (j === i ? { ...x, grao: e.target.value } : x)) })} aria-label="Por">
                            {GRAOS.map(([v, n]) => (
                              <option key={v} value={v}>por {n}</option>
                            ))}
                          </select>
                        )}
                        {q.agrupar!.length > 1 && (
                          <button type="button" aria-label="Tirar" onClick={() => mudar({ agrupar: q.agrupar!.filter((_, j) => j !== i) })} className="grid size-11 place-items-center rounded-xl text-zinc-400 hover:bg-zinc-100"><X className="size-4" /></button>
                        )}
                      </div>
                    );
                  })}
                  {(q.agrupar?.length ?? 0) < 2 && (
                    <button type="button" onClick={() => mudar({ agrupar: [...(q.agrupar ?? []), { campo: fonte.campos.find((x) => x.tipo === "texto")!.id }] })} className="flex w-fit items-center gap-1 text-sm text-zinc-600 hover:text-zinc-900"><Plus className="size-4" /> mais um</button>
                  )}
                </div>
              </div>
              <div>
                <div className="mb-2 text-sm font-semibold">Calcular</div>
                <div className="flex flex-col gap-2">
                  {(q.medidas ?? []).map((m, i) => (
                    <div key={i} className="flex gap-2">
                      <select className={sel} value={m.agregacao} onChange={(e) => mudar({ medidas: q.medidas!.map((x, j) => (j === i ? { agregacao: e.target.value, ...(e.target.value === "contar" ? {} : { campo: x.campo ?? camposNum[0]?.id }) } : x)) })} aria-label="Cálculo">
                        {AGG.map(([v, n]) => (
                          <option key={v} value={v}>{n}</option>
                        ))}
                      </select>
                      {m.agregacao !== "contar" && (
                        <select className={cn(sel, "min-w-0 flex-1")} value={m.campo ?? ""} onChange={(e) => mudar({ medidas: q.medidas!.map((x, j) => (j === i ? { ...x, campo: e.target.value } : x)) })} aria-label="Campo">
                          {(m.agregacao === "distintos" ? fonte.campos : camposNum).map((x) => (
                            <option key={x.id} value={x.id}>{x.nome}</option>
                          ))}
                        </select>
                      )}
                      {q.medidas!.length > 1 && (
                        <button type="button" aria-label="Tirar" onClick={() => mudar({ medidas: q.medidas!.filter((_, j) => j !== i) })} className="grid size-11 place-items-center rounded-xl text-zinc-400 hover:bg-zinc-100"><X className="size-4" /></button>
                      )}
                    </div>
                  ))}
                  {(q.medidas?.length ?? 0) < 4 && (
                    <button type="button" onClick={() => mudar({ medidas: [...(q.medidas ?? []), { agregacao: "contar" }] })} className="flex w-fit items-center gap-1 text-sm text-zinc-600 hover:text-zinc-900"><Plus className="size-4" /> mais um cálculo</button>
                  )}
                </div>
              </div>
            </>
          )}

          <div>
            <div className="mb-2 text-sm font-semibold">Filtros</div>
            <div className="flex flex-col gap-2">
              {(q.filtros ?? []).map((f, i) => {
                const c = fonte.campos.find((x) => x.id === f.campo) ?? fonte.campos[0]!;
                const ops = OPS[c.tipo];
                const semValor = f.op === "vazio" || f.op === "preenchido";
                const set = (p: Partial<typeof f>) => mudar({ filtros: q.filtros!.map((x, j) => (j === i ? { ...x, ...p } : x)) });
                return (
                  <div key={i} className="flex flex-col gap-2 rounded-xl bg-zinc-50 p-2">
                    <div className="flex gap-2">
                      <select className={cn(sel, "min-w-0 flex-1")} value={f.campo} onChange={(e) => set({ campo: e.target.value, op: OPS[fonte.campos.find((x) => x.id === e.target.value)!.tipo][0]![0], valor: "" })} aria-label="Campo do filtro">
                        {fonte.campos.map((x) => (
                          <option key={x.id} value={x.id}>{x.nome}</option>
                        ))}
                      </select>
                      <button type="button" aria-label="Tirar filtro" onClick={() => mudar({ filtros: q.filtros!.filter((_, j) => j !== i) })} className="grid size-11 place-items-center rounded-xl text-zinc-400 hover:bg-zinc-100"><X className="size-4" /></button>
                    </div>
                    <div className="flex gap-2">
                      <select className={sel} value={f.op} onChange={(e) => set({ op: e.target.value })} aria-label="Condição">
                        {ops.map(([v, n]) => (
                          <option key={v} value={v}>{n}</option>
                        ))}
                      </select>
                      {!semValor && <input className={cn(sel, "w-0 min-w-0 flex-1")} value={String(f.valor ?? "")} onChange={(e) => set({ valor: c.tipo === "texto" ? e.target.value : e.target.value.replace(",", ".") })} inputMode={c.tipo === "texto" ? "text" : "decimal"} aria-label="Valor" />}
                      {f.op === "entre" && <input className={cn(sel, "w-0 min-w-0 flex-1")} value={String(f.valor2 ?? "")} onChange={(e) => set({ valor2: e.target.value.replace(",", ".") })} inputMode="decimal" aria-label="Até" />}
                    </div>
                  </div>
                );
              })}
              <button type="button" onClick={() => mudar({ filtros: [...(q.filtros ?? []), { campo: fonte.campos.find((x) => x.tipo === "texto")!.id, op: "contem", valor: "" }] })} className="flex w-fit items-center gap-1 text-sm text-zinc-600 hover:text-zinc-900"><Plus className="size-4" /> filtro</button>
            </div>
          </div>
        </Cartao>

        <Cartao className="min-w-0">
          <div className="mb-4 flex flex-wrap gap-1.5">
            {VISUAIS.filter(([v]) => v === "tabela" || (agrupado && nDims > 0) || (v === "numero" && agrupado)).map(([v, I, n]) => (
              <button key={v} type="button" onClick={() => setVisual(v)} aria-pressed={visual === v} className={cn("flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm", visual === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-600")}>
                <I className="size-4" aria-hidden /> {n}
              </button>
            ))}
            {r && <span className="ml-auto self-center text-sm text-zinc-500">{r.total_linhas.toLocaleString("pt-BR")} linha(s){r.truncado ? `, mostrando ${r.linhas.length}` : ""}</span>}
          </div>
          {res.isError && <Aviso>{res.error instanceof ErroApi ? res.error.message : "Não deu para montar. Confira os filtros."}</Aviso>}
          {(res.isFetching || (!r && !res.isError)) && (
            <div className="flex flex-col gap-2">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="esqueleto h-8" style={{ width: `${95 - i * 9}%` }} />
              ))}
            </div>
          )}
          {r && !res.isFetching && (
            <div key={chaveDebounce + visual} className="entrar">
              {!r.linhas.length ? (
                <div className="py-10 text-center text-zinc-500">Nada encontrado com esses filtros e período.</div>
              ) : visual === "barras" && nDims ? (
                <GraficoBarras pontos={pontos.slice(0, 40)} formato={formato} />
              ) : visual === "linhas" && nDims ? (
                <GraficoLinhas pontos={pontos} formato={formato} />
              ) : visual === "pizza" && nDims ? (
                <GraficoPizza pontos={pontos} formato={formato} />
              ) : visual === "numero" && agrupado ? (
                <GraficoNumero rotulo={r.colunas[nDims]?.nome ?? "Total"} valor={typeof r.totais[nDims] === "number" ? (r.totais[nDims] as number) : null} formato={formato} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[14px]">
                    <thead>
                      <tr className="border-b border-zinc-200 text-left text-xs uppercase tracking-wide text-zinc-500">
                        {r.colunas.map((c, j) => (
                          <th key={j} className={cn("cursor-pointer select-none px-3 py-2 font-semibold hover:text-zinc-900", c.tipo !== "texto" && "text-right")} onClick={() => mudar({ ordenar: { coluna: j, desc: q.ordenar?.coluna === j ? !q.ordenar.desc : true } })}>
                            {c.nome}
                            {q.ordenar?.coluna === j ? (q.ordenar.desc ? " ↓" : " ↑") : ""}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {r.linhas.map((l, i) => (
                        <tr key={i} className="border-b border-zinc-100 last:border-0">
                          {l.map((v, j) => (
                            <td key={j} className={cn("px-3 py-2", r.colunas[j]!.tipo !== "texto" && "text-right tabular-nums")}>{fmtValor(v, r.colunas[j]!.tipo)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                    {r.totais.some((t) => t !== null) && (
                      <tfoot>
                        <tr className="border-t-2 border-zinc-200 font-semibold">
                          {r.totais.map((t, j) => (
                            <td key={j} className={cn("px-3 py-2", r.colunas[j]!.tipo !== "texto" && "text-right tabular-nums")}>{j === 0 && t === null ? "Total" : t === null ? "" : fmtValor(t, r.colunas[j]!.tipo)}</td>
                          ))}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </div>
          )}
        </Cartao>
      </div>
    </div>
  );
}
