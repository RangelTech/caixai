/**
 * Meu plano e uso (spec 72 §9.7): medidores do mês (Pix pelo banco, boletos) e de porte (lojas, caixas, usuários,
 * contas bancárias), com aviso a 80%/100% e os caminhos: pacote extra ou mudar de plano. IA sem limite.
 */
import { PACOTES, PLANOS, type PlanoId } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSessao } from "../app";
import { ArrowUpRight, Sparkles } from "lucide-react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Cartao, Titulo, cn } from "../ui/base";
import { PLANOS as PLANOS_SITE } from "./Landing";

interface Medidor {
  recurso: string;
  nome: string;
  usado: number;
  limite: number | null;
  pacote: number;
  situacao: "livre" | "aviso" | "esgotado";
}
interface Uso {
  plano: { id: PlanoId; nome: string; mensal: number } | null;
  acima: PlanoId | null;
  mes: string;
  itens: Medidor[];
}

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Texto do medidor: "320 de 550" / "2 de 3" / "12 (sem limite)". */
export function textoMedidor(m: Pick<Medidor, "usado" | "limite" | "pacote">): string {
  if (m.limite === null) return `${m.usado.toLocaleString("pt-BR")} (sem limite)`;
  return `${m.usado.toLocaleString("pt-BR")} de ${(m.limite + m.pacote).toLocaleString("pt-BR")}${m.pacote ? ` (${m.pacote.toLocaleString("pt-BR")} do pacote)` : ""}`;
}

