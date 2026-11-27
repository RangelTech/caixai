import { useMutation } from "@tanstack/react-query";
import { Printer, RefreshCw } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { api, ErroApi } from "../api";
import { cn } from "../ui/base";
import type { MesaResumo } from "./Garcom";

/** Endereço que o QR abre: o cardápio da mesa nesta mesma instalação. */
export function urlDaMesa(token: string, origem = typeof window !== "undefined" ? window.location.origin + window.location.pathname : ""): string {
  return `${origem.replace(/\/$/, "")}/#/m/${token}`;
}

function QrSvg({ texto, tamanho = 180 }: { texto: string; tamanho?: number }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let vivo = true;
    void QRCode.toString(texto, { type: "svg", margin: 1, errorCorrectionLevel: "M", width: tamanho }).then((s) => {
      if (vivo) setSvg(s);
    });
    return () => {
      vivo = false;
    };
  }, [texto, tamanho]);
  return <div aria-label="QR Code" role="img" style={{ width: tamanho, height: tamanho }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Cadastro das mesas e folha de QR para imprimir e colar nas mesas. */
export function MesasQr({ mesas, aoMudar }: { mesas: MesaResumo[]; aoMudar: () => void }) {
  const [de, setDe] = useState(String((mesas.reduce((m, x) => Math.max(m, x.numero), 0) || 0) + 1));
  const [ate, setAte] = useState(String((mesas.reduce((m, x) => Math.max(m, x.numero), 0) || 0) + 10));
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const criar = useMutation({
    mutationFn: () => api<{ criadas: number }>("POST", "/v1/mesas", { de: Number(de), ate: Number(ate) }),
    onSuccess: (r) => (setMsg({ tipo: "ok", texto: r.criadas ? `${r.criadas} mesa(s) criada(s). Imprima os QRs e cole nas mesas.` : "Essas mesas já existiam." }), aoMudar()),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível criar." }),
  });
  const alterar = useMutation({
    mutationFn: (v: { id: string; corpo: Record<string, unknown> }) => api("PATCH", `/v1/mesas/${v.id}`, v.corpo),
    onSuccess: (_r, v) => (setMsg({ tipo: "ok", texto: v.corpo.novo_qr ? "QR trocado. Imprima o novo: o antigo parou de funcionar." : "Mesa atualizada." }), aoMudar()),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível alterar." }),
  });
  const so = (t: string) => t.replace(/\D/g, "").slice(0, 4);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3 rounded-3xl border border-zinc-200 bg-white p-5 print:hidden">
        <label className="flex flex-col gap-1 text-sm font-medium text-zinc-700">
          Da mesa
          <input inputMode="numeric" value={de} onChange={(e) => setDe(so(e.target.value))} className="h-12 w-24 rounded-xl border border-zinc-200 px-3 text-center text-lg font-semibold outline-none focus:border-zinc-400" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-zinc-700">
          até a
          <input inputMode="numeric" value={ate} onChange={(e) => setAte(so(e.target.value))} className="h-12 w-24 rounded-xl border border-zinc-200 px-3 text-center text-lg font-semibold outline-none focus:border-zinc-400" />
        </label>
        <button type="button" disabled={criar.isPending || !de || !ate} onClick={() => (setMsg(null), criar.mutate())} className="h-12 rounded-xl bg-zinc-900 px-5 text-[15px] font-semibold text-white disabled:opacity-40 active:scale-[.98]">
          Criar mesas
        </button>
        <button type="button" disabled={!mesas.length} onClick={() => window.print()} className="ml-auto flex h-12 items-center gap-2 rounded-xl border border-zinc-200 px-5 text-[15px] font-semibold disabled:opacity-40 active:bg-zinc-50">
          <Printer className="size-5" aria-hidden /> Imprimir QRs
        </button>
      </div>
      {msg && <div role="status" className={cn("rounded-2xl px-4 py-3 text-[15px] font-medium print:hidden", msg.tipo === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800")}>{msg.texto}</div>}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 print:grid-cols-3 print:gap-6">
        {mesas.map((m) => (
          <div key={m.id} className={cn("flex break-inside-avoid flex-col items-center gap-2 rounded-3xl border border-zinc-200 bg-white p-4 print:rounded-none print:border-2 print:border-dashed", !m.ativa && "opacity-50 print:hidden")}>
            <div className="text-xs font-medium uppercase tracking-wider text-zinc-500">Mesa</div>
            <div className="text-4xl font-bold leading-none tabular-nums">{m.nome ?? m.numero}</div>
            <QrSvg texto={urlDaMesa(m.token_qr)} />
            <div className="text-center text-sm font-medium text-zinc-700">Aponte a câmera e peça por aqui</div>
            <div className="flex w-full gap-2 print:hidden">
              <button type="button" onClick={() => alterar.mutate({ id: m.id, corpo: { novo_qr: true } })} className="flex h-10 flex-1 items-center justify-center gap-1 rounded-xl border border-zinc-200 text-xs font-medium active:bg-zinc-50">
                <RefreshCw className="size-4" aria-hidden /> Trocar QR
              </button>
              <button type="button" onClick={() => alterar.mutate({ id: m.id, corpo: { ativa: !m.ativa } })} className="h-10 flex-1 rounded-xl border border-zinc-200 text-xs font-medium active:bg-zinc-50">
                {m.ativa ? "Desativar" : "Ativar"}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
