/**
 * Ficha do cliente (spec 78): prontuário na clínica, ficha da cliente no salão. Linha do tempo das visitas da agenda e
 * dos registros (imutáveis: corrigir é escrever outro), anexos (exame, laudo, foto de antes e depois), alertas e
 * preferências. Quem não tem a tela "Fichas de clientes" (a recepção) vê só as visitas e os pagamentos.
 */
import { diaBrDe, horaBrDe } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, FileText, ImagePlus, Printer, Search, Stethoscope } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { AcessoAreaCliente } from "../ui/AcessoAreaCliente";
import { useCaminho } from "../app";
import { Aviso, Botao, Selo, Titulo, cn } from "../ui/base";
import { FotoPessoa } from "../ui/CampoFoto";
import { reais } from "../ui/numeros";
import { reduzirImagem } from "./fotos";
import { TextoComVoz } from "../ui/Microfone";

type Modelo = "saude" | "beleza" | null;
const TEXTOS = {
  saude: { tela: "Prontuários", ficha: "Prontuário", pessoa: "Paciente", registro: "Evolução", novo: "Nova evolução", anexos: "Exames e laudos", alertas: "Alergias e alertas", prefs: "Observações e preferências", placeholder: "Queixa, exame clínico, procedimento realizado, conduta e retorno." },
  beleza: { tela: "Fichas de clientes", ficha: "Ficha da cliente", pessoa: "Cliente", registro: "O que foi feito", novo: "Registrar atendimento", anexos: "Fotos e referências", alertas: "Alergias e cuidados", prefs: "Preferências", placeholder: "Serviço, produtos e fórmula usados (ex.: coloração 7.1 + 20 vol), tempo de pausa, como ficou e o que fazer na próxima." },
} as const;
const textos = (m: Modelo) => TEXTOS[m ?? "saude"];

interface ItemLista { id: string; nome: string; telefone: string | null; visitas: number; ultima: number | null; proxima: number | null; tem_alerta: boolean }
interface Visita { id: string; inicio: number; fim: number; status: string; titulo: string; via: string; profissional: string | null; valor_pago: number | null }
interface Registro { id: string; agendamento_id: string | null; profissional: string | null; autor: string; tipo: string; titulo: string | null; texto: string; momento: number; substitui_id: string | null }
interface Anexo { id: string; registro_id: string | null; nome: string; mime: string; legenda: string | null; momento: number }
interface Ficha { cliente: { id: string; nome: string; documento: string | null; telefone: string | null; email: string | null }; visitas: Visita[]; pode_ler: boolean; ficha: { alertas: string; preferencias: string } | null; registros: Registro[] | null; anexos: Anexo[] | null }

const data = (ms: number) => diaBrDe(ms).split("-").reverse().join("/");

/** Foto anexada aparece em miniatura (antes e depois do salão, foto clínica); o conteúdo só vem para quem lê a ficha. */
function Miniatura({ id, nome }: { id: string; nome: string }) {
  const q = useQuery({ queryKey: ["ficha-anexo", id], queryFn: () => api<{ conteudo: string }>("GET", `/v1/fichas/anexos/${id}`), staleTime: Infinity });
  return q.data ? <img src={q.data.conteudo} alt={nome} className="aspect-[4/3] w-full bg-zinc-100 object-cover" /> : <span className="block aspect-[4/3] w-full animate-pulse bg-zinc-100" />;
}
const quando = (ms: number) => `${data(ms)} · ${horaBrDe(ms)}`;
const STATUS: Record<string, string> = { marcado: "marcado", confirmado: "confirmado", em_atendimento: "em atendimento", concluido: "concluído", faltou: "faltou", cancelado: "cancelado" };
const params = () => new URLSearchParams(location.hash.split("?")[1] ?? "");

