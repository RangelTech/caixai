/**
 * Conciliação bancária (spec 72 §7 e §9.6): o extrato entra sozinho 3 vezes ao dia; o que casou com Pix/boleto recebido
 * fica conciliado e o resto aparece em "A identificar" (conferido ou ignorar). E o "Ativar conciliação" da conta.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Modal } from "../pdv/modais";
import { Aviso, Botao, Campo, Cartao, cn } from "../ui/base";
import { reais } from "../ui/numeros";
import { Exportar } from "../ui/Exportar";

interface Lanc {
  id: string;
  data: string;
  valor: number;
  credito: number;
  descricao: string;
  contraparte: string | null;
  situacao: string;
  casado_tipo: string | null;
}
interface Conc {
  contas: { id: string; nome: string; extrato: { ativo: boolean; ultimo?: number | null; erro?: string | null } | null }[];
  a_identificar: Lanc[];
  conciliados: Lanc[];
}

const dataBr = (iso: string) => iso.split("-").reverse().join("/");

export function ConciliacaoBancaria() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["conciliacao"], queryFn: () => api<Conc>("GET", "/v1/conciliacao"), retry: false });
  const [msg, setMsg] = useState<string | null>(null);
  const importar = useMutation({ mutationFn: () => api<{ novos: number; casados: number }>("POST", "/v1/conciliacao/importar"), onSuccess: (r) => (setMsg(`${r.novos} lançamento${r.novos === 1 ? "" : "s"} novo${r.novos === 1 ? "" : "s"}, ${r.casados} conciliado${r.casados === 1 ? "" : "s"} sozinho${r.casados === 1 ? "" : "s"}.`), void qc.invalidateQueries({ queryKey: ["conciliacao"] })) });
  const marcar = useMutation({ mutationFn: (x: { id: string; acao: "conferido" | "ignorar" }) => api("POST", `/v1/conciliacao/${x.id}`, { acao: x.acao }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["conciliacao"] }) });
  const d = q.data;
  const ativas = (d?.contas ?? []).filter((c) => c.extrato?.ativo);
  if (!d || !ativas.length) return null;
  return (
    <Cartao className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold">Conciliação bancária</p>
          <p className="text-sm text-zinc-500">
            {ativas.map((c) => `${c.nome}${c.extrato?.ultimo ? ` · lido ${new Date(c.extrato.ultimo).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : " · ainda não lido"}`).join(" | ")}
          </p>
          {ativas.some((c) => c.extrato?.erro) && <p className="text-sm text-amber-700">Último erro do banco: {ativas.find((c) => c.extrato?.erro)?.extrato?.erro}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Exportar
            dados={() => ({
              nome: "Conciliação bancária",
              colunas: ["Data", "Descrição", "Contraparte", "Situação", "Casou com", "Valor (R$)"],
              linhas: [...d.a_identificar, ...d.conciliados].map((l) => [dataBr(l.data), l.descricao, l.contraparte ?? "", l.situacao, l.casado_tipo ?? "", (l.credito ? 1 : -1) * (l.valor / 100)]),
            })}
          />
          <Botao variante="secundario" carregando={importar.isPending} onClick={() => (setMsg(null), importar.mutate())}>
            <RefreshCw className="size-4" aria-hidden /> Ler extrato agora
          </Botao>
        </div>
      </div>
      {msg && <Aviso tipo="ok">{msg}</Aviso>}
      <div>
        <div className="mb-2 text-sm font-medium">A identificar ({d.a_identificar.length})</div>
        {d.a_identificar.length === 0 ? (
          <p className="text-sm text-zinc-500">Tudo conciliado.</p>
        ) : (
          <div className="flex flex-col divide-y divide-zinc-100 rounded-2xl border border-zinc-200">
            {d.a_identificar.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm [&>*]:min-w-0" data-lancamento={l.id}>
                <span className="w-20 text-zinc-500">{dataBr(l.data)}</span>
                <span className="flex-1">
                  {l.descricao}
                  {l.contraparte ? ` · ${l.contraparte}` : ""}
                </span>
                <span className={cn("tabular-nums font-medium", l.credito ? "text-emerald-700" : "text-red-700")}>
                  {l.credito ? "+" : "−"} {reais(l.valor)}
                </span>
                <Botao variante="secundario" onClick={() => marcar.mutate({ id: l.id, acao: "conferido" })}>
                  <Check className="size-4" aria-hidden /> Conferido
                </Botao>
                <Botao variante="fantasma" onClick={() => marcar.mutate({ id: l.id, acao: "ignorar" })}>
                  <X className="size-4" aria-hidden /> Ignorar
                </Botao>
              </div>
            ))}
          </div>
        )}
      </div>
      {d.conciliados.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-zinc-600">Conciliados recentes ({d.conciliados.length})</summary>
          <div className="mt-2 flex flex-col gap-1">
            {d.conciliados.map((l) => (
              <div key={l.id} className="flex gap-3 text-zinc-600">
                <span className="w-20">{dataBr(l.data)}</span>
                <span className="flex-1">{l.descricao}</span>
                <span className="tabular-nums">
                  {l.credito ? "+" : "−"} {reais(l.valor)}
                </span>
                <span className="text-xs text-emerald-700">{l.casado_tipo === "cobranca" ? "Pix" : l.casado_tipo === "titulo" ? "boleto" : l.situacao}</span>
              </div>
            ))}
          </div>
        </details>
      )}
    </Cartao>
  );
}

/** Ativar a conciliação de uma conta (em Meu banco). */
export function AtivarConciliacao({ contaId, nome, aoFechar, aoSalvar }: { contaId: string; nome: string; aoFechar: () => void; aoSalvar: (aviso: string | null) => void }) {
  const [f, setF] = useState({ agencia: "", conta: "", client_id: "", client_secret: "", dev_app_key: "" });
  const salvar = useMutation({ mutationFn: () => api<{ aviso: string | null }>("POST", `/v1/bancos/${contaId}/extrato`, Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim()))), onSuccess: (r) => aoSalvar(r.aviso) });
  const campo = (k: keyof typeof f, rotulo: string, tipo = "text") => <Campo rotulo={rotulo} type={tipo} autoComplete="off" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />;
  return (
    <Modal titulo={`Conciliação · ${nome}`} aoFechar={aoFechar}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-zinc-500">O extrato da conta entra sozinho 3 vezes ao dia e o Gesthor confere com o que recebeu. Use a aplicação de extrato do banco (pode ser a mesma do Pix).</p>
        <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          {campo("agencia", "Agência")}
          {campo("conta", "Conta (com dígito)")}
        </div>
        {campo("client_id", "Client ID")}
        {campo("client_secret", "Client Secret", "password")}
        {campo("dev_app_key", "Developer Application Key (só Banco do Brasil)")}
        <Aviso tipo="info">Nos bancos que usam certificado (Inter, Banco do Brasil, Sicoob, Sicredi, C6), o certificado do extrato é enviado uma vez ao suporte da integração; a Rangel Tech cuida disso para você.</Aviso>
        {salvar.isError && <Aviso>{salvar.error instanceof ErroApi ? salvar.error.message : "Não deu para ativar."}</Aviso>}
        <div className="flex justify-end gap-2">
          <Botao variante="fantasma" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao carregando={salvar.isPending} disabled={!f.conta.trim() || f.client_id.trim().length < 3} onClick={() => salvar.mutate()}>
            Ativar conciliação
          </Botao>
        </div>
      </div>
    </Modal>
  );
}
