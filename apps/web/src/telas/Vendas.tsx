import { EstornoTef } from "../ui/Tef";
import { EnviarDocumento } from "../ui/EnviarDoc";
import { NOME_FORMA, type Forma } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Exportar } from "../ui/Exportar";
import { Linha, Vazio, BuscaDaLista, useBusca } from "../ui/busca";
import { qtd, reais } from "../ui/numeros";
import { PainelLateral } from "../ui/painel";
import { SITUACAO } from "./Notas";
import { useContextoIa } from "../ia/contexto";
import { dataBr } from "./Receber";
import { TrocaVenda, TrocasDaVenda } from "../ui/TrocaVenda";

interface VendaLista {
  id: string;
  numero: number;
  status: string;
  total: number;
  desconto: number;
  momento: number;
  operador: string | null;
  cliente: string | null;
  caixa?: string | null;
}
interface VendaDetalhe extends VendaLista {
  subtotal: number;
  troco: number;
  motivo_cancelamento: string | null;
  itens: { id: string; descricao: string; quantidade: number; unidade: string; preco_unitario: number; total: number }[];
  pagamentos: { forma: string; valor: number }[];
  titulos: { parcela: number; parcelas: number; vencimento: string; valor: number; status: string }[];
  nota: { id: string; modelo: number; numero: number; chave: string | null; status: string; motivo: string | null } | null;
  /** NFS-e dos itens de serviço (venda mista tem as duas notas). */
  nfse: { id: string; modelo: number; numero: number; chave: string | null; status: string; motivo: string | null } | null;
  tem_servico: boolean;
  tem_mercadoria: boolean;
}
interface Resumo {
  quantidade: number;
  total: number;
  ticket_medio: number;
  descontos: number;
  canceladas: number;
  por_forma: Record<string, number>;
}

const PERIODOS = [
  ["hoje", "Hoje"],
  ["ontem", "Ontem"],
  ["7", "7 dias"],
  ["30", "30 dias"],
] as const;

/** Início e fim (ms) do período no horário do computador. */
export function intervalo(p: (typeof PERIODOS)[number][0], agora = new Date()): { de: number; ate: number } {
  const inicioDia = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const hoje = inicioDia(agora);
  const dia = 86_400_000;
  if (p === "hoje") return { de: hoje, ate: hoje + dia - 1 };
  if (p === "ontem") return { de: hoje - dia, ate: hoje - 1 };
  return { de: hoje - (Number(p) - 1) * dia, ate: hoje + dia - 1 };
}

