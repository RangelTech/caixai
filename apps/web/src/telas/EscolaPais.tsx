import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Selo, cn } from "../ui/base";

/** Responsáveis do aluno (spec 91 §9.2): quem entra na área dos pais, quem vê mensalidade, quem recebe os avisos. */

interface Resp { id: string; responsavel_id: string; nome: string; telefone: string | null; email: string | null; parentesco: string; financeiro: boolean; pedagogico: boolean; pode_buscar: boolean; ativo: boolean }
interface Dados { responsaveis: Resp[]; imagem: { autorizado: boolean; em: number } | null; pais_ligados: boolean }

const PARENTESCO: Record<string, string> = { mae: "Mãe", pai: "Pai", avo: "Avó/Avô", tio: "Tia/Tio", responsavel_legal: "Responsável legal", outro: "Outro" };
const sel = "h-11 rounded-xl border border-zinc-300 bg-white px-3 text-[15px]";
const msg = (e: unknown) => (e instanceof ErroApi ? e.message : e ? "Algo deu errado. Tente de novo." : null);

export function ResponsaveisDoAluno({ alunoId, aluno }: { alunoId: string; aluno: string }) {
  const qc = useQueryClient();
  const chave = ["escola", "responsaveis", alunoId];
  const d = useQuery({ queryKey: chave, queryFn: () => api<Dados>("GET", `/v1/escola/alunos/${alunoId}/responsaveis`) });
  const [f, setF] = useState({ nome: "", telefone: "", documento: "", email: "", parentesco: "mae", financeiro: true, pedagogico: true });
  const [acesso, setAcesso] = useState<{ login: string; senha_provisoria: string; link: string } | null>(null);
  const recarregar = () => qc.invalidateQueries({ queryKey: chave });
  const novo = useMutation({
    mutationFn: () => api<{ acesso: { login: string; senha_provisoria: string; link: string } | null }>("POST", `/v1/escola/alunos/${alunoId}/responsaveis`, { nome: f.nome, telefone: f.telefone || null, documento: f.documento || null, email: f.email || null, parentesco: f.parentesco, financeiro: f.financeiro, pedagogico: f.pedagogico }),
    onSuccess: (r) => {
      setAcesso(r.acesso);
      setF({ ...f, nome: "", telefone: "", documento: "", email: "" });
      void recarregar();
    },
  });
  const alterar = useMutation({ mutationFn: (v: { id: string } & Partial<Resp>) => api("PATCH", `/v1/escola/responsaveis/${v.id}`, { financeiro: v.financeiro, pedagogico: v.pedagogico }), onSuccess: () => void recarregar() });
  const tirar = useMutation({ mutationFn: (id: string) => api("DELETE", `/v1/escola/responsaveis/${id}`), onSuccess: () => void recarregar() });
  const pais = useMutation({ mutationFn: (ligado: boolean) => api("PUT", `/v1/escola/alunos/${alunoId}/pais`, { ligado }), onSuccess: () => void recarregar() });
  const imagem = useMutation({ mutationFn: (autorizado: boolean) => api("PUT", `/v1/escola/alunos/${alunoId}/imagem`, { autorizado }), onSuccess: () => void recarregar() });

  return (
    <div className="mt-3 rounded-2xl border border-zinc-200 bg-zinc-50 p-4" data-responsaveis={alunoId}>
      <p className="mb-3 text-[15px] font-semibold">Responsáveis de {aluno.split(" ")[0]}</p>
      {d.data?.responsaveis.map((r) => (
        <div key={r.id} className={cn("mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3", !r.ativo && "opacity-60")}>
          <span>
            <span className="block text-[15px] font-medium">{r.nome} <span className="text-sm font-normal text-zinc-500">· {PARENTESCO[r.parentesco] ?? r.parentesco}</span></span>
            <span className="text-sm text-zinc-500">{r.telefone ?? "sem WhatsApp"}</span>
          </span>
          <span className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-1"><input type="checkbox" checked={r.financeiro} onChange={(e) => alterar.mutate({ id: r.id, financeiro: e.target.checked })} /> Vê mensalidade</label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={r.pedagogico} onChange={(e) => alterar.mutate({ id: r.id, pedagogico: e.target.checked })} /> Notas e avisos</label>
            <button type="button" aria-label={`Tirar ${r.nome}`} onClick={() => tirar.mutate(r.id)} className="text-zinc-500 hover:text-red-600"><Trash2 className="size-4" /></button>
          </span>
        </div>
      ))}
      {d.data && !d.data.responsaveis.length && <p className="mb-2 text-sm text-zinc-500">Nenhum responsável ligado. Sem responsável, os avisos vão para o telefone do aluno.</p>}

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <Campo rotulo="Nome do responsável" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />
        <Campo rotulo="WhatsApp" value={f.telefone} onChange={(e) => setF({ ...f, telefone: e.target.value })} />
        <Campo rotulo="CPF (opcional)" value={f.documento} onChange={(e) => setF({ ...f, documento: e.target.value })} />
        <label className="grid gap-1 text-sm font-medium">Parentesco
          <select className={sel} value={f.parentesco} onChange={(e) => setF({ ...f, parentesco: e.target.value })}>
            {Object.entries(PARENTESCO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-1"><input type="checkbox" checked={f.financeiro} onChange={(e) => setF({ ...f, financeiro: e.target.checked })} /> Vê mensalidade</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={f.pedagogico} onChange={(e) => setF({ ...f, pedagogico: e.target.checked })} /> Notas e avisos</label>
        <Botao disabled={!f.nome.trim() || novo.isPending} onClick={() => novo.mutate()}><UserPlus className="size-4" aria-hidden /> Ligar responsável</Botao>
      </div>
      {novo.error && <Aviso tipo="erro">{msg(novo.error)}</Aviso>}
      {acesso && (
        <Aviso tipo="ok">
          Acesso dos pais criado. Login: <b>{acesso.login}</b> · senha provisória: <b data-senha-pais>{acesso.senha_provisoria}</b>. Envie o link: {acesso.link}
        </Aviso>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-zinc-200 pt-3 text-sm">
        <span className="flex items-center gap-2"><Camera className="size-4" aria-hidden /> Uso de imagem no mural da turma:</span>
        {d.data?.imagem ? <Selo tom={d.data.imagem.autorizado ? "marca" : "alerta"}>{d.data.imagem.autorizado ? "autorizado" : "não autorizado"}</Selo> : <Selo tom="alerta">sem resposta</Selo>}
        <button type="button" className="underline" onClick={() => imagem.mutate(true)}>Autorizado</button>
        <button type="button" className="underline" onClick={() => imagem.mutate(false)}>Não autorizado</button>
        {d.data && d.data.responsaveis.length > 0 && (
          <button type="button" className="ml-auto underline" onClick={() => pais.mutate(!d.data!.pais_ligados)}>
            {d.data.pais_ligados ? "Desligar acesso dos pais (aluno maior de idade)" : "Religar acesso dos pais"}
          </button>
        )}
      </div>
    </div>
  );
}
