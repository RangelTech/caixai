/**
 * Mensalidades (spec 73 §9.6): academia, escola, plano de manutenção, assinatura. Cada cliente com o seu plano; o
 * sistema gera a cobrança de cada mês com 10 dias de antecedência e mostra quem está em dia, atrasado ou bloqueado.
 * Embaixo, o teste da catraca: digitou o CPF, mostra se libera.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DoorOpen, Pause, Pencil, Play, Plus, Repeat, Send, Smartphone, X } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { CampoDinheiro, reais, useAtrasado } from "../ui/numeros";
import { Abas } from "../ui/painel";
import { FotoPessoa } from "../ui/CampoFoto";

export const ABAS_RECEBER = [
  { caminho: "/receber", nome: "Clientes e parcelas" },
  { caminho: "/receber/parcelas", nome: "Parcelas por data" },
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
  /** App Shape (spec 76 §3): 1 = aluno com o app; até quando está liberado. */
  shape?: number | null;
  shape_ate?: string | null;
}

interface ShapeLoja {
  ativo: boolean;
  plano: "pro" | "elite";
  alunos: number;
  com_app: number;
  por_aluno: number;
  alunos_cobrados: number;
  total: number;
  automatico: boolean;
  link: string;
}
const usarShape = () => useQuery({ queryKey: ["shape"], queryFn: () => api<ShapeLoja>("GET", "/v1/academia/shape") });

const NOME_PER: Record<string, string> = { mensal: "por mês", bimestral: "a cada 2 meses", trimestral: "por trimestre", semestral: "por semestre", anual: "por ano" };
const NOME_FORMA: Record<string, string> = { boleto: "Boleto", link: "Link de pagamento", crediario: "Crediário (paga no caixa)" };
const br = (d: string) => d.split("-").reverse().join("/");
const hoje = () => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);

function Nova({ aoFechar, editar }: { aoFechar: () => void; editar?: Recorrencia }) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const termo = useAtrasado(q);
  const clientes = useQuery({ queryKey: ["mens-cli", termo], queryFn: () => api<{ id: string; nome: string }[]>("GET", `/v1/clientes?limite=6&q=${encodeURIComponent(termo)}`), enabled: termo.length >= 2 });
  const [cliente, setCliente] = useState<{ id: string; nome: string } | null>(editar ? { id: editar.cliente_id, nome: editar.cliente } : null);
  const [descricao, setDescricao] = useState(editar?.descricao ?? "Plano mensal");
  const [valor, setValor] = useState<number | null>(editar?.valor ?? null);
  const [periodicidade, setPer] = useState(editar?.periodicidade ?? "mensal");
  const [dia, setDia] = useState(editar?.dia_vencimento ?? 10);
  const [forma, setForma] = useState(editar?.forma ?? "boleto");
  const [inicio, setInicio] = useState(new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10));
  const [fim, setFim] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const shapeLoja = usarShape().data;
  const [comShape, setComShape] = useState(true);
  const darShape = !!shapeLoja?.ativo && comShape;
  const criar = useMutation({
    mutationFn: () => editar ? api<{ titulos_gerados: number }>("PATCH", `/v1/recorrencias/${editar.id}`, { descricao, valor, dia_vencimento: dia, forma }) : api<{ titulos_gerados: number }>("POST", "/v1/recorrencias", { cliente_id: cliente!.id, descricao, valor, periodicidade, dia_vencimento: dia, forma, inicio, ...(fim ? { fim } : {}), ...(shapeLoja?.ativo ? { shape: comShape } : {}) }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ["recorrencias"] }), void qc.invalidateQueries({ queryKey: ["shape"] }), aoFechar()),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });
  const chip = (ativo: boolean) => cn("h-10 rounded-full border px-4 text-sm transition", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-700 hover:border-zinc-300");
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-950/50 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label={editar ? "Editar mensalidade" : "Nova mensalidade"}>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 rounded-3xl bg-white p-6 sm:p-8">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold">{editar ? "Editar mensalidade" : "Nova mensalidade"}</h2>
          <button type="button" aria-label="Fechar" onClick={aoFechar} className="grid size-10 place-items-center rounded-xl hover:bg-zinc-100">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        {erro && <Aviso>{erro}</Aviso>}
        {cliente ? (
          <div className="flex h-12 items-center justify-between rounded-xl border border-zinc-900 px-4">
            <span className="font-medium">{cliente.nome}</span>
            {!editar && (
              <button type="button" onClick={() => setCliente(null)} className="text-sm text-zinc-500 underline">
                trocar
              </button>
            )}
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
        {editar && <p className="-mt-2 text-xs text-zinc-500">O valor novo vale para as cobranças em aberto e as próximas; o que já foi pago não muda.</p>}
        <div className={editar ? "hidden" : ""}>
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
          {!editar && <Campo rotulo="Começa em" type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} />}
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
        {!editar && <Campo rotulo="Termina em (opcional)" type="date" value={fim} onChange={(e) => setFim(e.target.value)} ajuda="Contrato com prazo: a cobrança para sozinha nessa data." />}
        {shapeLoja?.ativo && !editar && (
          <label className="flex items-start gap-3 rounded-2xl border border-zinc-200 p-4">
            <input type="checkbox" className="mt-0.5 size-5 accent-zinc-900" checked={comShape} onChange={(e) => setComShape(e.target.checked)} />
            <span>
              <span className="block font-medium">Dar acesso ao app Shape ({shapeLoja.plano === "elite" ? "Elite" : "Pro"})</span>
              <span className="block text-sm text-zinc-500">O aluno recebe o link de acesso no e-mail ou no WhatsApp do cadastro. O app fica liberado enquanto a mensalidade estiver em dia.</span>
            </span>
          </label>
        )}
        <Botao disabled={!cliente || !valor || descricao.trim().length < 2} carregando={criar.isPending} onClick={() => (setErro(null), criar.mutate())}>
          {editar ? "Salvar alterações" : darShape ? "Salvar, cobrar e enviar o app" : "Salvar e gerar a primeira cobrança"}
        </Botao>
      </div>
    </div>
  );
}

