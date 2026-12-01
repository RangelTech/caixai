/**
 * Emitir CT-e (spec 73 §8.6): a transportadora informa quem mandou, quem recebe, as NF-e da carga, o frete e o peso.
 * O CFOP, o ICMS (Simples ou 12%/17%) e o percurso saem dos cadastros. Cancelar fica no detalhe da nota.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Truck, X } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, cn } from "../ui/base";
import { CampoDinheiro, useAtrasado } from "../ui/numeros";

function EscolherCliente({ rotulo, valor, aoEscolher }: { rotulo: string; valor: { id: string; nome: string } | null; aoEscolher: (c: { id: string; nome: string } | null) => void }) {
  const [q, setQ] = useState("");
  const termo = useAtrasado(q);
  const r = useQuery({ queryKey: ["cte-cli", termo], queryFn: () => api<{ id: string; nome: string }[]>("GET", `/v1/clientes?limite=6&q=${encodeURIComponent(termo)}`), enabled: termo.length >= 2 });
  if (valor)
    return (
      <div>
        <div className="mb-1.5 text-sm font-medium text-zinc-800">{rotulo}</div>
        <div className="flex h-12 items-center justify-between rounded-xl border border-zinc-900 px-4">
          <span className="truncate font-medium">{valor.nome}</span>
          <button type="button" onClick={() => aoEscolher(null)} className="text-sm text-zinc-500 underline">
            trocar
          </button>
        </div>
      </div>
    );
  return (
    <div className="relative">
      <Campo rotulo={rotulo} placeholder="Nome ou CNPJ (do cadastro de clientes)" value={q} onChange={(e) => setQ(e.target.value)} />
      {(r.data ?? []).length > 0 && (
        <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-xl border border-zinc-200 bg-white p-1 shadow-xl">
          {r.data!.map((c) => (
            <button key={c.id} type="button" onClick={() => (aoEscolher(c), setQ(""))} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-50">
              {c.nome}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function EmitirCte({ aoFechar }: { aoFechar: (feito?: string) => void }) {
  const qc = useQueryClient();
  const [rem, setRem] = useState<{ id: string; nome: string } | null>(null);
  const [dest, setDest] = useState<{ id: string; nome: string } | null>(null);
  const [tomador, setTomador] = useState<"remetente" | "destinatario">("remetente");
  const [chaves, setChaves] = useState("");
  const [frete, setFrete] = useState<number | null>(null);
  const [pedagio, setPedagio] = useState<number | null>(null);
  const [valorCarga, setValorCarga] = useState<number | null>(null);
  const [produto, setProduto] = useState("");
  const [peso, setPeso] = useState("");
  const [volumes, setVolumes] = useState("");
  const [rntrc, setRntrc] = useState("");
  const [obs, setObs] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const lista = chaves.split(/[\s,;]+/).map((x) => x.replace(/\D/g, "")).filter(Boolean);
  const total = (frete ?? 0) + (pedagio ?? 0);
  const emitir = useMutation({
    mutationFn: () =>
      api<{ numero: number }>("POST", "/v1/cte", {
        remetente_id: rem!.id,
        destinatario_id: dest!.id,
        tomador,
        chaves_nfe: lista,
        valor_frete: total,
        componentes: [{ nome: "Frete peso", valor: frete ?? 0 }, ...(pedagio ? [{ nome: "Pedágio", valor: pedagio }] : [])],
        carga: { valor: valorCarga, produto: produto.trim(), peso_kg: Number(peso.replace(",", ".")), ...(Number(volumes) > 0 ? { volumes: Number(volumes) } : {}) },
        ...(rntrc.trim() ? { rntrc: rntrc.trim() } : {}),
        ...(obs.trim() ? { observacao: obs.trim() } : {}),
      }),
    onSuccess: (r) => (void qc.invalidateQueries({ queryKey: ["notas"] }), aoFechar(`CT-e ${r.numero} autorizado.`)),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível emitir."),
  });
  const ok = rem && dest && lista.length && lista.every((c) => c.length === 44) && frete && valorCarga && produto.trim().length >= 2 && Number(peso.replace(",", ".")) > 0;
  const chip = (ativo: boolean) => cn("h-10 rounded-full border px-4 text-sm transition", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-700 hover:border-zinc-300");
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-950/50 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="Emitir CT-e">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 rounded-3xl bg-white p-6 sm:p-8">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-xl font-bold">
            <Truck className="size-5" aria-hidden /> Emitir CT-e
          </h2>
          <button type="button" aria-label="Fechar" onClick={() => aoFechar()} className="grid size-10 place-items-center rounded-xl hover:bg-zinc-100">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <p className="-mt-2 text-sm text-zinc-500">Conhecimento de transporte rodoviário. Remetente e destinatário vêm do cadastro de clientes (com endereço e município). O percurso, o CFOP e o ICMS saem sozinhos.</p>
        {erro && <Aviso>{erro}</Aviso>}
        <div className="grid gap-4 sm:grid-cols-2">
          <EscolherCliente rotulo="Remetente (quem envia)" valor={rem} aoEscolher={setRem} />
          <EscolherCliente rotulo="Destinatário (quem recebe)" valor={dest} aoEscolher={setDest} />
        </div>
        <div>
          <div className="mb-2 text-sm font-medium text-zinc-700">Quem paga o frete</div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setTomador("remetente")} className={chip(tomador === "remetente")}>
              Remetente (CIF)
            </button>
            <button type="button" onClick={() => setTomador("destinatario")} className={chip(tomador === "destinatario")}>
              Destinatário (FOB)
            </button>
          </div>
        </div>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
          Chaves das NF-e da carga
          <textarea value={chaves} onChange={(e) => setChaves(e.target.value)} rows={3} placeholder="Cole ou bipe as chaves de 44 números (uma por linha)" className="rounded-xl border border-zinc-200 px-4 py-3 font-mono text-sm outline-none focus:border-zinc-400" />
          <span className="text-xs font-normal text-zinc-500">{lista.length ? `${lista.length} chave(s)${lista.some((c) => c.length !== 44) ? " · alguma não tem 44 números" : ""}` : "Bipe o código de barras do DANFE."}</span>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <CampoDinheiro rotulo="Frete" valor={frete} aoMudar={setFrete} />
          <CampoDinheiro rotulo="Pedágio (opcional)" valor={pedagio} aoMudar={setPedagio} />
          <CampoDinheiro rotulo="Valor da mercadoria" valor={valorCarga} aoMudar={setValorCarga} />
          <Campo rotulo="Produto predominante" placeholder="Alimentos, bebidas, móveis..." value={produto} onChange={(e) => setProduto(e.target.value)} />
          <Campo rotulo="Peso bruto (kg)" inputMode="decimal" value={peso} onChange={(e) => setPeso(e.target.value)} />
          <Campo rotulo="Volumes (opcional)" inputMode="numeric" value={volumes} onChange={(e) => setVolumes(e.target.value.replace(/\D/g, ""))} />
          <Campo rotulo="RNTRC (só na primeira vez)" inputMode="numeric" maxLength={8} value={rntrc} onChange={(e) => setRntrc(e.target.value.replace(/\D/g, ""))} ajuda="Registro da transportadora na ANTT; fica salvo." />
          <Campo rotulo="Observação (opcional)" value={obs} onChange={(e) => setObs(e.target.value)} />
        </div>
        <Botao disabled={!ok} carregando={emitir.isPending} onClick={() => (setErro(null), emitir.mutate())}>
          Emitir CT-e de {(total / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
        </Botao>
      </div>
    </div>
  );
}
