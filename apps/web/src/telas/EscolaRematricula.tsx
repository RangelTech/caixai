import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Link2, Send, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, Selo, cn } from "../ui/base";
import { reais } from "../ui/numeros";

/** Secretaria (spec 91 §9.5): campanha de rematrícula, painel, links; matrícula nova pelo link e confirmação. */

interface Ano { id: string; nome: string }
interface Campanha { id: string; nome: string; prazo: string; taxa: number; situacao: string }
interface Painel { nome: string; prazo: string; bloqueia_debito: boolean; totais: { total: number; concluidas: number; assinando: number; enviadas: number; pendentes: number; com_debito: number }; alunos: { id: string; aluno: string; serie: string | null; turma: string | null; estado: string; debito: number }[] }
interface Pre { id: string; estado: string; serie: string | null; criado_em: number; dados: { aluno: { nome: string }; responsavel: { nome: string; telefone: string } } }
interface Turma { id: string; nome: string }

const ESTADO: Record<string, string> = { pendente: "não enviado", enviada: "link enviado", assinando: "assinando o contrato", concluida: "rematriculado", fora: "fora da campanha" };
const msg = (e: unknown) => (e instanceof ErroApi ? e.message : e ? "Algo deu errado. Tente de novo." : null);
const sel = "h-11 rounded-xl border border-zinc-300 bg-white px-3 text-[15px]";

export function RematriculaTela() {
  const qc = useQueryClient();
  const anos = useQuery({ queryKey: ["escola", "anos"], queryFn: () => api<Ano[]>("GET", "/v1/escola/anos") });
  const camps = useQuery({ queryKey: ["escola", "campanhas"], queryFn: () => api<Campanha[]>("GET", "/v1/escola/campanhas") });
  const [atual, setAtual] = useState<string | null>(null);
  const [f, setF] = useState({ nome: "", origem: "", destino: "", prazo: "", taxa: "" });
  useEffect(() => {
    if (!atual && camps.data?.[0]) setAtual(camps.data[0].id);
  }, [camps.data, atual]);
  const criar = useMutation({
    mutationFn: () => api<{ id: string; alunos: number; formandos: number }>("POST", "/v1/escola/campanhas", { nome: f.nome, ano_origem_id: f.origem, ano_destino_id: f.destino, prazo: f.prazo, taxa: Math.round(Number(f.taxa.replace(",", ".") || 0) * 100) }),
    onSuccess: (r) => {
      setAtual(r.id);
      void qc.invalidateQueries({ queryKey: ["escola", "campanhas"] });
    },
  });
  return (
    <div className="grid gap-6">
      <Cartao>
        <p className="mb-3 text-[15px] font-semibold">Nova campanha de rematrícula</p>
        <div className="grid gap-3 sm:grid-cols-5">
          <Campo rotulo="Nome" placeholder="Rematrícula 2028" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />
          <label className="grid gap-1 text-sm font-medium">Ano atual
            <select aria-label="Ano de origem" className={sel} value={f.origem} onChange={(e) => setF({ ...f, origem: e.target.value })}><option value="">Escolha</option>{anos.data?.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}</select>
          </label>
          <label className="grid gap-1 text-sm font-medium">Ano novo
            <select aria-label="Ano de destino" className={sel} value={f.destino} onChange={(e) => setF({ ...f, destino: e.target.value })}><option value="">Escolha</option>{anos.data?.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}</select>
          </label>
          <Campo rotulo="Prazo" type="date" value={f.prazo} onChange={(e) => setF({ ...f, prazo: e.target.value })} />
          <Campo rotulo="Taxa (R$)" inputMode="decimal" value={f.taxa} onChange={(e) => setF({ ...f, taxa: e.target.value })} />
        </div>
        <p className="mt-2 text-sm text-zinc-500">O sistema propõe a série de cada aluno: aprovado vai para a próxima, reprovado fica na mesma, quem termina o curso não recebe.</p>
        {criar.error && <Aviso>{msg(criar.error)}</Aviso>}
        {criar.data && <Aviso tipo="ok">{criar.data.alunos} aluno(s) na campanha{criar.data.formandos ? `; ${criar.data.formandos} terminando o curso` : ""}.</Aviso>}
        <Botao className="mt-3" disabled={!f.nome || !f.origem || !f.destino || !f.prazo || criar.isPending} onClick={() => criar.mutate()}>Abrir campanha</Botao>
      </Cartao>
      {camps.data && camps.data.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {camps.data.map((c) => <button key={c.id} type="button" onClick={() => setAtual(c.id)} className={cn("h-10 rounded-xl border px-4 text-sm", atual === c.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}>{c.nome}</button>)}
        </div>
      )}
      {atual && <PainelCampanha id={atual} />}
      <MatriculaNova />
    </div>
  );
}

