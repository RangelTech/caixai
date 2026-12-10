import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard, Download, Play, Settings2 } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, cn } from "../ui/base";
import { reais } from "../ui/numeros";
import { DialogoTef, useTefConfig, type PedidoTefTela } from "../ui/Tef";

/**
 * Pinpad (TEF), spec 88 §2.5: Configurações > Pagamentos > Maquininhas (qual TEF, dados do contrato, ambiente) e a aba
 * Testar (roteiro de homologação com o botão Rodar em cada passo e o pacote para a certificação).
 */

type Provedor = "simulador" | "paygo_api" | "paygo_dll" | "sitef_dll" | "tef_dial";

const PROVEDORES: { id: Provedor; nome: string; ajuda: string; campos: { chave: string; rotulo: string; segredo?: boolean }[]; local: boolean }[] = [
  { id: "simulador", nome: "Simulador (treino)", ajuda: "Para treinar a equipe e testar sem pinpad. Não cobra de verdade.", campos: [], local: false },
  { id: "paygo_api", nome: "PayGo pela internet", ajuda: "O caixa manda o valor; a janela do PayGo no computador conversa com o pinpad.", campos: [{ chave: "terminal_id", rotulo: "Número do terminal no ControlPay" }, { chave: "chave", rotulo: "Chave de integração", segredo: true }, { chave: "senha_tecnica", rotulo: "Senha técnica (para desfazer)", segredo: true }], local: false },
  { id: "paygo_dll", nome: "PayGo no computador do caixa", ajuda: "O Gesthor fala direto com o pinpad pela biblioteca da PayGo.", campos: [{ chave: "ponto_captura", rotulo: "Ponto de captura" }, { chave: "cnpj", rotulo: "CNPJ da loja no contrato" }], local: true },
  { id: "sitef_dll", nome: "SiTef", ajuda: "Para quem tem contrato com a Fiserv (SiTef).", campos: [{ chave: "ip", rotulo: "Endereço do SiTef" }, { chave: "loja", rotulo: "Código da loja" }, { chave: "terminal", rotulo: "Terminal" }], local: true },
  { id: "tef_dial", nome: "Outro TEF (troca de arquivos)", ajuda: "Gerenciadores que trocam arquivos com o caixa (TEF discado).", campos: [{ chave: "pasta_req", rotulo: "Pasta de envio" }, { chave: "pasta_resp", rotulo: "Pasta de resposta" }], local: true },
];

