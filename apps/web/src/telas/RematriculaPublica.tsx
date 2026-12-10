import { CheckCircle2, GraduationCap } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../ui/base";

/** Páginas da família, sem login (spec 91 §9.5): rematrícula pelo link e matrícula nova pelo link da escola. */

async function chamar<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
  const r = await fetch(caminho, { method: metodo, headers: { "content-type": "application/json" }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { mensagem?: string }).mensagem ?? "Não deu certo agora. Tente de novo.");
  return j as T;
}
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const campo = "h-12 w-full rounded-xl border border-zinc-300 bg-white px-4 text-[16px] outline-none focus:border-zinc-900";

function Moldura({ escola, children }: { escola?: string | undefined; children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-zinc-50 px-5 py-8">
      <div className="mx-auto max-w-lg">
        <p className="flex items-center gap-2 text-sm text-zinc-500"><GraduationCap className="size-4" aria-hidden /> {escola ?? ""}</p>
        {children}
        <p className="mt-10 text-xs text-zinc-400">Seus dados ficam com a escola e são usados só para a matrícula (LGPD). Gesthor · Rangel Tech</p>
      </div>
    </div>
  );
}

interface Remat { escola: string; campanha: string; prazo: string; vencido: boolean; estado: string; aluno: string; responsavel: { nome: string; email: string | null; telefone: string | null; tem_cpf: boolean }; ano: string; serie: string | null; turmas: { id: string; nome: string; turno: string; mensalidade: number }[]; turma_sugerida: string | null; desconto_pct: number; motivo_desconto: string | null; taxa: number; bloqueado: boolean; aviso_debito: string | null }

