/**
 * IA > Provedores (spec 67 §22.5): a mesma tela do Cérebro Pro, dentro do Gesthor. Todos os provedores do 9Router
 * (assinatura/OAuth, chave de API e gratuitos), conectados no tenant da empresa no 9Router compartilhado.
 * A tela fala com /v1/ia/motor/<rota do 9Router>; a API repassa só as rotas de provedores, nós compatíveis e OAuth.
 * A IA da casa fica sempre de reserva no fim do combo e não aparece na lista.
 */
import { CATALOGO_IA, OAUTH_CODIGO, OAUTH_DISPOSITIVO, provedorIa, type ProvedorIaCatalogo } from "@caixai/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, ShieldCheck, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, ErroApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Titulo, cn } from "../ui/base";
import { useContextoIa } from "./contexto";

interface Conexao {
  id: string;
  provider: string;
  name?: string;
  email?: string;
  displayName?: string;
  authType?: string;
  isActive?: boolean;
  testStatus?: string | null;
  lastError?: string | null;
  defaultModel?: string | null;
}
interface No {
  id: string;
  name: string;
  prefix: string;
}
interface Uso {
  perguntas: number | null;
  tokens: number | null;
  fonte: string;
}
type Filtro = "todos" | "oauth" | "chave" | "gratis";

const REDIRECT = "http://localhost:8080/callback";
const motor = <T,>(m: "GET" | "POST" | "PUT" | "DELETE", rota: string, corpo?: unknown) => api<T>(m, `/v1/ia/motor/${rota}`, corpo);
const msgErro = (e: unknown, padrao = "Não deu certo.") => (e instanceof ErroApi ? e.message : e instanceof Error ? e.message : padrao);

/** Situação da conexão em palavras de quem usa: [tom do ponto, texto]. */
export function statusConexao(c: Pick<Conexao, "isActive" | "testStatus" | "lastError">): ["ok" | "err" | "", string] {
  if (c.isActive === false) return ["", "Desativado"];
  if (c.testStatus === "active" || c.testStatus === "success") return ["ok", "Conectado"];
  if (c.testStatus === "error" || c.testStatus === "unavailable" || c.testStatus === "expired") return ["err", c.lastError ? String(c.lastError).slice(0, 60) : "Com erro"];
  return ["", "Não testado"];
}

/** Uso da IA no mês, em uma linha. */
export function textoUso(u: Uso | undefined): string {
  if (!u || u.perguntas === null) return "Uso do mês indisponível agora.";
  return `${u.perguntas.toLocaleString("pt-BR")} pergunta${u.perguntas === 1 ? "" : "s"} este mês`;
}

/** Catálogo filtrado pela busca e pelo chip (Todos, Assinatura, Chave de API, Gratuitos). */
export function filtrarCatalogo(cat: readonly ProvedorIaCatalogo[], busca: string, filtro: Filtro) {
  const termo = busca.trim().toLowerCase();
  return cat.filter((p) => {
    if (termo && !p.nome.toLowerCase().includes(termo) && !p.id.includes(termo)) return false;
    if (filtro === "oauth") return p.categoria === "oauth";
    if (filtro === "chave") return p.categoria === "apikey" || p.modos.includes("apikey");
    if (filtro === "gratis") return p.categoria === "free" || p.categoria === "freeTier" || p.gratis;
    return true;
  });
}

/** Código e state do endereço de retorno colado (http://localhost:8080/callback?code=...). */
export function codigoDoRetorno(bruto: string): { code: string; state: string | null } | null {
  try {
    const u = new URL(bruto.trim());
    const code = u.searchParams.get("code");
    return code ? { code, state: u.searchParams.get("state") } : null;
  } catch {
    return null;
  }
}

const rotuloCategoria = (p: ProvedorIaCatalogo) => (p.categoria === "oauth" ? "Assinatura" : p.categoria === "apikey" ? "Chave de API" : "Gratuito");

function Logo({ id, nos, grande }: { id: string; nos?: No[]; grande?: boolean }) {
  const p = provedorIa(id);
  const no = nos?.find((n) => n.id === id);
  const cls = grande ? "size-10 rounded-xl" : "size-9 rounded-lg";
  if (p?.logo) return <img src={`./provedores/${p.id}.png`} alt="" className={cn(cls, "shrink-0 border border-zinc-100 bg-white object-contain p-1")} />;
  const letra = (no?.name || p?.nome || id || "?").trim()[0]?.toUpperCase() ?? "?";
  return (
    <span aria-hidden className={cn(cls, "flex shrink-0 items-center justify-center bg-zinc-100 text-sm font-semibold text-zinc-600")}>
      {letra}
    </span>
  );
}

