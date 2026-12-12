import { EnsinarIa } from "../ia/EnsinarIa";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Instagram, MessageCircle, Send, Sparkles, User } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { useSessao } from "../app";
import { TextoIa } from "../ia/TextoIa";
import { Modal } from "../pdv/modais";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Interruptor } from "../ui/busca";
import { CampoDinheiro } from "../ui/numeros";

interface CanalApi {
  id: string;
  provedor: "whatsapp" | "instagram";
  estado: string;
  rotulo: string | null;
  ia_ligada: boolean;
  erro: string | null;
}
interface Passo {
  step_id: string;
  kind: string;
  campos: { id: string; tipo: string; secreto: boolean }[];
  qr: string | null;
  codigo_pareamento: string | null;
  erro: string | null;
}
interface ConversaResumo {
  id: string;
  contato_nome: string | null;
  contato_ref: string | null;
  ultima_em: number;
  nao_lidas: number;
  ia_pausada: boolean;
  ultimo_texto: string | null;
  provedor: string;
  ia_ligada: boolean;
}
interface Mensagem {
  id: string;
  direcao: "cliente" | "atendente" | "ia" | "aviso";
  texto: string;
  status: string | null;
  momento: number;
}

const NOME: Record<string, string> = { whatsapp: "WhatsApp", instagram: "Instagram" };
const ESTADO: Record<string, { texto: string; tom: "marca" | "alerta" | "neutro" }> = {
  connected: { texto: "Conectado", tom: "marca" },
  pending_auth: { texto: "Aguardando login", tom: "neutro" },
  awaiting_2fa: { texto: "Aguardando código", tom: "neutro" },
  awaiting_challenge: { texto: "Aprovar no celular", tom: "alerta" },
  degraded: { texto: "Instável", tom: "alerta" },
  reauth_required: { texto: "Entrar de novo", tom: "alerta" },
};
const ROTULO_CAMPO: Record<string, string> = { username: "Usuário do Instagram", password: "Senha", "2fa_code": "Código de verificação", text: "Código" };
const hora = (ms: number) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function Qr({ texto }: { texto: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let vivo = true;
    void QRCode.toString(texto, { type: "svg", margin: 1, width: 240 }).then((s) => {
      if (vivo) setSvg(s);
    });
    return () => {
      vivo = false;
    };
  }, [texto]);
  return <div role="img" aria-label="QR Code para conectar" className="rounded-2xl border border-zinc-200 bg-white p-3" style={{ width: 264, height: 264 }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Conectar: aceite, depois QR (WhatsApp) ou usuário/senha/código (Instagram); a tela pergunta o estado a cada 3 s. */
function Conectar({ provedor, aoFechar }: { provedor: "whatsapp" | "instagram"; aoFechar: () => void }) {
  const qc = useQueryClient();
  const [canal, setCanal] = useState<CanalApi | null>(null);
  const [passo, setPasso] = useState<Passo | null>(null);
  const [dados, setDados] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const iniciar = useMutation({
    mutationFn: () => api<{ canal: CanalApi; passo: Passo | null }>("POST", "/v1/canais", { provedor, consentimento: true }),
    onSuccess: (r) => (setCanal(r.canal), setPasso(r.passo)),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível começar."),
  });
  const enviar = useMutation({
    mutationFn: () => api<{ canal: CanalApi; passo: Passo | null }>("POST", `/v1/canais/${canal!.id}/passo`, { step_id: passo!.step_id, kind: passo!.kind, data: dados }),
    onSuccess: (r) => (setCanal(r.canal), setPasso(r.passo), setDados({})),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível enviar."),
  });
  const conectado = canal?.estado === "connected";
  // QR não lido a tempo (ou login recusado): o gateway encerra a tentativa; oferece começar de novo
  const encerrado = !!canal && !conectado && ["disconnected", "failed", "error", "revoked"].includes(canal.estado);
  useEffect(() => {
    if (!canal || conectado || encerrado) return undefined;
    const t = setInterval(() => {
      void api<{ canal: CanalApi; passo: Passo | null }>("GET", `/v1/canais/${canal.id}`)
        .then((r) => (setCanal(r.canal), setPasso((p) => (r.passo?.step_id === p?.step_id && p?.campos.length ? p : r.passo))))
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(t);
  }, [canal, conectado, encerrado]);
  useEffect(() => {
    if (conectado) void qc.invalidateQueries({ queryKey: ["canais"] });
  }, [conectado, qc]);

  return (
    <Modal titulo={`Conectar ${NOME[provedor]}`} aoFechar={aoFechar}>
      <div className="flex flex-col items-center gap-5 text-center">
        {!canal && (
          <>
            <p className="text-left text-[15px] text-zinc-600">
              O Gesthor conecta a conta {provedor === "whatsapp" ? "de WhatsApp da loja" : "do Instagram da loja"} pelo serviço de canais da Rangel Tech. As conversas ficam aqui, e a IA só responde quando você ligar. Use o número
              ou perfil da LOJA, não o pessoal.
            </p>
            {erro && <Aviso>{erro}</Aviso>}
            <Botao tamanho="lg" className="w-full" carregando={iniciar.isPending} onClick={() => (setErro(null), iniciar.mutate())}>
              Aceito e quero conectar
            </Botao>
          </>
        )}
        {canal && conectado && (
          <>
            <p className="text-lg font-semibold text-emerald-700">Conectado{canal.rotulo ? `: ${canal.rotulo}` : ""}</p>
            <p className="text-zinc-600">As mensagens novas já aparecem em Conversas. Revise o perfil de atendimento e ligue a IA quando quiser.</p>
            <Botao tamanho="lg" className="w-full" onClick={aoFechar}>
              Pronto
            </Botao>
          </>
        )}
        {encerrado && (
          <>
            <Aviso>{!canal?.erro || canal.erro.startsWith("Demorou") ? "O QR expirou antes de ser lido. Gere outro e leia com o celular da loja." : "A conexão não foi concluída. Tente de novo."}</Aviso>
            <Botao tamanho="lg" className="w-full" carregando={iniciar.isPending} onClick={() => (setErro(null), setPasso(null), setCanal(null), iniciar.mutate())}>
              Gerar outro QR
            </Botao>
          </>
        )}
        {canal && !conectado && !encerrado && passo?.qr && (
          <>
            <Qr texto={passo.qr} />
            <ol className="list-decimal pl-5 text-left text-[15px] text-zinc-600">
              <li>Abra o WhatsApp da loja no celular.</li>
              <li>Toque em Aparelhos conectados e depois em Conectar aparelho.</li>
              <li>Aponte a câmera para este QR. Ele se renova sozinho.</li>
            </ol>
          </>
        )}
        {canal && !conectado && passo?.codigo_pareamento && <p className="font-mono text-3xl tracking-widest">{passo.codigo_pareamento}</p>}
        {canal && !conectado && passo && passo.campos.length > 0 && (
          <div className="flex w-full flex-col gap-4 text-left">
            {passo.campos.map((f) => (
              <Campo key={f.id} rotulo={ROTULO_CAMPO[f.tipo] ?? f.id} type={f.secreto ? "password" : "text"} autoComplete="off" value={dados[f.id] ?? ""} onChange={(e) => setDados({ ...dados, [f.id]: e.target.value })} />
            ))}
            <Botao tamanho="lg" carregando={enviar.isPending} onClick={() => (setErro(null), enviar.mutate())}>
              Continuar
            </Botao>
            <p className="text-xs text-zinc-400">A senha vai direto para o login da rede social e não fica guardada no Gesthor.</p>
          </div>
        )}
        {canal && !conectado && passo?.kind === "await_approval" && <Aviso tipo="info">Abra o aplicativo no celular e aprove o acesso. Esta tela continua sozinha.</Aviso>}
        {canal && !conectado && (passo?.erro || erro) && <Aviso>{passo?.erro ?? erro}</Aviso>}
      </div>
    </Modal>
  );
}

function Perfil({ dono }: { dono: boolean }) {
  const qc = useQueryClient();
  const p = useQuery({ queryKey: ["perfil-atendimento"], queryFn: () => api<{ texto: string; revisado: boolean; rascunho: boolean }>("GET", "/v1/atendimento/perfil") });
  const [texto, setTexto] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const salvar = useMutation({
    mutationFn: () => api("PUT", "/v1/atendimento/perfil", { texto: texto ?? p.data?.texto ?? "" }),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Perfil salvo. A IA usa este texto para atender." }), void qc.invalidateQueries({ queryKey: ["perfil-atendimento"] }), void qc.invalidateQueries({ queryKey: ["canais"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  return (
    <Cartao className="flex flex-col gap-4 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-semibold">Perfil de atendimento</p>
          <p className="text-sm text-zinc-500">O que a IA sabe da loja: horário, endereço, entrega, pagamento e o jeito de falar. Preço e estoque ela consulta no cadastro.</p>
        </div>
        <Selo tom={p.data?.revisado ? "marca" : "alerta"}>{p.data?.revisado ? "Revisado" : "Rascunho"}</Selo>
      </div>
      <textarea
        aria-label="Perfil de atendimento"
        className="min-h-56 w-full rounded-xl border border-zinc-200 bg-white px-4 py-3 text-[15px] leading-relaxed outline-none focus:border-zinc-400 focus:ring-4 focus:ring-zinc-100"
        value={texto ?? p.data?.texto ?? ""}
        onChange={(e) => setTexto(e.target.value)}
        disabled={!dono}
      />
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {dono && (
        <Botao tamanho="lg" carregando={salvar.isPending} onClick={() => (setMsg(null), salvar.mutate())}>
          {p.data?.revisado ? "Salvar perfil" : "Revisei, salvar perfil"}
        </Botao>
      )}
    </Cartao>
  );
}

interface AcoesIa {
  cobrar_pix: boolean;
  aprovar_antes: boolean;
  orcamento: boolean;
  limite_orcamento: number | null;
  validade_dias: number;
}

/** O que a IA pode fazer pelo cliente (spec 88 §5.2). Desconto nunca: fica com uma pessoa da loja. */
function AcoesDaIa({ dono }: { dono: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["acoes-ia"], queryFn: () => api<AcoesIa>("GET", "/v1/atendimento/acoes") });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const salvar = useMutation({
    mutationFn: (v: AcoesIa) => api<AcoesIa>("PUT", "/v1/atendimento/acoes", v),
    onSuccess: (r) => (qc.setQueryData(["acoes-ia"], r), setMsg({ tipo: "ok", texto: "Salvo." })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  if (!q.data) return null;
  const v = q.data;
  const mudar = (x: Partial<AcoesIa>) => (setMsg(null), salvar.mutate({ ...v, ...x }));
  return (
    <Cartao className="flex flex-col gap-4 p-6">
      <div>
        <p className="font-semibold">O que a IA pode fazer pelo cliente</p>
        <p className="text-sm text-zinc-500">Tirar dúvida, anotar pedido e marcar horário ela já faz. Desconto nunca: isso fica com uma pessoa da loja.</p>
      </div>
      <Interruptor
        rotulo="Cobrar por Pix com QR"
        ajuda="Pedido anotado pela IA já vai com a imagem do QR e o Pix copia-e-cola. Quando o pagamento cai, o pedido fica pago."
        marcado={v.cobrar_pix}
        aoMudar={(x) => dono && mudar({ cobrar_pix: x })}
      />
      <Interruptor
        rotulo="Montar orçamento e mandar o PDF"
        ajuda="O cliente pede uma cotação e recebe o orçamento em PDF na conversa, com o preço do cadastro."
        marcado={v.orcamento}
        aoMudar={(x) => dono && mudar({ orcamento: x })}
      />
      {v.orcamento && (
        <Interruptor
          rotulo="A loja confere antes de mandar"
          ajuda="O orçamento fica em Pedidos › Orçamentos e uma pessoa da loja manda pelo botão Enviar. A conversa passa para ela."
          marcado={v.aprovar_antes}
          aoMudar={(x) => dono && mudar({ aprovar_antes: x })}
        />
      )}
      {v.orcamento && !v.aprovar_antes && (
        <div className="grid gap-4 sm:grid-cols-2">
          <CampoDinheiro
            rotulo="Acima deste valor, a loja confere antes"
            ajuda="Vazio: a IA manda qualquer valor. Acima do limite, o orçamento fica gravado e uma pessoa da loja manda."
            valor={v.limite_orcamento}
            aoMudar={(c) => dono && mudar({ limite_orcamento: c && c > 0 ? c : null })}
          />
          <Campo rotulo="Validade do orçamento (dias)" type="number" min={1} max={90} value={String(v.validade_dias)} disabled={!dono} onChange={(e) => mudar({ validade_dias: Math.min(Math.max(Number(e.target.value) || 7, 1), 90) })} />
        </div>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
    </Cartao>
  );
}

/** Simulador: conversa como se fosse um cliente, sem mandar nada a ninguém. */
function Testar() {
  const [msgs, setMsgs] = useState<{ de: "cliente" | "loja"; texto: string; acoes?: string[] }[]>([]);
  const [texto, setTexto] = useState("");
  const fim = useRef<HTMLDivElement>(null);
  const perguntar = useMutation({
    mutationFn: (lista: { de: "cliente" | "loja"; texto: string }[]) => api<{ texto: string; acoes: string[] }>("POST", "/v1/atendimento/testar", { mensagens: lista.map(({ de, texto: t }) => ({ de, texto: t })) }),
    onSuccess: (r) => setMsgs((m) => [...m, { de: "loja", texto: r.texto, acoes: r.acoes }]),
    onError: (e) => setMsgs((m) => [...m, { de: "loja", texto: e instanceof ErroApi ? e.message : "A IA não respondeu." }]),
  });
  useEffect(() => {
    fim.current?.scrollIntoView({ block: "end" });
  }, [msgs]);
  function mandar() {
    const t = texto.trim();
    if (!t || perguntar.isPending) return;
    const lista = [...msgs, { de: "cliente" as const, texto: t }];
    setMsgs(lista);
    setTexto("");
    perguntar.mutate(lista);
  }
  return (
    <Cartao className="flex flex-col gap-4 p-6">
      <div>
        <p className="font-semibold">Testar o atendimento</p>
        <p className="text-sm text-zinc-500">Escreva como um cliente. Nada é enviado e pedidos de teste não são gravados.</p>
      </div>
      <div className="flex max-h-96 min-h-40 flex-col gap-2 overflow-y-auto rounded-2xl bg-zinc-50 p-4" aria-label="Conversa de teste">
        {msgs.length === 0 && <p className="m-auto text-sm text-zinc-400">Ex.: "Quanto está o pão francês?" ou "Quero 2 kg de banana para entregar".</p>}
        {msgs.map((m, i) => (
          <div key={i} className={cn("max-w-[85%] rounded-2xl px-4 py-2 text-[15px]", m.de === "cliente" ? "self-end bg-zinc-900 text-white" : "self-start border border-zinc-200 bg-white")}>
            {m.de === "cliente" ? m.texto : <TextoIa texto={m.texto} />}
            {m.acoes && m.acoes.length > 0 && <div className="mt-1 text-xs text-zinc-400">{m.acoes.join(" · ")}</div>}
          </div>
        ))}
        {perguntar.isPending && <div className="self-start rounded-2xl border border-zinc-200 bg-white px-4 py-2 text-sm text-zinc-400">digitando…</div>}
        <div ref={fim} />
      </div>
      <div className="flex gap-2">
        <input
          aria-label="Mensagem do cliente"
          className="h-12 flex-1 rounded-xl border border-zinc-200 px-4 text-[15px] outline-none focus:border-zinc-400"
          placeholder="Escreva como cliente…"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && mandar()}
        />
        <Botao tamanho="lg" onClick={mandar} aria-label="Enviar">
          <Send className="size-4" aria-hidden />
        </Botao>
      </div>
    </Cartao>
  );
}

export function Canais() {
  const { eu } = useSessao();
  const dono = !!eu.usuario.dono;
  const qc = useQueryClient();
  const dados = useQuery({ queryKey: ["canais"], queryFn: () => api<{ disponivel: boolean; canais: CanalApi[]; perfil_revisado: boolean }>("GET", "/v1/canais") });
  const [conectando, setConectando] = useState<"whatsapp" | "instagram" | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const ia = useMutation({
    mutationFn: (v: { id: string; ligada: boolean }) => api("PATCH", `/v1/canais/${v.id}`, { ia_ligada: v.ligada }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["canais"] }),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível mudar." }),
  });
  const desconectar = useMutation({
    mutationFn: (id: string) => api("POST", `/v1/canais/${id}/desconectar`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["canais"] }),
  });
  const ja = new Set((dados.data?.canais ?? []).map((c) => c.provedor));

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Titulo
        titulo="Canais"
        descricao="WhatsApp e Instagram da loja num lugar só, com a IA atendendo quando você quiser."
        acao={
          <a href="#/canais/conversas" className="inline-flex h-11 items-center gap-2 rounded-xl bg-zinc-900 px-5 text-sm font-medium text-white shadow-sm hover:bg-zinc-800">
            <MessageCircle className="size-4" aria-hidden /> Conversas
          </a>
        }
      />
      {dados.data && !dados.data.disponivel && <Aviso tipo="info">A conexão com WhatsApp e Instagram ainda não foi ligada neste servidor. O perfil e o teste do atendimento já funcionam.</Aviso>}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <div className="grid gap-4 md:grid-cols-2">
        {(["whatsapp", "instagram"] as const).map((p) => {
          const c = dados.data?.canais.find((x) => x.provedor === p);
          const est = c ? (ESTADO[c.estado] ?? { texto: c.estado, tom: "neutro" as const }) : null;
          return (
            <Cartao key={p} className="flex flex-col gap-4 p-6">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex size-11 items-center justify-center rounded-2xl bg-zinc-100">{p === "whatsapp" ? <MessageCircle className="size-5 text-zinc-600" aria-hidden /> : <Instagram className="size-5 text-zinc-600" aria-hidden />}</span>
                  <div>
                    <p className="font-semibold">{NOME[p]}</p>
                    <p className="text-sm text-zinc-500">{c?.rotulo ?? (c ? "Conectando…" : "Não conectado")}</p>
                  </div>
                </div>
                {est && <Selo tom={est.tom}>{est.texto}</Selo>}
              </div>
              {c?.erro && <Aviso>{c.erro}</Aviso>}
              {c && c.estado === "connected" && (
                <Interruptor
                  rotulo="IA atendendo"
                  ajuda={dados.data?.perfil_revisado ? "Responde preço, anota pedido e consulta o crediário. Você assume a qualquer momento." : "Revise o perfil de atendimento abaixo para poder ligar."}
                  marcado={c.ia_ligada}
                  aoMudar={(v) => (setMsg(null), ia.mutate({ id: c.id, ligada: v }))}
                />
              )}
              {dono &&
                (c ? (
                  <div className="flex gap-2">
                    {c.estado !== "connected" && (
                      <Botao variante="secundario" onClick={() => setConectando(p)} disabled={!dados.data?.disponivel}>
                        Continuar conexão
                      </Botao>
                    )}
                    <Botao variante="perigo" onClick={() => desconectar.mutate(c.id)}>
                      Desconectar
                    </Botao>
                  </div>
                ) : (
                  <Botao tamanho="lg" disabled={!dados.data?.disponivel || ja.has(p)} onClick={() => setConectando(p)}>
                    Conectar {NOME[p]}
                  </Botao>
                ))}
            </Cartao>
          );
        })}
      </div>
      <Perfil dono={dono} />
      <AcoesDaIa dono={dono} />
      <EnsinarIa alvoPadrao="atendente" />
      <Testar />
      {conectando && <Conectar provedor={conectando} aoFechar={() => setConectando(null)} />}
    </div>
  );
}

/** Caixa de conversas: lista à esquerda, conversa à direita; responder pausa a IA naquela conversa. */
export function Conversas() {
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ["conversas"], queryFn: () => api<ConversaResumo[]>("GET", "/v1/conversas"), refetchInterval: 5000 });
  const [aberta, setAberta] = useState<string | null>(null);
  const conversa = useQuery({
    queryKey: ["conversa", aberta],
    queryFn: () => api<{ id: string; contato_nome: string | null; contato_ref: string | null; ia_pausada: boolean; mensagens: Mensagem[] }>("GET", `/v1/conversas/${aberta}`),
    enabled: !!aberta,
    refetchInterval: 4000,
  });
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const fim = useRef<HTMLDivElement>(null);
  useEffect(() => {
    fim.current?.scrollIntoView({ block: "end" });
  }, [conversa.data?.mensagens.length]);
  const responder = useMutation({
    mutationFn: () => api("POST", `/v1/conversas/${aberta}/responder`, { texto: texto.trim() }),
    onSuccess: () => (setTexto(""), void qc.invalidateQueries({ queryKey: ["conversa", aberta] }), void qc.invalidateQueries({ queryKey: ["conversas"] })),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não saiu."),
  });
  const ia = useMutation({
    mutationFn: (ligada: boolean) => api("POST", `/v1/conversas/${aberta}/ia`, { ligada }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["conversa", aberta] }),
  });
  const atual = lista.data?.find((x) => x.id === aberta);

  return (
    <div className="flex flex-col gap-6">
      <Titulo titulo="Conversas" descricao="Mensagens do WhatsApp e do Instagram da loja." acao={<a href="#/canais" className="text-sm font-medium text-zinc-600 hover:text-zinc-900">Canais e IA</a>} />
      <div className="grid min-h-[520px] gap-4 md:grid-cols-[320px_1fr]">
        <div className={cn("flex flex-col gap-2", aberta && "hidden md:flex")}>
          {(lista.data ?? []).map((v) => (
            <button key={v.id} onClick={() => (setErro(null), setAberta(v.id))} className={cn("flex items-start gap-3 rounded-2xl border p-4 text-left transition-colors", v.id === aberta ? "border-zinc-900 bg-white" : "border-zinc-200 bg-white hover:border-zinc-300")}>
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-sm font-semibold text-zinc-600">{(v.contato_nome ?? "?").slice(0, 1).toUpperCase()}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{v.contato_nome ?? v.contato_ref ?? "Cliente"}</span>
                  <span className="shrink-0 text-xs text-zinc-400">{hora(v.ultima_em)}</span>
                </span>
                <span className="block truncate text-sm text-zinc-500">{v.ultimo_texto}</span>
                <span className="mt-1 flex gap-2 text-xs text-zinc-400">
                  {NOME[v.provedor] ?? v.provedor}
                  {v.ia_ligada && !v.ia_pausada ? " · IA atendendo" : ""}
                </span>
              </span>
              {v.nao_lidas > 0 && <span className="rounded-full bg-zinc-900 px-2 py-0.5 text-xs font-semibold text-white">{v.nao_lidas}</span>}
            </button>
          ))}
          {lista.isSuccess && lista.data.length === 0 && <p className="rounded-2xl border border-dashed border-zinc-200 p-6 text-center text-sm text-zinc-500">Nenhuma conversa ainda. Conecte o WhatsApp ou o Instagram em Canais.</p>}
        </div>
        <div className={cn("flex flex-col rounded-2xl border border-zinc-200 bg-white", !aberta && "hidden md:flex")}>
          {!aberta ? (
            <p className="m-auto text-sm text-zinc-400">Escolha uma conversa.</p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3 border-b border-zinc-100 px-5 py-4">
                <div className="flex items-center gap-3">
                  <button className="text-sm text-zinc-500 md:hidden" onClick={() => setAberta(null)}>
                    Voltar
                  </button>
                  <div>
                    <p className="font-semibold">{conversa.data?.contato_nome ?? atual?.contato_nome ?? "Cliente"}</p>
                    <p className="text-xs text-zinc-400">{conversa.data?.contato_ref?.replace(/@.*$/, "")}</p>
                  </div>
                </div>
                {atual?.ia_ligada &&
                  (conversa.data?.ia_pausada ? (
                    <Botao variante="secundario" onClick={() => ia.mutate(true)}>
                      <Sparkles className="size-4" aria-hidden /> Devolver para a IA
                    </Botao>
                  ) : (
                    <Selo tom="marca">IA atendendo</Selo>
                  ))}
              </div>
              <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-5" style={{ maxHeight: 460 }}>
                {(conversa.data?.mensagens ?? []).map((m) => (
                  <div key={m.id} className={cn("flex max-w-[80%] flex-col", m.direcao === "cliente" ? "self-start" : "self-end items-end")}>
                    <div className={cn("rounded-2xl px-4 py-2 text-[15px]", m.direcao === "cliente" ? "bg-zinc-100" : m.direcao === "ia" ? "border border-violet-200 bg-violet-50" : "bg-zinc-900 text-white")}>{m.texto}</div>
                    <span className="mt-1 flex items-center gap-1 text-[11px] text-zinc-400">
                      {m.direcao === "ia" ? <Bot className="size-3" aria-hidden /> : m.direcao === "atendente" ? <User className="size-3" aria-hidden /> : null}
                      {m.direcao === "ia" ? "IA · " : m.direcao === "aviso" ? "Aviso automático · " : ""}
                      {hora(m.momento)}
                      {m.status === "falhou" ? " · não enviada" : ""}
                    </span>
                  </div>
                ))}
                <div ref={fim} />
              </div>
              {erro && (
                <div className="px-5">
                  <Aviso>{erro}</Aviso>
                </div>
              )}
              <div className="flex gap-2 border-t border-zinc-100 p-4">
                <input
                  aria-label="Responder"
                  className="h-12 flex-1 rounded-xl border border-zinc-200 px-4 text-[15px] outline-none focus:border-zinc-400"
                  placeholder={atual?.ia_ligada && !conversa.data?.ia_pausada ? "Escreva para assumir a conversa…" : "Escreva a resposta…"}
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && texto.trim() && (setErro(null), responder.mutate())}
                />
                <Botao tamanho="lg" carregando={responder.isPending} disabled={!texto.trim()} onClick={() => (setErro(null), responder.mutate())} aria-label="Enviar resposta">
                  <Send className="size-4" aria-hidden />
                </Botao>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
