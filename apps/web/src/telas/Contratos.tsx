import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Copy, Download, FileSignature, FileText, FileUp, Send, Sparkles, Trash2, Wand2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, baixarGet, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { TextoComVoz } from "../ui/Microfone";

/** Contratos (spec 92): subir e assinar, ou montar com o Sócio; mandar, acompanhar, baixar o assinado. */

interface Sig { id?: string; ordem?: number; papel: string; nome: string; documento: string | null; email: string | null; telefone: string | null; tipo?: string; estado?: string; assinado_em?: number | null; motivo?: string | null }
interface Resumo { id: string; titulo: string; fonte: string; estado: string; codigo: string; criado_em: number; concluido_em: number | null; signatarios: { nome: string; papel: string; estado: string }[] }
interface Detalhe extends Omit<Resumo, "signatarios"> { texto: string | null; ficha: unknown; selo: string | null; motivo: string | null; signatarios: Sig[]; eventos: { em: number; tipo: string; texto: string }[]; cadeia_integra: boolean; verificar: string }
interface Alerta { codigo: string; nivel: "bloqueante" | "aviso"; mensagem: string; regra: string; ajustavel: boolean }

const ESTADO: Record<string, { nome: string; tom: "neutro" | "marca" | "alerta" }> = {
  rascunho: { nome: "Rascunho", tom: "neutro" },
  enviado: { nome: "Esperando assinaturas", tom: "alerta" },
  concluido: { nome: "Assinado por todos", tom: "marca" },
  recusado: { nome: "Recusado", tom: "alerta" },
  cancelado: { nome: "Cancelado", tom: "neutro" },
};
const msg = (e: unknown) => (e instanceof ErroApi ? e.message : e ? "Algo deu errado. Tente de novo." : null);
const quando = (ms: number) => new Date(ms).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
const ir = (c: string) => {
  window.location.hash = `#${c}`;
};
const paraBase64 = (f: File) =>
  new Promise<string>((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = erro;
    r.readAsDataURL(f);
  });

export function ContratosTela({ caminho }: { caminho: string }) {
  const c = caminho.split("?")[0]!;
  if (c === "/contratos/modelos" || c.startsWith("/contratos/modelos/")) return <ModelosContrato modelo={c.slice(19) || null} />;
  if (c === "/contratos/novo/socio" || c.startsWith("/contratos/socio/")) return <MontarComSocio contratoId={c.startsWith("/contratos/socio/") ? c.slice(17) : null} />;
  if (c.startsWith("/contratos/") && c.length > 12) return <DetalheContrato id={c.slice(11)} />;
  return <ListaContratos />;
}