function Janela({ titulo, logo, aoFechar, children, rodape }: { titulo: string; logo?: ReactNode; aoFechar: () => void; children: ReactNode; rodape: ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aoFechar]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && aoFechar()}>
      <div role="dialog" aria-modal="true" aria-label={titulo} className="flex max-h-[90vh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-3xl bg-white p-6 shadow-xl">
        <div className="flex items-center gap-3">
          {logo}
          <h3 className="min-w-0 flex-1 text-lg font-semibold">{titulo}</h3>
          <button type="button" aria-label="Fechar" className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700" onClick={aoFechar}>
            <X className="size-5" />
          </button>
        </div>
        {children}
        <div className="flex flex-wrap justify-end gap-2 pt-2">{rodape}</div>
      </div>
    </div>
  );
}

// ---------------- conectar por chave ----------------
function ModalChave({ p, aoFechar, aoConectar }: { p: ProvedorIaCatalogo; aoFechar: () => void; aoConectar: () => void }) {
  const [nome, setNome] = useState("");
  const [chave, setChave] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const forcar = useRef(false);
  const conectar = async () => {
    if (!chave.trim()) return setMsg("Cole a chave.");
    setOcupado(true);
    setMsg(null);
    try {
      if (!forcar.current) {
        const v = await motor<{ valid?: boolean; error?: string }>("POST", "providers/validate", { provider: p.id, apiKey: chave.trim() }).catch(() => ({ valid: true }) as { valid?: boolean; error?: string });
        if (v.valid === false) {
          forcar.current = true;
          setMsg(`${v.error || "Chave recusada"}. Clique em "Conectar" de novo para salvar mesmo assim.`);
          return;
        }
      }
      await motor("POST", "providers", { provider: p.id, apiKey: chave.trim(), name: nome.trim() || p.nome });
      aoConectar();
    } catch (e) {
      setMsg(msgErro(e));
    } finally {
      setOcupado(false);
    }
  };
  return (
    <Janela
      titulo={`Conectar ${p.nome}`}
      logo={<Logo id={p.id} />}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao carregando={ocupado} onClick={() => void conectar()}>
            Conectar
          </Botao>
        </>
      }
    >
      <Campo rotulo="Nome (opcional)" placeholder={p.nome} value={nome} onChange={(e) => setNome(e.target.value)} />
      <Campo rotulo="Chave de API" type="password" autoComplete="off" placeholder="Cole a chave" autoFocus value={chave} onChange={(e) => setChave(e.target.value)} />
      {p.url && (
        <p className="text-sm text-zinc-500">
          Não tem chave?{" "}
          <a href={p.url} target="_blank" rel="noreferrer" className="font-medium text-zinc-900 underline-offset-4 hover:underline">
            Abrir o site do {p.nome}
          </a>
        </p>
      )}
      {msg && <Aviso>{msg}</Aviso>}
    </Janela>
  );
}

