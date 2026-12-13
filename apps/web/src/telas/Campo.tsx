/**
 * Técnico em campo (spec 81 itens 85 a 96).
 * - /campo: o celular do técnico. Abre na agenda de hoje; um botão por vez (aceitar, a caminho, cheguei, registrar,
 *   evidências, cobrar, assinatura, concluir). Sem sinal, guarda no aparelho e envia quando a internet voltar.
 * - /campo/despacho: o suporte abre chamados e distribui (arrastar o cartão para o técnico); fila das sem técnico e
 *   das não atendidas; atrasadas em vermelho.
 * - /campo/tipos: tipos de serviço e as evidências obrigatórias de cada um.
 * - /campo/relatorio: desempenho por técnico.
 * - /c/<token>: o cliente final acompanha e avalia (sem login).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Camera, Check, ClipboardList, MapPin, Navigation, Phone, Plus, Star, Trash2, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ErroApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Linha, Seletor, Vazio } from "../ui/busca";
import { reais } from "../ui/numeros";
import { Abas, PainelLateral, TelaCheia } from "../ui/painel";
import { CobrancaNaTela } from "../ui/Pix";
import { Assinatura, reduzirFoto } from "./Os";
import { TextoComVoz } from "../ui/Microfone";

// ---------------------------------------------------------------- tipos
interface Endereco {
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  cep?: string;
  referencia?: string;
}
type Etapa = "agendada" | "aceita" | "a_caminho" | "no_local" | "concluida" | "nao_atendida";
interface OsCampo {
  id: string;
  numero: number;
  cliente_nome: string;
  telefone: string | null;
  problema: string;
  status: string;
  endereco: Endereco;
  data: string | null;
  janela_ini: string | null;
  janela_fim: string | null;
  prioridade: "normal" | "urgente";
  etapa: Etapa;
  tecnico_id: string | null;
  contrato: string | null;
  contato_nome: string | null;
  contato_tel: string | null;
  cobranca: "nao_cobrar" | "na_hora" | "depois";
  nao_atendida_motivo: string | null;
  atrasada: boolean;
  visitas: number;
}
interface Exigencias {
  fotos_antes: boolean;
  fotos_depois: boolean;
  serial: boolean;
  medicoes: string[];
  checklist: string[];
  assinatura: boolean;
}
interface Detalhe extends Omit<OsCampo, "atrasada"> {
  cliente_id: string | null;
  laudo: string | null;
  tecnico: string | null;
  diagnostico: string | null;
  medicoes: Record<string, string>;
  checklist: Record<string, boolean>;
  cobranca_motivo: string | null;
  cliente_tem_documento: boolean;
  tipo: string | null;
  exigencias: Exigencias;
  faltando: string[];
  itens: { id: string; descricao: string; quantidade: number; total: number; tipo: string }[];
  total: number;
  fotos: { id: string; imagem: string; tipo: string | null; momento: number }[];
  eventos: { etapa: string; momento: number; obs: string | null }[];
  link: string;
}
interface Tecnico {
  id: string;
  nome: string;
  os_no_dia: number;
  ultimo_ponto: { lat: number; lng: number; momento: number } | null;
}

export const ETAPA_NOME: Record<Etapa, string> = {
  agendada: "Agendada",
  aceita: "Aceita",
  a_caminho: "A caminho",
  no_local: "No local",
  concluida: "Concluída",
  nao_atendida: "Não atendida",
};
const MOTIVOS: { valor: string; nome: string }[] = [
  { valor: "cliente_ausente", nome: "Cliente ausente" },
  { valor: "endereco_errado", nome: "Endereço errado" },
  { valor: "falta_material", nome: "Falta material" },
  { valor: "chuva", nome: "Chuva" },
  { valor: "acesso_negado", nome: "Sem acesso ao local" },
  { valor: "outro", nome: "Outro" },
];
const COBRANCA_NOME = { nao_cobrar: "Não cobrar", na_hora: "Cobrar na hora", depois: "Cobrar depois (boleto)" } as const;

const hoje = () => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
const dataBr = (d: string | null) => (d ? d.split("-").reverse().join("/") : "sem data");
export const enderecoTexto = (e: Endereco) => [`${e.logradouro}, ${e.numero}`, e.complemento, e.bairro, e.cidade && `${e.cidade}${e.uf ? `/${e.uf}` : ""}`].filter(Boolean).join(" · ");
const mapa = (e: Endereco) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([`${e.logradouro} ${e.numero}`, e.bairro, e.cidade, e.uf].filter(Boolean).join(", "))}`;

// ---------------------------------------------------------------- sem internet (spec 81 item 93)
interface Pendente {
  id: string;
  metodo: "POST" | "PUT";
  caminho: string;
  corpo: unknown;
  rotulo: string;
  erro?: string;
}
const CHAVE_FILA = "caixai-campo-fila";
const lerFila = (): Pendente[] => {
  try {
    return JSON.parse(localStorage.getItem(CHAVE_FILA) ?? "[]") as Pendente[];
  } catch {
    return [];
  }
};
const gravarFila = (f: Pendente[]) => {
  try {
    localStorage.setItem(CHAVE_FILA, JSON.stringify(f));
  } catch {
    /* aparelho sem espaço: a foto grande não cabe; o resto segue */
  }
  window.dispatchEvent(new Event("campo-fila"));
};
export const semConexao = (e: unknown) => e instanceof ErroApi && e.status === 0;

/** Envia; sem internet, guarda no aparelho e devolve null (vai sozinho quando o sinal voltar). */
export async function enviarOuGuardar<T>(metodo: "POST" | "PUT", caminho: string, corpo: unknown, rotulo: string): Promise<T | null> {
  try {
    return await api<T>(metodo, caminho, corpo);
  } catch (e) {
    if (!semConexao(e)) throw e;
    gravarFila([...lerFila(), { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, metodo, caminho, corpo, rotulo }]);
    return null;
  }
}

/** Manda o que ficou guardado, na ordem. Para no primeiro sem conexão; erro de regra fica marcado para o técnico ver. */
export async function enviarFila(): Promise<number> {
  let enviados = 0;
  for (const p of lerFila()) {
    if (p.erro) continue;
    try {
      await api(p.metodo, p.caminho, p.corpo);
      gravarFila(lerFila().filter((x) => x.id !== p.id));
      enviados++;
    } catch (e) {
      if (semConexao(e)) break;
      gravarFila(lerFila().map((x) => (x.id === p.id ? { ...x, erro: e instanceof Error ? e.message : "Não foi aceito." } : x)));
    }
  }
  return enviados;
}

function useFila() {
  const qc = useQueryClient();
  const [fila, setFila] = useState(lerFila);
  useEffect(() => {
    const ler = () => setFila(lerFila());
    const tentar = () => void enviarFila().then((n) => n && void qc.invalidateQueries({ queryKey: ["campo"] }));
    window.addEventListener("campo-fila", ler);
    window.addEventListener("online", tentar);
    const t = setInterval(tentar, 30_000);
    tentar();
    return () => {
      window.removeEventListener("campo-fila", ler);
      window.removeEventListener("online", tentar);
      clearInterval(t);
    };
  }, [qc]);
  return fila;
}

