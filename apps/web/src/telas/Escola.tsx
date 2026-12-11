import { anoEmCurso } from "./escolaAno";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GraduationCap, Plus, Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { reais } from "../ui/numeros";
import { Abas } from "../ui/painel";
import { ConferenciasLdb } from "./EscolaConferencias";
import { RematriculaTela } from "./EscolaRematricula";
import { EducacensoTela } from "./EscolaEducacenso";
import { DiplomaTela } from "./EscolaDiploma";
import { ResponsaveisDoAluno } from "./EscolaPais";

/** Secretaria escolar (spec 91 §3.1): turmas e matrículas, cadastros, configuração da avaliação. */

export const ABAS_ESCOLA = [
  { caminho: "/escola", nome: "Turmas e matrículas" },
  { caminho: "/escola/cadastros", nome: "Cadastros" },
  { caminho: "/escola/avaliacao", nome: "Avaliação" },
  { caminho: "/escola/horario", nome: "Horário" },
  { caminho: "/escola/diario", nome: "Diário" },
  { caminho: "/escola/recados", nome: "Recados" },
  { caminho: "/escola/diario/mural", nome: "Mural" },
  { caminho: "/escola/rematricula", nome: "Rematrícula" },
  { caminho: "/escola/conferencias", nome: "Conferências" },
  { caminho: "/escola/educacenso", nome: "Educacenso" },
  { caminho: "/escola/diploma", nome: "Diploma" },
];

const msg = (e: unknown) => (e instanceof ErroApi ? e.message : e ? "Algo deu errado. Tente de novo." : null);
const sel = "h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px] focus:border-zinc-400 focus:outline-none";

export interface Turma { id: string; nome: string; turno: string; ano_id: string; serie_id: string | null; curso_id: string | null; capacidade: number | null; oferta: boolean; mensalidade: number | null }
export interface Ano { id: string; nome: string; inicio: string; fim: string; situacao: string }
interface Pessoa { id: string; nome: string }

export const TURNOS: Record<string, string> = { manha: "Manhã", tarde: "Tarde", noite: "Noite", integral: "Integral" };
export const useLista = <T,>(caminho: string) => useQuery({ queryKey: ["escola", caminho], queryFn: () => api<T[]>("GET", caminho) });

export function TelaEscola({ caminho }: { caminho: string }) {
  return (
    <div className="max-w-6xl">
      <Titulo titulo="Escola" descricao="Turmas, matrículas, mensalidades, horário, diário e recados num lugar só." />
      <Abas abas={ABAS_ESCOLA} atual={caminho.split("?")[0]!} />
      {caminho.startsWith("/escola/cadastros") ? <Cadastros /> : caminho.startsWith("/escola/avaliacao") ? <ConfigAvaliacao /> : caminho.startsWith("/escola/conferencias") ? <ConferenciasLdb /> : caminho.startsWith("/escola/rematricula") ? <RematriculaTela /> : caminho.startsWith("/escola/educacenso") ? <EducacensoTela /> : caminho.startsWith("/escola/diploma") ? <DiplomaTela /> : <TurmasMatriculas />}
    </div>
  );
}

// ---------------------------------------------------------------- turmas e matrículas
function TurmasMatriculas() {
  const anos = useLista<Ano>("/v1/escola/anos");
  const [ano, setAno] = useState<string>("");
  const anoAtual = ano || anoEmCurso(anos.data)?.id || "";
  const turmas = useQuery({ queryKey: ["escola", "turmas", anoAtual], queryFn: () => api<Turma[]>("GET", `/v1/escola/turmas?ano_id=${anoAtual}`), enabled: !!anoAtual });
  const [turma, setTurma] = useState<string | null>(null);
  if (anos.data && !anos.data.length)
    return (
      <Cartao className="p-8">
        <p className="text-[15px] text-zinc-700">Comece pelos cadastros: o ano letivo, os tempos de aula, as disciplinas, os professores e as turmas.</p>
        <a href="#/escola/cadastros" className="mt-4 inline-block text-sm font-medium text-zinc-900 underline">Ir para os cadastros</a>
      </Cartao>
    );
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div className="flex flex-col gap-3">
        <select aria-label="Ano letivo" className={sel} value={anoAtual} onChange={(e) => setAno(e.target.value)}>
          {anos.data?.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
        </select>
        {turmas.data?.map((t) => (
          <button key={t.id} type="button" onClick={() => setTurma(t.id)} className={cn("flex items-center justify-between rounded-2xl border px-4 py-3 text-left transition-colors", turma === t.id ? "border-zinc-900 bg-zinc-50" : "border-zinc-200 hover:border-zinc-300")}>
            <span>
              <span className="block text-[15px] font-medium">{t.nome}</span>
              <span className="text-sm text-zinc-500">{TURNOS[t.turno]}{t.oferta ? " · disciplina ofertada" : ""}</span>
            </span>
            <GraduationCap className="size-4 text-zinc-400" aria-hidden />
          </button>
        ))}
        {turmas.data && !turmas.data.length && <p className="text-sm text-zinc-500">Nenhuma turma neste ano. Cadastre em Cadastros › Turmas.</p>}
      </div>
      {turma ? <DetalheTurma turma={turmas.data!.find((t) => t.id === turma)!} /> : <Cartao className="p-8 text-[15px] text-zinc-500">Escolha uma turma para ver os alunos e matricular.</Cartao>}
    </div>
  );
}