// ---------------- conectar por conta (assinatura / OAuth) ----------------
function ModalConta({ p, aoFechar, aoConectar, aoUsarChave }: { p: ProvedorIaCatalogo; aoFechar: () => void; aoConectar: () => void; aoUsarChave: () => void }) {
  const modoChave = p.modos.includes("apikey") || p.categoria === "apikey";
  const dispositivo = OAUTH_DISPOSITIVO.includes(p.id);
  const suportado = dispositivo || OAUTH_CODIGO.includes(p.id);
  const [etapa, setEtapa] = useState<"inicio" | "codigo" | "colar">("inicio");
  const [codigo, setCodigo] = useState<{ user_code: string; url: string } | null>(null);
  const [auth, setAuth] = useState<{ authUrl: string; redirectUri?: string; codeVerifier?: string; state?: string } | null>(null);
  const [retorno, setRetorno] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const parado = useRef(false);
  const fechar = () => ((parado.current = true), aoFechar());
  useEffect(() => {
    return () => {
      parado.current = true;
    };
  }, []);

  const entrar = async () => {
    setMsg(null);
    setOcupado(true);
    parado.current = false;
    try {
      if (dispositivo) {
        const dc = await motor<{ user_code?: string; device_code: string; verification_uri?: string; verification_uri_complete?: string; interval?: number; expires_in?: number; codeVerifier?: string; extraData?: unknown }>("GET", `oauth/${p.id}/device-code`);
        if (!dc.user_code) throw new Error("O provedor não devolveu o código.");
        const url = dc.verification_uri_complete || dc.verification_uri || "";
        setCodigo({ user_code: dc.user_code, url });
        setEtapa("codigo");
        if (url) window.open(url, "_blank", "noopener");
        const limite = Date.now() + (dc.expires_in || 600) * 1000;
        while (!parado.current && Date.now() < limite) {
          await new Promise((r) => setTimeout(r, (dc.interval || 5) * 1000));
          if (parado.current) return;
          const r = await motor<{ success?: boolean; pending?: boolean; error?: string }>("POST", `oauth/${p.id}/poll`, { deviceCode: dc.device_code, codeVerifier: dc.codeVerifier, extraData: dc.extraData }).catch((e) => ({ success: false, pending: true, error: msgErro(e) }));
          if (r.success) return aoConectar();
          if (r.pending === false && r.error) throw new Error(r.error);
        }
        if (!parado.current) throw new Error("O tempo para entrar acabou. Tente de novo.");
        return;
      }
      const a = await motor<{ authUrl?: string; redirectUri?: string; codeVerifier?: string; state?: string }>("GET", `oauth/${p.id}/authorize?redirect_uri=${encodeURIComponent(REDIRECT)}`);
      if (!a.authUrl) throw new Error("O provedor não devolveu o endereço de login.");
      setAuth({ authUrl: a.authUrl, ...(a.redirectUri ? { redirectUri: a.redirectUri } : {}), ...(a.codeVerifier ? { codeVerifier: a.codeVerifier } : {}), ...(a.state ? { state: a.state } : {}) });
      setEtapa("colar");
      window.open(a.authUrl, "_blank", "noopener");
    } catch (e) {
      setMsg(msgErro(e));
      setEtapa("inicio");
    } finally {
      setOcupado(false);
    }
  };

  const concluir = async () => {
    const c = codigoDoRetorno(retorno);
    if (!c || !auth) return setMsg("Não achei o código nesse endereço. Cole o endereço completo.");
    setOcupado(true);
    setMsg(null);
    try {
      const t = await motor<{ success?: boolean; error?: string }>("POST", `oauth/${p.id}/exchange`, { code: c.code, redirectUri: auth.redirectUri || REDIRECT, codeVerifier: auth.codeVerifier, state: c.state || auth.state });
      if (t.success === false) throw new Error(t.error || "O provedor recusou o login.");
      aoConectar();
    } catch (e) {
      setMsg(msgErro(e));
    } finally {
      setOcupado(false);
    }
  };

  return (
    <Janela
      titulo={`Conectar ${p.nome}`}
      logo={<Logo id={p.id} />}
      aoFechar={fechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={fechar}>
            Fechar
          </Botao>
          {modoChave && (
            <Botao variante="secundario" onClick={() => ((parado.current = true), aoUsarChave())}>
              Usar chave de API
            </Botao>
          )}
          {suportado && etapa === "inicio" && (
            <Botao carregando={ocupado} onClick={() => void entrar()}>
              Entrar com a conta
            </Botao>
          )}
          {etapa === "codigo" && (
            <Botao carregando disabled>
              Aguardando você entrar…
            </Botao>
          )}
          {etapa === "colar" && (
            <Botao carregando={ocupado} onClick={() => void concluir()}>
              Concluir
            </Botao>
          )}
        </>
      }
    >
      {suportado ? (
        <p className="text-[15px] text-zinc-600">Entre com a sua conta {p.nome}. O login abre numa aba nova e o acesso fica guardado na conta da sua empresa, cifrado.</p>
      ) : (
        <Aviso tipo="info">
          A entrada por conta de {p.nome} ainda não está disponível no Gesthor.{modoChave ? " Você pode usar uma chave de API." : ""}
        </Aviso>
      )}
      {etapa === "codigo" && codigo && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-zinc-600">Digite este código na página que abriu:</p>
          <div className="rounded-2xl border border-zinc-200 bg-zinc-50 py-4 text-center font-mono text-2xl font-semibold tracking-widest" data-codigo>
            {codigo.user_code}
          </div>
          {codigo.url && (
            <a href={codigo.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-zinc-900 underline-offset-4 hover:underline">
              Abrir a página de novo
            </a>
          )}
        </div>
      )}
      {etapa === "colar" && auth && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-zinc-600">
            Depois de entrar, o navegador vai mostrar uma página de erro em <b>localhost:8080</b>. Isso é esperado: copie o endereço completo dessa página e cole aqui.
          </p>
          <a href={auth.authUrl} target="_blank" rel="noreferrer" className="text-sm font-medium text-zinc-900 underline-offset-4 hover:underline">
            Abrir o login de novo
          </a>
          <Campo rotulo="Endereço de retorno" placeholder="http://localhost:8080/callback?code=…" autoFocus value={retorno} onChange={(e) => setRetorno(e.target.value)} />
        </div>
      )}
      {msg && <Aviso>{msg}</Aviso>}
    </Janela>
  );
}

