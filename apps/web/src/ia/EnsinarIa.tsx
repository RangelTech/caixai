/**
 * Ensinar a IA (spec 79 §4): habilidades em .md (escrever ou subir arquivo), base de conhecimento (link de site, PDF,
 * planilha, texto) e o que a IA aprendeu nas conversas (sugestões para aprovar, memórias da empresa e as suas).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Brain, Check, FileText, Globe, Link2, Pencil, RefreshCw, Sheet, Sparkles, Trash2, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Cartao, Selo, cn } from "../ui/base";

type Skill = { id: string; nome: string; descricao: string; conteudo: string; alvo: "atendente" | "assistente" | "ambos"; ativa: boolean; origem: string };
type Doc = { id: string; tipo: string; titulo: string; origem: string; caracteres: number; ativo: boolean; erro: string | null; trecho: string; atualizado_em: number };
type Memoria = { id: string; escopo: "empresa" | "usuario"; texto: string; status: "sugerida" | "confirmada"; origem: string; minha: boolean };
type Base = { skills: Skill[]; conhecimento: Doc[]; memorias: Memoria[]; globais: { nome: string; descricao: string; alvo: string; conteudo: string }[] };

const ALVO: Record<string, string> = { atendente: "Atendimento (clientes)", assistente: "Assistente (equipe)", ambos: "Os dois" };
const ICONE_DOC: Record<string, typeof Globe> = { link: Globe, pdf: FileText, planilha: Sheet, texto: BookOpen, html: Globe };
const campo = "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-[15px] focus:border-zinc-400 focus:outline-none";

const paraBase64 = (f: File) =>
  new Promise<string>((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => erro(r.error);
    r.readAsDataURL(f);
  });

export function EnsinarIa({ alvoPadrao = "atendente" }: { alvoPadrao?: "atendente" | "assistente" }) {
  const qc = useQueryClient();
  const base = useQuery({ queryKey: ["ia-base"], queryFn: () => api<Base>("GET", "/v1/ia/base") });
  const [aba, setAba] = useState<"skills" | "base" | "memorias">("skills");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const atualizar = () => void qc.invalidateQueries({ queryKey: ["ia-base"] });
  const falhou = (e: unknown) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu certo. Tente de novo." });
  const sugeridas = (base.data?.memorias ?? []).filter((m) => m.status === "sugerida").length;

  return (
    <Cartao className="flex flex-col gap-5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Brain className="size-5" aria-hidden /> Ensinar a IA
          </h2>
          <p className="text-[15px] text-zinc-500">O que você ensina aqui vale para o atendimento automático dos seus clientes e para o Sócio, que ajuda a equipe. Ela também aprende com as conversas: você aprova antes de valer.</p>
        </div>
      </div>
      <div className="inline-flex w-fit rounded-2xl border border-zinc-200 bg-zinc-50 p-1" role="tablist">
        {(
          [
            ["skills", "Habilidades", base.data?.skills.length],
            ["base", "Conhecimento", base.data?.conhecimento.length],
            ["memorias", "O que aprendeu", sugeridas || undefined],
          ] as const
        ).map(([v, n, q]) => (
          <button key={v} type="button" role="tab" aria-selected={aba === v} onClick={() => (setAba(v), setMsg(null))} className={cn("flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-medium transition", aba === v ? "bg-white shadow-sm" : "text-zinc-600")}>
            {n}
            {q ? <span className={cn("rounded-full px-1.5 text-xs", v === "memorias" ? "bg-amber-100 text-amber-800" : "bg-zinc-200 text-zinc-700")}>{q}</span> : null}
          </button>
        ))}
      </div>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {base.isLoading && (
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="esqueleto h-16" />
          ))}
        </div>
      )}
      {base.data && aba === "skills" && <Habilidades base={base.data} alvoPadrao={alvoPadrao} aoMudar={atualizar} aoErro={falhou} aoOk={(t) => setMsg({ tipo: "ok", texto: t })} />}
      {base.data && aba === "base" && <Conhecimento docs={base.data.conhecimento} aoMudar={atualizar} aoErro={falhou} aoOk={(t) => setMsg({ tipo: "ok", texto: t })} />}
      {base.data && aba === "memorias" && <Memorias memorias={base.data.memorias} aoMudar={atualizar} aoErro={falhou} />}
    </Cartao>
  );
}

function Habilidades({ base, alvoPadrao, aoMudar, aoErro, aoOk }: { base: Base; alvoPadrao: string; aoMudar: () => void; aoErro: (e: unknown) => void; aoOk: (t: string) => void }) {
  const [edit, setEdit] = useState<Partial<Skill> | null>(null);
  const [verGlobal, setVerGlobal] = useState<string | null>(null);
  const arq = useRef<HTMLInputElement>(null);
  const salvar = useMutation({
    mutationFn: (s: Partial<Skill>) => (s.id ? api("PUT", `/v1/ia/skills/${s.id}`, { nome: s.nome, descricao: s.descricao ?? "", conteudo: s.conteudo, alvo: s.alvo, ativa: s.ativa ?? true }) : api("POST", "/v1/ia/skills", { nome: s.nome, descricao: s.descricao ?? "", conteudo: s.conteudo, alvo: s.alvo ?? alvoPadrao })),
    onSuccess: () => (setEdit(null), aoMudar(), aoOk("Habilidade salva. O Sócio já usa a partir da próxima mensagem.")),
    onError: aoErro,
  });
  const ligar = useMutation({ mutationFn: (s: Skill) => api("PUT", `/v1/ia/skills/${s.id}`, { ...s, ativa: !s.ativa }), onSuccess: aoMudar, onError: aoErro });
  const apagar = useMutation({ mutationFn: (id: string) => api("DELETE", `/v1/ia/skills/${id}`), onSuccess: aoMudar, onError: aoErro });
  const importar = useMutation({
    mutationFn: async (fs: FileList) => api<{ ids: string[] }>("POST", "/v1/ia/skills/importar", { alvo: alvoPadrao, arquivos: await Promise.all([...fs].map(async (f) => ({ nome: f.name, conteudo: await f.text() }))) }),
    onSuccess: (r) => (aoMudar(), aoOk(`${r.ids.length} habilidade(s) importada(s).`)),
    onError: aoErro,
  });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-zinc-500">Cada habilidade é um texto (Markdown) com regras e jeito de atender: política de troca, tom de voz, como vender um serviço, o que nunca falar. Você pode escrever aqui ou subir arquivos .md.</p>
      <div className="flex flex-wrap gap-2">
        <Botao onClick={() => setEdit({ alvo: alvoPadrao as Skill["alvo"], nome: "", conteudo: "" })}>
          <Pencil className="size-4" aria-hidden /> Escrever habilidade
        </Botao>
        <Botao variante="secundario" carregando={importar.isPending} onClick={() => arq.current?.click()}>
          <Upload className="size-4" aria-hidden /> Subir arquivos .md
        </Botao>
        <input ref={arq} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" multiple hidden onChange={(e) => e.target.files?.length && importar.mutate(e.target.files)} />
      </div>
      {edit && (
        <div className="entrar flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
          <input className={campo} placeholder="Nome (ex.: Política de trocas)" value={edit.nome ?? ""} onChange={(e) => setEdit({ ...edit, nome: e.target.value })} aria-label="Nome da habilidade" />
          <input className={campo} placeholder="Para que serve (uma frase)" value={edit.descricao ?? ""} onChange={(e) => setEdit({ ...edit, descricao: e.target.value })} aria-label="Descrição" />
          <textarea className={cn(campo, "min-h-48 font-mono text-sm")} placeholder={"- Troca em até 30 dias com etiqueta e nota.\n- Peça a foto do produto antes de aceitar a troca.\n- Nunca prometa reembolso: chame alguém da loja."} value={edit.conteudo ?? ""} onChange={(e) => setEdit({ ...edit, conteudo: e.target.value })} aria-label="Conteúdo em Markdown" />
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-zinc-500">Vale para:</span>
            {(["atendente", "assistente", "ambos"] as const).map((a) => (
              <button key={a} type="button" onClick={() => setEdit({ ...edit, alvo: a })} className={cn("h-9 rounded-full border px-3 text-sm", (edit.alvo ?? alvoPadrao) === a ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}>
                {ALVO[a]}
              </button>
            ))}
            <div className="ml-auto flex gap-2">
              <Botao variante="fantasma" onClick={() => setEdit(null)}>Cancelar</Botao>
              <Botao disabled={(edit.nome ?? "").trim().length < 2 || (edit.conteudo ?? "").trim().length < 5} carregando={salvar.isPending} onClick={() => salvar.mutate(edit)}>Salvar</Botao>
            </div>
          </div>
        </div>
      )}
      {base.skills.map((s) => (
        <div key={s.id} className={cn("flex items-start gap-3 rounded-2xl border bg-white p-4 transition", s.ativa ? "border-zinc-200" : "border-dashed border-zinc-200 opacity-60")}>
          <Sparkles className="mt-0.5 size-5 shrink-0 text-zinc-400" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{s.nome}</span>
              <Selo>{ALVO[s.alvo]}</Selo>
              {s.origem.startsWith("arquivo:") && <span className="text-xs text-zinc-500">{s.origem.slice(8)}</span>}
            </div>
            <p className="line-clamp-2 text-sm text-zinc-500">{s.descricao || s.conteudo.slice(0, 160)}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={() => ligar.mutate(s)} className="h-9 rounded-full border border-zinc-200 px-3 text-xs font-medium">{s.ativa ? "Ligada" : "Desligada"}</button>
            <button type="button" aria-label={`Editar ${s.nome}`} onClick={() => setEdit(s)} className="grid size-9 place-items-center rounded-full hover:bg-zinc-100"><Pencil className="size-4 text-zinc-500" /></button>
            <button type="button" aria-label={`Apagar ${s.nome}`} onClick={() => window.confirm(`Apagar a habilidade "${s.nome}"?`) && apagar.mutate(s.id)} className="grid size-9 place-items-center rounded-full hover:bg-zinc-100"><Trash2 className="size-4 text-zinc-500" /></button>
          </div>
        </div>
      ))}
      <div className="mt-2 text-xs font-bold uppercase tracking-wide text-zinc-400">Padrão do Gesthor (sempre ligadas)</div>
      {base.globais.map((g) => (
        <div key={g.nome} className="rounded-2xl border border-zinc-100 bg-zinc-50 p-4">
          <button type="button" onClick={() => setVerGlobal(verGlobal === g.nome ? null : g.nome)} className="flex w-full items-center gap-2 text-left">
            <span className="font-medium">{g.nome}</span>
            <span className="text-sm text-zinc-500">· {g.descricao}</span>
          </button>
          {verGlobal === g.nome && <pre className="entrar mt-3 whitespace-pre-wrap text-sm text-zinc-600">{g.conteudo}</pre>}
        </div>
      ))}
    </div>
  );
}

function Conhecimento({ docs, aoMudar, aoErro, aoOk }: { docs: Doc[]; aoMudar: () => void; aoErro: (e: unknown) => void; aoOk: (t: string) => void }) {
  const [modo, setModo] = useState<"link" | "texto" | null>(null);
  const [url, setUrl] = useState("");
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [pergunta, setPergunta] = useState("");
  const arq = useRef<HTMLInputElement>(null);
  const somar = (r: { caracteres: number; aviso: string | null; titulo: string }) => (aoMudar(), r.aviso ? aoErro(new ErroApi(422, "pouco", `"${r.titulo}": quase não achei texto. Se for um PDF escaneado, cole o texto em "Escrever".`)) : aoOk(`"${r.titulo}" entrou na base (${r.caracteres.toLocaleString("pt-BR")} letras).`));
  const add = useMutation({
    mutationFn: (corpo: unknown) => api<{ caracteres: number; aviso: string | null; titulo: string }>("POST", "/v1/ia/conhecimento", corpo),
    onSuccess: (r) => (setModo(null), setUrl(""), setTitulo(""), setTexto(""), somar(r)),
    onError: aoErro,
  });
  const subir = useMutation({
    mutationFn: async (fs: FileList) => {
      let ultimo: { caracteres: number; aviso: string | null; titulo: string } | null = null;
      for (const f of [...fs]) ultimo = await api("POST", "/v1/ia/conhecimento", { tipo: "arquivo", nome: f.name, mime: f.type, base64: await paraBase64(f) });
      return ultimo!;
    },
    onSuccess: somar,
    onError: aoErro,
  });
  const ligar = useMutation({ mutationFn: (d: Doc) => api("PATCH", `/v1/ia/conhecimento/${d.id}`, { ativo: !d.ativo }), onSuccess: aoMudar, onError: aoErro });
  const reler = useMutation({ mutationFn: (id: string) => api("POST", `/v1/ia/conhecimento/${id}/atualizar`, {}), onSuccess: () => (aoMudar(), aoOk("Página lida de novo.")), onError: aoErro });
  const apagar = useMutation({ mutationFn: (id: string) => api("DELETE", `/v1/ia/conhecimento/${id}`), onSuccess: aoMudar, onError: aoErro });
  const teste = useMutation({ mutationFn: () => api<{ origem: string; texto: string }[]>("POST", "/v1/ia/conhecimento/buscar", { pergunta }) });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-zinc-500">Dê material para o Sócio consultar: o site da loja, o catálogo em PDF, a tabela de preços ou de frete em Excel, as perguntas frequentes. Ela lê só o trecho que combina com cada pergunta.</p>
      <div className="flex flex-wrap gap-2">
        <Botao variante="secundario" onClick={() => setModo(modo === "link" ? null : "link")}><Link2 className="size-4" aria-hidden /> Link de site</Botao>
        <Botao variante="secundario" carregando={subir.isPending} onClick={() => arq.current?.click()}><Upload className="size-4" aria-hidden /> PDF, Excel ou texto</Botao>
        <Botao variante="secundario" onClick={() => setModo(modo === "texto" ? null : "texto")}><Pencil className="size-4" aria-hidden /> Escrever</Botao>
        <input ref={arq} type="file" accept=".pdf,.xlsx,.csv,.txt,.md,.html,application/pdf" multiple hidden onChange={(e) => e.target.files?.length && subir.mutate(e.target.files)} />
      </div>
      {modo === "link" && (
        <div className="entrar flex flex-wrap gap-2 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
          <input className={cn(campo, "min-w-[260px] flex-1")} placeholder="https://www.sualoja.com.br/trocas" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Endereço do site" autoFocus />
          <Botao disabled={!/^https?:\/\/.+\..+/.test(url.trim())} carregando={add.isPending} onClick={() => add.mutate({ tipo: "link", url: url.trim() })}>Ler a página</Botao>
        </div>
      )}
      {modo === "texto" && (
        <div className="entrar flex flex-col gap-2 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
          <input className={campo} placeholder="Título (ex.: Perguntas frequentes)" value={titulo} onChange={(e) => setTitulo(e.target.value)} aria-label="Título" />
          <textarea className={cn(campo, "min-h-40")} placeholder="Cole ou escreva o texto" value={texto} onChange={(e) => setTexto(e.target.value)} aria-label="Texto" />
          <div className="flex justify-end">
            <Botao disabled={titulo.trim().length < 2 || texto.trim().length < 5} carregando={add.isPending} onClick={() => add.mutate({ tipo: "texto", titulo: titulo.trim(), texto: texto.trim() })}>Guardar</Botao>
          </div>
        </div>
      )}
      {docs.map((d) => {
        const I = ICONE_DOC[d.tipo] ?? FileText;
        return (
          <div key={d.id} className={cn("flex items-start gap-3 rounded-2xl border bg-white p-4", d.ativo ? "border-zinc-200" : "border-dashed border-zinc-200 opacity-60")}>
            <I className="mt-0.5 size-5 shrink-0 text-zinc-400" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">{d.titulo}</div>
              <div className="truncate text-xs text-zinc-500">{/^https?:/.test(d.origem) ? d.origem : d.tipo} · {d.caracteres.toLocaleString("pt-BR")} letras</div>
              {d.erro ? <p className="mt-1 text-sm text-amber-700">{d.erro}</p> : <p className="mt-1 line-clamp-2 text-sm text-zinc-500">{d.trecho}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={() => ligar.mutate(d)} className="h-9 rounded-full border border-zinc-200 px-3 text-xs font-medium">{d.ativo ? "Usando" : "Pausado"}</button>
              {/^https?:/.test(d.origem) && <button type="button" aria-label="Ler de novo" onClick={() => reler.mutate(d.id)} className="grid size-9 place-items-center rounded-full hover:bg-zinc-100"><RefreshCw className={cn("size-4 text-zinc-500", reler.isPending && reler.variables === d.id && "animate-spin")} /></button>}
              <button type="button" aria-label={`Apagar ${d.titulo}`} onClick={() => window.confirm(`Tirar "${d.titulo}" da base?`) && apagar.mutate(d.id)} className="grid size-9 place-items-center rounded-full hover:bg-zinc-100"><Trash2 className="size-4 text-zinc-500" /></button>
            </div>
          </div>
        );
      })}
      {!docs.length && <div className="rounded-2xl border border-dashed border-zinc-200 p-8 text-center text-zinc-500">Nada na base ainda. Comece pelo link do seu site ou pela tabela de preços.</div>}
      {docs.length > 0 && (
        <div className="rounded-2xl bg-zinc-50 p-4">
          <div className="mb-2 text-sm font-semibold">Testar a busca</div>
          <div className="flex gap-2">
            <input className={cn(campo, "flex-1")} placeholder="Ex.: vocês entregam no Setor Bueno?" value={pergunta} onChange={(e) => setPergunta(e.target.value)} aria-label="Pergunta de teste" onKeyDown={(e) => e.key === "Enter" && pergunta.trim().length > 2 && teste.mutate()} />
            <Botao variante="secundario" disabled={pergunta.trim().length < 3} carregando={teste.isPending} onClick={() => teste.mutate()}>Ver o que o Sócio leria</Botao>
          </div>
          {teste.data && (
            <div className="entrar mt-3 flex flex-col gap-2">
              {teste.data.length ? teste.data.map((t, i) => <div key={i} className="rounded-xl bg-white p-3 text-sm"><div className="mb-1 text-xs font-semibold text-zinc-500">{t.origem}</div><div className="line-clamp-4 whitespace-pre-wrap">{t.texto}</div></div>) : <p className="text-sm text-zinc-500">Nada na base fala disso. O Sócio vai dizer que confirma com a loja.</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Memorias({ memorias, aoMudar, aoErro }: { memorias: Memoria[]; aoMudar: () => void; aoErro: (e: unknown) => void }) {
  const [nova, setNova] = useState("");
  const [escopo, setEscopo] = useState<"empresa" | "usuario">("empresa");
  const [editando, setEditando] = useState<{ id: string; texto: string } | null>(null);
  const mudar = useMutation({ mutationFn: (v: { id: string; status?: string; texto?: string }) => api("PATCH", `/v1/ia/memorias/${v.id}`, { ...(v.status ? { status: v.status } : {}), ...(v.texto ? { texto: v.texto } : {}) }), onSuccess: () => (setEditando(null), aoMudar()), onError: aoErro });
  const apagar = useMutation({ mutationFn: (id: string) => api("DELETE", `/v1/ia/memorias/${id}`), onSuccess: aoMudar, onError: aoErro });
  const criar = useMutation({ mutationFn: () => api("POST", "/v1/ia/memorias", { texto: nova.trim(), escopo }), onSuccess: () => (setNova(""), aoMudar()), onError: aoErro });
  const sug = memorias.filter((m) => m.status === "sugerida");
  const emp = memorias.filter((m) => m.status === "confirmada" && m.escopo === "empresa");
  const minhas = memorias.filter((m) => m.status === "confirmada" && m.escopo === "usuario");
  const Linha = ({ m }: { m: Memoria }) => (
    <div className="flex items-start gap-3 rounded-2xl border border-zinc-200 bg-white p-3.5">
      {editando?.id === m.id ? (
        <input className={cn(campo, "flex-1")} value={editando.texto} onChange={(e) => setEditando({ id: m.id, texto: e.target.value })} autoFocus aria-label="Texto da memória" onKeyDown={(e) => e.key === "Enter" && mudar.mutate({ id: m.id, texto: editando.texto })} />
      ) : (
        <div className="min-w-0 flex-1 text-[15px]">
          {m.texto}
          <div className="text-xs text-zinc-400">{m.origem === "conversa" ? "aprendido numa conversa com cliente" : m.origem === "assistente" ? "ensinado no chat do Sócio" : "escrito aqui"}</div>
        </div>
      )}
      <div className="flex shrink-0 gap-1">
        {m.status === "sugerida" && (
          <button type="button" onClick={() => mudar.mutate({ id: m.id, status: "confirmada" })} className="flex h-9 items-center gap-1 rounded-full bg-zinc-900 px-3 text-xs font-medium text-white"><Check className="size-3.5" /> Aprovar</button>
        )}
        {editando?.id === m.id ? (
          <button type="button" onClick={() => mudar.mutate({ id: m.id, texto: editando.texto })} className="h-9 rounded-full border border-zinc-200 px-3 text-xs">Salvar</button>
        ) : (
          <button type="button" aria-label="Corrigir" onClick={() => setEditando({ id: m.id, texto: m.texto })} className="grid size-9 place-items-center rounded-full hover:bg-zinc-100"><Pencil className="size-4 text-zinc-500" /></button>
        )}
        <button type="button" aria-label={m.status === "sugerida" ? "Recusar" : "Esquecer"} onClick={() => (m.status === "sugerida" ? mudar.mutate({ id: m.id, status: "recusada" }) : apagar.mutate(m.id))} className="grid size-9 place-items-center rounded-full hover:bg-zinc-100"><X className="size-4 text-zinc-500" /></button>
      </div>
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2 rounded-2xl bg-zinc-50 p-3">
        <input className={cn(campo, "min-w-[240px] flex-1")} placeholder="Ensine algo: ex. Entrega grátis acima de R$ 150 no centro" value={nova} onChange={(e) => setNova(e.target.value)} aria-label="Nova memória" onKeyDown={(e) => e.key === "Enter" && nova.trim().length > 2 && criar.mutate()} />
        <select className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm" value={escopo} onChange={(e) => setEscopo(e.target.value as "empresa" | "usuario")} aria-label="Vale para">
          <option value="empresa">Vale para a empresa</option>
          <option value="usuario">Só para mim</option>
        </select>
        <Botao disabled={nova.trim().length < 3} carregando={criar.isPending} onClick={() => criar.mutate()}>Ensinar</Botao>
      </div>
      {sug.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-amber-800">Para aprovar ({sug.length}): a IA aprendeu com as respostas da equipe</h3>
          {sug.map((m) => <Linha key={m.id} m={m} />)}
        </section>
      )}
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Da empresa ({emp.length})</h3>
        {emp.map((m) => <Linha key={m.id} m={m} />)}
        {!emp.length && <p className="text-sm text-zinc-500">Quando alguém da loja responder um cliente, o Sócio sugere aqui o que aprendeu. No chat do Sócio, diga "lembra que..." para ensinar na hora.</p>}
      </section>
      {minhas.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Só suas ({minhas.length})</h3>
          {minhas.map((m) => <Linha key={m.id} m={m} />)}
        </section>
      )}
    </div>
  );
}

/**
 * Autonomia do Sócio (spec 99 §5): ligado, ele faz sozinho o que é pequeno e reversível (lançar na mesa, remarcar, cadastro,
 * mudar etapa do pedido); dinheiro, nota fiscal, estoque e cancelar continuam pedindo "sim". Só o dono muda.
 */
