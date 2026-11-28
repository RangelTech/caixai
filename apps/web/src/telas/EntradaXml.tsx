import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Selo, cn } from "../ui/base";
import { CampoDinheiro, reais, useAtrasado } from "../ui/numeros";
import { TelaCheia } from "../ui/painel";

interface ItemConferencia {
  n: number;
  codigo: string;
  ean: string | null;
  descricao: string;
  unidade: string;
  quantidade: number;
  total: number;
  produto: { id: string; descricao: string; unidade: string; custo: number | null; preco: number } | null;
  fator: number;
  como: "lembrado" | "codigo_barras" | null;
}
interface Conferencia {
  id: string;
  numero: number;
  emissao: string;
  total: number;
  fornecedor: { nome: string; novo?: boolean };
  duplicatas: { numero: string; vencimento: string; valor: number }[];
  itens: ItemConferencia[];
}
type Escolha = { modo: "produto"; produto: { id: string; descricao: string; unidade: string } } | { modo: "novo"; descricao: string; preco: number | null } | { modo: "ignorar" } | null;

/** Quantidade do fornecedor (milésimos) vezes o fator ("12" = 12 unidades em 1): texto do que entra no estoque. */
export function textoEntrada(quantidade: number, fator: number, unidade: string): string {
  const q = Math.round((quantidade * fator) / 1000) / 1000;
  return `${q.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ${unidade}`;
}

/** "12" → 12000 milésimos; vazio/inválido → 1000. */
export function lerFator(t: string): number {
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : 1000;
}

function lerArquivo(f: File): Promise<string> {
  return new Promise((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => falha(r.error);
    r.readAsText(f, "utf-8");
  });
}

function BuscaProduto({ aoEscolher }: { aoEscolher: (p: { id: string; descricao: string; unidade: string }) => void }) {
  const [q, setQ] = useState("");
  const termo = useAtrasado(q);
  const r = useQuery({ queryKey: ["busca-produto-entrada", termo], queryFn: () => api<{ id: string; descricao: string; unidade: string; codigo: string }[]>("GET", `/v1/produtos?limite=8&q=${encodeURIComponent(termo)}`), enabled: termo.length >= 2 });
  return (
    <div className="flex flex-col gap-2">
      <Campo rotulo="Buscar produto" autoFocus placeholder="Nome ou código" value={q} onChange={(e) => setQ(e.target.value)} />
      {(r.data ?? []).map((p) => (
        <button key={p.id} onClick={() => aoEscolher(p)} className="rounded-xl border border-zinc-200 px-3 py-2 text-left text-sm hover:border-zinc-400">
          {p.descricao} <span className="text-zinc-400">· {p.codigo}</span>
        </button>
      ))}
    </div>
  );
}

