import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileUp, Info, UserCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { api, baixarGet, ErroApi } from "../api";
import { Aviso, Botao, Cartao, Selo, cn } from "../ui/base";

/**
 * Educacenso (spec 91 §9.6, leiaute OFICIAL do Inep): o sistema preenche o que já sabe e o formulário de cada cadastro
 * nasce do leiaute do ano (só os campos que a regra do Inep pede para aquela pessoa/turma), com o que falta primeiro.
 */
type Alvo = "escola" | "turma" | "professor" | "aluno";
interface Campo { chave: string; nome: string; obrigatorio: boolean; tipo: string; dominio?: Record<string, string>; regra?: string }
interface Cadastro { alvo: Alvo; id: string; nome: string; valores: Record<string, string>; inativos: string[]; inep_id: string | null; faltam: number }
interface Problema { alvo: string; id: string; nome: string; registro: string; campo: number | null; chave: string | null; nomeCampo: string; mensagem: string; grupo?: string[] }
interface Dados {
  leiaute: { ano: number; versao: string; situacao: string };
  ano: { id: string; nome: string };
  inep_codigo: string | null;
  resumo: string;
  problemas: Problema[];
  pessoas: Cadastro[];
  professores: { id: string; nome: string; cargo: string | null }[];
  campos: Record<Alvo, Campo[]>;
}
const NOME_ALVO: Record<Alvo, string> = { escola: "Escola", turma: "Turmas", professor: "Professores e gestão", aluno: "Alunos" };
const REGISTRO: Record<string, string> = { "00": "Identificação", "10": "Infraestrutura", "20": "Turma", "30": "Dados pessoais", "40": "Gestão", "50": "Docência", "60": "Matrícula" };
const msg = (e: unknown) => (e instanceof ErroApi ? e.message : e ? "Algo deu errado. Tente de novo." : null);
const paraIso = (s: string) => (/^\d{2}\/\d{2}\/\d{4}$/.test(s) ? s.split("/").reverse().join("-") : s);

async function baixar(url: string, nome: string) {
  const b = await baixarGet(url);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(b);
  a.download = nome;
  a.click();
}