export function FichasTela() {
  useCaminho();
  const p = params();
  const [sel, setSel] = useState<string | null>(p.get("c"));
  const agendamento = p.get("ag");
  useEffect(() => {
    setSel(params().get("c"));
  }, [location.hash]); // eslint-disable-line react-hooks/exhaustive-deps
  const cfg = useQuery({ queryKey: ["agenda-config"], queryFn: () => api<{ ficha_modelo: Modelo }>("GET", "/v1/agenda/config") });
  const t = textos(cfg.data?.ficha_modelo ?? null);
  const [q, setQ] = useState("");
  const lista = useQuery({ queryKey: ["fichas", q], queryFn: () => api<ItemLista[]>("GET", `/v1/fichas?q=${encodeURIComponent(q)}`) });
  const abrir = (id: string) => (location.hash = `#/fichas?c=${id}`);
  return (
    <>
      <Titulo titulo={t.tela} descricao={`Histórico de visitas, ${t.registro.toLowerCase()}, ${t.anexos.toLowerCase()} e ${t.alertas.toLowerCase()} de cada ${t.pessoa.toLowerCase()}.`} />
      <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
        <div className={cn("flex flex-col gap-3", sel && "hidden lg:flex")}>
          <label className="flex h-12 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4">
            <Search className="size-4 text-zinc-400" aria-hidden />
            <input aria-label={`Buscar ${t.pessoa.toLowerCase()}`} placeholder={`Buscar ${t.pessoa.toLowerCase()} pelo nome ou telefone`} value={q} onChange={(e) => setQ(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none" />
          </label>
          <div className="flex flex-col gap-2">
            {(lista.data ?? []).map((c) => (
              <button key={c.id} type="button" onClick={() => abrir(c.id)} className={cn("flex items-center gap-3 rounded-2xl border bg-white px-4 py-3 text-left transition hover:border-zinc-300", sel === c.id ? "border-zinc-900" : "border-zinc-200")}>
                <FotoPessoa tipo="cliente" id={c.id} className="size-11" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 font-medium">
                    <span className="truncate">{c.nome}</span>
                    {c.tem_alerta && <AlertTriangle className="size-4 shrink-0 text-amber-600" aria-label="Tem alerta" />}
                  </span>
                  <span className="block truncate text-xs text-zinc-500">
                    {c.visitas} {c.visitas === 1 ? "visita" : "visitas"}
                    {c.ultima ? ` · última ${data(c.ultima)}` : ""}
                    {c.proxima ? ` · próxima ${quando(c.proxima)}` : ""}
                  </span>
                </span>
              </button>
            ))}
            {lista.isSuccess && !lista.data.length && <p className="rounded-2xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500">Ninguém com visita ainda. A ficha nasce no primeiro atendimento da agenda.</p>}
          </div>
        </div>
        <div className={cn(!sel && "hidden lg:block")}>
          {sel ? <FichaCliente key={sel} id={sel} agendamento={agendamento} modelo={cfg.data?.ficha_modelo ?? null} /> : <p className="rounded-3xl border border-dashed border-zinc-300 p-10 text-center text-zinc-500">Escolha um {t.pessoa.toLowerCase()} na lista.</p>}
        </div>
      </div>
    </>
  );
}

function FichaCliente({ id, agendamento, modelo }: { id: string; agendamento: string | null; modelo: Modelo }) {
  const qc = useQueryClient();
  const t = textos(modelo);
  const f = useQuery({ queryKey: ["ficha", id], queryFn: () => api<Ficha>("GET", `/v1/fichas/${id}`) });
  const [aba, setAba] = useState<"tempo" | "anexos" | "alertas">("tempo");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [texto, setTexto] = useState("");
  const [corrige, setCorrige] = useState<Registro | null>(null);
  const [alertas, setAlertas] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<string | null>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const atualizar = () => void qc.invalidateQueries({ queryKey: ["ficha", id] });
  const erro = (e: unknown) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu certo." });
  const d = f.data;
  const emAtendimento = d?.visitas.find((v) => v.id === agendamento && ["em_atendimento", "confirmado", "marcado"].includes(v.status)) ?? null;
  const ag = useQuery({ queryKey: ["agendamento", agendamento], queryFn: () => api<{ servico: { descricao: string; preco: number } | null }>("GET", `/v1/agenda/${agendamento}`), enabled: !!emAtendimento });
  const registrar = useMutation({
    mutationFn: () => api("POST", `/v1/fichas/${id}/registros`, { texto, ...(corrige ? { substitui_id: corrige.id } : emAtendimento ? { agendamento_id: emAtendimento.id } : {}) }),
    onSuccess: () => (setTexto(""), setCorrige(null), setMsg({ tipo: "ok", texto: "Registro salvo. Ele não pode mais ser alterado; para corrigir, escreva uma correção." }), atualizar()),
    onError: erro,
  });
  const salvarFicha = useMutation({ mutationFn: () => api("PUT", `/v1/fichas/${id}`, { ...(alertas !== null ? { alertas } : {}), ...(prefs !== null ? { preferencias: prefs } : {}) }), onSuccess: () => (setMsg({ tipo: "ok", texto: "Ficha salva." }), setAlertas(null), setPrefs(null), atualizar()), onError: erro });
  const anexar = useMutation({
    mutationFn: async (fl: File) => {
      const conteudo = fl.type === "application/pdf" ? await new Promise<string>((ok, falha) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = falha; r.readAsDataURL(fl); }) : await reduzirImagem(fl, 1600, 0.85);
      return api("POST", `/v1/fichas/${id}/anexos`, { nome: fl.name, conteudo });
    },
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Anexo salvo na ficha." }), atualizar()),
    onError: erro,
  });
  // comanda (spec 82 B): serviços extras e produtos somam ao serviço marcado e entram na mesma venda
  const [extras, setExtras] = useState<{ id: string; descricao: string; preco: number }[]>([]);
  const [busca, setBusca] = useState("");
  const catalogo = useQuery({ queryKey: ["agenda-catalogo", busca], queryFn: () => api<{ id: string; descricao: string; preco: number }[]>("GET", `/v1/comanda/catalogo?q=${encodeURIComponent(busca)}`), enabled: busca.trim().length >= 2 });
  const totalComanda = (ag.data?.servico?.preco ?? 0) + extras.reduce((t, x) => t + x.preco, 0);
  const concluir = useMutation({
    mutationFn: (forma: string) => api("POST", `/v1/agenda/${agendamento}/concluir`, { ...(totalComanda ? { pagamentos: [{ forma, valor: totalComanda }] } : {}), extras: extras.map((x) => ({ produto_id: x.id })) }),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Atendimento concluído e cobrado. A venda está em Vendas (a NFS-e sai de lá)." }), atualizar(), void qc.invalidateQueries({ queryKey: ["agenda"] })),
    onError: erro,
  });
  const verAnexo = async (x: Anexo) => {
    const r = await api<{ conteudo: string; mime: string }>("GET", `/v1/fichas/anexos/${x.id}`);
    const b = await (await fetch(r.conteudo)).blob();
    window.open(URL.createObjectURL(b), "_blank");
  };
  const imprimir = () => {
    if (!d) return;
    const esc = (s: string) => s.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[ch]!);
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(`<html><head><title>${t.ficha} · ${esc(d.cliente.nome)}</title><style>body{font-family:Arial,sans-serif;padding:32px;color:#111}h1{font-size:22px}h2{font-size:15px;margin-top:24px;border-bottom:1px solid #ddd;padding-bottom:4px}p,li{font-size:13px;line-height:1.5}small{color:#666}</style></head><body>
      <h1>${t.ficha}: ${esc(d.cliente.nome)}</h1><p>${esc(d.cliente.telefone ?? "")} ${esc(d.cliente.email ?? "")} ${esc(d.cliente.documento ?? "")}</p>
      <h2>${t.alertas}</h2><p>${esc(d.ficha?.alertas || "Nenhum")}</p><h2>${t.prefs}</h2><p>${esc(d.ficha?.preferencias || "Nenhuma")}</p>
      <h2>${t.registro}</h2>${(d.registros ?? []).map((r) => `<p><small>${quando(r.momento)} · ${esc(r.autor)}${r.tipo === "correcao" ? " · correção" : ""}</small><br>${esc(r.texto).replace(/\n/g, "<br>")}</p>`).join("")}
      <h2>Visitas</h2><ul>${d.visitas.map((v) => `<li>${quando(v.inicio)} · ${esc(v.titulo)} · ${esc(v.profissional ?? "")} · ${STATUS[v.status] ?? v.status}</li>`).join("")}</ul>
      <p><small>Emitido em ${quando(Date.now())}. Documento com dados pessoais: guarde com sigilo.</small></p></body></html>`);
    w.document.close();
    w.print();
  };
  if (!d) return null;
  // linha do tempo: visitas e registros juntos, do mais novo para o mais antigo
  const tempo = [...d.visitas.map((v) => ({ tipo: "visita" as const, momento: v.inicio, v })), ...(d.registros ?? []).map((r) => ({ tipo: "registro" as const, momento: r.momento, r }))].sort((a, b) => b.momento - a.momento);
  const al = alertas ?? d.ficha?.alertas ?? "";
  const pr = prefs ?? d.ficha?.preferencias ?? "";
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-4 rounded-3xl border border-zinc-200 bg-white p-5">
        <FotoPessoa tipo="cliente" id={d.cliente.id} className="size-16" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500">{t.ficha}</div>
          <div className="truncate text-xl font-bold">{d.cliente.nome}</div>
          <div className="text-sm text-zinc-500">{[d.cliente.telefone, d.cliente.email].filter(Boolean).join(" · ") || "Sem contato"} · {d.visitas.length} {d.visitas.length === 1 ? "visita" : "visitas"}</div>
        </div>
        {d.pode_ler && (
          <Botao variante="secundario" onClick={imprimir}>
            <Printer className="size-4" aria-hidden /> Imprimir ou PDF
          </Botao>
        )}
      </div>
      <AcessoAreaCliente clienteId={d.cliente.id} telefone={d.cliente.telefone} />
      {d.pode_ler && d.ficha?.alertas && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-amber-900">
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div><div className="font-semibold">{t.alertas}</div><div className="whitespace-pre-line text-sm">{d.ficha.alertas}</div></div>
        </div>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {emAtendimento && (
        <div className="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
          <div className="flex items-center gap-2 font-semibold text-emerald-900"><Stethoscope className="size-5" aria-hidden /> Atendimento de hoje · {emAtendimento.titulo} · {quando(emAtendimento.inicio)}</div>
          <div className="text-sm text-emerald-900">Escreva o registro abaixo. No fim, conclua e cobre a comanda.</div>
          <div className="flex flex-col gap-2 rounded-xl bg-white p-3 text-sm">
            {ag.data?.servico && (
              <div className="flex justify-between"><span>{ag.data.servico.descricao}</span><span className="tabular-nums">{reais(ag.data.servico.preco)}</span></div>
            )}
            {extras.map((x, n) => (
              <div key={n} className="flex justify-between">
                <span>{x.descricao}</span>
                <span className="flex items-center gap-2 tabular-nums">{reais(x.preco)}<button type="button" aria-label={`Tirar ${x.descricao}`} className="text-zinc-400 hover:text-red-600" onClick={() => setExtras(extras.filter((_, k) => k !== n))}>×</button></span>
              </div>
            ))}
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Somar serviço ou produto (ex.: escova, pomada)" className="h-10 rounded-lg border border-zinc-200 px-3" aria-label="Somar à comanda" />
            {busca.trim().length >= 2 && (catalogo.data ?? []).map((p) => (
              <button key={p.id} type="button" className="flex justify-between rounded-lg px-2 py-1 text-left hover:bg-zinc-50" onClick={() => (setExtras([...extras, p]), setBusca(""))}><span>{p.descricao}</span><span className="tabular-nums">{reais(p.preco)}</span></button>
            ))}
            <div className="flex justify-between border-t border-zinc-100 pt-2 font-semibold"><span>Total da comanda</span><span className="tabular-nums">{reais(totalComanda)}</span></div>
          </div>
          <div className="flex flex-wrap gap-2">
            {[["pix", "Pix"], ["cartao_credito", "Crédito"], ["cartao_debito", "Débito"], ["dinheiro", "Dinheiro"]].map(([v, n]) => (
              <button key={v} type="button" disabled={concluir.isPending} onClick={() => concluir.mutate(v!)} className="h-10 rounded-xl bg-emerald-700 px-4 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-50">
                Concluir e cobrar no {n}
              </button>
            ))}
          </div>
        </div>
      )}
      {!d.pode_ler && <Aviso tipo="info">Seu perfil vê as visitas e os pagamentos. O registro, os anexos e os alertas são do profissional.</Aviso>}
      <div className="flex gap-1 rounded-2xl bg-zinc-100 p-1" role="tablist">
        {([["tempo", "Linha do tempo"], ...(d.pode_ler ? [["anexos", `${t.anexos} (${d.anexos?.length ?? 0})`], ["alertas", t.alertas]] : [])] as [typeof aba, string][]).map(([k, n]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} onClick={() => setAba(k)} className={cn("h-10 flex-1 rounded-xl text-sm font-medium transition", aba === k ? "bg-white shadow-sm" : "text-zinc-600 hover:text-zinc-900")}>{n}</button>
        ))}
      </div>
      {aba === "tempo" && (
        <div className="flex flex-col gap-4">
          {d.pode_ler && (
            <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5">
              <label htmlFor="registro" className="text-sm font-semibold">{corrige ? `Correção do registro de ${quando(corrige.momento)}` : emAtendimento ? `${t.registro} deste atendimento` : t.novo}</label>
              <TextoComVoz id="registro" rows={5} valor={texto} aoMudar={setTexto} placeholder={t.placeholder} className="rounded-xl border border-zinc-200 p-3 text-[15px] outline-none focus:border-zinc-400" />
              <div className="flex flex-wrap gap-2">
                <Botao disabled={texto.trim().length < 3} carregando={registrar.isPending} onClick={() => registrar.mutate()}>Salvar registro</Botao>
                {corrige && <Botao variante="secundario" onClick={() => setCorrige(null)}>Cancelar correção</Botao>}
                <span className="self-center text-xs text-zinc-500">Depois de salvo, não se altera nem se apaga.</span>
              </div>
            </div>
          )}
          {tempo.map((x) =>
            x.tipo === "visita" ? (
              <div key={`v${x.v.id}`} className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3">
                <CalendarDays className="size-5 shrink-0 text-zinc-400" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{x.v.titulo}</div>
                  <div className="text-sm text-zinc-500">{quando(x.v.inicio)}{x.v.profissional ? ` · ${x.v.profissional}` : ""}{x.v.via === "link" ? " · marcado pelo link" : ""}</div>
                </div>
                {x.v.valor_pago ? <span className="text-sm font-semibold tabular-nums">{reais(x.v.valor_pago)}</span> : null}
                <Selo tom={x.v.status === "concluido" ? "marca" : x.v.status === "faltou" || x.v.status === "cancelado" ? "alerta" : "neutro"}>{STATUS[x.v.status] ?? x.v.status}</Selo>
              </div>
            ) : (
              <div key={`r${x.r.id}`} className={cn("rounded-2xl border bg-white p-4", x.r.tipo === "correcao" ? "border-amber-200" : "border-zinc-200")}>
                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                  <FileText className="size-4" aria-hidden /> {quando(x.r.momento)} · {x.r.autor}{x.r.tipo === "correcao" ? " · correção" : x.r.tipo === "atendimento" ? ` · ${t.registro.toLowerCase()}` : " · anotação"}
                  <button type="button" onClick={() => (setCorrige(x.r), setTexto(""), window.scrollTo({ top: 0, behavior: "smooth" }))} className="ml-auto text-xs font-medium text-zinc-600 underline-offset-2 hover:underline">Corrigir</button>
                </div>
                <div className="whitespace-pre-line text-[15px]">{x.r.texto}</div>
              </div>
            ),
          )}
          {!tempo.length && <p className="rounded-2xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500">Sem visitas nem registros ainda.</p>}
        </div>
      )}
      {aba === "anexos" && d.anexos && (
        <div className="flex flex-col gap-3">
          <div>
            <Botao variante="secundario" carregando={anexar.isPending} onClick={() => arquivo.current?.click()}><ImagePlus className="size-4" aria-hidden /> Anexar imagem ou PDF</Botao>
            <input ref={arquivo} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => (e.target.files?.[0] && anexar.mutate(e.target.files[0]), (e.target.value = ""))} />
          </div>
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {d.anexos.map((x) => (
              <button key={x.id} type="button" onClick={() => void verAnexo(x)} className="flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-left hover:border-zinc-300">
                {x.mime.startsWith("image/") && <Miniatura id={x.id} nome={x.nome} />}
                <span className="flex items-center gap-3 px-4 py-3">
                  <FileText className="size-5 shrink-0 text-zinc-400" aria-hidden />
                  <span className="min-w-0"><span className="block truncate font-medium">{x.nome}</span><span className="text-xs text-zinc-500">{data(x.momento)} · {x.mime === "application/pdf" ? "PDF" : "Imagem"}</span></span>
                </span>
              </button>
            ))}
            {!d.anexos.length && <p className="text-sm text-zinc-500">Nada anexado ainda.</p>}
          </div>
        </div>
      )}
      {aba === "alertas" && d.ficha && (
        <div className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-5">
          <label className="flex flex-col gap-1.5 text-sm font-semibold">{t.alertas}<textarea rows={3} value={al} onChange={(e) => setAlertas(e.target.value)} placeholder="Ex.: alergia a dipirona; hipertensa; usa anticoagulante" className="rounded-xl border border-zinc-200 p-3 text-[15px] font-normal outline-none focus:border-zinc-400" /></label>
          <label className="flex flex-col gap-1.5 text-sm font-semibold">{t.prefs}<textarea rows={3} value={pr} onChange={(e) => setPrefs(e.target.value)} placeholder="Ex.: prefere horário da tarde; não gosta de secador quente" className="rounded-xl border border-zinc-200 p-3 text-[15px] font-normal outline-none focus:border-zinc-400" /></label>
          <div><Botao disabled={alertas === null && prefs === null} carregando={salvarFicha.isPending} onClick={() => salvarFicha.mutate()}>Salvar</Botao></div>
        </div>
      )}
    </div>
  );
}