export function MeuPlano() {
  const q = useQuery({ queryKey: ["plano-uso"], queryFn: () => api<Uso>("GET", "/v1/plano/uso") });
  // maquininhas Smart POS pagas (spec 81 item 22): cada uma é uma assinatura de R$ 45/mês na Cakto
  const sp = useQuery({ queryKey: ["smartpos-cobranca"], queryFn: () => api<{ cobranca?: { ligada: boolean; pagas: number; em_uso: number; preco: number; link: string | null } | null }>("GET", "/v1/pagamentos/smartpos"), retry: false });
  const cob = sp.data?.cobranca;
  const d = q.data;
  const acima = d?.acima ? PLANOS_SITE.find((p) => p.id === d.acima) : null;
  const mesNome = d ? new Date(`${d.mes}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric" }) : "";
  return (
    <>
      <Titulo titulo="Meu plano e uso" descricao="Quanto a empresa usou do plano neste mês. Os números do mês zeram todo dia 1." />
      <div className="mb-6 text-sm">
        <a href="#/empresa" className="font-medium text-zinc-900 underline-offset-4 hover:underline">
          Voltar para Empresa
        </a>
      </div>
      {q.isError && <Aviso>{q.error instanceof ErroApi ? q.error.message : "Falha ao carregar."}</Aviso>}
      {d && (
        <div className="flex flex-col gap-6">
          {cob?.ligada && cob.pagas > 0 && (
            <Cartao className="flex flex-wrap items-center justify-between gap-4 [&>*]:min-w-0">
              <div>
                <div className="text-sm text-zinc-500">Maquininhas Smart POS</div>
                <div className="text-lg font-semibold">
                  {cob.pagas} × {reais(cob.preco)} = {reais(cob.pagas * cob.preco)}/mês
                </div>
                <div className="text-sm text-zinc-500">Cobrança separada na Cakto, uma por maquininha. Tirar a maquininha cancela a dela.</div>
              </div>
              <a href="#/pagamentos/maquininhas" className="text-sm font-medium underline underline-offset-4">
                Ver maquininhas
              </a>
            </Cartao>
          )}
          <TesteComCartao />
          <Cartao className="flex flex-wrap items-center justify-between gap-4 [&>*]:min-w-0">
            <div>
              <div className="text-sm text-zinc-500">Seu plano</div>
              <div className="text-2xl font-bold">{d.plano ? d.plano.nome : "Sem plano (teste)"}</div>
              {d.plano && <div className="text-sm text-zinc-500">{reais(d.plano.mensal)}/mês · uso de {mesNome}</div>}
            </div>
            {acima && (
              <a href={acima.checkout.mensal} target="_blank" rel="noreferrer" className="flex h-11 items-center gap-2 rounded-xl bg-zinc-900 px-5 text-sm font-semibold text-white hover:bg-zinc-800">
                Mudar para o {acima.nome} <ArrowUpRight className="size-4" aria-hidden />
              </a>
            )}
          </Cartao>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 [&>*]:min-w-0">
            {d.itens.map((m) => {
              const total = m.limite === null ? null : m.limite + m.pacote;
              const pct = total ? Math.min(100, Math.round((m.usado / total) * 100)) : 0;
              return (
                <Cartao key={m.recurso} className="flex flex-col gap-3" >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{m.nome.charAt(0).toUpperCase() + m.nome.slice(1)}</span>
                    {m.situacao !== "livre" && (
                      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", m.situacao === "esgotado" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800")}>
                        {m.situacao === "esgotado" ? "Esgotado" : "Perto do limite"}
                      </span>
                    )}
                  </div>
                  <div className="text-xl font-semibold tabular-nums" data-medidor={m.recurso}>
                    {textoMedidor(m)}
                  </div>
                  {total !== null && (
                    <div className="h-2 overflow-hidden rounded-full bg-zinc-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={m.nome}>
                      <div className={cn("h-full rounded-full", m.situacao === "esgotado" ? "bg-red-500" : m.situacao === "aviso" ? "bg-amber-500" : "bg-zinc-900")} style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </Cartao>
              );
            })}
            <Cartao className="flex flex-col gap-3">
              <span className="text-sm font-medium">Perguntas à IA</span>
              <div className="flex items-center gap-2 text-xl font-semibold">
                <Sparkles className="size-5 text-violet-500" aria-hidden /> Sem limite
              </div>
            </Cartao>
          </div>
          <p className="text-sm text-zinc-500">
            Pix pelo Mercado Pago e Pix pela sua chave não contam e não têm limite. Passou da cota de Pix ou boletos pelo banco? Compre um pacote extra ou mude de plano; enquanto
            isso, o Pix segue pelo Mercado Pago ou pela sua chave.
          </p>
          <section className="flex flex-col gap-3" aria-labelledby="pacotes-titulo">
            <div>
              <h2 id="pacotes-titulo" className="text-lg font-semibold">
                Pacotes extra
              </h2>
              <p className="text-sm text-zinc-500">Pagamento único, vale 12 meses e entra na hora. Só é usado depois que a cota do mês acaba. Pague com o mesmo e-mail da sua conta.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3 [&>*]:min-w-0">
              {PACOTES.map((p) => (
                <div key={p.id} className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4" data-pacote={p.id}>
                  <div>
                    <div className="font-semibold">{p.nome}</div>
                    <div className="text-sm text-zinc-500">{reais(p.preco)} · pagamento único</div>
                  </div>
                  <a href={p.checkout} target="_blank" rel="noreferrer" className="mt-auto flex h-10 items-center justify-center gap-2 rounded-xl border border-zinc-300 text-sm font-semibold hover:bg-zinc-50">
                    Comprar pacote <ArrowUpRight className="size-4" aria-hidden />
                  </a>
                </div>
              ))}
            </div>
          </section>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
            {PLANOS.map((p) => (
              <div key={p.id} className={cn("rounded-2xl border p-4 text-sm", d.plano?.id === p.id ? "border-zinc-900 bg-zinc-50" : "border-zinc-200 bg-white")}>
                <div className="font-semibold">{p.nome}</div>
                <div className="text-zinc-500">{reais(p.mensal)}/mês</div>
                <div className="mt-2 text-zinc-600">
                  {p.limites.pix_banco.toLocaleString("pt-BR")} Pix · {p.limites.boletos.toLocaleString("pt-BR")} boletos
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/** Teste com cartão (spec 89 §2.1): quando cobra e o botão de cancelar (antes da cobrança, nada é cobrado). */
function TesteComCartao() {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const a = eu.assinatura;
  const [feito, setFeito] = useState(false);
  const cancelar = useMutation({
    mutationFn: () => api("POST", "/v1/assinatura/cancelar", { motivo: "outro", detalhe: "Cancelou durante o teste com cartão" }),
    onSuccess: () => (setFeito(true), void qc.invalidateQueries({ queryKey: ["eu"] })),
  });
  if (!a || a.situacao !== "teste" || a.origem !== "teste_cartao" || !eu.usuario.dono) return null;
  const cobra = new Date(a.ate - 12 * 3_600_000).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  return (
    <Cartao className="flex flex-wrap items-center justify-between gap-4 [&>*]:min-w-0">
      <div>
        <div className="text-sm text-zinc-500">Teste grátis com cartão</div>
        <div className="text-lg font-semibold">Cobrança automática em {cobra}</div>
        <div className="text-sm text-zinc-500">Cancelando antes, nada é cobrado e você usa até o fim do teste.</div>
      </div>
      {feito ? (
        <span className="text-sm font-medium text-emerald-700">Teste cancelado. Nada será cobrado.</span>
      ) : (
        <Botao variante="secundario" carregando={cancelar.isPending} onClick={() => cancelar.mutate()}>
          Cancelar teste
        </Botao>
      )}
      {cancelar.error && <Aviso>{cancelar.error instanceof ErroApi ? cancelar.error.message : "Não deu para cancelar agora."}</Aviso>}
    </Cartao>
  );
}