interface Matricula { id: string; numero: number; situacao: string; aluno_id: string; aluno: string; telefone: string | null; desconto_pct: number; bolsa_pct: number }

function DetalheTurma({ turma }: { turma: Turma }) {
  const qc = useQueryClient();
  const mats = useQuery({ queryKey: ["escola", "matriculas", turma.id], queryFn: () => api<Matricula[]>("GET", `/v1/escola/matriculas?turma_id=${turma.id}`) });
  const [nova, setNova] = useState(false);
  const [resp, setResp] = useState<string | null>(null);
  const situacao = useMutation({ mutationFn: (v: { id: string; situacao: string }) => api("PATCH", `/v1/escola/matriculas/${v.id}`, { situacao: v.situacao }), onSuccess: () => qc.invalidateQueries({ queryKey: ["escola", "matriculas", turma.id] }) });
  const ativas = mats.data?.filter((m) => m.situacao === "ativa") ?? [];
  return (
    <Cartao className="p-6">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold">{turma.nome}</h2>
          <p className="text-sm text-zinc-500">{ativas.length} aluno(s){turma.capacidade ? ` de ${turma.capacidade} vagas` : ""}</p>
        </div>
        <Botao onClick={() => setNova(true)}><UserPlus className="size-4" aria-hidden /> Matricular</Botao>
      </div>
      {nova && <NovaMatricula turma={turma} aoFechar={() => setNova(false)} />}
      <ul className="divide-y divide-zinc-100">
        {mats.data?.map((m) => (
          <li key={m.id} className="py-3">
            <div className="flex items-center justify-between gap-3">
            <span>
              <span className="block text-[15px] font-medium">{m.aluno}</span>
              <span className="text-sm text-zinc-500">Nº {m.numero}{m.desconto_pct ? ` · desconto ${m.desconto_pct}%` : ""}{m.bolsa_pct ? ` · bolsa ${m.bolsa_pct}%` : ""}</span>
            </span>
            <span className="flex items-center gap-2">
              <button type="button" onClick={() => setResp(resp === m.aluno_id ? null : m.aluno_id)} className="text-sm font-medium text-zinc-700 underline">Responsáveis</button>
              <a href={`#/escola/boletim/${m.aluno_id}`} className="text-sm font-medium text-zinc-700 underline">Boletim</a>
              <a href={`#/escola/declaracao/${m.id}`} className="text-sm font-medium text-zinc-700 underline">Declaração</a>
              {m.situacao === "ativa" ? (
                <select aria-label={`Situação de ${m.aluno}`} className={cn(sel, "h-9 text-sm")} value="ativa" onChange={(e) => situacao.mutate({ id: m.id, situacao: e.target.value })}>
                  <option value="ativa">Ativa</option>
                  <option value="trancada">Trancar</option>
                  <option value="transferida">Transferir</option>
                  <option value="cancelada">Cancelar</option>
                  <option value="concluida">Concluir</option>
                </select>
              ) : (
                <Selo tom="alerta">{m.situacao}</Selo>
              )}
            </span>
            </div>
            {resp === m.aluno_id && <ResponsaveisDoAluno alunoId={m.aluno_id} aluno={m.aluno} />}
          </li>
        ))}
      </ul>
    </Cartao>
  );
}