// ---------------- compatível com OpenAI ----------------
function ModalCompat({ aoFechar, aoConectar }: { aoFechar: () => void; aoConectar: () => void }) {
  const [f, setF] = useState({ nome: "", prefixo: "", base: "", chave: "", modelo: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const mudar = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const conectar = async () => {
    if (!f.nome.trim() || !f.prefixo.trim() || !f.base.trim() || !f.modelo.trim()) return setMsg("Preencha nome, prefixo, endereço e modelo.");
    setOcupado(true);
    setMsg(null);
    try {
      const c = await motor<{ node: { id: string } }>("POST", "provider-nodes", { name: f.nome.trim(), prefix: f.prefixo.trim(), apiType: "chat", baseUrl: f.base.trim(), type: "openai-compatible" });
      await motor("POST", "providers", { provider: c.node.id, apiKey: f.chave.trim() || "sem-chave", name: f.nome.trim(), defaultModel: f.modelo.trim() });
      aoConectar();
    } catch (e) {
      setMsg(msgErro(e));
    } finally {
      setOcupado(false);
    }
  };
  return (
    <Janela
      titulo="Compatível com OpenAI"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao carregando={ocupado} onClick={() => void conectar()}>
            Conectar
          </Botao>
        </>
      }
    >
      <p className="text-sm text-zinc-600">Qualquer serviço que fale o formato da OpenAI (Ollama, LM Studio, vLLM, um servidor próprio).</p>
      <Campo rotulo="Nome" placeholder="Meu servidor" value={f.nome} onChange={mudar("nome")} />
      <Campo rotulo="Prefixo" ajuda="Aparece antes do modelo, ex.: meu/gpt-4o" placeholder="meu" value={f.prefixo} onChange={mudar("prefixo")} />
      <Campo rotulo="Endereço base" placeholder="https://api.exemplo.com/v1" value={f.base} onChange={mudar("base")} />
      <Campo rotulo="Modelo" placeholder="gpt-4o-mini" value={f.modelo} onChange={mudar("modelo")} />
      <Campo rotulo="Chave de API" type="password" autoComplete="off" value={f.chave} onChange={mudar("chave")} />
      {msg && <Aviso>{msg}</Aviso>}
    </Janela>
  );
}

// ---------------- linha de provedor conectado ----------------
function LinhaConexao({ c, nos, aoMudar }: { c: Conexao; nos: No[]; aoMudar: (txt?: string) => void }) {
  const [st, setSt] = useState(statusConexao(c));
  const [ocupado, setOcupado] = useState<string | null>(null);
  useEffect(() => {
    setSt(statusConexao(c));
  }, [c]);
  const nomeProv = nos.find((n) => n.id === c.provider)?.name ?? provedorIa(c.provider)?.nome ?? c.provider;
  const sub = c.email || c.displayName || (c.authType === "oauth" ? "Conta" : "Chave de API");
  const testar = async () => {
    setOcupado("testar");
    setSt(["", "Testando…"]);
    try {
      const r = await motor<{ valid?: boolean; success?: boolean; error?: string }>("POST", `providers/${c.id}/test`);
      setSt(r.valid === true || r.success === true ? ["ok", "Conectado"] : ["err", String(r.error || "Com erro").slice(0, 70)]);
    } catch (e) {
      setSt(["err", msgErro(e).slice(0, 70)]);
    } finally {
      setOcupado(null);
    }
  };
  const alternar = async () => {
    setOcupado("alternar");
    try {
      await motor("PUT", `providers/${c.id}`, { isActive: c.isActive === false });
      aoMudar();
    } catch (e) {
      aoMudar(msgErro(e));
    } finally {
      setOcupado(null);
    }
  };
  const remover = async () => {
    if (!window.confirm(`Remover "${c.name || nomeProv}"?\n\nO Sócio deixa de usar esta conta; o padrão da casa continua de reserva.`)) return;
    setOcupado("remover");
    try {
      await motor("DELETE", `providers/${c.id}`);
      aoMudar();
    } catch (e) {
      aoMudar(msgErro(e));
    } finally {
      setOcupado(null);
    }
  };
  const ligado = c.isActive !== false;
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-zinc-100 px-4 py-3 last:border-b-0 [&>*]:min-w-0" data-conexao={c.id}>
      <Logo id={c.provider} nos={nos} />
      <div className="min-w-[140px] flex-1">
        <div className="truncate font-medium">{c.name || nomeProv}</div>
        <div className="truncate text-sm text-zinc-500">
          {nomeProv} · {sub}
        </div>
      </div>
      <span className="flex items-center gap-2 text-sm text-zinc-500" data-status>
        <span className={cn("size-2 rounded-full", st[0] === "ok" ? "bg-emerald-500" : st[0] === "err" ? "bg-red-500" : "bg-zinc-300")} />
        <span className="max-w-[220px] truncate">{st[1]}</span>
      </span>
      <div className="flex items-center gap-2">
        <Botao variante="secundario" carregando={ocupado === "testar"} onClick={() => void testar()}>
          Testar
        </Botao>
        <button
          type="button"
          role="switch"
          aria-checked={ligado}
          aria-label="Ativar ou desativar"
          title="Ativar ou desativar"
          disabled={!!ocupado}
          onClick={() => void alternar()}
          className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", ligado ? "bg-zinc-900" : "bg-zinc-200")}
        >
          <span className={cn("absolute top-0.5 size-5 rounded-full bg-white shadow transition-all", ligado ? "left-[22px]" : "left-0.5")} />
        </button>
        <Botao variante="perigo" carregando={ocupado === "remover"} onClick={() => void remover()}>
          Remover
        </Botao>
      </div>
    </div>
  );
}