export function AutonomiaSocio() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["ia-autonomia"], queryFn: () => api<{ pequenas: boolean; pode_mudar: boolean }>("GET", "/v1/ia/autonomia") });
  const mudar = useMutation({ mutationFn: (pequenas: boolean) => api("PUT", "/v1/ia/autonomia", { pequenas }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["ia-autonomia"] }) });
  if (!q.data) return null;
  return (
    <Cartao className="flex flex-col gap-3 p-6">
      <label className="flex items-start justify-between gap-4">
        <span>
          <span className="block text-lg font-semibold">O Sócio faz sozinho as coisas pequenas</span>
          <span className="block text-[15px] text-zinc-500">Lançar na mesa, remarcar horário, cadastrar cliente, mudar a etapa do pedido ou da OS. Dinheiro, nota fiscal, estoque e cancelamentos continuam pedindo o seu "sim".</span>
        </span>
        <input type="checkbox" className="mt-1 size-6 shrink-0" checked={q.data.pequenas} disabled={!q.data.pode_mudar || mudar.isPending} onChange={(e) => mudar.mutate(e.target.checked)} aria-label="O Sócio faz sozinho as coisas pequenas" />
      </label>
      {!q.data.pode_mudar && <p className="text-sm text-zinc-500">Só o dono da empresa muda isso.</p>}
    </Cartao>
  );
}
