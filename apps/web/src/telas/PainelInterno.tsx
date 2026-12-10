/**
 * Painel interno do Gesthor (spec 80) em caixai-painel.rangeltech.net: só os sócios. Visão do negócio (receita,
 * clientes, planos, segmentos, máquinas e custo) e o raio-x de cada cliente.
 */
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Building2, CheckCircle2, CreditCard, LogOut, Search, Server, TrendingUp, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { BASE } from "../api";
import { Aviso, Botao, Campo, cn } from "../ui/base";

type Cliente = {
  id: string; empresa: string; documento: string | null; dono: string | null; email: string | null; demonstracao: boolean; ativo: boolean; criado_em: number;
  plano: string; periodo: string | null; cobranca: string; forma: string | null; valido_ate: number | null; valor_mes: number; rendeu: number;
  lojas: number; usuarios: number; point: number; smartpos: number; segmento: string;
  maquina: { tipo: string; endereco: string | null; status: string; versao: string | null };
  vendas_30d: number; faturamento_30d: number; ticket_medio_30d: number; ultima_venda: number | null;
  encerrada_em?: number | null; dados_excluidos_em?: number | null;
  cancelamento?: { tipo: string; motivo: string; detalhe: string | null; momento: number } | null;
};
type Resumo = {
  clientes_pagantes: number; demonstracoes: number; total_empresas: number; mrr: number; ticket_medio: number; rendeu_total: number;
  smartpos: number; smartpos_sobra: number; por_plano: Record<string, number>; por_segmento: Record<string, number>;
  maquinas: { nome: string; papel: string; custo: number; endereco: string | null; status: string; versao?: string | null; ultimo_backup?: number | null }[]; custo_maquinas: number; maquinas_proprias: number; versao_central: string | null;
  alertas?: { tipo: string; texto: string }[];
};

const CHAVE = "caixai.painel";
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const data = (t: number | null) => (t ? new Date(t).toLocaleDateString("pt-BR") : "—");

async function pedir<T>(caminho: string, token: string): Promise<T> {
  const r = await fetch(`${BASE}${caminho}`, { headers: { authorization: `Painel ${token}` } });
  if (r.status === 401) throw new Error("sair");
  if (!r.ok) throw new Error("falhou");
  return r.json() as Promise<T>;
}

export function PainelInterno() {
  const [token, setToken] = useState(() => sessionStorage.getItem(CHAVE));
  if (!token) return <Entrar aoEntrar={(t) => (sessionStorage.setItem(CHAVE, t), setToken(t))} />;
  return <Conteudo token={token} aoSair={() => (sessionStorage.removeItem(CHAVE), setToken(null))} />;
}

function Entrar({ aoEntrar }: { aoEntrar: (t: string) => void }) {
  const [u, setU] = useState("");
  const [s, setS] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const entrar = async () => {
    setOcupado(true);
    setErro(null);
    try {
      const r = await fetch(`${BASE}/v1/painel/entrar`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ usuario: u, senha: s }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.mensagem ?? "Não deu certo.");
      aoEntrar(j.token);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não deu certo.");
    } finally {
      setOcupado(false);
    }
  };
  return (
    <div className="grid min-h-dvh place-items-center bg-[#0A0A0C] p-4">
      <div className="w-full max-w-sm rounded-3xl bg-white p-8 shadow-2xl">
        <div className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Gesthor · painel</div>
        <h1 className="mt-2 text-2xl font-bold">Entrar</h1>
        <p className="mb-6 text-sm text-zinc-500">Só para os sócios da Rangel Tech.</p>
        <div className="flex flex-col gap-3">
          <Campo rotulo="Usuário" value={u} onChange={(e) => setU(e.target.value)} autoFocus />
          <Campo rotulo="Senha" type="password" value={s} onChange={(e) => setS(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void entrar()} />
          {erro && <Aviso>{erro}</Aviso>}
          <Botao carregando={ocupado} onClick={() => void entrar()}>Entrar</Botao>
        </div>
      </div>
    </div>
  );
}

