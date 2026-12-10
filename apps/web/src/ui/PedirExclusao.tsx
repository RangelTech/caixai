import { useMutation } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Modal } from "../pdv/modais";
import { Aviso, Botao, Campo } from "./base";

/**
 * Pedido de exclusão dos dados pessoais (LGPD art. 18, spec 89 §7.4). O dono pede pela conta (Empresa); o funcionário,
 * pelos dados dele (menu). Registra e avisa o suporte; a exclusão é feita depois de separar o que a lei manda guardar.
 */
export function PedirExclusao({ dono, botao }: { dono: boolean; botao: (abrir: () => void) => React.ReactNode }) {
  const [aberto, setAberto] = useState(false);
  const [detalhe, setDetalhe] = useState("");
  const pedir = useMutation({ mutationFn: () => api<{ repetido: boolean }>("POST", "/v1/conta/pedir-exclusao", detalhe.trim() ? { detalhe: detalhe.trim() } : {}) });
  return (
    <>
      {botao(() => (pedir.reset(), setDetalhe(""), setAberto(true)))}
      {aberto && (
        <Modal titulo={dono ? "Pedir exclusão dos dados pessoais" : "Meus dados"} aoFechar={() => setAberto(false)}>
          {pedir.isSuccess ? (
            <div className="flex flex-col gap-4">
              <Aviso tipo="ok">{pedir.data.repetido ? "Seu pedido de hoje já está com o suporte." : "Pedido enviado. O suporte responde em até 15 dias pelo seu e-mail."}</Aviso>
              <Botao tamanho="lg" onClick={() => setAberto(false)}>
                Pronto
              </Botao>
            </div>
          ) : (
            <div className="flex flex-col gap-4 text-sm text-zinc-600">
              <p>
                {dono
                  ? "Apagamos os dados pessoais da empresa: clientes, equipe e contatos. Nada some na hora: o suporte confere o pedido e avisa quando terminar."
                  : "Você pode pedir que apaguem os seus dados pessoais no Gesthor. O dono da empresa fica sabendo do pedido."}
              </p>
              <div className="rounded-2xl bg-zinc-50 p-4">
                <p className="mb-2 flex items-center gap-2 font-medium text-zinc-900">
                  <ShieldCheck className="size-4" aria-hidden /> O que a lei manda guardar
                </p>
                <ul className="grid gap-1.5">
                  <li>Notas fiscais e o movimento ligado a elas: 5 anos.</li>
                  <li>Contrato, cobranças e registros de auditoria: 10 anos.</li>
                  <li>Registros de acesso (login e IP): 5 anos.</li>
                  <li>Prontuário de paciente (clínicas): 20 anos.</li>
                </ul>
                <p className="mt-2">Isso fica guardado sem uso e é apagado ou anonimizado quando o prazo acaba.</p>
              </div>
              {dono && <p>Se quer parar de usar o sistema, encerre a conta também. Antes, baixe os seus dados.</p>}
              <Campo rotulo="Quer contar mais? (opcional)" value={detalhe} onChange={(e) => setDetalhe(e.target.value)} />
              {pedir.error && <Aviso>{pedir.error instanceof ErroApi ? pedir.error.message : "Não deu certo agora. Tente de novo."}</Aviso>}
              <Botao tamanho="lg" variante="perigo" carregando={pedir.isPending} onClick={() => pedir.mutate()}>
                Pedir a exclusão
              </Botao>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