export function ConfigPinpad({ loja }: { loja: string }) {
  const qc = useQueryClient();
  const cfg = useTefConfig();
  const atual = cfg.data?.config ?? null;
  const [provedor, setProvedor] = useState<Provedor | null>(null);
  const [ambiente, setAmbiente] = useState<"homologacao" | "producao" | null>(null);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [parcelas, setParcelas] = useState<number | null>(null);
  const [admin, setAdmin] = useState(false);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const p = PROVEDORES.find((x) => x.id === (provedor ?? atual?.provedor ?? "simulador"))!;
  const amb = provedor === "simulador" ? "homologacao" : (ambiente ?? (atual?.ambiente as "homologacao" | "producao" | undefined) ?? "homologacao");
  const salvar = useMutation({
    mutationFn: () => {
      const parametros = Object.fromEntries(p.campos.filter((c) => !c.segredo).map((c) => [c.chave, campos[c.chave] ?? ((atual as unknown as { parametros?: Record<string, string> })?.parametros?.[c.chave] ?? "")]));
      const segredos = Object.fromEntries(p.campos.filter((c) => c.segredo && campos[c.chave]).map((c) => [c.chave, campos[c.chave]!]));
      return api("PUT", "/v1/tef/config", { loja_id: loja, provedor: p.id, ambiente: amb, parametros, ...(Object.keys(segredos).length ? { segredos } : {}), parcelas_max: parcelas ?? atual?.parcelas_max ?? 12, ativo: true });
    },
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Pinpad salvo." }), void qc.invalidateQueries({ queryKey: ["tef-config"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu para salvar." }),
  });
  return (
    <Cartao className="flex flex-col gap-5 p-6">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <CreditCard className="size-5" aria-hidden /> Pinpad (TEF)
        </h2>
        <p className="text-sm text-zinc-500">O caixa manda o valor para o pinpad; o cliente passa o cartão; a venda fecha sozinha.</p>
      </div>
      <div role="radiogroup" aria-label="Qual TEF" className="grid gap-2 sm:grid-cols-2">
        {PROVEDORES.map((x) => (
          <button key={x.id} type="button" role="radio" aria-checked={p.id === x.id} onClick={() => (setProvedor(x.id), setMsg(null))} className={cn("rounded-2xl border p-4 text-left", p.id === x.id ? "border-zinc-900 ring-2 ring-zinc-900/10" : "border-zinc-200 hover:border-zinc-300")}>
            <span className="block text-[15px] font-semibold">{x.nome}</span>
            <span className="text-sm text-zinc-500">{x.ajuda}</span>
          </button>
        ))}
      </div>
      {p.local && !cfg.data?.instalado && <Aviso tipo="info">Este TEF funciona no app instalado do caixa (ele fala com o pinpad do computador). Configure aqui e use no caixa instalado.</Aviso>}
      {p.campos.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {p.campos.map((c) => (
            <Campo key={c.chave} rotulo={c.rotulo} type={c.segredo ? "password" : "text"} placeholder={c.segredo && atual?.provedor === p.id ? "guardada (deixe vazio para manter)" : ""} value={campos[c.chave] ?? (c.segredo ? "" : ((atual as unknown as { parametros?: Record<string, string> })?.parametros?.[c.chave] ?? ""))} onChange={(e) => setCampos({ ...campos, [c.chave]: e.target.value })} />
          ))}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {p.id !== "simulador" && (
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">Ambiente</span>
            <select className="h-11 rounded-xl border border-zinc-200 px-3" value={amb} onChange={(e) => setAmbiente(e.target.value as "homologacao" | "producao")}>
              <option value="homologacao">Teste (homologação)</option>
              <option value="producao">Valendo (produção)</option>
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Parcela em até</span>
          <select aria-label="Parcela em até" className="h-11 rounded-xl border border-zinc-200 px-3" value={parcelas ?? atual?.parcelas_max ?? 12} onChange={(e) => setParcelas(Number(e.target.value))}>
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {i + 1 === 1 ? "Só à vista" : `${i + 1}x`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Botao carregando={salvar.isPending} onClick={() => salvar.mutate()}>
          Salvar pinpad
        </Botao>
        {atual?.ativo && (
          <Botao variante="secundario" onClick={() => setAdmin(true)}>
            <Settings2 className="size-4" aria-hidden /> Menu administrativo
          </Botao>
        )}
      </div>
      {atual && (
        <p className="text-sm text-zinc-500">
          Em uso: {PROVEDORES.find((x) => x.id === atual.provedor)?.nome ?? atual.provedor} · {atual.ambiente === "producao" ? "valendo" : "teste"}
        </p>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {admin && <DialogoTef pedido={{ operacao: "administrativa" }} aoFechar={() => setAdmin(false)} aoAprovada={() => setAdmin(false)} />}
    </Cartao>
  );
}

/** Passos do roteiro de homologação (PayGo, autorizador de demonstração). Os de chip e senha esperam o pinpad. */
interface Passo {
  id: string;
  titulo: string;
  pedido?: PedidoTefTela;
  /** depois de aprovada: confirma (padrão) ou desfaz (teste do desfazimento) */
  depois?: "confirmar" | "desfazer";
  /** cancelamento do passo indicado (usa o NSU dele) */
  cancelaPasso?: string;
  precisaPinpad?: boolean;
}

export const ROTEIRO_TEF: Passo[] = [
  { id: "01", titulo: "Crédito à vista, R$ 10,00", pedido: { valor: 1000, forma: "credito", parcelas: 1 } },
  { id: "02", titulo: "Crédito parcelado pela loja em 3x, R$ 300,00", pedido: { valor: 30000, forma: "credito", parcelas: 3 } },
  { id: "03", titulo: "Débito, R$ 25,90", pedido: { valor: 2590, forma: "debito" } },
  { id: "04", titulo: "Forma escolhida no TEF (menu de tipo de cartão), R$ 15,00", pedido: { valor: 1500, forma: "qualquer" } },
  { id: "05", titulo: "Transação negada, R$ 1.000,01", pedido: { valor: 100001, forma: "credito" } },
  { id: "06", titulo: "Dado digitado pelo operador, R$ 1.001,00", pedido: { valor: 100100, forma: "credito" } },
  { id: "07", titulo: "Menu do autorizador, R$ 1.002,00", pedido: { valor: 100200, forma: "credito" } },
  { id: "08", titulo: "Pix com QR Code na tela, R$ 5,00", pedido: { valor: 500, forma: "pix" } },
  { id: "09", titulo: "Aprovada e desfeita (nota rejeitada), R$ 12,34", pedido: { valor: 1234, forma: "debito" }, depois: "desfazer" },
  { id: "10", titulo: "Cancelamento da venda do passo 01", cancelaPasso: "01" },
  { id: "11", titulo: "Menu administrativo (teste de comunicação)", pedido: { operacao: "administrativa" } },
  { id: "12", titulo: "Cartão com chip e senha no pinpad", precisaPinpad: true },
  { id: "13", titulo: "Aproximação (contactless)", precisaPinpad: true },
  { id: "14", titulo: "Queda de energia com transação pendente", precisaPinpad: true },
];

interface Linha {
  id: string;
  operacao: string;
  provedor: string;
  ambiente: string;
  valor: number | null;
  forma: string | null;
  status: string;
  mensagem: string | null;
  nsu: string | null;
  autorizacao: string | null;
  roteiro_passo: string | null;
  momento: number;
}

export function TesteTef() {
  const qc = useQueryClient();
  const cfg = useTefConfig();
  const hist = useQuery({ queryKey: ["tef-historico"], queryFn: () => api<Linha[]>("GET", "/v1/tef/transacoes"), enabled: !!cfg.data?.config?.ativo });
  const [rodando, setRodando] = useState<{ passo: Passo; pedido: PedidoTefTela } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const ultimo = (passo: string) => (hist.data ?? []).find((x) => x.roteiro_passo === passo) ?? null;
  const rodar = (passo: Passo) => {
    setAviso(null);
    if (passo.cancelaPasso) {
      const orig = (hist.data ?? []).find((x) => x.roteiro_passo === passo.cancelaPasso && x.status === "confirmada");
      if (!orig?.nsu) return setAviso(`Rode o passo ${passo.cancelaPasso} antes (ele precisa estar aprovado).`);
      const d = new Date(orig.momento);
      return setRodando({ passo, pedido: { operacao: "cancelamento", valor: orig.valor ?? 0, original: { nsu: orig.nsu, data: `${String(d.getDate()).padStart(2, "0")}${String(d.getMonth() + 1).padStart(2, "0")}${d.getFullYear()}`, valor: orig.valor ?? 0 }, roteiro_passo: passo.id } });
    }
    setRodando({ passo, pedido: { ...passo.pedido!, roteiro_passo: passo.id } });
  };
  const pacote = () => {
    const linhas = [["Passo", "Descrição", "Resultado", "Mensagem", "Retorno do teste (NSU)", "Autorização", "Valor", "Data e hora", "TEF", "Ambiente"]];
    for (const p of ROTEIRO_TEF) {
      const u = ultimo(p.id);
      linhas.push([p.id, p.titulo, p.precisaPinpad ? "precisa de pinpad" : (u?.status ?? "não rodado"), u?.mensagem ?? "", u?.nsu ?? "", u?.autorizacao ?? "", u?.valor != null ? (u.valor / 100).toFixed(2).replace(".", ",") : "", u ? new Date(u.momento).toLocaleString("pt-BR") : "", u?.provedor ?? "", u?.ambiente ?? ""]);
    }
    const csv = "﻿" + linhas.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `roteiro-tef-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };
  if (!cfg.data?.config?.ativo) return <Aviso tipo="info">Configure o pinpad (TEF) na aba Maquininhas para rodar o roteiro de testes.</Aviso>;
  return (
    <Cartao className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold">Roteiro de testes do TEF</p>
          <p className="text-sm text-zinc-500">Cada passo abre o mesmo diálogo do caixa. O resultado fica guardado para a certificação.</p>
        </div>
        <Botao variante="secundario" onClick={pacote}>
          <Download className="size-4" aria-hidden /> Gerar pacote de certificação
        </Botao>
      </div>
      {cfg.data.config.ambiente === "producao" && <Aviso>Atenção: o pinpad está valendo (produção). O roteiro cobra de verdade; use o ambiente de teste.</Aviso>}
      {aviso && <Aviso>{aviso}</Aviso>}
      <ul className="divide-y divide-zinc-100">
        {ROTEIRO_TEF.map((p) => {
          const u = ultimo(p.id);
          const ok = u && (u.status === "confirmada" || (p.id === "05" && u.status === "negada") || (p.depois === "desfazer" && u.status === "desfeita"));
          return (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="text-[15px]">
                <span className="mr-2 text-sm text-zinc-400">{p.id}</span>
                {p.titulo}
                {u && (
                  <span className="block text-sm text-zinc-500">
                    {u.mensagem ?? u.status}
                    {u.nsu ? ` · NSU ${u.nsu}` : ""} · {new Date(u.momento).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
              </span>
              <span className="flex items-center gap-2">
                {p.precisaPinpad ? (
                  <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-semibold text-zinc-600">precisa de pinpad</span>
                ) : (
                  <>
                    {u && <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700")}>{ok ? "OK" : "Falhou"}</span>}
                    <Botao variante="secundario" onClick={() => rodar(p)}>
                      <Play className="size-4" aria-hidden /> Rodar
                    </Botao>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {rodando && (
        <DialogoTef
          pedido={rodando.pedido}
          aoFechar={() => (setRodando(null), void qc.invalidateQueries({ queryKey: ["tef-historico"] }))}
          aoAprovada={async (t) => {
            if (t.status === "aprovada") await api("POST", `/v1/tef/transacoes/${t.id}/${rodando.passo.depois === "desfazer" ? "desfazer" : "confirmar"}`, rodando.passo.depois === "desfazer" ? { motivo: "nota" } : {}).catch(() => undefined);
            setRodando(null);
            void qc.invalidateQueries({ queryKey: ["tef-historico"] });
            void qc.invalidateQueries({ queryKey: ["tef-pendentes"] });
          }}
        />
      )}
      {hist.data && hist.data.length > 0 && (
        <p className="text-sm text-zinc-500">
          {hist.data.length} transação(ões) de TEF nesta loja · última: {reais(hist.data[0]!.valor ?? 0)} {hist.data[0]!.status}
        </p>
      )}
    </Cartao>
  );
}