function Conteudo({ token, aoSair }: { token: string; aoSair: () => void }) {
  const opcoes = { retry: false, refetchInterval: 60_000 } as const;
  const resumo = useQuery({ queryKey: ["painel-resumo"], queryFn: () => pedir<Resumo>("/v1/painel/resumo", token), ...opcoes });
  const clientes = useQuery({ queryKey: ["painel-clientes"], queryFn: () => pedir<Cliente[]>("/v1/painel/clientes", token), ...opcoes });
  const [busca, setBusca] = useState("");
  const [verDemo, setVerDemo] = useState(false);
  const [aberto, setAberto] = useState<Cliente | null>(null);
  if ((resumo.error as Error | null)?.message === "sair" || (clientes.error as Error | null)?.message === "sair") aoSair();
  const lista = useMemo(() => {
    const q = busca.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    return (clientes.data ?? [])
      .filter((c) => verDemo || !c.demonstracao)
      .filter((c) => !q || `${c.empresa} ${c.dono ?? ""} ${c.email ?? ""} ${c.segmento} ${c.plano}`.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().includes(q))
      .sort((a, b) => b.valor_mes - a.valor_mes || b.faturamento_30d - a.faturamento_30d);
  }, [clientes.data, busca, verDemo]);
  const r = resumo.data;
  return (
    <div className="min-h-dvh bg-zinc-50">
      <header className="sticky top-0 z-20 border-b border-zinc-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-[#2ECF94]">Gesthor · painel interno</div>
            <div className="text-sm text-zinc-500">Versão da nuvem: {r?.versao_central ?? "—"}</div>
          </div>
          <button type="button" onClick={aoSair} className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-100"><LogOut className="size-4" /> Sair</button>
        </div>
      </header>
      <main className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-6">
        {!r && <div className="grid gap-4 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="esqueleto h-28" />)}</div>}
        {r && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <Numero icone={TrendingUp} rotulo="Recorrência por mês" valor={brl(r.mrr)} extra={`${r.clientes_pagantes} clientes pagantes`} destaque />
              <Numero icone={Users} rotulo="Ticket médio" valor={brl(r.ticket_medio)} extra="por cliente pagante" />
              <Numero icone={Building2} rotulo="Já recebido (estimado)" valor={brl(r.rendeu_total)} extra="mensalidade × meses" />
              <Numero icone={CreditCard} rotulo="Smart POS ativas" valor={String(r.smartpos)} extra={`sobra ${brl(r.smartpos_sobra)}/mês`} />
              <Numero icone={Server} rotulo="Máquinas" valor={brl(r.custo_maquinas)} extra={`${r.maquinas.length} máquinas, ${r.maquinas_proprias} de cliente`} />
            </div>
            <Alertas itens={r.alertas ?? []} />
            <div className="grid gap-4 lg:grid-cols-3">
              <Bloco titulo="Clientes por plano">{Object.entries(r.por_plano).map(([k, v]) => <Barra key={k} nome={k} valor={v} max={Math.max(1, ...Object.values(r.por_plano))} />)}{!Object.keys(r.por_plano).length && <Vazio />}</Bloco>
              <Bloco titulo="Empresas por segmento">{Object.entries(r.por_segmento).sort((a, b) => b[1] - a[1]).map(([k, v]) => <Barra key={k} nome={k} valor={v} max={Math.max(1, ...Object.values(r.por_segmento))} />)}{!Object.keys(r.por_segmento).length && <Vazio />}</Bloco>
              <Bloco titulo="Máquinas e custo">
                {r.maquinas.map((m) => (
                  <div key={m.nome} className="flex items-center justify-between gap-3 border-b border-zinc-100 py-2 text-sm last:border-0">
                    <div className="min-w-0"><div className="truncate font-medium">{m.nome}</div><div className="truncate text-xs text-zinc-500">{m.papel}{m.endereco ? ` · ${m.endereco.replace("https://", "")}` : ""}</div>{m.endereco ? <div className="truncate text-xs text-zinc-500">{m.versao ?? "sem versão"} · {m.ultimo_backup ? `backup ${dataHora(m.ultimo_backup)}` : "sem backup ainda"}</div> : null}</div>
                    <div className="shrink-0 text-right tabular-nums"><div>{brl(m.custo)}</div><div className="text-xs text-zinc-500">{m.status}</div></div>
                  </div>
                ))}
              </Bloco>
            </div>
          </>
        )}
        <div className="rounded-2xl border border-zinc-200 bg-white">
          <div className="flex flex-wrap items-center gap-3 border-b border-zinc-100 p-4">
            <h2 className="text-lg font-semibold">Clientes</h2>
            <label className="relative ml-auto w-full max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Empresa, dono, e-mail, segmento ou plano" className="h-10 w-full rounded-xl border border-zinc-200 pl-9 pr-3 text-sm" />
            </label>
            <label className="flex items-center gap-2 text-sm text-zinc-600"><input type="checkbox" checked={verDemo} onChange={(e) => setVerDemo(e.target.checked)} /> mostrar demonstrações</label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-zinc-100 text-left text-xs uppercase tracking-wide text-zinc-500">
                {["Empresa", "Plano", "Cobrança", "Por mês", "Já rendeu", "Lojas", "Usuários", "Maquininhas", "Segmento", "Máquina", "Vendas 30 dias", "Ticket dele"].map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}
              </tr></thead>
              <tbody>
                {clientes.isLoading && <tr><td colSpan={12} className="p-4"><div className="esqueleto h-24" /></td></tr>}
                {lista.map((c) => (
                  <tr key={c.id} onClick={() => setAberto(c)} className="cursor-pointer border-b border-zinc-50 hover:bg-zinc-50">
                    <td className="px-3 py-2"><div className="font-medium">{c.empresa}</div><div className="text-xs text-zinc-500">{c.dono ?? "—"} · {c.email ?? ""}</div></td>
                    <td className="px-3 py-2 capitalize">{c.plano}{c.periodo ? <span className="text-xs text-zinc-500"> · {c.periodo}</span> : null}</td>
                    <td className="px-3 py-2"><span className={cn("rounded-full px-2 py-0.5 text-xs", c.cobranca === "ativa" ? "bg-emerald-100 text-emerald-800" : c.cobranca === "recusada" ? "bg-amber-100 text-amber-800" : "bg-zinc-100 text-zinc-600")}>{c.cobranca}</span></td>
                    <td className="px-3 py-2 tabular-nums">{brl(c.valor_mes)}</td>
                    <td className="px-3 py-2 tabular-nums">{brl(c.rendeu)}</td>
                    <td className="px-3 py-2 tabular-nums">{c.lojas}</td>
                    <td className="px-3 py-2 tabular-nums">{c.usuarios}</td>
                    <td className="px-3 py-2 text-xs">{c.point ? `${c.point} Point` : ""}{c.point && c.smartpos ? " · " : ""}{c.smartpos ? `${c.smartpos} Smart POS` : ""}{!c.point && !c.smartpos ? "—" : ""}</td>
                    <td className="px-3 py-2 text-xs">{c.segmento}</td>
                    <td className="px-3 py-2 text-xs">{c.maquina.tipo}{c.maquina.versao ? ` · ${c.maquina.versao}` : ""}</td>
                    <td className="px-3 py-2 tabular-nums">{brl(c.faturamento_30d)}<div className="text-xs text-zinc-500">{c.vendas_30d} vendas</div></td>
                    <td className="px-3 py-2 tabular-nums">{brl(c.ticket_medio_30d)}</td>
                  </tr>
                ))}
                {clientes.isSuccess && !lista.length && <tr><td colSpan={12} className="p-6 text-center text-zinc-500">Nenhum cliente com esse filtro.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </main>
      {aberto && <RaioX c={aberto} token={token} aoFechar={() => setAberto(null)} aoMudar={() => (setAberto(null), void clientes.refetch())} />}
    </div>
  );
}

function RaioX({ c, token, aoFechar, aoMudar }: { c: Cliente; token: string; aoFechar: () => void; aoMudar: () => void }) {
  const [erro, setErro] = useState<string | null>(null);
  const acao = async (caminho: string, corpo: unknown) => {
    setErro(null);
    const r = await fetch(`${BASE}${caminho}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Painel ${token}` }, body: JSON.stringify(corpo) });
    if (!r.ok) return setErro(((await r.json().catch(() => ({}))) as { mensagem?: string }).mensagem ?? "Não deu certo.");
    aoMudar();
  };
  const reativar = () => {
    const motivo = window.prompt("Motivo para reativar (fica registrado):");
    if (motivo && motivo.trim().length >= 3) void acao(`/v1/painel/empresas/${c.id}/reativar`, { motivo: motivo.trim() });
  };
  const excluir = () => {
    const pedido = window.prompt("Exclusão dos dados pessoais (LGPD). Clientes e usuários serão anonimizados; documentos fiscais ficam. Descreva o pedido do titular (data, canal):");
    if (!pedido || pedido.trim().length < 3) return;
    if (window.prompt("Para confirmar, digite EXCLUIR") !== "EXCLUIR") return;
    void acao(`/v1/painel/empresas/${c.id}/excluir-dados`, { confirmacao: "EXCLUIR", pedido: pedido.trim() });
  };
  const linhas: [string, string][] = [
    ["Empresa", c.empresa], ["CPF/CNPJ", c.documento ?? "—"], ["Dono", `${c.dono ?? "—"} (${c.email ?? "sem e-mail"})`], ["Cliente desde", data(c.criado_em)],
    ["Plano", `${c.plano}${c.periodo ? ` (${c.periodo})` : ""}`], ["Cobrança", `${c.cobranca}${c.forma ? ` pela ${c.forma}` : ""}${c.valido_ate ? `, vale até ${data(c.valido_ate)}` : ""}`],
    ["Rende por mês", brl(c.valor_mes)], ["Já rendeu (estimado)", brl(c.rendeu)],
    ["Lojas", String(c.lojas)], ["Usuários ativos", String(c.usuarios)], ["Maquininhas", `${c.point} Point do Mercado Pago, ${c.smartpos} Smart POS (R$ 45 cada)`],
    ["Segmento (pelo uso)", c.segmento], ["Máquina", `${c.maquina.tipo}${c.maquina.endereco ? ` · ${c.maquina.endereco}` : ""}${c.maquina.versao ? ` · versão ${c.maquina.versao}` : ""}`],
    ["Vendas do cliente em 30 dias", `${c.vendas_30d} vendas, ${brl(c.faturamento_30d)}`], ["Ticket médio dele", brl(c.ticket_medio_30d)], ["Última venda", data(c.ultima_venda)],
  ];
  return (
    <div className="fixed inset-0 z-30 flex justify-end bg-zinc-950/30 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && aoFechar()}>
      <div className="entrar h-full w-full max-w-lg overflow-y-auto bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-start justify-between">
          <div><div className="text-xs font-bold uppercase tracking-wider text-[#2ECF94]">Raio-x do cliente</div><h2 className="text-2xl font-bold">{c.empresa}</h2></div>
          <button type="button" onClick={aoFechar} className="rounded-xl px-3 py-2 text-sm hover:bg-zinc-100">Fechar</button>
        </div>
        {(c.encerrada_em || c.cancelamento) && (
          <div className="mb-4 flex flex-col gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            {c.encerrada_em && <div className="font-semibold">Conta encerrada em {data(c.encerrada_em)}{c.dados_excluidos_em ? ` · dados pessoais excluídos em ${data(c.dados_excluidos_em)}` : ""}</div>}
            {c.cancelamento && (
              <div>
                Último pedido: {c.cancelamento.tipo} · motivo {c.cancelamento.motivo}
                {c.cancelamento.detalhe ? ` · "${c.cancelamento.detalhe}"` : ""} · {data(c.cancelamento.momento)}
              </div>
            )}
            {c.encerrada_em && (
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={reativar} className="rounded-xl bg-zinc-900 px-3 py-2 text-white">Reativar empresa</button>
                {!c.dados_excluidos_em && <button type="button" onClick={excluir} className="rounded-xl border border-red-300 px-3 py-2 text-red-700">Excluir dados pessoais</button>}
              </div>
            )}
            {erro && <div className="text-red-700">{erro}</div>}
          </div>
        )}
        <dl className="divide-y divide-zinc-100">
          {linhas.map(([k, v]) => <div key={k} className="grid grid-cols-[170px_1fr] gap-3 py-2.5 text-sm"><dt className="text-zinc-500">{k}</dt><dd className="font-medium">{v}</dd></div>)}
        </dl>
      </div>
    </div>
  );
}

