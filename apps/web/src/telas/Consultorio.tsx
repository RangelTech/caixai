/**
 * Consultório (spec 82 A): a tela do médico, dentista, psicólogo. Fila do dia; atendimento em três colunas (paciente,
 * evolução com CID, IA de apoio); receita, atestado e pedido de exames impressos com o conselho do profissional.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bot, FileText, Plus, Printer, Sparkles, Megaphone, Stethoscope, Trash2, UserCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { PublicarNaArea } from "../ui/AcessoAreaCliente";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Seletor, Vazio } from "../ui/busca";
import { TelaCheia } from "../ui/painel";
import { TextoComVoz } from "../ui/Microfone";

type Situacao = "marcado" | "aguardando" | "em_atendimento" | "atendido" | "concluido" | "faltou";
interface ItemFila {
  id: string;
  hora: string;
  paciente: string | null;
  cliente_id: string | null;
  titulo: string;
  profissional: string;
  situacao: Situacao;
  cobranca: string | null;
  alertas: string | null;
}
interface Evolucao {
  queixa: string;
  historia: string;
  exame_fisico: string;
  hipotese: string;
  cid: string[];
  conduta: string;
}
interface ItemReceita {
  medicamento: string;
  posologia: string;
  quantidade: string;
}
interface Rascunho {
  evolucao: Evolucao;
  receita: ItemReceita[];
  controle: boolean;
  atestado_dias: string;
  exames: string;
  indicacao: string;
}
const VAZIO: Rascunho = { evolucao: { queixa: "", historia: "", exame_fisico: "", hipotese: "", cid: [], conduta: "" }, receita: [], controle: false, atestado_dias: "", exames: "", indicacao: "" };
const SITUACAO: Record<Situacao, { nome: string; tom: "neutro" | "marca" | "alerta" }> = {
  marcado: { nome: "Marcado", tom: "neutro" },
  aguardando: { nome: "Na recepção", tom: "alerta" },
  em_atendimento: { nome: "Em atendimento", tom: "marca" },
  atendido: { nome: "Atendido · cobrar", tom: "neutro" },
  concluido: { nome: "Concluído", tom: "neutro" },
  faltou: { nome: "Faltou", tom: "neutro" },
};
const hoje = () => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);

export function ConsultorioTela() {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const [data, setData] = useState(hoje());
  const [aberto, setAberto] = useState<string | null>(null);
  const fila = useQuery({ queryKey: ["consultorio", "fila", data], queryFn: () => api<{ fila: ItemFila[] }>("GET", `/v1/consultorio/fila?data=${data}`), refetchInterval: 30_000 });
  const clinico = eu.telas.includes("consultorio");
  const chegou = useMutation({ mutationFn: (id: string) => api("POST", `/v1/consultorio/${id}/chegou`, {}), onSuccess: () => void qc.invalidateQueries({ queryKey: ["consultorio"] }) });
  const iniciar = useMutation({ mutationFn: (id: string) => api("POST", `/v1/consultorio/${id}/iniciar`, {}), onSuccess: (_r, id) => (setAberto(id), void qc.invalidateQueries({ queryKey: ["consultorio"] })) });
  // Senhas ligado: chama o paciente na TV da recepção (spec 85 §9.1)
  const [painel, setPainel] = useState<string | null>(null);
  const chamarPainel = useMutation({ mutationFn: (id: string) => api<{ codigo: string; ponto: string }>("POST", `/v1/consultorio/${id}/chamar-painel`, {}), onSuccess: (r) => setPainel(`Senha ${r.codigo} chamada no painel: ${r.ponto}.`) });
  if (aberto) return <Atendimento id={aberto} aoFechar={() => (setAberto(null), void qc.invalidateQueries({ queryKey: ["consultorio"] }))} />;
  const lista = fila.data?.fila ?? [];
  return (
    <>
      <Titulo titulo="Consultório" descricao="Seus pacientes do dia. A recepção marca a chegada; você chama e atende." />
      <div className="mb-4 flex items-center gap-2">
        <Botao variante="secundario" onClick={() => setData(hoje())}>
          Hoje
        </Botao>
        <input type="date" value={data} onChange={(e) => setData(e.target.value || hoje())} aria-label="Dia" className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]" />
      </div>
      {(iniciar.error || chegou.error || chamarPainel.error) && <Aviso>{(iniciar.error ?? chegou.error ?? chamarPainel.error)!.message}</Aviso>}
      {painel && !chamarPainel.error && <Aviso tipo="ok">{painel}</Aviso>}
      <div className="flex flex-col gap-3">
        {lista.map((x) => (
          <Cartao key={x.id} className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <span className="w-14 text-lg font-semibold tabular-nums">{x.hora}</span>
              <div className="min-w-0">
                <div className="truncate text-[17px] font-medium">{x.paciente ?? "Sem nome"}</div>
                <div className="truncate text-sm text-zinc-500">
                  {x.titulo} · {x.profissional}
                </div>
                {x.alertas && (
                  <div className="mt-1 flex items-center gap-1 text-sm font-medium text-red-700">
                    <AlertTriangle className="size-4" aria-hidden /> {x.alertas}
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Selo tom={SITUACAO[x.situacao].tom}>{SITUACAO[x.situacao].nome}</Selo>
              {x.situacao === "marcado" && (
                <Botao variante="secundario" carregando={chegou.isPending && chegou.variables === x.id} onClick={() => chegou.mutate(x.id)}>
                  <UserCheck className="size-4" aria-hidden /> Chegou
                </Botao>
              )}
              {clinico && x.situacao === "aguardando" && (
                <Botao variante="secundario" carregando={chamarPainel.isPending && chamarPainel.variables === x.id} onClick={() => (setPainel(null), chamarPainel.mutate(x.id))}>
                  <Megaphone className="size-4" aria-hidden /> Chamar no painel
                </Botao>
              )}
              {clinico && ["marcado", "aguardando", "em_atendimento"].includes(x.situacao) && (
                <Botao carregando={iniciar.isPending && iniciar.variables === x.id} onClick={() => iniciar.mutate(x.id)}>
                  <Stethoscope className="size-4" aria-hidden /> {x.situacao === "em_atendimento" ? "Continuar" : "Atender"}
                </Botao>
              )}
              {x.situacao === "atendido" && <a href={`#/agenda?abrir=${x.id}`} className="text-sm font-medium text-zinc-700 underline">Cobrar na agenda</a>}
            </div>
          </Cartao>
        ))}
        {fila.isSuccess && lista.length === 0 && <Vazio>Nenhum paciente marcado para este dia.</Vazio>}
      </div>
    </>
  );
}

interface Ficha {
  cliente: { id: string; nome: string; documento: string | null; telefone: string | null };
  ficha: { alertas: string; preferencias: string } | null;
  registros: { id: string; tipo: string; titulo: string | null; texto: string; momento: number; autor: string; profissional: string | null }[] | null;
  anexos: { id: string; nome: string; mime: string; momento: number }[] | null;
}

function Atendimento({ id, aoFechar }: { id: string; aoFechar: () => void }) {
  const qc = useQueryClient();
  const c = useQuery({ queryKey: ["consultorio", "consulta", id], queryFn: () => api<{ cliente_id: string; paciente: string; titulo: string; profissional: { nome: string; conselho: string | null }; consulta: { rascunho: Rascunho | null; fim_em: number | null } | null }>("GET", `/v1/consultorio/${id}`) });
  const cli = c.data?.cliente_id;
  const ficha = useQuery({ queryKey: ["ficha", cli], queryFn: () => api<Ficha>("GET", `/v1/fichas/${cli}`), enabled: !!cli });
  const [r, setR] = useState<Rascunho | null>(null);
  const [aba, setAba] = useState<"paciente" | "evolucao" | "ia">("evolucao");
  const [cobranca, setCobranca] = useState<"recepcao" | "convenio" | "retorno">("recepcao");
  const [convenio, setConvenio] = useState("");
  const [feito, setFeito] = useState<Record<string, string> | null>(null);
  const [salvo, setSalvo] = useState<number | null>(null);
  useEffect(() => {
    if (c.data && !r) setR({ ...VAZIO, ...(c.data.consulta?.rascunho ?? {}), evolucao: { ...VAZIO.evolucao, ...(c.data.consulta?.rascunho?.evolucao ?? {}) } });
  }, [c.data, r]);
  // rascunho salvo sozinho a cada alteração (3 s depois da última tecla)
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!r || feito) return;
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => void api("PUT", `/v1/consultorio/${id}/rascunho`, { dados: r }).then(() => setSalvo(Date.now())).catch(() => undefined), 3000);
    return () => {
      if (t.current) clearTimeout(t.current);
    };
  }, [r, id, feito]);
  const finalizar = useMutation({
    mutationFn: () =>
      api<{ registros: Record<string, string> }>("POST", `/v1/consultorio/${id}/finalizar`, {
        evolucao: r!.evolucao,
        ...(r!.receita.filter((i) => i.medicamento.trim()).length ? { receita: { tipo: r!.controle ? "controle_especial" : "simples", itens: r!.receita.filter((i) => i.medicamento.trim()) } } : {}),
        ...(r!.atestado_dias !== "" ? { atestado: { dias: Number(r!.atestado_dias) || 0 } } : {}),
        ...(r!.exames.trim() ? { exames: { itens: r!.exames.split("\n").map((x) => x.trim()).filter(Boolean), ...(r!.indicacao.trim() ? { indicacao: r!.indicacao.trim() } : {}) } } : {}),
        cobranca,
        ...(cobranca === "convenio" ? { convenio } : {}),
      }),
    onSuccess: (x) => (setFeito(x.registros), void qc.invalidateQueries({ queryKey: ["ficha", cli] })),
  });
  if (!c.data || !r) return null;
  const ev = r.evolucao;
  const setEv = (k: keyof Evolucao, v: string) => setR({ ...r, evolucao: { ...ev, [k]: v } });
  const area = (k: keyof Evolucao, rotulo: string, linhas = 3) => (
    <label className="flex flex-col gap-1 text-sm font-medium text-zinc-800">
      {rotulo}
      <TextoComVoz valor={ev[k] as string} aoMudar={(v) => setEv(k, v)} rows={linhas} disabled={!!feito} className="rounded-xl border border-zinc-200 p-3 text-[15px] font-normal" />
    </label>
  );
  return (
    <TelaCheia titulo={`${c.data.paciente}`} subtitulo={`${c.data.titulo} · ${c.data.profissional.nome}${c.data.profissional.conselho ? ` · ${c.data.profissional.conselho}` : ""}`} aoFechar={aoFechar}>
      <div className="mb-3 flex gap-2 lg:hidden">
        {(["paciente", "evolucao", "ia"] as const).map((x) => (
          <button key={x} type="button" onClick={() => setAba(x)} className={cn("h-10 rounded-full border px-4 text-sm", aba === x ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200")}>
            {x === "paciente" ? "Paciente" : x === "evolucao" ? "Evolução" : "IA"}
          </button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)_340px]">
        <div className={cn("flex flex-col gap-3", aba !== "paciente" && "hidden lg:flex")}>
          <Paciente f={ficha.data} />
        </div>
        <div className={cn("flex flex-col gap-4", aba !== "evolucao" && "hidden lg:flex")}>
          {feito ? (
            <Cartao className="flex flex-col gap-3">
              <Aviso tipo="ok">Consulta finalizada. {cobranca === "recepcao" ? "A recepção cobra pela agenda." : "Sem cobrança no caixa."}</Aviso>
              <div className="flex flex-wrap gap-2">
                {Object.entries(feito).map(([tipo, rid]) => (
                  <span key={rid} className="inline-flex items-center gap-1">
                    <Botao variante="secundario" onClick={() => void imprimirDocumento(rid)}>
                      <Printer className="size-4" aria-hidden /> {tipo === "evolucao" ? "Evolução" : tipo === "receita" ? "Receita" : tipo === "atestado" ? "Atestado" : "Pedido de exames"}
                    </Botao>
                    {tipo !== "evolucao" && <PublicarNaArea registroId={rid} />}
                  </span>
                ))}
              </div>
              <Botao onClick={aoFechar}>Próximo paciente</Botao>
            </Cartao>
          ) : (
            <>
              <Cartao className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium">Evolução</span>
                  <span className="text-xs text-zinc-500">{salvo ? `rascunho salvo ${new Date(salvo).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : "rascunho salvo sozinho"}</span>
                </div>
                {area("queixa", "Queixa principal", 2)}
                {area("historia", "História da doença atual")}
                {area("exame_fisico", "Exame físico")}
                {area("hipotese", "Hipótese diagnóstica", 2)}
                <CampoCid valor={ev.cid} aoMudar={(cid) => setR({ ...r, evolucao: { ...ev, cid } })} />
                {area("conduta", "Conduta")}
              </Cartao>
              <Cartao className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium">Receita</span>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={r.controle} onChange={(e) => setR({ ...r, controle: e.target.checked })} /> Controle especial
                  </label>
                </div>
                {r.receita.map((i, n) => (
                  <div key={n} className="grid gap-2 rounded-xl border border-zinc-100 p-3 sm:grid-cols-[1fr_140px_auto]">
                    <Campo rotulo="Medicamento" value={i.medicamento} onChange={(e) => setR({ ...r, receita: r.receita.map((x, k) => (k === n ? { ...x, medicamento: e.target.value } : x)) })} />
                    <Campo rotulo="Quantidade" value={i.quantidade} onChange={(e) => setR({ ...r, receita: r.receita.map((x, k) => (k === n ? { ...x, quantidade: e.target.value } : x)) })} />
                    <button type="button" aria-label="Tirar" className="self-end p-3 text-zinc-400 hover:text-red-600" onClick={() => setR({ ...r, receita: r.receita.filter((_, k) => k !== n) })}>
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                    <div className="sm:col-span-3">
                      <Campo rotulo="Como tomar" value={i.posologia} onChange={(e) => setR({ ...r, receita: r.receita.map((x, k) => (k === n ? { ...x, posologia: e.target.value } : x)) })} />
                    </div>
                  </div>
                ))}
                <Botao variante="secundario" className="w-fit" onClick={() => setR({ ...r, receita: [...r.receita, { medicamento: "", posologia: "", quantidade: "" }] })}>
                  <Plus className="size-4" aria-hidden /> Medicamento
                </Botao>
              </Cartao>
              <Cartao className="grid gap-3 sm:grid-cols-2">
                <Campo rotulo="Atestado: dias de afastamento (vazio = sem atestado)" inputMode="numeric" value={r.atestado_dias} onChange={(e) => setR({ ...r, atestado_dias: e.target.value.replace(/\D/g, "") })} />
                <div />
                <label className="flex flex-col gap-1 text-sm font-medium text-zinc-800">
                  Exames (um por linha)
                  <textarea value={r.exames} onChange={(e) => setR({ ...r, exames: e.target.value })} rows={3} className="rounded-xl border border-zinc-200 p-3 text-[15px] font-normal" />
                </label>
                <Campo rotulo="Indicação clínica" value={r.indicacao} onChange={(e) => setR({ ...r, indicacao: e.target.value })} />
              </Cartao>
              <Cartao className="flex flex-col gap-3">
                <Seletor
                  rotulo="Cobrança"
                  valor={cobranca}
                  opcoes={[
                    { valor: "recepcao", nome: "Particular (a recepção cobra)" },
                    { valor: "convenio", nome: "Convênio" },
                    { valor: "retorno", nome: "Retorno sem custo" },
                  ]}
                  aoMudar={setCobranca}
                />
                {cobranca === "convenio" && <Campo rotulo="Convênio" value={convenio} onChange={(e) => setConvenio(e.target.value)} />}
                {finalizar.error && <Aviso>{finalizar.error instanceof ErroApi ? finalizar.error.message : "Não deu para finalizar."}</Aviso>}
                <Botao tamanho="lg" carregando={finalizar.isPending} onClick={() => finalizar.mutate()}>
                  Finalizar consulta
                </Botao>
                <p className="text-xs text-zinc-500">Ao finalizar, a evolução e os documentos ficam no prontuário e não se editam (correção é um novo registro).</p>
              </Cartao>
            </>
          )}
        </div>
        <div className={cn("flex flex-col gap-3", aba !== "ia" && "hidden lg:flex")}>
          {cli && <IaApoio clienteId={cli} anexos={ficha.data?.anexos ?? []} />}
        </div>
      </div>
    </TelaCheia>
  );
}

function Paciente({ f }: { f: Ficha | undefined }) {
  if (!f) return null;
  return (
    <>
      <Cartao className="flex flex-col gap-2">
        <div className="text-lg font-semibold">{f.cliente.nome}</div>
        <div className="text-sm text-zinc-500">{[f.cliente.documento, f.cliente.telefone].filter(Boolean).join(" · ")}</div>
        {f.ficha?.alertas ? (
          <div className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm font-medium text-red-800">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {f.ficha.alertas}
          </div>
        ) : (
          <div className="text-sm text-zinc-500">Sem alergias registradas.</div>
        )}
        <a href={`#/fichas?c=${f.cliente.id}`} className="text-sm font-medium text-zinc-700 underline">
          Abrir o prontuário completo
        </a>
      </Cartao>
      <Cartao className="flex flex-col gap-3">
        <div className="font-medium">Últimos registros</div>
        {(f.registros ?? []).slice(0, 8).map((x) => (
          <details key={x.id} className="text-sm">
            <summary className="cursor-pointer">
              <span className="font-medium">{x.titulo ?? x.tipo}</span> <span className="text-zinc-500">· {new Date(x.momento).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span>
            </summary>
            <p className="mt-1 whitespace-pre-wrap text-zinc-600">{x.texto}</p>
          </details>
        ))}
        {!(f.registros ?? []).length && <div className="text-sm text-zinc-500">Primeira consulta.</div>}
      </Cartao>
      <Cartao className="flex flex-col gap-2">
        <div className="font-medium">Exames e laudos</div>
        {(f.anexos ?? []).map((x) => (
          <div key={x.id} className="flex items-center gap-2 text-sm">
            <FileText className="size-4 text-zinc-400" aria-hidden /> {x.nome}
          </div>
        ))}
        {!(f.anexos ?? []).length && <div className="text-sm text-zinc-500">Nenhum anexo. Anexe pelo prontuário.</div>}
      </Cartao>
    </>
  );
}

function CampoCid({ valor, aoMudar }: { valor: string[]; aoMudar: (v: string[]) => void }) {
  const [q, setQ] = useState("");
  const r = useQuery({ queryKey: ["cid", q], queryFn: () => api<{ codigo: string; descricao: string }[]>("GET", `/v1/consultorio/cid?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2 });
  return (
    <div className="flex flex-col gap-2">
      <Campo rotulo="CID-10 (busque pelo código ou nome)" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ex.: J06.9 ou amigdalite" />
      {valor.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {valor.map((c) => (
            <button key={c} type="button" onClick={() => aoMudar(valor.filter((x) => x !== c))} className="rounded-full bg-zinc-900 px-3 py-1 text-sm text-white">
              {c} ×
            </button>
          ))}
        </div>
      )}
      {q.trim().length >= 2 &&
        (r.data ?? []).slice(0, 8).map((x) => (
          <button key={x.codigo} type="button" onClick={() => (aoMudar([...new Set([...valor, x.codigo])]), setQ(""))} className="rounded-xl border border-zinc-200 px-3 py-2 text-left text-sm hover:bg-zinc-50">
            <span className="font-medium">{x.codigo}</span> {x.descricao}
          </button>
        ))}
    </div>
  );
}

function IaApoio({ clienteId, anexos }: { clienteId: string; anexos: { id: string; nome: string }[] }) {
  const [anexo, setAnexo] = useState("");
  const [pergunta, setPergunta] = useState("");
  const [resposta, setResposta] = useState<string | null>(null);
  const ia = useMutation({
    mutationFn: (corpo: { acao: "resumir" | "analisar" | "perguntar"; anexo_id?: string; pergunta?: string }) => api<{ texto: string }>("POST", `/v1/consultorio/paciente/${clienteId}/ia`, corpo),
    onSuccess: (x) => setResposta(x.texto),
  });
  return (
    <Cartao className="flex flex-col gap-3">
      <div className="flex items-center gap-2 font-medium">
        <Bot className="size-5" aria-hidden /> IA de apoio
      </div>
      <p className="text-xs text-zinc-500">Lê o histórico e os exames deste paciente. Apoio à decisão: a conduta é sua. Nada vai para o prontuário sem você copiar.</p>
      <Botao variante="secundario" carregando={ia.isPending && ia.variables?.acao === "resumir"} onClick={() => ia.mutate({ acao: "resumir" })}>
        <Sparkles className="size-4" aria-hidden /> Resumir o histórico
      </Botao>
      {anexos.length > 0 && (
        <div className="flex flex-col gap-2">
          <select value={anexo} onChange={(e) => setAnexo(e.target.value)} aria-label="Exame" className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]">
            <option value="">Escolha um exame</option>
            {anexos.map((x) => (
              <option key={x.id} value={x.id}>
                {x.nome}
              </option>
            ))}
          </select>
          <Botao variante="secundario" disabled={!anexo} carregando={ia.isPending && ia.variables?.acao === "analisar"} onClick={() => ia.mutate({ acao: "analisar", anexo_id: anexo })}>
            Analisar este exame
          </Botao>
        </div>
      )}
      <label className="flex flex-col gap-1 text-sm font-medium text-zinc-800">
        Pergunte sobre os documentos
        <textarea value={pergunta} onChange={(e) => setPergunta(e.target.value)} rows={3} placeholder="ex.: a glicemia vem subindo nos últimos exames?" className="rounded-xl border border-zinc-200 p-3 text-[15px] font-normal" />
      </label>
      <Botao disabled={!pergunta.trim()} carregando={ia.isPending && ia.variables?.acao === "perguntar"} onClick={() => ia.mutate({ acao: "perguntar", pergunta })}>
        Perguntar
      </Botao>
      {ia.error && <Aviso>{ia.error.message}</Aviso>}
      {resposta && (
        <div className="flex flex-col gap-2">
          <div className="whitespace-pre-wrap rounded-xl bg-zinc-50 p-3 text-sm text-zinc-800">{resposta}</div>
          <button type="button" className="self-start text-sm font-medium text-zinc-700 underline" onClick={() => void navigator.clipboard?.writeText(resposta)}>
            Copiar
          </button>
        </div>
      )}
    </Cartao>
  );
}

/** Dados do documento para imprimir (mesmo formato no consultório e na área do cliente). */
export type DadosDocumento = { clinica: { nome: string; logo?: string | null; unidade: string; telefone: string | null; endereco: string }; paciente: { nome: string; documento: string | null }; profissional: string; tipo: string; titulo: string | null; texto: string; data: number };