function FaixaFila() {
  const fila = useFila();
  if (!fila.length) return null;
  const comErro = fila.filter((x) => x.erro);
  return (
    <div className="mb-4 flex flex-col gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-[15px] text-amber-900">
      <div className="flex items-center gap-2 font-medium">
        <WifiOff className="size-5" aria-hidden /> {fila.length - comErro.length} registro(s) guardado(s) no celular. Vão sozinhos quando a internet voltar.
      </div>
      {comErro.map((x) => (
        <div key={x.id} className="flex items-center justify-between gap-3 text-sm">
          <span>
            {x.rotulo}: {x.erro}
          </span>
          <button type="button" className="font-medium underline" onClick={() => gravarFila(lerFila().filter((y) => y.id !== x.id))}>
            Descartar
          </button>
        </div>
      ))}
    </div>
  );
}

/** Posição do celular (até 8 s); sem permissão, segue sem. */
function posicao(): Promise<{ lat?: number; lng?: number }> {
  return new Promise((ok) => {
    if (!("geolocation" in navigator)) return ok({});
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => ok({}),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 },
    );
  });
}

// ---------------------------------------------------------------- abas
function abasDoCampo(telas: string[]) {
  return [
    ...(telas.includes("campo") ? [{ caminho: "/campo", nome: "Minha agenda" }] : []),
    ...(telas.includes("campo_despacho")
      ? [
          { caminho: "/campo/despacho", nome: "Despacho" },
          { caminho: "/campo/tipos", nome: "Tipos de serviço" },
          { caminho: "/campo/relatorio", nome: "Relatório" },
        ]
      : []),
  ];
}

export function TelasCampo({ caminho }: { caminho: string }) {
  const { eu } = useSessao();
  const despacha = eu.telas.includes("campo_despacho");
  if (caminho.startsWith("/campo/despacho") && despacha) return <Despacho />;
  if (caminho.startsWith("/campo/tipos") && despacha) return <TiposServico />;
  if (caminho.startsWith("/campo/relatorio") && despacha) return <RelatorioCampo />;
  if (!eu.telas.includes("campo") && despacha) return <Despacho />;
  return <MinhaAgenda />;
}

