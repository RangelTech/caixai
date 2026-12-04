import { diaBrDe, horaBrDe, inicioDoDiaBr, type Jornada } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, Copy, MapPin, Plus, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Selo, Titulo, cn } from "../ui/base";
import { Interruptor, Vazio } from "../ui/busca";
import { reais } from "../ui/numeros";
import { Exportar } from "../ui/Exportar";
import { TelaCheia } from "../ui/painel";
import { Qr } from "./Canais";
import type { ClienteMini } from "./PedidoEditor";

// ---------- tipos ----------
export interface Profissional {
  id: string;
  nome: string;
  usuario_id: string | null;
  cor: string | null;
  ativo: boolean;
  online: boolean;
  jornada: Jornada;
  servicos: string[];
  /** clínica (spec 82): CRM/CRO/CRP e especialidade, saem na receita e no atestado */
  conselho?: string | null;
  especialidade?: string | null;
}
export interface Agendamento {
  id: string;
  profissional_id: string;
  tipo: "atendimento" | "visita" | "bloqueio";
  status: string;
  inicio: number;
  fim: number;
  cliente_id: string | null;
  cliente_nome: string | null;
  telefone: string | null;
  titulo: string;
  local_tipo: string;
  endereco: string | null;
  via: string;
  observacao: string | null;
  os_id: string | null;
  servico_id: string | null;
  servico_preco?: number | null;
}
interface RespostaAgenda {
  profissionais: Profissional[];
  agendamentos: Agendamento[];
  config: { rotulo: string; intervalo_min: number; antecedencia_min: number; janela_dias: number; avisar_whatsapp: boolean };
}
interface Servico {
  id: string;
  descricao: string;
  preco: number;
  tipo: string;
  duracao_min: number | null;
  agenda_online: boolean;
}

const MIN = 60_000;
const DIA_MS = 86_400_000;
const PX = 1.4; // px por minuto na grade
const somarDias = (dia: string, n: number) => diaBrDe(inicioDoDiaBr(dia) + n * DIA_MS + 12 * 3_600_000);
const SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const diaSemana = (dia: string) => new Date(`${dia}T12:00:00Z`).getUTCDay();
const rotuloDia = (dia: string) => `${SEMANA[diaSemana(dia)]} ${dia.slice(8)}/${dia.slice(5, 7)}`;
const minutoDoDia = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const NOME_STATUS: Record<string, string> = { marcado: "Marcado", confirmado: "Confirmado", em_atendimento: "Em atendimento", concluido: "Concluído", faltou: "Faltou", cancelado: "Cancelado" };
const NOME_VIA: Record<string, string> = { interno: "pela loja", link: "pelo link", whatsapp: "pelo WhatsApp", forca_vendas: "pelo vendedor" };
const CORES = ["#2563eb", "#059669", "#d97706", "#db2777", "#7c3aed", "#0891b2", "#65a30d", "#dc2626"];
const corDe = (p: Profissional | undefined, i: number) => p?.cor ?? CORES[i % CORES.length]!;
const zapDe = (t: string | null) => (t ? `https://wa.me/${t.replace(/\D/g, "").replace(/^(?!55)/, "55")}` : null);