/** Imprime (ou salva em PDF) receita, atestado, pedido de exames ou evolução com o cabeçalho da clínica. */
export async function imprimirDocumento(registroId: string) {
  imprimirDadosDocumento(await api<DadosDocumento>("GET", `/v1/consultorio/documento/${registroId}`));
}

export function imprimirDadosDocumento(d: DadosDocumento) {
  const esc = (s: string) => s.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[ch]!);
  const w = window.open("", "_blank");
  if (!w) return;
  const dia = new Date(d.data).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  w.document.write(`<html><head><title>${esc(d.titulo ?? d.tipo)} · ${esc(d.paciente.nome)}</title><style>
    body{font-family:Arial,sans-serif;padding:40px;color:#111;max-width:720px;margin:auto}header{border-bottom:2px solid #111;padding-bottom:12px;margin-bottom:28px}
    header h1{font-size:20px;margin:0}header p{font-size:12px;margin:4px 0;color:#444}h2{font-size:18px;text-align:center;margin:24px 0;text-transform:uppercase;letter-spacing:1px}
    .p{font-size:14px;margin-bottom:20px}.t{font-size:15px;line-height:1.7;white-space:pre-wrap}footer{margin-top:80px;text-align:center;font-size:13px}footer .l{border-top:1px solid #111;width:300px;margin:0 auto 6px}
  </style></head><body>
  <header>${d.clinica.logo && /^data:image\//.test(d.clinica.logo) ? `<img src="${d.clinica.logo}" style="max-height:64px;max-width:200px;margin-bottom:8px">` : ""}<h1>${esc(d.clinica.nome)}</h1><p>${esc([d.clinica.endereco, d.clinica.telefone].filter(Boolean).join(" · "))}</p></header>
  <h2>${esc(d.titulo ?? d.tipo)}</h2>
  <div class="p"><b>Paciente:</b> ${esc(d.paciente.nome)}${d.paciente.documento ? ` · ${esc(d.paciente.documento)}` : ""}</div>
  <div class="t">${esc(d.texto)}</div>
  <footer><p>${esc(d.clinica.unidade)}, ${dia}</p><br><br><div class="l"></div>${esc(d.profissional)}</footer>
  </body></html>`);
  w.document.close();
  w.print();
}