export function ProvedoresIa() {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const dono = !!eu.usuario.dono;
  const conex = useQuery({ queryKey: ["ia-motor", "providers"], queryFn: () => motor<{ connections?: Conexao[] }>("GET", "providers"), enabled: dono, retry: false });
  const nos = useQuery({ queryKey: ["ia-motor", "nodes"], queryFn: () => motor<{ nodes?: No[] }>("GET", "provider-nodes"), enabled: dono, retry: false });
  const uso = useQuery({ queryKey: ["ia-uso"], queryFn: () => api<Uso>("GET", "/v1/ia/uso") });
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [modal, setModal] = useState<{ tipo: "chave" | "conta"; p: ProvedorIaCatalogo } | { tipo: "compat" } | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const lista = conex.data?.connections ?? [];
  const listaNos = nos.data?.nodes ?? [];
  const ativos = lista.filter((c) => c.isActive !== false).length;

  useContextoIa({
    tela: "ia",
    titulo: "Provedores do Sócio",
    dados: { provedores: lista.map((c) => ({ nome: c.name, provedor: c.provider, tipo: c.authType, situacao: statusConexao(c)[1] })) },
    sugestoes: ["Vale a pena usar a minha conta do ChatGPT?", "Qual provedor é mais barato para perguntas do dia a dia?", "O que acontece se a minha conta parar de funcionar?"],
  });

  const recarregar = (texto?: string) => {
    if (texto) setMsg({ tipo: "erro", texto });
    void qc.invalidateQueries({ queryKey: ["ia-motor"] });
  };
  const conectado = (nome: string) => {
    setModal(null);
    setMsg({ tipo: "ok", texto: `${nome} conectado. O Sócio passa a usar essa conta; se ela falhar, o padrão da casa responde.` });
    recarregar();
  };
  const abrir = (p: ProvedorIaCatalogo) => (setMsg(null), setModal({ tipo: p.categoria === "oauth" ? "conta" : "chave", p }));
  const catalogo = filtrarCatalogo(CATALOGO_IA, busca, filtro);
  const chip = (id: Filtro, nome: string) => (
    <button
      key={id}
      type="button"
      onClick={() => setFiltro(id)}
      aria-pressed={filtro === id}
      className={cn("h-9 rounded-full border px-4 text-sm transition-colors", filtro === id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50")}
    >
      {nome}
    </button>
  );

  return (
    <>
      <Titulo
        titulo="Provedores"
        descricao="Contas e chaves que o Sócio usa para pensar e responder. Conecte quantas quiser; o padrão da casa fica sempre de reserva."
        acao={
          dono ? (
            <Botao variante="secundario" onClick={() => (setMsg(null), setModal({ tipo: "compat" }))}>
              <Plus className="size-4" aria-hidden /> Compatível com OpenAI
            </Botao>
          ) : undefined
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3 text-sm text-zinc-600">
        <a href="#/ia" className="font-medium text-zinc-900 underline-offset-4 hover:underline">
          Voltar para a IA
        </a>
        <span aria-hidden>·</span>
        <span>{textoUso(uso.data)}</span>
      </div>
      {msg && (
        <div className="mb-6">
          <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>
        </div>
      )}
      {!dono && <Aviso tipo="info">Só o dono da empresa conecta ou remove provedores.</Aviso>}
      {dono && conex.isError && <Aviso>{msgErro(conex.error, "Falha ao carregar.")}</Aviso>}
      {dono && (
        <div className="flex flex-col gap-8">
          <div className="flex flex-wrap items-center gap-4 rounded-3xl border border-zinc-200 bg-white p-5 shadow-sm [&>*]:min-w-0">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-zinc-900 text-white">
              <Sparkles className="size-6" aria-hidden />
            </div>
            <div className="min-w-[200px] flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">Padrão da casa</span>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">{ativos ? "Reserva" : "Em uso"}</span>
              </div>
              <p className="text-sm text-zinc-500">A IA da Rangel Tech: já vem pronta, sem chave. {ativos ? "Responde quando as suas contas falharem." : "Conecte a sua conta abaixo se quiser usar outro modelo."}</p>
            </div>
          </div>

          <section>
            <h2 className="mb-3 text-[17px] font-semibold">Conectados ({lista.length})</h2>
            {conex.isLoading ? (
              <div className="h-16 animate-pulse rounded-2xl bg-zinc-100" />
            ) : lista.length ? (
              <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
                {lista.map((c) => (
                  <LinhaConexao key={c.id} c={c} nos={listaNos} aoMudar={recarregar} />
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-zinc-300 px-5 py-6 text-sm text-zinc-500">Nenhum provedor conectado ainda. Escolha um abaixo; enquanto isso, o padrão da casa responde.</div>
            )}
          </section>

          <section>
            <h2 className="mb-3 text-[17px] font-semibold">Disponíveis</h2>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <label className="relative w-full sm:w-64">
                <span className="sr-only">Buscar provedor</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" aria-hidden />
                <input
                  type="search"
                  placeholder="Buscar provedor"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-zinc-400"
                />
              </label>
              <div className="flex flex-wrap gap-2">{[chip("todos", "Todos"), chip("oauth", "Assinatura"), chip("chave", "Chave de API"), chip("gratis", "Gratuitos")]}</div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 [&>*]:min-w-0">
              {catalogo.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-conectar={p.id}
                  onClick={() => abrir(p)}
                  className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-3 text-left transition-colors hover:border-zinc-300 hover:bg-zinc-50"
                >
                  <Logo id={p.id} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{p.nome}</span>
                    <span className="block text-xs text-zinc-500">{rotuloCategoria(p)}</span>
                  </span>
                </button>
              ))}
              {!catalogo.length && <div className="col-span-full rounded-2xl border border-dashed border-zinc-300 px-5 py-6 text-sm text-zinc-500">Nenhum provedor encontrado.</div>}
            </div>
            <div className="mt-4 flex items-center gap-2 text-xs text-zinc-500">
              <ShieldCheck className="size-4" aria-hidden /> As contas e chaves ficam guardadas cifradas, só na conta da sua empresa. Nenhuma outra empresa enxerga.
            </div>
          </section>
        </div>
      )}
      {modal?.tipo === "chave" && <ModalChave p={modal.p} aoFechar={() => setModal(null)} aoConectar={() => conectado(modal.p.nome)} />}
      {modal?.tipo === "conta" && <ModalConta p={modal.p} aoFechar={() => setModal(null)} aoConectar={() => conectado(modal.p.nome)} aoUsarChave={() => setModal({ tipo: "chave", p: modal.p })} />}
      {modal?.tipo === "compat" && <ModalCompat aoFechar={() => setModal(null)} aoConectar={() => conectado("Servidor compatível")} />}
    </>
  );
}
