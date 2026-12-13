/**
 * Foto do cadastro (spec 76 §6): cliente (aparece na catraca e no teste de acesso) e funcionário (ponto e totem).
 * Só na nuvem, numa tabela à parte, para não pesar na sincronização do caixa instalado.
 */
import { z } from "zod";
import { uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import type { Contexto } from "../contexto.js";
import { naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { ehImagemDeVerdade, NAO_E_FOTO } from "../servicos/imagemReal.js";

export const FotoCadastro = z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "Foto inválida.").max(400_000).refine(ehImagemDeVerdade, NAO_E_FOTO);
const TIPO = { cliente: { tabela: "cliente", telas: ["clientes", "contas_receber"] }, funcionario: { tabela: "funcionario", telas: ["equipe", "ponto"] } } as const;
type Tipo = keyof typeof TIPO;

export function registrarFotos({ a, rota, corpo }: Contexto) {
  for (const tipo of Object.keys(TIPO) as Tipo[]) {
    const { tabela, telas } = TIPO[tipo];
    rota("GET", `/v1/fotos/${tipo}/:id`, { telas: [...telas] }, async (c) => {
      const s = c.get("sessao");
      const id = z.uuid().parse(c.req.param("id"));
      const f = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("pessoa_foto").select("imagem").where("tenant_id", "=", s.tenantId).where("tipo", "=", tipo).where("pessoa_id", "=", id).where("apagado_em", "is", null).executeTakeFirst());
      return c.json({ foto: f?.imagem ?? null });
    });
    rota("PUT", `/v1/fotos/${tipo}/:id`, { tela: telas[0] }, async (c) => {
      const s = c.get("sessao");
      const id = z.uuid().parse(c.req.param("id"));
      const e = await corpo(c, z.object({ foto: FotoCadastro.nullable() }));
      await a.emTenant(s.tenantId, async (tx) => {
        const dono = await tx.selectFrom(tabela).select("id").where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
        if (!dono) throw naoEncontrado(tipo === "cliente" ? "Cliente" : "Funcionário");
        const atual = await tx.selectFrom("pessoa_foto").select("id").where("tenant_id", "=", s.tenantId).where("tipo", "=", tipo).where("pessoa_id", "=", id).executeTakeFirst();
        const ctl = a.controle();
        if (atual) await tx.updateTable("pessoa_foto").set({ imagem: e.foto ?? "", momento: a.agora(), apagado_em: e.foto ? null : a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", atual.id).execute();
        else if (e.foto) await tx.insertInto("pessoa_foto").values({ id: uuidv7(), tenant_id: s.tenantId, tipo, pessoa_id: id, imagem: e.foto, momento: a.agora(), ...ctl }).execute();
        await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: telas[0], acao: e.foto ? "foto" : "tirar_foto", entidade: tabela, entidadeId: id });
      });
      return c.json({ ok: true });
    });
  }
}

/** Ids com foto, para marcar na lista sem carregar as imagens. */
export async function comFoto(tx: Tx, tenantId: string, tipo: Tipo): Promise<Set<string>> {
  const r = await tx.selectFrom("pessoa_foto").select("pessoa_id").where("tenant_id", "=", tenantId).where("tipo", "=", tipo).where("apagado_em", "is", null).execute();
  return new Set(r.map((x) => x.pessoa_id));
}