// ---------------------------------------------------------------- técnico: agenda do dia
function MinhaAgenda() {
  const { eu } = useSessao();
  const [data, setData] = useState(hoje());
  const [aberta, setAberta] = useState<string | null>(null);
  const chave = `caixai-campo-agenda-${data}`;
  const agenda = useQuery({
    queryKey: ["campo", "agenda", data],
    queryFn: async () => {
      const r = await api<{ os: OsCampo[] }>("GET", `/v1/campo/agenda?data=${data}`);
      try {
        localStorage.setItem(chave, JSON.stringify(r.os));
      } catch {
        /* sem espaço */
      }
      return r.os;
    },
    retry: (n, e) => !semConexao(e) && n < 2,
  });
  // sem sinal: mostra a última agenda guardada no celular
  const guardada = (() => {
    try {
      return JSON.parse(localStorage.getItem(chave) ?? "null") as OsCampo[] | null;
    } catch {
      return null;
    }
  })();
  const lista = agenda.data ?? (agenda.isError ? guardada : null);
  if (aberta) return <Atendimento id={aberta} aoVoltar={() => setAberta(null)} />;
  return (
    <>
      <Titulo titulo="Técnico em campo" descricao={`Olá, ${eu.usuario.nome.split(" ")[0]}. Seus atendimentos do dia, na ordem do horário.`} />
      <Abas abas={abasDoCampo(eu.telas)} atual="/campo" />
      <FaixaFila />
      <div className="mb-4 flex items-center gap-2">
        <Botao variante="secundario" onClick={() => setData(hoje())}>
          Hoje
        </Botao>
        <input type="date" value={data} onChange={(e) => setData(e.target.value || hoje())} aria-label="Dia" className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]" />
      </div>
      {agenda.isError && guardada && <Aviso tipo="info">Sem internet: mostrando a agenda guardada no celular.</Aviso>}
      <div className="flex flex-col gap-3">
        {(lista ?? []).map((o) => (
          <button key={o.id} type="button" onClick={() => setAberta(o.id)} className={cn("flex flex-col gap-2 rounded-2xl border bg-white p-5 text-left shadow-sm transition-all duration-200 hover:shadow-md", o.atrasada ? "border-red-300" : "border-zinc-200")}>
            <div className="flex items-center justify-between gap-3">
              <span className="text-lg font-semibold tabular-nums">
                {o.janela_ini ? `${o.janela_ini} às ${o.janela_fim}` : "Sem horário"}
              </span>
              <span className="flex items-center gap-2">
                {o.prioridade === "urgente" && <Selo tom="alerta">Urgente</Selo>}
                {o.atrasada && <Selo tom="alerta">Atrasada</Selo>}
                <Selo tom={o.etapa === "concluida" ? "marca" : "neutro"}>{ETAPA_NOME[o.etapa]}</Selo>
              </span>
            </div>
            <div className="text-[17px] font-medium">
              {o.cliente_nome} <span className="text-zinc-400">· OS {o.numero}</span>
            </div>
            <div className="flex items-start gap-2 text-[15px] text-zinc-600">
              <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden /> {enderecoTexto(o.endereco)}
            </div>
            <div className="text-[15px] text-zinc-500">{o.problema}</div>
          </button>
        ))}
        {lista && lista.length === 0 && <Vazio>Nenhum atendimento para {dataBr(data)}.</Vazio>}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- técnico: um atendimento, um botão por vez
function Atendimento({ id, aoVoltar }: { id: string; aoVoltar: () => void }) {
  const qc = useQueryClient();
  const d = useQuery({ queryKey: ["campo", "os", id], queryFn: () => api<Detalhe>("GET", `/v1/campo/os/${id}`) });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro" | "info"; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [cobrando, setCobrando] = useState<"pix" | "link" | "point" | null>(null);
  const [assinatura, setAssinatura] = useState<string | null>(null);
  const [nome, setNome] = useState("");
  const [doc, setDoc] = useState("");
  const [naoAtendi, setNaoAtendi] = useState(false);
  const atualizar = (r: Detalhe | null, guardado: string) => {
    if (r) qc.setQueryData(["campo", "os", id], r);
    else setMsg({ tipo: "info", texto: `${guardado} guardado no celular. Vai quando a internet voltar.` });
    void qc.invalidateQueries({ queryKey: ["campo", "agenda"] });
  };
  const fazer = async (fn: () => Promise<void>) => {
    setOcupado(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ tipo: "erro", texto: e instanceof Error ? e.message : "Não deu certo." });
    } finally {
      setOcupado(false);
    }
  };
  const etapa = (e: "aceitar" | "a_caminho" | "cheguei", rotulo: string) =>
    fazer(async () => {
      const pos = await posicao();
      atualizar(await enviarOuGuardar<Detalhe>("POST", `/v1/campo/os/${id}/etapa`, { etapa: e, ...pos }, rotulo), rotulo);
    });
  const concluir = (pagamentos: { forma: string; valor: number; detalhe?: string }[]) =>
    fazer(async () => {
      const pos = await posicao();
      const r = await enviarOuGuardar<Detalhe>("POST", `/v1/campo/os/${id}/concluir`, { assinatura: assinatura ?? undefined, assinatura_nome: nome || undefined, assinatura_doc: doc || undefined, pagamentos, ...pos }, "Conclusão");
      atualizar(r, "Conclusão");
      if (r) setMsg({ tipo: "ok", texto: "Atendimento concluído. O cliente recebe o resumo no WhatsApp." });
    });

  if (!d.data) return d.isError ? <Aviso>Não deu para abrir o atendimento. {d.error instanceof Error ? d.error.message : ""}</Aviso> : null;
  const o = d.data;
  const noLocal = o.etapa === "no_local";
  const fechado = o.etapa === "concluida" || o.etapa === "nao_atendida";
  const podeConcluir = noLocal && o.faltando.length === 0 && (!o.exigencias.assinatura || (assinatura && nome.trim().length >= 2));
  const fone = o.contato_tel ?? o.telefone;

  if (cobrando)
    return (
      <CobrancaNaTela
        pedido={{ tipo: cobrando, valor: o.total, descricao: `Atendimento OS ${o.numero}`, origem_tipo: "os", origem_id: o.id, ...(o.cliente_id ? { cliente_id: o.cliente_id } : {}) }}
        aoVoltar={() => setCobrando(null)}
        aoPago={() => {
          const forma = cobrando === "pix" ? "pix" : "cartao_credito";
          setCobrando(null);
          concluir([{ forma, valor: o.total, detalhe: cobrando === "link" ? "link de pagamento" : cobrando === "point" ? "maquininha" : "Pix" }]);
        }}
      />
    );

  return (
    <TelaCheia titulo={`OS ${o.numero} · ${o.cliente_nome}`} subtitulo={`${ETAPA_NOME[o.etapa]}${o.janela_ini ? ` · ${o.janela_ini} às ${o.janela_fim}` : ""}`} aoFechar={aoVoltar}>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 pb-24 pt-4 sm:px-6">
        <FaixaFila />
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        <Cartao className="flex flex-col gap-3">
          <div className="text-[17px] font-medium">{o.problema}</div>
          <div className="flex items-start gap-2 text-[15px] text-zinc-600">
            <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {enderecoTexto(o.endereco)}
              {o.endereco.referencia && <span className="block text-zinc-500">Referência: {o.endereco.referencia}</span>}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={mapa(o.endereco)} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center gap-2 rounded-xl border border-zinc-200 px-4 text-[15px] font-medium">
              <Navigation className="size-4" aria-hidden /> Abrir no mapa
            </a>
            {fone && (
              <a href={`tel:${fone}`} className="inline-flex h-11 items-center gap-2 rounded-xl border border-zinc-200 px-4 text-[15px] font-medium">
                <Phone className="size-4" aria-hidden /> Ligar {o.contato_nome ? `(${o.contato_nome})` : ""}
              </a>
            )}
          </div>
          <div className="text-sm text-zinc-500">
            {o.contrato && <>Contrato {o.contrato} · </>}
            {o.tipo ?? "Atendimento"} · {COBRANCA_NOME[o.cobranca]}
            {o.cobranca_motivo ? ` (${o.cobranca_motivo})` : ""}
          </div>
        </Cartao>

        {/* um botão por vez */}
        {o.etapa === "agendada" && (
          <Botao tamanho="lg" carregando={ocupado} onClick={() => etapa("aceitar", "Aceite")}>
            Aceitar atendimento
          </Botao>
        )}
        {(o.etapa === "agendada" || o.etapa === "aceita") && (
          <Botao tamanho="lg" variante={o.etapa === "agendada" ? "secundario" : "primario"} carregando={ocupado} onClick={() => etapa("a_caminho", "A caminho")}>
            Estou a caminho
          </Botao>
        )}
        {(o.etapa === "aceita" || o.etapa === "a_caminho") && (
          <Botao tamanho="lg" carregando={ocupado} onClick={() => etapa("cheguei", "Chegada")}>
            Cheguei
          </Botao>
        )}

        {noLocal && <Registro o={o} aoSalvar={atualizar} />}
        {noLocal && <Evidencias o={o} aoSalvar={atualizar} />}
        {noLocal && <Materiais o={o} aoSalvar={atualizar} />}

        {noLocal && (
          <Cartao className="flex flex-col gap-3">
            <div className="font-medium">Fechamento</div>
            {o.faltando.length > 0 ? (
              <Aviso tipo="info">Falta: {o.faltando.join(", ")}.</Aviso>
            ) : (
              <div className="flex items-center gap-2 text-[15px] text-emerald-700">
                <Check className="size-4" aria-hidden /> Evidências completas
              </div>
            )}
            {o.exigencias.assinatura && (
              <>
                <Campo rotulo="Nome de quem recebeu" value={nome} onChange={(e) => setNome(e.target.value)} />
                <Campo rotulo="Documento (opcional)" value={doc} onChange={(e) => setDoc(e.target.value)} inputMode="numeric" />
                <Assinatura aoMudar={setAssinatura} />
              </>
            )}
            <div className="text-lg font-semibold">
              {o.cobranca === "nao_cobrar" || !o.total ? "Sem cobrança" : `Total ${reais(o.total)}`}
              {o.cobranca === "depois" && o.total > 0 && <span className="block text-sm font-normal text-zinc-500">{o.cliente_tem_documento ? "Vai por boleto para o cliente." : "Boleto precisa do CPF ou CNPJ do cliente: peça e avise o suporte antes de concluir."}</span>}
            </div>
            {o.cobranca === "na_hora" && o.total > 0 ? (
              <div className="grid grid-cols-2 gap-2">
                <Botao tamanho="lg" disabled={!podeConcluir} carregando={ocupado} onClick={() => setCobrando("pix")}>
                  Pix (QR)
                </Botao>
                <Botao tamanho="lg" variante="secundario" disabled={!podeConcluir} onClick={() => setCobrando("point")}>
                  Maquininha
                </Botao>
                <Botao tamanho="lg" variante="secundario" disabled={!podeConcluir} onClick={() => setCobrando("link")}>
                  Link
                </Botao>
                <Botao tamanho="lg" variante="secundario" disabled={!podeConcluir} carregando={ocupado} onClick={() => concluir([{ forma: "dinheiro", valor: o.total }])}>
                  Dinheiro
                </Botao>
              </div>
            ) : (
              <Botao tamanho="lg" disabled={!podeConcluir} carregando={ocupado} onClick={() => concluir([])}>
                Concluir atendimento
              </Botao>
            )}
          </Cartao>
        )}

        {!fechado && !naoAtendi && (
          <Botao variante="perigo" onClick={() => setNaoAtendi(true)}>
            Não consegui atender
          </Botao>
        )}
        {naoAtendi && !fechado && <NaoAtendi id={id} aoFim={(r) => (setNaoAtendi(false), atualizar(r, "Não atendimento"))} />}

        {o.etapa === "concluida" && <Aviso tipo="ok">Atendimento concluído.</Aviso>}
        {o.etapa === "nao_atendida" && <Aviso tipo="info">Voltou para o despacho reagendar ({MOTIVOS.find((m) => m.valor === o.nao_atendida_motivo)?.nome ?? "outro"}).</Aviso>}

        <details className="rounded-2xl border border-zinc-200 bg-white p-4 text-sm text-zinc-600">
          <summary className="cursor-pointer font-medium text-zinc-800">Histórico</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {o.eventos.map((e, i) => (
              <li key={i}>
                {new Date(e.momento).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })} · {e.etapa.replace(/_/g, " ")}
                {e.obs ? `: ${e.obs}` : ""}
              </li>
            ))}
          </ul>
        </details>
      </div>
    </TelaCheia>
  );
}