export function EntradaXml({ aberto, aoFechar }: { aberto: boolean; aoFechar: () => void }) {
  const qc = useQueryClient();
  const [conf, setConf] = useState<Conferencia | null>(null);
  const [escolhas, setEscolhas] = useState<Record<number, Escolha>>({});
  const [fatores, setFatores] = useState<Record<number, string>>({});
  const [buscando, setBuscando] = useState<number | null>(null);
  const [contas, setContas] = useState<"duplicatas" | "nenhuma">("duplicatas");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);

  const fechar = () => {
    setConf(null);
    setEscolhas({});
    setFatores({});
    setMsg(null);
    aoFechar();
  };

  const importar = useMutation({
    mutationFn: async (f: File) => api<Conferencia>("POST", "/v1/entradas/xml", { xml: await lerArquivo(f) }),
    onSuccess: (c) => {
      setConf(c);
      setEscolhas(Object.fromEntries(c.itens.map((i) => [i.n, i.produto ? { modo: "produto", produto: i.produto } : null])));
      setFatores(Object.fromEntries(c.itens.map((i) => [i.n, String(i.fator / 1000).replace(".", ",")])));
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não consegui ler o arquivo." }),
  });

  const lancar = useMutation({
    mutationFn: () =>
      api<{ itens_lancados: number; contas_a_pagar: number }>("POST", `/v1/entradas/${conf!.id}/lancar`, {
        contas,
        itens: conf!.itens.map((i) => {
          const e = escolhas[i.n];
          const fator = lerFator(fatores[i.n] ?? "1");
          if (e?.modo === "produto") return { n: i.n, produto_id: e.produto.id, fator };
          if (e?.modo === "novo") return { n: i.n, novo: { descricao: e.descricao, preco: e.preco ?? 0, unidade: "UN" }, fator };
          return { n: i.n, ignorar: true };
        }),
      }),
    onSuccess: (r) => {
      setMsg({ tipo: "ok", texto: `Entrada lançada: ${r.itens_lancados} item(ns) no estoque${r.contas_a_pagar ? ` e ${r.contas_a_pagar} conta(s) a pagar` : ""}.` });
      setConf(null);
      void qc.invalidateQueries({ queryKey: ["estoque"] });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível lançar." }),
  });

  const pendentes = conf ? conf.itens.filter((i) => !escolhas[i.n]).length : 0;
  if (!aberto) return null;

  return (
    <TelaCheia
      titulo={conf ? `NF-e ${conf.numero} · ${conf.fornecedor.nome}` : "Entrada pelo XML da nota"}
      subtitulo={conf ? `Emitida em ${conf.emissao.slice(0, 10).split("-").reverse().join("/")} · ${conf.itens.length} item(ns)` : "Estoque, custo e contas a pagar de uma vez"}
      aoFechar={fechar}
      acoes={
        conf ? (
          <Botao carregando={lancar.isPending} disabled={pendentes > 0} onClick={() => (setMsg(null), lancar.mutate())}>
            {pendentes ? `Falta escolher ${pendentes}` : "Lançar entrada"}
          </Botao>
        ) : undefined
      }
    >
      <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:px-8">
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        {!conf && (
          <label className="flex h-56 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-zinc-300 bg-white text-center text-sm text-zinc-600 hover:border-zinc-400">
            <input type="file" accept=".xml,text/xml" className="hidden" onChange={(e) => e.target.files?.[0] && (setMsg(null), importar.mutate(e.target.files[0]))} />
            <span className="text-lg font-semibold text-zinc-900">{importar.isPending ? "Lendo a nota…" : "Escolher o XML da NF-e"}</span>
            <span className="max-w-md">O arquivo que o fornecedor manda por e-mail. O fornecedor é cadastrado pelo CNPJ; os produtos que você já ligou antes vêm marcados, com a conversão (caixa → unidade) lembrada.</span>
          </label>
        )}
        {conf && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-zinc-200 bg-white p-4">
                <div className="text-sm text-zinc-500">Fornecedor</div>
                <div className="truncate font-semibold">{conf.fornecedor.nome}</div>
                {conf.fornecedor.novo && <div className="text-xs text-emerald-700">cadastrado agora pelo CNPJ</div>}
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-4">
                <div className="text-sm text-zinc-500">Total da nota</div>
                <div className="text-xl font-bold tabular-nums">{reais(conf.total)}</div>
              </div>
              <div className={cn("rounded-2xl border p-4", pendentes ? "border-amber-300 bg-amber-50" : "border-emerald-200 bg-emerald-50")}>
                <div className="text-sm text-zinc-600">Itens</div>
                <div className="text-xl font-bold">{pendentes ? `${pendentes} para ligar` : "todos ligados"}</div>
              </div>
            </div>
            {conf.itens.map((i) => {
              const e = escolhas[i.n];
              const fator = lerFator(fatores[i.n] ?? "1");
              const unidadeNossa = e?.modo === "produto" ? e.produto.unidade : "UN";
              const qtdNossa = (i.quantidade * fator) / 1000 / 1000;
              return (
                <div key={i.n} className={cn("grid gap-4 rounded-2xl border bg-white p-5 md:grid-cols-2", e ? "border-zinc-200" : "border-amber-300")}>
                  <div className="min-w-0">
                    <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">Na nota do fornecedor</div>
                    <div className="text-[15px] font-medium">{i.descricao}</div>
                    <div className="text-sm text-zinc-500">
                      {(i.quantidade / 1000).toLocaleString("pt-BR")} {i.unidade} · {reais(i.total)}
                      {i.ean ? ` · EAN ${i.ean}` : ""} · cód. {i.codigo}
                    </div>
                  </div>
                  <div className="flex min-w-0 flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">No seu estoque</div>
                      {i.como && e?.modo === "produto" && <Selo tom="marca">{i.como === "lembrado" ? "Já conhecido" : "Pelo código de barras"}</Selo>}
                    </div>
                    {e?.modo === "produto" && (
                      <div className="flex items-center justify-between gap-3 rounded-xl bg-zinc-50 px-3 py-2 text-sm">
                        <span className="truncate font-medium">{e.produto.descricao}</span>
                        <button className="shrink-0 font-medium text-zinc-600 hover:text-zinc-900" onClick={() => setEscolhas({ ...escolhas, [i.n]: null })}>
                          Trocar
                        </button>
                      </div>
                    )}
                    {e?.modo === "novo" && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Campo rotulo="Nome do produto" value={e.descricao} onChange={(x) => setEscolhas({ ...escolhas, [i.n]: { ...e, descricao: x.target.value } })} />
                        <CampoDinheiro rotulo="Preço de venda" valor={e.preco} aoMudar={(v) => setEscolhas({ ...escolhas, [i.n]: { ...e, preco: v } })} />
                      </div>
                    )}
                    {e?.modo === "ignorar" && <div className="text-sm text-zinc-500">Não entra no estoque (ex.: material de uso e consumo).</div>}
                    {!e &&
                      (buscando === i.n ? (
                        <BuscaProduto aoEscolher={(p) => (setEscolhas({ ...escolhas, [i.n]: { modo: "produto", produto: p } }), setBuscando(null))} />
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <Botao variante="secundario" onClick={() => setBuscando(i.n)}>
                            Ligar a um produto meu
                          </Botao>
                          <Botao variante="secundario" onClick={() => setEscolhas({ ...escolhas, [i.n]: { modo: "novo", descricao: i.descricao, preco: null } })}>
                            Cadastrar novo
                          </Botao>
                          <Botao variante="fantasma" onClick={() => setEscolhas({ ...escolhas, [i.n]: { modo: "ignorar" } })}>
                            Não entra no estoque
                          </Botao>
                        </div>
                      ))}
                    {e && e.modo !== "ignorar" && (
                      <div className="flex flex-col gap-2 rounded-xl bg-zinc-50 p-3">
                        <span className="text-sm text-zinc-700">
                          Cada <b>{i.unidade}</b> do fornecedor vira quantos {unidadeNossa}?
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          {["1", "6", "12", "24"].map((f) => (
                            <button key={f} type="button" aria-pressed={(fatores[i.n] ?? "1") === f} onClick={() => setFatores({ ...fatores, [i.n]: f })} className={cn("h-10 min-w-10 rounded-xl border px-3 text-sm font-medium", (fatores[i.n] ?? "1") === f ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}>
                              {f}
                            </button>
                          ))}
                          <input
                            aria-label={`Unidades em 1 ${i.unidade}`}
                            inputMode="decimal"
                            value={fatores[i.n] ?? "1"}
                            onChange={(x) => setFatores({ ...fatores, [i.n]: x.target.value })}
                            className="h-10 w-20 rounded-xl border border-zinc-200 bg-white px-2 text-center tabular-nums focus:border-zinc-400 focus:outline-none"
                          />
                        </div>
                        <span className="text-sm font-medium tabular-nums">
                          Entra {textoEntrada(i.quantidade, fator, unidadeNossa)}
                          {qtdNossa > 0 ? ` · custo ${reais(Math.round(i.total / qtdNossa))} por ${unidadeNossa.toLowerCase()}` : ""}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div className="flex flex-col gap-2 rounded-2xl border border-zinc-200 bg-white p-5">
              <div className="font-semibold">Contas a pagar</div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["duplicatas", conf.duplicatas.length ? `Gerar ${conf.duplicatas.length} parcela(s) da nota` : "Gerar uma conta"],
                    ["nenhuma", "Já está paga"],
                  ] as const
                ).map(([v, n]) => (
                  <button key={v} onClick={() => setContas(v)} className={cn("h-11 rounded-xl border px-4 text-sm font-medium", contas === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700")}>
                    {n}
                  </button>
                ))}
              </div>
              {contas === "duplicatas" && conf.duplicatas.length > 0 && <div className="text-sm text-zinc-500">{conf.duplicatas.map((d) => `${d.vencimento.split("-").reverse().join("/")} ${reais(d.valor)}`).join(" · ")}</div>}
            </div>
          </>
        )}
      </div>
    </TelaCheia>
  );
}