/** Agenda (spec 67 §25): dia com uma coluna por profissional, semana de um profissional; tocar no vazio marca. */
export function Agenda() {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const [dia, setDia] = useState(diaBrDe(Date.now()));
  const [visao, setVisao] = useState<"dia" | "semana">("dia");
  const [profSemana, setProfSemana] = useState<string | null>(null);
  const [novo, setNovo] = useState<Partial<Rascunho> | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [config, setConfig] = useState(false);
  const de = visao === "dia" ? dia : somarDias(dia, -diaSemana(dia));
  const ate = visao === "dia" ? dia : somarDias(de, 6);
  const q = useQuery({ queryKey: ["agenda", de, ate], queryFn: () => api<RespostaAgenda>("GET", `/v1/agenda?de=${de}&ate=${ate}`), refetchInterval: 30_000 });
  const cfg = useQuery({ queryKey: ["agenda-config"], queryFn: () => api<{ pode_configurar: boolean; rotulo: string }>("GET", "/v1/agenda/config") });
  const eu1 = useMutation({ mutationFn: () => api<Profissional>("POST", "/v1/agenda/eu", {}), onSuccess: () => void qc.invalidateQueries({ queryKey: ["agenda"] }) });
  const profs = (q.data?.profissionais ?? []).filter((p) => p.ativo);
  const rotulo = q.data?.config.rotulo ?? "Profissional";
  const ags = (q.data?.agendamentos ?? []).filter((g) => g.status !== "cancelado");
  const atualizar = () => void qc.invalidateQueries({ queryKey: ["agenda"] });
  const pSemana = profs.find((p) => p.id === profSemana) ?? profs[0];
  const colunas = visao === "dia" ? profs.map((p) => ({ chave: p.id, titulo: p.nome, dia, prof: p })) : pSemana ? Array.from({ length: 7 }, (_, i) => ({ chave: somarDias(de, i), titulo: rotuloDia(somarDias(de, i)), dia: somarDias(de, i), prof: pSemana })) : [];

  return (
    <>
      <Titulo
        titulo="Agenda"
        descricao={`Horários marcados, visitas e o link para o cliente agendar sozinho.`}
        acao={
          <div className="flex flex-wrap gap-2">
            <Exportar
              dados={() => ({
                nome: "Agenda",
                subtitulo: `${de.split("-").reverse().join("/")} a ${ate.split("-").reverse().join("/")}`,
                colunas: ["Data", "Início", "Fim", rotulo, "Tipo", "Cliente", "Telefone", "Serviço", "Situação", "Local"],
                linhas: ags
                  .slice()
                  .sort((x, y) => x.inicio - y.inicio)
                  .map((g) => {
                    const h = (ms: number) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
                    return [new Date(g.inicio).toLocaleDateString("pt-BR"), h(g.inicio), h(g.fim), profs.find((p) => p.id === g.profissional_id)?.nome ?? "", g.tipo, g.cliente_nome ?? "", g.telefone ?? "", g.titulo, g.status, g.endereco ?? g.local_tipo];
                  }),
              })}
            />
            {cfg.data?.pode_configurar && (
              <Botao variante="secundario" onClick={() => setConfig(true)}>
                <Settings2 className="size-4" aria-hidden /> Configurar
              </Botao>
            )}
            <Botao onClick={() => setNovo({ dia, profissional_id: visao === "semana" ? (pSemana?.id ?? null) : (profs[0]?.id ?? null) })} disabled={!profs.length}>
              <Plus className="size-4" aria-hidden /> Novo agendamento
            </Botao>
          </div>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-xl border border-zinc-200 bg-white p-1">
          <button type="button" aria-label="Anterior" onClick={() => setDia(somarDias(dia, visao === "dia" ? -1 : -7))} className="rounded-lg p-2 hover:bg-zinc-100">
            <ChevronLeft className="size-4" />
          </button>
          <button type="button" onClick={() => setDia(diaBrDe(Date.now()))} className="rounded-lg px-3 py-1.5 text-sm font-medium hover:bg-zinc-100">
            Hoje
          </button>
          <button type="button" aria-label="Próximo" onClick={() => setDia(somarDias(dia, visao === "dia" ? 1 : 7))} className="rounded-lg p-2 hover:bg-zinc-100">
            <ChevronRight className="size-4" />
          </button>
        </div>
        <input type="date" aria-label="Dia" value={dia} onChange={(e) => e.target.value && setDia(e.target.value)} className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]" />
        <span className="text-lg font-semibold">{visao === "dia" ? rotuloDia(dia) : `${rotuloDia(de)} a ${rotuloDia(ate)}`}</span>
        <div className="ml-auto flex gap-1 rounded-xl bg-zinc-100 p-1" role="tablist">
          {(["dia", "semana"] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={visao === v} onClick={() => setVisao(v)} className={cn("rounded-lg px-4 py-2 text-sm font-medium", visao === v ? "bg-white shadow-sm" : "text-zinc-600")}>
              {v === "dia" ? "Dia" : "Semana"}
            </button>
          ))}
        </div>
      </div>
      {visao === "semana" && profs.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {profs.map((p, i) => (
            <button key={p.id} type="button" aria-pressed={pSemana?.id === p.id} onClick={() => setProfSemana(p.id)} className={cn("flex h-10 items-center gap-2 rounded-xl border px-4 text-sm font-medium", pSemana?.id === p.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}>
              <span className="size-2.5 rounded-full" style={{ background: corDe(p, i) }} />
              {p.nome}
            </button>
          ))}
        </div>
      )}
      {q.isSuccess && !profs.length && (
        <Vazio>
          {cfg.data?.pode_configurar ? (
            <>
              Cadastre quem atende em <button type="button" className="font-medium underline" onClick={() => setConfig(true)}>Configurar</button>.
            </>
          ) : (
            <>
              Você ainda não tem agenda.{" "}
              <button type="button" className="font-medium underline" onClick={() => eu1.mutate()}>
                Criar a minha agenda
              </button>
            </>
          )}
        </Vazio>
      )}
      {colunas.length > 0 && <Grade colunas={colunas} ags={ags} profs={profs} intervalo={q.data?.config.intervalo_min ?? 15} aoVazio={(p, d, t) => setNovo({ profissional_id: p, dia: d, hora: t })} aoAbrir={setAberto} />}
      {/* celular: lista do dia */}
      <ListaCelular ags={ags} profs={profs} aoAbrir={setAberto} />
      {novo && <NovoAgendamento inicial={novo} profs={profs} rotulo={rotulo} aoFechar={() => setNovo(null)} aoSalvar={() => (setNovo(null), atualizar())} souVendedor={eu.telas.includes("forca_vendas") && !eu.usuario.dono} />}
      {aberto && <DetalheAgendamento id={aberto} profs={profs} aoFechar={() => setAberto(null)} aoMudar={atualizar} />}
      {config && <ConfigAgenda aoFechar={() => (setConfig(false), atualizar())} />}
    </>
  );
}