function Registro({ o, aoSalvar }: { o: Detalhe; aoSalvar: (r: Detalhe | null, rotulo: string) => void }) {
  const [diag, setDiag] = useState(o.diagnostico ?? "");
  const [laudo, setLaudo] = useState(o.laudo ?? "");
  const [med, setMed] = useState<Record<string, string>>(o.medicoes);
  const [chk, setChk] = useState<Record<string, boolean>>(o.checklist);
  const salvar = useMutation({ mutationFn: () => enviarOuGuardar<Detalhe>("PUT", `/v1/campo/os/${o.id}/registro`, { diagnostico: diag, laudo, medicoes: med, checklist: chk }, "Registro"), onSuccess: (r) => aoSalvar(r, "Registro") });
  return (
    <Cartao className="flex flex-col gap-3">
      <div className="flex items-center gap-2 font-medium">
        <ClipboardList className="size-5" aria-hidden /> Diagnóstico e execução
      </div>
      <label className="flex flex-col gap-1 text-sm font-medium text-zinc-800">
        O que encontrou
        <TextoComVoz valor={diag} aoMudar={setDiag} rows={2} className="rounded-xl border border-zinc-200 p-3 text-[15px] font-normal" />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium text-zinc-800">
        O que fez
        <TextoComVoz valor={laudo} aoMudar={setLaudo} rows={3} className="rounded-xl border border-zinc-200 p-3 text-[15px] font-normal" />
      </label>
      {o.exigencias.medicoes.map((m) => (
        <Campo key={m} rotulo={m} value={med[m] ?? ""} onChange={(e) => setMed({ ...med, [m]: e.target.value })} />
      ))}
      {o.exigencias.checklist.map((k) => (
        <label key={k} className="flex min-h-11 items-center gap-3 text-[15px]">
          <input type="checkbox" className="size-5" checked={!!chk[k]} onChange={(e) => setChk({ ...chk, [k]: e.target.checked })} /> {k}
        </label>
      ))}
      {salvar.error && <Aviso>{salvar.error.message}</Aviso>}
      <Botao variante="secundario" carregando={salvar.isPending} onClick={() => salvar.mutate()}>
        Salvar registro
      </Botao>
    </Cartao>
  );
}

const ROTULO_FOTO: Record<string, string> = { antes: "Antes", depois: "Depois", equipamento: "Equipamento / serial", medicao: "Medição", outra: "Outra" };

function Evidencias({ o, aoSalvar }: { o: Detalhe; aoSalvar: (r: Detalhe | null, rotulo: string) => void }) {
  const [enviando, setEnviando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const tipos = ["antes", "depois", "equipamento", "medicao", "outra"].filter((t) => t !== "equipamento" || o.exigencias.serial || true);
  const exige = (t: string) => (t === "antes" && o.exigencias.fotos_antes) || (t === "depois" && o.exigencias.fotos_depois) || (t === "equipamento" && o.exigencias.serial);
  const enviar = async (tipo: string, f: File | undefined) => {
    if (!f) return;
    setEnviando(tipo);
    setErro(null);
    try {
      const [imagem, pos] = await Promise.all([reduzirFoto(f), posicao()]);
      aoSalvar(await enviarOuGuardar<Detalhe>("POST", `/v1/campo/os/${o.id}/fotos`, { tipo, imagem, ...pos }, `Foto (${ROTULO_FOTO[tipo]})`), "Foto");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "A foto não subiu.");
    } finally {
      setEnviando(null);
    }
  };
  return (
    <Cartao className="flex flex-col gap-3">
      <div className="flex items-center gap-2 font-medium">
        <Camera className="size-5" aria-hidden /> Evidências
      </div>
      <div className="text-sm text-zinc-500">As fotos guardam a hora e o lugar.</div>
      <div className="grid grid-cols-2 gap-2">
        {tipos.map((t) => {
          const n = o.fotos.filter((f) => f.tipo === t).length;
          return (
            <label key={t} className={cn("flex min-h-14 cursor-pointer flex-col justify-center rounded-xl border px-4 py-2 text-[15px] font-medium", exige(t) && !n ? "border-amber-300 bg-amber-50" : "border-zinc-200 bg-white")}>
              <span className="flex items-center gap-2">
                {n ? <Check className="size-4 text-emerald-600" aria-hidden /> : <Camera className="size-4" aria-hidden />}
                {ROTULO_FOTO[t]}
                {exige(t) && !n ? " *" : ""}
              </span>
              <span className="text-xs font-normal text-zinc-500">{enviando === t ? "enviando..." : n ? `${n} foto(s)` : "tirar foto"}</span>
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => void enviar(t, e.target.files?.[0])} />
            </label>
          );
        })}
      </div>
      {o.fotos.length > 0 && (
        <div className="flex gap-2 overflow-x-auto">
          {o.fotos.map((f) => (
            <img key={f.id} src={f.imagem} alt={ROTULO_FOTO[f.tipo ?? "outra"] ?? "foto"} className="size-20 shrink-0 rounded-xl object-cover" />
          ))}
        </div>
      )}
      {erro && <Aviso>{erro}</Aviso>}
    </Cartao>
  );
}

