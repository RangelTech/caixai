import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, ScanBarcode } from "lucide-react";
import { useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { Modal } from "../pdv/modais";
import { Aviso, Botao, cn } from "./base";
import { BotaoCamera } from "./LerCodigo";

type Item = { produto_id: string; descricao: string; unidade: string; quantidade: number; codigos: string[] };
const un = (m: number) => (m / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 });

/** Bipe curto: acerto agudo, erro grave (o separador não precisa olhar a tela a cada leitura). */
function bip(ok: boolean) {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    o.frequency.value = ok ? 1200 : 220;
    o.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + (ok ? 0.08 : 0.35));
  } catch {
    /* sem áudio: segue */
  }
}

/**
 * Conferência da expedição (spec 99 §4.3): lê o código de barras de cada volume (leitor de mão ou câmera do celular) e só
 * libera quando bate item a item. Produto de fora do pedido ou a mais apita e aparece em vermelho. Item sem código de
 * barras conta com o botão "+1".
 */
export function ConferirPedido({ pedidoId, aoConferido }: { pedidoId: string; aoConferido: () => void }) {
  const [aberto, setAberto] = useState(false);
  const q = useQuery({ queryKey: ["pedido-conferencia", pedidoId], queryFn: () => api<{ itens: Item[]; conferido_em: number | null }>("GET", `/v1/pedidos/${pedidoId}/conferencia`), enabled: aberto });
  const [lido, setLido] = useState<Record<string, number>>({});
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [codigo, setCodigo] = useState("");
  const campo = useRef<HTMLInputElement>(null);
  const itens = q.data?.itens ?? [];
  const completo = itens.length > 0 && itens.every((i) => (lido[i.produto_id] ?? 0) === i.quantidade);
  const confirmar = useMutation({
    mutationFn: () => api("POST", `/v1/pedidos/${pedidoId}/conferencia`, { itens: itens.map((i) => ({ produto_id: i.produto_id, quantidade: lido[i.produto_id] ?? 0 })) }),
    onSuccess: () => (setAberto(false), aoConferido()),
  });
  function somar(produtoId: string, passo = 1000) {
    const it = itens.find((i) => i.produto_id === produtoId)!;
    const n = (lido[produtoId] ?? 0) + passo;
    if (n > it.quantidade) {
      bip(false);
      setAviso({ ok: false, texto: `${it.descricao}: já tem ${un(it.quantidade)}. Esse volume está sobrando.` });
      return;
    }
    bip(true);
    setLido({ ...lido, [produtoId]: n });
    setAviso({ ok: true, texto: `${it.descricao}: ${un(n)} de ${un(it.quantidade)}` });
  }
  function ler(c: string) {
    const cod = c.trim();
    if (!cod) return;
    const it = itens.find((i) => i.codigos.includes(cod));
    if (!it) {
      bip(false);
      setAviso({ ok: false, texto: `O código ${cod} não é de nenhum produto deste pedido. Separe esse volume.` });
    } else somar(it.produto_id);
    setCodigo("");
    campo.current?.focus();
  }
  return (
    <>
      <Botao tamanho="lg" variante="secundario" onClick={() => (setLido({}), setAviso(null), confirmar.reset(), setAberto(true))}>
        <ScanBarcode className="size-5" aria-hidden /> Conferir com o leitor
      </Botao>
      {aberto && (
        <Modal titulo="Conferir o pedido" aoFechar={() => setAberto(false)} largura="lg">
          <div className="flex flex-col gap-4 text-sm">
            <div className="flex gap-2">
              <input
                ref={campo}
                autoFocus
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), ler(codigo))}
                placeholder="Passe o leitor em cada volume"
                aria-label="Código lido"
                className="h-14 min-w-0 flex-1 rounded-xl border border-zinc-300 px-4 text-lg"
              />
              <BotaoCamera aoLer={ler} titulo="Aponte para o código do volume" />
            </div>
            {aviso && <div className={cn("rounded-xl p-3 font-medium", aviso.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800")}>{aviso.texto}</div>}
            <ul className="flex flex-col gap-2">
              {itens.map((i) => {
                const n = lido[i.produto_id] ?? 0;
                const ok = n === i.quantidade;
                return (
                  <li key={i.produto_id} className={cn("flex items-center justify-between gap-3 rounded-2xl border p-3", ok ? "border-emerald-300 bg-emerald-50" : "border-zinc-200")}>
                    <div className="min-w-0">
                      <p className="font-medium text-zinc-900">{i.descricao}</p>
                      {!i.codigos.length && <p className="text-xs text-zinc-500">Sem código de barras: conte e toque em +1</p>}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className={cn("font-semibold tabular-nums", ok ? "text-emerald-700" : "text-zinc-900")}>
                        {un(n)} / {un(i.quantidade)}
                      </span>
                      {ok ? <CheckCircle2 className="size-6 text-emerald-600" aria-hidden /> : <Botao variante="secundario" onClick={() => somar(i.produto_id, i.unidade === "KG" ? i.quantidade - n : 1000)}>+1</Botao>}
                    </div>
                  </li>
                );
              })}
            </ul>
            {confirmar.error && <Aviso>{confirmar.error instanceof ErroApi ? confirmar.error.message : "Não deu certo."}</Aviso>}
            <Botao tamanho="lg" disabled={!completo} carregando={confirmar.isPending} onClick={() => confirmar.mutate()}>
              {completo ? "Conferido: liberar o pedido" : "Faltam volumes"}
            </Botao>
          </div>
        </Modal>
      )}
    </>
  );
}
