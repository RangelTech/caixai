/**
 * Boleto pelo banco na parcela do contas a receber (spec 72 §9.4): emitir, abrir o PDF, reenviar ao cliente, atualizar
 * (consultar se pagou) e cancelar no banco. Mais o "Emitir os boletos a emitir" em lote.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, FileText, RefreshCw, Send, X } from "lucide-react";
import { useState } from "react";
import { api, BASE, ErroApi, token } from "../api";
import { Aviso, Botao } from "../ui/base";

export interface ParcelaBoleto {
  id: string;
  saldo: number;
  forma?: string | null;
  boleto_status?: string | null;
  boleto_linha?: string | null;
}

/** Abre o PDF do boleto numa aba nova (com o token da sessão). */
async function abrirPdf(id: string) {
  const r = await fetch(`${BASE}/v1/receber/titulos/${id}/boleto.pdf`, { headers: { authorization: `Bearer ${token.ler() ?? ""}` } });
  if (!r.ok) throw new ErroApi(r.status, "sem_pdf", "O banco não devolveu o PDF deste boleto. Use a linha digitável.");
  const url = URL.createObjectURL(await r.blob());
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function BoletoAcoes({ p, aoMudar }: { p: ParcelaBoleto; aoMudar: () => void }) {
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro" | "info"; texto: string } | null>(null);
  const [copiado, setCopiado] = useState(false);
  const erro = (e: unknown) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu certo." });
  const emitir = useMutation({ mutationFn: () => api<{ provedor?: string }>("POST", `/v1/receber/titulos/${p.id}/boleto`), onSuccess: (r) => (setMsg({ tipo: "ok", texto: r.provedor === "mercadopago" ? "Boleto registrado no Mercado Pago e enviado ao cliente." : "Boleto registrado no banco e enviado ao cliente." }), aoMudar()), onError: erro });
  const enviar = useMutation({ mutationFn: () => api<{ email: boolean; whatsapp: boolean }>("POST", `/v1/receber/titulos/${p.id}/boleto/enviar`), onSuccess: (r) => setMsg({ tipo: "ok", texto: r.email || r.whatsapp ? `Enviado${r.email ? " por e-mail" : ""}${r.email && r.whatsapp ? " e" : ""}${r.whatsapp ? " no WhatsApp" : ""}.` : "O cliente não tem e-mail nem WhatsApp no cadastro." }), onError: erro });
  const atualizar = useMutation({
    mutationFn: () => api<{ pago: boolean; baixou: boolean; estado: string }>("POST", `/v1/receber/titulos/${p.id}/boleto/atualizar`),
    onSuccess: (r) => (setMsg({ tipo: r.pago ? "ok" : "info", texto: r.pago ? "Pago no banco: parcela baixada." : `Ainda não pago${r.estado ? ` (${r.estado.toLowerCase()})` : ""}.` }), r.baixou && aoMudar()),
    onError: erro,
  });
  const cancelar = useMutation({
    mutationFn: () => api<{ agendado?: boolean; mensagem?: string } | null>("POST", `/v1/receber/titulos/${p.id}/boleto/cancelar`),
    // BB: baixa nos primeiros 30 min fica agendada e sai sozinha
    onSuccess: (r) => (setMsg({ tipo: "ok", texto: r?.agendado ? (r.mensagem ?? "Baixa agendada.") : "Boleto cancelado no banco." }), aoMudar()),
    onError: erro,
  });
  if (p.boleto_status === "baixa_agendada")
    return (
      <div className="flex flex-col gap-2" data-boleto={p.id}>
        <Aviso tipo="info">Cancelamento pedido: o banco só aceita a baixa 30 minutos depois de registrar o boleto. Ela sai sozinha.</Aviso>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      </div>
    );
  if (p.saldo <= 0 && p.boleto_status !== "emitido") return null;
  const emitido = p.boleto_status === "emitido";
  return (
    <div className="flex flex-col gap-2" data-boleto={p.id}>
      <div className="flex flex-wrap gap-2">
        {!emitido && p.saldo > 0 && (
          <Botao variante="secundario" carregando={emitir.isPending} onClick={() => (setMsg(null), emitir.mutate())}>
            <FileText className="size-4" aria-hidden /> Emitir boleto
          </Botao>
        )}
        {emitido && (
          <>
            <Botao variante="secundario" onClick={() => void abrirPdf(p.id).catch(erro)}>
              <FileText className="size-4" aria-hidden /> PDF
            </Botao>
            <Botao variante="secundario" carregando={enviar.isPending} onClick={() => (setMsg(null), enviar.mutate())}>
              <Send className="size-4" aria-hidden /> Enviar
            </Botao>
            <Botao variante="secundario" carregando={atualizar.isPending} onClick={() => (setMsg(null), atualizar.mutate())}>
              <RefreshCw className="size-4" aria-hidden /> Atualizar
            </Botao>
            {p.saldo > 0 && (
              <Botao variante="fantasma" carregando={cancelar.isPending} onClick={() => window.confirm("Cancelar este boleto no banco?") && (setMsg(null), cancelar.mutate())}>
                <X className="size-4" aria-hidden /> Cancelar
              </Botao>
            )}
          </>
        )}
      </div>
      {emitido && p.boleto_linha && (
        <button type="button" className="flex items-center gap-2 text-left font-mono text-xs text-zinc-500 hover:text-zinc-800" onClick={() => void navigator.clipboard?.writeText(p.boleto_linha!).then(() => setCopiado(true))}>
          <Copy className="size-3.5 shrink-0" aria-hidden /> {copiado ? "Linha copiada" : p.boleto_linha}
        </button>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
    </div>
  );
}

/** "Emitir os boletos a emitir" de um cliente em lote. */
export function EmitirBoletosLote({ ids, aoMudar }: { ids: string[]; aoMudar: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const qc = useQueryClient();
  const lote = useMutation({
    mutationFn: () => api<{ emitidos: number; falhas: { motivo: string }[] }>("POST", "/v1/receber/boletos/emitir", { ids }),
    onSuccess: (r) => (setMsg(`${r.emitidos} boleto${r.emitidos === 1 ? "" : "s"} emitido${r.emitidos === 1 ? "" : "s"}.${r.falhas.length ? ` ${r.falhas.length} não: ${r.falhas[0]!.motivo}` : ""}`), aoMudar(), void qc.invalidateQueries({ queryKey: ["plano-uso"] })),
    onError: (e) => setMsg(e instanceof ErroApi ? e.message : "Não deu certo."),
  });
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-3">
      <span className="text-sm text-zinc-600">
        {ids.length} boleto{ids.length === 1 ? "" : "s"} a emitir
      </span>
      <Botao carregando={lote.isPending} onClick={() => lote.mutate()}>
        Emitir todos no banco
      </Botao>
      {msg && <span className="text-sm text-zinc-600">{msg}</span>}
    </div>
  );
}
