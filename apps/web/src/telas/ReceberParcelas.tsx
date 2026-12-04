/**
 * Contas a receber > Parcelas por data (spec 81 item 34): todas as parcelas de todos os clientes num período
 * (vencimento, recebimento ou emissão), com situação, forma (crediário ou boleto), busca, totais e Exportar.
 * Tocar numa parcela abre o recebimento do cliente.
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { Selo, Titulo, cn } from "../ui/base";
import { CaixaBusca, Linha, Seletor, Vazio } from "../ui/busca";
import { Exportar } from "../ui/Exportar";
import { descreverFiltroDatas, FILTRO_DATAS_VAZIO, FiltroDatas, queryFiltroDatas, type ValorFiltroDatas } from "../ui/FiltroDatas";
import { reais, useAtrasado } from "../ui/numeros";
import { Abas, PainelLateral } from "../ui/painel";
import { ABAS_RECEBER } from "./Mensalidades";
import { dataBr, ReceberDoCliente } from "./Receber";

interface Parcela {
  id: string;
  cliente_id: string;
  cliente: string;
  parcela: number;
  parcelas: number;
  vencimento: string;
  valor: number;
  pago: number;
  saldo: number;
  situacao: "aberto" | "vencido" | "pago" | "cancelado";
  forma: string;
  boleto_status: string | null;
  recebido_em: string | null;
  emissao: string;
}

const SITUACAO: Record<Parcela["situacao"], { nome: string; tom: "neutro" | "alerta" | "marca" }> = {
  aberto: { nome: "em aberto", tom: "neutro" },
  vencido: { nome: "vencida", tom: "alerta" },
  pago: { nome: "recebida", tom: "marca" },
  cancelado: { nome: "cancelada", tom: "neutro" },
};

export function ReceberParcelas() {
  const [situacao, setSituacao] = useState<"aberto" | "pago" | "vencido" | "todos">("aberto");
  const [forma, setForma] = useState("");
  const [busca, setBusca] = useState("");
  const termo = useAtrasado(busca);
  const [datas, setDatas] = useState<ValorFiltroDatas>(FILTRO_DATAS_VAZIO);
  const extra = [queryFiltroDatas(datas), forma && `forma=${forma}`].filter(Boolean).join("&");
  const r = useQuery({
    queryKey: ["receber-parcelas", situacao, termo, extra],
    queryFn: () => api<{ parcelas: Parcela[]; filtro: { quantidade: number; valor: number; recebido: number; aberto: number } }>("GET", `/v1/receber/parcelas?situacao=${situacao}&q=${encodeURIComponent(termo)}${extra ? `&${extra}` : ""}`),
    placeholderData: (a) => a,
  });
  const [cliente, setCliente] = useState<{ cliente_id: string; nome: string } | null>(null);
  const lista = r.data?.parcelas ?? [];

  return (
    <>
      <Abas abas={ABAS_RECEBER} atual="/receber/parcelas" />
      <Titulo
        titulo="Parcelas por data"
        descricao="Todas as parcelas e boletos de todos os clientes, no dia ou no período que você escolher."
        acao={
          <Exportar
            dados={() => ({
              nome: "Parcelas a receber",
              subtitulo: [`Situação: ${situacao}`, descreverFiltroDatas(datas, "recebimento"), forma && `forma: ${forma}`, termo && `busca "${termo}"`].filter(Boolean).join(" · "),
              colunas: ["Vencimento", "Cliente", "Parcela", "Forma", "Situação", "Recebido em", "Valor (R$)", "Recebido (R$)", "Saldo (R$)"],
              linhas: lista.map((p) => [dataBr(p.vencimento), p.cliente, p.parcelas > 1 ? `${p.parcela}/${p.parcelas}` : "", p.forma === "boleto" ? "Boleto" : "Crediário", SITUACAO[p.situacao].nome, p.recebido_em ? dataBr(p.recebido_em) : "", p.valor / 100, p.pago / 100, p.saldo / 100]),
            })}
          />
        }
      />
      <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4">
        <FiltroDatas valor={datas} aoMudar={setDatas} nomePagamento="Recebimento" />
        <div className="flex flex-wrap items-end gap-3">
          <CaixaBusca valor={busca} aoMudar={setBusca} placeholder="Buscar cliente" rotulo="Buscar cliente" />
          <Seletor
            rotulo="Situação"
            valor={situacao}
            aoMudar={setSituacao}
            opcoes={[
              { valor: "aberto", nome: "Em aberto" },
              { valor: "vencido", nome: "Vencidas" },
              { valor: "pago", nome: "Recebidas" },
              { valor: "todos", nome: "Todas" },
            ]}
          />
          <Seletor
            rotulo="Forma"
            valor={forma}
            aoMudar={setForma}
            opcoes={[
              { valor: "", nome: "Todas" },
              { valor: "boleto", nome: "Só boletos" },
              { valor: "crediario", nome: "Crediário" },
            ]}
          />
        </div>
      </div>
      {r.data?.filtro && (
        <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 px-1 text-sm text-zinc-600" aria-live="polite">
          <span>
            <strong className="text-zinc-900">{r.data.filtro.quantidade}</strong> parcela(s)
          </span>
          <span>
            Total <strong className="tabular-nums text-zinc-900">{reais(r.data.filtro.valor)}</strong>
          </span>
          <span>
            Recebido <strong className="tabular-nums text-emerald-700">{reais(r.data.filtro.recebido)}</strong>
          </span>
          <span>
            Em aberto <strong className="tabular-nums text-zinc-900">{reais(r.data.filtro.aberto)}</strong>
          </span>
        </div>
      )}
      <div className="flex flex-col gap-3">
        {lista.map((p) => (
          <Linha key={p.id} aoClicar={() => setCliente({ cliente_id: p.cliente_id, nome: p.cliente })}>
            <div className="min-w-0">
              <div className="truncate font-medium">
                {p.cliente}
                {p.parcelas > 1 ? ` (${p.parcela}/${p.parcelas})` : ""}
              </div>
              <div className="truncate text-sm text-zinc-500">
                {[`vence ${dataBr(p.vencimento)}`, p.forma === "boleto" ? "boleto" : "crediário", p.recebido_em && `recebido ${dataBr(p.recebido_em)}`].filter(Boolean).join(" · ")}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Selo tom={SITUACAO[p.situacao].tom}>{SITUACAO[p.situacao].nome}</Selo>
              <span className={cn("w-28 text-right font-semibold tabular-nums", p.situacao === "vencido" && "text-amber-800")}>{reais(p.saldo > 0 ? p.saldo : p.valor)}</span>
            </div>
          </Linha>
        ))}
        {r.isSuccess && lista.length === 0 && <Vazio>Nenhuma parcela com esses filtros.</Vazio>}
      </div>
      <PainelLateral aberto={!!cliente} titulo={cliente ? `Receber de ${cliente.nome}` : ""} aoFechar={() => setCliente(null)}>
        {cliente && <ReceberDoCliente key={cliente.cliente_id} cliente={cliente} aoReceber={() => (setCliente(null), void r.refetch())} />}
      </PainelLateral>
    </>
  );
}