function Materiais({ o, aoSalvar }: { o: Detalhe; aoSalvar: (r: Detalhe | null, rotulo: string) => void }) {
  const [q, setQ] = useState("");
  const busca = useQuery({ queryKey: ["campo", "catalogo", q], queryFn: () => api<{ id: string; descricao: string; preco: number; tipo: string }[]>("GET", `/v1/campo/catalogo?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2 });
  const add = useMutation({ mutationFn: (produto_id: string) => enviarOuGuardar<Detalhe>("POST", `/v1/campo/os/${o.id}/itens`, { produto_id }, "Material"), onSuccess: (r) => (aoSalvar(r, "Material"), setQ("")) });
  const tirar = useMutation({ mutationFn: (item: string) => api<Detalhe>("DELETE", `/v1/campo/os/${o.id}/itens/${item}`), onSuccess: (r) => aoSalvar(r, "Material") });
  return (
    <Cartao className="flex flex-col gap-3">
      <div className="font-medium">Serviços e materiais</div>
      {o.itens.map((i) => (
        <div key={i.id} className="flex items-center justify-between gap-3 text-[15px]">
          <span>
            {i.quantidade / 1000 !== 1 ? `${i.quantidade / 1000} × ` : ""}
            {i.descricao}
          </span>
          <span className="flex items-center gap-3 tabular-nums">
            {reais(i.total)}
            <button type="button" aria-label={`Tirar ${i.descricao}`} onClick={() => tirar.mutate(i.id)} className="text-zinc-400 hover:text-red-600">
              <Trash2 className="size-4" aria-hidden />
            </button>
          </span>
        </div>
      ))}
      <Campo rotulo="Adicionar (busque pelo nome)" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ex.: conector, roteador, visita" />
      {(busca.data ?? []).map((p) => (
        <button key={p.id} type="button" onClick={() => add.mutate(p.id)} className="flex min-h-11 items-center justify-between rounded-xl border border-zinc-200 px-4 text-left text-[15px] hover:bg-zinc-50">
          <span>{p.descricao}</span>
          <span className="flex items-center gap-2 tabular-nums">
            {reais(p.preco)} <Plus className="size-4" aria-hidden />
          </span>
        </button>
      ))}
      {add.error && <Aviso>{add.error.message}</Aviso>}
    </Cartao>
  );
}

function NaoAtendi({ id, aoFim }: { id: string; aoFim: (r: Detalhe | null) => void }) {
  const [motivo, setMotivo] = useState("cliente_ausente");
  const [obs, setObs] = useState("");
  const [foto, setFoto] = useState<File | null>(null);
  const enviar = useMutation({
    mutationFn: async () => {
      const pos = await posicao();
      if (foto) await enviarOuGuardar("POST", `/v1/campo/os/${id}/fotos`, { tipo: "nao_atendida", imagem: await reduzirFoto(foto), ...pos }, "Foto do local");
      return enviarOuGuardar<Detalhe>("POST", `/v1/campo/os/${id}/nao-atendida`, { motivo, obs: obs || undefined, ...pos }, "Não atendimento");
    },
    onSuccess: aoFim,
  });
  return (
    <Cartao className="flex flex-col gap-3">
      <Seletor rotulo="Por que não deu?" valor={motivo} opcoes={MOTIVOS} aoMudar={setMotivo} />
      <Campo rotulo="Observação" value={obs} onChange={(e) => setObs(e.target.value)} />
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[15px] font-medium">
        <Camera className="size-4" aria-hidden /> {foto ? "Foto escolhida" : "Foto do local (opcional)"}
        <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} />
      </label>
      {enviar.error && <Aviso>{enviar.error.message}</Aviso>}
      <Botao variante="perigo" carregando={enviar.isPending} onClick={() => enviar.mutate()}>
        Enviar para reagendar
      </Botao>
    </Cartao>
  );
}

// ---------------------------------------------------------------- despacho
function Despacho() {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const [data, setData] = useState(hoje());
  const [novo, setNovo] = useState(false);
  const [aberta, setAberta] = useState<OsCampo | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<"todas" | "urgente" | "atrasadas">("todas");
  const d = useQuery({ queryKey: ["campo", "despacho", data], queryFn: () => api<{ tecnicos: Tecnico[]; os: OsCampo[]; fila: OsCampo[] }>("GET", `/v1/campo/despacho?data=${data}`), refetchInterval: 60_000 });
  const mover = useMutation({
    mutationFn: (x: { id: string; tecnico_id: string | null; forcar?: boolean; janela_ini?: string; janela_fim?: string; data?: string }) => api("PATCH", `/v1/campo/os/${x.id}`, { tecnico_id: x.tecnico_id, data: x.data ?? data, ...(x.janela_ini ? { janela_ini: x.janela_ini, janela_fim: x.janela_fim } : {}), forcar: x.forcar ?? false }),
    onSuccess: () => (setMsg(null), void qc.invalidateQueries({ queryKey: ["campo"] })),
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não deu para mover."),
  });
  const passa = (o: OsCampo) => filtro === "todas" || (filtro === "urgente" ? o.prioridade === "urgente" : o.atrasada);
  const soltar = (tecnico: string | null) => (ev: React.DragEvent) => {
    ev.preventDefault();
    const id = ev.dataTransfer.getData("text/os");
    if (id) mover.mutate({ id, tecnico_id: tecnico });
  };
  const colunas: { id: string | null; nome: string; sub: string; os: OsCampo[] }[] = [
    { id: null, nome: "Fila", sub: "sem técnico, sem data ou não atendidas", os: (d.data?.fila ?? []).filter(passa) },
    ...(d.data?.tecnicos ?? []).map((t) => ({ id: t.id, nome: t.nome, sub: t.ultimo_ponto ? `visto ${new Date(t.ultimo_ponto.momento).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}` : "sem posição hoje", os: (d.data?.os ?? []).filter((o) => o.tecnico_id === t.id && o.etapa !== "nao_atendida").filter(passa) })),
  ];
  const doDia = d.data?.os ?? [];
  const pontosMapa = doDia.map((o) => [o.endereco.logradouro, o.endereco.numero, o.endereco.cidade].filter(Boolean).join(" ")).slice(0, 9);
  return (
    <>
      <Titulo titulo="Despacho de campo" descricao="Arraste o cartão para o técnico. Atrasadas ficam em vermelho." acao={<Botao onClick={() => setNovo(true)}>Abrir chamado</Botao>} />
      <Abas abas={abasDoCampo(eu.telas)} atual="/campo/despacho" />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input type="date" value={data} onChange={(e) => setData(e.target.value || hoje())} aria-label="Dia" className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]" />
        <Seletor
          rotulo="Mostrar"
          valor={filtro}
          opcoes={[
            { valor: "todas", nome: "Todas" },
            { valor: "urgente", nome: "Urgentes" },
            { valor: "atrasadas", nome: "Atrasadas" },
          ]}
          aoMudar={setFiltro}
        />
        {pontosMapa.length > 0 && (
          <a href={`https://www.google.com/maps/dir/${pontosMapa.map(encodeURIComponent).join("/")}`} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-[15px] font-medium">
            <MapPin className="size-4" aria-hidden /> Mapa do dia
          </a>
        )}
      </div>
      {msg && (
        <div className="mb-4">
          <Aviso>{msg}</Aviso>
        </div>
      )}
      <div className="flex gap-4 overflow-x-auto pb-4">
        {colunas.map((col) => (
          <div key={col.id ?? "fila"} onDragOver={(e) => e.preventDefault()} onDrop={soltar(col.id)} className={cn("flex w-72 shrink-0 flex-col gap-2 rounded-2xl p-3", col.id ? "bg-zinc-50" : "bg-amber-50/60")}>
            <div className="px-1">
              <div className="font-medium">{col.nome}</div>
              <div className="text-xs text-zinc-500">
                {col.os.length} atendimento(s) · {col.sub}
              </div>
            </div>
            {col.os.map((o) => (
              <button
                key={o.id}
                type="button"
                draggable
                onDragStart={(e) => e.dataTransfer.setData("text/os", o.id)}
                onClick={() => setAberta(o)}
                className={cn("flex flex-col gap-1 rounded-xl border bg-white p-3 text-left text-sm shadow-sm", o.atrasada ? "border-red-300" : o.prioridade === "urgente" ? "border-amber-300" : "border-zinc-200")}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold tabular-nums">{o.janela_ini ? `${o.janela_ini}–${o.janela_fim}` : dataBr(o.data)}</span>
                  <span className="text-xs text-zinc-500">{ETAPA_NOME[o.etapa]}</span>
                </div>
                <div className="font-medium">{o.cliente_nome}</div>
                <div className="truncate text-zinc-500">{o.endereco.bairro ?? o.endereco.logradouro}</div>
                <div className="line-clamp-2 text-zinc-500">{o.problema}</div>
                {o.atrasada && (
                  <span className="flex items-center gap-1 text-xs font-medium text-red-700">
                    <AlertTriangle className="size-3" aria-hidden /> atrasada
                  </span>
                )}
              </button>
            ))}
          </div>
        ))}
      </div>
      {!d.isLoading && (d.data?.tecnicos.length ?? 0) === 0 && <Aviso tipo="info">Nenhum técnico ainda. Em Usuários, dê o perfil "Técnico de campo" a quem vai para a rua.</Aviso>}
      {novo && <AbrirChamado tecnicos={d.data?.tecnicos ?? []} dataInicial={data} aoFechar={() => setNovo(false)} />}
      {aberta && <Reagendar os={aberta} tecnicos={d.data?.tecnicos ?? []} aoFechar={() => setAberta(null)} mover={(x) => mover.mutate({ id: aberta.id, ...x }, { onSuccess: () => setAberta(null) })} erro={msg} />}
    </>
  );
}

