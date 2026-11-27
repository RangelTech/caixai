import { exigirTela, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { dadosDanfce } from "@caixai/fiscal";
import { montarCupom, montarDanfce, paginaTeste } from "@caixai/impressao";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { detalheVenda } from "../servicos/vendas.js";

const EntradaImpressora = z.object({
  loja_id: z.uuid().optional(),
  nome: z.string().trim().min(2).max(60),
  tipo: z.enum(["rede", "usb", "serial"]).default("rede"),
  endereco: z.string().trim().min(1).max(120),
  largura: z.union([z.literal(32), z.literal(48)]).default(48),
  abre_gaveta: z.boolean().default(false),
  padrao: z.boolean().default(true),
  /** Só neste computador (instalado); vazio = qualquer caixa da loja. */
  so_este_computador: z.boolean().default(true),
  rodape: z.string().max(200).nullable().default(null),
});

const RE_REDE = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;

function loja(s: Sessao, pedida: string | undefined, tela: "perifericos" | "pdv"): string {
  const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, tela, l);
  return l;
}

export function registrarImpressao({ a, rota, corpo, idDaRota, terminalLocal, imprimir }: Contexto) {
  /** Impressora que vale para este caixa: a deste computador, senão a padrão da loja. */
  async function impressoraDoCaixa(tx: Tx, tenantId: string, lojaId: string) {
    const terminal = terminalLocal();
    const todas = await tx.selectFrom("impressora").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", lojaId).where("ativa", "=", 1).where("apagado_em", "is", null).execute();
    return (
      todas.find((i) => i.terminal_id && i.terminal_id === terminal && i.padrao === 1) ??
      todas.find((i) => !i.terminal_id && i.padrao === 1) ??
      todas.find((i) => i.terminal_id === terminal) ??
      null
    );
  }

  const exigirImpressao = () => {
    if (!imprimir) throw new ErroApi(409, "impressao_so_no_app", "A impressão sai pelo Caixaí instalado no computador do caixa.");
    return imprimir;
  };

  rota("GET", "/v1/impressoras", { tela: "perifericos" }, async (c) => {
    const s = c.get("sessao");
    const l = loja(s, c.req.query("loja"), "perifericos");
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx.selectFrom("impressora").select(["id", "nome", "tipo", "endereco", "largura", "abre_gaveta", "padrao", "terminal_id", "rodape", "ativa"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).where("apagado_em", "is", null).orderBy("nome").execute(),
    );
    const terminal = terminalLocal();
    return c.json(r.map((i) => ({ ...i, abre_gaveta: i.abre_gaveta === 1, padrao: i.padrao === 1, ativa: i.ativa === 1, deste_computador: !!terminal && i.terminal_id === terminal })));
  });

  async function gravar(s: Sessao, e: z.infer<typeof EntradaImpressora>, id: string | null) {
    const l = loja(s, e.loja_id, "perifericos");
    if (e.tipo === "rede" && !RE_REDE.test(e.endereco)) throw new ErroApi(422, "endereco", "Endereço de rede: IP ou nome, com porta opcional (ex.: 192.168.0.50:9100).");
    if (e.tipo === "serial" && !/^COM\d{1,3}(:\d{4,6})?$/i.test(e.endereco)) throw new ErroApi(422, "endereco", "Impressora serial: porta e velocidade (ex.: COM3:9600).");
    const terminal = e.so_este_computador ? terminalLocal() : null;
    const novoId = id ?? uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      if (id) {
        const atual = await tx.selectFrom("impressora").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
        if (!atual) throw naoEncontrado("Impressora");
      }
      if (e.padrao) {
        // só uma padrão por computador (ou por loja, quando vale para todos)
        const ctl = a.controle();
        let q = tx.updateTable("impressora").set({ padrao: 0, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).where("padrao", "=", 1).where("id", "<>", novoId);
        q = terminal ? q.where("terminal_id", "=", terminal) : q.where("terminal_id", "is", null);
        await q.execute();
      }
      const valores = { loja_id: l, terminal_id: terminal, nome: e.nome, tipo: e.tipo, endereco: e.endereco, largura: e.largura, abre_gaveta: e.abre_gaveta ? 1 : 0, padrao: e.padrao ? 1 : 0, ativa: 1, rodape: e.rodape };
      if (id) {
        const ctl = a.controle();
        await tx.updateTable("impressora").set({ ...valores, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      } else {
        await tx.insertInto("impressora").values({ id: novoId, tenant_id: s.tenantId, ...valores, ...a.controle() }).execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: l, tela: "perifericos", acao: id ? "alterar" : "criar", entidade: "impressora", entidadeId: novoId, depois: e });
    });
    return novoId;
  }

  rota("POST", "/v1/impressoras", { tela: "perifericos" }, async (c) => c.json({ id: await gravar(c.get("sessao"), await corpo(c, EntradaImpressora), null) }, 201));
  rota("PUT", "/v1/impressoras/:id", { tela: "perifericos" }, async (c) => {
    const id = idDaRota(c);
    return c.json({ id: await gravar(c.get("sessao"), await corpo(c, EntradaImpressora), id) });
  });

  rota("DELETE", "/v1/impressoras/:id", { tela: "perifericos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      const r = await tx.updateTable("impressora").set({ apagado_em: a.agora(), ativa: 0, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!r.numUpdatedRows) throw naoEncontrado("Impressora");
    });
    return c.body(null, 204);
  });

  rota("POST", "/v1/impressoras/:id/teste", { tela: "perifericos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const enviar = exigirImpressao();
    const i = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("impressora").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst());
    if (!i) throw naoEncontrado("Impressora");
    await enviar(i, paginaTeste(i.nome, i.largura === 32 ? 32 : 48));
    return c.json({ ok: true });
  });

  /** Cupom da venda na impressora deste caixa (logo depois da venda, ou reimpressão). */
  rota("POST", "/v1/impressao/venda/:id", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ segunda_via: z.boolean().default(false), abrir_gaveta: z.boolean().default(true) }));
    const enviar = exigirImpressao();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const v = await detalheVenda(tx, s.tenantId, id);
      if (!v) throw naoEncontrado("Venda");
      exigirTela(s.acesso, "pdv", v.loja_id);
      const imp = await impressoraDoCaixa(tx, s.tenantId, v.loja_id);
      if (!imp) throw new ErroApi(409, "sem_impressora", "Nenhuma impressora configurada para este caixa. Cadastre em Periféricos.");
      const tenant = await tx.selectFrom("tenant").select("nome").where("id", "=", s.tenantId).executeTakeFirst();
      const l = await tx.selectFrom("loja").select(["nome", "cnpj", "telefone"]).where("id", "=", v.loja_id).executeTakeFirst();
      // venda com NFC-e autorizada (ou em contingência) imprime o DANFCE no lugar do cupom simples
      const nota = await tx.selectFrom("nota_fiscal").select(["xml", "status"]).where("tenant_id", "=", s.tenantId).where("venda_id", "=", id).where("modelo", "=", 65).where("status", "in", ["autorizada", "contingencia"]).where("apagado_em", "is", null).orderBy("momento", "desc").executeTakeFirst();
      return { v, imp, nota, empresa: { nome: tenant?.nome || l?.nome || "", documento: l?.cnpj ?? null, telefone: l?.telefone ?? null } };
    });
    const pagouEmDinheiro = r.v.pagamentos.some((p) => p.forma === "dinheiro");
    const largura = r.imp.largura === 32 ? 32 : 48;
    const gaveta = e.abrir_gaveta && !e.segunda_via && pagouEmDinheiro && r.imp.abre_gaveta === 1;
    if (r.nota?.xml) {
      await enviar(r.imp, montarDanfce(dadosDanfce(r.nota.xml), largura, gaveta));
      return c.json({ ok: true, impressora: r.imp.nome, documento: "danfce" });
    }
    const bytes = montarCupom({ empresa: r.empresa, venda: r.v, ...(r.imp.rodape ? { rodape: r.imp.rodape } : {}), segundaVia: e.segunda_via }, r.imp.largura === 32 ? 32 : 48, e.abrir_gaveta && !e.segunda_via && pagouEmDinheiro && r.imp.abre_gaveta === 1);
    await enviar(r.imp, bytes);
    return c.json({ ok: true, impressora: r.imp.nome });
  });
}
