import { useQuery } from "@tanstack/react-query";
import { CreditCard } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { Botao, cn } from "./base";
import { CobrancaNaTela, type Cobranca, type PedidoCobranca } from "./Pix";

const CHAVE = "caixai:maquininha";
const lerEscolha = () => {
  try {
    return localStorage.getItem(CHAVE);
  } catch {
    return null;
  }
};
const gravarEscolha = (v: string | null) => {
  try {
    if (v) localStorage.setItem(CHAVE, v);
    else localStorage.removeItem(CHAVE);
  } catch {
    /* navegador sem armazenamento: pergunta de novo da próxima vez */
  }
};

type Lista = { maquininhas: { point_id: string; nome: string }[]; padrao: string | null; deste_caixa: string | null };

/**
 * Cobra na Point certa. Caixa instalado com maquininha presa: vai direto. Aparelho que já escolheu: usa a dele.
 * Mais de uma maquininha e nenhuma escolhida: pergunta uma vez ("qual está com você?") e o aparelho lembra.
 */
export function CobrarNaPoint({ pedido, aoPago, aoVoltar }: { pedido: Omit<PedidoCobranca, "tipo">; aoPago: (c: Cobranca) => void; aoVoltar: () => void }) {
  const q = useQuery({ queryKey: ["maquininhas"], queryFn: () => api<Lista>("GET", "/v1/pagamentos/maquininhas"), staleTime: 60_000 });
  const salva = lerEscolha();
  const valida = q.data?.maquininhas.some((m) => m.point_id === salva) ? salva : null;
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const [lembrar, setLembrar] = useState(true);
  const [trocar, setTrocar] = useState(false);
  if (!q.data) return <div className="py-10 text-center text-sm text-zinc-500">Procurando as maquininhas…</div>;
  const automatica = q.data.deste_caixa ?? valida ?? (q.data.maquininhas.length <= 1 ? (q.data.maquininhas[0]?.point_id ?? q.data.padrao) : null);
  const alvo = escolhida ?? (trocar ? null : automatica);
  if (!alvo)
    return (
      <div className="flex flex-col gap-4">
        <div>
          <p className="text-lg font-semibold">Qual maquininha está com você?</p>
          <p className="text-sm text-zinc-500">O valor vai para a maquininha escolhida.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {q.data.maquininhas.map((m) => (
            <button
              key={m.point_id}
              type="button"
              onClick={() => (lembrar && gravarEscolha(m.point_id), setEscolhida(m.point_id))}
              className={cn("flex h-16 items-center gap-3 rounded-2xl border-2 px-4 text-left text-[16px] font-semibold transition-colors", m.point_id === salva ? "border-zinc-900" : "border-zinc-200 hover:border-zinc-300")}
            >
              <CreditCard className="size-5 shrink-0 text-zinc-500" aria-hidden /> {m.nome}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-zinc-600">
          <input type="checkbox" className="size-4 accent-zinc-900" checked={lembrar} onChange={(e) => setLembrar(e.target.checked)} /> Lembrar neste aparelho
        </label>
        <Botao variante="fantasma" onClick={aoVoltar}>
          Voltar
        </Botao>
      </div>
    );
  const nome = q.data.maquininhas.find((m) => m.point_id === alvo)?.nome;
  return (
    <div className="flex flex-col gap-2">
      {q.data.maquininhas.length > 1 && !q.data.deste_caixa && (
        <p className="text-center text-sm text-zinc-500">
          Maquininha: <span className="font-medium text-zinc-800">{nome ?? "da loja"}</span> ·{" "}
          <button type="button" className="underline underline-offset-4" onClick={() => (gravarEscolha(null), setEscolhida(null), setTrocar(true))}>
            trocar
          </button>
        </p>
      )}
      <CobrancaNaTela key={alvo} pedido={{ ...pedido, tipo: "point", point_id: alvo }} aoPago={aoPago} aoVoltar={aoVoltar} />
    </div>
  );
}