function Reagendar({ os, tecnicos, aoFechar, mover, erro }: { os: OsCampo; tecnicos: Tecnico[]; aoFechar: () => void; mover: (x: { tecnico_id: string | null; data: string; janela_ini: string; janela_fim: string; forcar: boolean }) => void; erro: string | null }) {
  const [tec, setTec] = useState(os.tecnico_id ?? "");
  const [data, setData] = useState(os.data ?? hoje());
  const [ini, setIni] = useState(os.janela_ini ?? "08:00");
  const [fim, setFim] = useState(os.janela_fim ?? "10:00");
  const [forcar, setForcar] = useState(false);
  return (
    <PainelLateral aberto titulo={`OS ${os.numero} · ${os.cliente_nome}`} aoFechar={aoFechar} rodape={<Botao onClick={() => mover({ tecnico_id: tec || null, data, janela_ini: ini, janela_fim: fim, forcar })}>Salvar</Botao>}>
      <div className="flex flex-col gap-4">
        <div className="text-[15px] text-zinc-600">
          {os.problema}
          <div className="mt-1 text-sm text-zinc-500">{enderecoTexto(os.endereco)}</div>
          {os.nao_atendida_motivo && <div className="mt-1 text-sm text-amber-700">Não atendida: {MOTIVOS.find((m) => m.valor === os.nao_atendida_motivo)?.nome}</div>}
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Técnico
          <select value={tec} onChange={(e) => setTec(e.target.value)} className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px] font-normal">
            <option value="">Sem técnico (fila)</option>
            {tecnicos.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nome} ({t.os_no_dia} no dia)
              </option>
            ))}
          </select>
        </label>
        <Campo rotulo="Dia" type="date" value={data} onChange={(e) => setData(e.target.value)} />
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Das" type="time" value={ini} onChange={(e) => setIni(e.target.value)} />
          <Campo rotulo="Às" type="time" value={fim} onChange={(e) => setFim(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={forcar} onChange={(e) => setForcar(e.target.checked)} /> Marcar mesmo com conflito de horário
        </label>
        {erro && <Aviso>{erro}</Aviso>}
      </div>
    </PainelLateral>
  );
}

function AbrirChamado({ tecnicos, dataInicial, aoFechar }: { tecnicos: Tecnico[]; dataInicial: string; aoFechar: () => void }) {
  const qc = useQueryClient();
  const tipos = useQuery({ queryKey: ["campo", "tipos"], queryFn: () => api<{ id: string; nome: string; ativo: boolean }[]>("GET", "/v1/campo/tipos") });
  const [f, setF] = useState({ cliente_nome: "", telefone: "", contrato: "", logradouro: "", numero: "", complemento: "", bairro: "", cidade: "", referencia: "", problema: "", tipo_id: "", data: dataInicial, janela_ini: "08:00", janela_fim: "10:00", prioridade: "normal" as "normal" | "urgente", contato_nome: "", contato_tel: "", tecnico_id: "", cobranca: "na_hora" as "nao_cobrar" | "na_hora" | "depois", cobranca_motivo: "" });
  const [forcar, setForcar] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const livres = useQuery({ queryKey: ["campo", "sugestao", f.data, f.janela_ini, f.janela_fim], queryFn: () => api<Tecnico[]>("GET", `/v1/campo/sugestao?data=${f.data}&janela_ini=${f.janela_ini}&janela_fim=${f.janela_fim}`), enabled: !!f.data && f.janela_ini < f.janela_fim });
  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  const criar = useMutation({
    mutationFn: () =>
      api<{ numero: number; link: string }>("POST", "/v1/campo/chamados", {
        cliente_nome: f.cliente_nome, telefone: opt(f.telefone), contrato: opt(f.contrato), problema: f.problema, tipo_id: opt(f.tipo_id), prioridade: f.prioridade,
        endereco: { logradouro: f.logradouro, numero: f.numero || "s/n", complemento: opt(f.complemento), bairro: opt(f.bairro), cidade: opt(f.cidade), referencia: opt(f.referencia) },
        data: opt(f.data), janela_ini: f.data ? f.janela_ini : undefined, janela_fim: f.data ? f.janela_fim : undefined, contato_nome: opt(f.contato_nome), contato_tel: opt(f.contato_tel),
        tecnico_id: opt(f.tecnico_id), cobranca: f.cobranca, cobranca_motivo: opt(f.cobranca_motivo), forcar,
      }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ["campo"] }), aoFechar()),
  });
  return (
    <PainelLateral aberto titulo="Abrir chamado" aoFechar={aoFechar} rodape={<Botao carregando={criar.isPending} onClick={() => criar.mutate()}>Abrir e agendar</Botao>}>
      <div className="flex flex-col gap-4">
        <Campo rotulo="Cliente" value={f.cliente_nome} onChange={set("cliente_nome")} />
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Telefone" value={f.telefone} onChange={set("telefone")} inputMode="tel" />
          <Campo rotulo="Contrato (opcional)" value={f.contrato} onChange={set("contrato")} />
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium">
          O problema (o que o cliente contou)
          <TextoComVoz valor={f.problema} aoMudar={(v) => setF({ ...f, problema: v })} rows={3} className="rounded-xl border border-zinc-200 p-3 text-[15px] font-normal" />
        </label>
        <div className="grid grid-cols-[1fr_96px] gap-3">
          <Campo rotulo="Rua" value={f.logradouro} onChange={set("logradouro")} />
          <Campo rotulo="Número" value={f.numero} onChange={set("numero")} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Bairro" value={f.bairro} onChange={set("bairro")} />
          <Campo rotulo="Cidade" value={f.cidade} onChange={set("cidade")} />
        </div>
        <Campo rotulo="Complemento" value={f.complemento} onChange={set("complemento")} />
        <Campo rotulo="Ponto de referência" value={f.referencia} onChange={set("referencia")} />
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Contato no local" value={f.contato_nome} onChange={set("contato_nome")} />
          <Campo rotulo="Telefone do contato" value={f.contato_tel} onChange={set("contato_tel")} inputMode="tel" />
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Tipo de serviço
          <select value={f.tipo_id} onChange={set("tipo_id")} className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px] font-normal">
            <option value="">Atendimento comum</option>
            {(tipos.data ?? []).filter((t) => t.ativo).map((t) => (
              <option key={t.id} value={t.id}>
                {t.nome}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-3 gap-3">
          <Campo rotulo="Dia" type="date" value={f.data} onChange={set("data")} />
          <Campo rotulo="Das" type="time" value={f.janela_ini} onChange={set("janela_ini")} />
          <Campo rotulo="Às" type="time" value={f.janela_fim} onChange={set("janela_fim")} />
        </div>
        <Seletor
          rotulo="Prioridade"
          valor={f.prioridade}
          opcoes={[
            { valor: "normal", nome: "Normal" },
            { valor: "urgente", nome: "Urgente" },
          ]}
          aoMudar={(v) => setF({ ...f, prioridade: v })}
        />
        <label className="flex flex-col gap-1 text-sm font-medium">
          Técnico
          <select value={f.tecnico_id} onChange={set("tecnico_id")} className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px] font-normal">
            <option value="">Deixar na fila</option>
            {tecnicos.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nome}
                {livres.data?.some((l) => l.id === t.id) ? " (livre)" : " (ocupado na janela)"}
              </option>
            ))}
          </select>
        </label>
        {livres.data?.[0] && !f.tecnico_id && (
          <button type="button" className="self-start text-sm font-medium text-zinc-700 underline" onClick={() => setF({ ...f, tecnico_id: livres.data![0]!.id })}>
            Sugestão: {livres.data[0].nome} (livre, {livres.data[0].os_no_dia} no dia)
          </button>
        )}
        <Seletor
          rotulo="Cobrança"
          valor={f.cobranca}
          opcoes={[
            { valor: "na_hora", nome: "Na hora" },
            { valor: "depois", nome: "Depois (boleto)" },
            { valor: "nao_cobrar", nome: "Não cobrar" },
          ]}
          aoMudar={(v) => setF({ ...f, cobranca: v })}
        />
        {f.cobranca === "nao_cobrar" && <Campo rotulo="Por quê? (garantia, contrato, cortesia)" value={f.cobranca_motivo} onChange={set("cobranca_motivo")} />}
        {criar.error && (
          <>
            <Aviso>{criar.error.message}</Aviso>
            {criar.error instanceof ErroApi && criar.error.codigo === "conflito_horario" && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={forcar} onChange={(e) => setForcar(e.target.checked)} /> Marcar mesmo assim
              </label>
            )}
          </>
        )}
      </div>
    </PainelLateral>
  );
}

