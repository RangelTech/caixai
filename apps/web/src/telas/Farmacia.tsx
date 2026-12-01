/**
 * Farmácia (spec 73 §8.5) nas telas: seção "Medicamento" no cadastro (aparece quando o NCM é de medicamento) e a entrada
 * de estoque com lote e validade.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Pill } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, cn } from "../ui/base";
import { CampoDinheiro, reais } from "../ui/numeros";
import { BuscaProduto } from "./Composicao";

interface DadosFarmacia {
  registro_ms: string | null;
  pmc: number | null;
  tarja: string;
  retem_receita: boolean;
  lista_344: string | null;
  controla_lote: boolean;
  principio_ativo: string | null;
}

const TARJAS: [string, string][] = [
  ["sem", "Sem tarja (MIP)"],
  ["vermelha", "Vermelha"],
  ["vermelha_retencao", "Vermelha, retém receita"],
  ["preta", "Preta"],
];
const LISTAS: [string, string][] = [
  ["", "Não é controlado"],
  ["ANTIMICROBIANO", "Antibiótico (RDC 471)"],
  ["C1", "C1 · controle especial"],
  ["C5", "C5 · anabolizante"],
  ["B1", "B1 · psicotrópico"],
  ["B2", "B2 · anorexígeno"],
  ["A1", "A1 · entorpecente"],
  ["A2", "A2"],
  ["A3", "A3 · psicotrópico"],
  ["C2", "C2 · retinoide"],
  ["C3", "C3 · imunossupressor"],
  ["C4", "C4 · antirretroviral"],
];

export function FarmaciaProduto({ produtoId, ncm, preco }: { produtoId: string; ncm: string; preco: number }) {
  const qc = useQueryClient();
  const dados = useQuery({ queryKey: ["farmacia", produtoId], queryFn: () => api<DadosFarmacia | null>("GET", `/v1/produtos/${produtoId}/farmacia`) });
  const [aberto, setAberto] = useState(false);
  const [ed, setEd] = useState<DadosFarmacia | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro" | "info"; texto: string } | null>(null);
  const salvar = useMutation({
    mutationFn: (d: DadosFarmacia) => api<{ aviso: string | null }>("PUT", `/v1/produtos/${produtoId}/farmacia`, { ...d, lista_344: d.lista_344 || null, registro_ms: d.registro_ms || null }),
    onSuccess: (r) => (setEd(null), setMsg(r.aviso ? { tipo: "info", texto: r.aviso } : { tipo: "ok", texto: "Dados do medicamento salvos." }), void qc.invalidateQueries({ queryKey: ["farmacia", produtoId] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  // só aparece para medicamento (NCM do capítulo 30) ou para quem já tem os dados
  if (!ncm.replace(/\D/g, "").startsWith("30") && !dados.data) return null;
  const d: DadosFarmacia = ed ?? dados.data ?? { registro_ms: "", pmc: null, tarja: "sem", retem_receita: false, lista_344: null, controla_lote: true, principio_ativo: "" };
  const mudar = (x: Partial<DadosFarmacia>) => setEd({ ...d, ...x });
  const chip = (ativo: boolean) => cn("h-9 rounded-full border px-3.5 text-sm transition", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-700 hover:border-zinc-300");
  return (
    <div className="rounded-2xl border border-zinc-200 bg-white">
      <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto} className="flex w-full items-center gap-3 px-6 py-4 text-left">
        <Pill className="size-5 text-zinc-500" aria-hidden />
        <span className="flex-1">
          <span className="block font-semibold">Medicamento</span>
          <span className="block text-sm text-zinc-500">{dados.data ? `${dados.data.lista_344 ? `Controlado (${dados.data.lista_344})` : "Não controlado"} · ${dados.data.controla_lote ? "controla lote" : "sem lote"}${dados.data.pmc ? ` · PMC ${reais(dados.data.pmc)}` : ""}` : "Registro na ANVISA, PMC, tarja, receita e lote."}</span>
        </span>
        <ChevronDown className={cn("size-5 text-zinc-400 transition", aberto && "rotate-180")} aria-hidden />
      </button>
      {aberto && (
        <div className="flex flex-col gap-5 border-t border-zinc-100 px-6 py-5">
          {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo rotulo="Registro na ANVISA (13 números)" inputMode="numeric" value={d.registro_ms ?? ""} onChange={(e) => mudar({ registro_ms: e.target.value })} />
            <Campo rotulo="Princípio ativo" value={d.principio_ativo ?? ""} onChange={(e) => mudar({ principio_ativo: e.target.value })} />
          </div>
          <CampoDinheiro rotulo="PMC (preço máximo ao consumidor, tabela CMED)" valor={d.pmc} aoMudar={(v) => mudar({ pmc: v })} ajuda={d.pmc && preco > d.pmc ? `O preço de venda (${reais(preco)}) está acima do PMC.` : "O sistema avisa se o preço passar do máximo."} />
          <div>
            <div className="mb-2 text-sm font-medium text-zinc-700">Tarja</div>
            <div className="flex flex-wrap gap-2">
              {TARJAS.map(([v, n]) => (
                <button key={v} type="button" onClick={() => mudar({ tarja: v, ...(v === "vermelha_retencao" ? { retem_receita: true } : {}) })} className={chip(d.tarja === v)}>
                  {n}
                </button>
              ))}
            </div>
          </div>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
            Controle especial (Portaria 344 / antibiótico)
            <select value={d.lista_344 ?? ""} onChange={(e) => mudar({ lista_344: e.target.value || null })} className="h-12 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]">
              {LISTAS.map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
            <span className="text-xs font-normal text-zinc-500">Controlado sempre retém receita e controla lote; entra no livro de controlados (SNGPC).</span>
          </label>
          <div className="flex flex-wrap gap-6 text-[15px]">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-5 accent-zinc-900" checked={d.retem_receita || !!d.lista_344} disabled={!!d.lista_344} onChange={(e) => mudar({ retem_receita: e.target.checked })} /> Retém receita no caixa
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-5 accent-zinc-900" checked={d.controla_lote || !!d.lista_344} disabled={!!d.lista_344} onChange={(e) => mudar({ controla_lote: e.target.checked })} /> Controla lote e validade
            </label>
          </div>
          <div className="flex justify-end">
            <Botao disabled={!ed} carregando={salvar.isPending} onClick={() => (setMsg(null), salvar.mutate(d))}>
              Salvar medicamento
            </Botao>
          </div>
        </div>
      )}
    </div>
  );
}

/** Entrada de estoque com lote e validade (medicamento, alimento). A nota do distribuidor (XML) já traz isso sozinha. */
export function EntradaLote({ aoFechar }: { aoFechar: () => void }) {
  const qc = useQueryClient();
  const [produto, setProduto] = useState<{ id: string; descricao: string; unidade: string } | null>(null);
  const [lote, setLote] = useState("");
  const [validade, setValidade] = useState("");
  const [qtd, setQtd] = useState("");
  const [custo, setCusto] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const lotes = useQuery({ queryKey: ["lotes", produto?.id], queryFn: () => api<{ lote: string; validade: string; saldo: number; dias: number }[]>("GET", `/v1/estoque/lotes?produto_id=${produto!.id}`), enabled: !!produto });
  const quantidade = Math.round(Number(qtd.replace(",", ".")) * 1000) || 0;
  const enviar = useMutation({
    mutationFn: () => api("POST", "/v1/estoque/lotes/entrada", { produto_id: produto!.id, lote: lote.trim(), validade, quantidade, ...(custo != null ? { custo_unitario: custo } : {}) }),
    onSuccess: () => (setMsg({ tipo: "ok", texto: `Lote ${lote} lançado.` }), setLote(""), setQtd(""), setValidade(""), void qc.invalidateQueries({ queryKey: ["lotes", produto?.id] }), void qc.invalidateQueries({ queryKey: ["estoque"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível lançar." }),
  });
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-950/50 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="Entrada com lote">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 rounded-3xl bg-white p-6 sm:p-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">Entrada com lote e validade</h2>
            <p className="text-sm text-zinc-500">A venda sai do lote que vence primeiro e o caixa não deixa vender lote vencido.</p>
          </div>
          <Botao variante="secundario" onClick={aoFechar}>
            Fechar
          </Botao>
        </div>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        {produto ? (
          <div className="flex h-11 items-center justify-between rounded-xl border border-zinc-900 px-4">
            <span className="truncate font-medium">{produto.descricao}</span>
            <button type="button" onClick={() => setProduto(null)} className="text-sm text-zinc-500 underline">
              trocar
            </button>
          </div>
        ) : (
          <BuscaProduto excluir={[]} placeholder="Produto (nome ou código)" aoEscolher={(p) => setProduto(p)} />
        )}
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Lote" value={lote} onChange={(e) => setLote(e.target.value.toUpperCase())} />
          <Campo rotulo="Validade" type="date" value={validade} onChange={(e) => setValidade(e.target.value)} />
          <Campo rotulo={`Quantidade${produto ? ` (${produto.unidade.toLowerCase()})` : ""}`} inputMode="decimal" value={qtd} onChange={(e) => setQtd(e.target.value)} />
          <CampoDinheiro rotulo="Custo unitário (opcional)" valor={custo} aoMudar={setCusto} />
        </div>
        <Botao disabled={!produto || !lote.trim() || !validade || !quantidade} carregando={enviar.isPending} onClick={() => (setMsg(null), enviar.mutate())}>
          Lançar entrada
        </Botao>
        {produto && (lotes.data ?? []).length > 0 && (
          <div className="flex flex-col gap-1.5 border-t border-zinc-100 pt-4 text-sm">
            <div className="font-semibold">Lotes deste produto</div>
            {lotes.data!.map((l) => (
              <div key={l.lote} className="flex justify-between gap-3">
                <span>
                  {l.lote} · vence {l.validade.split("-").reverse().join("/")}
                </span>
                <span className={cn("tabular-nums", l.dias < 0 ? "font-semibold text-red-700" : l.dias <= 30 ? "text-amber-700" : "text-zinc-600")}>
                  {(l.saldo / 1000).toLocaleString("pt-BR")} {l.dias < 0 ? "· vencido" : `· ${l.dias} dias`}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