export function Vendas() {
  const { instalado, eu } = useSessao();
  const qc = useQueryClient();
  const [periodo, setPeriodo] = useState<(typeof PERIODOS)[number][0]>("hoje");
  const { de, ate } = intervalo(periodo);
  const resumo = useQuery({ queryKey: ["vendas-resumo", periodo], queryFn: () => api<Resumo>("GET", `/v1/vendas/resumo?de=${de}&ate=${ate}`) });
  const busca = useBusca();
  const lista = useQuery({ queryKey: ["vendas", periodo, busca.q], queryFn: () => api<VendaLista[]>("GET", `/v1/vendas?de=${de}&ate=${ate}${busca.param ? `&${busca.param}` : ""}`) });
  const [aberta, setAberta] = useState<string | null>(null);
  const detalhe = useQuery({ queryKey: ["venda", aberta], queryFn: () => api<VendaDetalhe>("GET", `/v1/vendas/${aberta}`), enabled: !!aberta });
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);

  // Nota autorizada desta venda: o cancelamento vai junto (primeiro a nota na SEFAZ, depois a venda).
  const notasVivas = [detalhe.data?.nota, detalhe.data?.nfse].filter((n): n is NonNullable<typeof n> => !!n && n.status === "autorizada");
  const cancelar = useMutation({
    mutationFn: async () => {
      for (const n of notasVivas) await api("POST", `/v1/notas/${n.id}/cancelar`, { motivo });
      return api("POST", `/v1/vendas/${aberta}/cancelar`, { motivo });
    },
    onSuccess: () => {
      setCancelando(false);
      setMotivo("");
      setMsg({ tipo: "ok", texto: `Venda cancelada${notasVivas.length ? " e a nota cancelada na SEFAZ" : ""}. O estoque voltou e as parcelas do crediário foram canceladas.` });
      void qc.invalidateQueries({ queryKey: ["vendas"] });
      void qc.invalidateQueries({ queryKey: ["vendas-resumo"] });
      void qc.invalidateQueries({ queryKey: ["venda", aberta] });
    },
    onError: (e) => {
      setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível cancelar." });
      void qc.invalidateQueries({ queryKey: ["venda", aberta] });
    },
  });
  const reimprimir = useMutation({
    mutationFn: (documento: "auto" | "comprovante" | "termo") => api<{ impressora: string }>("POST", `/v1/impressao/venda/${aberta}`, { segunda_via: true, documento, abrir_gaveta: false }),
    onSuccess: (r, documento) => setMsg({ tipo: "ok", texto: `${documento === "termo" ? "Termo do crediário" : documento === "comprovante" ? "Comprovante" : "Segunda via"} enviado para ${r.impressora}.` }),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Falha ao imprimir." }),
  });

  const emitir = useMutation({
    mutationFn: (modelo: "nfce" | "nfe" | "nfse") =>
      modelo === "nfse" ? api<{ status: string; motivo?: string }>("POST", "/v1/nfse", { venda_id: aberta }) : api<{ status: string; motivo?: string }>("POST", `/v1/vendas/${aberta}/${modelo}`),
    onSuccess: async (r, modelo) => {
      if (r.status === "autorizada") {
        setMsg({ tipo: "ok", texto: `${modelo === "nfe" ? "NF-e" : modelo === "nfse" ? "NFS-e" : "NFC-e"} autorizada.` });
        if (instalado && modelo === "nfce") await api("POST", `/v1/impressao/venda/${aberta}`, { abrir_gaveta: false }).catch(() => undefined);
      } else setMsg({ tipo: "erro", texto: r.motivo ?? "A nota ficou pendente." });
      void qc.invalidateQueries({ queryKey: ["venda", aberta] });
    },
    onError: (e) => {
      setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível emitir." });
      void qc.invalidateQueries({ queryKey: ["venda", aberta] });
    },
  });

  const v = detalhe.data;
  useContextoIa(
    v
      ? {
          tela: "vendas",
          titulo: `Vendas · venda nº ${v.numero}`,
          dados: { venda: { numero: v.numero, status: v.status, total: v.total, desconto: v.desconto, itens: v.itens.map((i) => ({ descricao: i.descricao, quantidade: i.quantidade, total: i.total })), pagamentos: v.pagamentos, nota: v.nota, nfse: v.nfse, tem_servico: v.tem_servico } },
          sugestoes: v.nota?.status === "rejeitada" ? ["Por que a nota desta venda foi recusada?", "Como emito a nota de novo?"] : ["Emito NFC-e ou NF-e para esta venda?", "Como cancelo esta venda?", "Quanto de imposto tem nesta venda?"],
        }
      : { tela: "vendas", titulo: "Vendas", dados: { periodo, resumo: resumo.data ?? null }, sugestoes: ["Como foram as vendas no período?", "Qual forma de pagamento mais usada?", "Como aumento o ticket médio?"] },
  );
  const semNota = !!v && v.status !== "cancelada" && v.tem_mercadoria && (!v.nota || ["rejeitada", "pendente"].includes(v.nota.status));
  const semNfse = !!v && v.status !== "cancelada" && v.tem_servico && (!v.nfse || v.nfse.status === "rejeitada");
  const podeEmitir = semNota && eu.telas.includes("pdv");
  const formas = Object.entries(resumo.data?.por_forma ?? {}).filter(([, val]) => val > 0);

  return (
    <>
      <Titulo
        titulo="Vendas"
        descricao="O que foi vendido, por quem e como foi pago."
        acao={
          <Exportar
            dados={() => ({
              nome: "Vendas",
              subtitulo: `${new Date(de).toLocaleDateString("pt-BR")} a ${new Date(ate).toLocaleDateString("pt-BR")}${busca.q ? ` · busca "${busca.q}"` : ""}`,
              colunas: ["Número", "Data", "Operador", "Caixa", "Cliente", "Situação", "Desconto (R$)", "Total (R$)"],
              linhas: (lista.data ?? []).map((v) => [v.numero, new Date(v.momento).toLocaleString("pt-BR"), v.operador ?? "", v.caixa ?? "", v.cliente ?? "", v.status, v.desconto / 100, v.total / 100]),
            })}
          />
        }
      />
      <div className="mb-6 flex gap-1 rounded-xl bg-zinc-100 p-1 sm:w-fit">
        {PERIODOS.map(([p, nome]) => (
          <button key={p} onClick={() => setPeriodo(p)} className={cn("rounded-lg px-5 py-2 text-sm font-medium transition-all", periodo === p ? "bg-white shadow-sm" : "text-zinc-600")}>
            {nome}
          </button>
        ))}
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Cartao>
          <div className="text-sm text-zinc-500">Total vendido</div>
          <div className="mt-1 text-[28px] font-bold tabular-nums">{reais(resumo.data?.total ?? 0)}</div>
        </Cartao>
        <Cartao>
          <div className="text-sm text-zinc-500">Vendas</div>
          <div className="mt-1 text-[28px] font-bold tabular-nums">{resumo.data?.quantidade ?? 0}</div>
          {(resumo.data?.canceladas ?? 0) > 0 && <div className="text-sm text-zinc-500">{resumo.data!.canceladas} cancelada(s)</div>}
        </Cartao>
        <Cartao>
          <div className="text-sm text-zinc-500">Ticket médio</div>
          <div className="mt-1 text-[28px] font-bold tabular-nums">{reais(resumo.data?.ticket_medio ?? 0)}</div>
        </Cartao>
      </div>
      {formas.length > 0 && (
        <div className="mb-8 flex flex-wrap gap-2">
          {formas.map(([f, val]) => (
            <span key={f} className="rounded-full border border-zinc-200 bg-white px-4 py-1.5 text-sm">
              {NOME_FORMA[f as Forma] ?? f} <span className="ml-1 font-semibold tabular-nums">{reais(val)}</span>
            </span>
          ))}
        </div>
      )}
      <BuscaDaLista busca={busca} />
      <div className="flex flex-col gap-3">
        {(lista.data ?? []).map((x) => (
          <Linha key={x.id} aoClicar={() => (setMsg(null), setCancelando(false), setAberta(x.id))}>
            <div className="min-w-0">
              <div className="truncate font-medium">
                Venda nº {x.numero}
                {x.cliente ? ` · ${x.cliente}` : ""}
              </div>
              <div className="truncate text-sm text-zinc-500">
                {new Date(x.momento).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                {` · ${x.caixa ?? "Web"}`}
                {x.operador ? ` · ${x.operador}` : ""}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {x.status === "cancelada" && <Selo tom="alerta">Cancelada</Selo>}
              <span className={cn("w-28 text-right font-semibold tabular-nums", x.status === "cancelada" && "text-zinc-400 line-through")}>{reais(x.total)}</span>
            </div>
          </Linha>
        ))}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>Nenhuma venda no período.</Vazio>}
      </div>

      <PainelLateral
        aberto={!!aberta}
        titulo={v ? `Venda nº ${v.numero}` : "Venda"}
        aoFechar={() => setAberta(null)}
        rodape={
          v && v.status !== "cancelada" && !cancelando ? (
            <>
              {podeEmitir && (
                <Botao carregando={emitir.isPending && emitir.variables === "nfce"} onClick={() => (setMsg(null), emitir.mutate("nfce"))}>
                  {v.nota?.modelo === 65 ? "Tentar a NFC-e de novo" : "Emitir NFC-e"}
                </Botao>
              )}
              {semNota && v.cliente && eu.telas.includes("notas") && (
                <Botao variante="secundario" carregando={emitir.isPending && emitir.variables === "nfe"} onClick={() => (setMsg(null), emitir.mutate("nfe"))}>
                  {v.nota?.modelo === 55 ? "Tentar a NF-e de novo" : "Emitir NF-e"}
                </Botao>
              )}
              {semNfse && eu.telas.includes("notas") && (
                <Botao variante="secundario" carregando={emitir.isPending && emitir.variables === "nfse"} onClick={() => (setMsg(null), emitir.mutate("nfse"))}>
                  {v.nfse ? "Tentar a NFS-e de novo" : "Emitir NFS-e"}
                </Botao>
              )}
              {instalado && eu.telas.includes("pdv") && (
                <>
                  <Botao variante="secundario" carregando={reimprimir.isPending && reimprimir.variables === "auto"} onClick={() => (setMsg(null), reimprimir.mutate("auto"))}>
                    Reimprimir
                  </Botao>
                  {v.nota && (
                    <Botao variante="secundario" carregando={reimprimir.isPending && reimprimir.variables === "comprovante"} onClick={() => (setMsg(null), reimprimir.mutate("comprovante"))}>
                      Comprovante
                    </Botao>
                  )}
                  {v.pagamentos.some((p) => p.forma === "crediario") && (
                    <Botao variante="secundario" carregando={reimprimir.isPending && reimprimir.variables === "termo"} onClick={() => (setMsg(null), reimprimir.mutate("termo"))}>
                      Termo do crediário
                    </Botao>
                  )}
                </>
              )}
              {eu.telas.includes("vendas") && <TrocaVenda vendaId={v.id} itens={v.itens} aoTerminar={() => void qc.invalidateQueries({ queryKey: ["venda", aberta] })} />}
              <Botao variante="perigo" onClick={() => setCancelando(true)}>
                Cancelar venda
              </Botao>
            </>
          ) : undefined
        }
      >
        {v && (
          <div className="flex flex-col gap-6">
            {v.status === "cancelada" && <Aviso>Cancelada: {v.motivo_cancelamento}</Aviso>}
            <EstornoTef vendaId={v.id} />
            <TrocasDaVenda vendaId={v.id} />
            {[v.nota, v.nfse].map(
              (n) =>
                n && (
                  <div key={n.id} className="flex items-center gap-3 text-sm">
                    <Selo tom={SITUACAO[n.status]?.tom ?? "neutro"}>
                      {n.modelo === 55 ? "NF-e" : n.modelo === 0 ? "NFS-e" : "NFC-e"} {SITUACAO[n.status]?.nome.toLowerCase() ?? n.status}
                    </Selo>
                    <span className="text-zinc-500">
                      nº {n.numero}
                      {n.status === "rejeitada" && n.motivo ? ` · ${n.motivo}` : ""}
                    </span>
                  </div>
                ),
            )}
            <div className="text-sm text-zinc-500">
              {new Date(v.momento).toLocaleString("pt-BR")} · {v.operador}
              {v.cliente ? ` · ${(v.cliente as unknown as { nome: string }).nome ?? v.cliente}` : ""}
            </div>
            {v.status !== "cancelada" && (
              <EnviarDocumento url={`/v1/vendas/${v.id}/enviar`} email={(v.cliente as unknown as { email?: string | null } | null)?.email ?? null} telefone={(v.cliente as unknown as { telefone?: string | null } | null)?.telefone ?? null} />
            )}
            <div className="flex flex-col gap-2">
              {v.itens.map((i) => (
                <div key={i.id} className="flex justify-between gap-4 text-[15px]">
                  <span>
                    {i.descricao}
                    <span className="block text-sm text-zinc-500">
                      {qtd(i.quantidade, i.unidade !== "UN")} {i.unidade} × {reais(i.preco_unitario)}
                    </span>
                  </span>
                  <span className="tabular-nums">{reais(i.total)}</span>
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-1 border-t border-zinc-100 pt-4">
              {v.desconto > 0 && (
                <div className="flex justify-between text-sm text-zinc-500">
                  <span>Desconto</span>
                  <span>-{reais(v.desconto)}</span>
                </div>
              )}
              <div className="flex justify-between text-lg font-semibold">
                <span>Total</span>
                <span className="tabular-nums">{reais(v.total)}</span>
              </div>
              {v.pagamentos.map((p, n) => (
                <div key={n} className="flex justify-between text-sm text-zinc-600">
                  <span>{NOME_FORMA[p.forma as Forma] ?? p.forma}</span>
                  <span className="tabular-nums">{reais(p.valor)}</span>
                </div>
              ))}
              {v.troco > 0 && (
                <div className="flex justify-between text-sm text-zinc-600">
                  <span>Troco</span>
                  <span className="tabular-nums">{reais(v.troco)}</span>
                </div>
              )}
            </div>
            {v.titulos.length > 0 && (
              <div className="flex flex-col gap-1">
                <div className="text-sm font-semibold">Crediário</div>
                {v.titulos.map((t) => (
                  <div key={t.parcela} className="flex justify-between text-sm">
                    <span>
                      {t.parcela}/{t.parcelas} · {dataBr(t.vencimento)}
                    </span>
                    <span className="tabular-nums">
                      {reais(t.valor)} {t.status !== "aberto" && <span className="text-zinc-500">({t.status})</span>}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {cancelando && (
              <div className="flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 p-4">
                <Campo
                  rotulo="Motivo do cancelamento"
                  autoFocus
                  placeholder="Cliente desistiu, erro de digitação..."
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  {...(notasVivas.length ? { ajuda: `A ${notasVivas.map((n) => (n.modelo === 65 ? "NFC-e" : n.modelo === 55 ? "NF-e" : "NFS-e") + " nº " + n.numero).join(" e a ")} desta venda será cancelada na SEFAZ junto (motivo com pelo menos 15 letras).` } : {})}
                />
                <div className="flex justify-end gap-2">
                  <Botao variante="secundario" onClick={() => setCancelando(false)}>
                    Voltar
                  </Botao>
                  <Botao variante="perigo" disabled={motivo.trim().length < (notasVivas.length ? 15 : 3)} carregando={cancelar.isPending} onClick={() => cancelar.mutate()}>
                    Confirmar cancelamento
                  </Botao>
                </div>
              </div>
            )}
            {msg && <Aviso tipo={msg.tipo === "ok" ? "ok" : "erro"}>{msg.texto}</Aviso>}
          </div>
        )}
      </PainelLateral>
    </>
  );
}