function Grade({ colunas, ags, profs, intervalo, aoVazio, aoAbrir }: { colunas: { chave: string; titulo: string; dia: string; prof: Profissional }[]; ags: Agendamento[]; profs: Profissional[]; intervalo: number; aoVazio: (prof: string, dia: string, hora: string) => void; aoAbrir: (id: string) => void }) {
  // faixa de horas: da primeira entrada à última saída das jornadas (mínimo 08 às 18)
  const faixas = profs.flatMap((p) => Object.values(p.jornada).flat()) as [string, string][];
  const ini = Math.min(8 * 60, ...faixas.map(([a]) => minutoDoDia(a)), ...ags.map((g) => minutoDoDia(horaBrDe(g.inicio))));
  const fim = Math.max(18 * 60, ...faixas.map(([, b]) => minutoDoDia(b)), ...ags.map((g) => minutoDoDia(horaBrDe(g.fim))));
  const iniH = Math.floor(ini / 60) * 60;
  const fimH = Math.ceil(fim / 60) * 60;
  const altura = (fimH - iniH) * PX;
  const horas = Array.from({ length: (fimH - iniH) / 60 }, (_, i) => iniH + i * 60);
  return (
    <div className="hidden overflow-x-auto rounded-2xl border border-zinc-200 bg-white sm:block">
      <div className="flex min-w-max">
        <div className="sticky left-0 z-10 w-16 shrink-0 border-r border-zinc-100 bg-white pt-12">
          {horas.map((h) => (
            <div key={h} className="pr-2 text-right text-xs text-zinc-400" style={{ height: 60 * PX }}>
              {String(h / 60).padStart(2, "0")}:00
            </div>
          ))}
        </div>
        {colunas.map((col, ci) => {
          const prof = col.prof;
          const base = inicioDoDiaBr(col.dia);
          const daCol = ags.filter((g) => g.profissional_id === prof.id && diaBrDe(g.inicio) === col.dia);
          const jornada = (prof.jornada[String(diaSemana(col.dia)) as keyof Jornada] ?? []) as [string, string][];
          const pi = profs.findIndex((p) => p.id === prof.id);
          return (
            <div key={col.chave} className="w-52 shrink-0 border-r border-zinc-100 last:border-r-0 lg:w-60">
              <div className="flex h-12 items-center gap-2 border-b border-zinc-100 px-3 text-sm font-semibold">
                <span className="size-2.5 rounded-full" style={{ background: corDe(prof, pi) }} />
                <span className="truncate">{col.titulo}</span>
              </div>
              <div
                className="relative cursor-pointer bg-zinc-50"
                style={{ height: altura }}
                aria-label={`Agenda de ${col.titulo}`}
                onClick={(e) => {
                  const y = e.clientY - (e.currentTarget as HTMLDivElement).getBoundingClientRect().top;
                  const m = Math.floor((iniH + y / PX) / intervalo) * intervalo;
                  aoVazio(prof.id, col.dia, `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
                }}
              >
                {jornada.map(([a, b]) => (
                  <div key={a} className="absolute inset-x-0 bg-white" style={{ top: (minutoDoDia(a) - iniH) * PX, height: (minutoDoDia(b) - minutoDoDia(a)) * PX }} />
                ))}
                {horas.map((h) => (
                  <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-zinc-100" style={{ top: (h - iniH) * PX }} />
                ))}
                {daCol.map((g) => {
                  const top = ((g.inicio - base) / MIN - iniH) * PX;
                  const h = Math.max(22, ((g.fim - g.inicio) / MIN) * PX - 2);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={(e) => (e.stopPropagation(), aoAbrir(g.id))}
                      className={cn(
                        "absolute inset-x-1 overflow-hidden rounded-lg border-l-4 px-2 py-1 text-left text-xs shadow-xs transition-transform hover:scale-[1.01]",
                        g.tipo === "bloqueio" ? "border-zinc-400 bg-[repeating-linear-gradient(45deg,#f4f4f5,#f4f4f5_6px,#e4e4e7_6px,#e4e4e7_12px)] text-zinc-600" : "bg-white",
                        g.status === "faltou" && "opacity-50 line-through",
                        g.status === "concluido" && "opacity-60",
                      )}
                      style={{ top, height: h, ...(g.tipo !== "bloqueio" ? { borderLeftColor: corDe(prof, pi), background: g.status === "em_atendimento" ? "#eff6ff" : g.status === "confirmado" ? "#f0fdf4" : "#fff" } : {}) }}
                    >
                      <div className="font-semibold">
                        {horaBrDe(g.inicio)} {g.cliente_nome ?? g.titulo}
                      </div>
                      {h > 34 && <div className="truncate text-zinc-500">{g.tipo === "visita" ? "Visita" : g.titulo}</div>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ListaCelular({ ags, profs, aoAbrir }: { ags: Agendamento[]; profs: Profissional[]; aoAbrir: (id: string) => void }) {
  return (
    <div className="flex flex-col gap-2 sm:hidden">
      {ags.length === 0 && <Vazio>Nada marcado.</Vazio>}
      {ags.map((g) => {
        const p = profs.find((x) => x.id === g.profissional_id);
        return (
          <button key={g.id} type="button" onClick={() => aoAbrir(g.id)} className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-4 text-left">
            <div className="w-14 shrink-0 text-center">
              <div className="text-lg font-bold tabular-nums">{horaBrDe(g.inicio)}</div>
              <div className="text-xs text-zinc-500">{Math.round((g.fim - g.inicio) / MIN)} min</div>
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{g.cliente_nome ?? g.titulo}</div>
              <div className="truncate text-sm text-zinc-500">
                {g.tipo === "visita" ? "Visita" : g.titulo} · {p?.nome}
              </div>
            </div>
            <Selo tom={g.status === "confirmado" ? "marca" : "neutro"}>{NOME_STATUS[g.status]}</Selo>
          </button>
        );
      })}
    </div>
  );
}

// ---------- novo agendamento ----------
interface Rascunho {
  tipo: "atendimento" | "visita" | "bloqueio";
  profissional_id: string | null;
  servico_id: string | null;
  duracao: number;
  cliente: ClienteMini | null;
  nome: string;
  telefone: string;
  dia: string;
  hora: string;
  local: "empresa" | "cliente" | "online";
  endereco: string;
  observacao: string;
  titulo: string;
}

export function NovoAgendamento({ inicial, profs, rotulo, aoFechar, aoSalvar, souVendedor }: { inicial: Partial<Rascunho>; profs: Profissional[]; rotulo: string; aoFechar: () => void; aoSalvar: () => void; souVendedor: boolean }) {
  const [r, setR] = useState<Rascunho>({
    tipo: inicial.tipo ?? (souVendedor ? "visita" : "atendimento"), profissional_id: inicial.profissional_id ?? profs[0]?.id ?? null, servico_id: null, duracao: 30, cliente: inicial.cliente ?? null,
    nome: "", telefone: "", dia: inicial.dia ?? diaBrDe(Date.now()), hora: inicial.hora ?? "", local: souVendedor ? "cliente" : "empresa", endereco: "", observacao: "", titulo: "",
  });
  const mudar = (p: Partial<Rascunho>) => setR((x) => ({ ...x, ...p }));
  const [erro, setErro] = useState<{ codigo: string; texto: string } | null>(null);
  const [buscaCli, setBuscaCli] = useState("");
  const servicos = useQuery({ queryKey: ["servicos-agenda"], queryFn: async () => (await api<Servico[]>("GET", "/v1/produtos?limite=300")).filter((p) => p.tipo === "servico") });
  const prof = profs.find((p) => p.id === r.profissional_id);
  const servicosDoProf = (servicos.data ?? []).filter((s) => !prof?.servicos.length || prof.servicos.includes(s.id));
  const clientes = useQuery({ queryKey: ["clientes-busca", buscaCli], queryFn: () => api<ClienteMini[]>("GET", `/v1/clientes?limite=6&q=${encodeURIComponent(buscaCli)}`), enabled: buscaCli.trim().length > 1 && !r.cliente });
  const duracao = r.servico_id ? ((servicos.data ?? []).find((s) => s.id === r.servico_id)?.duracao_min ?? 30) : r.duracao;
  const livres = useQuery({
    queryKey: ["agenda-livres", r.profissional_id, r.dia, r.servico_id, duracao],
    queryFn: () => api<{ inicio: number; hora: string }[]>("GET", `/v1/agenda/livres?profissional=${r.profissional_id}&dia=${r.dia}${r.servico_id ? `&servico=${r.servico_id}` : `&duracao=${duracao}`}`),
    enabled: !!r.profissional_id && r.tipo !== "bloqueio",
  });
  const salvar = useMutation({
    mutationFn: (encaixe: boolean) =>
      api("POST", "/v1/agenda", {
        tipo: r.tipo, profissional_id: r.profissional_id, dia: r.dia, hora: r.hora, duracao_min: r.servico_id ? undefined : r.duracao, servico_id: r.tipo === "atendimento" ? r.servico_id : null,
        cliente_id: r.cliente?.id ?? null, cliente_nome: r.cliente ? null : r.nome.trim() || null, telefone: r.cliente ? null : r.telefone.trim() || null,
        local_tipo: r.tipo === "bloqueio" ? "empresa" : r.local, endereco: r.local === "cliente" ? r.endereco.trim() || null : null, observacao: r.observacao.trim() || null, titulo: r.tipo === "bloqueio" ? r.titulo.trim() || "Bloqueio" : null, encaixe,
      }),
    onSuccess: aoSalvar,
    onError: (e) => setErro(e instanceof ErroApi ? { codigo: e.codigo, texto: e.message } : { codigo: "", texto: "Não foi possível marcar." }),
  });
  const pronto = !!r.profissional_id && /^\d{2}:\d{2}$/.test(r.hora) && (r.tipo === "bloqueio" || !!r.cliente || r.nome.trim().length >= 2) && (r.local !== "cliente" || r.tipo === "bloqueio" || !!r.cliente || r.endereco.trim().length > 3);
  const chip = (ativo: boolean) => cn("h-11 rounded-xl border px-4 text-sm font-medium transition-colors", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white hover:bg-zinc-50");
  return (
    <TelaCheia
      titulo="Novo agendamento"
      subtitulo={r.hora ? `${rotuloDia(r.dia)} às ${r.hora}${prof ? ` · ${prof.nome}` : ""}` : "Escolha quem atende, o dia e o horário"}
      aoFechar={aoFechar}
      acoes={
        <Botao disabled={!pronto} carregando={salvar.isPending} onClick={() => (setErro(null), salvar.mutate(false))}>
          Marcar
        </Botao>
      }
    >
      <div className="mx-auto grid max-w-5xl gap-6 px-4 py-6 sm:px-8 lg:grid-cols-2">
        <section className="flex flex-col gap-5 rounded-2xl border border-zinc-200 bg-white p-6">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tipo">
            {(["atendimento", "visita", "bloqueio"] as const).map((t) => (
              <button key={t} type="button" aria-pressed={r.tipo === t} onClick={() => mudar({ tipo: t, local: t === "visita" ? "cliente" : r.local })} className={chip(r.tipo === t)}>
                {t === "atendimento" ? "Atendimento" : t === "visita" ? "Visita ao cliente" : "Bloquear horário"}
              </button>
            ))}
          </div>
          {profs.length > 1 && (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-zinc-700">{rotulo}</span>
              <div className="flex flex-wrap gap-2">
                {profs.map((p) => (
                  <button key={p.id} type="button" aria-pressed={r.profissional_id === p.id} onClick={() => mudar({ profissional_id: p.id, hora: "" })} className={chip(r.profissional_id === p.id)}>
                    {p.nome}
                  </button>
                ))}
              </div>
            </div>
          )}
          {r.tipo === "atendimento" && (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-zinc-700">Serviço</span>
              <div className="flex flex-wrap gap-2">
                {servicosDoProf.map((s) => (
                  <button key={s.id} type="button" aria-pressed={r.servico_id === s.id} onClick={() => mudar({ servico_id: r.servico_id === s.id ? null : s.id, hora: "" })} className={chip(r.servico_id === s.id)}>
                    {s.descricao} <span className="opacity-70">· {s.duracao_min ?? 30} min</span>
                  </button>
                ))}
                {servicos.isSuccess && !servicosDoProf.length && <p className="text-sm text-zinc-500">Nenhum serviço cadastrado. Cadastre em Produtos (tipo serviço, com a duração).</p>}
              </div>
            </div>
          )}
          {(r.tipo !== "atendimento" || !r.servico_id) && (
            <div className="flex flex-wrap gap-2" aria-label="Duração">
              {[15, 30, 45, 60, 90, 120].map((m) => (
                <button key={m} type="button" aria-pressed={r.duracao === m} onClick={() => mudar({ duracao: m, hora: "" })} className={chip(r.duracao === m)}>
                  {m < 60 ? `${m} min` : `${m / 60}${m % 60 ? ",5" : ""} h`}
                </button>
              ))}
            </div>
          )}
          {r.tipo !== "bloqueio" ? (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-zinc-700">Cliente</span>
              {r.cliente ? (
                <div className="flex items-center justify-between rounded-xl border border-zinc-200 px-4 py-3">
                  <span className="font-medium">{r.cliente.nome}</span>
                  <button type="button" className="text-sm text-zinc-500 underline" onClick={() => mudar({ cliente: null })}>
                    trocar
                  </button>
                </div>
              ) : (
                <>
                  <Campo rotulo="Buscar no cadastro" placeholder="Nome, CPF ou telefone" value={buscaCli} onChange={(e) => setBuscaCli(e.target.value)} />
                  {(clientes.data ?? []).map((c) => (
                    <button key={c.id} type="button" onClick={() => (mudar({ cliente: c }), setBuscaCli(""))} className="rounded-xl border border-zinc-200 px-4 py-2.5 text-left text-sm hover:bg-zinc-50">
                      <span className="font-medium">{c.nome}</span> <span className="text-zinc-500">{c.telefone ?? ""}</span>
                    </button>
                  ))}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Campo rotulo="Ou nome do cliente" value={r.nome} onChange={(e) => mudar({ nome: e.target.value })} />
                    <Campo rotulo="Telefone" inputMode="tel" placeholder="(62) 99999-9999" value={r.telefone} onChange={(e) => mudar({ telefone: e.target.value })} />
                  </div>
                </>
              )}
            </div>
          ) : (
            <Campo rotulo="Motivo do bloqueio" placeholder="Ex.: almoço, folga, curso" value={r.titulo} onChange={(e) => mudar({ titulo: e.target.value })} />
          )}
          {r.tipo !== "bloqueio" && (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-zinc-700">Onde</span>
              <div className="flex flex-wrap gap-2">
                {(["empresa", "cliente", "online"] as const).map((l) => (
                  <button key={l} type="button" aria-pressed={r.local === l} onClick={() => mudar({ local: l })} className={chip(r.local === l)}>
                    {l === "empresa" ? "Na empresa" : l === "cliente" ? "No cliente" : "Online"}
                  </button>
                ))}
              </div>
              {r.local === "cliente" && !r.cliente && <Campo rotulo="Endereço" value={r.endereco} onChange={(e) => mudar({ endereco: e.target.value })} />}
              {r.local === "cliente" && r.cliente && <p className="text-sm text-zinc-500">Vai no endereço do cadastro do cliente.</p>}
            </div>
          )}
          <Campo rotulo="Observação" value={r.observacao} onChange={(e) => mudar({ observacao: e.target.value })} />
        </section>
        <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-6">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-700">
              Dia
              <input type="date" value={r.dia} onChange={(e) => e.target.value && mudar({ dia: e.target.value, hora: "" })} className="h-12 rounded-xl border border-zinc-200 px-3 text-[15px]" />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-700">
              Horário
              <input type="time" step={300} value={r.hora} onChange={(e) => mudar({ hora: e.target.value })} className="h-12 rounded-xl border border-zinc-200 px-3 text-[15px]" />
            </label>
          </div>
          {r.tipo !== "bloqueio" && (
            <>
              <span className="text-sm font-medium text-zinc-700">Horários livres {prof ? `de ${prof.nome}` : ""}</span>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
                {(livres.data ?? []).map((l) => (
                  <button key={l.inicio} type="button" aria-pressed={r.hora === l.hora} onClick={() => mudar({ hora: l.hora })} className={cn("h-11 rounded-xl border text-sm font-semibold tabular-nums", r.hora === l.hora ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:bg-zinc-50")}>
                    {l.hora}
                  </button>
                ))}
              </div>
              {livres.isSuccess && !livres.data.length && <p className="text-sm text-zinc-500">Sem horário livre nesse dia. Escolha outro dia ou digite o horário para encaixar.</p>}
            </>
          )}
          {erro && (
            <div className="flex flex-col gap-3">
              <Aviso>{erro.texto}</Aviso>
              {(erro.codigo === "horario_ocupado" || erro.codigo === "fora_da_jornada") && (
                <Botao variante="secundario" carregando={salvar.isPending} onClick={() => (setErro(null), salvar.mutate(true))}>
                  Encaixar mesmo assim
                </Botao>
              )}
            </div>
          )}
        </section>
      </div>
    </TelaCheia>
  );
}

// ---------- detalhe ----------
function DetalheAgendamento({ id, profs, aoFechar, aoMudar }: { id: string; profs: Profissional[]; aoFechar: () => void; aoMudar: () => void }) {
  const qc = useQueryClient();
  const g = useQuery({ queryKey: ["agendamento", id], queryFn: () => api<Agendamento & { token: string; servico: { descricao: string; preco: number; duracao_min: number | null } | null; profissional: Profissional }>("GET", `/v1/agenda/${id}`) });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [remarcar, setRemarcar] = useState<{ dia: string; hora: string } | null>(null);
  const [motivo, setMotivo] = useState<string | null>(null);
  const feito = (t: string) => (setMsg({ tipo: "ok", texto: t }), void qc.invalidateQueries({ queryKey: ["agendamento", id] }), aoMudar());
  const falhou = (e: unknown) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível." });
  const status = useMutation({ mutationFn: (p: { para: string; motivo?: string }) => api("POST", `/v1/agenda/${id}/status`, p), onSuccess: (_r, p) => (setMotivo(null), feito(NOME_STATUS[p.para] ?? "Feito")), onError: falhou });
  const os = useMutation({ mutationFn: () => api<{ os_id: string }>("POST", `/v1/agenda/${id}/os`, {}), onSuccess: (r) => (feito("OS aberta"), (location.hash = `#/os?abrir=${r.os_id}`)), onError: falhou });
  // spec 78: clínica e salão abrem a ficha do cliente, não a OS
  const cfgFicha = useQuery({ queryKey: ["agenda-config"], queryFn: () => api<{ ficha_modelo: "saude" | "beleza" | null }>("GET", "/v1/agenda/config") });
  const usaFicha = !!cfgFicha.data?.ficha_modelo;
  const atender = useMutation({ mutationFn: () => api<{ cliente_id: string }>("POST", `/v1/agenda/${id}/atender`, {}), onSuccess: (r) => (feito("Atendimento iniciado"), (location.hash = `#/fichas?c=${r.cliente_id}&ag=${id}`)), onError: falhou });
  const dur = g.data ? Math.round((g.data.fim - g.data.inicio) / MIN) : 30;
  const livres = useQuery({ queryKey: ["agenda-livres", g.data?.profissional_id, remarcar?.dia, "dur", dur], queryFn: () => api<{ inicio: number; hora: string }[]>("GET", `/v1/agenda/livres?profissional=${g.data!.profissional_id}&dia=${remarcar!.dia}&duracao=${dur}`), enabled: !!remarcar && !!g.data });
  const mover = useMutation({ mutationFn: (encaixe: boolean) => api("PATCH", `/v1/agenda/${id}`, { dia: remarcar!.dia, hora: remarcar!.hora, encaixe }), onSuccess: () => (setRemarcar(null), feito("Remarcado")), onError: falhou });
  const v = g.data;
  const zap = zapDe(v?.telefone ?? null);
  const linkCliente = v ? `${location.origin}/#/h/${v.token}` : "";
  return (
    <TelaCheia
      titulo={v ? (v.cliente_nome ?? v.titulo) : "Agendamento"}
      subtitulo={v ? `${rotuloDia(diaBrDe(v.inicio))} · ${horaBrDe(v.inicio)} às ${horaBrDe(v.fim)} · ${v.profissional.nome}` : ""}
      aoFechar={aoFechar}
      acoes={
        v &&
        v.tipo !== "bloqueio" && (
          <>
            {v.status === "marcado" && <Botao variante="secundario" onClick={() => status.mutate({ para: "confirmado" })}>Confirmar</Botao>}
            {v.tipo === "atendimento" && ["marcado", "confirmado"].includes(v.status) && (
              <Botao carregando={os.isPending || atender.isPending} onClick={() => (usaFicha ? atender.mutate() : os.mutate())}>
                Iniciar atendimento
              </Botao>
            )}
            {usaFicha && v.tipo === "atendimento" && (v.cliente_id || v.status === "em_atendimento") && (
              <Botao variante="secundario" carregando={atender.isPending} onClick={() => (v.cliente_id ? (location.hash = `#/fichas?c=${v.cliente_id}&ag=${id}`) : atender.mutate())}>
                Abrir ficha
              </Botao>
            )}
            {v.status === "em_atendimento" && !usaFicha && <Botao onClick={() => status.mutate({ para: "concluido" })}>Concluir</Botao>}
          </>
        )
      }
    >
      {v && (
        <div className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-6 sm:px-8">
          {msg && <Aviso tipo={msg.tipo === "ok" ? "ok" : "erro"}>{msg.texto}</Aviso>}
          <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-6">
            <div className="flex items-center justify-between">
              <span className="text-lg font-semibold">{v.titulo}</span>
              <Selo tom={v.status === "confirmado" ? "marca" : "neutro"}>{NOME_STATUS[v.status]}</Selo>
            </div>
            {v.servico && <p className="text-zinc-600">{reais(v.servico.preco)} · {dur} min</p>}
            {v.telefone && <p className="text-zinc-600">Telefone: {v.telefone}</p>}
            {v.local_tipo === "cliente" && (
              <p className="flex items-center gap-2 text-zinc-600">
                <MapPin className="size-4" aria-hidden /> {v.endereco ?? "No cliente"}
              </p>
            )}
            {v.observacao && <p className="text-zinc-600">{v.observacao}</p>}
            <p className="text-sm text-zinc-500">Marcado {NOME_VIA[v.via] ?? ""}.</p>
            {v.os_id && (
              <a className="text-sm font-medium underline" href={`#/os?abrir=${v.os_id}`}>
                Abrir a OS deste atendimento
              </a>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {zap && (
              <a href={zap} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium hover:bg-zinc-50">
                WhatsApp do cliente
              </a>
            )}
            {v.tipo !== "bloqueio" && (
              <Botao variante="secundario" onClick={() => void navigator.clipboard.writeText(linkCliente).then(() => setMsg({ tipo: "ok", texto: "Link copiado: o cliente confirma ou cancela por ele." }))}>
                <Copy className="size-4" aria-hidden /> Link do cliente
              </Botao>
            )}
            {["marcado", "confirmado"].includes(v.status) && (
              <Botao variante="secundario" onClick={() => setRemarcar({ dia: diaBrDe(v.inicio), hora: "" })}>
                <CalendarDays className="size-4" aria-hidden /> Remarcar
              </Botao>
            )}
            {["marcado", "confirmado"].includes(v.status) && v.tipo !== "bloqueio" && <Botao variante="secundario" onClick={() => status.mutate({ para: "faltou" })}>Faltou</Botao>}
            {["marcado", "confirmado"].includes(v.status) && (
              <Botao variante="secundario" onClick={() => setMotivo("")}>
                <Trash2 className="size-4" aria-hidden /> Cancelar
              </Botao>
            )}
          </div>
          {motivo !== null && (
            <div className="flex items-end gap-2 rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="flex-1">
                <Campo rotulo="Motivo do cancelamento" autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} />
              </div>
              <Botao disabled={motivo.trim().length < 3} carregando={status.isPending} onClick={() => status.mutate({ para: "cancelado", motivo: motivo.trim() })}>
                Cancelar horário
              </Botao>
            </div>
          )}
          {remarcar && (
            <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4">
              <input type="date" aria-label="Novo dia" value={remarcar.dia} onChange={(e) => e.target.value && setRemarcar({ dia: e.target.value, hora: "" })} className="h-12 w-fit rounded-xl border border-zinc-200 px-3" />
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                {(livres.data ?? []).map((l) => (
                  <button key={l.inicio} type="button" aria-pressed={remarcar.hora === l.hora} onClick={() => setRemarcar({ ...remarcar, hora: l.hora })} className={cn("h-11 rounded-xl border text-sm font-semibold", remarcar.hora === l.hora ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200")}>
                    {l.hora}
                  </button>
                ))}
              </div>
              <Botao disabled={!remarcar.hora} carregando={mover.isPending} onClick={() => mover.mutate(false)}>
                Remarcar para {remarcar.hora || "..."}
              </Botao>
            </div>
          )}
        </div>
      )}
    </TelaCheia>
  );
}

// ---------- configuração ----------
const DIAS: { k: keyof Jornada; nome: string }[] = [
  { k: "1", nome: "Segunda" }, { k: "2", nome: "Terça" }, { k: "3", nome: "Quarta" }, { k: "4", nome: "Quinta" }, { k: "5", nome: "Sexta" }, { k: "6", nome: "Sábado" }, { k: "0", nome: "Domingo" },
];

function EditorJornada({ valor, aoMudar }: { valor: Jornada; aoMudar: (j: Jornada) => void }) {
  return (
    <div className="flex flex-col gap-2">
      {DIAS.map(({ k, nome }) => {
        const faixas = (valor[k] ?? []) as [string, string][];
        const set = (f: [string, string][]) => aoMudar({ ...valor, [k]: f });
        return (
          <div key={k} className="flex flex-wrap items-center gap-2">
            <label className="flex w-28 items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={faixas.length > 0} onChange={(e) => set(e.target.checked ? [["08:00", "12:00"], ["13:00", "18:00"]] : [])} className="size-4" />
              {nome}
            </label>
            {faixas.map(([a, b], i) => (
              <span key={i} className="flex items-center gap-1 text-sm">
                <input type="time" aria-label={`${nome} início ${i + 1}`} value={a} onChange={(e) => set(faixas.map((x, n) => (n === i ? [e.target.value, x[1]] : x)))} className="h-10 rounded-lg border border-zinc-200 px-2" />
                às
                <input type="time" aria-label={`${nome} fim ${i + 1}`} value={b} onChange={(e) => set(faixas.map((x, n) => (n === i ? [x[0], e.target.value] : x)))} className="h-10 rounded-lg border border-zinc-200 px-2" />
                <button type="button" aria-label="Tirar horário" onClick={() => set(faixas.filter((_, n) => n !== i))} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100">
                  ×
                </button>
              </span>
            ))}
            {faixas.length > 0 && faixas.length < 4 && (
              <button type="button" className="text-sm text-zinc-500 underline" onClick={() => set([...faixas, ["14:00", "18:00"]])}>
                + horário
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ConfigAgenda({ aoFechar }: { aoFechar: () => void }) {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["agenda-config"], queryFn: () => api<{ rotulo: string; intervalo_min: number; antecedencia_min: number; janela_dias: number; avisar_whatsapp: boolean; ficha_modelo: "saude" | "beleza" | null; link: string | null }>("GET", "/v1/agenda/config") });
  const profs = useQuery({ queryKey: ["agenda-profs"], queryFn: () => api<Profissional[]>("GET", "/v1/agenda/profissionais") });
  const usuarios = useQuery({ queryKey: ["usuarios"], queryFn: () => api<{ id: string; nome: string }[]>("GET", "/v1/usuarios").catch(() => []) });
  const servicos = useQuery({ queryKey: ["servicos-agenda"], queryFn: async () => (await api<Servico[]>("GET", "/v1/produtos?limite=300")).filter((p) => p.tipo === "servico") });
  const [msg, setMsg] = useState<string | null>(null);
  const [geral, setGeral] = useState<{ rotulo: string; intervalo_min: number; antecedencia_h: string; janela_dias: string; avisar_whatsapp: boolean; ficha_modelo: "saude" | "beleza" | null } | null>(null);
  const g = geral ?? (cfg.data ? { rotulo: cfg.data.rotulo, intervalo_min: cfg.data.intervalo_min, antecedencia_h: String(cfg.data.antecedencia_min / 60), janela_dias: String(cfg.data.janela_dias), avisar_whatsapp: cfg.data.avisar_whatsapp, ficha_modelo: cfg.data.ficha_modelo ?? null } : null);
  const salvarGeral = useMutation({
    mutationFn: () => api("PUT", "/v1/agenda/config", { rotulo: g!.rotulo.trim(), intervalo_min: g!.intervalo_min, antecedencia_min: Math.round(Number(g!.antecedencia_h.replace(",", ".")) * 60) || 0, janela_dias: Number(g!.janela_dias) || 30, avisar_whatsapp: g!.avisar_whatsapp, ficha_modelo: g!.ficha_modelo }),
    onSuccess: () => (setMsg("Configuração salva."), void qc.invalidateQueries({ queryKey: ["agenda-config"] })),
    onError: (e) => setMsg(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });
  const link = useMutation({ mutationFn: (ligado: boolean) => api("POST", "/v1/agenda/link", { ligado }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["agenda-config"] }) });
  const [editando, setEditando] = useState<(Partial<Profissional> & { nome: string; jornada: Jornada }) | null>(null);
  const salvarProf = useMutation({
    mutationFn: () => {
      const corpo = { nome: editando!.nome.trim(), usuario_id: editando!.usuario_id ?? null, online: editando!.online ?? true, jornada: editando!.jornada, servicos: editando!.servicos ?? [], cor: editando!.cor ?? null, conselho: editando!.conselho?.trim() || null, especialidade: editando!.especialidade?.trim() || null };
      return editando!.id ? api("PATCH", `/v1/agenda/profissionais/${editando!.id}`, corpo) : api("POST", "/v1/agenda/profissionais", corpo);
    },
    onSuccess: () => (setEditando(null), setMsg("Salvo."), void qc.invalidateQueries({ queryKey: ["agenda-profs"] })),
    onError: (e) => setMsg(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });
  const servico = useMutation({
    mutationFn: (p: { id: string; duracao_min?: number; agenda_online?: boolean }) => api("PATCH", `/v1/produtos/${p.id}`, p),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["servicos-agenda"] }),
  });
  const urlLink = cfg.data?.link ? `${location.origin}/#/ag/${cfg.data.link}` : null;
  const chip = (ativo: boolean) => cn("h-10 rounded-xl border px-3 text-sm font-medium", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white");
  const rotulo = g?.rotulo || "Profissional";
  return (
    <TelaCheia titulo="Configurar a agenda" subtitulo="Quem atende, os horários, os serviços e o link para o cliente marcar." aoFechar={aoFechar}>
      <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-6 sm:px-8">
        {msg && <Aviso tipo="info">{msg}</Aviso>}
        {g && (
          <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-6">
            <h2 className="text-lg font-semibold">Geral</h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <Campo rotulo="Como chamar quem atende" ajuda="Ex.: Dentista, Médico, Barbeiro, Técnico, Consultor" value={g.rotulo} onChange={(e) => setGeral({ ...g, rotulo: e.target.value })} />
              <Campo rotulo="Antecedência mínima (horas)" inputMode="decimal" ajuda="Pelo link, não marca antes disso." value={g.antecedencia_h} onChange={(e) => setGeral({ ...g, antecedencia_h: e.target.value })} />
              <Campo rotulo="Marca até quantos dias à frente" inputMode="numeric" value={g.janela_dias} onChange={(e) => setGeral({ ...g, janela_dias: e.target.value })} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-zinc-700">Grade de horários a cada</span>
              {[10, 15, 20, 30, 60].map((m) => (
                <button key={m} type="button" aria-pressed={g.intervalo_min === m} onClick={() => setGeral({ ...g, intervalo_min: m })} className={chip(g.intervalo_min === m)}>
                  {m} min
                </button>
              ))}
            </div>
            <div>
              <div className="mb-1 text-sm font-medium text-zinc-800">Como sua empresa atende?</div>
              <div className="mb-2 text-sm text-zinc-500">Muda o que abre ao iniciar o atendimento e as telas do menu.</div>
              <div className="flex flex-wrap gap-2">
                {([["saude", "Clínica e consultório (prontuário)"], ["beleza", "Salão, barbearia e estética (ficha e comanda)"], [null, "Oficina e assistência (ordem de serviço)"]] as const).map(([v, n]) => (
                  <button key={String(v)} type="button" onClick={() => setGeral({ ...g, ficha_modelo: v })} className={cn("h-10 rounded-full border px-4 text-sm transition", g.ficha_modelo === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-700 hover:border-zinc-300")}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <Interruptor rotulo="Avisar o cliente pelo WhatsApp quando marcar" ajuda="Usa o WhatsApp conectado em Canais." marcado={g.avisar_whatsapp} aoMudar={(v) => setGeral({ ...g, avisar_whatsapp: v })} />
            <Botao className="w-fit" carregando={salvarGeral.isPending} onClick={() => salvarGeral.mutate()}>
              Salvar
            </Botao>
          </section>
        )}
        <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">{rotulo === "Profissional" ? "Profissionais" : `${rotulo}s`}</h2>
            <Botao variante="secundario" onClick={() => setEditando({ nome: "", jornada: { "1": [["08:00", "12:00"], ["13:00", "18:00"]], "2": [["08:00", "12:00"], ["13:00", "18:00"]], "3": [["08:00", "12:00"], ["13:00", "18:00"]], "4": [["08:00", "12:00"], ["13:00", "18:00"]], "5": [["08:00", "12:00"], ["13:00", "18:00"]] }, online: true, servicos: [] })}>
              <Plus className="size-4" aria-hidden /> Cadastrar
            </Botao>
          </div>
          {(profs.data ?? []).map((p) => (
            <button key={p.id} type="button" onClick={() => setEditando({ ...p })} className="flex items-center justify-between rounded-xl border border-zinc-200 px-4 py-3 text-left hover:bg-zinc-50">
              <span className="font-medium">{p.nome}</span>
              <span className="text-sm text-zinc-500">{p.online ? "aparece no link" : "só por dentro"}</span>
            </button>
          ))}
          {editando && (
            <div className="flex flex-col gap-4 rounded-2xl border border-zinc-300 p-5">
              <Campo rotulo="Nome" autoFocus value={editando.nome} onChange={(e) => setEditando({ ...editando, nome: e.target.value })} />
              {cfg.data?.ficha_modelo === "saude" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Campo rotulo="Conselho e registro" placeholder="CRM 12345/GO" value={editando.conselho ?? ""} onChange={(e) => setEditando({ ...editando, conselho: e.target.value })} />
                  <Campo rotulo="Especialidade" placeholder="Clínica médica" value={editando.especialidade ?? ""} onChange={(e) => setEditando({ ...editando, especialidade: e.target.value })} />
                </div>
              )}
              {(usuarios.data ?? []).length > 0 && (
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium text-zinc-700">Usa o sistema? (vê a própria agenda)</span>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={chip(!editando.usuario_id)} onClick={() => setEditando({ ...editando, usuario_id: null })}>
                      Não usa
                    </button>
                    {(usuarios.data ?? []).map((u) => (
                      <button key={u.id} type="button" className={chip(editando.usuario_id === u.id)} onClick={() => setEditando({ ...editando, usuario_id: u.id })}>
                        {u.nome}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <Interruptor rotulo="Aparece no link público" marcado={editando.online ?? true} aoMudar={(v) => setEditando({ ...editando, online: v })} />
              <EditorJornada valor={editando.jornada} aoMudar={(j) => setEditando({ ...editando, jornada: j })} />
              {(servicos.data ?? []).length > 0 && (
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium text-zinc-700">Faz quais serviços (nenhum marcado = todos)</span>
                  <div className="flex flex-wrap gap-2">
                    {(servicos.data ?? []).map((s) => {
                      const tem = (editando.servicos ?? []).includes(s.id);
                      return (
                        <button key={s.id} type="button" className={chip(tem)} onClick={() => setEditando({ ...editando, servicos: tem ? (editando.servicos ?? []).filter((x) => x !== s.id) : [...(editando.servicos ?? []), s.id] })}>
                          {s.descricao}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex gap-2">
                <Botao disabled={editando.nome.trim().length < 2} carregando={salvarProf.isPending} onClick={() => salvarProf.mutate()}>
                  Salvar
                </Botao>
                <Botao variante="secundario" onClick={() => setEditando(null)}>
                  Fechar
                </Botao>
              </div>
            </div>
          )}
        </section>
        <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-6">
          <h2 className="text-lg font-semibold">Serviços que dá para marcar</h2>
          <p className="text-sm text-zinc-500">São os produtos do tipo serviço. Aqui você ajusta a duração e se o cliente pode marcar sozinho pelo link.</p>
          {(servicos.data ?? []).map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 px-4 py-3">
              <span className="min-w-0 flex-1 font-medium">{s.descricao}</span>
              <span className="text-sm text-zinc-500">{reais(s.preco)}</span>
              <select aria-label={`Duração de ${s.descricao}`} value={s.duracao_min ?? 30} onChange={(e) => servico.mutate({ id: s.id, duracao_min: Number(e.target.value) })} className="h-10 rounded-lg border border-zinc-200 px-2 text-sm">
                {[10, 15, 20, 30, 40, 45, 60, 90, 120, 180, 240].map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={s.agenda_online} onChange={(e) => servico.mutate({ id: s.id, agenda_online: e.target.checked })} className="size-4" />
                no link
              </label>
            </div>
          ))}
          {servicos.isSuccess && !servicos.data.length && <p className="text-sm text-zinc-500">Nenhum serviço. Cadastre em Produtos com o tipo "serviço".</p>}
        </section>
        <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-6">
          <h2 className="text-lg font-semibold">Link para o cliente marcar</h2>
          {urlLink ? (
            <div className="flex flex-col items-start gap-4 sm:flex-row">
              <Qr texto={urlLink} />
              <div className="flex min-w-0 flex-col gap-3">
                <p className="break-all text-sm text-zinc-600">{urlLink}</p>
                <div className="flex flex-wrap gap-2">
                  <Botao variante="secundario" onClick={() => void navigator.clipboard.writeText(urlLink).then(() => setMsg("Link copiado."))}>
                    <Copy className="size-4" aria-hidden /> Copiar
                  </Botao>
                  <Botao variante="secundario" onClick={() => link.mutate(true)}>
                    Trocar link
                  </Botao>
                  <Botao variante="secundario" onClick={() => link.mutate(false)}>
                    Desligar
                  </Botao>
                </div>
                <p className="text-sm text-zinc-500">Ponha no Instagram, no Google e no WhatsApp da loja. Trocar o link desliga o antigo.</p>
              </div>
            </div>
          ) : (
            <Botao className="w-fit" carregando={link.isPending} onClick={() => link.mutate(true)}>
              Ligar o link de agendamento
            </Botao>
          )}
        </section>
      </div>
    </TelaCheia>
  );
}

