/**
 * Botões "Enviar por e-mail" e "Enviar no WhatsApp" de um documento (venda, nota, orçamento, pedido) — spec 67 §27.5.
 * Usa o contato do cliente; sem contato (ou para mandar a outra pessoa), pede o e-mail ou o número na hora.
 */
import { useMutation } from "@tanstack/react-query";
import { Mail, MessageCircle } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo } from "./base";

export function EnviarDocumento({ url, email, telefone }: { url: string; email?: string | null; telefone?: string | null }) {
  const [canal, setCanal] = useState<"email" | "whatsapp" | null>(null);
  const [para, setPara] = useState("");
  const [ok, setOk] = useState<string | null>(null);
  const enviar = useMutation({
    mutationFn: (x: { canal: "email" | "whatsapp"; para?: string }) => api("POST", url, x),
    onSuccess: (_r, x) => (setOk(x.canal === "email" ? `Enviado para ${x.para || email}.` : `Enviado no WhatsApp ${x.para || telefone}.`), setCanal(null), setPara("")),
  });
  const clicar = (c: "email" | "whatsapp") => {
    setOk(null);
    const tem = c === "email" ? email : telefone;
    if (tem) enviar.mutate({ canal: c });
    else setCanal(c);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Botao variante="secundario" carregando={enviar.isPending && enviar.variables?.canal === "email"} onClick={() => clicar("email")}>
          <Mail className="size-4" aria-hidden /> Enviar por e-mail
        </Botao>
        <Botao variante="secundario" carregando={enviar.isPending && enviar.variables?.canal === "whatsapp"} onClick={() => clicar("whatsapp")}>
          <MessageCircle className="size-4" aria-hidden /> Enviar no WhatsApp
        </Botao>
        {(email || telefone) && !canal && (
          <button type="button" className="text-sm text-zinc-500 underline-offset-4 hover:underline" onClick={() => (setOk(null), setCanal("email"))}>
            mandar para outro contato
          </button>
        )}
      </div>
      {canal && (
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-zinc-200 bg-white p-3">
          <div className="min-w-[220px] flex-1">
            <Campo rotulo={canal === "email" ? "E-mail" : "WhatsApp com DDD"} inputMode={canal === "email" ? "email" : "tel"} autoFocus value={para} onChange={(e) => setPara(e.target.value)} />
          </div>
          <Botao disabled={para.trim().length < 5} carregando={enviar.isPending} onClick={() => enviar.mutate({ canal, para: para.trim() })}>
            Enviar
          </Botao>
          <Botao variante="fantasma" onClick={() => setCanal(null)}>
            Cancelar
          </Botao>
        </div>
      )}
      {enviar.error && <Aviso>{enviar.error instanceof ErroApi ? enviar.error.message : "Não deu certo."}</Aviso>}
      {ok && <Aviso tipo="ok">{ok}</Aviso>}
    </div>
  );
}
