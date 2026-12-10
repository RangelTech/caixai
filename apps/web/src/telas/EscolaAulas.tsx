import { anoEmCurso } from "./escolaAno";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Lock, Send, Sparkles } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { TextoComVoz } from "../ui/Microfone";
import { Abas } from "../ui/painel";
import { ABAS_ESCOLA, TURNOS, useLista, type Ano, type Turma } from "./Escola";

/** Horário, diário e recados da escola (spec 91 §3.2, §3.3 e §4). */

const DIAS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const sel = "h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px] focus:border-zinc-400 focus:outline-none";
const msg = (e: unknown) => (e instanceof ErroApi ? e.message : e ? "Algo deu errado. Tente de novo." : null);
const hoje = () => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);

function Moldura({ caminho, children, titulo, descricao }: { caminho: string; children: React.ReactNode; titulo: string; descricao: string }) {
  return (
    <div className="max-w-6xl">
      <Titulo titulo={titulo} descricao={descricao} />
      <Abas abas={ABAS_ESCOLA} atual={caminho} />
      {children}
    </div>
  );
}

// ================================================================ horário
interface AulaGrade { id: string; slot: number; dia: number; ordem: number; disciplina: string; turma: string; turma_id: string; professor: string | null; professor_id: string | null; sala: string | null; travada: boolean }
interface Versao { versao: { id: string; nome: string; situacao: string; turno: string }; dias: number; tempos: { ordem: number; inicio: string; fim: string }[]; aulas: AulaGrade[]; conflitos: { mensagem: string }[]; custo: { janelas: number } }

