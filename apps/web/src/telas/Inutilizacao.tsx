import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Selo } from "../ui/base";
import { Seletor } from "../ui/busca";
import { PainelLateral } from "../ui/painel";
import { PerguntaCampo } from "../ia/GavetaIa";

interface Inutilizacao {
  id: string;
  modelo: number;
  serie: number;
  inicio: number;
  fim: number;
  justificativa: string;
  status: string;
  motivo: string | null;
  protocolo: string | null;
  momento: number;
}

/** Texto da faixa: "nº 12" ou "nº 12 a 15". */
export function faixaTexto(inicio: number, fim: number): string {
  return inicio === fim ? `nº ${inicio}` : `nº ${inicio} a ${fim}`;
}

/** Painel para inutilizar números de NFC-e/NF-e que nunca vão virar nota, com o histórico. */
export function PainelInutilizacao({ aberto, aoFechar, serieNfce, serieNfe }: { aberto: boolean; aoFechar: () => void; serieNfce: number; serieNfe: number }) {
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ["inutilizacoes"], queryFn: () => api<Inutilizacao[]>("GET", "/v1/fiscal/inutilizacoes"), enabled: aberto });
  const [modelo, setModelo] = useState<65 | 55>(65);
  const [f, setF] = useState({ serie: "", inicio: "", fim: "", justificativa: "" });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const serie = f.serie === "" ? (modelo === 65 ? serieNfce : serieNfe) : Number(f.serie);
  const inicio = Number(f.inicio);
  const fim = f.fim === "" ? inicio : Number(f.fim);
  const valido = inicio >= 1 && fim >= inicio && f.justificativa.trim().length >= 15;
  const enviar = useMutation({
    mutationFn: () => api<{ protocolo: string }>("POST", "/v1/fiscal/inutilizacoes", { modelo, serie, inicio, fim, justificativa: f.justificativa.trim() }),
    onSuccess: (r) => {
      setMsg({ tipo: "ok", texto: `Numeração inutilizada na SEFAZ (protocolo ${r.protocolo}).` });
      setF({ serie: "", inicio: "", fim: "", justificativa: "" });
      void qc.invalidateQueries({ queryKey: ["inutilizacoes"] });
      void qc.invalidateQueries({ queryKey: ["fiscal-config"] });
      void qc.invalidateQueries({ queryKey: ["notas"] });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível inutilizar." }),
  });
  return (
    <PainelLateral
      aberto={aberto}
      titulo="Inutilizar numeração"
      aoFechar={aoFechar}
      rodape={
        <Botao tamanho="lg" carregando={enviar.isPending} disabled={!valido} onClick={() => (setMsg(null), enviar.mutate())}>
          Inutilizar na SEFAZ
        </Botao>
      }
    >
      <div className="flex flex-col gap-5">
        <p className="text-[15px] text-zinc-600">Use quando um número pulou ou uma nota recusada não vai ser emitida de novo. A SEFAZ precisa saber que esses números nunca vão existir.</p>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        <Seletor
          rotulo="Documento"
          valor={modelo}
          opcoes={[
            { valor: 65 as const, nome: "NFC-e (cupom)" },
            { valor: 55 as const, nome: "NF-e" },
          ]}
          aoMudar={setModelo}
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <Campo rotulo="Série" inputMode="numeric" placeholder={String(modelo === 65 ? serieNfce : serieNfe)} value={f.serie} onChange={(e) => setF({ ...f, serie: e.target.value.replace(/\D/g, "") })} />
          <Campo rotulo="Do número" inputMode="numeric" value={f.inicio} onChange={(e) => setF({ ...f, inicio: e.target.value.replace(/\D/g, "") })} />
          <Campo rotulo="Até o número" inputMode="numeric" placeholder={f.inicio || "igual"} value={f.fim} onChange={(e) => setF({ ...f, fim: e.target.value.replace(/\D/g, "") })} />
        </div>
        <div className="flex flex-col gap-2">
          <Campo rotulo="Motivo" ajuda="Pelo menos 15 letras. Vai para a SEFAZ." value={f.justificativa} onChange={(e) => setF({ ...f, justificativa: e.target.value })} />
          <div className="flex items-center gap-2 text-sm text-zinc-500">
            Na dúvida? <PerguntaCampo pergunta="Quando devo inutilizar a numeração de NFC-e ou NF-e e o que acontece se eu não fizer?" />
          </div>
        </div>
        {(lista.data ?? []).length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="text-sm font-medium text-zinc-800">Já inutilizadas</div>
            {lista.data!.map((x) => (
              <div key={x.id} className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <div className="font-medium">
                    {x.modelo === 65 ? "NFC-e" : "NF-e"} série {x.serie} · {faixaTexto(x.inicio, x.fim)}
                  </div>
                  <div className="truncate text-zinc-500">{x.status === "homologada" ? x.justificativa : (x.motivo ?? x.justificativa)}</div>
                </div>
                <Selo tom={x.status === "homologada" ? "marca" : "alerta"}>{x.status === "homologada" ? "Homologada" : "Recusada"}</Selo>
              </div>
            ))}
          </div>
        )}
      </div>
    </PainelLateral>
  );
}