function ListaContratos() {
  const lista = useQuery({ queryKey: ["contratos"], queryFn: () => api<Resumo[]>("GET", "/v1/contratos") });
  const [erro, setErro] = useState<string | null>(null);
  const subir = useMutation({
    mutationFn: async (f: File) => api<{ id: string }>("POST", "/v1/contratos", { titulo: f.name.replace(/\.pdf$/i, ""), pdf_base64: await paraBase64(f) }),
    onSuccess: (r) => ir(`/contratos/${r.id}`),
    onError: (e) => setErro(msg(e)),
  });
  return (
    <div className="max-w-5xl">
      <Titulo titulo="Contratos" descricao="Suba um documento, use um modelo pronto do seu ramo ou monte com o Sócio. Quem assina recebe o link no WhatsApp ou e-mail e assina pelo celular." />
      <div className="mb-6 grid gap-4 md:grid-cols-3">
        <label className="group flex cursor-pointer items-start gap-4 rounded-2xl border border-zinc-200 bg-white p-6 transition hover:border-zinc-900">
          <FileUp className="mt-1 size-6 text-zinc-500 group-hover:text-zinc-900" aria-hidden />
          <span>
            <span className="block text-[17px] font-semibold">Já tenho o documento</span>
            <span className="text-[15px] text-zinc-500">Suba o PDF, escolha quem assina e envie.</span>
          </span>
          <input type="file" accept="application/pdf" className="sr-only" data-subir-contrato onChange={(e) => e.target.files?.[0] && subir.mutate(e.target.files[0])} />
        </label>
        <button type="button" onClick={() => ir("/contratos/modelos")} className="group flex items-start gap-4 rounded-2xl border border-zinc-200 bg-white p-6 text-left transition hover:border-zinc-900" data-modelos-contrato>
          <FileText className="mt-1 size-6 text-zinc-500 group-hover:text-zinc-900" aria-hidden />
          <span>
            <span className="block text-[17px] font-semibold">Usar um modelo pronto</span>
            <span className="text-[15px] text-zinc-500">Modelos do seu ramo com a lei certa em cada cláusula. Você só completa os dados.</span>
          </span>
        </button>
        <button type="button" onClick={() => ir("/contratos/novo/socio")} className="group flex items-start gap-4 rounded-2xl border border-zinc-200 bg-white p-6 text-left transition hover:border-zinc-900">
          <Sparkles className="mt-1 size-6 text-violet-500" aria-hidden />
          <span>
            <span className="block text-[17px] font-semibold">Montar com o Sócio</span>
            <span className="text-[15px] text-zinc-500">Fale o que precisa; o Sócio pergunta o que falta, confere os riscos e redige.</span>
          </span>
        </button>
      </div>
      {subir.isPending && <Aviso tipo="info">Enviando o documento…</Aviso>}
      {erro && <Aviso>{erro}</Aviso>}
      <div className="grid gap-3">
        {lista.data?.map((x) => {
          const ass = x.signatarios.filter((s) => s.estado === "assinado").length;
          return (
            <a key={x.id} href={`#/contratos/${x.id}`} className="flex items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-5 transition hover:border-zinc-400" data-contrato={x.id}>
              <span className="flex items-center gap-3">
                <FileSignature className="size-5 text-zinc-400" aria-hidden />
                <span>
                  <span className="block text-[15px] font-semibold">{x.titulo}</span>
                  <span className="text-sm text-zinc-500">{quando(x.criado_em)} · {x.signatarios.length ? `${ass} de ${x.signatarios.length} assinaram` : "sem assinantes"} · código {x.codigo}</span>
                </span>
              </span>
              <Selo tom={ESTADO[x.estado]?.tom ?? "neutro"}>{ESTADO[x.estado]?.nome ?? x.estado}</Selo>
            </a>
          );
        })}
        {lista.data && !lista.data.length && <Cartao className="text-[15px] text-zinc-500">Nenhum contrato ainda.</Cartao>}
      </div>
    </div>
  );
}

function PdfPrevia({ id, final }: { id: string; final: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    void baixarGet(`/v1/contratos/${id}/pdf${final ? "?final=1" : ""}`).then((b) => {
      u = URL.createObjectURL(b);
      setUrl(u);
    });
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [id, final]);
  return url ? <iframe title="Documento" src={url} className="h-[560px] w-full rounded-xl border border-zinc-200" /> : <div className="h-[560px] animate-pulse rounded-xl bg-zinc-100" />;
}

const VAZIO: Sig = { papel: "", nome: "", documento: null, email: null, telefone: null };