export function RematriculaPublica({ token }: { token: string }) {
  const base = `/v1/publico/rematricula/${token}`;
  const [d, setD] = useState<Remat | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [f, setF] = useState({ turma: "", nome: "", documento: "", email: "", telefone: "", imagem: "", aceite: false });
  const [enviando, setEnviando] = useState(false);
  useEffect(() => {
    void chamar<Remat>("GET", base).then((r) => {
      setD(r);
      setF((x) => ({ ...x, turma: r.turma_sugerida ?? r.turmas[0]?.id ?? "", nome: r.responsavel.nome, email: r.responsavel.email ?? "", telefone: r.responsavel.telefone ?? "" }));
    }).catch((e: Error) => setErro(e.message));
  }, [token]);
  if (!d) return <Moldura><p className="mt-6 text-[16px]">{erro ?? "Carregando…"}</p></Moldura>;
  const feita = d.estado === "concluida";
  return (
    <Moldura escola={d.escola}>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">{d.campanha}</h1>
      <p className="mt-1 text-[16px] text-zinc-600">{d.aluno} · {d.serie ?? "série a confirmar"} em {d.ano}</p>
      {feita && <p className="mt-6 flex items-center gap-2 rounded-2xl bg-emerald-50 p-5 text-[16px] font-semibold text-emerald-900" data-rematricula-feita><CheckCircle2 className="size-5" /> Rematrícula feita. Obrigado!</p>}
      {d.aviso_debito && !feita && <p className={cn("mt-4 rounded-2xl p-4 text-[15px]", d.bloqueado ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900")} data-aviso-debito>{d.aviso_debito}</p>}
      {d.vencido && !feita && <p className="mt-4 rounded-2xl bg-zinc-100 p-4 text-[15px]">O prazo acabou. Fale com a secretaria.</p>}
      {!feita && !d.bloqueado && !d.vencido && (
        <div className="mt-6 grid gap-4">
          <p className="text-[15px] font-semibold">Turma</p>
          {d.turmas.map((t) => (
            <label key={t.id} className={cn("flex cursor-pointer items-center justify-between rounded-2xl border bg-white p-4 text-[16px]", f.turma === t.id ? "border-zinc-900" : "border-zinc-200")}>
              <span><input type="radio" name="turma" className="mr-3" checked={f.turma === t.id} onChange={() => setF({ ...f, turma: t.id })} aria-label={`Turma ${t.nome}`} />{t.nome} · {t.turno === "manha" ? "manhã" : t.turno}</span>
              <span className="font-semibold tabular-nums">{reais(t.mensalidade)}/mês</span>
            </label>
          ))}
          {d.desconto_pct > 0 && <p className="text-sm text-zinc-600">Desconto de {d.desconto_pct}% mantido{d.motivo_desconto ? ` (${d.motivo_desconto})` : ""}.</p>}
          {d.taxa > 0 && <p className="text-sm text-zinc-600">Taxa de rematrícula: {reais(d.taxa)} (faz parte da anuidade).</p>}
          <p className="mt-2 text-[15px] font-semibold">Responsável financeiro (quem assina o contrato)</p>
          <input className={campo} aria-label="Nome do responsável" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />
          <input className={campo} aria-label="CPF do responsável" inputMode="numeric" placeholder="CPF" value={f.documento} onChange={(e) => setF({ ...f, documento: e.target.value })} />
          <input className={campo} aria-label="WhatsApp" placeholder="WhatsApp" value={f.telefone} onChange={(e) => setF({ ...f, telefone: e.target.value })} />
          <input className={campo} aria-label="E-mail" placeholder="E-mail" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          <p className="mt-2 text-[15px] font-semibold">Uso da imagem no mural da turma</p>
          <p className="text-sm text-zinc-600">Fotos de atividades que só os pais e alunos da turma veem. Pode mudar depois com a escola.</p>
          <div className="grid grid-cols-2 gap-2">
            {[["sim", "Autorizo"], ["nao", "Não autorizo"]].map(([v, n]) => <button key={v} type="button" aria-pressed={f.imagem === v} onClick={() => setF({ ...f, imagem: v! })} className={cn("h-12 rounded-xl border text-[16px]", f.imagem === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 bg-white")}>{n}</button>)}
          </div>
          <label className="flex items-start gap-3 text-[15px] text-zinc-700"><input type="checkbox" className="mt-1 size-5" checked={f.aceite} onChange={(e) => setF({ ...f, aceite: e.target.checked })} aria-label="Dados conferidos" /> Conferi os dados. No próximo passo assino o contrato de serviços educacionais pelo celular.</label>
          {erro && <p className="rounded-xl bg-red-50 p-3 text-[15px] text-red-700">{erro}</p>}
          <button
            type="button"
            disabled={enviando || !f.turma || !f.imagem || !f.aceite || f.documento.replace(/\D/g, "").length !== 11}
            className="h-14 rounded-2xl bg-zinc-900 text-[17px] font-semibold text-white disabled:opacity-40"
            onClick={() => {
              setEnviando(true);
              setErro(null);
              void chamar<{ assinar: string }>("POST", `${base}/confirmar`, { turma_id: f.turma, nome: f.nome, documento: f.documento, email: f.email || null, telefone: f.telefone || null, autoriza_imagem: f.imagem === "sim", aceite_dados: true })
                .then((r) => {
                  window.location.hash = `#${r.assinar.split("#")[1]}`;
                })
                .catch((e: Error) => setErro(e.message))
                .finally(() => setEnviando(false));
            }}
          >
            Continuar para assinar o contrato
          </button>
        </div>
      )}
    </Moldura>
  );
}

interface Pub { escola: string; ano: string | null; series: { id: string; nome: string; curso: string; mensalidade: number | null }[] }

export function MatriculaPublica({ token }: { token: string }) {
  const base = `/v1/publico/matricula/${token}`;
  const [d, setD] = useState<Pub | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [f, setF] = useState({ serie: "", aluno: "", nascimento: "", resp: "", cpf: "", tel: "", email: "", imagem: "", aceite: false });
  useEffect(() => {
    void chamar<Pub>("GET", base).then(setD).catch((e: Error) => setErro(e.message));
  }, [token]);
  if (!d) return <Moldura><p className="mt-6 text-[16px]">{erro ?? "Carregando…"}</p></Moldura>;
  if (ok) return <Moldura escola={d.escola}><p className="mt-6 flex items-center gap-2 rounded-2xl bg-emerald-50 p-5 text-[16px] text-emerald-900" data-pre-enviada><CheckCircle2 className="size-5" /> {ok}</p></Moldura>;
  return (
    <Moldura escola={d.escola}>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">Matrícula{d.ano ? ` ${d.ano}` : ""}</h1>
      <div className="mt-6 grid gap-3">
        <select className={campo} aria-label="Série" value={f.serie} onChange={(e) => setF({ ...f, serie: e.target.value })}>
          <option value="">Escolha a série</option>
          {d.series.map((s) => <option key={s.id} value={s.id}>{s.curso} · {s.nome}{s.mensalidade ? ` · ${reais(s.mensalidade)}/mês` : ""}</option>)}
        </select>
        <input className={campo} aria-label="Nome do aluno" placeholder="Nome completo do aluno" value={f.aluno} onChange={(e) => setF({ ...f, aluno: e.target.value })} />
        <label className="grid gap-1 text-sm text-zinc-600">Data de nascimento<input className={campo} type="date" aria-label="Nascimento" value={f.nascimento} onChange={(e) => setF({ ...f, nascimento: e.target.value })} /></label>
        <input className={campo} aria-label="Nome do responsável" placeholder="Nome do responsável" value={f.resp} onChange={(e) => setF({ ...f, resp: e.target.value })} />
        <input className={campo} aria-label="CPF do responsável" inputMode="numeric" placeholder="CPF do responsável" value={f.cpf} onChange={(e) => setF({ ...f, cpf: e.target.value })} />
        <input className={campo} aria-label="WhatsApp" placeholder="WhatsApp" value={f.tel} onChange={(e) => setF({ ...f, tel: e.target.value })} />
        <input className={campo} aria-label="E-mail" placeholder="E-mail (opcional)" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <div className="grid grid-cols-2 gap-2">
          {[["sim", "Autorizo imagem no mural"], ["nao", "Não autorizo"]].map(([v, n]) => <button key={v} type="button" aria-pressed={f.imagem === v} onClick={() => setF({ ...f, imagem: v! })} className={cn("min-h-12 rounded-xl border px-2 text-[15px]", f.imagem === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 bg-white")}>{n}</button>)}
        </div>
        <label className="flex items-start gap-3 text-[15px] text-zinc-700"><input type="checkbox" className="mt-1 size-5" checked={f.aceite} onChange={(e) => setF({ ...f, aceite: e.target.checked })} aria-label="Aceito" /> Autorizo a escola a usar estes dados para a matrícula.</label>
        {erro && <p className="rounded-xl bg-red-50 p-3 text-[15px] text-red-700">{erro}</p>}
        <button type="button" disabled={!f.serie || f.aluno.length < 3 || f.resp.length < 3 || f.tel.length < 10 || !f.imagem || !f.aceite} className="h-14 rounded-2xl bg-zinc-900 text-[17px] font-semibold text-white disabled:opacity-40" onClick={() => void chamar<{ mensagem: string }>("POST", base, { serie_id: f.serie, aluno: { nome: f.aluno, nascimento: f.nascimento || null }, responsavel: { nome: f.resp, documento: f.cpf, telefone: f.tel, email: f.email || null }, autoriza_imagem: f.imagem === "sim", aceite_dados: true }).then((r) => setOk(r.mensagem)).catch((e: Error) => setErro(e.message))}>Enviar pedido de matrícula</button>
      </div>
    </Moldura>
  );
}
