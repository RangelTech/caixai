import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Copy, Minus, Plus } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Modal, PinAutorizacao } from "../pdv/modais";
import { Aviso, Botao, Campo, cn } from "./base";
import { reais } from "./numeros";

type Item = { id: string; descricao: string; quantidade: number; unidade: string; total: number };
type Trocas = {
  trocas: { id: string; numero: number; destino: string; valor: number; motivo: string; momento: number; itens: { descricao: string; quantidade: number; valor: number }[]; vale: { codigo: string; saldo: number; valido_ate: number } | null }[];
  devolvido: Record<string, number>;
};
type Feita = { numero: number; valor: number; destino: string; vale: { codigo: string; valor: number; valido_ate: number } | null; aviso_nota: string | null };
const DESTINOS = [
  { id: "vale", nome: "Vale-troca", ajuda: "Crédito na loja com código. Vale 180 dias." },
  { id: "dinheiro", nome: "Dinheiro", ajuda: "Sai da gaveta deste caixa." },
  { id: "pix", nome: "Pix", ajuda: "Você devolve pelo banco; aqui só registra." },
  { id: "cartao", nome: "Estorno no cartão", ajuda: "Estorne na maquininha; aqui só registra." },
] as const;
const qtd = (m: number) => (m / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 });

/** Trocas já feitas desta venda (detalhe em Vendas). */
export function TrocasDaVenda({ vendaId }: { vendaId: string }) {
  const q = useQuery({ queryKey: ["venda-trocas", vendaId], queryFn: () => api<Trocas>("GET", `/v1/vendas/${vendaId}/trocas`) });
  if (!q.data?.trocas.length) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-zinc-900">Trocas</h3>
      {q.data.trocas.map((t) => (
        <div key={t.id} className="rounded-2xl border border-zinc-200 p-3 text-sm">
          <p className="font-medium text-zinc-900">
            Troca nº {t.numero} · {reais(t.valor)} · {DESTINOS.find((d) => d.id === t.destino)?.nome ?? t.destino}
          </p>
          <p className="text-zinc-600">{t.itens.map((i) => `${qtd(i.quantidade)} ${i.descricao}`).join(", ")}. Motivo: {t.motivo}</p>
          {t.vale && (
            <p className="mt-1 text-zinc-600">
              Vale <span className="font-mono font-semibold text-zinc-900">{t.vale.codigo}</span> · saldo {reais(t.vale.saldo)} · até {new Date(t.vale.valido_ate).toLocaleDateString("pt-BR")}
            </p>
          )}
        </div>
      ))}
    </section>
  );
}

/**
 * Trocar ou devolver itens (spec 99 §8): escolhe quanto de cada item volta, o destino do valor (vale-troca, dinheiro da
 * gaveta, Pix ou estorno no cartão) e o motivo. Dinheiro de volta pede gerente (como a sangria).
 */