function TesteCatraca() {
  const [doc, setDoc] = useState("");
  const [r, setR] = useState<{ liberado: boolean; cliente?: string; cliente_id?: string; plano?: string; motivo: string | null } | null>(null);
  const consultar = async () => setR(await api("GET", `/v1/acesso/liberar?documento=${doc.replace(/\D/g, "")}`));
  return (
    <Cartao>
      <div className="flex items-center gap-2 font-semibold">
        <DoorOpen className="size-5" aria-hidden /> Catraca e controle de acesso
      </div>
      <p className="mt-1 text-sm text-zinc-500">A catraca consulta o Gesthor pelo CPF ou pelo cartão: em dia libera; passou de 5 dias de atraso, bloqueia. Teste aqui:</p>
      <form className="mt-4 flex gap-2" onSubmit={(e) => (e.preventDefault(), void consultar())}>
        <input aria-label="CPF do cliente" inputMode="numeric" placeholder="CPF" value={doc} onChange={(e) => setDoc(e.target.value)} className="h-11 min-w-0 flex-1 rounded-xl border border-zinc-200 px-4" />
        <Botao type="submit" variante="secundario" disabled={doc.replace(/\D/g, "").length < 11}>
          Consultar
        </Botao>
      </form>
      {r && (
        <div className={cn("mt-4 flex items-center gap-4 rounded-2xl px-4 py-3 text-[15px] font-medium", r.liberado ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800")}>
          {r.cliente_id && <FotoPessoa tipo="cliente" id={r.cliente_id} className="size-16" />}
          <div>
            {r.liberado ? "Liberado" : "Bloqueado"}
            {r.cliente ? ` · ${r.cliente}` : ""}
            {r.plano ? ` · ${r.plano}` : ""}
            {r.motivo ? <span className="block text-sm font-normal">{r.motivo}</span> : null}
          </div>
        </div>
      )}
    </Cartao>
  );
}

export function Mensalidades() {
  const qc = useQueryClient();
  const [nova, setNova] = useState(false);
  const [editando, setEditando] = useState<Recorrencia | null>(null);
  const r = useQuery({ queryKey: ["recorrencias"], queryFn: () => api<{ recorrencias: Recorrencia[]; ativas: number; receita_mensal: number; atrasados: number }>("GET", "/v1/recorrencias") });
  const acao = useMutation({ mutationFn: ({ id, a }: { id: string; a: string }) => api("POST", `/v1/recorrencias/${id}/${a}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ["recorrencias"] }) });
  const shapeLoja = usarShape().data;
  const [avisoShape, setAvisoShape] = useState<string | null>(null);
  const shape = useMutation({
    mutationFn: ({ id, acao }: { id: string; acao: "ligar" | "desligar" | "reenviar" }) => api("POST", `/v1/recorrencias/${id}/shape`, { acao }),
    onSuccess: (_r, v) => (setAvisoShape(v.acao === "reenviar" ? "Link do app reenviado ao aluno." : v.acao === "ligar" ? "App liberado: o aluno recebe o link." : "Acesso ao app retirado."), void qc.invalidateQueries({ queryKey: ["recorrencias"] }), void qc.invalidateQueries({ queryKey: ["shape"] })),
    onError: (e) => setAvisoShape(e instanceof ErroApi ? e.message : "Não foi possível falar com o Shape agora."),
  });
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
      {editando && <Nova editar={editando} aoFechar={() => setEditando(null)} />}
      <ShapeCartao />
      <Sumidos />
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
      {avisoShape && <div className="mb-3 rounded-2xl bg-zinc-100 px-4 py-3 text-sm text-zinc-700">{avisoShape}</div>}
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
            {shapeLoja?.ativo && x.status !== "cancelada" && (
              <span className={cn("flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium", x.shape === 1 && x.shape_ate && x.shape_ate >= hoje() ? "bg-emerald-50 text-emerald-800" : "bg-zinc-100 text-zinc-500")} title="App Shape do aluno">
                <Smartphone className="size-3.5" aria-hidden />
                {x.shape !== 1 ? "sem app" : x.shape_ate && x.shape_ate >= hoje() ? `app até ${br(x.shape_ate)}` : "app pausado"}
              </span>
            )}
            {x.status === "ativa" ? (
              <Selo tom={x.situacao === "em_dia" ? "marca" : "alerta"}>{x.situacao === "em_dia" ? "em dia" : x.situacao === "atrasado" ? `atrasado ${x.dias_atraso} d` : `bloqueado ${x.dias_atraso} d`}</Selo>
            ) : (
              <Selo>{x.status}</Selo>
            )}
            {shapeLoja?.ativo && x.status === "ativa" && (
              <button type="button" aria-label={x.shape === 1 ? "Tirar o app Shape" : "Dar o app Shape"} title={x.shape === 1 ? "Tirar o app Shape" : "Dar o app Shape"} onClick={() => shape.mutate({ id: x.id, acao: x.shape === 1 ? "desligar" : "ligar" })} className={cn("grid size-10 place-items-center rounded-xl hover:bg-zinc-100", x.shape === 1 ? "text-emerald-700" : "text-zinc-400")}>
                <Smartphone className="size-4" aria-hidden />
              </button>
            )}
            {shapeLoja?.ativo && x.status === "ativa" && x.shape === 1 && (
              <button type="button" aria-label="Reenviar o link do app" title="Reenviar o link do app" onClick={() => shape.mutate({ id: x.id, acao: "reenviar" })} className="grid size-10 place-items-center rounded-xl text-zinc-500 hover:bg-zinc-100">
                <Send className="size-4" aria-hidden />
              </button>
            )}
            {(x.status === "ativa" || x.status === "pausada") && (
              <button type="button" aria-label="Editar" title="Editar (reajuste, dia, forma)" onClick={() => setEditando(x)} className="grid size-10 place-items-center rounded-xl text-zinc-500 hover:bg-zinc-100">
                <Pencil className="size-4" aria-hidden />
              </button>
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

/** App Shape (treino, dieta e evolução) para os alunos: liga/desliga, plano que a academia dá e o valor pelos alunos com o app. */
function ShapeCartao() {
  const qc = useQueryClient();
  const q = usarShape();
  const mudar = useMutation({ mutationFn: (b: { ativo: boolean; plano?: "pro" | "elite" }) => api("PUT", "/v1/academia/shape", b), onSuccess: () => void qc.invalidateQueries({ queryKey: ["shape"] }) });
  const d = q.data;
  if (!d) return null;
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white px-5 py-4">
      <div className="min-w-0 max-w-2xl">
        <div className="flex items-center gap-2 font-semibold">
          <Smartphone className="size-5" aria-hidden /> App Shape para os seus alunos
        </div>
        <p className="text-sm text-zinc-500">
          Treino, dieta e evolução no celular do aluno. Ao matricular, o Gesthor cria o acesso e manda o link; atrasou a mensalidade, o app pausa junto com a catraca.{" "}
          {reais(d.por_aluno)} por aluno com o app por mês ({d.com_app} {d.com_app === 1 ? "aluno" : "alunos"} com o app hoje; cobrança mínima de 20). Dá para repassar na mensalidade.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-5 accent-zinc-900" checked={d.ativo} onChange={(e) => mudar.mutate({ ativo: e.target.checked })} /> Usa o Shape
        </label>
        {d.ativo && (
          <div className="flex rounded-xl border border-zinc-200 p-0.5" role="group" aria-label="Plano do Shape para os alunos">
            {(["pro", "elite"] as const).map((p) => (
              <button key={p} type="button" onClick={() => mudar.mutate({ ativo: true, plano: p })} className={cn("h-9 rounded-lg px-3 text-sm", d.plano === p ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-50")}>
                {p === "pro" ? "Pro" : "Elite"}
              </button>
            ))}
          </div>
        )}
        <a href={d.link} target="_blank" rel="noreferrer" className="h-10 rounded-xl border border-zinc-200 px-4 text-sm leading-10 hover:border-zinc-300">
          Abrir o Shape
        </a>
      </div>
    </div>
  );
}


/** Alunos que sumiram (spec 94 §5.4): plano ativo e sem passar na catraca há N dias; chama de volta pelo WhatsApp. */
function Sumidos() {
  const [dias, setDias] = useState(10);
  const [msg, setMsg] = useState("Oi, {nome}! Sentimos sua falta aqui na academia. Que tal voltar esta semana? Se quiser, a gente monta um treino novo para você.");
  const [sel, setSel] = useState<Set<string> | null>(null);
  const q = useQuery({ queryKey: ["sumidos", dias], queryFn: () => api<{ alunos: { cliente_id: string; nome: string; telefone: string | null; ultima_visita: number | null; dias: number; nunca_veio: boolean }[] }>("GET", `/v1/academia/sumidos?dias=${dias}`) });
  const chamar = useMutation({ mutationFn: (ids: string[]) => api<{ whatsapp_conectado: boolean; enviados: number; resultado: { cliente_id: string; nome: string; enviado: boolean; link: string | null }[] }>("POST", "/v1/academia/sumidos/chamar", { dias, clientes: ids, mensagem: msg }) });
  const alunos = q.data?.alunos ?? [];
  if (!alunos.length) return null;
  const marcados = sel ?? new Set(alunos.map((a) => a.cliente_id));
  return (
    <section className="mb-6 rounded-3xl border border-amber-200 bg-amber-50/60 p-5" data-sumidos>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-lg font-semibold">
            {alunos.length} {alunos.length === 1 ? "aluno sumiu" : "alunos sumiram"}
          </p>
          <p className="text-sm text-zinc-600">Plano ativo e sem passar na catraca há {dias} dias ou mais. Chame de volta antes de cancelarem.</p>
        </div>
        <select aria-label="Dias sem vir" value={dias} onChange={(e) => (setDias(Number(e.target.value)), setSel(null))} className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-sm">
          {[7, 10, 15, 30].map((d) => (
            <option key={d} value={d}>
              {d} dias sem vir
            </option>
          ))}
        </select>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {alunos.map((a) => {
          const on = marcados.has(a.cliente_id);
          return (
            <button key={a.cliente_id} type="button" aria-pressed={on} data-sumido={a.cliente_id} onClick={() => { const n = new Set(marcados); on ? n.delete(a.cliente_id) : n.add(a.cliente_id); setSel(n); }} className={cn("rounded-full border px-3 py-1.5 text-sm", on ? "border-zinc-900 bg-white" : "border-zinc-200 bg-white/50 text-zinc-400")}>
              {a.nome.split(" ").slice(0, 2).join(" ")} · {a.nunca_veio ? "nunca veio" : `${a.dias} dias`}
            </button>
          );
        })}
      </div>
      <textarea aria-label="Mensagem para chamar de volta" value={msg} onChange={(e) => setMsg(e.target.value)} rows={2} className="mt-4 w-full rounded-2xl border border-zinc-200 bg-white p-3 text-[15px]" />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Botao disabled={!marcados.size || chamar.isPending} onClick={() => chamar.mutate([...marcados])}>
          <Send className="size-4" aria-hidden /> Chamar de volta ({marcados.size})
        </Botao>
        <span className="text-xs text-zinc-500">{"{nome}"} vira o primeiro nome de cada aluno.</span>
      </div>
      {chamar.data && (
        <div className="mt-3 rounded-2xl bg-white p-3 text-sm" data-chamou>
          {chamar.data.enviados > 0 && <p className="font-medium">{chamar.data.enviados} mensagens enviadas pelo WhatsApp da academia.</p>}
          {!chamar.data.whatsapp_conectado && <p className="text-zinc-600">O WhatsApp da academia não está conectado: envie pelos links abaixo (ou conecte em Canais).</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            {chamar.data.resultado.filter((x) => x.link).map((x) => (
              <a key={x.cliente_id} href={x.link!} target="_blank" rel="noreferrer" className="rounded-full border border-zinc-200 px-3 py-1 hover:bg-zinc-50">
                {x.nome.split(" ")[0]} no WhatsApp
              </a>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
