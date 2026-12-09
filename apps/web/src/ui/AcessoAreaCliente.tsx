import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, MessageCircle } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Botao } from "./base";

/**
 * Área do cliente (spec 90 §2.2), lado da loja: dar acesso (login + senha provisória), copiar ou mandar no WhatsApp,
 * bloquear. A senha só aparece na hora de gerar.
 */
export function AcessoAreaCliente({ clienteId, telefone }: { clienteId: string; telefone?: string | null }) {
  const qc = useQueryClient();
  const sit = useQuery({ queryKey: ["area-cliente", clienteId], queryFn: () => api<{ tem_acesso: boolean; login: string | null; bloqueado: boolean; link: string | null }>("GET", `/v1/area-cliente/clientes/${clienteId}`), retry: false });
  const [novo, setNovo] = useState<{ link: string; login: string; senha_provisoria: string; mensagem: string } | null>(null);
  const [copiado, setCopiado] = useState(false);
  const dar = useMutation({
    mutationFn: () => api<{ link: string; login: string; senha_provisoria: string; mensagem: string }>("POST", `/v1/area-cliente/clientes/${clienteId}/acesso`, {}),
    onSuccess: (r) => {
      // sem endereço público configurado o link vem sem o domínio: completa com o endereço atual
      const completo = r.link.startsWith("/") ? `${location.origin}${r.link}` : r.link;
      setNovo({ ...r, link: completo, mensagem: r.mensagem.replace(r.link, completo) });
      void qc.invalidateQueries({ queryKey: ["area-cliente", clienteId] });
    },
  });
  const bloquear = useMutation({
    mutationFn: (b: boolean) => api("PATCH", `/v1/area-cliente/clientes/${clienteId}`, { bloqueado: b }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["area-cliente", clienteId] }),
  });
  if (sit.isError) return null; // sem permissão para esta tela
  const d = sit.data;
  const fone = (telefone ?? "").replace(/\D/g, "");
  return (
    <div className="rounded-2xl border border-zinc-200 bg-white p-4" aria-label="Área do cliente">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-medium">Área do cliente</p>
          <p className="text-sm text-zinc-500">{d?.tem_acesso ? (d.bloqueado ? "Acesso bloqueado." : `Acesso ativo · login ${d.login}`) : "O cliente vê documentos, orçamentos e horários marcados."}</p>
        </div>
        <div className="flex gap-2">
          <Botao variante="secundario" carregando={dar.isPending} onClick={() => dar.mutate()}>
            <KeyRound className="size-4" aria-hidden /> {d?.tem_acesso ? "Gerar nova senha" : "Dar acesso à área do cliente"}
          </Botao>
          {d?.tem_acesso && (
            <Botao variante="fantasma" carregando={bloquear.isPending} onClick={() => bloquear.mutate(!d.bloqueado)}>
              {d.bloqueado ? "Desbloquear" : "Bloquear"}
            </Botao>
          )}
        </div>
      </div>
      {dar.error && <p className="mt-3 text-sm text-red-700">{dar.error instanceof ErroApi ? dar.error.message : "Não deu certo."}</p>}
      {novo && (
        <div className="mt-4 grid gap-2 rounded-xl bg-zinc-50 p-4 text-[15px]">
          <p>
            Link: <span className="break-all font-medium">{novo.link}</span>
          </p>
          <p>
            Login: <span className="font-medium">{novo.login}</span> · Senha provisória: <span className="font-mono font-semibold">{novo.senha_provisoria}</span>
          </p>
          <p className="text-sm text-zinc-500">A senha só aparece agora. No primeiro acesso o cliente cria a dele.</p>
          <div className="mt-1 flex flex-wrap gap-2">
            <Botao variante="secundario" onClick={() => void navigator.clipboard.writeText(novo.mensagem).then(() => setCopiado(true))}>
              <Copy className="size-4" aria-hidden /> {copiado ? "Copiado" : "Copiar mensagem"}
            </Botao>
            {fone.length >= 10 && (
              <a href={`https://wa.me/${fone.length <= 11 ? `55${fone}` : fone}?text=${encodeURIComponent(novo.mensagem)}`} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700">
                <MessageCircle className="size-4" aria-hidden /> Mandar no WhatsApp
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Botão "Enviar para a área do cliente" de um documento da ficha (receita, atestado, pedido de exame). */
export function PublicarNaArea({ registroId }: { registroId: string }) {
  const [feito, setFeito] = useState(false);
  const pub = useMutation({ mutationFn: () => api("POST", "/v1/area-cliente/itens", { ref_id: registroId }), onSuccess: () => setFeito(true) });
  return (
    <Botao variante="fantasma" carregando={pub.isPending} disabled={feito} onClick={() => pub.mutate()} title="O cliente baixa pela área do cliente">
      {feito ? "Na área do cliente" : pub.error ? "Não enviou, tente de novo" : "Enviar para a área"}
    </Botao>
  );
}
