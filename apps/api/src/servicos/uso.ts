/**
 * Uso do plano (spec 72 §2): conta o que é medido por mês (Pix pelo banco, boletos), confere a cota do plano + pacotes
 * pré-pagos e monta os medidores da tela "Meu plano e uso". Empresa sem plano gravado (teste, caixa instalado): sem limite.
 */
import { limitesComAdicionais, proximaLojaAdicional, mesReferencia, NOME_RECURSO, planoAcima, planoDe, situacaoUso, uuidv7, type Plano, type Recurso, type RecursoMensal } from "@caixai/core";
import type { Armazem, Tx } from "@caixai/db";
import { ErroApi } from "../erros.js";

export async function planoDaEmpresa(tx: Tx, tenantId: string): Promise<Plano | null> {
  const t = await tx.selectFrom("tenant").select("plano").where("id", "=", tenantId).executeTakeFirst();
  return planoDe(t?.plano);
}

async function usadoNoMes(tx: Tx, tenantId: string, mes: string, recurso: RecursoMensal) {
  const r = await tx.selectFrom("uso_mensal").select("quantidade").where("tenant_id", "=", tenantId).where("mes", "=", mes).where("recurso", "=", recurso).executeTakeFirst();
  return r?.quantidade ?? 0;
}

async function pacotesValidos(tx: Tx, tenantId: string, recurso: RecursoMensal, agora: number) {
  return tx.selectFrom("pacote_extra").select(["id", "saldo"]).where("tenant_id", "=", tenantId).where("recurso", "=", recurso).where("saldo", ">", 0).where("validade", ">", agora).orderBy("validade").execute();
}

/** Quanto ainda dá para usar no mês (cota do plano + pacotes). Infinity = sem limite. */
export async function disponivel(a: Armazem, tx: Tx, tenantId: string, recurso: RecursoMensal) {
  const plano = await planoDaEmpresa(tx, tenantId);
  if (!plano) return Number.POSITIVE_INFINITY;
  const usado = await usadoNoMes(tx, tenantId, mesReferencia(a.agora()), recurso);
  const pacotes = (await pacotesValidos(tx, tenantId, recurso, a.agora())).reduce((s, p) => s + p.saldo, 0);
  return Math.max(plano.limites[recurso] - usado, 0) + pacotes;
}

/** Barra antes de gastar: sem cota nem pacote, 403 com o caminho (pacote ou plano de cima). */
export async function exigirCota(a: Armazem, tx: Tx, tenantId: string, recurso: RecursoMensal, n = 1) {
  if ((await disponivel(a, tx, tenantId, recurso)) >= n) return;
  const plano = await planoDaEmpresa(tx, tenantId);
  const acima = planoAcima(plano?.id ?? null);
  throw new ErroApi(403, "cota_esgotada", `Acabou a cota de ${NOME_RECURSO[recurso]} do plano ${plano?.nome ?? ""}. Compre um pacote extra${acima ? ` ou mude para o ${acima.nome}` : ""}; volta no dia 1.`, { recurso, plano: plano?.id ?? null, acima: acima?.id ?? null });
}

/** Registra o uso (depois que deu certo). Passou da cota do plano: desconta dos pacotes, o que vence primeiro. */
export async function registrarUso(a: Armazem, tx: Tx, tenantId: string, recurso: RecursoMensal, n = 1) {
  const mes = mesReferencia(a.agora());
  const atual = await tx.selectFrom("uso_mensal").select(["id", "quantidade"]).where("tenant_id", "=", tenantId).where("mes", "=", mes).where("recurso", "=", recurso).executeTakeFirst();
  const antes = atual?.quantidade ?? 0;
  if (atual) await tx.updateTable("uso_mensal").set({ quantidade: antes + n, momento: a.agora() }).where("id", "=", atual.id).execute();
  else await tx.insertInto("uso_mensal").values({ id: uuidv7(), tenant_id: tenantId, mes, recurso, quantidade: n, momento: a.agora() }).execute();
  const plano = await planoDaEmpresa(tx, tenantId);
  if (!plano) return;
  // quanto deste uso passou da cota do plano
  let excedente = Math.max(antes + n - plano.limites[recurso], 0) - Math.max(antes - plano.limites[recurso], 0);
  for (const p of await pacotesValidos(tx, tenantId, recurso, a.agora())) {
    if (excedente <= 0) break;
    const tira = Math.min(p.saldo, excedente);
    await tx.updateTable("pacote_extra").set({ saldo: p.saldo - tira }).where("id", "=", p.id).execute();
    excedente -= tira;
  }
}

/** Lojas adicionais ativas da empresa (assinatura em dia ou dentro da folga). */
export async function adicionaisAtivos(tx: Tx, tenantId: string, agora: number) {
  const r = await tx.selectFrom("loja_adicional").select((x) => x.fn.countAll<number>().as("n")).where("tenant_id", "=", tenantId).where("status", "!=", "cancelada").where("valido_ate", ">", agora).executeTakeFirst();
  return Number(r?.n ?? 0);
}