export function TrocaVenda({ vendaId, itens, aoTerminar }: { vendaId: string; itens: Item[]; aoTerminar: () => void }) {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const ja = useQuery({ queryKey: ["venda-trocas", vendaId], queryFn: () => api<Trocas>("GET", `/v1/vendas/${vendaId}/trocas`), enabled: aberto });
  const [sel, setSel] = useState<Record<string, number>>({});
  const [destino, setDestino] = useState<(typeof DESTINOS)[number]["id"]>("vale");
  const [motivo, setMotivo] = useState("");
  const [voltar, setVoltar] = useState(true);
  const [pin, setPin] = useState<string | null>(null);
  const [feita, setFeita] = useState<Feita | null>(null);
  const resta = (i: Item) => i.quantidade - (ja.data?.devolvido[i.id] ?? 0);
  const passo = (i: Item) => (i.unidade === "KG" ? Math.min(resta(i), 100) : 1000);
  const total = itens.reduce((x, i) => x + Math.round((i.total * (sel[i.id] ?? 0)) / i.quantidade), 0);
  const escolhidos = Object.entries(sel).filter(([, q]) => q > 0);
  const fazer = useMutation({
    mutationFn: (autorizacao?: { usuario_id: string; pin: string }) =>
      api<Feita>("POST", `/v1/vendas/${vendaId}/troca`, { itens: escolhidos.map(([item_id, quantidade]) => ({ item_id, quantidade })), destino, motivo: motivo.trim(), voltar_estoque: voltar, ...(autorizacao ? { autorizacao } : {}) }),
    onSuccess: (r) => {
      setPin(null);
      setFeita(r);
      void qc.invalidateQueries({ queryKey: ["venda-trocas", vendaId] });
      void qc.invalidateQueries({ queryKey: ["venda", vendaId] });
    },
    onError: (e) => {
      if (e instanceof ErroApi && (e.codigo === "autorizacao_necessaria" || e.codigo === "autorizacao_invalida")) setPin(e.message);
    },
  });
  const fechar = () => (setAberto(false), feita && aoTerminar());
  return (
    <>
      <Botao variante="secundario" onClick={() => (setSel({}), setMotivo(""), setDestino("vale"), setVoltar(true), setFeita(null), fazer.reset(), setAberto(true))}>
        <ArrowLeftRight className="size-4" aria-hidden /> Trocar ou devolver
      </Botao>
      {aberto && pin !== null && <PinAutorizacao motivo="Devolver dinheiro ao cliente" erro={pin || null} aoFechar={() => setPin(null)} aoConfirmar={(a) => fazer.mutate(a)} />}
      {aberto && pin === null && (
        <Modal titulo={feita ? `Troca nº ${feita.numero} feita` : "Trocar ou devolver itens"} aoFechar={fechar} largura="lg">
          {feita ? (
            <div className="flex flex-col gap-4">
              {feita.vale ? (
                <div className="rounded-2xl bg-emerald-50 p-5 text-center">
                  <p className="text-sm text-emerald-800">Vale-troca de {reais(feita.vale.valor)}, até {new Date(feita.vale.valido_ate).toLocaleDateString("pt-BR")}</p>
                  <p className="mt-2 font-mono text-4xl font-bold tracking-widest text-emerald-900">{feita.vale.codigo}</p>
                  <button className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-emerald-800 underline-offset-4 hover:underline" onClick={() => void navigator.clipboard?.writeText(feita.vale!.codigo)}>
                    <Copy className="size-4" aria-hidden /> Copiar código
                  </button>
                  <p className="mt-2 text-xs text-emerald-800">No caixa, o cliente paga com "Vale-troca" e este código.</p>
                </div>
              ) : (
                <Aviso tipo="ok">{feita.destino === "dinheiro" ? `Devolva ${reais(feita.valor)} da gaveta ao cliente (já lançado como saída do caixa).` : `Devolva ${reais(feita.valor)} ao cliente ${feita.destino === "pix" ? "pelo Pix do banco" : "estornando na maquininha"}.`}</Aviso>
              )}
              {feita.aviso_nota && <Aviso>{feita.aviso_nota}</Aviso>}
              <Botao tamanho="lg" onClick={fechar}>
                Pronto
              </Botao>
            </div>
          ) : (
            <div className="flex flex-col gap-5 text-sm">
              <ul className="flex flex-col gap-2">
                {itens.map((i) => {
                  const max = resta(i);
                  const q = sel[i.id] ?? 0;
                  return (
                    <li key={i.id} className={cn("flex items-center justify-between gap-3 rounded-2xl border p-3", q > 0 ? "border-zinc-900" : "border-zinc-200", max <= 0 && "opacity-50")}>
                      <div className="min-w-0">
                        <p className="font-medium text-zinc-900">{i.descricao}</p>
                        <p className="text-xs text-zinc-500">{max > 0 ? `Comprou ${qtd(i.quantidade)} · pode voltar ${qtd(max)}` : "Já devolvido"}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button aria-label="Menos" disabled={q <= 0} onClick={() => setSel({ ...sel, [i.id]: Math.max(0, q - passo(i)) })} className="grid size-11 place-items-center rounded-xl border border-zinc-200 disabled:opacity-40">
                          <Minus className="size-4" aria-hidden />
                        </button>
                        <span className="w-12 text-center font-semibold tabular-nums">{qtd(q)}</span>
                        <button aria-label="Mais" disabled={q >= max} onClick={() => setSel({ ...sel, [i.id]: Math.min(max, q + passo(i)) })} className="grid size-11 place-items-center rounded-xl border border-zinc-200 disabled:opacity-40">
                          <Plus className="size-4" aria-hidden />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div>
                <p className="mb-2 font-medium text-zinc-900">Como o cliente recebe {total ? reais(total) : "o valor"}</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {DESTINOS.map((d) => (
                    <button key={d.id} onClick={() => setDestino(d.id)} className={cn("rounded-xl border p-3 text-left transition-colors", destino === d.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:border-zinc-400")}>
                      <span className="block font-medium">{d.nome}</span>
                      <span className={cn("block text-xs", destino === d.id ? "text-zinc-300" : "text-zinc-500")}>{d.ajuda}</span>
                    </button>
                  ))}
                </div>
              </div>
              <Campo rotulo="Motivo" placeholder="Ficou pequeno, defeito, cliente desistiu..." value={motivo} onChange={(e) => setMotivo(e.target.value)} />
              <label className="flex items-center gap-3">
                <input type="checkbox" className="size-5" checked={voltar} onChange={(e) => setVoltar(e.target.checked)} />
                <span>Volta para o estoque (desmarque se veio com defeito)</span>
              </label>
              {fazer.error && !(fazer.error instanceof ErroApi && fazer.error.codigo.startsWith("autorizacao")) && <Aviso>{fazer.error instanceof ErroApi ? fazer.error.message : "Não deu certo agora."}</Aviso>}
              <Botao tamanho="lg" disabled={!escolhidos.length || motivo.trim().length < 3} carregando={fazer.isPending} onClick={() => fazer.mutate(undefined)}>
                {total ? `Confirmar troca de ${reais(total)}` : "Escolha os itens que voltaram"}
              </Botao>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