export function EducacensoTela() {
  const qc = useQueryClient();
  const d = useQuery({ queryKey: ["escola", "educacenso"], queryFn: () => api<Dados>("GET", "/v1/escola/educacenso") });
  const [aberto, setAberto] = useState<string | null>(null);
  const [inep, setInep] = useState<string>("");
  const [retorno, setRetorno] = useState<string | null>(null);
  const recarregar = () => void qc.invalidateQueries({ queryKey: ["escola", "educacenso"] });
  const salvarInep = useMutation({
    mutationFn: async () => {
      const cfg = await api<Record<string, unknown>>("GET", "/v1/escola/config");
      return api("PUT", "/v1/escola/config", { avaliacao: cfg.avaliacao, aviso_falta: cfg.aviso_falta, recado_whatsapp: cfg.recado_whatsapp, sabado: cfg.sabado, inep_codigo: inep });
    },
    onSuccess: recarregar,
  });
  const importar = useMutation({
    mutationFn: async (f: File) => api<{ lidos: number; gravados: number; sem_correspondencia: string[] }>("POST", "/v1/escola/educacenso/retorno", { texto: new TextDecoder("latin1").decode(await f.arrayBuffer()) }),
    onSuccess: (r) => {
      setRetorno(`${r.gravados} de ${r.lidos} códigos do Inep gravados${r.sem_correspondencia.length ? `; ${r.sem_correspondencia.length} sem correspondência` : ""}.`);
      recarregar();
    },
  });
  const gestor = useMutation({
    mutationFn: async ({ novo, antigo }: { novo: string; antigo: string | null }) => {
      if (antigo && antigo !== novo) await api("PUT", `/v1/escola/educacenso/professor/${antigo}`, { "40.5": null, "40.6": null, "40.7": null });
      if (novo) await api("PUT", `/v1/escola/educacenso/professor/${novo}`, { "40.5": "1" });
    },
    onSuccess: recarregar,
  });
  if (!d.data) return <Cartao className="text-zinc-500">{d.error ? msg(d.error) : "Carregando…"}</Cartao>;
  const x = d.data;
  const diretor = x.professores.find((p) => p.cargo === "1") ?? null;
  const q = `ano_id=${x.ano.id}`;
  return (
    <div className="grid gap-4">
      <Cartao className="flex items-start gap-3">
        <Info className="mt-0.5 size-5 shrink-0 text-zinc-500" aria-hidden />
        <div className="text-[15px] text-zinc-700">
          <p><b>Censo Escolar {x.leiaute.ano}.</b> {x.leiaute.situacao === "oficial" ? `Leiaute oficial do Inep ${x.leiaute.ano}.` : "Leiaute de referência: confira com o oficial do Inep antes de importar."} O sistema já preenche nome, endereço, turmas, horários, etapas, disciplinas, CPF e filiação; aqui você completa o resto.</p>
          <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-sm text-zinc-600">
            <li>Baixe o <b>arquivo de identificação</b> e envie no Educacenso (1ª Etapa › Migração › Identificação). Importe aqui o retorno: os alunos e professores ganham o ID do Inep.</li>
            <li>Resolva as pendências abaixo até zerar.</li>
            <li>Baixe o <b>arquivo de migração</b> e importe no Educacenso (1ª Etapa › Migração › Importação). A importação vale uma vez: confira antes.</li>
          </ol>
        </div>
      </Cartao>
      <Cartao>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="grid gap-1 text-sm font-medium">Código INEP da escola
            <span className="flex gap-2">
              <input className="h-11 w-40 rounded-xl border border-zinc-300 px-3 text-[15px]" inputMode="numeric" maxLength={8} placeholder={x.inep_codigo ?? "8 números"} value={inep} onChange={(e) => setInep(e.target.value.replace(/\D/g, ""))} aria-label="Código INEP da escola" />
              <Botao variante="secundario" disabled={inep.length !== 8} onClick={() => salvarInep.mutate()}>Salvar</Botao>
            </span>
          </label>
          <p className="text-[17px] font-semibold" data-resumo-censo>{x.problemas.length ? x.resumo : "Tudo preenchido"}</p>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Botao variante="secundario" onClick={() => void baixar(`/v1/escola/educacenso/identificacao?${q}`, `identificacao_${x.leiaute.ano}.txt`)}><Download className="size-4" aria-hidden /> Arquivo de identificação</Botao>
          <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium shadow-sm hover:bg-zinc-50">
            <FileUp className="size-4" aria-hidden /> Importar retorno do Inep
            <input type="file" accept=".txt,text/plain" className="sr-only" data-retorno-censo onChange={(e) => e.target.files?.[0] && importar.mutate(e.target.files[0])} />
          </label>
          <Botao onClick={() => void baixar(`/v1/escola/educacenso/arquivo?${q}`, `educacenso_${x.leiaute.ano}.txt`)}><Download className="size-4" aria-hidden /> Arquivo de migração</Botao>
        </div>
        {salvarInep.error && <Aviso>{msg(salvarInep.error)}</Aviso>}
        {importar.error && <Aviso>{msg(importar.error)}</Aviso>}
        {retorno && <Aviso tipo="ok">{retorno}</Aviso>}
      </Cartao>
      <Cartao>
        <label className="grid gap-1 text-sm font-medium sm:max-w-md"><span className="flex items-center gap-2"><UserCheck className="size-4 text-zinc-500" aria-hidden /> Diretor(a) da escola</span>
          <select aria-label="Diretor(a) da escola" className="h-11 rounded-xl border border-zinc-300 bg-white px-3 text-[15px]" value={diretor?.id ?? ""} onChange={(e) => gestor.mutate({ novo: e.target.value, antigo: diretor?.id ?? null })}>
            <option value="">— escolha entre os professores —</option>
            {x.professores.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
          <span className="text-sm font-normal text-zinc-500">O Inep exige o gestor. Cadastre a pessoa em Professores, mesmo que não dê aula, e escolha aqui.</span>
        </label>
        {gestor.error && <Aviso>{msg(gestor.error)}</Aviso>}
      </Cartao>
      {(["escola", "turma", "professor", "aluno"] as Alvo[]).map((alvo) => {
        const lista = x.pessoas.filter((p) => p.alvo === alvo);
        if (!lista.length) return null;
        return (
          <Cartao key={alvo}>
            <p className="mb-2 text-[15px] font-semibold">{NOME_ALVO[alvo]}</p>
            {lista.map((p) => (
              <div key={p.id} className="border-t border-zinc-100 py-2.5" data-censo={p.nome}>
                <button type="button" className="flex w-full items-center justify-between text-left text-[15px]" onClick={() => setAberto(aberto === p.id ? null : p.id)} aria-expanded={aberto === p.id}>
                  <span>{alvo === "escola" ? "Identificação e infraestrutura" : p.nome}{p.inep_id ? <span className="ml-2 text-sm text-zinc-500">INEP {p.inep_id}</span> : null}</span>
                  {p.faltam ? <Selo tom="alerta">falta {p.faltam}</Selo> : <Selo tom="marca">completo</Selo>}
                </button>
                {aberto === p.id && <FormCenso cadastro={p} campos={x.campos[alvo]} problemas={x.problemas.filter((q) => q.id === p.id)} aoSalvar={recarregar} />}
              </div>
            ))}
          </Cartao>
        );
      })}
    </div>
  );
}

function FormCenso({ cadastro, campos, problemas, aoSalvar }: { cadastro: Cadastro; campos: Campo[]; problemas: Problema[]; aoSalvar: () => void }) {
  const [v, setV] = useState<Record<string, string>>({});
  const [todos, setTodos] = useState(false);
  const inativos = useMemo(() => new Set(cadastro.inativos), [cadastro.inativos]);
  // campo que falta + campos de grupo ("marque pelo menos um") aparecem juntos, com o aviso do grupo
  const pendentes = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of problemas) for (const k of p.chave ? [p.chave] : p.grupo ?? []) if (!m.has(k)) m.set(k, p.chave ? p.mensagem : "");
    return m;
  }, [problemas]);
  const grupos = problemas.filter((p) => !p.chave);
  const ativos = campos.filter((c) => !inativos.has(c.chave));
  const visiveis = todos ? ativos : ativos.filter((c) => pendentes.has(c.chave));
  const salvar = useMutation({ mutationFn: () => api("PUT", `/v1/escola/educacenso/${cadastro.alvo}/${cadastro.id}`, v), onSuccess: () => { setV({}); aoSalvar(); } });
  const valor = (k: string) => v[k] ?? cadastro.valores[k] ?? "";
  let registroAtual = "";
  return (
    <div className="mt-3 grid gap-3 rounded-xl bg-zinc-50 p-4">
      {grupos.length > 0 && <ul className="list-disc pl-5 text-sm text-amber-800">{grupos.map((g, i) => <li key={i}>{g.mensagem}</li>)}</ul>}
      {!visiveis.length && <p className="text-sm text-zinc-600">Nenhum campo pendente.</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {visiveis.map((c) => {
          const reg = c.chave.slice(0, 2);
          const titulo = reg !== registroAtual ? ((registroAtual = reg), <p key={`t${reg}`} className="col-span-full mt-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">{REGISTRO[reg]}</p>) : null;
          const erro = pendentes.get(c.chave);
          const noGrupo = erro === "";
          const rot = c.nome;
          return [
            titulo,
            <label key={c.chave} className="grid gap-1 text-sm font-medium" title={c.regra} data-campo={c.chave}>
              <span className="line-clamp-2">{rot}</span>
              {c.dominio ? (
                <select aria-label={rot} className={cn("h-11 rounded-xl border bg-white px-3 text-[15px]", erro || noGrupo ? "border-amber-400" : "border-zinc-300")} value={valor(c.chave)} onChange={(e) => setV({ ...v, [c.chave]: e.target.value })}>
                  <option value="">—</option>
                  {Object.entries(c.dominio).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                </select>
              ) : (
                <input aria-label={rot} type={c.tipo === "data" ? "date" : "text"} inputMode={c.tipo === "num" ? "numeric" : undefined} placeholder={c.tipo === "hora" ? "07:00-12:00" : undefined}
                  className={cn("h-11 rounded-xl border bg-white px-3 text-[15px]", erro || noGrupo ? "border-amber-400" : "border-zinc-300")}
                  value={c.tipo === "data" ? paraIso(valor(c.chave)) : valor(c.chave)} onChange={(e) => setV({ ...v, [c.chave]: e.target.value })} />
              )}
              {erro ? <span className="text-xs font-normal text-amber-700">{erro === "falta" ? "obrigatório" : erro}</span> : null}
            </label>,
          ];
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Botao onClick={() => salvar.mutate()} disabled={salvar.isPending || !Object.keys(v).length}>Salvar</Botao>
        <button type="button" className="text-sm font-medium text-zinc-600 underline-offset-2 hover:underline" onClick={() => setTodos(!todos)}>{todos ? "Mostrar só o que falta" : `Ver todos os campos do Inep (${ativos.length})`}</button>
        {salvar.error && <span className="text-sm text-red-700">{msg(salvar.error)}</span>}
      </div>
    </div>
  );
}
