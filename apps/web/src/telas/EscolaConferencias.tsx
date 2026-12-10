import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Scale } from "lucide-react";
import { api } from "../api";
import { Cartao } from "../ui/base";

/** Conferências da LDB (spec 91 §9.4): só avisam, nunca travam. Cada aviso diz a regra e o que fazer. */

interface AvisoLdb { codigo: string; regra: string; titulo: string; detalhe: string; o_que_fazer: string; alvo: { tipo: string; id: string; nome: string } }

const LINK: Record<string, string> = { ano: "#/escola/cadastros", serie: "#/escola/cadastros", turma: "#/escola/horario", professor: "#/escola/educacenso", matricula: "#/escola" };

export function ConferenciasLdb() {
  const r = useQuery({ queryKey: ["escola", "conferencias"], queryFn: () => api<{ avisos: AvisoLdb[]; observacao: string }>("GET", "/v1/escola/conferencias") });
  if (r.isLoading) return <Cartao className="p-6 text-[15px] text-zinc-500">Conferindo…</Cartao>;
  const avisos = r.data?.avisos ?? [];
  return (
    <div className="grid gap-4">
      <Cartao className="flex items-start gap-3 p-6">
        <Scale className="mt-0.5 size-5 text-zinc-500" aria-hidden />
        <div>
          <p className="text-[15px] font-semibold">Conferências da LDB</p>
          <p className="text-sm text-zinc-500">O sistema confere calendário, carga horária, frequência, idade de corte, horário e formação dos professores. {r.data?.observacao}</p>
        </div>
      </Cartao>
      {!avisos.length && (
        <Cartao className="flex items-center gap-3 p-6 text-[15px]" data-conferencias="ok">
          <CheckCircle2 className="size-5 text-emerald-600" aria-hidden /> Tudo certo: nenhum aviso agora.
        </Cartao>
      )}
      {avisos.map((x, i) => (
        <Cartao key={i} className="p-5" data-aviso-ldb={x.codigo}>
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-500" aria-hidden />
            <div className="grid gap-1">
              <p className="text-[15px] font-semibold">{x.titulo}</p>
              <p className="text-sm text-zinc-600">{x.detalhe}</p>
              <p className="text-sm text-zinc-800"><span className="font-medium">O que fazer:</span> {x.o_que_fazer}</p>
              <p className="text-xs text-zinc-400">{x.regra} · <a href={LINK[x.alvo.tipo] ?? "#/escola"} className="underline">abrir</a></p>
            </div>
          </div>
        </Cartao>
      ))}
    </div>
  );
}
