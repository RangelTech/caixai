/**
 * Contas conectadas DIRETO no banco (spec 95): `conta_pagamento` com provedor "banco". As credenciais (client id/secret,
 * certificado, chave de API) ficam cifradas em `token_cifrado` (JSON); `banco_json` guarda o que não é segredo.
 * Toda chamada vai para `banco_chamada` (sem corpo nem segredo), como as da NeXT.
 */
import { createHmac } from "node:crypto";
import { uuidv7 } from "@caixai/core";
import type { Armazem } from "@caixai/db";
import type { Tx } from "@caixai/db";
import { cifrar, decifrar } from "../cofre.js";
import { provedorDireto, type CredenciaisDiretas, type OpcoesDireto, type ProvedorDireto } from "./index.js";
import type { Ambiente } from "./tipos.js";

export const PROVEDOR_DIRETO = "banco";

/** Assinatura do endereço de aviso de uma conta: só quem tem a chave do cofre fabrica. */
export function assinaturaAviso(chave: Uint8Array, contaId: string): string {
  return createHmac("sha256", Buffer.from(chave)).update(`aviso-banco:${contaId}`).digest("base64url").slice(0, 32);
}

export interface MetaDireta {
  via: "direto";
  banco: string;
  ambiente: Ambiente;
  chave: string | null;
  chave_tipo: string | null;
  situacao: "ok" | "erro";
  testado_em: number | null;
  teste: string | null;
  extrato?: { ativo: boolean; ultimo?: number | null; erro?: string | null };
  boleto?: { multa_pct: number; juros_mes_pct: number; instrucoes?: string | undefined; envio_auto: boolean; configurado_em: number };
  pagar?: { ativo: boolean; limite_pagamento: number | null; limite_dia: number | null };
  /** Aviso na hora (webhook) cadastrado no banco: o que ficou ligado, ou o erro. */
  aviso?: { ligado: string[]; erro: string | null; em: number };
}

const ler = <T,>(j: unknown): T => (typeof j === "string" ? JSON.parse(j) : (j ?? {})) as T;

export function cifrarCred(op: OpcoesDireto, c: CredenciaisDiretas): string {
  return cifrar(op.chave, JSON.stringify(c));
}

/** Provedor com o registro das chamadas ligado (CNPJ do lojista na linha do registro, como a NeXT). */
export function provedorDoLojista(a: Armazem, op: OpcoesDireto, banco: string, ambiente: Ambiente, cred: CredenciaisDiretas, empresa: { nome: string; documento: string }): ProvedorDireto {
  const doc = empresa.documento.replace(/\D/g, "");
  return provedorDireto(
    { banco, ambiente, cred, empresa },
    {
      ...op,
      aoChamar: (r) => {
        op.aoChamar?.(r);
        void a.semTenant((tx) => tx.insertInto("banco_chamada").values({ id: uuidv7(), momento: a.agora(), cnpj: doc, servico: `direto:${r.banco}`, metodo: r.operacao, ok: r.ok ? 1 : 0, http: r.http, mensagem: r.mensagem, ms: r.ms }).execute()).catch(() => undefined);
      },
    },
  );
}

/** Conta direta pelo id (dentro da transação do tenant), já com o provedor do banco. */
export async function contaDireta(a: Armazem, op: OpcoesDireto | null, tx: Tx, tenantId: string, id: string) {
  if (!op) return null;
  const ct = await tx.selectFrom("conta_pagamento").select(["id", "conta", "conta_id", "token_cifrado", "banco_json"]).where("tenant_id", "=", tenantId).where("id", "=", id).where("provedor", "=", PROVEDOR_DIRETO).where("apagado_em", "is", null).executeTakeFirst();
  if (!ct) return null;
  const t = await tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", tenantId).executeTakeFirst();
  const meta = ler<MetaDireta>(ct.banco_json);
  const cred = JSON.parse(decifrar(op.chave, ct.token_cifrado).toString("utf8")) as CredenciaisDiretas;
  const empresa = { nome: t?.nome ?? "", documento: t?.documento ?? "" };
  return { id: ct.id, nome: ct.conta, codigo: ct.conta_id ?? "", meta, empresa, prov: provedorDoLojista(a, op, meta.banco, meta.ambiente, cred, empresa) };
}
export type ContaDireta = NonNullable<Awaited<ReturnType<typeof contaDireta>>>;
