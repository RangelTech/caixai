import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, Bell, Check, ChevronRight, Copy, ExternalLink, Hospital, Megaphone, MonitorSmartphone, Plus, Printer, RotateCcw, Stethoscope, Store, Tv, UserX, Users, UtensilsCrossed, Volume2, Wrench, X } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, BASE, ErroApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Cartao, cn, Selo, Titulo } from "../ui/base";

// ---------------- tipos da API ----------------
type Prioridade = "normal" | "preferencial" | "urgente";
interface Senha {
  id: string;
  codigo: string;
  fila_id: string;
  prioridade: Prioridade;
  status: string;
  nome: string | null;
  telefone: string | null;
  entrou_fila_em: number;
  chamada_em: number | null;
  chamadas: number;
  ponto_id: string | null;
  ponto_nome: string | null;
  atendimento_em: number | null;
}
interface Fila {
  id: string;
  nome: string;
  letra: string;
  pede_nome: number;
  ativo: number;
  descricao: string | null;
}
interface Ponto {
  id: string;
  nome: string;
  ativo: number;
}
interface Atendimento {
  loja_id: string;
  ligado: boolean;
  modelo?: string;
  painel_pedidos?: boolean;
  filas?: (Fila & { aguardando: Senha[] })[];
  pontos?: Ponto[];
  em_atendimento?: Senha[];
  ultimas?: Senha[];
  numeros?: { emitidas: number; atendidas: number; nao_vieram: number; espera_media_min: number | null };
}
interface Config {
  loja_id: string;
  ligado: boolean;
  config: { modelo: string; voz: boolean; proporcao_pref: number; mensagem_painel: string | null; mostrar_nome: boolean } | null;
  filas: Fila[];
  pontos: Ponto[];
  aparelhos: { id: string; tipo: "totem" | "painel"; nome: string; visto_em: number | null }[];
}
interface Modelo {
  id: string;
  nome: string;
  descricao: string;
  painelPedidos: boolean;
  filas: { nome: string; letra: string; pede_nome: boolean }[];
  pontos: string[];
}

const minutos = (desde: number, agora = Date.now()) => Math.max(0, Math.floor((agora - desde) / 60_000));
const ICONE_MODELO: Record<string, ReactNode> = {
  clinica: <Stethoscope className="size-5" />,
  hospital: <Hospital className="size-5" />,
  balcao: <Wrench className="size-5" />,
  food: <UtensilsCrossed className="size-5" />,
  publico: <Users className="size-5" />,
  balcao_setor: <Store className="size-5" />,
};
const NOME_PRIOR: Record<Prioridade, string> = { normal: "Normal", preferencial: "Preferencial", urgente: "Urgente" };

function SeloPrior({ p }: { p: Prioridade }) {
  if (p === "normal") return null;
  return <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", p === "urgente" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800")}>{NOME_PRIOR[p]}</span>;
}

