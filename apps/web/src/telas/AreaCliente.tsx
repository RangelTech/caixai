import { AreaEscola, type DadosEscola } from "./AreaEscola";
import { CalendarDays, Download, FileText, LogOut, MessageCircle, Wrench } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { cn } from "../ui/base";
import { imprimirDadosDocumento, type DadosDocumento } from "./Consultorio";

/**
 * Área do cliente (spec 90 §2): página pública por link, login (WhatsApp ou e-mail) e senha.
 * Abas só com conteúdo: Próximos (agendamentos), Orçamentos (OS), Documentos (o que o profissional publicou).
 */

interface Itens {
  cliente: string;
  empresa: string;
  proximos: { titulo: string; inicio: number; status: string; link: string }[];
  orcamentos: { titulo: string; status: string; data: number; link: string }[];
  documentos: { id: string; titulo: string; data: number }[];
}

class Falha extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}

export function AreaCliente({ token }: { token: string }) {
  const chave = `caixai-area-${token}`;
  const [sessao, setSessao] = useState<string | null>(() => localStorage.getItem(chave));
  const [empresa, setEmpresa] = useState("");
  const [modo, setModo] = useState<"entrar" | "trocar" | "esqueci" | "redefinir" | "dentro">(sessao ? "dentro" : "entrar");
  const [itens, setItens] = useState<Itens | null>(null);
  const [escola, setEscola] = useState<DadosEscola | null>(null);
  const [versao, setVersao] = useState(0);
  // responsável com mais de um filho escolhe de quem ver (spec 91 §9.2)
  const [filho, setFilho] = useState<string | null>(null);
  const [aba, setAba] = useState<"proximos" | "orcamentos" | "documentos">("documentos");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [f, setF] = useState({ login: "", senha: "", nova: "", codigo: "" });

  async function chamar<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
    const r = await fetch(`/v1/publico/area/${token}${caminho}`, { method: metodo, headers: { "content-type": "application/json", ...(sessao ? { "x-area-sessao": sessao } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Falha(r.status, (j as { mensagem?: string }).mensagem ?? "Não deu certo agora.");
    return j as T;
  }
  const sair = () => (localStorage.removeItem(chave), setSessao(null), setItens(null), setModo("entrar"));

  useEffect(() => {
    void chamar<{ empresa: string }>("GET", "").then((r) => setEmpresa(r.empresa)).catch(() => setErro("Este link não existe ou foi desativado."));
  }, []);
  useEffect(() => {
    if (modo !== "dentro" || !sessao) return;
    chamar<Itens>("GET", "/itens")
      .then((r) => {
        setItens(r);
        setAba(r.documentos.length ? "documentos" : r.orcamentos.length ? "orcamentos" : "proximos");
      })
      .catch((e) => (e instanceof Falha && e.status === 401 ? sair() : setErro(e.message)));
    // escola (spec 91): só quem tem matrícula ativa; os outros clientes não veem nada a mais
    chamar<DadosEscola>("GET", filho ? `/escola?aluno=${filho}` : "/escola").then(setEscola).catch(() => setEscola(null));
  }, [modo, sessao, versao, filho]);

  async function acao(fn: () => Promise<void>) {
    setErro(null);
    setAviso(null);
    setCarregando(true);
    try {
      await fn();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não deu certo agora.");
    } finally {
      setCarregando(false);
    }
  }

  const entrar = (ev: FormEvent) => {
    ev.preventDefault();
    void acao(async () => {
      const r = await chamar<{ sessao: string; trocar_senha: boolean }>("POST", "/entrar", { login: f.login, senha: f.senha });
      localStorage.setItem(chave, r.sessao);
      setSessao(r.sessao);
      setModo(r.trocar_senha ? "trocar" : "dentro");
    });
  };

  const abas = itens
    ? ([
        ["proximos", "Próximos", itens.proximos.length],
        ["orcamentos", "Orçamentos", itens.orcamentos.length],
        ["documentos", "Documentos", itens.documentos.length],
      ] as const).filter(([, , n]) => n > 0)
    : [];

  return (
    <div className="min-h-dvh bg-zinc-50 text-zinc-900">
      <div className="mx-auto w-full max-w-xl px-6 pb-24 pt-8">
        <header className="mb-8 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm text-zinc-500">Área do cliente</p>
            <h1 className="text-2xl font-bold tracking-tight">{empresa || "…"}</h1>
          </div>
          {modo === "dentro" && (
            <button type="button" onClick={() => void chamar("POST", "/sair", { todos: false }).finally(sair)} className="inline-flex h-11 items-center gap-2 rounded-xl px-3 text-sm text-zinc-600 hover:bg-zinc-200/60">
              <LogOut className="size-4" aria-hidden /> Sair
            </button>
          )}
        </header>

        {erro && (
          <p role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-[15px] text-red-700">
            {erro}
          </p>
        )}
        {aviso && <p className="mb-4 rounded-xl bg-emerald-50 px-4 py-3 text-[15px] text-emerald-800">{aviso}</p>}

        {modo === "entrar" && (
          <Cartao titulo="Entrar">
            <form onSubmit={entrar} className="grid gap-4">
              <Campo rotulo="WhatsApp ou e-mail" value={f.login} onChange={(v) => setF({ ...f, login: v })} autoFocus />
              <Campo rotulo="Senha" type="password" value={f.senha} onChange={(v) => setF({ ...f, senha: v })} />
              <Botao carregando={carregando} disabled={!f.login || !f.senha}>
                Entrar
              </Botao>
              <button type="button" onClick={() => (setErro(null), setModo("esqueci"))} className="text-[15px] font-medium text-zinc-600 underline-offset-4 hover:underline">
                Esqueci a senha
              </button>
            </form>
          </Cartao>
        )}

        {modo === "trocar" && (
          <Cartao titulo="Crie a sua senha" texto="A senha que a loja mandou é provisória. Escolha uma sua (pelo menos 8 caracteres).">
            <form
              className="grid gap-4"
              onSubmit={(ev) => {
                ev.preventDefault();
                void acao(async () => {
                  await chamar("POST", "/senha", { nova: f.nova });
                  setModo("dentro");
                });
              }}
            >
              <Campo rotulo="Senha nova" type="password" value={f.nova} onChange={(v) => setF({ ...f, nova: v })} autoFocus />
              <Botao carregando={carregando} disabled={f.nova.length < 8}>
                Salvar e entrar
              </Botao>
            </form>
          </Cartao>
        )}

        {modo === "esqueci" && (
          <Cartao titulo="Esqueci a senha" texto="Mandamos um código no seu WhatsApp (ou e-mail).">
            <form
              className="grid gap-4"
              onSubmit={(ev) => {
                ev.preventDefault();
                void acao(async () => {
                  const r = await chamar<{ mensagem: string }>("POST", "/esqueci", { login: f.login });
                  setAviso(r.mensagem);
                  setModo("redefinir");
                });
              }}
            >
              <Campo rotulo="WhatsApp ou e-mail" value={f.login} onChange={(v) => setF({ ...f, login: v })} autoFocus />
              <Botao carregando={carregando} disabled={!f.login}>
                Mandar o código
              </Botao>
              <button type="button" onClick={() => setModo("entrar")} className="text-[15px] text-zinc-600">
                Voltar
              </button>
            </form>
          </Cartao>
        )}

        {modo === "redefinir" && (
          <Cartao titulo="Senha nova">
            <form
              className="grid gap-4"
              onSubmit={(ev) => {
                ev.preventDefault();
                void acao(async () => {
                  await chamar("POST", "/redefinir", { codigo: f.codigo, nova: f.nova });
                  setAviso("Senha trocada. Entre com a senha nova.");
                  setModo("entrar");
                });
              }}
            >
              <Campo rotulo="Código" inputMode="numeric" value={f.codigo} onChange={(v) => setF({ ...f, codigo: v.replace(/\D/g, "").slice(0, 6) })} autoFocus />
              <Campo rotulo="Senha nova" type="password" value={f.nova} onChange={(v) => setF({ ...f, nova: v })} />
              <Botao carregando={carregando} disabled={f.codigo.length !== 6 || f.nova.length < 8}>
                Trocar a senha
              </Botao>
            </form>
          </Cartao>
        )}

        {modo === "dentro" && itens && (
          <>
            <p className="mb-6 text-[17px]">Olá, {itens.cliente.split(" ")[0]}.</p>
            {escola && <AreaEscola dados={escola} chamar={chamar} aoMudar={() => setVersao((v) => v + 1)} aoTrocarFilho={setFilho} base={`/v1/publico/area/${token}`} sessao={sessao ?? ""} />}
            {abas.length === 0 ? (
              escola ? null : 
              <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-[15px] text-zinc-500">Ainda não há nada por aqui. Quando a loja publicar, aparece nesta página.</p>
            ) : (
              <>
                <div role="tablist" className="mb-4 flex gap-2">
                  {abas.map(([id, nome, n]) => (
                    <button key={id} type="button" role="tab" aria-selected={aba === id} onClick={() => setAba(id)} className={cn("h-11 rounded-xl px-4 text-[15px] font-medium transition", aba === id ? "bg-zinc-900 text-white" : "bg-white text-zinc-700 ring-1 ring-zinc-200 hover:bg-zinc-100")}>
                      {nome} <span className="ml-1 opacity-60">{n}</span>
                    </button>
                  ))}
                </div>
                <div className="grid gap-3">
                  {aba === "documentos" &&
                    itens.documentos.map((d) => (
                      <Item key={d.id} icone={<FileText className="size-5" />} titulo={d.titulo} sub={dataBr(d.data)}>
                        <button
                          type="button"
                          onClick={() => void acao(async () => imprimirDadosDocumento(await chamar<DadosDocumento>("GET", `/documento/${d.id}`)))}
                          className="inline-flex h-11 items-center gap-2 rounded-xl bg-zinc-900 px-4 text-sm font-semibold text-white hover:bg-zinc-800"
                        >
                          <Download className="size-4" aria-hidden /> Baixar
                        </button>
                      </Item>
                    ))}
                  {aba === "orcamentos" &&
                    itens.orcamentos.map((o) => (
                      <Item key={o.link} icone={<Wrench className="size-5" />} titulo={o.titulo} sub={`${o.status === "orcamento" ? "Aguardando sua aprovação" : o.status} · ${dataBr(o.data)}`}>
                        <a href={o.link} className="inline-flex h-11 items-center rounded-xl bg-zinc-900 px-4 text-sm font-semibold text-white hover:bg-zinc-800">
                          Abrir
                        </a>
                      </Item>
                    ))}
                  {aba === "proximos" &&
                    itens.proximos.map((p) => (
                      <Item key={p.link} icone={<CalendarDays className="size-5" />} titulo={p.titulo} sub={new Date(p.inicio).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}>
                        <a href={p.link} className="inline-flex h-11 items-center rounded-xl bg-white px-4 text-sm font-semibold ring-1 ring-zinc-200 hover:bg-zinc-100">
                          Ver
                        </a>
                      </Item>
                    ))}
                </div>
              </>
            )}
            <button type="button" onClick={() => void chamar("POST", "/sair", { todos: true }).finally(sair)} className="mt-8 text-sm text-zinc-500 underline-offset-4 hover:underline">
              Sair de todos os aparelhos
            </button>
          </>
        )}
      </div>
      <div className="fixed inset-x-0 bottom-0 border-t border-zinc-200 bg-white/90 p-4 backdrop-blur">
        <p className="mx-auto flex max-w-xl items-center justify-center gap-2 text-sm text-zinc-500">
          <MessageCircle className="size-4" aria-hidden /> Dúvidas? Fale com {empresa || "a loja"} pelo WhatsApp de costume.
        </p>
      </div>
    </div>
  );
}

const dataBr = (ms: number) => new Date(ms).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

function Cartao({ titulo, texto, children }: { titulo: string; texto?: string; children: ReactNode }) {
  return (
    <section className="rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm">
      <h2 className="text-xl font-semibold">{titulo}</h2>
      {texto && <p className="mt-1 text-[15px] text-zinc-500">{texto}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

function Item({ icone, titulo, sub, children }: { icone: ReactNode; titulo: string; sub: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-zinc-200 bg-white p-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-zinc-100 text-zinc-700">{icone}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{titulo}</p>
        <p className="truncate text-sm text-zinc-500">{sub}</p>
      </div>
      {children}
    </div>
  );
}

function Campo({ rotulo, value, onChange, ...p }: { rotulo: string; value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return (
    <label className="grid gap-2">
      <span className="text-[15px] font-medium text-zinc-700">{rotulo}</span>
      <input {...p} value={value} onChange={(e) => onChange(e.target.value)} className="h-12 rounded-xl border border-zinc-200 px-4 text-[17px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10" />
    </label>
  );
}

function Botao({ children, carregando, disabled }: { children: ReactNode; carregando?: boolean; disabled?: boolean }) {
  return (
    <button type="submit" disabled={disabled || carregando} className="h-12 rounded-xl bg-zinc-900 text-[17px] font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-40">
      {carregando ? "Um instante…" : children}
    </button>
  );
}