// ---------------------------------------------------------------- tipos de serviço
function TiposServico() {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ["campo", "tipos"], queryFn: () => api<{ id: string; nome: string; ativo: boolean; exigencias: Exigencias }[]>("GET", "/v1/campo/tipos") });
  const [ed, setEd] = useState<{ id: string | null; nome: string; ativo: boolean; ex: Exigencias; medicoes: string; checklist: string } | null>(null);
  const abrir = (t?: { id: string; nome: string; ativo: boolean; exigencias: Exigencias }) =>
    setEd(t ? { id: t.id, nome: t.nome, ativo: t.ativo, ex: t.exigencias, medicoes: t.exigencias.medicoes.join("\n"), checklist: t.exigencias.checklist.join("\n") } : { id: null, nome: "", ativo: true, ex: { fotos_antes: true, fotos_depois: true, serial: false, medicoes: [], checklist: [], assinatura: true }, medicoes: "", checklist: "" });
  const salvar = useMutation({
    mutationFn: () => {
      const linhas = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
      const corpo = { nome: ed!.nome, ativo: ed!.ativo, exigencias: { ...ed!.ex, medicoes: linhas(ed!.medicoes), checklist: linhas(ed!.checklist) } };
      return ed!.id ? api("PUT", `/v1/campo/tipos/${ed!.id}`, corpo) : api("POST", "/v1/campo/tipos", corpo);
    },
    onSuccess: () => (setEd(null), void qc.invalidateQueries({ queryKey: ["campo", "tipos"] })),
  });
  const marca = (k: "fotos_antes" | "fotos_depois" | "serial" | "assinatura", nome: string) => (
    <label className="flex min-h-11 items-center gap-3 text-[15px]">
      <input type="checkbox" className="size-5" checked={ed!.ex[k]} onChange={(e) => setEd({ ...ed!, ex: { ...ed!.ex, [k]: e.target.checked } })} /> {nome}
    </label>
  );
  return (
    <>
      <Titulo titulo="Tipos de serviço" descricao="O que o técnico precisa registrar em cada tipo de atendimento. Sem isso, a OS não fecha." acao={<Botao onClick={() => abrir()}>Novo tipo</Botao>} />
      <Abas abas={abasDoCampo(eu.telas)} atual="/campo/tipos" />
      <div className="flex flex-col gap-3">
        {(lista.data ?? []).map((t) => (
          <Linha key={t.id} aoClicar={() => abrir(t)}>
            <div className="min-w-0">
              <div className="truncate font-medium">{t.nome}</div>
              <div className="truncate text-sm text-zinc-500">
                {[t.exigencias.fotos_antes && "foto antes", t.exigencias.fotos_depois && "foto depois", t.exigencias.serial && "serial", ...t.exigencias.medicoes, ...t.exigencias.checklist.map((x) => `✓ ${x}`), t.exigencias.assinatura && "assinatura"].filter(Boolean).join(" · ")}
              </div>
            </div>
            {!t.ativo && <Selo>Inativo</Selo>}
          </Linha>
        ))}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>Nenhum tipo ainda. Ex.: "Instalação de fibra", "Sem sinal", "Troca de roteador".</Vazio>}
      </div>
      {ed && (
        <PainelLateral aberto titulo={ed.id ? "Tipo de serviço" : "Novo tipo de serviço"} aoFechar={() => setEd(null)} rodape={<Botao carregando={salvar.isPending} onClick={() => salvar.mutate()}>Salvar</Botao>}>
          <div className="flex flex-col gap-3">
            <Campo rotulo="Nome" value={ed.nome} onChange={(e) => setEd({ ...ed, nome: e.target.value })} />
            {marca("fotos_antes", "Foto de antes")}
            {marca("fotos_depois", "Foto de depois")}
            {marca("serial", "Foto do equipamento / serial")}
            {marca("assinatura", "Assinatura do cliente")}
            <label className="flex flex-col gap-1 text-sm font-medium">
              Medições (uma por linha)
              <textarea value={ed.medicoes} onChange={(e) => setEd({ ...ed, medicoes: e.target.value })} rows={3} placeholder={"Potência do sinal (dBm)\nVelocidade (Mbps)"} className="rounded-xl border border-zinc-200 p-3 text-[15px] font-normal" />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Checklist (um por linha)
              <textarea value={ed.checklist} onChange={(e) => setEd({ ...ed, checklist: e.target.value })} rows={3} placeholder={"Testei a navegação\nOrganizei os cabos"} className="rounded-xl border border-zinc-200 p-3 text-[15px] font-normal" />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={ed.ativo} onChange={(e) => setEd({ ...ed, ativo: e.target.checked })} /> Ativo
            </label>
            {salvar.error && <Aviso>{salvar.error.message}</Aviso>}
          </div>
        </PainelLateral>
      )}
    </>
  );
}

