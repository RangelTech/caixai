import { pelaIaAgora } from "./origemIa.js";
import { PERFIS_PADRAO, uuidv7 } from "@caixai/core";
import type { Armazem, Tx } from "@caixai/db";
import { z } from "zod";
import { ErroApi } from "../erros.js";
import { hashSenha, validarSenhaNova } from "../seguranca.js";

export const EntradaCadastro = z.object({
  empresa: z.string().trim().min(2, "Informe o nome da empresa.").max(120),
  loja: z.string().trim().min(2).max(120).optional(),
  nome: z.string().trim().min(2, "Informe seu nome.").max(120),
  email: z.email("E-mail inválido.").transform((e) => e.toLowerCase()),
  senha: z.string(),
  /** CPF ou CNPJ do dono da conta (obrigatório com a cobrança ligada; um documento = uma empresa). */
  documento: z.string().trim().max(20).optional(),
  /** Aceite dos termos de uso e da política de privacidade (obrigatório com a cobrança ligada). */
  aceite_termos: z.boolean().optional(),
  /** Link do e-mail enviado depois do pagamento (fixa o e-mail de quem pagou). */
  convite: z.string().max(400).optional(),
});

export async function auditar(
  a: Armazem,
  tx: Tx,
  d: { tenantId: string; usuarioId: string | null; acao: string; entidade: string; entidadeId: string | null; tela?: string; antes?: unknown; depois?: unknown; pelaIa?: boolean; autorizadoPor?: string | null; lojaId?: string | null },
): Promise<void> {
  await tx
    .insertInto("auditoria")
    .values({
      id: uuidv7(),
      tenant_id: d.tenantId,
      loja_id: d.lojaId ?? null,
      usuario_id: d.usuarioId,
      pela_ia: d.pelaIa || pelaIaAgora() ? 1 : 0,
      autorizado_por: d.autorizadoPor ?? null,
      tela: d.tela ?? null,
      acao: d.acao,
      entidade: d.entidade,
      entidade_id: d.entidadeId,
      antes: d.antes === undefined ? null : JSON.stringify(d.antes),
      depois: d.depois === undefined ? null : JSON.stringify(d.depois),
      criado_em: a.agora(),
    })
    .execute();
}

/** Grava as telas de um perfil (substitui as atuais). */
export async function gravarTelas(a: Armazem, tx: Tx, tenantId: string, perfilId: string, telas: readonly string[]): Promise<void> {
  await tx.deleteFrom("perfil_tela").where("tenant_id", "=", tenantId).where("perfil_id", "=", perfilId).execute();
  for (const tela of telas) {
    await tx.insertInto("perfil_tela").values({ id: uuidv7(), tenant_id: tenantId, perfil_id: perfilId, tela, ...a.controle() }).execute();
  }
}