export function HorarioTela() {
  const qc = useQueryClient();
  const anos = useLista<Ano>("/v1/escola/anos");
  const [ano, setAno] = useState("");
  const [turno, setTurno] = useState("manha");
  const anoAtual = ano || anoEmCurso(anos.data)?.id || "";
  const versoes = useQuery({ queryKey: ["escola", "versoes", anoAtual], queryFn: () => api<{ id: string; nome: string; situacao: string; turno: string; custo: { janelas: number; segundos?: number } | null }[]>("GET", `/v1/escola/horario/versoes?ano_id=${anoAtual}`), enabled: !!anoAtual });
  const [versao, setVersao] = useState<string | null>(null);
  const daTurno = versoes.data?.filter((v) => v.turno === turno) ?? [];
  const atual = versao && daTurno.some((v) => v.id === versao) ? versao : (daTurno[0]?.id ?? null);
  const gerar = useMutation({
    mutationFn: () => api<{ id: string }>("POST", "/v1/escola/horario/gerar", { ano_id: anoAtual, turno, tempo_max_s: 30, base_versao_id: atual }),
    onSuccess: (r) => {
      setVersao(r.id);
      void qc.invalidateQueries({ queryKey: ["escola", "versoes"] });
    },
  });
  return (
    <Moldura caminho="/escola/horario" titulo="Horário de aula" descricao="O gerador monta o horário respeitando as regras; você ajusta, trava o que quiser e publica.">
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <select aria-label="Ano letivo" className={sel} value={anoAtual} onChange={(e) => setAno(e.target.value)}>
          {anos.data?.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
        </select>
        <select aria-label="Turno" className={sel} value={turno} onChange={(e) => setTurno(e.target.value)}>
          {Object.entries(TURNOS).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select>
        <Botao tamanho="lg" carregando={gerar.isPending} disabled={!anoAtual} onClick={() => gerar.mutate()}>
          <Sparkles className="size-4" aria-hidden /> {gerar.isPending ? "Montando o horário…" : "Gerar horário"}
        </Botao>
        {daTurno.length > 0 && (
          <select aria-label="Versão" className={sel} value={atual ?? ""} onChange={(e) => setVersao(e.target.value)}>
            {daTurno.map((v) => <option key={v.id} value={v.id}>{v.nome}{v.situacao === "publicado" ? " (publicada)" : ""}</option>)}
          </select>
        )}
      </div>
      {msg(gerar.error) && <div className="mb-4"><Aviso>{msg(gerar.error)}</Aviso></div>}
      <RegraSocio />
      {atual ? <GradeVersao id={atual} /> : <Cartao className="p-8 text-[15px] text-zinc-500">Nenhum horário gerado para este turno ainda.</Cartao>}
    </Moldura>
  );
}

function GradeVersao({ id }: { id: string }) {
  const qc = useQueryClient();
  const v = useQuery({ queryKey: ["escola", "versao", id], queryFn: () => api<Versao>("GET", `/v1/escola/horario/versoes/${id}`) });
  const [ver, setVer] = useState<string>("");
  const [pegou, setPegou] = useState<AulaGrade | null>(null);
  const recarregar = () => {
    void qc.invalidateQueries({ queryKey: ["escola", "versao", id] });
    void qc.invalidateQueries({ queryKey: ["escola", "versoes"] });
  };
  const mover = useMutation({ mutationFn: (x: { aula: string; slot?: number; travada?: boolean }) => api("PATCH", `/v1/escola/horario/versoes/${id}/aulas/${x.aula}`, { ...(x.slot !== undefined ? { slot: x.slot } : {}), ...(x.travada !== undefined ? { travada: x.travada } : {}) }), onSuccess: () => { setPegou(null); recarregar(); } });
  const publicar = useMutation({ mutationFn: () => api("POST", `/v1/escola/horario/versoes/${id}/publicar`), onSuccess: recarregar });
  const copiar = useMutation({ mutationFn: () => api("POST", `/v1/escola/horario/versoes/${id}/copiar`), onSuccess: recarregar });
  if (!v.data) return null;
  const d = v.data;
  const turmas = [...new Map(d.aulas.map((a) => [a.turma_id, a.turma])).entries()];
  const profs = [...new Map(d.aulas.filter((a) => a.professor_id).map((a) => [a.professor_id!, a.professor!])).entries()];
  const filtro = ver || `t:${turmas[0]?.[0] ?? ""}`;
  const mostrar = d.aulas.filter((a) => (filtro.startsWith("t:") ? a.turma_id === filtro.slice(2) : a.professor_id === filtro.slice(2)));
  const publicada = d.versao.situacao === "publicado";
  const nT = d.tempos.length || 1;
  return (
    <Cartao className="p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold">{d.versao.nome}</h2>
          {publicada ? <Selo tom="marca">Publicada</Selo> : <Selo>Rascunho</Selo>}
          {d.conflitos.length === 0 ? <Selo tom="marca">Sem conflito</Selo> : <Selo tom="alerta">{d.conflitos.length} conflito(s)</Selo>}
          <span className="text-sm text-zinc-500">{d.custo.janelas} janela(s) de professor</span>
        </div>
        <div className="flex gap-2">
          <select aria-label="Ver" className={cn(sel, "h-10")} value={filtro} onChange={(e) => setVer(e.target.value)}>
            <optgroup label="Turmas">{turmas.map(([tid, n]) => <option key={tid} value={`t:${tid}`}>{n}</option>)}</optgroup>
            <optgroup label="Professores">{profs.map(([pid, n]) => <option key={pid} value={`p:${pid}`}>{n}</option>)}</optgroup>
          </select>
          {publicada ? (
            <Botao variante="secundario" carregando={copiar.isPending} onClick={() => copiar.mutate()}>Copiar para ajustar</Botao>
          ) : (
            <Botao carregando={publicar.isPending} disabled={d.conflitos.length > 0} onClick={() => publicar.mutate()}><Check className="size-4" aria-hidden /> Publicar</Botao>
          )}
        </div>
      </div>
      {d.conflitos.map((c, i) => <div key={i} className="mb-2"><Aviso>{c.mensagem}</Aviso></div>)}
      {msg(mover.error ?? publicar.error) && <div className="mb-3"><Aviso>{msg(mover.error ?? publicar.error)}</Aviso></div>}
      {pegou && <p className="mb-3 text-sm text-zinc-600">Escolha o novo horário de <strong>{pegou.disciplina}</strong> ({pegou.turma}). <button type="button" className="underline" onClick={() => setPegou(null)}>Cancelar</button></p>}
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-separate border-spacing-1 text-sm">
          <thead>
            <tr>
              <th className="w-24 text-left font-medium text-zinc-500">Aula</th>
              {DIAS.slice(0, d.dias).map((n) => <th key={n} className="text-left font-medium text-zinc-500">{n}</th>)}
            </tr>
          </thead>
          <tbody>
            {d.tempos.map((t) => (
              <tr key={t.ordem}>
                <td className="text-zinc-500">{t.ordem}ª<br /><span className="text-xs">{t.inicio}</span></td>
                {DIAS.slice(0, d.dias).map((_, dia) => {
                  const slot = dia * nT + t.ordem - 1;
                  const aula = mostrar.find((a) => a.slot === slot);
                  return (
                    <td key={dia} className="h-16 align-top">
                      {aula ? (
                        <button type="button" disabled={publicada} onClick={() => setPegou(aula)} className={cn("flex h-full w-full flex-col rounded-xl border px-2 py-1.5 text-left transition-colors", pegou?.id === aula.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white hover:border-zinc-400")}>
                          <span className="flex items-center justify-between font-medium">{aula.disciplina}{aula.travada && <Lock className="size-3" aria-label="travada" />}</span>
                          <span className={cn("text-xs", pegou?.id === aula.id ? "text-zinc-300" : "text-zinc-500")}>{filtro.startsWith("t:") ? aula.professor : aula.turma}{aula.sala ? ` · ${aula.sala}` : ""}</span>
                        </button>
                      ) : pegou ? (
                        <button type="button" aria-label={`Mover para ${DIAS[dia]} ${t.ordem}ª aula`} onClick={() => mover.mutate({ aula: pegou.id, slot })} className="h-full w-full rounded-xl border border-dashed border-zinc-300 hover:bg-zinc-50" />
                      ) : (
                        <span className="block h-full rounded-xl bg-zinc-50" />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pegou && !publicada && (
        <Botao variante="secundario" className="mt-3" onClick={() => mover.mutate({ aula: pegou.id, travada: !pegou.travada })}>
          <Lock className="size-4" aria-hidden /> {pegou.travada ? "Destravar" : "Travar"} esta aula (o gerador não mexe)
        </Botao>
      )}
    </Cartao>
  );
}

/** A coordenação dita ou escreve a regra; o Sócio entende e propõe; nada muda até aplicar. */
function RegraSocio() {
  const qc = useQueryClient();
  const [texto, setTexto] = useState("");
  const entender = useMutation({ mutationFn: () => api<{ acoes: { tipo: string; professor_id: string; professor: string; marcas: string[]; valor: number | null }[]; explicacao: string }>("POST", "/v1/escola/horario/regra", { texto }) });
  const aplicar = useMutation({
    mutationFn: () => api("POST", "/v1/escola/horario/regra/aplicar", { acoes: entender.data!.acoes.map(({ professor: _p, ...x }) => x) }),
    onSuccess: () => {
      setTexto("");
      entender.reset();
      void qc.invalidateQueries({ queryKey: ["escola"] });
    },
  });
  const ROT: Record<string, string> = { indisponivel: "não pode", evitar: "prefere não", max_dia: "máximo por dia", max_semana: "máximo por semana" };
  return (
    <Cartao className="mb-6 p-5">
      <p className="mb-2 flex items-center gap-2 text-sm font-medium text-zinc-800"><Sparkles className="size-4" aria-hidden /> Diga a regra ao Sócio</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <div className="flex-1"><TextoComVoz rows={1} valor={texto} aoMudar={setTexto} placeholder="Ex.: a professora Ana não vem às sextas" className="w-full rounded-xl border border-zinc-200 p-3 text-[15px]" /></div>
        <Botao variante="secundario" disabled={texto.trim().length < 3} carregando={entender.isPending} onClick={() => entender.mutate()}>Entender</Botao>
      </div>
      {msg(entender.error ?? aplicar.error) && <div className="mt-3"><Aviso>{msg(entender.error ?? aplicar.error)}</Aviso></div>}
      {entender.data && (
        <div className="mt-3 rounded-xl bg-zinc-50 p-4 text-[15px]">
          {entender.data.explicacao && <p>{entender.data.explicacao}</p>}
          <ul className="mt-2 text-sm text-zinc-600">
            {entender.data.acoes.map((x, i) => <li key={i}>{x.professor}: {ROT[x.tipo]} {x.valor ?? x.marcas.map((m) => { const [t, d, o] = m.split("-"); return `${DIAS[Number(d)]?.slice(0, 3)} ${o}ª (${TURNOS[t!]})`; }).join(", ")}</li>)}
          </ul>
          {entender.data.acoes.length > 0 && <Botao className="mt-3" carregando={aplicar.isPending} onClick={() => aplicar.mutate()}><Check className="size-4" aria-hidden /> Aplicar e gerar de novo depois</Botao>}
        </div>
      )}
      {aplicar.isSuccess && <div className="mt-3"><Aviso tipo="ok">Regra aplicada. Gere o horário de novo para valer.</Aviso></div>}
    </Cartao>
  );
}

// ================================================================ diário
interface MinhaAula { td_id: string; ordem: number; inicio: string | null; fim: string | null; disciplina: string; turma: string; sala: string | null; chamada_feita: boolean }

export function DiarioTela() {
  const [data, setData] = useState(hoje());
  const [aberta, setAberta] = useState<MinhaAula | null>(null);
  const [notas, setNotas] = useState<string | null>(null);
  const aulas = useQuery({ queryKey: ["escola", "minhas", data], queryFn: () => api<{ professor: string | null; dia: string; aulas: MinhaAula[] }>("GET", `/v1/escola/minhas-aulas?data=${data}`) });
  return (
    <Moldura caminho="/escola/diario" titulo="Diário de classe" descricao="Suas aulas do dia: chamada em um toque, conteúdo, tarefa e notas.">
      <div className="mb-6 flex items-end gap-3">
        <Campo rotulo="Dia" type="date" value={data} onChange={(e) => { setData(e.target.value); setAberta(null); }} />
      </div>
      {aulas.data && !aulas.data.professor && <Aviso tipo="info">Seu usuário não está ligado a um professor. A secretaria liga em Cadastros › Professores.</Aviso>}
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <div className="flex flex-col gap-2">
          {aulas.data?.aulas.map((a) => (
            <button key={`${a.td_id}-${a.ordem}`} type="button" onClick={() => { setAberta(a); setNotas(null); }} className={cn("rounded-2xl border px-4 py-3 text-left", aberta?.td_id === a.td_id && aberta.ordem === a.ordem ? "border-zinc-900 bg-zinc-50" : "border-zinc-200 hover:border-zinc-300")}>
              <span className="flex items-center justify-between text-[15px] font-medium">{a.disciplina} · {a.turma}{a.chamada_feita && <Check className="size-4 text-emerald-600" aria-label="chamada feita" />}</span>
              <span className="text-sm text-zinc-500">{a.ordem}ª aula{a.inicio ? ` · ${a.inicio}` : ""}{a.sala ? ` · ${a.sala}` : ""}</span>
            </button>
          ))}
          {aulas.data?.professor && !aulas.data.aulas.length && <p className="text-sm text-zinc-500">Sem aula neste dia no horário publicado.</p>}
        </div>
        <div>
          {aberta && (
            <div className="mb-3 flex gap-2">
              <Botao variante={notas ? "secundario" : "primario"} onClick={() => setNotas(null)}>Chamada</Botao>
              <Botao variante={notas ? "primario" : "secundario"} onClick={() => setNotas(aberta.td_id)}>Notas</Botao>
            </div>
          )}
          {aberta && !notas && <Chamada aula={aberta} data={data} />}
          {notas && <Notas td={notas} />}
        </div>
      </div>
    </Moldura>
  );
}

function Chamada({ aula, data }: { aula: MinhaAula; data: string }) {
  const qc = useQueryClient();
  const ch = useQuery({ queryKey: ["escola", "chamada", aula.td_id, data, aula.ordem], queryFn: () => api<{ conteudo: string; tarefa: string; alunos: { matricula_id: string; aluno: string; presenca: "P" | "F" | "A" }[] }>("GET", `/v1/escola/chamada?td_id=${aula.td_id}&data=${data}&tempo=${aula.ordem}`) });
  const [mud, setMud] = useState<{ conteudo?: string; tarefa?: string; pres?: Record<string, "P" | "F" | "A"> }>({});
  const salvar = useMutation({
    mutationFn: () => api<{ avisados: number }>("PUT", "/v1/escola/chamada", { td_id: aula.td_id, data, tempo: aula.ordem, conteudo: mud.conteudo ?? ch.data!.conteudo, tarefa: mud.tarefa ?? ch.data!.tarefa, presencas: ch.data!.alunos.map((x) => ({ matricula_id: x.matricula_id, presenca: mud.pres?.[x.matricula_id] ?? x.presenca })) }),
    onSuccess: () => {
      setMud({});
      void qc.invalidateQueries({ queryKey: ["escola"] });
    },
  });
  if (!ch.data) return null;
  const pres = (id: string, p: "P" | "F" | "A") => mud.pres?.[id] ?? p;
  const ciclo = { P: "F", F: "A", A: "P" } as const;
  return (
    <Cartao className="p-6">
      <h3 className="mb-4 text-lg font-semibold">{aula.disciplina} · {aula.turma}</h3>
      <ul className="mb-6 divide-y divide-zinc-100">
        {ch.data.alunos.map((al) => {
          const p = pres(al.matricula_id, al.presenca);
          return (
            <li key={al.matricula_id} className="flex items-center justify-between py-2.5">
              <span className="text-[15px]">{al.aluno}</span>
              <button type="button" aria-label={`Presença de ${al.aluno}: ${p}`} onClick={() => setMud({ ...mud, pres: { ...mud.pres, [al.matricula_id]: ciclo[p] } })} className={cn("h-10 w-24 rounded-xl text-sm font-medium transition-colors", p === "P" ? "bg-emerald-50 text-emerald-700" : p === "F" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700")}>
                {p === "P" ? "Presente" : p === "F" ? "Falta" : "Atraso"}
              </button>
            </li>
          );
        })}
      </ul>
      <label className="mb-1.5 block text-sm font-medium text-zinc-800">Conteúdo da aula</label>
      <TextoComVoz rows={3} valor={mud.conteudo ?? ch.data.conteudo} aoMudar={(v) => setMud({ ...mud, conteudo: v })} className="mb-4 w-full rounded-xl border border-zinc-200 p-3 text-[15px]" />
      <label className="mb-1.5 block text-sm font-medium text-zinc-800">Tarefa</label>
      <TextoComVoz rows={2} valor={mud.tarefa ?? ch.data.tarefa} aoMudar={(v) => setMud({ ...mud, tarefa: v })} className="w-full rounded-xl border border-zinc-200 p-3 text-[15px]" />
      {msg(salvar.error) && <div className="mt-3"><Aviso>{msg(salvar.error)}</Aviso></div>}
      {salvar.isSuccess && <div className="mt-3"><Aviso tipo="ok">Chamada salva{salvar.data.avisados ? `; ${salvar.data.avisados} responsável(is) avisado(s) no WhatsApp` : ""}.</Aviso></div>}
      <Botao className="mt-4" tamanho="lg" carregando={salvar.isPending} onClick={() => salvar.mutate()}>Salvar chamada</Botao>
    </Cartao>
  );
}

interface MapaNotas { config: { tipo: string; periodos: number; conceitos: { conceito: string }[] }; avaliacoes: { id: string; periodo: number; nome: string; peso: number }[]; alunos: { matricula_id: string; aluno: string; notas: Record<string, { valor: number | null; conceito: string | null }>; medias: (number | null)[]; situacao: string; frequencia: number }[] }

function Notas({ td }: { td: string }) {
  const qc = useQueryClient();
  const m = useQuery({ queryKey: ["escola", "notas", td], queryFn: () => api<MapaNotas>("GET", `/v1/escola/diario/${td}/notas`) });
  const [nova, setNova] = useState({ nome: "", periodo: "1", peso: "1" });
  const [edit, setEdit] = useState<Record<string, string>>({});
  const criar = useMutation({ mutationFn: () => api("POST", `/v1/escola/diario/${td}/avaliacoes`, { nome: nova.nome, periodo: Number(nova.periodo), peso: Number(nova.peso) || 1 }), onSuccess: () => { setNova({ nome: "", periodo: nova.periodo, peso: "1" }); void qc.invalidateQueries({ queryKey: ["escola", "notas", td] }); } });
  const salvar = useMutation({
    mutationFn: async () => {
      const porAv = new Map<string, { matricula_id: string; valor?: number | null; conceito?: string | null }[]>();
      for (const [k, v] of Object.entries(edit)) {
        const [av, mat] = k.split("|") as [string, string];
        const item = m.data!.config.tipo === "conceito" ? { matricula_id: mat, conceito: v.trim() || null } : { matricula_id: mat, valor: v.trim() === "" ? null : Number(v.replace(",", ".")) };
        porAv.set(av, [...(porAv.get(av) ?? []), item]);
      }
      for (const [av, itens] of porAv) await api("PUT", `/v1/escola/avaliacoes/${av}/notas`, itens);
    },
    onSuccess: () => { setEdit({}); void qc.invalidateQueries({ queryKey: ["escola", "notas", td] }); },
  });
  if (!m.data) return null;
  const d = m.data;
  return (
    <Cartao className="overflow-x-auto p-6">
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Campo rotulo="Nova avaliação" placeholder="Prova 1" value={nova.nome} onChange={(e) => setNova({ ...nova, nome: e.target.value })} />
        <select aria-label="Período" className={sel} value={nova.periodo} onChange={(e) => setNova({ ...nova, periodo: e.target.value })}>
          {Array.from({ length: d.config.periodos }, (_, i) => <option key={i} value={i + 1}>{i + 1}º período</option>)}
        </select>
        <Campo rotulo="Peso" inputMode="numeric" value={nova.peso} onChange={(e) => setNova({ ...nova, peso: e.target.value })} className="w-20" />
        <Botao variante="secundario" disabled={!nova.nome.trim()} carregando={criar.isPending} onClick={() => criar.mutate()}>Criar</Botao>
      </div>
      <table className="w-full text-left text-[15px]">
        <thead>
          <tr className="text-sm text-zinc-500">
            <th className="py-2 font-medium">Aluno</th>
            {d.avaliacoes.map((a) => <th key={a.id} className="py-2 font-medium">{a.nome}<span className="block text-xs">{a.periodo}º · peso {a.peso}</span></th>)}
            <th className="py-2 font-medium">Médias</th>
            <th className="py-2 font-medium">Frequência</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {d.alunos.map((al) => (
            <tr key={al.matricula_id}>
              <td className="py-2">{al.aluno}</td>
              {d.avaliacoes.map((a) => {
                const k = `${a.id}|${al.matricula_id}`;
                const n = al.notas[a.id];
                const v = edit[k] ?? (d.config.tipo === "conceito" ? (n?.conceito ?? "") : n?.valor != null ? String(n.valor) : "");
                return <td key={a.id} className="py-2"><input aria-label={`${a.nome} de ${al.aluno}`} inputMode={d.config.tipo === "conceito" ? "text" : "decimal"} className="h-9 w-16 rounded-lg border border-zinc-200 px-2 text-center" value={v} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} /></td>;
              })}
              <td className="py-2 text-sm tabular-nums">{al.medias.map((x) => (x == null ? "–" : x.toLocaleString("pt-BR"))).join(" · ")}</td>
              <td className="py-2 text-sm tabular-nums">{al.frequencia}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {msg(salvar.error ?? criar.error) && <div className="mt-3"><Aviso>{msg(salvar.error ?? criar.error)}</Aviso></div>}
      <Botao className="mt-4" disabled={!Object.keys(edit).length} carregando={salvar.isPending} onClick={() => salvar.mutate()}>Salvar notas</Botao>
    </Cartao>
  );
}

// ================================================================ recados
export function RecadosTela() {
  const qc = useQueryClient();
  const turmas = useLista<Turma>("/v1/escola/turmas");
  const lista = useQuery({ queryKey: ["escola", "recados"], queryFn: () => api<{ id: string; titulo: string; texto: string; alvo: string; criado_em: number; total: number; lidos: number; enviados_whatsapp: number }[]>("GET", "/v1/escola/recados") });
  const [f, setF] = useState({ titulo: "", texto: "", alvo: "turma", alvo_id: "" });
  const enviar = useMutation({ mutationFn: () => api<{ destinatarios: number }>("POST", "/v1/escola/recados", { titulo: f.titulo, texto: f.texto, alvo: f.alvo, alvo_id: f.alvo === "escola" ? null : f.alvo_id || null, whatsapp: true }), onSuccess: () => { setF({ ...f, titulo: "", texto: "" }); void qc.invalidateQueries({ queryKey: ["escola", "recados"] }); } });
  return (
    <Moldura caminho="/escola/recados" titulo="Recados" descricao="O recado chega na área do aluno, com cópia no WhatsApp, e você vê quem leu.">
      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <Cartao className="p-6">
          <h3 className="mb-4 text-lg font-semibold">Novo recado</h3>
          <div className="flex flex-col gap-4">
            <div className="flex gap-2">
              <select aria-label="Para" className={sel} value={f.alvo} onChange={(e) => setF({ ...f, alvo: e.target.value })}>
                <option value="turma">Uma turma</option>
                <option value="escola">A escola toda</option>
              </select>
              {f.alvo === "turma" && (
                <select aria-label="Turma" className={cn(sel, "flex-1")} value={f.alvo_id} onChange={(e) => setF({ ...f, alvo_id: e.target.value })}>
                  <option value="">Escolha a turma</option>
                  {turmas.data?.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                </select>
              )}
            </div>
            <Campo rotulo="Título" value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value })} />
            <div>
              <label className="mb-1.5 block text-sm font-medium text-zinc-800">Recado</label>
              <TextoComVoz rows={5} valor={f.texto} aoMudar={(v) => setF({ ...f, texto: v })} className="w-full rounded-xl border border-zinc-200 p-3 text-[15px]" />
            </div>
          </div>
          {msg(enviar.error) && <div className="mt-3"><Aviso>{msg(enviar.error)}</Aviso></div>}
          {enviar.isSuccess && <div className="mt-3"><Aviso tipo="ok">Recado enviado para {enviar.data.destinatarios} aluno(s).</Aviso></div>}
          <Botao className="mt-4" tamanho="lg" disabled={!f.titulo.trim() || !f.texto.trim() || (f.alvo === "turma" && !f.alvo_id)} carregando={enviar.isPending} onClick={() => enviar.mutate()}><Send className="size-4" aria-hidden /> Enviar</Botao>
        </Cartao>
        <div className="flex flex-col gap-3">
          {lista.data?.map((r) => (
            <Cartao key={r.id} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <span className="text-[15px] font-medium">{r.titulo}</span>
                <Selo tom={r.lidos === r.total && r.total > 0 ? "marca" : "neutro"}>{r.lidos} de {r.total} leram</Selo>
              </div>
              <p className="mt-1 line-clamp-2 text-sm text-zinc-500">{r.texto}</p>
            </Cartao>
          ))}
        </div>
      </div>
    </Moldura>
  );
}