function NovaMatricula({ turma, aoFechar }: { turma: Turma; aoFechar: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ nome: "", telefone: "", email: "", valor: turma.mensalidade ? String(turma.mensalidade / 100) : "", dia: "10", inicio: new Date().toLocaleDateString("en-CA"), meses: "12", desconto: "0", bolsa: "0", motivo: "" });
  const [forcar, setForcar] = useState(false);
  const [acesso, setAcesso] = useState<{ login: string; senha_provisoria: string; mensagem: string } | null>(null);
  const m = useMutation({
    mutationFn: () =>
      api<{ acesso: { login: string; senha_provisoria: string; mensagem: string } | null }>("POST", "/v1/escola/matriculas", {
        turma_id: turma.id,
        aluno: { nome: f.nome, telefone: f.telefone || null, email: f.email || null },
        mensalidade: Number(f.valor) > 0 ? { valor: Math.round(Number(f.valor.replace(",", ".")) * 100), dia_vencimento: Number(f.dia), forma: "boleto", inicio: f.inicio, meses: Number(f.meses) } : null,
        desconto_pct: Number(f.desconto) || 0,
        bolsa_pct: Number(f.bolsa) || 0,
        motivo_desconto: f.motivo || null,
        forcar,
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["escola", "matriculas", turma.id] });
      if (r.acesso) setAcesso(r.acesso);
      else aoFechar();
    },
    onError: (e) => {
      if (e instanceof ErroApi && e.codigo === "inadimplente") setForcar(true);
    },
  });
  const liquido = (Number(f.valor.replace(",", ".")) || 0) * (100 - (Number(f.desconto) || 0) - (Number(f.bolsa) || 0)) / 100;
  if (acesso)
    return (
      <Aviso tipo="ok">
        <span className="block font-medium">Matrícula feita. Login da área do aluno:</span>
        <span className="mt-1 block">Login: {acesso.login} · Senha provisória: <strong>{acesso.senha_provisoria}</strong></span>
        <span className="mt-1 block text-sm">Aluno menor de idade: entregue o login ao responsável.</span>
        <Botao variante="secundario" className="mt-3" onClick={aoFechar}>Fechar</Botao>
      </Aviso>
    );
  return (
    <div className="mb-6 rounded-2xl border border-zinc-200 bg-zinc-50 p-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <Campo rotulo="Nome do aluno" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />
        <Campo rotulo="WhatsApp" value={f.telefone} onChange={(e) => setF({ ...f, telefone: e.target.value })} placeholder="(62) 99999-0000" />
        <Campo rotulo="E-mail" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Campo rotulo="Mensalidade (R$)" inputMode="decimal" value={f.valor} onChange={(e) => setF({ ...f, valor: e.target.value })} />
        <Campo rotulo="Dia do vencimento" inputMode="numeric" value={f.dia} onChange={(e) => setF({ ...f, dia: e.target.value })} />
        <Campo rotulo="Meses" inputMode="numeric" value={f.meses} onChange={(e) => setF({ ...f, meses: e.target.value })} />
        <Campo rotulo="Desconto (%)" inputMode="numeric" value={f.desconto} onChange={(e) => setF({ ...f, desconto: e.target.value })} ajuda="Ex.: irmão" />
        <Campo rotulo="Bolsa (%)" inputMode="numeric" value={f.bolsa} onChange={(e) => setF({ ...f, bolsa: e.target.value })} />
        <Campo rotulo="Motivo do desconto" value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })} />
      </div>
      {liquido > 0 && <p className="mt-3 text-sm text-zinc-600">Mensalidade com desconto: <strong>{reais(Math.round(liquido * 100))}</strong></p>}
      {msg(m.error) && <div className="mt-3"><Aviso>{msg(m.error)}{forcar ? " Clique em Matricular de novo para confirmar." : ""}</Aviso></div>}
      <div className="mt-4 flex gap-2">
        <Botao carregando={m.isPending} disabled={f.nome.trim().length < 2} onClick={() => m.mutate()}>Matricular</Botao>
        <Botao variante="secundario" onClick={aoFechar}>Cancelar</Botao>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- cadastros
type DefCampo = { nome: string; rotulo: string; tipo?: "texto" | "numero" | "data" | "dinheiro" | "lista" | "sim"; opcoes?: { valor: string; nome: string }[]; ajuda?: string };

