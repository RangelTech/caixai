/**
 * Base nossa de "nome do dia a dia → NCM" (pedido do Lucas, 11/12/2026). A tabela oficial só conhece o nome técnico
 * ("guarnições de freios montadas"); quem cadastra digita "pastilha de freio". A base aprende com dado real:
 *  - cada item de nota de compra importada (o nome que o fornecedor usa e o NCM que ele declarou);
 *  - cada produto cadastrado com NCM;
 * É compartilhada entre as empresas (só nome do produto e NCM, nada da empresa). Conta quantas vezes cada par apareceu:
 * o NCM que mais aparece para um nome vem primeiro. Sempre é sugestão ("confira com a nota de compra").
 */
import type { Armazem } from "@caixai/db";
import { lerNotaCompra } from "@caixai/fiscal";
import { uuidv7 } from "@caixai/core";
import { ncmPorCodigo } from "./ncm.js";

const PALAVRAS_FORA = new Set(["de", "da", "do", "das", "dos", "para", "com", "e", "em", "un", "und", "pc", "pct", "cx", "kg", "lt", "ml"]);

/** "PASTILHA FREIO DIANT. COBREQ N-1234 (JG)" → "pastilha freio diant cobreq". Sem números de código nem embalagem. */
export function normalizarTermo(t: string): string {
  return t
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((p) => p.length >= 2 && !/\d/.test(p) && !PALAVRAS_FORA.has(p))
    .slice(0, 8)
    .join(" ")
    .slice(0, 80);
}

export interface Apelido { termo: string; ncm: string; fonte: "nota" | "produto" }

/** Guarda os pares (ou soma mais uma vez ao que já existe). Nunca derruba quem chamou. */
export async function aprenderNcm(a: Armazem, pares: Apelido[]): Promise<number> {
  let n = 0;
  try {
    const vistos = new Set<string>();
    for (const p of pares) {
      const termo = normalizarTermo(p.termo);
      const ncm = (p.ncm ?? "").replace(/\D/g, "");
      if (termo.length < 4 || ncm.length !== 8 || !ncmPorCodigo(ncm) || vistos.has(`${termo}|${ncm}`)) continue;
      vistos.add(`${termo}|${ncm}`);
      await a.semTenant(async (tx) => {
        const ja = await tx.selectFrom("ncm_apelido").select(["id", "vezes"]).where("termo", "=", termo).where("ncm", "=", ncm).executeTakeFirst();
        if (ja) await tx.updateTable("ncm_apelido").set({ vezes: ja.vezes + 1, momento: a.agora() }).where("id", "=", ja.id).execute();
        else await tx.insertInto("ncm_apelido").values({ id: uuidv7(), termo, ncm, fonte: p.fonte, vezes: 1, momento: a.agora() }).execute();
      });
      n++;
    }
  } catch (e) {
    console.error("ncm apelido:", e instanceof Error ? e.message : e);
  }
  return n;
}

export interface AchadoApelido { codigo: string; nome: string; descricao: string; apelido: string; vezes: number; fonte: string }

/** NCMs que o dia a dia usa para esse nome (todas as palavras precisam estar no termo), o mais usado primeiro. */
export async function buscarApelido(a: Armazem, q: string, limite = 5): Promise<AchadoApelido[]> {
  const palavras = normalizarTermo(q).split(" ").filter(Boolean).map((p) => (p.length > 4 && p.endsWith("s") ? p.slice(0, -1) : p));
  if (!palavras.length) return [];
  const linhas = await a.semTenant((tx) => {
    let x = tx.selectFrom("ncm_apelido").select(["termo", "ncm", "vezes", "fonte"]);
    for (const p of palavras) x = x.where("termo", "like", `%${p}%`);
    return x.orderBy("vezes", "desc").limit(200).execute();
  });
  const porNcm = new Map<string, AchadoApelido>();
  for (const l of linhas) {
    const atual = porNcm.get(l.ncm);
    if (atual) {
      atual.vezes += l.vezes;
      continue;
    }
    const o = ncmPorCodigo(l.ncm);
    if (o) porNcm.set(l.ncm, { codigo: o.codigo, nome: o.nome, descricao: o.descricao, apelido: l.termo, vezes: l.vezes, fonte: l.fonte });
  }
  return [...porNcm.values()].sort((x, y) => y.vezes - x.vezes).slice(0, limite);
}

/** Primeira carga: os itens de todas as notas de compra e os produtos com NCM. Só roda com a base vazia. */
export async function semearNcm(a: Armazem): Promise<number> {
  const tem = await a.semTenant((tx) => tx.selectFrom("ncm_apelido").select("id").limit(1).executeTakeFirst());
  if (tem) return 0;
  let n = 0;
  const notas = await a.semTenant((tx) => tx.selectFrom("entrada_nota").select("xml").execute());
  for (const x of notas) {
    try {
      n += await aprenderNcm(a, lerNotaCompra(x.xml).itens.map((i) => ({ termo: i.descricao, ncm: i.ncm ?? "", fonte: "nota" as const })));
    } catch {
      /* XML que não lê */
    }
  }
  const produtos = await a.semTenant((tx) => tx.selectFrom("produto").select(["descricao", "ncm"]).where("ncm", "is not", null).execute());
  n += await aprenderNcm(a, produtos.map((p) => ({ termo: p.descricao, ncm: p.ncm ?? "", fonte: "produto" as const })));
  return n;
}
