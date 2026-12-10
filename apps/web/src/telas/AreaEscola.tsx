import { BookOpen, CalendarDays, Check, GraduationCap, Mail, Receipt } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../ui/base";
import { reais } from "../ui/numeros";
import { MuralFamilia } from "./EscolaMural";

/** Área do aluno (spec 91 §3.4): horário, notas, recados com "li", tarefas, financeiro, reuniões e, na faculdade, a grade. */

export interface DadosEscola {
  aluno: { id: string; nome: string };
  papel: "aluno" | "responsavel";
  filhos: { id: string; nome: string; papel: "aluno" | "responsavel" }[];
  ve_financeiro: boolean;
  ve_pedagogico: boolean;
  matriculas: { id: string; turma: string; turno: string; numero: number }[];
  faculdade: boolean;
  horario: { dia: number; ordem: number; inicio: string | null; fim: string | null; disciplina: string; professor: string | null; sala: string | null; turma: string }[];
  recados: { id: string; titulo: string; texto: string; data: number; lido: boolean }[];
  nao_lidos: number;
  tarefas: { data: string; tarefa: string; disciplina: string }[];
  financeiro: { id: string; valor: number; vencimento: string; status: string; atrasado: boolean; boleto_linha: string | null }[];
  reunioes: string | null;
  boletim: { matricula_id: string; turma: string; tipo: string; disciplinas: { td_id: string; disciplina: string; medias: (number | null)[]; media: number | null; conceito: string | null; frequencia: number; situacao: string }[] }[];
  aviso_menor: string | null;
}
type Chamar = <T>(metodo: string, caminho: string, corpo?: unknown) => Promise<T>;

const DIAS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const SIT: Record<string, string> = { cursando: "Cursando", aprovado: "Aprovado", recuperacao: "Recuperação", reprovado_nota: "Reprovado", reprovado_falta: "Reprovado por falta", parecer: "Parecer" };
const fmt = (x: number | null) => (x == null ? "–" : x.toLocaleString("pt-BR", { maximumFractionDigits: 1 }));