function PainelCampanha({ id }: { id: string }) {
  const qc = useQueryClient();
  const p = useQuery({ queryKey: ["escola", "campanha", id], queryFn: () => api<Painel>("GET", `/v1/escola/campanhas/${id}`) });
  const [links, setLinks] = useState<{ aluno: string; para: string; link: string; entregue: boolean }[] | null>(null);
  const enviar = useMutation({ mutationFn: () => api<{ links: { aluno: string; para: string; link: string; entregue: boolean }[] }>("POST", `/v1/escola/campanhas/${id}/enviar`), onSuccess: (r) => { setLinks(r.links); void qc.invalidateQueries({ queryKey: ["escola", "campanha", id] }); } });
  if (!p.data) return null;
  const t = p.data.totais;
  return (
    <Cartao data-painel-campanha>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[17px] font-semibold">{p.data.nome}</p>
          <p className="text-sm text-zinc-500">Prazo {p.data.prazo.split("-").reverse().join("/")} · débito: {p.data.bloqueia_debito ? "bloqueia a rematrícula" : "só avisa (muda em Avaliação)"}</p>
        </div>
        <Botao onClick={() => enviar.mutate()} disabled={enviar.isPending}><Send className="size-4" aria-hidden /> Enviar / lembrar quem falta</Botao>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[["Rematriculados", t.concluidas], ["Assinando", t.assinando], ["Link enviado", t.enviadas], ["Não enviados", t.pendentes], ["Com débito", t.com_debito]].map(([n, v]) => (
          <div key={n as string} className="rounded-xl bg-zinc-50 p-3"><p className="text-2xl font-bold tabular-nums">{v}</p><p className="text-sm text-zinc-500">{n}</p></div>
        ))}
      </div>
      {links && (
        <div className="mb-4 rounded-xl border border-zinc-200 p-3" data-links-rematricula>
          {links.map((l) => (
            <p key={l.link} className="flex items-center justify-between gap-2 py-1 text-sm">
              <span>{l.aluno} → {l.para} · {l.entregue ? "enviado" : "copie e mande"}</span>
              <button type="button" data-link-remat={l.link} onClick={() => void navigator.clipboard?.writeText(l.link)} className="flex items-center gap-1 underline"><Copy className="size-4" /> copiar</button>
            </p>
          ))}
        </div>
      )}
      <ul className="divide-y divide-zinc-100">
        {p.data.alunos.map((a) => (
          <li key={a.id} className="flex items-center justify-between py-2.5 text-[15px]">
            <span>{a.aluno} <span className="text-sm text-zinc-500">→ {a.serie ?? "?"}{a.turma ? ` · ${a.turma}` : ""}</span></span>
            <span className="flex items-center gap-2">
              {a.debito > 0 && a.estado !== "concluida" && <Selo tom="alerta">débito {reais(a.debito)}</Selo>}
              <Selo tom={a.estado === "concluida" ? "marca" : "neutro"}>{a.estado === "concluida" && <Check className="mr-1 inline size-3" />}{ESTADO[a.estado] ?? a.estado}</Selo>
            </span>
          </li>
        ))}
      </ul>
    </Cartao>
  );
}

function MatriculaNova() {
  const qc = useQueryClient();
  const pres = useQuery({ queryKey: ["escola", "prematriculas"], queryFn: () => api<Pre[]>("GET", "/v1/escola/prematriculas") });
  const turmas = useQuery({ queryKey: ["escola", "turmas", "todas"], queryFn: () => api<Turma[]>("GET", "/v1/escola/turmas") });
  const [link, setLink] = useState<string | null>(null);
  const [turma, setTurma] = useState<Record<string, string>>({});
  const gerar = useMutation({ mutationFn: () => api<{ link: string }>("POST", "/v1/escola/link-matricula"), onSuccess: (r) => setLink(r.link) });
  const confirmar = useMutation({ mutationFn: (id: string) => api("POST", `/v1/escola/prematriculas/${id}/confirmar`, { turma_id: turma[id] }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["escola"] }) });
  return (
    <Cartao>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[15px] font-semibold">Matrícula nova pelo link</p>
          <p className="text-sm text-zinc-500">A família preenche de casa; você confere os documentos e confirma.</p>
        </div>
        <Botao variante="secundario" onClick={() => gerar.mutate()}><Link2 className="size-4" aria-hidden /> {link ? "Gerar outro link" : "Gerar link da escola"}</Botao>
      </div>
      {link && <p className="mb-3 break-all rounded-xl bg-zinc-50 p-3 text-sm" data-link-matricula={link}>{link}</p>}
      {gerar.error && <Aviso>{msg(gerar.error)}</Aviso>}
      {pres.data?.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 py-3 text-[15px]" data-pre={p.id}>
          <span>{p.dados.aluno.nome} <span className="text-sm text-zinc-500">· {p.serie} · resp. {p.dados.responsavel.nome} {p.dados.responsavel.telefone}</span></span>
          {p.estado === "nova" ? (
            <span className="flex gap-2">
              <select aria-label={`Turma de ${p.dados.aluno.nome}`} className={sel} value={turma[p.id] ?? ""} onChange={(e) => setTurma({ ...turma, [p.id]: e.target.value })}><option value="">Turma</option>{turmas.data?.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}</select>
              <Botao disabled={!turma[p.id]} onClick={() => confirmar.mutate(p.id)}><UserPlus className="size-4" aria-hidden /> Confirmar</Botao>
            </span>
          ) : <Selo tom="marca">matriculado</Selo>}
        </div>
      ))}
      {confirmar.error && <Aviso>{msg(confirmar.error)}</Aviso>}
    </Cartao>
  );
}
