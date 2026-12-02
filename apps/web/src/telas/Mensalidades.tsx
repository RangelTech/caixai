/**
 * Mensalidades (spec 73 §9.6): academia, escola, plano de manutenção, assinatura. Cada cliente com o seu plano; o
 * sistema gera a cobrança de cada mês com 10 dias de antecedência e mostra quem está em dia, atrasado ou bloqueado.
 * Embaixo, o teste da catraca: digitou o CPF, mostra se libera.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DoorOpen, Pause, Play, Plus, Repeat, X } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { CampoDinheiro, reais, useAtrasado } from "../ui/numeros";
import { Abas } from "../ui/painel";

export const ABAS_RECEBER = [
  { caminho: "/receber", nome: "Clientes e parcelas" },
  { caminho: "/receber/mensalidades", nome: "Mensalidades" },
];

interface Recorrencia {
  id: string;
  cliente_id: string;
  cliente: string;
  telefone: string | null;
  descricao: string;
  valor: number;
  periodicidade: string;
  dia_vencimento: number;
  forma: string;
  status: string;
  proximo_vencimento: string;
  situacao: "em_dia" | "atrasado" | "bloqueado";
  dias_atraso: number;
}

const NOME_PER: Record<string, string> = { mensal: "por mês", bimestral: "a cada 2 meses", trimestral: "por trimestre", semestral: "por semestre", anual: "por ano" };
const NOME_FORMA: Record<string, string> = { boleto: "Boleto", link: "Link de pagamento", crediario: "Crediário (paga no caixa)" };
const br = (d: string) => d.split("-").reverse().join("/");

function Nova({ aoFechar }: { aoFechar: () => void }) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const termo = useAtrasado(q);
  const clientes = useQuery({ queryKey: ["mens-cli", termo], queryFn: () => api<{ id: string; nome: string }[]>("GET", `/v1/clientes?limite=6&q=${encodeURIComponent(termo)}`), enabled: termo.length >= 2 });
  const [cliente, setCliente] = useState<{ id: string; nome: string } | null>(null);
  const [descricao, setDescricao] = useState("Plano mensal");
  const [valor, setValor] = useState<number | null>(null);
  const [periodicidade, setPer] = useState("mensal");
  const [dia, setDia] = useState(10);
  const [forma, setForma] = useState("boleto");
  const [inicio, setInicio] = useState(new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10));
  const [fim, setFim] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const criar = useMutation({
    mutationFn: () => api<{ titulos_gerados: number }>("POST", "/v1/recorrencias", { cliente_id: cliente!.id, descricao, valor, periodicidade, dia_vencimento: dia, forma, inicio, ...(fim ? { fim } : {}) }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ["recorrencias"] }), aoFechar()),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });
  const chip = (ativo: boolean) => cn("h-10 rounded-full border px-4 text-sm transition", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-700 hover:border-zinc-300");
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-950/50 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="Nova mensalidade">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 rounded-3xl bg-white p-6 sm:p-8">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold">Nova mensalidade</h2>
          <button type="button" aria-label="Fechar" onClick={aoFechar} className="grid size-10 place-items-center rounded-xl hover:bg-zinc-100">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        {erro && <Aviso>{erro}</Aviso>}
        {cliente ? (
          <div className="flex h-12 items-center justify-between rounded-xl border border-zinc-900 px-4">
            <span className="font-medium">{cliente.nome}</span>
            <button type="button" onClick={() => setCliente(null)} className="text-sm text-zinc-500 underline">
              trocar
            </button>
          </div>
        ) : (
          <div className="relative">
            <Campo rotulo="Cliente" autoFocus placeholder="Nome ou CPF" value={q} onChange={(e) => setQ(e.target.value)} />
            {(clientes.data ?? []).length > 0 && (
              <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-xl border border-zinc-200 bg-white p-1 shadow-xl">
                {clientes.data!.map((c) => (
                  <button key={c.id} type="button" onClick={() => (setCliente(c), setQ(""))} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-50">
                    {c.nome}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <Campo rotulo="Plano" value={descricao} onChange={(e) => setDescricao(e.target.value)} />
        <CampoDinheiro rotulo="Valor" valor={valor} aoMudar={setValor} />
        <div>
          <div className="mb-2 text-sm font-medium text-zinc-700">Cobrar</div>
          <div className="flex flex-wrap gap-2">
            {Object.entries(NOME_PER).map(([v, n]) => (
              <button key={v} type="button" onClick={() => setPer(v)} className={chip(periodicidade === v)}>
                {n}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Dia do vencimento" type="number" min={1} max={28} value={dia} onChange={(e) => setDia(Math.min(28, Math.max(1, Number(e.target.value) || 1)))} />
          <Campo rotulo="Começa em" type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} />
        </div>
        <div>
          <div className="mb-2 text-sm font-medium text-zinc-700">Como o cliente paga</div>
          <div className="flex flex-wrap gap-2">
            {Object.entries(NOME_FORMA).map(([v, n]) => (
              <button key={v} type="button" onClick={() => setForma(v)} className={chip(forma === v)}>
                {n}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-zinc-500">Boleto é emitido sozinho (no seu banco ou no Mercado Pago) e vai por e-mail e WhatsApp. Os lembretes de vencimento saem pela régua de cobrança.</p>
        </div>
        <Campo rotulo="Termina em (opcional)" type="date" value={fim} onChange={(e) => setFim(e.target.value)} ajuda="Contrato com prazo: a cobrança para sozinha nessa data." />
        <Botao disabled={!cliente || !valor || descricao.trim().length < 2} carregando={criar.isPending} onClick={() => (setErro(null), criar.mutate())}>
          Salvar e gerar a primeira cobrança
        </Botao>
      </div>
    </div>
  );
}

function TesteCatraca() {
  const [doc, setDoc] = useState("");
  const [r, setR] = useState<{ liberado: boolean; cliente?: string; plano?: string; motivo: string | null } | null>(null);
  const consultar = async () => setR(await api("GET", `/v1/acesso/liberar?documento=${doc.replace(/\D/g, "")}`));
  return (
    <Cartao>
      <div className="flex items-center gap-2 font-semibold">
        <DoorOpen className="size-5" aria-hidden /> Catraca e controle de acesso
      </div>
      <p className="mt-1 text-sm text-zinc-500">A catraca consulta o Caixaí pelo CPF ou pelo cartão: em dia libera; passou de 5 dias de atraso, bloqueia. Teste aqui:</p>
      <form className="mt-4 flex gap-2" onSubmit={(e) => (e.preventDefault(), void consultar())}>
        <input aria-label="CPF do cliente" inputMode="numeric" placeholder="CPF" value={doc} onChange={(e) => setDoc(e.target.value)} className="h-11 min-w-0 flex-1 rounded-xl border border-zinc-200 px-4" />
        <Botao type="submit" variante="secundario" disabled={doc.replace(/\D/g, "").length < 11}>
          Consultar
        </Botao>
      </form>
      {r && (
        <div className={cn("mt-4 rounded-2xl px-4 py-3 text-[15px] font-medium", r.liberado ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800")}>
          {r.liberado ? "Liberado" : "Bloqueado"}
          {r.cliente ? ` · ${r.cliente}` : ""}
          {r.plano ? ` · ${r.plano}` : ""}
          {r.motivo ? <span className="block text-sm font-normal">{r.motivo}</span> : null}
        </div>
      )}
    </Cartao>
  );
}

export function Mensalidades() {
  const qc = useQueryClient();
  const [nova, setNova] = useState(false);
  const r = useQuery({ queryKey: ["recorrencias"], queryFn: () => api<{ recorrencias: Recorrencia[]; ativas: number; receita_mensal: number; atrasados: number }>("GET", "/v1/recorrencias") });
  const acao = useMutation({ mutationFn: ({ id, a }: { id: string; a: string }) => api("POST", `/v1/recorrencias/${id}/${a}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ["recorrencias"] }) });
  return (
    <>
      <Abas abas={ABAS_RECEBER} atual="/receber/mensalidades" />
      <Titulo
        titulo="Mensalidades"
        descricao="Academia, escola, plano, assinatura: o sistema cobra todo mês sozinho e mostra quem está em dia."
        acao={
          <Botao onClick={() => setNova(true)}>
            <Plus className="size-4" aria-hidden /> Nova mensalidade
          </Botao>
        }
      />
      {nova && <Nova aoFechar={() => setNova(false)} />}
      <ShapeCartao />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Cartao>
          <div className="text-sm text-zinc-500">Planos ativos</div>
          <div className="mt-1 text-[28px] font-bold tabular-nums">{r.data?.ativas ?? 0}</div>
        </Cartao>
        <Cartao>
          <div className="text-sm text-zinc-500">Receita recorrente por mês</div>
          <div className="mt-1 text-[28px] font-bold tabular-nums">{reais(r.data?.receita_mensal ?? 0)}</div>
        </Cartao>
        <Cartao>
          <div className="text-sm text-zinc-500">Atrasados</div>
          <div className={cn("mt-1 text-[28px] font-bold tabular-nums", (r.data?.atrasados ?? 0) > 0 ? "text-red-700" : "")}>{r.data?.atrasados ?? 0}</div>
        </Cartao>
      </div>
      <div className="mb-8 flex flex-col gap-2">
        {(r.data?.recorrencias ?? []).map((x) => (
          <div key={x.id} className={cn("flex flex-wrap items-center gap-3 rounded-2xl border bg-white px-4 py-3", x.status !== "ativa" ? "border-zinc-200 opacity-60" : x.situacao === "bloqueado" ? "border-red-200" : x.situacao === "atrasado" ? "border-amber-200" : "border-zinc-200")}>
            <Repeat className="size-5 text-zinc-400" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{x.cliente}</div>
              <div className="truncate text-sm text-zinc-500">
                {x.descricao} · {reais(x.valor)} {NOME_PER[x.periodicidade]} · dia {x.dia_vencimento} · {NOME_FORMA[x.forma]}
                {x.status === "ativa" ? ` · próxima ${br(x.proximo_vencimento)}` : ""}
              </div>
            </div>
            {x.status === "ativa" ? (
              <Selo tom={x.situacao === "em_dia" ? "marca" : "alerta"}>{x.situacao === "em_dia" ? "em dia" : x.situacao === "atrasado" ? `atrasado ${x.dias_atraso} d` : `bloqueado ${x.dias_atraso} d`}</Selo>
            ) : (
              <Selo>{x.status}</Selo>
            )}
            {x.status === "ativa" && (
              <button type="button" aria-label="Pausar" title="Pausar (férias, viagem)" onClick={() => acao.mutate({ id: x.id, a: "pausar" })} className="grid size-10 place-items-center rounded-xl text-zinc-500 hover:bg-zinc-100">
                <Pause className="size-4" aria-hidden />
              </button>
            )}
            {x.status === "pausada" && (
              <button type="button" aria-label="Retomar" title="Retomar" onClick={() => acao.mutate({ id: x.id, a: "retomar" })} className="grid size-10 place-items-center rounded-xl text-zinc-500 hover:bg-zinc-100">
                <Play className="size-4" aria-hidden />
              </button>
            )}
            {(x.status === "ativa" || x.status === "pausada") && (
              <button type="button" aria-label="Cancelar" title="Cancelar o plano" onClick={() => window.confirm(`Cancelar o plano de ${x.cliente}? O que já venceu continua devido.`) && acao.mutate({ id: x.id, a: "cancelar" })} className="grid size-10 place-items-center rounded-xl text-zinc-500 hover:bg-red-50 hover:text-red-600">
                <X className="size-4" aria-hidden />
              </button>
            )}
          </div>
        ))}
        {r.isSuccess && !r.data.recorrencias.length && <div className="rounded-3xl border border-dashed border-zinc-300 p-10 text-center text-zinc-500">Nenhuma mensalidade ainda. Cadastre o primeiro plano: a cobrança de cada mês sai sozinha.</div>}
      </div>
      <TesteCatraca />
    </>
  );
}

/** App Shape (treino, dieta e evolução) para os alunos da academia: link para divulgar e o valor por aluno. */
function ShapeCartao() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["shape"], queryFn: () => api<{ ativo: boolean; alunos: number; por_aluno: number; alunos_cobrados: number; total: number; link: string }>("GET", "/v1/academia/shape") });
  const mudar = useMutation({ mutationFn: (ativo: boolean) => api("PUT", "/v1/academia/shape", { ativo }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["shape"] }) });
  const d = q.data;
  if (!d) return null;
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white px-5 py-4">
      <div className="min-w-0 max-w-2xl">
        <div className="font-semibold">App Shape para os seus alunos</div>
        <p className="text-sm text-zinc-500">
          Treino, dieta e evolução no celular de cada aluno, com a marca da sua academia. {reais(d.por_aluno)} por aluno ativo por mês ({d.alunos} {d.alunos === 1 ? "aluno" : "alunos"} hoje; mínimo de 20): a academia costuma repassar na mensalidade.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-5 accent-zinc-900" checked={d.ativo} onChange={(e) => mudar.mutate(e.target.checked)} /> Usa o Shape
        </label>
        <a href={d.link} target="_blank" rel="noreferrer" className="h-10 rounded-xl border border-zinc-200 px-4 text-sm leading-10 hover:border-zinc-300">
          Abrir o Shape
        </a>
        <a href={`https://wa.me/556299671998?text=${encodeURIComponent(`Quero o app Shape para os alunos da minha academia (${d.alunos} alunos).`)}`} target="_blank" rel="noreferrer" className="h-10 rounded-xl bg-zinc-900 px-4 text-sm leading-10 text-white">
          Falar com a gente
        </a>
      </div>
    </div>
  );
}