/** Lista simples com criar e apagar (anos, cursos, disciplinas, salas, tempos, professores, turmas). */
export function ListaCadastro<T extends { id: string }>({ titulo, caminho, campos, resumo, padrao = {} }: { titulo: string; caminho: string; campos: DefCampo[]; resumo: (x: T) => string; padrao?: Record<string, unknown> }) {
  const qc = useQueryClient();
  const lista = useLista<T>(caminho);
  const [f, setF] = useState<Record<string, string>>({});
  const criar = useMutation({
    mutationFn: () => {
      const corpo: Record<string, unknown> = { ...padrao };
      for (const c of campos) {
        const v = f[c.nome] ?? "";
        if (c.tipo === "sim") corpo[c.nome] = v === "1";
        else if (v === "") continue;
        else if (c.tipo === "numero") corpo[c.nome] = Number(v);
        else if (c.tipo === "dinheiro") corpo[c.nome] = Math.round(Number(v.replace(",", ".")) * 100);
        else corpo[c.nome] = v;
      }
      return api("POST", caminho, corpo);
    },
    onSuccess: () => {
      setF({});
      void qc.invalidateQueries({ queryKey: ["escola"] });
    },
  });
  const apagar = useMutation({ mutationFn: (id: string) => api("DELETE", `${caminho}/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["escola"] }) });
  return (
    <Cartao className="p-6">
      <h3 className="mb-4 text-lg font-semibold">{titulo}</h3>
      <ul className="mb-4 divide-y divide-zinc-100">
        {lista.data?.map((x) => (
          <li key={x.id} className="flex items-center justify-between py-2 text-[15px]">
            <span>{resumo(x)}</span>
            <button type="button" aria-label={`Apagar ${resumo(x)}`} onClick={() => apagar.mutate(x.id)} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800"><Trash2 className="size-4" /></button>
          </li>
        ))}
        {lista.data && !lista.data.length && <li className="py-2 text-sm text-zinc-500">Nada cadastrado ainda.</li>}
      </ul>
      <div className="grid gap-3 sm:grid-cols-2">
        {campos.map((c) =>
          c.tipo === "lista" || c.tipo === "sim" ? (
            <label key={c.nome} className="flex flex-col gap-2 text-sm font-medium text-zinc-800">
              {c.rotulo}
              <select aria-label={c.rotulo} className={sel} value={f[c.nome] ?? ""} onChange={(e) => setF({ ...f, [c.nome]: e.target.value })}>
                <option value="">{c.tipo === "sim" ? "Não" : "Escolha"}</option>
                {(c.tipo === "sim" ? [{ valor: "1", nome: "Sim" }] : (c.opcoes ?? [])).map((o) => <option key={o.valor} value={o.valor}>{o.nome}</option>)}
              </select>
            </label>
          ) : (
            <Campo key={c.nome} rotulo={c.rotulo} type={c.tipo === "data" ? "date" : "text"} inputMode={c.tipo === "numero" || c.tipo === "dinheiro" ? "decimal" : undefined} value={f[c.nome] ?? ""} onChange={(e) => setF({ ...f, [c.nome]: e.target.value })} ajuda={c.ajuda} />
          ),
        )}
      </div>
      {msg(criar.error) && <div className="mt-3"><Aviso>{msg(criar.error)}</Aviso></div>}
      <Botao className="mt-4" variante="secundario" carregando={criar.isPending} onClick={() => criar.mutate()}><Plus className="size-4" aria-hidden /> Adicionar</Botao>
    </Cartao>
  );
}

const NIVEIS = [
  { valor: "infantil", nome: "Educação infantil" }, { valor: "fundamental", nome: "Ensino fundamental" }, { valor: "medio", nome: "Ensino médio" },
  { valor: "superior", nome: "Ensino superior (faculdade)" }, { valor: "tecnico", nome: "Técnico" }, { valor: "livre", nome: "Curso livre" },
];

function Cadastros() {
  const anos = useLista<Ano>("/v1/escola/anos");
  const cursos = useLista<{ id: string; nome: string; nivel: string }>("/v1/escola/cursos");
  const series = useLista<{ id: string; nome: string; curso_id: string }>("/v1/escola/series");
  const salas = useLista<Pessoa>("/v1/escola/salas");
  const op = (xs: { id: string; nome: string }[] | undefined) => (xs ?? []).map((x) => ({ valor: x.id, nome: x.nome }));
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <ListaCadastro<Ano & { minutos_por_dia: number }> titulo="Ano letivo (ou semestre)" caminho="/v1/escola/anos" padrao={{ periodos: [], sem_aula: [] }} resumo={(a) => `${a.nome} · ${a.inicio.split("-").reverse().join("/")} a ${a.fim.split("-").reverse().join("/")}`} campos={[{ nome: "nome", rotulo: "Nome" }, { nome: "inicio", rotulo: "Início", tipo: "data" }, { nome: "fim", rotulo: "Fim", tipo: "data" }, { nome: "minutos_por_dia", rotulo: "Minutos de aula por dia", tipo: "numero", ajuda: "Para a conta da LDB (200 dias, 800 horas)" }]} />
      <ListaCadastro<{ id: string; turno: string; ordem: number; inicio: string; fim: string }> titulo="Tempos de aula" caminho="/v1/escola/tempos" resumo={(t) => `${TURNOS[t.turno]} · ${t.ordem}ª aula · ${t.inicio} às ${t.fim}`} campos={[{ nome: "turno", rotulo: "Turno", tipo: "lista", opcoes: Object.entries(TURNOS).map(([valor, nome]) => ({ valor, nome })) }, { nome: "ordem", rotulo: "Ordem (1, 2, 3...)", tipo: "numero" }, { nome: "inicio", rotulo: "Início (HH:MM)" }, { nome: "fim", rotulo: "Fim (HH:MM)" }]} />
      <ListaCadastro<{ id: string; nome: string; nivel: string }> titulo="Cursos e níveis" caminho="/v1/escola/cursos" resumo={(c) => `${c.nome} · ${NIVEIS.find((n) => n.valor === c.nivel)?.nome ?? c.nivel}`} campos={[{ nome: "nome", rotulo: "Nome" }, { nome: "nivel", rotulo: "Nível", tipo: "lista", opcoes: NIVEIS }, { nome: "creditos_max", rotulo: "Créditos máximos por semestre (faculdade)", tipo: "numero" }]} />
      <ListaCadastro<{ id: string; nome: string; curso_id: string; mensalidade: number | null }> titulo="Séries / períodos" caminho="/v1/escola/series" resumo={(s) => `${s.nome}${s.mensalidade ? ` · ${reais(s.mensalidade)}` : ""}`} campos={[{ nome: "curso_id", rotulo: "Curso", tipo: "lista", opcoes: op(cursos.data) }, { nome: "nome", rotulo: "Nome (6º ano, 3º semestre)" }, { nome: "ordem", rotulo: "Ordem", tipo: "numero" }, { nome: "mensalidade", rotulo: "Mensalidade (R$)", tipo: "dinheiro" }]} />
      <ListaCadastro<{ id: string; nome: string; creditos: number; semestre: number; tipo_sala: string | null }> titulo="Disciplinas" caminho="/v1/escola/disciplinas" resumo={(d) => `${d.nome}${d.creditos ? ` · ${d.creditos} créditos` : ""}${d.tipo_sala ? ` · ${d.tipo_sala}` : ""}`} campos={[{ nome: "nome", rotulo: "Nome" }, { nome: "curso_id", rotulo: "Curso", tipo: "lista", opcoes: op(cursos.data) }, { nome: "creditos", rotulo: "Créditos (faculdade)", tipo: "numero" }, { nome: "semestre", rotulo: "Semestre da matriz", tipo: "numero" }, { nome: "tipo_sala", rotulo: "Sala especial (laboratorio, quadra)" }, { nome: "pesada", rotulo: "Evitar na última aula", tipo: "sim" }]} />
      <ListaCadastro<{ id: string; nome: string; tipo: string | null }> titulo="Salas" caminho="/v1/escola/salas" resumo={(s) => `${s.nome}${s.tipo ? ` · ${s.tipo}` : ""}`} campos={[{ nome: "nome", rotulo: "Nome" }, { nome: "tipo", rotulo: "Tipo (laboratorio, quadra...)" }, { nome: "capacidade", rotulo: "Capacidade", tipo: "numero" }]} />
      <ListaCadastro<{ id: string; nome: string; max_semana: number | null }> titulo="Professores" caminho="/v1/escola/professores" resumo={(p) => `${p.nome}${p.max_semana ? ` · até ${p.max_semana} aulas` : ""}`} campos={[{ nome: "nome", rotulo: "Nome" }, { nome: "telefone", rotulo: "WhatsApp" }, { nome: "max_semana", rotulo: "Aulas por semana (máximo)", tipo: "numero" }, { nome: "max_dia", rotulo: "Aulas por dia (máximo)", tipo: "numero" }]} />
      <ListaCadastro<Turma> titulo="Turmas" caminho="/v1/escola/turmas" resumo={(t) => `${t.nome} · ${TURNOS[t.turno]}${t.oferta ? " · ofertada" : ""}`} campos={[{ nome: "ano_id", rotulo: "Ano letivo", tipo: "lista", opcoes: op(anos.data) }, { nome: "nome", rotulo: "Nome (6º A)" }, { nome: "turno", rotulo: "Turno", tipo: "lista", opcoes: Object.entries(TURNOS).map(([valor, nome]) => ({ valor, nome })) }, { nome: "serie_id", rotulo: "Série", tipo: "lista", opcoes: op(series.data) }, { nome: "curso_id", rotulo: "Curso (turma ofertada)", tipo: "lista", opcoes: op(cursos.data) }, { nome: "sala_id", rotulo: "Sala fixa", tipo: "lista", opcoes: op(salas.data) }, { nome: "capacidade", rotulo: "Vagas", tipo: "numero" }, { nome: "oferta", rotulo: "Turma de uma disciplina (faculdade, curso livre)", tipo: "sim" }]} />
      <div className="lg:col-span-2"><DisciplinasDaTurma /></div>
    </div>
  );
}

/** Disciplinas da turma com professor e aulas por semana (vem da grade da série; a coordenação escolhe o professor). */
function DisciplinasDaTurma() {
  const qc = useQueryClient();
  const turmas = useLista<Turma>("/v1/escola/turmas");
  const disc = useLista<Pessoa>("/v1/escola/disciplinas");
  const profs = useLista<Pessoa>("/v1/escola/professores");
  const [turma, setTurma] = useState("");
  const tds = useQuery({ queryKey: ["escola", "td", turma], queryFn: () => api<{ disciplina_id: string; professor_id: string | null; aulas_semana: number; dupla: boolean }[]>("GET", `/v1/escola/turmas/${turma}/disciplinas`), enabled: !!turma });
  const [linhas, setLinhas] = useState<{ disciplina_id: string; professor_id: string | null; aulas_semana: number; dupla: boolean }[] | null>(null);
  const atuais = linhas ?? tds.data ?? [];
  const salvar = useMutation({ mutationFn: () => api("PUT", `/v1/escola/turmas/${turma}/disciplinas`, atuais), onSuccess: () => { setLinhas(null); void qc.invalidateQueries({ queryKey: ["escola", "td", turma] }); } });
  const daGrade = useMutation({ mutationFn: () => api("POST", `/v1/escola/turmas/${turma}/da-grade`), onSuccess: () => { setLinhas(null); void qc.invalidateQueries({ queryKey: ["escola", "td", turma] }); } });
  return (
    <Cartao className="p-6">
      <h3 className="mb-4 text-lg font-semibold">Disciplinas e professores da turma</h3>
      <select aria-label="Turma" className={cn(sel, "mb-4 w-full sm:w-80")} value={turma} onChange={(e) => { setTurma(e.target.value); setLinhas(null); }}>
        <option value="">Escolha a turma</option>
        {turmas.data?.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
      </select>
      {turma && (
        <>
          <div className="flex flex-col gap-2">
            {atuais.map((l, i) => (
              <div key={l.disciplina_id} className="grid grid-cols-[1fr_1fr_120px_40px] items-center gap-2">
                <span className="text-[15px]">{disc.data?.find((d) => d.id === l.disciplina_id)?.nome}</span>
                <select aria-label="Professor" className={cn(sel, "h-10")} value={l.professor_id ?? ""} onChange={(e) => setLinhas(atuais.map((x, j) => (j === i ? { ...x, professor_id: e.target.value || null } : x)))}>
                  <option value="">Sem professor</option>
                  {profs.data?.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                </select>
                <input aria-label="Aulas por semana" inputMode="numeric" className={cn(sel, "h-10")} value={l.aulas_semana} onChange={(e) => setLinhas(atuais.map((x, j) => (j === i ? { ...x, aulas_semana: Number(e.target.value) || 0 } : x)))} />
                <button type="button" aria-label="Tirar" onClick={() => setLinhas(atuais.filter((_, j) => j !== i))} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100"><Trash2 className="size-4" /></button>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <select aria-label="Acrescentar disciplina" className={cn(sel, "h-10")} value="" onChange={(e) => e.target.value && setLinhas([...atuais, { disciplina_id: e.target.value, professor_id: null, aulas_semana: 2, dupla: false }])}>
              <option value="">+ disciplina</option>
              {disc.data?.filter((d) => !atuais.some((x) => x.disciplina_id === d.id)).map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}
            </select>
            <Botao variante="secundario" carregando={daGrade.isPending} onClick={() => daGrade.mutate()}>Trazer da grade da série</Botao>
            <Botao carregando={salvar.isPending} onClick={() => salvar.mutate()}>Salvar</Botao>
          </div>
          {msg(salvar.error ?? daGrade.error) && <div className="mt-3"><Aviso>{msg(salvar.error ?? daGrade.error)}</Aviso></div>}
        </>
      )}
    </Cartao>
  );
}

// ---------------------------------------------------------------- avaliação (página de configuração)
interface Config {
  avaliacao: { tipo: "nota" | "conceito"; periodos: 2 | 3 | 4; media_aprovacao: number; media_recuperacao: number | null; pesos_periodo: number[]; frequencia_minima: number; conceitos: { conceito: string; minimo: number }[]; parecer_descritivo: boolean; casas: number };
  aviso_falta: boolean;
  recado_whatsapp: boolean;
  sabado: boolean;
}

function ConfigAvaliacao() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["escola", "config"], queryFn: () => api<Config>("GET", "/v1/escola/config") });
  const [c, setC] = useState<Config | null>(null);
  const atual = c ?? cfg.data;
  const salvar = useMutation({ mutationFn: () => api("PUT", "/v1/escola/config", atual), onSuccess: () => { setC(null); void qc.invalidateQueries({ queryKey: ["escola", "config"] }); } });
  if (!atual) return null;
  const av = atual.avaliacao;
  const mudar = (x: Partial<Config["avaliacao"]>) => setC({ ...atual, avaliacao: { ...av, ...x } });
  return (
    <Cartao className="max-w-3xl p-8">
      <h2 className="text-xl font-semibold">Como a escola avalia</h2>
      <p className="mt-1 text-[15px] text-zinc-500">Vale para o diário, o boletim e a área do aluno. Um curso pode ter a própria regra (ex.: infantil com parecer).</p>
      <fieldset className="mt-6 flex gap-3">
        <legend className="mb-2 text-sm font-medium text-zinc-800">Tipo</legend>
        {(["nota", "conceito"] as const).map((t) => (
          <button key={t} type="button" aria-pressed={av.tipo === t} onClick={() => mudar({ tipo: t })} className={cn("rounded-xl border px-5 py-3 text-[15px] font-medium", av.tipo === t ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:border-zinc-300")}>
            {t === "nota" ? "Nota de 0 a 10" : "Conceito (A, B, C...)"}
          </button>
        ))}
      </fieldset>
      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <label className="flex flex-col gap-2 text-sm font-medium text-zinc-800">
          Períodos
          <select aria-label="Períodos" className={sel} value={av.periodos} onChange={(e) => mudar({ periodos: Number(e.target.value) as 2 | 3 | 4, pesos_periodo: [] })}>
            <option value={4}>Bimestre (4)</option>
            <option value={3}>Trimestre (3)</option>
            <option value={2}>Semestre (2)</option>
          </select>
        </label>
        <Campo rotulo="Média para passar" inputMode="decimal" value={String(av.media_aprovacao)} onChange={(e) => mudar({ media_aprovacao: Number(e.target.value.replace(",", ".")) || 0 })} />
        <Campo rotulo="Frequência mínima (%)" inputMode="numeric" value={String(av.frequencia_minima)} onChange={(e) => mudar({ frequencia_minima: Number(e.target.value) || 0 })} ajuda="A lei pede 75%" />
      </div>
      {av.tipo === "conceito" && (
        <div className="mt-6">
          <p className="mb-2 text-sm font-medium text-zinc-800">Conceitos (a partir de qual nota)</p>
          <div className="flex flex-wrap gap-3">
            {av.conceitos.map((k, i) => (
              <span key={i} className="flex items-center gap-2 rounded-xl border border-zinc-200 px-3 py-2">
                <input aria-label="Conceito" className="w-16 bg-transparent text-[15px] font-medium focus:outline-none" value={k.conceito} onChange={(e) => mudar({ conceitos: av.conceitos.map((x, j) => (j === i ? { ...x, conceito: e.target.value } : x)) })} />
                <input aria-label="A partir de" inputMode="decimal" className="w-12 bg-transparent text-[15px] text-zinc-500 focus:outline-none" value={k.minimo} onChange={(e) => mudar({ conceitos: av.conceitos.map((x, j) => (j === i ? { ...x, minimo: Number(e.target.value.replace(",", ".")) || 0 } : x)) })} />
              </span>
            ))}
          </div>
        </div>
      )}
      <div className="mt-6 flex flex-col gap-3 text-[15px]">
        <label className="flex items-center gap-3"><input type="checkbox" className="size-4" checked={av.parecer_descritivo} onChange={(e) => mudar({ parecer_descritivo: e.target.checked })} /> Parecer descritivo (educação infantil, sem nota)</label>
        <label className="flex items-center gap-3"><input type="checkbox" className="size-4" checked={atual.aviso_falta} onChange={(e) => setC({ ...atual, aviso_falta: e.target.checked })} /> Avisar a falta do aluno no WhatsApp</label>
        <label className="flex items-center gap-3"><input type="checkbox" className="size-4" checked={atual.recado_whatsapp} onChange={(e) => setC({ ...atual, recado_whatsapp: e.target.checked })} /> Mandar cópia dos recados no WhatsApp</label>
        <label className="flex items-center gap-3"><input type="checkbox" className="size-4" checked={atual.sabado} onChange={(e) => setC({ ...atual, sabado: e.target.checked })} /> Tem aula no sábado</label>
      </div>
      {msg(salvar.error) && <div className="mt-4"><Aviso>{msg(salvar.error)}</Aviso></div>}
      {salvar.isSuccess && !c && <div className="mt-4"><Aviso tipo="ok">Configuração salva.</Aviso></div>}
      <Botao className="mt-6" tamanho="lg" carregando={salvar.isPending} disabled={!c} onClick={() => salvar.mutate()}>Salvar configuração</Botao>
    </Cartao>
  );
}

// ---------------------------------------------------------------- boletim
interface Boletim { matricula_id: string; turma: string; tipo: string; parecer: boolean; disciplinas: { td_id: string; disciplina: string; medias: (number | null)[]; media: number | null; conceito: string | null; frequencia: number; faltas: number; situacao: string; pareceres: string[] }[] }
const ROTULO: Record<string, string> = { cursando: "Cursando", aprovado: "Aprovado", recuperacao: "Recuperação", reprovado_nota: "Reprovado por nota", reprovado_falta: "Reprovado por falta", parecer: "Parecer" };

export function BoletimTela({ alunoId }: { alunoId: string }) {
  const b = useQuery({ queryKey: ["escola", "boletim", alunoId], queryFn: () => api<Boletim[]>("GET", `/v1/escola/alunos/${alunoId}/boletim`) });
  return (
    <div className="max-w-5xl">
      <Titulo titulo="Boletim" acao={<Botao variante="secundario" onClick={() => window.print()}>Imprimir</Botao>} />
      {b.data?.map((m) => <TabelaBoletim key={m.matricula_id} b={m} />)}
    </div>
  );
}

export function TabelaBoletim({ b }: { b: Boletim }) {
  const n = Math.max(...b.disciplinas.map((d) => d.medias.length), 0);
  const fmt = (x: number | null) => (x == null ? "–" : x.toLocaleString("pt-BR", { maximumFractionDigits: 1 }));
  return (
    <Cartao className="mb-6 overflow-x-auto p-6">
      <h3 className="mb-4 text-lg font-semibold">{b.turma}</h3>
      <table className="w-full text-left text-[15px]">
        <thead>
          <tr className="text-sm text-zinc-500">
            <th className="py-2 font-medium">Disciplina</th>
            {Array.from({ length: n }, (_, i) => <th key={i} className="py-2 font-medium">{i + 1}º</th>)}
            <th className="py-2 font-medium">{b.tipo === "conceito" ? "Conceito" : "Média"}</th>
            <th className="py-2 font-medium">Frequência</th>
            <th className="py-2 font-medium">Situação</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {b.disciplinas.map((d) => (
            <tr key={d.td_id}>
              <td className="py-2.5">{d.disciplina}</td>
              {d.medias.map((m, i) => <td key={i} className="py-2.5 tabular-nums">{fmt(m)}</td>)}
              <td className="py-2.5 font-medium tabular-nums">{b.tipo === "conceito" ? (d.conceito ?? "–") : fmt(d.media)}</td>
              <td className="py-2.5 tabular-nums">{d.frequencia}%</td>
              <td className="py-2.5"><Selo tom={d.situacao === "aprovado" ? "marca" : d.situacao.startsWith("reprovado") ? "alerta" : "neutro"}>{ROTULO[d.situacao] ?? d.situacao}</Selo></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Cartao>
  );
}

// ---------------------------------------------------------------- declaração de matrícula
export function DeclaracaoTela({ matriculaId }: { matriculaId: string }) {
  const d = useQuery({ queryKey: ["escola", "declaracao", matriculaId], queryFn: () => api<{ escola: string; cnpj: string | null; aluno: string; documento: string | null; turma: string; turno: string; ano: string; numero: number; situacao: string; emitida: string }>("GET", `/v1/escola/matriculas/${matriculaId}/declaracao`) });
  if (!d.data) return null;
  const x = d.data;
  const data = new Date(`${x.emitida}T12:00:00Z`).toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div className="max-w-3xl">
      <div className="mb-6 flex justify-end print:hidden"><Botao onClick={() => window.print()}>Imprimir</Botao></div>
      <Cartao className="p-12 print:border-0 print:shadow-none">
        <p className="text-center text-xl font-semibold">{x.escola}</p>
        {x.cnpj && <p className="text-center text-sm text-zinc-500">CNPJ {x.cnpj}</p>}
        <h1 className="mt-10 text-center text-2xl font-bold">Declaração de matrícula</h1>
        <p className="mt-8 text-justify text-[16px] leading-8">
          Declaramos, para os devidos fins, que <strong>{x.aluno}</strong>{x.documento ? `, documento ${x.documento},` : ""} {x.situacao === "ativa" ? "está regularmente matriculado(a)" : `teve a matrícula ${x.situacao}`} nesta instituição na turma <strong>{x.turma}</strong>, turno {TURNOS[x.turno]?.toLowerCase()}, no ano letivo de {x.ano}, sob o número de matrícula {x.numero}.
        </p>
        <p className="mt-10 text-right text-[16px]">{data}.</p>
        <div className="mt-20 text-center">
          <div className="mx-auto w-72 border-t border-zinc-400" />
          <p className="mt-2 text-sm">Secretaria escolar</p>
        </div>
      </Cartao>
    </div>
  );
}
