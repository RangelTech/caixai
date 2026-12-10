/**
 * Financeiro > Conferir extrato do banco (spec 81 itens 78, 79, 81 e 83): o extrato de cada conta (pela integração do
 * banco ou pelo arquivo OFX), o que casou sozinho com vendas, recebimentos e contas pagas, e o que falta identificar,
 * com ações: é tarifa do banco, lançar como despesa, baixar um título, conferido ou ignorar (e "lembrar" a escolha).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, FileUp, RefreshCw } from "lucide-react";
import { useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Seletor, Vazio } from "../ui/busca";
import { Exportar } from "../ui/Exportar";
import { reais } from "../ui/numeros";
import { Abas, PainelLateral } from "../ui/painel";
import { base64DoArquivo } from "./MeuBanco";
import { dataBr } from "./Receber";

export const ABAS_FLUXO = [
  { caminho: "/fluxo", nome: "Fluxo de caixa" },
  { caminho: "/fluxo/banco", nome: "Conferir extrato do banco" },
];

interface Lanc {
  id: string;
  conta_id: string;
  data: string;
  valor: number;
  credito: number;
  descricao: string;
  contraparte: string | null;
  situacao: string;
  casado_tipo: string | null;
}
interface Conta {
  id: string;
  nome: string | null;
  ofx: boolean;
  extrato: { ativo: boolean; ultimo?: number | null; erro?: string | null; saldo?: number; saldo_em?: string } | null;
}
interface Resp {
  contas: Conta[];
  totais: { conciliados: number; a_identificar: number; entradas: number; saidas: number };
  lancamentos: Lanc[];
}

const NOME_SITUACAO: Record<string, { nome: string; tom: "neutro" | "marca" | "alerta" }> = {
  conciliado: { nome: "casou", tom: "marca" },
  conferido: { nome: "conferido", tom: "marca" },
  a_identificar: { nome: "a identificar", tom: "alerta" },
  ignorado: { nome: "ignorado", tom: "neutro" },
};
const CASOU: Record<string, string> = { cobranca: "Pix", titulo: "boleto", pagamento: "conta paga", recebimento: "parcela recebida" };

export function ConferirExtrato() {
  const qc = useQueryClient();
  const [conta, setConta] = useState("");
  const [situacao, setSituacao] = useState("a_identificar");
  const q = useQuery({ queryKey: ["conciliacao", conta, situacao], queryFn: () => api<Resp>("GET", `/v1/conciliacao?${new URLSearchParams({ ...(conta ? { conta } : {}), ...(situacao ? { situacao } : {}) })}`) });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [aberto, setAberto] = useState<Lanc | null>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const atualizar = () => void qc.invalidateQueries({ queryKey: ["conciliacao"] });
  const importar = useMutation({
    mutationFn: () => api<{ novos: number; casados: number }>("POST", "/v1/conciliacao/importar"),
    onSuccess: (r) => (setMsg({ tipo: "ok", texto: `${r.novos} lançamento(s) novo(s), ${r.casados} casaram sozinhos.` }), atualizar()),
  });
  const ofx = useMutation({
    mutationFn: async (f: File) => api<{ lidos: number; novos: number; casados: number }>("POST", "/v1/conciliacao/ofx", { arquivo: await base64DoArquivo(f), base64: true }),
    onSuccess: (r) => (setMsg({ tipo: "ok", texto: `Extrato lido: ${r.lidos} lançamento(s), ${r.novos} novo(s), ${r.casados} casaram sozinhos.` }), atualizar()),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu para ler o arquivo." }),
  });
  const d = q.data;
  const nomeConta = (id: string) => d?.contas.find((c) => c.id === id)?.nome ?? "";
  return (
    <>
      <Abas abas={ABAS_FLUXO} atual="/fluxo/banco" />
      <Titulo
        titulo="Conferir extrato do banco"
        descricao="O Gesthor lê o extrato e confere com o que foi vendido, recebido e pago. O que não bater aparece para você identificar."
        acao={
          <div className="flex flex-wrap gap-2">
            <Exportar
              dados={() => ({
                nome: "Extrato conferido",
                colunas: ["Data", "Conta", "Descrição", "Contraparte", "Situação", "Casou com", "Valor (R$)"],
                linhas: (d?.lancamentos ?? []).map((l) => [dataBr(l.data), nomeConta(l.conta_id), l.descricao, l.contraparte ?? "", NOME_SITUACAO[l.situacao]?.nome ?? l.situacao, l.casado_tipo ? (CASOU[l.casado_tipo] ?? l.casado_tipo) : "", (l.credito ? 1 : -1) * (l.valor / 100)]),
              })}
            />
            <Botao variante="secundario" carregando={ofx.isPending} onClick={() => arquivo.current?.click()}>
              <FileUp className="size-4" aria-hidden /> Importar extrato (OFX)
            </Botao>
            <input ref={arquivo} type="file" accept=".ofx,.OFX" className="hidden" aria-label="Arquivo OFX" onChange={(e) => (e.target.files?.[0] && ofx.mutate(e.target.files[0]), (e.target.value = ""))} />
            {d?.contas.some((c) => !c.ofx && c.extrato?.ativo) && (
              <Botao variante="secundario" carregando={importar.isPending} onClick={() => importar.mutate()}>
                <RefreshCw className="size-4" aria-hidden /> Ler extrato agora
              </Botao>
            )}
          </div>
        }
      />
      {msg && (
        <div className="mb-4">
          <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>
        </div>
      )}
      {d && !d.contas.length && (
        <div className="mb-4">
          <Aviso tipo="info">
            Nenhum extrato ainda. Se o seu banco está na integração, ative em Configuração &gt; Pagamentos &gt; Banco ("Ativar conciliação"). Se não está, baixe o extrato em OFX no internet banking e importe aqui.
          </Aviso>
        </div>
      )}
      {!!d?.contas.length && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {d.contas.map((c) => (
            <Cartao key={c.id}>
              <div className="truncate font-medium">{c.nome}</div>
              <div className="text-sm text-zinc-500">
                {c.extrato?.saldo != null ? `saldo ${reais(c.extrato.saldo)} em ${dataBr(c.extrato.saldo_em!)}` : c.ofx ? "importado por arquivo" : "pela integração do banco"}
                {c.extrato?.ultimo ? ` · lido ${new Date(c.extrato.ultimo).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}
              </div>
              {c.extrato?.erro && <div className="text-sm text-amber-700">Último erro do banco: {c.extrato.erro}</div>}
            </Cartao>
          ))}
        </div>
      )}
      <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4">
        <div className="flex flex-wrap gap-3">
          <Seletor rotulo="Conta" valor={conta} aoMudar={setConta} opcoes={[{ valor: "", nome: "Todas" }, ...(d?.contas ?? []).map((c) => ({ valor: c.id, nome: c.nome ?? "Conta" }))]} />
          <Seletor
            rotulo="Situação"
            valor={situacao}
            aoMudar={setSituacao}
            opcoes={[
              { valor: "a_identificar", nome: `A identificar${d ? ` (${d.totais.a_identificar})` : ""}` },
              { valor: "conciliado", nome: "Casou sozinho" },
              { valor: "conferido", nome: "Conferido" },
              { valor: "ignorado", nome: "Ignorado" },
              { valor: "", nome: "Tudo" },
            ]}
          />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        {(d?.lancamentos ?? []).map((l) => (
          <button key={l.id} type="button" onClick={() => l.situacao === "a_identificar" && setAberto(l)} className={cn("flex flex-wrap items-center gap-3 rounded-2xl border border-zinc-200/80 bg-white px-5 py-3 text-left text-sm [&>*]:min-w-0", l.situacao === "a_identificar" && "hover:border-zinc-300")}>
            <span className="w-20 text-zinc-500">{dataBr(l.data)}</span>
            <span className="flex-1">
              <span className="block truncate font-medium">{l.descricao}</span>
              <span className="text-xs text-zinc-500">{[nomeConta(l.conta_id), l.contraparte, l.casado_tipo && `casou com ${CASOU[l.casado_tipo] ?? l.casado_tipo}`].filter(Boolean).join(" · ")}</span>
            </span>
            <Selo tom={NOME_SITUACAO[l.situacao]?.tom ?? "neutro"}>{NOME_SITUACAO[l.situacao]?.nome ?? l.situacao}</Selo>
            <span className={cn("w-28 text-right font-semibold tabular-nums", l.credito ? "text-emerald-700" : "text-red-700")}>
              {l.credito ? "+" : "−"}
              {reais(l.valor)}
            </span>
          </button>
        ))}
        {q.isSuccess && !d?.lancamentos.length && <Vazio>{situacao === "a_identificar" ? "Nada para identificar. Tudo bateu." : "Nada com esse filtro."}</Vazio>}
      </div>
      {aberto && <Identificar l={aberto} aoFechar={() => setAberto(null)} aoFeito={(t) => (setAberto(null), setMsg({ tipo: "ok", texto: t }), atualizar())} />}
    </>
  );
}

function Identificar({ l, aoFechar, aoFeito }: { l: Lanc; aoFechar: () => void; aoFeito: (texto: string) => void }) {
  const categorias = useQuery({ queryKey: ["cat-fin"], queryFn: () => api<{ id: string; nome: string }[]>("GET", "/v1/financeiro/categorias") });
  const titulos = useQuery({
    queryKey: ["titulos-casar", l.id],
    queryFn: async () =>
      l.credito
        ? ((await api<{ parcelas: { id: string; cliente: string; vencimento: string; saldo: number }[] }>("GET", "/v1/receber/parcelas?situacao=aberto")).parcelas.map((p) => ({ id: p.id, nome: `${p.cliente} · vence ${dataBr(p.vencimento)}`, valor: p.saldo })))
        : ((await api<{ contas: { id: string; descricao: string; vencimento: string; saldo: number }[] }>("GET", "/v1/pagar?situacao=aberto")).contas.map((p) => ({ id: p.id, nome: `${p.descricao} · vence ${dataBr(p.vencimento)}`, valor: p.saldo }))),
  });
  const [categoria, setCategoria] = useState("");
  const [titulo, setTitulo] = useState("");
  const [lembrar, setLembrar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const fazer = useMutation({
    mutationFn: (acao: string) => api("POST", `/v1/conciliacao/${l.id}`, { acao, ...(categoria ? { categoria_id: categoria } : {}), ...(titulo ? { titulo_id: titulo } : {}), lembrar }),
    onSuccess: (_r, acao) => aoFeito(acao === "tarifa" ? "Lançado como tarifa do banco." : acao === "despesa" ? "Lançado como despesa paga." : acao === "baixar_titulo" ? "Título baixado com este lançamento." : "Pronto."),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não deu certo."),
  });
  // mesmo valor primeiro
  const opcoes = (titulos.data ?? []).sort((x, y) => Number(y.valor === l.valor) - Number(x.valor === l.valor)).slice(0, 30);
  return (
    <PainelLateral aberto titulo={`${l.credito ? "Entrada" : "Saída"} de ${reais(l.valor)}`} aoFechar={aoFechar}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-zinc-600">
          {dataBr(l.data)} · {l.descricao}
          {l.contraparte ? ` · ${l.contraparte}` : ""}
        </p>
        {!l.credito && (
          <div className="flex flex-col gap-2 rounded-2xl border border-zinc-200 p-4">
            <span className="font-medium">É uma despesa</span>
            <div className="flex flex-wrap gap-2">
              <Botao variante="secundario" carregando={fazer.isPending} onClick={() => fazer.mutate("tarifa")}>
                É tarifa do banco
              </Botao>
            </div>
            <label className="flex flex-col gap-1 text-sm">
              Categoria
              <select className="h-10 rounded-xl border border-zinc-200 px-3" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
                <option value="">Sem categoria</option>
                {(categorias.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                  </option>
                ))}
              </select>
            </label>
            <Botao carregando={fazer.isPending} onClick={() => fazer.mutate("despesa")}>
              Lançar como despesa paga
            </Botao>
          </div>
        )}
        <div className="flex flex-col gap-2 rounded-2xl border border-zinc-200 p-4">
          <span className="font-medium">{l.credito ? "É o pagamento de uma parcela" : "É uma conta que já estava no Contas a pagar"}</span>
          <select className="h-10 rounded-xl border border-zinc-200 px-3 text-sm" value={titulo} onChange={(e) => setTitulo(e.target.value)} aria-label="Título">
            <option value="">Escolha…</option>
            {opcoes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nome} · {reais(t.valor)}
                {t.valor === l.valor ? " (mesmo valor)" : ""}
              </option>
            ))}
          </select>
          <Botao variante="secundario" disabled={!titulo} carregando={fazer.isPending} onClick={() => fazer.mutate("baixar_titulo")}>
            <Check className="size-4" aria-hidden /> Baixar este título
          </Botao>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={lembrar} onChange={(e) => setLembrar(e.target.checked)} /> Lembrar: próximos lançamentos com este texto já entram assim
        </label>
        <div className="flex flex-wrap gap-2">
          <Botao variante="secundario" onClick={() => fazer.mutate("conferido")}>
            Só marcar como conferido
          </Botao>
          <Botao variante="fantasma" onClick={() => fazer.mutate("ignorar")}>
            Ignorar
          </Botao>
        </div>
        {erro && <Aviso>{erro}</Aviso>}
      </div>
    </PainelLateral>
  );
}