function DetalheContrato({ id }: { id: string }) {
  const qc = useQueryClient();
  const d = useQuery({ queryKey: ["contratos", id], queryFn: () => api<Detalhe>("GET", `/v1/contratos/${id}`) });
  const [sigs, setSigs] = useState<Sig[]>([{ ...VAZIO, papel: "Contratante" }]);
  const [ordem, setOrdem] = useState<"paralela" | "sequencial">("paralela");
  const [links, setLinks] = useState<{ nome: string; link: string; canal: string; entregue: boolean }[] | null>(null);
  const [motivo, setMotivo] = useState("");
  const recarregar = () => qc.invalidateQueries({ queryKey: ["contratos"] });
  const enviar = useMutation({
    mutationFn: async () => {
      await api("PUT", `/v1/contratos/${id}/signatarios`, sigs.map((s) => ({ ...s, documento: s.documento || null, email: s.email || null, telefone: s.telefone || null })));
      return api<{ links: { nome: string; link: string; canal: string; entregue: boolean }[] }>("POST", `/v1/contratos/${id}/enviar`, { ordem });
    },
    onSuccess: (r) => {
      setLinks(r.links);
      void recarregar();
    },
  });
  const lembrar = useMutation({ mutationFn: () => api<{ links: { nome: string; link: string; canal: string; entregue: boolean }[] }>("POST", `/v1/contratos/${id}/lembrar`), onSuccess: (r) => setLinks(r.links) });
  const cancelar = useMutation({ mutationFn: () => api("POST", `/v1/contratos/${id}/cancelar`, { motivo }), onSuccess: () => void recarregar() });
  const baixar = async () => {
    const b = await baixarGet(`/v1/contratos/${id}/pdf?final=1`);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = `${d.data?.codigo ?? "contrato"}.pdf`;
    a.click();
  };
  if (!d.data) return <Cartao className="text-zinc-500">Carregando…</Cartao>;
  const x = d.data;
  const muda = (i: number, k: keyof Sig, v: string) => setSigs(sigs.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  return (
    <div className="max-w-6xl">
      <a href="#/contratos" className="mb-4 inline-block text-sm text-zinc-500 underline">Contratos</a>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{x.titulo}</h1>
          <p className="mt-1 text-[15px] text-zinc-500">Código de verificação <b className="text-zinc-900">{x.codigo}</b>{x.selo ? ` · selo: ${x.selo}` : ""}</p>
        </div>
        <span className="flex items-center gap-2">
          <Selo tom={ESTADO[x.estado]?.tom ?? "neutro"}>{ESTADO[x.estado]?.nome ?? x.estado}</Selo>
          {x.fonte === "ia" && x.estado === "rascunho" && <Botao variante="secundario" onClick={() => ir(`/contratos/socio/${id}`)}><Sparkles className="size-4" aria-hidden /> Voltar ao Sócio</Botao>}
        </span>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
        <PdfPrevia id={id} final={x.estado === "concluido"} />
        <div className="grid content-start gap-4">
          {x.estado === "rascunho" && (
            <Cartao>
              <p className="mb-3 text-[15px] font-semibold">Quem assina</p>
              <p className="mb-3 text-sm text-zinc-500">A empresa assina primeiro, ao enviar. Cada pessoa recebe o link e um código pelo outro canal.</p>
              {sigs.map((s, i) => (
                <div key={i} className="mb-3 grid gap-2 rounded-xl border border-zinc-200 p-3" data-signatario={i}>
                  <div className="grid grid-cols-2 gap-2">
                    <Campo rotulo="Papel" value={s.papel} onChange={(e) => muda(i, "papel", e.target.value)} placeholder="Contratante, testemunha…" />
                    <Campo rotulo="Nome completo" value={s.nome} onChange={(e) => muda(i, "nome", e.target.value)} />
                    <Campo rotulo="CPF" value={s.documento ?? ""} onChange={(e) => muda(i, "documento", e.target.value)} />
                    <Campo rotulo="WhatsApp" value={s.telefone ?? ""} onChange={(e) => muda(i, "telefone", e.target.value)} />
                  </div>
                  <Campo rotulo="E-mail" value={s.email ?? ""} onChange={(e) => muda(i, "email", e.target.value)} />
                  {sigs.length > 1 && <button type="button" className="justify-self-end text-sm text-zinc-500 underline" onClick={() => setSigs(sigs.filter((_, j) => j !== i))}><Trash2 className="inline size-4" /> tirar</button>}
                </div>
              ))}
              <div className="mb-3 flex flex-wrap gap-3 text-sm">
                <button type="button" className="underline" onClick={() => setSigs([...sigs, { ...VAZIO, papel: "Testemunha" }])}>+ Mais uma pessoa</button>
                <label className="flex items-center gap-2">Ordem
                  <select aria-label="Ordem das assinaturas" className="h-9 rounded-lg border border-zinc-300 px-2" value={ordem} onChange={(e) => setOrdem(e.target.value as typeof ordem)}>
                    <option value="paralela">Todos ao mesmo tempo</option>
                    <option value="sequencial">Um depois do outro</option>
                  </select>
                </label>
              </div>
              {enviar.error && <Aviso>{msg(enviar.error)}</Aviso>}
              <Botao className="w-full" disabled={enviar.isPending} onClick={() => enviar.mutate()}><Send className="size-4" aria-hidden /> Assinar e enviar</Botao>
            </Cartao>
          )}
          {links && (
            <Cartao data-links-assinatura>
              <p className="mb-2 text-[15px] font-semibold">Links enviados</p>
              {links.map((l) => (
                <div key={l.link} className="mb-2 flex items-center justify-between gap-2 text-sm">
                  <span>{l.nome} · {l.entregue ? `foi por ${l.canal}` : "copie e mande"}</span>
                  <button type="button" aria-label={`Copiar link de ${l.nome}`} data-link={l.link} onClick={() => void navigator.clipboard?.writeText(l.link)} className="flex items-center gap-1 underline"><Copy className="size-4" /> copiar</button>
                </div>
              ))}
            </Cartao>
          )}
          {x.estado !== "rascunho" && (
            <Cartao>
              <p className="mb-3 text-[15px] font-semibold">Assinaturas</p>
              {x.signatarios.map((s) => (
                <p key={s.id} className="flex items-center justify-between py-1.5 text-[15px]">
                  <span>{s.nome} <span className="text-sm text-zinc-500">· {s.papel}</span></span>
                  {s.estado === "assinado" ? <span className="flex items-center gap-1 text-sm text-emerald-700"><Check className="size-4" /> {s.assinado_em ? quando(s.assinado_em) : ""}</span> : s.estado === "recusado" ? <span className="flex items-center gap-1 text-sm text-red-600"><X className="size-4" /> recusou</span> : <span className="text-sm text-amber-700">esperando</span>}
                </p>
              ))}
              {x.estado === "enviado" && (
                <div className="mt-3 grid gap-2">
                  <Botao variante="secundario" onClick={() => lembrar.mutate()}>Lembrar quem falta</Botao>
                  <div className="flex gap-2">
                    <input className="h-11 flex-1 rounded-xl border border-zinc-300 px-3 text-sm" placeholder="Motivo para cancelar" value={motivo} onChange={(e) => setMotivo(e.target.value)} aria-label="Motivo do cancelamento" />
                    <Botao variante="secundario" disabled={motivo.trim().length < 3} onClick={() => cancelar.mutate()}>Cancelar</Botao>
                  </div>
                </div>
              )}
              {x.estado === "concluido" && <Botao className="mt-3 w-full" onClick={() => void baixar()}><Download className="size-4" aria-hidden /> Baixar documento assinado</Botao>}
              {x.motivo && <p className="mt-2 text-sm text-zinc-500">{x.motivo}</p>}
            </Cartao>
          )}
          <Cartao>
            <p className="mb-2 text-[15px] font-semibold">Histórico {x.cadeia_integra ? <span className="text-xs font-normal text-emerald-700">· íntegro</span> : <span className="text-xs text-red-600">· alterado!</span>}</p>
            <ol className="grid gap-1.5 text-sm text-zinc-600">
              {x.eventos.map((e, i) => <li key={i}><span className="tabular-nums text-zinc-400">{quando(e.em)}</span> · {e.texto}</li>)}
            </ol>
            <a href={x.verificar} target="_blank" rel="noreferrer" className="mt-3 inline-block text-sm underline">Página pública de verificação</a>
          </Cartao>
        </div>
      </div>
    </div>
  );
}

interface Fala { quem: "voce" | "socio"; texto: string }

function MontarComSocio({ contratoId }: { contratoId: string | null }) {
  const [id, setId] = useState<string | null>(contratoId);
  const [falas, setFalas] = useState<Fala[]>([{ quem: "socio", texto: "Me conta o contrato que você precisa: quem são as partes, o que é, o valor e como paga. Pode falar pelo microfone." }]);
  const [msgAtual, setMsgAtual] = useState("");
  const [ficha, setFicha] = useState<Record<string, unknown> | null>(null);
  const [alertas, setAlertas] = useState<Alerta[]>([]);
  const [texto, setTexto] = useState<string | null>(null);
  const [titulo, setTitulo] = useState("Contrato");
  const [parecer, setParecer] = useState<string | null>(null);
  const [mudanca, setMudanca] = useState<{ mudou: string; antes: string } | null>(null);
  const [editando, setEditando] = useState(false);
  const falar = useMutation({
    mutationFn: (m: string) => api<{ contrato_id: string; ficha: Record<string, unknown>; pergunta: string | null; resumo: string; alertas: Alerta[] }>("POST", "/v1/contratos/ia/conversa", { contrato_id: id, mensagem: m }),
    onSuccess: (r, m) => {
      setId(r.contrato_id);
      setFicha(r.ficha);
      setAlertas(r.alertas);
      setFalas((f) => [...f, { quem: "voce", texto: m }, { quem: "socio", texto: [r.resumo, r.pergunta ?? "Tenho o que preciso. Pode gerar o contrato."].filter(Boolean).join(" ") }]);
      setMsgAtual("");
    },
  });
  const gerar = useMutation({
    mutationFn: () => api<{ titulo: string; texto: string; alertas: Alerta[]; parecer: string }>("POST", `/v1/contratos/ia/${id}/gerar`),
    onSuccess: (r) => {
      setTexto(r.texto);
      setTitulo(r.titulo);
      setAlertas(r.alertas);
      setParecer(r.parecer);
      setMudanca(null);
    },
  });
  const ajustar = useMutation({
    mutationFn: (codigo: string) => api<{ texto: string; antes: string; mudou: string; alertas: Alerta[]; parecer: string }>("POST", `/v1/contratos/ia/${id}/ajustar`, { codigo }),
    onSuccess: (r) => {
      setTexto(r.texto);
      setAlertas(r.alertas);
      setParecer(r.parecer);
      setMudanca({ mudou: r.mudou, antes: r.antes });
    },
  });
  const salvarManual = useMutation({ mutationFn: () => api("PUT", `/v1/contratos/ia/${id}/texto`, { titulo, texto }), onSuccess: () => setEditando(false) });
  const bloqueia = alertas.some((a) => a.nivel === "bloqueante");
  const linhasNovas = mudanca ? new Set((texto ?? "").split("\n").filter((l) => !mudanca.antes.split("\n").includes(l))) : new Set<string>();

  return (
    <div className="max-w-6xl">
      <a href="#/contratos" className="mb-4 inline-block text-sm text-zinc-500 underline">Contratos</a>
      <Titulo titulo="Montar com o Sócio" descricao="O Sócio pergunta o que falta e redige. Quem confere os riscos é o sistema; não é aconselhamento jurídico." />
      <div className="grid gap-6 lg:grid-cols-[420px_1fr]">
        <Cartao className="grid content-start gap-3">
          <div className="grid max-h-[420px] gap-2 overflow-y-auto" data-conversa>
            {falas.map((f, i) => (
              <p key={i} className={cn("rounded-2xl px-4 py-2.5 text-[15px]", f.quem === "voce" ? "ml-8 bg-zinc-900 text-white" : "mr-8 bg-zinc-100")}>{f.texto}</p>
            ))}
            {falar.isPending && <p className="mr-8 animate-pulse rounded-2xl bg-zinc-100 px-4 py-2.5 text-[15px] text-zinc-500">O Sócio está pensando…</p>}
          </div>
          <TextoComVoz valor={msgAtual} aoMudar={setMsgAtual} placeholder="Ex.: contrato de prestação de serviço para a Maria, 12 vezes de 300" aria-label="Mensagem para o Sócio" className="min-h-20" />
          {falar.error && <Aviso>{msg(falar.error)}</Aviso>}
          <Botao disabled={msgAtual.trim().length < 2 || falar.isPending} onClick={() => falar.mutate(msgAtual.trim())}><Send className="size-4" aria-hidden /> Enviar</Botao>
          {id && <Botao variante="secundario" disabled={gerar.isPending} onClick={() => gerar.mutate()}><Wand2 className="size-4" aria-hidden /> {gerar.isPending ? "Redigindo…" : texto ? "Gerar de novo" : "Gerar contrato"}</Botao>}
          {gerar.error && <Aviso>{msg(gerar.error)}</Aviso>}
        </Cartao>
        <div className="grid content-start gap-4">
          {alertas.length > 0 && (
            <Cartao data-alertas-contrato>
              <p className="mb-2 text-[15px] font-semibold">O que o sistema conferiu</p>
              {alertas.map((a) => (
                <div key={a.codigo} className="mb-2 flex items-start justify-between gap-3 rounded-xl border border-zinc-200 p-3" data-alerta={a.codigo}>
                  <span className="flex gap-2 text-sm">
                    <AlertTriangle className={cn("mt-0.5 size-4 shrink-0", a.nivel === "bloqueante" ? "text-red-500" : "text-amber-500")} aria-hidden />
                    <span>{a.mensagem} <span className="text-xs text-zinc-400">({a.regra})</span></span>
                  </span>
                  <span className="flex shrink-0 flex-col gap-1 text-sm">
                    {a.ajustavel && texto && <button type="button" className="font-medium underline" disabled={ajustar.isPending} onClick={() => ajustar.mutate(a.codigo)}>Ajustar sozinho</button>}
                    {texto && <button type="button" className="text-zinc-500 underline" onClick={() => setEditando(true)}>Eu ajusto</button>}
                  </span>
                </div>
              ))}
              {ajustar.isPending && <Aviso tipo="info">O Sócio está reescrevendo o contrato com o ajuste…</Aviso>}
            </Cartao>
          )}
          {mudanca && <Aviso tipo="ok">Ajuste feito: {mudanca.mudou} As linhas que mudaram estão marcadas.</Aviso>}
          {parecer && <Cartao className="text-[15px] text-zinc-700" data-parecer>{parecer}</Cartao>}
          {texto && (
            <Cartao>
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[15px] font-semibold">{titulo}</p>
                {!editando && <button type="button" className="text-sm underline" onClick={() => setEditando(true)}>Editar texto</button>}
              </div>
              {editando ? (
                <div className="grid gap-2">
                  <textarea className="min-h-[420px] rounded-xl border border-zinc-300 p-3 font-mono text-sm" value={texto} onChange={(e) => setTexto(e.target.value)} aria-label="Texto do contrato" />
                  <Botao onClick={() => salvarManual.mutate()}>Salvar minha versão</Botao>
                </div>
              ) : (
                <div className="max-h-[520px] overflow-y-auto text-[15px] leading-relaxed" data-texto-contrato>
                  {texto.split("\n").map((l, i) => <p key={i} className={cn("mb-2", /^CL[ÁA]USULA/i.test(l) && "mt-3 font-semibold", linhasNovas.has(l) && "rounded bg-emerald-50 px-1")}>{l}</p>)}
                </div>
              )}
              <Botao className="mt-4 w-full" disabled={bloqueia} onClick={() => ir(`/contratos/${id}`)}><FileSignature className="size-4" aria-hidden /> {bloqueia ? "Resolva os pontos em vermelho para enviar" : "Escolher quem assina"}</Botao>
            </Cartao>
          )}
          {!texto && ficha && (
            <Cartao className="text-sm text-zinc-600">
              <p className="mb-1 text-[15px] font-semibold text-zinc-900">O que o Sócio já entendeu</p>
              <pre className="whitespace-pre-wrap font-sans">{resumoFicha(ficha)}</pre>
            </Cartao>
          )}
        </div>
      </div>
    </div>
  );
}

function resumoFicha(f: Record<string, unknown>) {
  const partes = (f.partes as { papel: string; nome: string }[] | undefined) ?? [];
  const obj = (f.objeto as { descricao?: string } | undefined)?.descricao;
  const pg = f.pagamento as { total_centavos?: number; parcelas?: unknown[] } | null | undefined;
  return [
    partes.length ? `Partes: ${partes.map((p) => `${p.nome || "?"} (${p.papel})`).join(", ")}` : "Partes: ainda não",
    obj ? `Objeto: ${obj}` : "",
    pg?.total_centavos ? `Valor: ${(pg.total_centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}${pg.parcelas?.length ? ` em ${pg.parcelas.length} parcela(s)` : ""}` : "",
  ].filter(Boolean).join("\n");
}

interface CampoModelo { chave: string; rotulo: string; tipo: "texto" | "longo" | "moeda" | "data" | "numero"; exemplo?: string; obrigatorio?: boolean }
interface ModeloResumo { id: string; titulo: string; descricao: string; campos: CampoModelo[] }
const ROTULO_EMPRESA: Record<string, string> = { empresa_nome: "Nome da empresa", empresa_documento: "CNPJ ou CPF da empresa", empresa_endereco: "Endereço da empresa", cidade: "Cidade do foro" };

/** Modelos por ramo (spec 94 §2.1): escolhe o modelo, completa os dados e vira rascunho para revisar, escolher quem assina e enviar. */
function ModelosContrato({ modelo }: { modelo: string | null }) {
  const d = useQuery({ queryKey: ["contratos", "modelos"], queryFn: () => api<{ empresa: Record<string, string>; recomendados: ModeloResumo[]; outros: ModeloResumo[] }>("GET", "/v1/contratos/modelos") });
  const [v, setV] = useState<Record<string, string>>({});
  const [emp, setEmp] = useState<Record<string, string>>({});
  const criar = useMutation({
    mutationFn: () => api<{ id: string }>("POST", `/v1/contratos/modelos/${modelo}`, { valores: v, empresa: emp }),
    onSuccess: (r) => ir(`/contratos/${r.id}`),
  });
  if (!d.data) return <Cartao className="text-zinc-500">{d.error ? msg(d.error) : "Carregando…"}</Cartao>;
  const todos = [...d.data.recomendados, ...d.data.outros];
  const m = todos.find((x) => x.id === modelo);
  if (!m) {
    const Lista = ({ titulo, itens }: { titulo: string; itens: ModeloResumo[] }) => (itens.length ? (
      <div className="mb-6">
        <p className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-500">{titulo}</p>
        <div className="grid gap-3 md:grid-cols-2">
          {itens.map((x) => (
            <button key={x.id} type="button" onClick={() => ir(`/contratos/modelos/${x.id}`)} className="rounded-2xl border border-zinc-200 bg-white p-5 text-left transition hover:border-zinc-900" data-modelo={x.id}>
              <span className="block text-[16px] font-semibold">{x.titulo}</span>
              <span className="text-[15px] text-zinc-500">{x.descricao}</span>
            </button>
          ))}
        </div>
      </div>
    ) : null);
    return (
      <div className="max-w-5xl">
        <Titulo titulo="Modelos de contrato" descricao="Escolha o modelo, complete os dados e revise. Os modelos citam a lei de cada assunto, mas não substituem a revisão do seu advogado." />
        <Lista titulo="Para o seu ramo" itens={d.data.recomendados} />
        <Lista titulo="Outros modelos" itens={d.data.outros} />
      </div>
    );
  }
  const faltam = m.campos.filter((c) => c.obrigatorio && !(v[c.chave] ?? "").trim());
  return (
    <div className="max-w-3xl">
      <Titulo titulo={m.titulo} descricao={m.descricao} />
      <Cartao className="grid gap-4">
        <p className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Dados do contrato</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {m.campos.map((c) => c.tipo === "longo" ? (
            <label key={c.chave} className="grid gap-1 text-sm font-medium sm:col-span-2">{c.rotulo}{c.obrigatorio ? "" : " (opcional)"}
              <textarea aria-label={c.rotulo} rows={3} className="rounded-xl border border-zinc-300 px-3 py-2 text-[15px]" placeholder={c.exemplo} value={v[c.chave] ?? ""} onChange={(e) => setV({ ...v, [c.chave]: e.target.value })} />
            </label>
          ) : (
            <Campo key={c.chave} rotulo={`${c.rotulo}${c.obrigatorio ? "" : " (opcional)"}`} inputMode={c.tipo === "moeda" || c.tipo === "numero" ? "decimal" : undefined} placeholder={c.exemplo} value={v[c.chave] ?? ""} onChange={(e) => setV({ ...v, [c.chave]: e.target.value })} />
          ))}
        </div>
        <details className="rounded-xl bg-zinc-50 p-4 text-sm">
          <summary className="cursor-pointer font-medium">Dados da empresa (vêm do cadastro)</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {Object.entries(ROTULO_EMPRESA).map(([k, rot]) => (
              <Campo key={k} rotulo={rot} value={emp[k] ?? d.data.empresa[k] ?? ""} onChange={(e) => setEmp({ ...emp, [k]: e.target.value })} />
            ))}
          </div>
        </details>
        <p className="text-sm text-zinc-500">Modelo de apoio com base na lei citada em cada cláusula; não é aconselhamento jurídico. Revise o texto antes de enviar.</p>
        {criar.error && <Aviso>{msg(criar.error)}</Aviso>}
        <div className="flex flex-wrap gap-3">
          <Botao disabled={!!faltam.length || criar.isPending} onClick={() => criar.mutate()}>{criar.isPending ? "Gerando…" : "Gerar contrato"}</Botao>
          <Botao variante="secundario" onClick={() => ir("/contratos/modelos")}>Trocar de modelo</Botao>
          {faltam.length > 0 && <span className="self-center text-sm text-zinc-500">Falta: {faltam.map((c) => c.rotulo).join(", ")}</span>}
        </div>
      </Cartao>
    </div>
  );
}