function Numero({ icone: I, rotulo, valor, extra, destaque }: { icone: typeof Users; rotulo: string; valor: string; extra: string; destaque?: boolean }) {
  return (
    <div className={cn("rounded-2xl border p-5", destaque ? "border-[#2ECF94]/30 bg-[#FFF1E8]" : "border-zinc-200 bg-white")}>
      <div className="flex items-center gap-2 text-sm text-zinc-500"><I className="size-4" /> {rotulo}</div>
      <div className={cn("mt-2 text-2xl font-bold tabular-nums", destaque && "text-[#C2410C]")}>{valor}</div>
      <div className="text-xs text-zinc-500">{extra}</div>
    </div>
  );
}
function Bloco({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return <div className="rounded-2xl border border-zinc-200 bg-white p-5"><div className="mb-3 font-semibold">{titulo}</div>{children}</div>;
}
function Barra({ nome, valor, max }: { nome: string; valor: number; max: number }) {
  return (
    <div className="grid grid-cols-[minmax(0,150px)_1fr_auto] items-center gap-3 py-1 text-sm">
      <span className="truncate">{nome.charAt(0).toUpperCase() + nome.slice(1)}</span>
      <div className="h-2.5 rounded-full bg-zinc-100"><div className="h-2.5 rounded-full bg-zinc-900" style={{ width: `${(valor / max) * 100}%` }} /></div>
      <span className="tabular-nums">{valor}</span>
    </div>
  );
}
function Alertas({ itens }: { itens: { tipo: string; texto: string }[] }) {
  if (!itens.length)
    return <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3 text-sm text-emerald-800"><CheckCircle2 className="size-4" /> Nada precisa de atenção agora.</div>;
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
      <div className="mb-2 flex items-center gap-2 font-semibold text-amber-900"><AlertTriangle className="size-4" /> Precisa de atenção ({itens.length})</div>
      <ul className="flex flex-col gap-1 text-sm text-amber-900">{itens.map((a, i) => <li key={i}>{a.texto}</li>)}</ul>
    </div>
  );
}
const dataHora = (ms: number) => new Date(ms).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
function Vazio() {
  return <div className="text-sm text-zinc-500">Ainda sem clientes pagantes.</div>;
}