export function Qr({ texto, tamanho = 160, className }: { texto: string; tamanho?: number; className?: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    void QRCode.toString(texto, { type: "svg", margin: 1, errorCorrectionLevel: "M", width: tamanho }).then(setSvg);
  }, [texto, tamanho]);
  return <div className={className} style={{ width: tamanho, height: tamanho }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

// =====================================================================================================
// Tela interna: Atendimento + Configurar
// =====================================================================================================
export function Senhas({ caminho }: { caminho: string }) {
  const { eu } = useSessao();
  const podeConfig = eu.telas.includes("senhas_config");
  const podeAtender = eu.telas.includes("senhas");
  const aba = caminho.startsWith("/senhas/configurar") || !podeAtender ? "config" : "atender";
  return (
    <div>
      <Titulo titulo="Senhas e chamada" descricao="Quem chega pega a senha, quem atende chama, a TV mostra e fala. Serve para clínica, balcão, food e atendimento ao público." />
      {podeConfig && podeAtender && (
        <div className="mb-6 flex gap-1 rounded-xl bg-zinc-100 p-1 text-sm font-medium w-fit">
          {[
            { c: "/senhas", n: "Atendimento", a: "atender" },
            { c: "/senhas/configurar", n: "Configurar", a: "config" },
          ].map((t) => (
            <a key={t.c} href={`#${t.c}`} className={cn("rounded-lg px-4 py-2 transition-colors", aba === t.a ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-800")}>
              {t.n}
            </a>
          ))}
        </div>
      )}
      {aba === "config" ? <Configurar /> : <TelaAtendimento podeConfig={podeConfig} />}
    </div>
  );
}

const CHAVE_PONTO = "caixai.senhas.ponto";
const CHAVE_FILAS = "caixai.senhas.filas";

function TelaAtendimento({ podeConfig }: { podeConfig: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["senhas-atendimento"], queryFn: () => api<Atendimento>("GET", "/v1/senhas/atendimento"), refetchInterval: 2000 });
  const [ponto, setPonto] = useState<string>(() => localStorage.getItem(CHAVE_PONTO) ?? "");
  const [minhas, setMinhas] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(CHAVE_FILAS) ?? "[]") as string[];
    } catch {
      return [];
    }
  });
  const [erro, setErro] = useState<string | null>(null);
  const [transferir, setTransferir] = useState(false);
  const d = q.data;
  const pontos = d?.pontos ?? [];
  const filas = d?.filas ?? [];
  // primeira vez: primeiro ponto e todas as filas
  useEffect(() => {
    if (!d?.ligado) return;
    if (!pontos.some((p) => p.id === ponto) && pontos[0]) setPonto(pontos[0].id);
    const validas = minhas.filter((f) => filas.some((x) => x.id === f));
    if (!validas.length && filas.length) setMinhas(filas.map((f) => f.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d?.ligado, pontos.length, filas.length]);
  useEffect(() => {
    localStorage.setItem(CHAVE_PONTO, ponto);
  }, [ponto]);
  useEffect(() => {
    localStorage.setItem(CHAVE_FILAS, JSON.stringify(minhas));
  }, [minhas]);

  const acao = useMutation({
    mutationFn: async (f: () => Promise<unknown>) => f(),
    onSuccess: () => (setErro(null), void qc.invalidateQueries({ queryKey: ["senhas-atendimento"] })),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não deu certo. Tente de novo."),
  });

  if (q.isLoading) return null;
  if (!d?.ligado)
    return (
      <Cartao className="flex flex-col items-start gap-4 p-8">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-zinc-900 text-white">
          <Megaphone className="size-6" />
        </div>
        <div>
          <div className="text-lg font-semibold">O módulo de senhas ainda não está ligado nesta loja</div>
          <p className="mt-1 max-w-xl text-[15px] text-zinc-500">Escolha um modelo pronto (clínica, hospital, balcão de vendas, food, atendimento ao público) e em um minuto a loja já emite e chama senhas.</p>
        </div>
        {podeConfig ? <Botao onClick={() => (location.hash = "#/senhas/configurar")}>Ligar agora <ChevronRight className="size-4" /></Botao> : <Aviso tipo="info">Peça ao responsável para ligar em Senhas › Configurar.</Aviso>}
      </Cartao>
    );

  const meuPonto = pontos.find((p) => p.id === ponto) ?? null;
  const atual = (d.em_atendimento ?? []).find((s) => s.ponto_id === ponto) ?? null;
  const esperando = filas.filter((f) => minhas.includes(f.id)).reduce((n, f) => n + f.aguardando.length, 0);
  const filaDe = (id: string) => filas.find((f) => f.id === id)?.nome ?? "";

  return (
    <div className="flex flex-col gap-6">
      {/* onde estou e o que atendo */}
      <Cartao className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
        <label className="flex items-center gap-2 text-sm text-zinc-500">
          Estou em
          <select value={ponto} onChange={(e) => setPonto(e.target.value)} className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-sm font-medium text-zinc-900">
            {pontos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-500">
          Atendo
          {filas.map((f) => {
            const on = minhas.includes(f.id);
            return (
              <button key={f.id} type="button" onClick={() => setMinhas((m) => (on ? m.filter((x) => x !== f.id) : [...m, f.id]))} className={cn("rounded-full border px-3 py-1.5 text-sm font-medium transition-colors", on ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300")}>
                {f.nome} <span className={cn("ml-1 tabular-nums", on ? "text-zinc-300" : "text-zinc-400")}>{f.aguardando.length}</span>
              </button>
            );
          })}
        </div>
        <div className="ml-auto flex gap-2">
          <Numero rotulo="Emitidas" valor={d.numeros?.emitidas ?? 0} />
          <Numero rotulo="Atendidas" valor={d.numeros?.atendidas ?? 0} />
          <Numero rotulo="Espera média" valor={d.numeros?.espera_media_min != null ? `${d.numeros.espera_media_min} min` : "—"} />
        </div>
      </Cartao>
      {erro && <Aviso>{erro}</Aviso>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          {/* agora */}
          <Cartao className="overflow-hidden p-0">
            {atual ? (
              <div className="flex flex-col gap-6 p-8 md:flex-row md:items-center">
                <div className="flex-1">
                  <div className="flex items-center gap-2 text-sm text-zinc-500">
                    <span className="relative flex size-2">
                      <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                      <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
                    </span>
                    {atual.status === "atendimento" ? "Em atendimento" : `Chamada ${atual.chamadas}x`} · {filaDe(atual.fila_id)} · {meuPonto?.nome}
                  </div>
                  <div className="mt-2 text-7xl font-bold tracking-tight text-zinc-900 tabular-nums">{atual.codigo}</div>
                  <div className="mt-2 flex items-center gap-2 text-[15px] text-zinc-600">
                    {atual.nome ?? "Sem nome"} <SeloPrior p={atual.prioridade} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 md:w-72">
                  {atual.status === "chamada" ? (
                    <>
                      <Botao tamanho="lg" className="col-span-2" onClick={() => acao.mutate(() => api("POST", `/v1/senhas/${atual.id}/atender`))}>
                        <Check className="size-4" /> Chegou, atender
                      </Botao>
                      <Botao variante="secundario" disabled={atual.chamadas >= 3} onClick={() => acao.mutate(() => api("POST", `/v1/senhas/${atual.id}/chamar`, { ponto_id: ponto, de_novo: true }))}>
                        <Bell className="size-4" /> Chamar de novo
                      </Botao>
                      <Botao variante="perigo" onClick={() => acao.mutate(() => api("POST", `/v1/senhas/${atual.id}/nao-veio`))}>
                        <UserX className="size-4" /> Não veio
                      </Botao>
                    </>
                  ) : (
                    <Botao tamanho="lg" className="col-span-2" onClick={() => acao.mutate(() => api("POST", `/v1/senhas/${atual.id}/encerrar`))}>
                      <Check className="size-4" /> Encerrar atendimento
                    </Botao>
                  )}
                  {filas.length > 1 && (
                    <Botao variante="secundario" className="col-span-2" onClick={() => setTransferir((v) => !v)}>
                      <ArrowRightLeft className="size-4" /> Mandar para outra fila
                    </Botao>
                  )}
                  {transferir && (
                    <div className="col-span-2 flex flex-col gap-1 rounded-xl border border-zinc-200 p-2">
                      {filas
                        .filter((f) => f.id !== atual.fila_id)
                        .map((f) => (
                          <button key={f.id} type="button" onClick={() => (setTransferir(false), acao.mutate(() => api("POST", `/v1/senhas/${atual.id}/transferir`, { fila_id: f.id })))} className="rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-50">
                            {f.nome} <span className="text-zinc-400">· mantém {atual.codigo}</span>
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-4 px-8 py-12 text-center">
                <div className="text-sm text-zinc-500">{esperando ? `${esperando} ${esperando === 1 ? "pessoa esperando" : "pessoas esperando"} nas suas filas` : "Ninguém esperando nas suas filas agora"}</div>
                <Botao tamanho="lg" className="h-16 min-w-72 rounded-2xl text-lg" disabled={!esperando || !minhas.length || !ponto} carregando={acao.isPending} onClick={() => acao.mutate(() => api("POST", "/v1/senhas/chamar-proxima", { ponto_id: ponto, filas: minhas }))}>
                  <Megaphone className="size-5" /> Chamar próxima
                </Botao>
                <div className="text-xs text-zinc-400">Urgente passa na frente; preferencial intercala com a normal.</div>
              </div>
            )}
          </Cartao>

          {/* filas */}
          <div className="grid gap-4 md:grid-cols-2">
            {filas
              .filter((f) => minhas.includes(f.id))
              .map((f) => (
                <Cartao key={f.id} className="p-0">
                  <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
                    <div className="font-semibold">{f.nome}</div>
                    <Selo>{f.aguardando.length} na fila</Selo>
                  </div>
                  <ul className="max-h-80 divide-y divide-zinc-100 overflow-y-auto">
                    {f.aguardando.length === 0 && <li className="px-5 py-6 text-center text-sm text-zinc-400">Fila vazia</li>}
                    {f.aguardando.map((s, i) => (
                      <li key={s.id} className="group flex items-center gap-3 px-5 py-3">
                        <span className="w-5 text-xs tabular-nums text-zinc-400">{i + 1}</span>
                        <span className="font-semibold tabular-nums">{s.codigo}</span>
                        <span className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="min-w-[3rem] truncate text-sm text-zinc-500">{s.nome ?? ""}</span>
                          <SeloPrior p={s.prioridade} />
                        </span>
                        <span className="text-xs tabular-nums text-zinc-400">{minutos(s.entrou_fila_em)} min</span>
                        <button type="button" title="Chamar esta" disabled={!!atual} onClick={() => acao.mutate(() => api("POST", `/v1/senhas/${s.id}/chamar`, { ponto_id: ponto }))} className="rounded-lg p-1.5 text-zinc-400 opacity-0 transition-opacity hover:bg-zinc-100 hover:text-zinc-900 group-hover:opacity-100 disabled:hidden">
                          <Megaphone className="size-4" />
                        </button>
                        <button type="button" title="Cancelar senha" onClick={() => acao.mutate(() => api("POST", `/v1/senhas/${s.id}/cancelar`))} className="rounded-lg p-1.5 text-zinc-400 opacity-0 transition-opacity hover:bg-red-50 hover:text-red-600 group-hover:opacity-100">
                          <X className="size-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </Cartao>
              ))}
          </div>
        </div>

        <div className="flex flex-col gap-6">
          <EmitirSenha filas={filas} />
          <Cartao className="p-0">
            <div className="border-b border-zinc-100 px-5 py-3.5 font-semibold">Últimas chamadas</div>
            <ul className="divide-y divide-zinc-100">
              {(d.ultimas ?? []).length === 0 && <li className="px-5 py-6 text-center text-sm text-zinc-400">Nenhuma chamada hoje</li>}
              {(d.ultimas ?? []).map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <span className="font-semibold tabular-nums">{s.codigo}</span>
                  <span className="flex-1 truncate text-zinc-500">{s.ponto_nome}</span>
                  {s.status === "nao_veio" ? (
                    <button type="button" onClick={() => acao.mutate(() => api("POST", `/v1/senhas/${s.id}/voltar`))} className="flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-900">
                      <RotateCcw className="size-3" /> Apareceu
                    </button>
                  ) : (
                    <span className="text-xs text-zinc-400">{s.status === "encerrada" ? "atendida" : s.status === "atendimento" ? "em atendimento" : s.status === "chamada" ? "chamada" : ""}</span>
                  )}
                </li>
              ))}
            </ul>
          </Cartao>
        </div>
      </div>
    </div>
  );
}

function Numero({ rotulo, valor }: { rotulo: string; valor: string | number }) {
  return (
    <div className="rounded-xl bg-zinc-50 px-3.5 py-2 text-right">
      <div className="text-[11px] uppercase tracking-wide text-zinc-400">{rotulo}</div>
      <div className="text-base font-semibold tabular-nums text-zinc-900">{valor}</div>
    </div>
  );
}

function EmitirSenha({ filas }: { filas: Fila[] }) {
  const qc = useQueryClient();
  const [fila, setFila] = useState(filas[0]?.id ?? "");
  const [prior, setPrior] = useState<Prioridade>("normal");
  const [nome, setNome] = useState("");
  const [tel, setTel] = useState("");
  const [feita, setFeita] = useState<{ codigo: string; fila: string; acompanhar: string; na_frente: number } | null>(null);
  const f = filas.find((x) => x.id === fila) ?? filas[0];
  const emitir = useMutation({
    mutationFn: () => api<{ codigo: string; fila: string; acompanhar: string; na_frente: number }>("POST", "/v1/senhas", { fila_id: f!.id, prioridade: prior, ...(nome.trim() ? { nome } : {}), ...(tel.trim() ? { telefone: tel } : {}) }),
    onSuccess: (r) => (setFeita(r), setNome(""), setTel(""), setPrior("normal"), void qc.invalidateQueries({ queryKey: ["senhas-atendimento"] })),
  });
  if (!f) return null;
  return (
    <Cartao className="flex flex-col gap-4">
      <div className="font-semibold">Emitir senha</div>
      <div className="flex flex-wrap gap-2">
        {filas.map((x) => (
          <button key={x.id} type="button" onClick={() => setFila(x.id)} className={cn("rounded-xl border px-3 py-2 text-sm", x.id === f.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:border-zinc-300")}>
            {x.nome}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-zinc-100 p-1 text-sm">
        {(["normal", "preferencial", "urgente"] as Prioridade[]).map((p) => (
          <button key={p} type="button" onClick={() => setPrior(p)} className={cn("rounded-lg py-1.5", prior === p ? "bg-white font-medium shadow-sm" : "text-zinc-500")}>
            {NOME_PRIOR[p]}
          </button>
        ))}
      </div>
      <Campo rotulo={f.pede_nome ? "Nome (obrigatório nesta fila)" : "Nome (opcional)"} value={nome} onChange={(e) => setNome(e.target.value)} />
      <Campo rotulo="WhatsApp (opcional)" ajuda="Avisamos quando for a vez." inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} />
      {emitir.isError && <Aviso>{emitir.error instanceof ErroApi ? emitir.error.message : "Não deu certo."}</Aviso>}
      <Botao onClick={() => emitir.mutate()} carregando={emitir.isPending} disabled={!!f.pede_nome && !nome.trim()}>
        <Plus className="size-4" /> Emitir senha
      </Botao>
      {feita && (
        <div className="flex items-center gap-4 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
          <Qr texto={`${location.origin}/${feita.acompanhar}`} tamanho={88} className="shrink-0 rounded-lg bg-white p-1" />
          <div className="min-w-0">
            <div className="text-3xl font-bold tabular-nums">{feita.codigo}</div>
            <div className="text-xs text-zinc-500">
              {feita.fila} · {feita.na_frente} na frente
            </div>
            <div className="mt-1 text-xs text-zinc-400">O QR abre o acompanhamento no celular.</div>
          </div>
        </div>
      )}
    </Cartao>
  );
}

function Configurar() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["senhas-config"], queryFn: () => api<Config>("GET", "/v1/senhas/config") });
  const modelos = useQuery({ queryKey: ["senhas-modelos"], queryFn: () => api<Modelo[]>("GET", "/v1/senhas/modelos") });
  const [trocar, setTrocar] = useState(false);
  const [novoLink, setNovoLink] = useState<{ tipo: string; caminho: string } | null>(null);
  const [nomeFila, setNomeFila] = useState("");
  const [letraFila, setLetraFila] = useState("");
  const [nomePonto, setNomePonto] = useState("");
  const atualizar = () => void qc.invalidateQueries({ queryKey: ["senhas-config"] });
  const m = useMutation({ mutationFn: async (f: () => Promise<unknown>) => f(), onSuccess: atualizar });
  const c = cfg.data;
  if (!c || !modelos.data) return null;

  if (!c.ligado || trocar)
    return (
      <div className="flex flex-col gap-6">
        <div>
          <div className="text-lg font-semibold">{c.ligado ? "Trocar o modelo" : "Escolha como a sua loja atende"}</div>
          <p className="text-[15px] text-zinc-500">O modelo cria as filas e os pontos de chamada. Depois você ajusta nomes, guichês e consultórios.{c.ligado ? " As filas atuais são desligadas (nada é apagado)." : ""}</p>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {modelos.data.map((mo) => (
            <button key={mo.id} type="button" onClick={() => m.mutate(async () => (await api("POST", "/v1/senhas/modelo", { modelo: mo.id }), setTrocar(false)))} className="group flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5 text-left transition-all hover:-translate-y-0.5 hover:border-zinc-300 hover:shadow-md">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700 transition-colors group-hover:bg-zinc-900 group-hover:text-white">{ICONE_MODELO[mo.id]}</div>
                <div className="font-semibold">{mo.nome}</div>
              </div>
              <p className="text-sm text-zinc-500">{mo.descricao}</p>
              <div className="flex flex-wrap gap-1.5">
                {mo.filas.map((f) => (
                  <span key={f.nome} className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600">
                    {f.letra} · {f.nome}
                  </span>
                ))}
              </div>
            </button>
          ))}
        </div>
        {c.ligado && (
          <Botao variante="fantasma" className="w-fit" onClick={() => setTrocar(false)}>
            Voltar
          </Botao>
        )}
      </div>
    );

  const modelo = modelos.data.find((x) => x.id === c.config?.modelo);
  const filasAtivas = c.filas.filter((f) => f.ativo === 1);
  const pontosAtivos = c.pontos.filter((p) => p.ativo === 1);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Cartao className="flex items-center gap-4 lg:col-span-2">
        <div className="flex size-11 items-center justify-center rounded-2xl bg-zinc-900 text-white">{ICONE_MODELO[c.config?.modelo ?? ""] ?? <Megaphone className="size-5" />}</div>
        <div className="flex-1">
          <div className="text-sm text-zinc-500">Modelo</div>
          <div className="font-semibold">{modelo?.nome ?? c.config?.modelo}</div>
        </div>
        <Botao variante="secundario" onClick={() => setTrocar(true)}>
          Trocar modelo
        </Botao>
      </Cartao>

      <Cartao className="flex flex-col gap-4">
        <div>
          <div className="font-semibold">Filas</div>
          <p className="text-sm text-zinc-500">Onde a pessoa espera. A letra vai na senha (R001).</p>
        </div>
        <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200">
          {filasAtivas.map((f) => (
            <li key={f.id} className="flex items-center gap-3 px-4 py-3">
              <span className="flex size-8 items-center justify-center rounded-lg bg-zinc-100 text-sm font-bold">{f.letra}</span>
              <span className="flex-1 font-medium">{f.nome}</span>
              <label className="flex items-center gap-2 text-xs text-zinc-500">
                <input type="checkbox" checked={f.pede_nome === 1} onChange={(e) => m.mutate(() => api("PATCH", `/v1/senhas/filas/${f.id}`, { pede_nome: e.target.checked }))} className="size-4 accent-zinc-900" /> pede nome
              </label>
              <button type="button" title="Desligar fila" onClick={() => m.mutate(() => api("PATCH", `/v1/senhas/filas/${f.id}`, { ativo: false }))} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900">
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Campo rotulo="Nova fila" placeholder="Ex.: Retorno" value={nomeFila} onChange={(e) => setNomeFila(e.target.value)} />
          </div>
          <div className="w-20">
            <Campo rotulo="Letra" maxLength={2} value={letraFila} onChange={(e) => setLetraFila(e.target.value.toUpperCase())} />
          </div>
          <Botao variante="secundario" disabled={nomeFila.trim().length < 2 || !letraFila.trim()} onClick={() => m.mutate(async () => (await api("POST", "/v1/senhas/filas", { nome: nomeFila, letra: letraFila }), setNomeFila(""), setLetraFila("")))}>
            <Plus className="size-4" />
          </Botao>
        </div>
      </Cartao>

      <Cartao className="flex flex-col gap-4">
        <div>
          <div className="font-semibold">Pontos de chamada</div>
          <p className="text-sm text-zinc-500">Para onde a pessoa vai: guichê, consultório, balcão, vendedor.</p>
        </div>
        <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200">
          {pontosAtivos.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-4 py-3">
              <span className="flex-1 font-medium">{p.nome}</span>
              <button type="button" title="Desligar" onClick={() => m.mutate(() => api("PATCH", `/v1/senhas/pontos/${p.id}`, { ativo: false }))} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900">
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Campo rotulo="Novo ponto" placeholder="Ex.: Consultório 3" value={nomePonto} onChange={(e) => setNomePonto(e.target.value)} />
          </div>
          <Botao variante="secundario" disabled={nomePonto.trim().length < 2} onClick={() => m.mutate(async () => (await api("POST", "/v1/senhas/pontos", { nome: nomePonto }), setNomePonto("")))}>
            <Plus className="size-4" />
          </Botao>
        </div>
      </Cartao>

      <Cartao className="flex flex-col gap-4">
        <div>
          <div className="font-semibold">Totem e TV</div>
          <p className="text-sm text-zinc-500">Abra o link no tablet da entrada (totem) e na TV da sala (painel). Não precisa de login.</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Botao variante="secundario" onClick={() => m.mutate(async () => setNovoLink({ tipo: "Totem de senha", caminho: (await api<{ caminho: string }>("POST", "/v1/senhas/aparelhos", { tipo: "totem", nome: `Totem ${c.aparelhos.filter((x) => x.tipo === "totem").length + 1}` })).caminho }))}>
            <MonitorSmartphone className="size-4" /> Novo totem
          </Botao>
          <Botao variante="secundario" onClick={() => m.mutate(async () => setNovoLink({ tipo: "TV de chamada", caminho: (await api<{ caminho: string }>("POST", "/v1/senhas/aparelhos", { tipo: "painel", nome: `TV ${c.aparelhos.filter((x) => x.tipo === "painel").length + 1}` })).caminho }))}>
            <Tv className="size-4" /> Nova TV
          </Botao>
        </div>
        {novoLink && <LinkAparelho {...novoLink} />}
        <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200">
          {c.aparelhos.length === 0 && <li className="px-4 py-4 text-center text-sm text-zinc-400">Nenhum aparelho ainda</li>}
          {c.aparelhos.map((ap) => (
            <li key={ap.id} className="flex items-center gap-3 px-4 py-3 text-sm">
              {ap.tipo === "totem" ? <MonitorSmartphone className="size-4 text-zinc-400" /> : <Tv className="size-4 text-zinc-400" />}
              <span className="flex-1 font-medium">{ap.nome}</span>
              <span className="text-xs text-zinc-400">{ap.visto_em ? `visto ${new Date(ap.visto_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : "nunca aberto"}</span>
              <button type="button" title="Desligar" onClick={() => m.mutate(() => api("DELETE", `/v1/senhas/aparelhos/${ap.id}`))} className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600">
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      </Cartao>

      <Cartao className="flex flex-col gap-4">
        <div className="font-semibold">Preferências</div>
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            <span className="font-medium">TV fala a senha</span>
            <span className="block text-zinc-500">"Senha R, 15, Consultório 2"</span>
          </span>
          <input type="checkbox" className="size-5 accent-zinc-900" checked={!!c.config?.voz} onChange={(e) => m.mutate(() => api("PATCH", "/v1/senhas/config", { voz: e.target.checked }))} />
        </label>
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            <span className="font-medium">Primeiro nome na TV</span>
            <span className="block text-zinc-500">Bom para food. Em saúde, deixe desligado.</span>
          </span>
          <input type="checkbox" className="size-5 accent-zinc-900" checked={!!c.config?.mostrar_nome} onChange={(e) => m.mutate(() => api("PATCH", "/v1/senhas/config", { mostrar_nome: e.target.checked }))} />
        </label>
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            <span className="font-medium">Preferenciais seguidas</span>
            <span className="block text-zinc-500">Quantas preferenciais antes de uma normal.</span>
          </span>
          <select value={c.config?.proporcao_pref ?? 1} onChange={(e) => m.mutate(() => api("PATCH", "/v1/senhas/config", { proporcao_pref: Number(e.target.value) }))} className="h-10 rounded-xl border border-zinc-200 px-3">
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </Cartao>
    </div>
  );
}

function LinkAparelho({ tipo, caminho }: { tipo: string; caminho: string }) {
  const url = `${location.origin}/${caminho}`;
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
      <Qr texto={url} tamanho={96} className="shrink-0 rounded-lg bg-white p-1" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-emerald-900">{tipo} criado</div>
        <div className="mt-0.5 text-xs text-emerald-800/80">Aponte a câmera do aparelho para o QR, ou copie o link. Guarde: ele não aparece de novo.</div>
        <div className="mt-2 flex gap-2">
          <Botao variante="secundario" className="h-8 px-3 text-xs" onClick={() => void navigator.clipboard.writeText(url).then(() => setCopiado(true))}>
            <Copy className="size-3.5" /> {copiado ? "Copiado" : "Copiar link"}
          </Botao>
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-zinc-700 hover:bg-white">
            <ExternalLink className="size-3.5" /> Abrir
          </a>
        </div>
      </div>
    </div>
  );
}

// =====================================================================================================
// Públicas: totem, TV e acompanhar
// =====================================================================================================
function useTokenAparelho(chave: string, doLink: string) {
  const [token] = useState(() => {
    try {
      if (doLink) localStorage.setItem(chave, doLink);
      return doLink || localStorage.getItem(chave) || "";
    } catch {
      return doLink;
    }
  });
  return token;
}
async function publica<T>(caminho: string, token: string, corpo?: unknown): Promise<T> {
  const r = await fetch(`${BASE}${caminho}`, { method: corpo ? "POST" : "GET", headers: { "x-aparelho": token, ...(corpo ? { "content-type": "application/json" } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
  const j = (await r.json().catch(() => null)) as (T & { mensagem?: string }) | null;
  if (!r.ok) throw new Error(j?.mensagem ?? "Não foi possível falar com o sistema.");
  return j as T;
}

function Relogio({ className }: { className?: string }) {
  const [t, setT] = useState(new Date());
  useEffect(() => {
    const i = setInterval(() => setT(new Date()), 10_000);
    return () => clearInterval(i);
  }, []);
  return <span className={className}>{t.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>;
}

/** Totem de senha: botões grandes, nome quando a fila pede, senha na tela com QR e impressão. */
export function SenhaTotem({ token: doLink }: { token: string }) {
  const token = useTokenAparelho("caixai.senha_totem", doLink);
  const info = useQuery({ queryKey: ["senha-totem", token], queryFn: () => publica<{ empresa: string; loja: string; filas: { id: string; nome: string; letra: string; pede_nome: boolean; descricao: string | null }[] }>("/v1/senhas/aparelho", token), retry: false, refetchInterval: 60_000 });
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const [pref, setPref] = useState(false);
  const [nome, setNome] = useState("");
  const [senha, setSenha] = useState<{ codigo: string; fila: string; acompanhar: string; na_frente: number } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  useEffect(() => {
    if (!senha) return;
    const t = setTimeout(() => (setSenha(null), setEscolhida(null), setNome(""), setPref(false)), 15_000);
    return () => clearTimeout(t);
  }, [senha]);
  const fila = info.data?.filas.find((f) => f.id === escolhida) ?? null;
  async function emitir(f: { id: string; pede_nome: boolean }) {
    if (f.pede_nome && !nome.trim()) return setEscolhida(f.id);
    setEnviando(true);
    setErro(null);
    try {
      setSenha(await publica("/v1/senhas/aparelho/emitir", token, { fila_id: f.id, prioridade: pref ? "preferencial" : "normal", ...(nome.trim() ? { nome } : {}) }));
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro.");
    } finally {
      setEnviando(false);
    }
  }
  if (info.isError) return <TelaCheia><Aviso>{(info.error as Error).message}</Aviso></TelaCheia>;
  if (!info.data) return <TelaCheia>{null}</TelaCheia>;

  return (
    <div className="flex min-h-dvh flex-col bg-gradient-to-b from-zinc-50 to-zinc-100 text-zinc-900">
      <style>{"@media print{body *{visibility:hidden}#ticket,#ticket *{visibility:visible}#ticket{position:absolute;left:0;top:0;width:72mm}}"}</style>
      <header className="flex items-center justify-between px-10 py-6">
        <div>
          <div className="text-2xl font-bold tracking-tight">{info.data.empresa}</div>
          <div className="text-sm text-zinc-500">{info.data.loja}</div>
        </div>
        <Relogio className="text-2xl font-semibold tabular-nums text-zinc-400" />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center px-10 pb-16">
        {senha ? (
          <div id="ticket" className="flex flex-col items-center gap-6 rounded-[32px] bg-white px-16 py-12 text-center shadow-xl" style={{ animation: "entra 300ms ease-out" }}>
            <div className="text-lg text-zinc-500">Sua senha</div>
            <div className="text-[120px] font-bold leading-none tracking-tight tabular-nums">{senha.codigo}</div>
            <div className="text-lg text-zinc-600">
              {senha.fila} · {senha.na_frente === 0 ? "você é o próximo" : `${senha.na_frente} na sua frente`}
            </div>
            <div className="flex items-center gap-5 rounded-2xl bg-zinc-50 p-4 text-left">
              <Qr texto={`${location.origin}/${senha.acompanhar}`} tamanho={120} className="rounded-xl bg-white p-1.5" />
              <div className="max-w-56 text-sm text-zinc-600">Aponte a câmera do celular para acompanhar a fila e saber quando for a sua vez.</div>
            </div>
            <div className="flex gap-3 print:hidden">
              <Botao variante="secundario" tamanho="lg" onClick={() => window.print()}>
                <Printer className="size-5" /> Imprimir
              </Botao>
              <Botao tamanho="lg" onClick={() => (setSenha(null), setEscolhida(null), setNome(""), setPref(false))}>
                Pronto
              </Botao>
            </div>
          </div>
        ) : fila ? (
          <div className="flex w-full max-w-xl flex-col gap-6" style={{ animation: "entra 250ms ease-out" }}>
            <div className="text-center text-3xl font-semibold">{fila.nome}: qual é o seu nome?</div>
            <input autoFocus value={nome} onChange={(e) => setNome(e.target.value)} className="h-20 rounded-3xl border border-zinc-200 bg-white px-8 text-3xl shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-8 focus:ring-zinc-100" placeholder="Nome completo" />
            <div className="flex gap-3">
              <Botao variante="secundario" tamanho="lg" className="h-16 flex-1 rounded-2xl text-lg" onClick={() => (setEscolhida(null), setNome(""))}>
                Voltar
              </Botao>
              <Botao tamanho="lg" className="h-16 flex-[2] rounded-2xl text-lg" disabled={nome.trim().length < 2} carregando={enviando} onClick={() => void emitir(fila)}>
                Pegar senha
              </Botao>
            </div>
          </div>
        ) : (
          <div className="flex w-full max-w-4xl flex-col items-center gap-10">
            <div className="text-center">
              <div className="text-5xl font-bold tracking-tight">Pegue sua senha</div>
              <div className="mt-3 text-xl text-zinc-500">Toque no atendimento que você procura</div>
            </div>
            <div className={cn("grid w-full gap-5", info.data.filas.length > 2 ? "md:grid-cols-3" : "md:grid-cols-2")}>
              {info.data.filas.map((f) => (
                <button key={f.id} type="button" disabled={enviando} onClick={() => void emitir(f)} className="group flex min-h-44 flex-col items-start justify-between rounded-[28px] bg-white p-7 text-left shadow-sm ring-1 ring-zinc-200 transition-all hover:-translate-y-1 hover:shadow-lg active:scale-[0.98]">
                  <span className="flex size-14 items-center justify-center rounded-2xl bg-zinc-900 text-2xl font-bold text-white">{f.letra}</span>
                  <span>
                    <span className="block text-2xl font-semibold">{f.nome}</span>
                    {f.descricao && <span className="text-base text-zinc-500">{f.descricao}</span>}
                  </span>
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setPref((v) => !v)} className={cn("flex items-center gap-3 rounded-full border-2 px-6 py-3 text-lg font-medium transition-colors", pref ? "border-amber-500 bg-amber-50 text-amber-900" : "border-zinc-200 bg-white text-zinc-600")}>
              <span className={cn("flex size-6 items-center justify-center rounded-full border-2", pref ? "border-amber-500 bg-amber-500 text-white" : "border-zinc-300")}>{pref && <Check className="size-4" />}</span>
              Atendimento preferencial (idoso, gestante, PcD, lactante)
            </button>
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </main>
      <style>{"@keyframes entra{from{opacity:0;transform:translateY(12px) scale(.98)}to{opacity:1;transform:none}}"}</style>
    </div>
  );
}

function TelaCheia({ children }: { children: ReactNode }) {
  return <div className="flex min-h-dvh items-center justify-center bg-zinc-50 p-8">{children}</div>;
}

interface Painel {
  empresa: string;
  loja: string;
  painel_pedidos: boolean;
  voz: boolean;
  mensagem: string | null;
  atual: { id: string; codigo: string; ponto: string | null; nome: string | null; chamadas: number; chamada_em: number; falar: string; prioridade: Prioridade } | null;
  anteriores: { codigo: string; ponto: string | null; nome: string | null }[];
  preparando: { codigo: string; nome: string | null }[];
  prontos: { codigo: string; nome: string | null; ponto: string | null }[];
  aguardando: number;
}

/** Som de chamada (sem arquivo): dois tons. */
function tocarDing(ctx: AudioContext) {
  const agora = ctx.currentTime;
  for (const [i, f] of [880, 660].entries()) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = f;
    o.type = "sine";
    g.gain.setValueAtTime(0.0001, agora + i * 0.32);
    g.gain.exponentialRampToValueAtTime(0.35, agora + i * 0.32 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, agora + i * 0.32 + 0.6);
    o.connect(g).connect(ctx.destination);
    o.start(agora + i * 0.32);
    o.stop(agora + i * 0.32 + 0.65);
  }
}

/** TV de chamada: senha grande, para onde ir, últimas chamadas, som e voz. No food: Preparando / Pronto. */
export function SenhaTv({ token: doLink }: { token: string }) {
  const token = useTokenAparelho("caixai.senha_tv", doLink);
  const q = useQuery({ queryKey: ["senha-tv", token], queryFn: () => publica<Painel>("/v1/senhas/aparelho/painel", token), refetchInterval: 2000, retry: 1 });
  const [somLigado, setSomLigado] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const ultima = useRef<string | null>(null);
  const [destaque, setDestaque] = useState(false);
  const d = q.data;
  const chave = d?.atual ? `${d.atual.id}:${d.atual.chamadas}` : null;
  useEffect(() => {
    if (!chave || !d?.atual) return;
    if (ultima.current === null) {
      ultima.current = chave; // abriu agora: não repete a última chamada
      return;
    }
    if (ultima.current === chave) return;
    ultima.current = chave;
    setDestaque(true);
    const t = setTimeout(() => setDestaque(false), 6000);
    if (somLigado && audio.current) {
      tocarDing(audio.current);
      if (d.voz && "speechSynthesis" in window) {
        const u = new SpeechSynthesisUtterance(d.atual.falar);
        u.lang = "pt-BR";
        u.rate = 0.92;
        const v = speechSynthesis.getVoices().find((x) => x.lang.startsWith("pt"));
        if (v) u.voice = v;
        setTimeout(() => speechSynthesis.speak(u), 700);
      }
    }
    return () => clearTimeout(t);
  }, [chave, d, somLigado]);

  if (q.isError && !d) return <div className="flex min-h-dvh items-center justify-center bg-zinc-950 p-8 text-zinc-300">{(q.error as Error).message}</div>;
  if (!d) return <div className="min-h-dvh bg-zinc-950" />;

  return (
    <div className="relative flex min-h-dvh flex-col bg-zinc-950 text-white">
      {!somLigado && (
        <button type="button" onClick={() => ((audio.current = new AudioContext()), setSomLigado(true), speechSynthesis?.getVoices())} className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-zinc-950/90 text-zinc-200 backdrop-blur">
          <Volume2 className="size-14" />
          <span className="text-3xl font-semibold">Toque para ligar o som da TV</span>
          <span className="text-lg text-zinc-400">O navegador só deixa tocar som depois de um toque.</span>
        </button>
      )}
      <header className="flex items-center justify-between px-12 py-7">
        <div>
          <div className="text-3xl font-bold tracking-tight">{d.empresa}</div>
          <div className="text-lg text-zinc-400">{d.mensagem ?? d.loja}</div>
        </div>
        <Relogio className="text-5xl font-semibold tabular-nums text-zinc-300" />
      </header>

      {d.painel_pedidos ? (
        <main className="grid flex-1 grid-cols-2 gap-8 px-12 pb-12">
          <section className="flex flex-col rounded-[40px] bg-zinc-900 p-10">
            <div className="mb-8 text-3xl font-semibold text-zinc-400">Preparando</div>
            <div className="grid grid-cols-2 content-start gap-4">
              {d.preparando.slice(0, 12).map((p) => (
                <div key={p.codigo} className="rounded-3xl bg-zinc-800/70 px-6 py-5">
                  <div className="text-5xl font-bold tabular-nums text-zinc-300">{p.codigo}</div>
                  {p.nome && <div className="mt-1 text-xl text-zinc-500">{p.nome}</div>}
                </div>
              ))}
            </div>
          </section>
          <section className="flex flex-col rounded-[40px] bg-emerald-600 p-10">
            <div className="mb-8 text-3xl font-semibold text-emerald-100">Pronto, pode retirar</div>
            <div className="grid grid-cols-2 content-start gap-4">
              {d.prontos.slice(0, 8).map((p, i) => (
                <div key={p.codigo} className={cn("rounded-3xl bg-white/15 px-6 py-5", i === 0 && destaque && "animate-pulse bg-white text-emerald-700")}>
                  <div className="text-6xl font-bold tabular-nums">{p.codigo}</div>
                  {p.nome && <div className="mt-1 text-2xl opacity-80">{p.nome}</div>}
                </div>
              ))}
            </div>
          </section>
        </main>
      ) : (
        <main className="grid flex-1 grid-cols-3 gap-8 px-12 pb-12">
          <section className={cn("col-span-2 flex flex-col items-center justify-center rounded-[48px] transition-colors duration-500", destaque ? "bg-white text-zinc-950" : "bg-zinc-900")}>
            {d.atual ? (
              <>
                <div className={cn("text-3xl font-medium", destaque ? "text-zinc-500" : "text-zinc-400")}>Senha</div>
                <div className="text-[min(22vw,320px)] font-bold leading-none tracking-tighter tabular-nums">{d.atual.codigo}</div>
                {d.atual.nome && <div className="mt-2 text-4xl font-medium">{d.atual.nome}</div>}
                <div className={cn("mt-8 flex items-center gap-4 rounded-full px-10 py-4 text-5xl font-semibold", destaque ? "bg-zinc-950 text-white" : "bg-white/10")}>
                  <ChevronRight className="size-12" /> {d.atual.ponto}
                </div>
              </>
            ) : (
              <div className="text-4xl text-zinc-500">Aguarde ser chamado</div>
            )}
          </section>
          <section className="flex flex-col rounded-[48px] bg-zinc-900 p-10">
            <div className="mb-6 text-2xl font-semibold text-zinc-400">Últimas chamadas</div>
            <ul className="flex flex-col gap-3">
              {d.anteriores.slice(0, 5).map((p, i) => (
                <li key={`${p.codigo}-${i}`} className="flex items-center justify-between rounded-3xl bg-zinc-800/60 px-7 py-5">
                  <span className="text-5xl font-bold tabular-nums">{p.codigo}</span>
                  <span className="text-2xl text-zinc-400">{p.ponto}</span>
                </li>
              ))}
            </ul>
            <div className="mt-auto pt-6 text-xl text-zinc-500">{d.aguardando} aguardando</div>
          </section>
        </main>
      )}
    </div>
  );
}

/** Acompanhar a senha pelo celular (sem login). */
export function SenhaAcompanhar({ token }: { token: string }) {
  const q = useQuery({
    queryKey: ["senha-acomp", token],
    queryFn: async () => {
      const r = await fetch(`${BASE}/v1/senhas/acompanhar/${encodeURIComponent(token)}`);
      if (!r.ok) throw new Error("Senha não encontrada.");
      return (await r.json()) as { codigo: string; fila: string; loja: string; status: string; ponto: string | null; na_frente: number; estimativa_min: number | null };
    },
    refetchInterval: 4000,
    retry: false,
  });
  const d = q.data;
  const vez = d?.status === "chamada" || d?.status === "atendimento";
  const avisado = useRef(false);
  useEffect(() => {
    if (vez && !avisado.current) {
      avisado.current = true;
      navigator.vibrate?.([300, 150, 300, 150, 600]);
    }
  }, [vez]);
  const texto = useMemo(() => {
    if (!d) return "";
    if (d.status === "aguardando") return d.na_frente === 0 ? "Você é o próximo" : `${d.na_frente} ${d.na_frente === 1 ? "pessoa" : "pessoas"} na sua frente`;
    if (vez) return `É a sua vez! Vá para ${d.ponto ?? "o atendimento"}`;
    if (d.status === "nao_veio") return "Chamamos e você não estava. Fale com a recepção.";
    return "Atendimento encerrado. Obrigado!";
  }, [d, vez]);
  if (q.isError) return <TelaCheia><Aviso>Senha não encontrada.</Aviso></TelaCheia>;
  if (!d) return <TelaCheia>{null}</TelaCheia>;
  return (
    <div className={cn("flex min-h-dvh flex-col items-center justify-center gap-6 p-8 text-center transition-colors duration-500", vez ? "bg-emerald-600 text-white" : "bg-zinc-50 text-zinc-900")}>
      <div className={cn("text-sm", vez ? "text-emerald-100" : "text-zinc-500")}>
        {d.loja} · {d.fila}
      </div>
      <div className="text-8xl font-bold tracking-tight tabular-nums">{d.codigo}</div>
      <div className={cn("max-w-xs text-2xl font-semibold", vez && "animate-pulse")}>{texto}</div>
      {d.status === "aguardando" && d.estimativa_min != null && <div className="rounded-full bg-white px-5 py-2 text-sm text-zinc-600 shadow-sm ring-1 ring-zinc-200">Tempo estimado: cerca de {d.estimativa_min} min</div>}
      <div className={cn("text-xs", vez ? "text-emerald-100" : "text-zinc-400")}>Esta página se atualiza sozinha. Pode deixar aberta.</div>
    </div>
  );
}