// ---------------------------------------------------------------- relatório
function RelatorioCampo() {
  const { eu } = useSessao();
  const [de, setDe] = useState(`${hoje().slice(0, 8)}01`);
  const [ate, setAte] = useState(hoje());
  const r = useQuery({
    queryKey: ["campo", "relatorio", de, ate],
    queryFn: () => api<{ tecnicos: { tecnico: string; os: number; concluidas: number; primeira_visita_pct: number | null; minutos_no_local: number | null; minutos_ate_chegar: number | null; nao_atendidas: number; valor_cobrado: number; avaliacao_media: number | null }[]; nao_atendidas_por_motivo: Record<string, number> }>("GET", `/v1/campo/relatorio?de=${de}&ate=${ate}`),
  });
  const h = (m: number | null) => (m === null ? "—" : m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${m} min`);
  return (
    <>
      <Titulo titulo="Relatório do campo" descricao="Atendimentos, tempo no local, resolvido na primeira visita, cobrado e avaliação, por técnico." />
      <Abas abas={abasDoCampo(eu.telas)} atual="/campo/relatorio" />
      <div className="mb-4 flex gap-3">
        <Campo rotulo="De" type="date" value={de} onChange={(e) => setDe(e.target.value)} />
        <Campo rotulo="Até" type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {(r.data?.tecnicos ?? []).map((t) => (
          <Cartao key={t.tecnico} className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-lg font-semibold">{t.tecnico}</span>
              {t.avaliacao_media !== null && (
                <span className="flex items-center gap-1 text-[15px]">
                  <Star className="size-4 fill-amber-400 text-amber-400" aria-hidden /> {t.avaliacao_media.toString().replace(".", ",")}
                </span>
              )}
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[15px]">
              <dt className="text-zinc-500">Atendimentos</dt>
              <dd className="tabular-nums">
                {t.concluidas} de {t.os}
              </dd>
              <dt className="text-zinc-500">1ª visita</dt>
              <dd className="tabular-nums">{t.primeira_visita_pct === null ? "—" : `${t.primeira_visita_pct}%`}</dd>
              <dt className="text-zinc-500">Tempo no local</dt>
              <dd className="tabular-nums">{h(t.minutos_no_local)}</dd>
              <dt className="text-zinc-500">Até chegar</dt>
              <dd className="tabular-nums">{h(t.minutos_ate_chegar)}</dd>
              <dt className="text-zinc-500">Não atendidas</dt>
              <dd className="tabular-nums">{t.nao_atendidas}</dd>
              <dt className="text-zinc-500">Cobrado</dt>
              <dd className="tabular-nums">{reais(t.valor_cobrado)}</dd>
            </dl>
          </Cartao>
        ))}
      </div>
      {r.data && Object.keys(r.data.nao_atendidas_por_motivo).length > 0 && (
        <Cartao className="mt-4">
          <div className="mb-2 font-medium">Não atendidas por motivo</div>
          {Object.entries(r.data.nao_atendidas_por_motivo).map(([m, n]) => (
            <div key={m} className="flex justify-between text-[15px]">
              <span>{MOTIVOS.find((x) => x.valor === m)?.nome ?? m}</span>
              <span className="tabular-nums">{n}</span>
            </div>
          ))}
        </Cartao>
      )}
      {r.data && r.data.tecnicos.length === 0 && <Vazio>Nenhum atendimento no período.</Vazio>}
    </>
  );
}

// ---------------------------------------------------------------- cliente final (sem login)
export function AcompanharCampo({ token }: { token: string }) {
  const r = useQuery({
    queryKey: ["campo-publico", token],
    queryFn: () => api<{ empresa: string; telefone: string | null; numero: number; cliente: string; problema: string; feito: string | null; data: string | null; janela_ini: string | null; janela_fim: string | null; etapa: Etapa; tecnico: string | null; fotos: { imagem: string; tipo: string }[]; avaliacao: number | null }>("GET", `/v1/publico/campo/${token}`),
    refetchInterval: 60_000,
  });
  const [nota, setNota] = useState(0);
  const [coment, setComent] = useState("");
  const avaliar = useMutation({ mutationFn: () => api("POST", `/v1/publico/campo/${token}/avaliacao`, { nota, comentario: coment || undefined }), onSuccess: () => void r.refetch() });
  if (r.isError) return <div className="mx-auto max-w-md p-6"><Aviso>Atendimento não encontrado.</Aviso></div>;
  if (!r.data) return null;
  const x = r.data;
  const passos: Etapa[] = ["agendada", "a_caminho", "no_local", "concluida"];
  const atual = x.etapa === "aceita" ? 0 : passos.indexOf(x.etapa);
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 bg-zinc-50 p-6">
      <div>
        <div className="text-sm text-zinc-500">{x.empresa}</div>
        <h1 className="text-2xl font-bold">Atendimento nº {x.numero}</h1>
        <div className="text-[15px] text-zinc-600">
          {dataBr(x.data)}
          {x.janela_ini ? `, das ${x.janela_ini} às ${x.janela_fim}` : ""}
          {x.tecnico ? ` · técnico ${x.tecnico}` : ""}
        </div>
      </div>
      {x.etapa === "nao_atendida" ? (
        <Aviso tipo="info">Não conseguimos atender desta vez. Vamos entrar em contato para remarcar.</Aviso>
      ) : (
        <ol className="flex flex-col gap-2">
          {passos.map((p, i) => (
            <li key={p} className={cn("flex items-center gap-3 rounded-xl border bg-white p-3 text-[15px]", i <= atual ? "border-zinc-900 font-medium" : "border-zinc-200 text-zinc-400")}>
              {i < atual || x.etapa === "concluida" ? <Check className="size-4" aria-hidden /> : <span className="size-4" />}
              {p === "agendada" ? "Agendado" : p === "a_caminho" ? "Técnico a caminho" : p === "no_local" ? "Técnico no local" : "Concluído"}
            </li>
          ))}
        </ol>
      )}
      <Cartao>
        <div className="text-sm text-zinc-500">O que você relatou</div>
        <div className="text-[15px]">{x.problema}</div>
        {x.feito && (
          <>
            <div className="mt-3 text-sm text-zinc-500">O que foi feito</div>
            <div className="text-[15px]">{x.feito}</div>
          </>
        )}
      </Cartao>
      {x.fotos.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {x.fotos.map((f, i) => (
            <figure key={i}>
              <img src={f.imagem} alt={f.tipo === "antes" ? "Antes" : "Depois"} className="aspect-square w-full rounded-xl object-cover" />
              <figcaption className="mt-1 text-xs text-zinc-500">{f.tipo === "antes" ? "Antes" : "Depois"}</figcaption>
            </figure>
          ))}
        </div>
      )}
      {x.etapa === "concluida" && !x.avaliacao && (
        <Cartao className="flex flex-col gap-3">
          <div className="font-medium">Como foi o atendimento?</div>
          <div className="flex gap-2" role="radiogroup" aria-label="Nota de 1 a 5">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={nota === n} aria-label={`${n}`} onClick={() => setNota(n)} className="p-1">
                <Star className={cn("size-8", n <= nota ? "fill-amber-400 text-amber-400" : "text-zinc-300")} aria-hidden />
              </button>
            ))}
          </div>
          <Campo rotulo="Quer comentar? (opcional)" value={coment} onChange={(e) => setComent(e.target.value)} />
          <Botao disabled={!nota} carregando={avaliar.isPending} onClick={() => avaliar.mutate()}>
            Enviar avaliação
          </Botao>
        </Cartao>
      )}
      {x.avaliacao && <Aviso tipo="ok">Obrigado pela avaliação!</Aviso>}
      {x.telefone && (
        <a href={`tel:${x.telefone}`} className="text-center text-[15px] font-medium text-zinc-700 underline">
          Falar com {x.empresa}
        </a>
      )}
    </div>
  );
}
