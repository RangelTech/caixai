/**
 * Farmácia (spec 73 §8.5) nas telas: seção "Medicamento" no cadastro (aparece quando o NCM é de medicamento) e a entrada
 * de estoque com lote e validade.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Pill } from "lucide-react";
import { useState } from "react";
import { api, BASE, ErroApi, token } from "../api";
import { Aviso, Botao, Campo, cn } from "../ui/base";
import { CampoDinheiro, reais } from "../ui/numeros";
import { BuscaProduto } from "./Composicao";

interface DadosFarmacia {
  registro_ms: string | null;
  pmc: number | null;
  tarja: string;
  retem_receita: boolean;
  lista_344: string | null;
  controla_lote: boolean;
  principio_ativo: string | null;
  unidade_sngpc?: string | null;
}

const TARJAS: [string, string][] = [
  ["sem", "Sem tarja (MIP)"],
  ["vermelha", "Vermelha"],
  ["vermelha_retencao", "Vermelha, retém receita"],
  ["preta", "Preta"],
];
const LISTAS: [string, string][] = [
  ["", "Não é controlado"],
  ["ANTIMICROBIANO", "Antibiótico (RDC 471)"],
  ["C1", "C1 · controle especial"],
  ["C5", "C5 · anabolizante"],
  ["B1", "B1 · psicotrópico"],
  ["B2", "B2 · anorexígeno"],
  ["A1", "A1 · entorpecente"],
  ["A2", "A2"],
  ["A3", "A3 · psicotrópico"],
  ["C2", "C2 · retinoide"],
  ["C3", "C3 · imunossupressor"],
  ["C4", "C4 · antirretroviral"],
];

export function FarmaciaProduto({ produtoId, ncm, preco }: { produtoId: string; ncm: string; preco: number }) {
  const qc = useQueryClient();
  const dados = useQuery({ queryKey: ["farmacia", produtoId], queryFn: () => api<DadosFarmacia | null>("GET", `/v1/produtos/${produtoId}/farmacia`) });
  const [aberto, setAberto] = useState(false);
  const [ed, setEd] = useState<DadosFarmacia | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro" | "info"; texto: string } | null>(null);
  const salvar = useMutation({
    mutationFn: (d: DadosFarmacia) => api<{ aviso: string | null }>("PUT", `/v1/produtos/${produtoId}/farmacia`, { ...d, lista_344: d.lista_344 || null, registro_ms: d.registro_ms || null }),
    onSuccess: (r) => (setEd(null), setMsg(r.aviso ? { tipo: "info", texto: r.aviso } : { tipo: "ok", texto: "Dados do medicamento salvos." }), void qc.invalidateQueries({ queryKey: ["farmacia", produtoId] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  // só aparece para medicamento (NCM do capítulo 30) ou para quem já tem os dados
  if (!ncm.replace(/\D/g, "").startsWith("30") && !dados.data) return null;
  const d: DadosFarmacia = ed ?? dados.data ?? { registro_ms: "", pmc: null, tarja: "sem", retem_receita: false, lista_344: null, controla_lote: true, principio_ativo: "" };
  const mudar = (x: Partial<DadosFarmacia>) => setEd({ ...d, ...x });
  const chip = (ativo: boolean) => cn("h-9 rounded-full border px-3.5 text-sm transition", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-700 hover:border-zinc-300");
  return (
    <div className="rounded-2xl border border-zinc-200 bg-white">
      <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto} className="flex w-full items-center gap-3 px-6 py-4 text-left">
        <Pill className="size-5 text-zinc-500" aria-hidden />
        <span className="flex-1">
          <span className="block font-semibold">Medicamento</span>
          <span className="block text-sm text-zinc-500">{dados.data ? `${dados.data.lista_344 ? `Controlado (${dados.data.lista_344})` : "Não controlado"} · ${dados.data.controla_lote ? "controla lote" : "sem lote"}${dados.data.pmc ? ` · PMC ${reais(dados.data.pmc)}` : ""}` : "Registro na ANVISA, PMC, tarja, receita e lote."}</span>
        </span>
        <ChevronDown className={cn("size-5 text-zinc-400 transition", aberto && "rotate-180")} aria-hidden />
      </button>
      {aberto && (
        <div className="flex flex-col gap-5 border-t border-zinc-100 px-6 py-5">
          {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo rotulo="Registro na ANVISA (13 números)" inputMode="numeric" value={d.registro_ms ?? ""} onChange={(e) => mudar({ registro_ms: e.target.value })} />
            <Campo rotulo="Princípio ativo" value={d.principio_ativo ?? ""} onChange={(e) => mudar({ principio_ativo: e.target.value })} />
          </div>
          <CampoDinheiro rotulo="PMC (preço máximo ao consumidor, tabela CMED)" valor={d.pmc} aoMudar={(v) => mudar({ pmc: v })} ajuda={d.pmc && preco > d.pmc ? `O preço de venda (${reais(preco)}) está acima do PMC.` : "O sistema avisa se o preço passar do máximo."} />
          <div>
            <div className="mb-2 text-sm font-medium text-zinc-700">Tarja</div>
            <div className="flex flex-wrap gap-2">
              {TARJAS.map(([v, n]) => (
                <button key={v} type="button" onClick={() => mudar({ tarja: v, ...(v === "vermelha_retencao" ? { retem_receita: true } : {}) })} className={chip(d.tarja === v)}>
                  {n}
                </button>
              ))}
            </div>
          </div>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
            Controle especial (Portaria 344 / antibiótico)
            <select value={d.lista_344 ?? ""} onChange={(e) => mudar({ lista_344: e.target.value || null })} className="h-12 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]">
              {LISTAS.map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
            <span className="text-xs font-normal text-zinc-500">Controlado sempre retém receita e controla lote; entra no livro de controlados (SNGPC).</span>
          </label>
          {d.lista_344 && (
            <div>
              <div className="mb-2 text-sm font-medium text-zinc-700">Embalagem (SNGPC)</div>
              <div className="flex flex-wrap gap-2">
                {[
                  ["1", "Caixa"],
                  ["2", "Frasco"],
                ].map(([v, n]) => (
                  <button key={v} type="button" onClick={() => mudar({ unidade_sngpc: v ?? null })} className={chip((d.unidade_sngpc ?? "1") === v)}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-6 text-[15px]">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-5 accent-zinc-900" checked={d.retem_receita || !!d.lista_344} disabled={!!d.lista_344} onChange={(e) => mudar({ retem_receita: e.target.checked })} /> Retém receita no caixa
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-5 accent-zinc-900" checked={d.controla_lote || !!d.lista_344} disabled={!!d.lista_344} onChange={(e) => mudar({ controla_lote: e.target.checked })} /> Controla lote e validade
            </label>
          </div>
          <div className="flex justify-end">
            <Botao disabled={!ed} carregando={salvar.isPending} onClick={() => (setMsg(null), salvar.mutate(d))}>
              Salvar medicamento
            </Botao>
          </div>
        </div>
      )}
    </div>
  );
}

/** Entrada de estoque com lote e validade (medicamento, alimento). A nota do distribuidor (XML) já traz isso sozinha. */
export function EntradaLote({ aoFechar }: { aoFechar: () => void }) {
  const qc = useQueryClient();
  const [produto, setProduto] = useState<{ id: string; descricao: string; unidade: string } | null>(null);
  const [lote, setLote] = useState("");
  const [validade, setValidade] = useState("");
  const [qtd, setQtd] = useState("");
  const [custo, setCusto] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const lotes = useQuery({ queryKey: ["lotes", produto?.id], queryFn: () => api<{ lote: string; validade: string; saldo: number; dias: number }[]>("GET", `/v1/estoque/lotes?produto_id=${produto!.id}`), enabled: !!produto });
  const quantidade = Math.round(Number(qtd.replace(",", ".")) * 1000) || 0;
  const enviar = useMutation({
    mutationFn: () => api("POST", "/v1/estoque/lotes/entrada", { produto_id: produto!.id, lote: lote.trim(), validade, quantidade, ...(custo != null ? { custo_unitario: custo } : {}) }),
    onSuccess: () => (setMsg({ tipo: "ok", texto: `Lote ${lote} lançado.` }), setLote(""), setQtd(""), setValidade(""), void qc.invalidateQueries({ queryKey: ["lotes", produto?.id] }), void qc.invalidateQueries({ queryKey: ["estoque"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível lançar." }),
  });
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-950/50 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="Entrada com lote">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 rounded-3xl bg-white p-6 sm:p-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">Entrada com lote e validade</h2>
            <p className="text-sm text-zinc-500">A venda sai do lote que vence primeiro e o caixa não deixa vender lote vencido.</p>
          </div>
          <Botao variante="secundario" onClick={aoFechar}>
            Fechar
          </Botao>
        </div>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        {produto ? (
          <div className="flex h-11 items-center justify-between rounded-xl border border-zinc-900 px-4">
            <span className="truncate font-medium">{produto.descricao}</span>
            <button type="button" onClick={() => setProduto(null)} className="text-sm text-zinc-500 underline">
              trocar
            </button>
          </div>
        ) : (
          <BuscaProduto excluir={[]} placeholder="Produto (nome ou código)" aoEscolher={(p) => setProduto(p)} />
        )}
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Lote" value={lote} onChange={(e) => setLote(e.target.value.toUpperCase())} />
          <Campo rotulo="Validade" type="date" value={validade} onChange={(e) => setValidade(e.target.value)} />
          <Campo rotulo={`Quantidade${produto ? ` (${produto.unidade.toLowerCase()})` : ""}`} inputMode="decimal" value={qtd} onChange={(e) => setQtd(e.target.value)} />
          <CampoDinheiro rotulo="Custo unitário (opcional)" valor={custo} aoMudar={setCusto} />
        </div>
        <Botao disabled={!produto || !lote.trim() || !validade || !quantidade} carregando={enviar.isPending} onClick={() => (setMsg(null), enviar.mutate())}>
          Lançar entrada
        </Botao>
        {produto && (lotes.data ?? []).length > 0 && (
          <div className="flex flex-col gap-1.5 border-t border-zinc-100 pt-4 text-sm">
            <div className="font-semibold">Lotes deste produto</div>
            {lotes.data!.map((l) => (
              <div key={l.lote} className="flex justify-between gap-3">
                <span>
                  {l.lote} · vence {l.validade.split("-").reverse().join("/")}
                </span>
                <span className={cn("tabular-nums", l.dias < 0 ? "font-semibold text-red-700" : l.dias <= 30 ? "text-amber-700" : "text-zinc-600")}>
                  {(l.saldo / 1000).toLocaleString("pt-BR")} {l.dias < 0 ? "· vencido" : `· ${l.dias} dias`}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface EnvioSngpc {
  id: string;
  tipo: string;
  inicio: string;
  fim: string;
  hash: string | null;
  status: string;
  mensagem: string | null;
  momento: number;
}
const br = (d: string) => d.split("-").reverse().join("/");
const MOTIVOS: [string, string][] = [
  ["3", "Vencimento"],
  ["2", "Avaria"],
  ["1", "Furto ou roubo"],
  ["10", "Devolução ao fornecedor"],
  ["9", "Recolhimento do fabricante"],
  ["4", "Apreensão pela Vigilância"],
  ["8", "Desvio de qualidade"],
  ["6", "Coleta para controle de qualidade"],
  ["5", "Perda no processo"],
  ["7", "Exclusão da Portaria 344"],
];

/**
 * SNGPC (ANVISA): o farmacêutico responsável cadastra o login uma vez; a cada período o sistema monta o arquivo pelo
 * estoque (notas de compra, vendas com receita, perdas), mostra o que falta e envia pela API da ANVISA.
 */
export function SngpcPainel({ aoFechar }: { aoFechar: () => void }) {
  const qc = useQueryClient();
  const hoje = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
  const semana = new Date(Date.now() - 3 * 3_600_000 - 6 * 86_400_000).toISOString().slice(0, 10);
  const [inicio, setInicio] = useState(semana);
  const [fim, setFim] = useState(hoje);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro" | "info"; texto: string } | null>(null);
  const [cfgEd, setCfgEd] = useState<{ cpf_rt: string; nome_rt: string; email: string; usuario: string; senha: string } | null>(null);
  const [perda, setPerda] = useState(false);
  const cfg = useQuery({ queryKey: ["sngpc-config"], queryFn: () => api<{ cpf_rt: string; nome_rt: string | null; email: string | null; usuario: string | null; tem_senha: boolean } | null>("GET", "/v1/farmacia/sngpc/config") });
  const previa = useQuery({ queryKey: ["sngpc-previa", inicio, fim], queryFn: () => api<{ entradas: number; vendas: number; perdas: number; controlados: number; pendencias: { quando: string; produto: string; falta: string[] }[] }>("GET", `/v1/farmacia/sngpc/previa?inicio=${inicio}&fim=${fim}`), enabled: inicio <= fim });
  const envios = useQuery({ queryKey: ["sngpc-envios"], queryFn: () => api<EnvioSngpc[]>("GET", "/v1/farmacia/sngpc/envios") });
  const salvarCfg = useMutation({
    mutationFn: () => api("PUT", "/v1/farmacia/sngpc/config", { cpf_rt: cfgEd!.cpf_rt, nome_rt: cfgEd!.nome_rt || null, email: cfgEd!.email || null, usuario: cfgEd!.usuario || null, ...(cfgEd!.senha ? { senha: cfgEd!.senha } : {}) }),
    onSuccess: () => (setCfgEd(null), setMsg({ tipo: "ok", texto: "Farmacêutico e login do SNGPC salvos." }), void qc.invalidateQueries({ queryKey: ["sngpc-config"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  const enviar = useMutation({
    mutationFn: (tipo: "movimentacao" | "inventario") => api<{ status: string; hash: string | null; mensagem: string }>("POST", "/v1/farmacia/sngpc/enviar", { tipo, inicio, ...(tipo === "movimentacao" ? { fim } : {}) }),
    onSuccess: (r) => (setMsg({ tipo: "ok", texto: `Arquivo entregue à ANVISA${r.hash ? ` (protocolo ${r.hash})` : ""}. A validação sai em alguns minutos: use "Consultar".` }), void qc.invalidateQueries({ queryKey: ["sngpc-envios"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível enviar." }),
  });
  const consultar = useMutation({
    mutationFn: (id: string) => api<{ status: string }>("POST", `/v1/farmacia/sngpc/envios/${id}/consultar`),
    onSuccess: (r) => (setMsg({ tipo: r.status === "validado" ? "ok" : "info", texto: r.status === "validado" ? "A ANVISA validou o arquivo." : r.status === "invalido" ? "A ANVISA recusou o arquivo: veja a mensagem no histórico." : "Ainda em processamento na ANVISA." }), void qc.invalidateQueries({ queryKey: ["sngpc-envios"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível consultar." }),
  });
  async function baixar(tipo: "movimentacao" | "inventario") {
    const r = await fetch(`${BASE}/v1/farmacia/sngpc/arquivo?tipo=${tipo}&inicio=${inicio}&fim=${fim}`, { headers: { authorization: `Bearer ${token.ler() ?? ""}` } });
    if (!r.ok) {
      const e = (await r.json().catch(() => null)) as { mensagem?: string } | null;
      setMsg({ tipo: "erro", texto: e?.mensagem ?? "Não foi possível gerar o arquivo." });
      return;
    }
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `sngpc_${tipo}_${inicio}_${fim}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  }
  const c = cfg.data;
  const ed = cfgEd ?? { cpf_rt: c?.cpf_rt ?? "", nome_rt: c?.nome_rt ?? "", email: c?.email ?? "", usuario: c?.usuario ?? "", senha: "" };
  const pend = previa.data?.pendencias ?? [];
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-950/50 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="SNGPC">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 rounded-3xl bg-white p-6 sm:p-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">SNGPC (ANVISA)</h2>
            <p className="text-sm text-zinc-500">Escrituração dos controlados e antibióticos, montada pelo estoque e enviada direto para a ANVISA.</p>
          </div>
          <Botao variante="secundario" onClick={aoFechar}>
            Fechar
          </Botao>
        </div>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}

        <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-5">
          <div className="font-semibold">Farmacêutico responsável</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo rotulo="CPF" inputMode="numeric" value={ed.cpf_rt} onChange={(e) => setCfgEd({ ...ed, cpf_rt: e.target.value })} />
            <Campo rotulo="Nome" value={ed.nome_rt} onChange={(e) => setCfgEd({ ...ed, nome_rt: e.target.value })} />
            <Campo rotulo="E-mail cadastrado no SNGPC" type="email" autoComplete="off" value={ed.email} onChange={(e) => setCfgEd({ ...ed, email: e.target.value })} />
            <Campo rotulo="Usuário do SNGPC" autoComplete="off" name="sngpc-usuario" value={ed.usuario} onChange={(e) => setCfgEd({ ...ed, usuario: e.target.value })} />
            <Campo rotulo={c?.tem_senha ? "Senha do SNGPC (deixe em branco para manter)" : "Senha do SNGPC"} type="password" autoComplete="new-password" name="sngpc-senha" value={ed.senha} onChange={(e) => setCfgEd({ ...ed, senha: e.target.value })} />
          </div>
          <div className="flex justify-end">
            <Botao disabled={!cfgEd || ed.cpf_rt.replace(/\D/g, "").length !== 11} carregando={salvarCfg.isPending} onClick={() => (setMsg(null), salvarCfg.mutate())}>
              Salvar
            </Botao>
          </div>
        </section>

        <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 p-5">
          <div className="font-semibold">Período</div>
          <div className="grid grid-cols-2 gap-3">
            <Campo rotulo="De" type="date" value={inicio} max={fim} onChange={(e) => setInicio(e.target.value)} />
            <Campo rotulo="Até" type="date" value={fim} max={hoje} onChange={(e) => setFim(e.target.value)} />
          </div>
          {previa.data && (
            <div className="grid grid-cols-3 gap-3 text-center">
              {[
                ["Entradas", previa.data.entradas],
                ["Vendas com receita", previa.data.vendas],
                ["Perdas", previa.data.perdas],
              ].map(([n, v]) => (
                <div key={n} className="rounded-2xl bg-zinc-50 p-3">
                  <div className="text-2xl font-bold tabular-nums">{v}</div>
                  <div className="text-sm text-zinc-500">{n}</div>
                </div>
              ))}
            </div>
          )}
          {pend.length > 0 ? (
            <div className="flex flex-col gap-2 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">
              <div className="font-semibold">Falta completar antes de enviar ({pend.length})</div>
              {pend.slice(0, 12).map((p, i) => (
                <div key={i}>
                  {br(p.quando)} · {p.produto}: {p.falta.join(", ")}
                </div>
              ))}
            </div>
          ) : (
            previa.data && <Aviso tipo="ok">Tudo completo para o período.</Aviso>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Botao variante="secundario" onClick={() => void baixar("movimentacao")}>
              Baixar o arquivo
            </Botao>
            <Botao variante="secundario" onClick={() => setPerda(true)}>
              Lançar perda
            </Botao>
            <Botao variante="secundario" carregando={enviar.isPending && enviar.variables === "inventario"} onClick={() => (setMsg(null), enviar.mutate("inventario"))} title="Primeiro envio: o saldo de cada lote no dia inicial">
              Enviar inventário inicial
            </Botao>
            <Botao disabled={pend.length > 0 || !c} carregando={enviar.isPending && enviar.variables === "movimentacao"} onClick={() => (setMsg(null), enviar.mutate("movimentacao"))}>
              Enviar para a ANVISA
            </Botao>
          </div>
        </section>

        {(envios.data ?? []).length > 0 && (
          <section className="flex flex-col gap-2">
            <div className="font-semibold">Envios</div>
            {envios.data!.map((e) => (
              <div key={e.id} className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 px-4 py-3 text-sm">
                <span>
                  {e.tipo === "inventario" ? "Inventário" : "Movimentação"} {br(e.inicio)}
                  {e.fim !== e.inicio ? ` a ${br(e.fim)}` : ""}
                  {e.mensagem && <span className="block text-xs text-zinc-500">{e.mensagem.slice(0, 160)}</span>}
                </span>
                <span className="flex items-center gap-3">
                  <span className={cn("font-medium", e.status === "validado" ? "text-emerald-700" : e.status === "invalido" || e.status === "recusado" ? "text-red-700" : "text-zinc-600")}>{{ enviado: "Na ANVISA", validado: "Validado", invalido: "Recusado", recusado: "Recusado" }[e.status] ?? e.status}</span>
                  {e.status === "enviado" && (
                    <Botao variante="secundario" carregando={consultar.isPending && consultar.variables === e.id} onClick={() => consultar.mutate(e.id)}>
                      Consultar
                    </Botao>
                  )}
                </span>
              </div>
            ))}
          </section>
        )}
      </div>
      {perda && <PerdaControlado aoFechar={() => (setPerda(false), void qc.invalidateQueries({ queryKey: ["sngpc-previa"] }))} />}
    </div>
  );
}

/** Perda de controlado: sai pelo lote, com o motivo que a ANVISA pede. */
function PerdaControlado({ aoFechar }: { aoFechar: () => void }) {
  const [produto, setProduto] = useState<{ id: string; descricao: string; unidade: string } | null>(null);
  const [lote, setLote] = useState("");
  const [qtd, setQtd] = useState("");
  const [motivo, setMotivo] = useState("3");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const lotes = useQuery({ queryKey: ["lotes", produto?.id], queryFn: () => api<{ lote_id: string; lote: string; validade: string; saldo: number; dias: number }[]>("GET", `/v1/estoque/lotes?produto_id=${produto!.id}`), enabled: !!produto });
  const quantidade = Math.round(Number(qtd.replace(",", ".")) * 1000) || 0;
  const lancar = useMutation({
    mutationFn: () => api("POST", "/v1/farmacia/perda", { produto_id: produto!.id, lote_id: lote, quantidade, motivo }),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Perda lançada. Ela vai no próximo arquivo do SNGPC." }), setQtd("")),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível lançar." }),
  });
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-950/50 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="Perda de controlado">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 rounded-3xl bg-white p-6 sm:p-8">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-xl font-bold">Perda de medicamento controlado</h2>
          <Botao variante="secundario" onClick={aoFechar}>
            Fechar
          </Botao>
        </div>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        {produto ? (
          <div className="flex h-11 items-center justify-between rounded-xl border border-zinc-900 px-4">
            <span className="truncate font-medium">{produto.descricao}</span>
            <button type="button" onClick={() => (setProduto(null), setLote(""))} className="text-sm text-zinc-500 underline">
              trocar
            </button>
          </div>
        ) : (
          <BuscaProduto excluir={[]} placeholder="Medicamento (nome ou código)" aoEscolher={(p) => setProduto(p)} />
        )}
        <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
          Lote
          <select value={lote} onChange={(e) => setLote(e.target.value)} className="h-12 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]" disabled={!produto}>
            <option value="">Escolha o lote</option>
            {(lotes.data ?? [])
              .filter((l) => l.saldo > 0)
              .map((l) => (
                <option key={l.lote_id} value={l.lote_id}>
                  {l.lote} · vence {br(l.validade)} · {(l.saldo / 1000).toLocaleString("pt-BR")} em estoque
                </option>
              ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Quantidade" inputMode="decimal" value={qtd} onChange={(e) => setQtd(e.target.value)} />
          <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
            Motivo
            <select value={motivo} onChange={(e) => setMotivo(e.target.value)} className="h-12 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]">
              {MOTIVOS.map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Botao disabled={!produto || !lote || !quantidade} carregando={lancar.isPending} onClick={() => (setMsg(null), lancar.mutate())}>
          Lançar perda
        </Botao>
      </div>
    </div>
  );
}