export function AreaEscola({ dados, chamar, aoMudar, aoTrocarFilho, base = "", sessao = "" }: { dados: DadosEscola; chamar: Chamar; aoMudar: () => void; aoTrocarFilho?: (id: string) => void; base?: string; sessao?: string }) {
  const q = dados.papel === "responsavel" ? `?aluno=${dados.aluno.id}` : "";
  const [aba, setAba] = useState<"horario" | "notas" | "recados" | "tarefas" | "financeiro" | "grade" | "mural">(dados.nao_lidos ? "recados" : "horario");
  // trocou de filho: volta para a primeira aba (a outra pode não existir para este responsável)
  useEffect(() => {
    setAba(dados.nao_lidos && dados.ve_pedagogico ? "recados" : "horario");
  }, [dados.aluno.id]);
  const abas = [
    ["horario", "Horário", null],
    ["mural", "Mural", null],
    ...(dados.ve_pedagogico ? [["notas", "Notas", null], ["recados", "Recados", dados.nao_lidos || null], ["tarefas", "Tarefas", dados.tarefas.length || null]] : []),
    ...(dados.ve_financeiro ? [["financeiro", "Financeiro", dados.financeiro.filter((t) => t.atrasado).length || null]] : []),
    ...(dados.faculdade ? [["grade", "Montar grade", null]] : []),
  ] as [typeof aba, string, number | null][];
  const hojeDia = (new Date().getDay() + 6) % 7;
  return (
    <section className="mb-8">
      {dados.filhos.length > 1 && (
        <div role="tablist" aria-label="De quem ver" className="mb-4 flex flex-wrap gap-2">
          {dados.filhos.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={f.id === dados.aluno.id} onClick={() => aoTrocarFilho?.(f.id)} className={cn("flex h-11 items-center gap-2 rounded-xl border px-4 text-[15px] font-medium transition", f.id === dados.aluno.id ? "border-zinc-900 bg-white" : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-white")}>
              <span className="grid size-7 place-items-center rounded-full bg-zinc-900 text-xs font-semibold text-white">{f.nome.slice(0, 1)}</span>
              {f.nome.split(" ")[0]}{f.papel === "aluno" ? " (você)" : ""}
            </button>
          ))}
        </div>
      )}
      {dados.papel === "responsavel" && <p className="mb-2 text-[15px] font-semibold">{dados.aluno.nome}</p>}
      <div className="mb-4 flex items-center gap-2 text-[15px] text-zinc-600">
        <GraduationCap className="size-5" aria-hidden /> {dados.matriculas.map((m) => m.turma).join(" · ")}
      </div>
      <div role="tablist" className="mb-4 flex flex-wrap gap-2">
        {abas.map(([id, nome, n]) => (
          <button key={id} type="button" role="tab" aria-selected={aba === id} onClick={() => setAba(id)} className={cn("h-11 rounded-xl px-4 text-[15px] font-medium transition", aba === id ? "bg-zinc-900 text-white" : "bg-white text-zinc-700 ring-1 ring-zinc-200 hover:bg-zinc-100")}>
            {nome} {n ? <span className="ml-1 rounded-full bg-amber-400 px-1.5 text-xs text-zinc-900">{n}</span> : null}
          </button>
        ))}
      </div>

      {aba === "horario" && (
        <div className="grid gap-3">
          {DIAS.map((d, i) => {
            const aulas = dados.horario.filter((x) => x.dia === i).sort((a, b) => a.ordem - b.ordem);
            if (!aulas.length) return null;
            return (
              <div key={d} className={cn("rounded-2xl border bg-white p-4", i === hojeDia ? "border-zinc-900" : "border-zinc-200")}>
                <p className="mb-2 text-sm font-semibold">{d}{i === hojeDia ? " · hoje" : ""}</p>
                {aulas.map((x, j) => (
                  <p key={j} className="flex justify-between py-1 text-[15px]">
                    <span>{x.inicio ?? `${x.ordem}ª`} · {x.disciplina}</span>
                    <span className="text-sm text-zinc-500">{x.professor}{x.sala ? ` · ${x.sala}` : ""}</span>
                  </p>
                ))}
              </div>
            );
          })}
          {!dados.horario.length && <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-[15px] text-zinc-500">O horário ainda não foi publicado pela escola.</p>}
        </div>
      )}

      {aba === "notas" &&
        dados.boletim.map((b) => (
          <div key={b.matricula_id} className="mb-3 overflow-x-auto rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="mb-2 text-sm font-semibold">{b.turma}</p>
            <table className="w-full text-left text-[15px]">
              <tbody className="divide-y divide-zinc-100">
                {b.disciplinas.map((d) => (
                  <tr key={d.td_id}>
                    <td className="py-2">{d.disciplina}</td>
                    <td className="py-2 text-sm tabular-nums text-zinc-500">{d.medias.map(fmt).join(" · ")}</td>
                    <td className="py-2 font-medium tabular-nums">{b.tipo === "conceito" ? (d.conceito ?? "–") : fmt(d.media)}</td>
                    <td className="py-2 text-sm tabular-nums text-zinc-500">{d.frequencia}%</td>
                    <td className="py-2 text-sm">{SIT[d.situacao] ?? d.situacao}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {aba === "recados" && (
        <div className="grid gap-3">
          {dados.recados.map((r) => (
            <div key={r.id} className={cn("rounded-2xl border bg-white p-4", r.lido ? "border-zinc-200" : "border-amber-300")}>
              <p className="flex items-center gap-2 text-[15px] font-semibold"><Mail className="size-4" aria-hidden /> {r.titulo}</p>
              <p className="mt-1 whitespace-pre-line text-[15px] text-zinc-700">{r.texto}</p>
              <div className="mt-3 flex items-center justify-between">
                <span className="text-sm text-zinc-500">{new Date(r.data).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span>
                {r.lido ? (
                  <span className="flex items-center gap-1 text-sm text-emerald-700"><Check className="size-4" aria-hidden /> Lido</span>
                ) : (
                  <button type="button" onClick={() => void chamar("POST", `/escola/recados/${r.id}/lido${q}`, {}).then(aoMudar)} className="h-10 rounded-xl bg-zinc-900 px-4 text-sm font-semibold text-white">Li o recado</button>
                )}
              </div>
            </div>
          ))}
          {!dados.recados.length && <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-[15px] text-zinc-500">Nenhum recado.</p>}
        </div>
      )}

      {aba === "tarefas" && (
        <div className="grid gap-3">
          {dados.tarefas.map((t, i) => (
            <div key={i} className="rounded-2xl border border-zinc-200 bg-white p-4">
              <p className="flex items-center gap-2 text-sm font-semibold"><BookOpen className="size-4" aria-hidden /> {t.disciplina} · {t.data.split("-").reverse().join("/")}</p>
              <p className="mt-1 text-[15px]">{t.tarefa}</p>
            </div>
          ))}
          {!dados.tarefas.length && <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-[15px] text-zinc-500">Nenhuma tarefa nas últimas duas semanas.</p>}
        </div>
      )}

      {aba === "financeiro" && (
        <div className="grid gap-3">
          {dados.financeiro.map((t) => (
            <div key={t.id} className="flex items-center justify-between rounded-2xl border border-zinc-200 bg-white p-4">
              <span className="flex items-center gap-2 text-[15px]"><Receipt className="size-4" aria-hidden /> Vence {t.vencimento.split("-").reverse().join("/")}</span>
              <span className="text-right">
                <span className="block font-semibold tabular-nums">{reais(t.valor)}</span>
                <span className={cn("text-sm", t.atrasado ? "text-red-600" : t.status === "aberto" ? "text-zinc-500" : "text-emerald-700")}>{t.atrasado ? "Atrasada" : t.status === "aberto" ? "Em aberto" : "Paga"}</span>
              </span>
            </div>
          ))}
          {!dados.financeiro.length && <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-[15px] text-zinc-500">Nenhuma mensalidade lançada.</p>}
        </div>
      )}

      {aba === "grade" && <MontarGrade chamar={chamar} aoMudar={aoMudar} />}
      {aba === "mural" && <MuralFamilia chamar={chamar} base={base} sessao={sessao} alunoQ={q} />}

      {dados.reunioes && (
        <a href={dados.reunioes} className="mt-4 flex items-center gap-2 rounded-2xl border border-zinc-200 bg-white p-4 text-[15px] font-medium hover:bg-zinc-50">
          <CalendarDays className="size-5" aria-hidden /> Marcar reunião com a escola
        </a>
      )}
      {dados.aviso_menor && <p className="mt-4 text-sm text-zinc-500">{dados.aviso_menor}</p>}
      {dados.reunioes && <p className="mt-2 text-sm text-zinc-500">Para falar com um professor, marque uma reunião no horário livre dele.</p>}
    </section>
  );
}

interface Grade {
  curso: { nome: string; creditos_max: number | null };
  semestre: { nome: string } | null;
  coeficiente: number | null;
  integralizacao: { feitos: number; total: number; percentual: number };
  ofertas: { id: string; nome: string; disciplina: string; professor: string | null; vagas: number; ocupadas: number; horarios: { dia: number; ordem: number; inicio: string | null }[]; ja_matriculado: boolean }[];
}

function MontarGrade({ chamar, aoMudar }: { chamar: Chamar; aoMudar: () => void }) {
  const [g, setG] = useState<Grade | null>(null);
  const [escolha, setEscolha] = useState<string[]>([]);
  const [conf, setConf] = useState<{ ok: boolean; problemas: { mensagem: string }[]; creditos: number } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [feito, setFeito] = useState(false);
  useEffect(() => {
    void chamar<Grade>("GET", "/escola/grade").then((r) => {
      setG(r);
      setEscolha(r.ofertas.filter((o) => o.ja_matriculado).map((o) => o.id));
    }).catch((e: Error) => setErro(e.message));
  }, []);
  useEffect(() => {
    if (!escolha.length) return setConf(null);
    void chamar<{ ok: boolean; problemas: { mensagem: string }[]; creditos: number }>("POST", "/escola/grade/conferir", { turmas: escolha }).then(setConf).catch((e: Error) => setErro(e.message));
  }, [escolha.join(",")]);
  if (erro) return <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-[15px] text-zinc-600">{erro}</p>;
  if (!g) return null;
  return (
    <div className="grid gap-3">
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 text-[15px]">
        <p className="font-semibold">{g.curso.nome}{g.semestre ? ` · ${g.semestre.nome}` : ""}</p>
        <p className="text-sm text-zinc-500">{g.integralizacao.feitos} de {g.integralizacao.total} créditos ({g.integralizacao.percentual}%){g.coeficiente != null ? ` · coeficiente ${fmt(g.coeficiente)}` : ""}</p>
      </div>
      {g.ofertas.map((o) => {
        const marcado = escolha.includes(o.id);
        return (
          <label key={o.id} className={cn("flex cursor-pointer items-start gap-3 rounded-2xl border bg-white p-4", marcado ? "border-zinc-900" : "border-zinc-200")}>
            <input type="checkbox" className="mt-1 size-4" checked={marcado} onChange={(e) => setEscolha(e.target.checked ? [...escolha, o.id] : escolha.filter((x) => x !== o.id))} />
            <span className="flex-1">
              <span className="block text-[15px] font-medium">{o.disciplina}</span>
              <span className="text-sm text-zinc-500">{o.professor ?? "professor a definir"} · {o.horarios.map((h) => `${DIAS[h.dia]?.slice(0, 3)} ${h.inicio ?? `${h.ordem}ª`}`).join(", ") || "horário a publicar"} · {Math.max(0, o.vagas - o.ocupadas)} vagas</span>
            </span>
          </label>
        );
      })}
      {!g.ofertas.length && <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-[15px] text-zinc-500">Nenhuma disciplina aberta para você neste semestre.</p>}
      {conf && (
        <div className={cn("rounded-2xl p-4 text-[15px]", conf.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700")}>
          {conf.ok ? `Grade sem problema: ${conf.creditos} créditos.` : conf.problemas.map((p, i) => <p key={i}>{p.mensagem}</p>)}
        </div>
      )}
      {feito && <p className="rounded-2xl bg-emerald-50 p-4 text-[15px] text-emerald-800">Matrícula do semestre confirmada.</p>}
      <button type="button" disabled={!conf?.ok} onClick={() => void chamar("POST", "/escola/grade/matricular", { turmas: escolha }).then(() => { setFeito(true); aoMudar(); }).catch((e: Error) => setErro(e.message))} className="h-12 rounded-xl bg-zinc-900 text-[15px] font-semibold text-white disabled:opacity-40">
        Confirmar matrícula
      </button>
    </div>
  );
}
