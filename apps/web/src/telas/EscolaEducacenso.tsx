import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileUp, Info } from "lucide-react";
import { useState } from "react";
import { api, baixarGet, ErroApi } from "../api";
import { Aviso, Botao, Cartao, Selo, cn } from "../ui/base";

/** Educacenso (spec 91 §9.6): o que falta pessoa por pessoa, o arquivo de migração e a leitura dos IDs do Inep. */

type Alvo = "aluno" | "professor" | "turma";
interface Pessoa { alvo: Alvo; id: string; nome: string; dados: Record<string, string>; inep_id: string | null; faltam: number }
interface Dados { leiaute: { ano: number; versao: string; situacao: string }; ano: { id: string; nome: string }; resumo: string; problemas: { alvo: string; id: string; nome: string; campo: string; mensagem: string }[]; pessoas: Pessoa[]; dominios: Record<string, Record<string, string>> }

const CAMPOS: Record<Alvo, [string, string, string?][]> = {
  aluno: [["nascimento", "Nascimento", "data"], ["sexo", "Sexo", "sexo"], ["cor_raca", "Cor/raça", "cor_raca"], ["nacionalidade", "Nacionalidade", "nacionalidade"], ["municipio_nascimento", "Município de nascimento (código IBGE)"], ["mae", "Nome da mãe"], ["pai", "Nome do pai"], ["deficiencia", "Deficiência, TEA ou altas habilidades", "sim_nao"], ["transporte", "Transporte escolar público", "sim_nao"]],
  professor: [["nascimento", "Nascimento", "data"], ["sexo", "Sexo", "sexo"], ["cor_raca", "Cor/raça", "cor_raca"], ["nacionalidade", "Nacionalidade", "nacionalidade"], ["municipio_nascimento", "Município de nascimento (código IBGE)"], ["deficiencia", "Deficiência", "sim_nao"], ["escolaridade", "Escolaridade", "escolaridade"]],
  turma: [["etapa", "Etapa de ensino", "etapa"], ["mediacao", "Mediação", "mediacao"]],
};
const NOME_ALVO: Record<Alvo, string> = { aluno: "Alunos", professor: "Professores", turma: "Turmas" };
const msg = (e: unknown) => (e instanceof ErroApi ? e.message : e ? "Algo deu errado. Tente de novo." : null);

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
    mutationFn: async (f: File) => api<{ lidos: number; gravados: number; sem_correspondencia: string[] }>("POST", "/v1/escola/educacenso/retorno", { texto: await f.text() }),
    onSuccess: (r) => {
      setRetorno(`${r.gravados} de ${r.lidos} códigos do Inep gravados${r.sem_correspondencia.length ? `; ${r.sem_correspondencia.length} sem correspondência` : ""}.`);
      recarregar();
    },
  });
  const baixar = async () => {
    const b = await baixarGet(`/v1/escola/educacenso/arquivo?ano_id=${d.data?.ano.id ?? ""}`);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = `educacenso-${d.data?.ano.nome ?? ""}.txt`;
    a.click();
  };
  if (!d.data) return <Cartao className="text-zinc-500">{d.error ? msg(d.error) : "Carregando…"}</Cartao>;
  const x = d.data;
  const semInep = x.problemas.some((p) => p.alvo === "escola");
  return (
    <div className="grid gap-4">
      <Cartao className="flex items-start gap-3">
        <Info className="mt-0.5 size-5 shrink-0 text-zinc-500" aria-hidden />
        <div className="text-[15px] text-zinc-700">
          <p><b>Censo Escolar {x.ano.nome}.</b> O sistema monta o arquivo de migração com os dados da escola e mostra o que falta. O Educacenso aceita a importação uma vez: confira antes.</p>
          <p className="mt-1 text-sm text-zinc-500">Leiaute: {x.leiaute.versao}. {x.leiaute.situacao === "referencia" ? "Confira com o leiaute oficial do ano no portal do Educacenso antes de importar." : ""}</p>
        </div>
      </Cartao>
      <Cartao>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="grid gap-1 text-sm font-medium">Código INEP da escola
            <span className="flex gap-2">
              <input className="h-11 w-40 rounded-xl border border-zinc-300 px-3 text-[15px]" inputMode="numeric" maxLength={8} placeholder="8 números" value={inep} onChange={(e) => setInep(e.target.value.replace(/\D/g, ""))} aria-label="Código INEP da escola" />
              <Botao variante="secundario" disabled={inep.length !== 8} onClick={() => salvarInep.mutate()}>Salvar</Botao>
            </span>
          </label>
          <div className="text-right">
            <p className="text-[17px] font-semibold" data-resumo-censo>{x.problemas.length ? x.resumo : "Tudo preenchido"}</p>
            {semInep && <p className="text-sm text-amber-700">Falta o código INEP da escola.</p>}
          </div>
          <div className="flex gap-2">
            <Botao onClick={() => void baixar()}><Download className="size-4" aria-hidden /> Baixar arquivo</Botao>
            <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium shadow-sm hover:bg-zinc-50">
              <FileUp className="size-4" aria-hidden /> Importar retorno do Inep
              <input type="file" accept=".txt,text/plain" className="sr-only" data-retorno-censo onChange={(e) => e.target.files?.[0] && importar.mutate(e.target.files[0])} />
            </label>
          </div>
        </div>
        {salvarInep.error && <Aviso>{msg(salvarInep.error)}</Aviso>}
        {retorno && <Aviso tipo="ok">{retorno}</Aviso>}
      </Cartao>
      {(["turma", "professor", "aluno"] as Alvo[]).map((alvo) => {
        const lista = x.pessoas.filter((p) => p.alvo === alvo);
        if (!lista.length) return null;
        return (
          <Cartao key={alvo}>
            <p className="mb-2 text-[15px] font-semibold">{NOME_ALVO[alvo]}</p>
            {lista.map((p) => (
              <div key={p.id} className="border-t border-zinc-100 py-2.5" data-censo={p.nome}>
                <button type="button" className="flex w-full items-center justify-between text-left text-[15px]" onClick={() => setAberto(aberto === p.id ? null : p.id)}>
                  <span>{p.nome}{p.inep_id ? <span className="ml-2 text-sm text-zinc-500">INEP {p.inep_id}</span> : null}</span>
                  {p.faltam ? <Selo tom="alerta">falta {p.faltam}</Selo> : <Selo tom="marca">completo</Selo>}
                </button>
                {aberto === p.id && <FormCenso pessoa={p} dominios={x.dominios} aoSalvar={recarregar} problemas={x.problemas.filter((q) => q.id === p.id)} />}
              </div>
            ))}
          </Cartao>
        );
      })}
    </div>
  );
}