/** Contagem de porte agora (lojas, caixas, usuários, contas). */
async function porte(tx: Tx, tenantId: string, recurso: Exclude<Recurso, RecursoMensal>) {
  const conta = (q: { executeTakeFirst: () => Promise<{ n: number | string | bigint } | undefined> }) => q.executeTakeFirst().then((r) => Number(r?.n ?? 0));
  if (recurso === "lojas") return conta(tx.selectFrom("loja").select((x) => x.fn.countAll<number>().as("n")).where("tenant_id", "=", tenantId).where("apagado_em", "is", null));
  if (recurso === "caixas") return conta(tx.selectFrom("terminal").select((x) => x.fn.countAll<number>().as("n")).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).where("ativo", "=", 1));
  if (recurso === "usuarios") return conta(tx.selectFrom("usuario").select((x) => x.fn.countAll<number>().as("n")).where("tenant_id", "=", tenantId).where("apagado_em", "is", null));
  // contas bancárias conectadas (Mercado Pago não conta: é intermediador, não "banco")
  const bancos = conta(tx.selectFrom("conta_pagamento").select((x) => x.fn.countAll<number>().as("n")).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).where("provedor", "in", ["next", "cnab", "banco"]));
  return bancos;
}

/** Barra de porte: criar mais uma loja/caixa/usuário/conta além do plano. */
export async function exigirPorte(tx: Tx, tenantId: string, recurso: Exclude<Recurso, RecursoMensal>, agora = Date.now()) {
  const plano = await planoDaEmpresa(tx, tenantId);
  if (!plano) return;
  const nAdicionais = await adicionaisAtivos(tx, tenantId, agora);
  const lim = limitesComAdicionais(plano, nAdicionais)[recurso];
  if (!Number.isFinite(lim)) return;
  if ((await porte(tx, tenantId, recurso)) < lim) return;
  const acima = planoAcima(plano.id);
  // lojas e caixas: a saída é a loja adicional (80% do plano; da 10ª loja em diante, 40%); usuários e contas: o plano de cima
  const adicional = recurso === "lojas" || recurso === "caixas" ? proximaLojaAdicional(plano, nAdicionais) : null;
  const caminho = adicional
    ? `Contrate uma loja adicional (${adicional.rede ? "preço de rede, 40% do plano" : "80% do plano"}, ${(adicional.mensal / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} por mês, com ${adicional.caixas} ${adicional.caixas === 1 ? "caixa" : "caixas"}) em Meu plano e uso`
    : acima
      ? `Mude para o ${acima.nome} para ter mais`
      : "Fale com a Rangel Tech para ampliar";
  throw new ErroApi(403, "limite_do_plano", `O plano ${plano.nome} vale para ${lim} ${NOME_RECURSO[recurso]}. ${caminho}.`, { recurso, plano: plano.id, acima: acima?.id ?? null, adicional: adicional ? { mensal: adicional.mensal, anual: adicional.anual, caixas: adicional.caixas, oferta: adicional.oferta, oferta_anual: adicional.ofertaAnual, rede: adicional.rede } : null });
}

/** Medidores para a tela "Meu plano e uso". */
export async function medidores(a: Armazem, tx: Tx, tenantId: string) {
  const plano = await planoDaEmpresa(tx, tenantId);
  const mes = mesReferencia(a.agora());
  const itens: { recurso: Recurso; nome: string; usado: number; limite: number | null; pacote: number; situacao: string }[] = [];
  for (const recurso of ["pix_banco", "boletos"] as const) {
    const usado = await usadoNoMes(tx, tenantId, mes, recurso);
    const pacote = (await pacotesValidos(tx, tenantId, recurso, a.agora())).reduce((s, p) => s + p.saldo, 0);
    const lim = plano ? plano.limites[recurso] : Number.POSITIVE_INFINITY;
    itens.push({ recurso, nome: NOME_RECURSO[recurso], usado, limite: Number.isFinite(lim) ? lim : null, pacote, situacao: situacaoUso(usado, lim + pacote) });
  }
  const adicionais = plano ? await adicionaisAtivos(tx, tenantId, a.agora()) : 0;
  const limites = plano ? limitesComAdicionais(plano, adicionais) : null;
  for (const recurso of ["lojas", "caixas", "usuarios", "contas_banco"] as const) {
    const usado = await porte(tx, tenantId, recurso);
    const lim = limites ? limites[recurso] : Number.POSITIVE_INFINITY;
    itens.push({ recurso, nome: NOME_RECURSO[recurso], usado, limite: Number.isFinite(lim) ? lim : null, pacote: 0, situacao: situacaoUso(usado, lim) });
  }
  const ad = plano ? proximaLojaAdicional(plano, adicionais) : null;
  return { plano: plano ? { id: plano.id, nome: plano.nome, mensal: plano.mensal } : null, acima: planoAcima(plano?.id ?? null)?.id ?? null, mes, itens, ia: "sem limite", lojas_adicionais: adicionais, loja_adicional: ad ? { mensal: ad.mensal, anual: ad.anual, caixas: ad.caixas, oferta: ad.oferta, oferta_anual: ad.ofertaAnual, rede: ad.rede } : null };
}