/** Cria a empresa com a primeira loja, os perfis prontos e o dono. */
export async function criarEmpresa(a: Armazem, entrada: z.infer<typeof EntradaCadastro> & { documentoConferido?: string | null }) {
  const problema = validarSenhaNova(entrada.senha);
  if (problema) throw new ErroApi(422, "senha_fraca", problema);
  const senhaHash = await hashSenha(entrada.senha);
  const tenantId = uuidv7();
  const lojaId = uuidv7();
  const usuarioId = uuidv7();

  await a.semTenant(async (tx) => {
    await tx.insertInto("tenant").values({ id: tenantId, nome: entrada.empresa, documento: entrada.documentoConferido ?? null, plano: null, ativo: 1, demonstracao: 0, ...a.controle() }).execute();
    await tx.insertInto("login_indice").values({ id: uuidv7(), email: entrada.email, tenant_id: tenantId, usuario_id: usuarioId, criado_em: a.agora() }).execute();
  });

  await a.emTenant(tenantId, async (tx) => {
    await tx
      .insertInto("loja")
      .values({ id: lojaId, tenant_id: tenantId, nome: entrada.loja ?? entrada.empresa, cnpj: null, ie: null, im: null, regime: null, endereco_json: null, telefone: null, ativa: 1, ...a.controle() })
      .execute();
    let perfilDono = "";
    for (const p of PERFIS_PADRAO) {
      const id = uuidv7();
      if (p.id === "padrao:dono") perfilDono = id;
      await tx.insertInto("perfil").values({ id, tenant_id: tenantId, nome: p.nome, padrao: 1, ...a.controle() }).execute();
      await gravarTelas(a, tx, tenantId, id, p.telas);
    }
    await tx
      .insertInto("usuario")
      .values({ id: usuarioId, tenant_id: tenantId, nome: entrada.nome, email: entrada.email, senha_hash: senhaHash, pin_hash: null, dono: 1, ativo: 1, ...a.controle() })
      .execute();
    await tx.insertInto("usuario_perfil").values({ id: uuidv7(), tenant_id: tenantId, usuario_id: usuarioId, perfil_id: perfilDono, ...a.controle() }).execute();
    await tx.insertInto("usuario_loja").values({ id: uuidv7(), tenant_id: tenantId, usuario_id: usuarioId, loja_id: lojaId, ...a.controle() }).execute();
    await auditar(a, tx, { tenantId, usuarioId, acao: "criar_empresa", entidade: "tenant", entidadeId: tenantId, depois: { empresa: entrada.empresa } });
  });

  return { tenantId, lojaId, usuarioId };
}

/**
 * Perfis prontos que nasceram antes de uma tela ou perfil novo (ex.: Balcão, Equipe, Ponto, Folha): na partida do
 * servidor, cria o perfil que falta e acrescenta as telas novas aos perfis prontos. Só acrescenta; nunca tira tela.
 */
export async function atualizarPerfisPadrao(a: Armazem): Promise<{ empresas: number; perfis: number; telas: number }> {
  const tenants = await a.semTenant((tx) => tx.selectFrom("tenant").select("id").execute());
  let perfis = 0;
  let telas = 0;
  for (const t of tenants) {
    await a.emTenant(t.id, async (tx) => {
      const ja = await tx.selectFrom("perfil").select(["id", "nome"]).where("tenant_id", "=", t.id).where("padrao", "=", 1).where("apagado_em", "is", null).execute();
      for (const p of PERFIS_PADRAO) {
        const achou = ja.find((x) => x.nome === p.nome);
        if (!achou) {
          const outro = await tx.selectFrom("perfil").select("id").where("tenant_id", "=", t.id).where("nome", "=", p.nome).executeTakeFirst();
          if (outro) continue; // a empresa já tem um perfil próprio com esse nome
          const id = uuidv7();
          await tx.insertInto("perfil").values({ id, tenant_id: t.id, nome: p.nome, padrao: 1, ...a.controle() }).execute();
          await gravarTelas(a, tx, t.id, id, p.telas);
          perfis++;
          continue;
        }
        // conta também a tela tirada de propósito (apagada): não volta
        const tem = new Set((await tx.selectFrom("perfil_tela").select("tela").where("perfil_id", "=", achou.id).execute()).map((x) => x.tela));
        for (const tela of p.telas.filter((x) => !tem.has(x))) {
          await tx.insertInto("perfil_tela").values({ id: uuidv7(), tenant_id: t.id, perfil_id: achou.id, tela, ...a.controle() }).execute();
          telas++;
        }
      }
    });
  }
  return { empresas: tenants.length, perfis, telas };
}

/** Logo da empresa (spec 83) como data URL, para os impressos e PDFs; null quando a empresa não enviou. */
export async function logoDaEmpresa(tx: Tx, tenantId: string): Promise<string | null> {
  const t = await tx.selectFrom("tenant").select("logo_id").where("id", "=", tenantId).executeTakeFirst();
  if (!t?.logo_id) return null;
  const img = await tx.selectFrom("loja_online_imagem").select("imagem").where("tenant_id", "=", tenantId).where("id", "=", t.logo_id).where("apagado_em", "is", null).executeTakeFirst();
  return img?.imagem ?? null;
}