function FormCenso({ pessoa, dominios, aoSalvar, problemas }: { pessoa: Pessoa; dominios: Record<string, Record<string, string>>; aoSalvar: () => void; problemas: { campo: string; mensagem: string }[] }) {
  const [v, setV] = useState<Record<string, string>>({ ...pessoa.dados });
  const salvar = useMutation({ mutationFn: () => api("PUT", `/v1/escola/educacenso/${pessoa.alvo}/${pessoa.id}`, v), onSuccess: aoSalvar });
  return (
    <div className="mt-3 grid gap-3 rounded-xl bg-zinc-50 p-4">
      {problemas.length > 0 && <p className="text-sm text-amber-800">{problemas.map((p) => `${p.campo}: ${p.mensagem}`).join(" · ")}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        {CAMPOS[pessoa.alvo].map(([k, rot, tipo]) => (
          <label key={k} className="grid gap-1 text-sm font-medium">{rot}
            {tipo && tipo !== "data" ? (
              <select aria-label={rot} className="h-11 rounded-xl border border-zinc-300 bg-white px-3 text-[15px]" value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })}>
                <option value="">—</option>
                {Object.entries(dominios[tipo] ?? {}).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </select>
            ) : (
              <input aria-label={rot} type={tipo === "data" ? "date" : "text"} className={cn("h-11 rounded-xl border border-zinc-300 bg-white px-3 text-[15px]")} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
            )}
          </label>
        ))}
      </div>
      <div><Botao onClick={() => salvar.mutate()} disabled={salvar.isPending}>Salvar</Botao></div>
    </div>
  );
}
