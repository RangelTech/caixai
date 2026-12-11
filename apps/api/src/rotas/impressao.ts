import { exigirTela, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { dadosDanfce } from "@caixai/fiscal";
import { montarComandaProducao, montarCupom, montarTermoCrediario,
  montarFechamentoCaixa, montarDanfce, paginaTeste, montarComprovanteTef } from "@caixai/impressao";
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
  /** Impressora da produção: recebe as comandas deste setor (cozinha, bar...). Vazio = cupom do caixa. */
  setor: z.string().trim().toLowerCase().max(30).nullable().default(null),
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
    // impressora com setor é da produção (cozinha, bar): o cupom do caixa nunca sai nela
    const todas = await tx.selectFrom("impressora").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", lojaId).where("ativa", "=", 1).where("apagado_em", "is", null).where("setor", "is", null).execute();
    return (
      todas.find((i) => i.terminal_id && i.terminal_id === terminal && i.padrao === 1) ??
      todas.find((i) => !i.terminal_id && i.padrao === 1) ??
      todas.find((i) => i.terminal_id === terminal) ??
      null
    );
  }

  const exigirImpressao = () => {
    if (!imprimir) throw new ErroApi(409, "impressao_so_no_app", "A impressão sai pelo Gesthor instalado no computador do caixa.");
    return imprimir;
  };

  rota("GET", "/v1/impressoras", { tela: "perifericos" }, async (c) => {
    const s = c.get("sessao");
    const l = loja(s, c.req.query("loja"), "perifericos");
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx.selectFrom("impressora").select(["id", "nome", "tipo", "endereco", "largura", "abre_gaveta", "padrao", "terminal_id", "rodape", "ativa", "setor"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).where("apagado_em", "is", null).orderBy("nome").execute(),
    );
    const terminal = terminalLocal();
    return c.json(r.map((i) => ({ ...i, abre_gaveta: i.abre_gaveta === 1, padrao: i.padrao === 1, ativa: i.ativa === 1, deste_computador: !!terminal && i.terminal_id === terminal, tem_dono: !!i.terminal_id, pode_assumir: !!terminal && i.terminal_id !== terminal })));
  });

  async function gravar(s: Sessao, e: z.infer<typeof EntradaImpressora>, id: string | null) {
    const l = loja(s, e.loja_id, "perifericos");
    if (e.tipo === "rede" && !RE_REDE.test(e.endereco)) throw new ErroApi(422, "endereco", "Endereço de rede: IP ou nome, com porta opcional (ex.: 192.168.0.50:9100).");
    if (e.tipo === "serial" && !/^COM\d{1,3}(:\d{4,6})?$/i.test(e.endereco)) throw new ErroApi(422, "endereco", "Impressora serial: porta e velocidade (ex.: COM3:9600).");
    // impressora da produção (com setor) precisa de um computador dono: é ele que imprime as comandas (spec 97 B1)
    if (e.setor && !terminalLocal()) throw new ErroApi(422, "impressora_sem_computador", "Impressora da produção: cadastre no Gesthor instalado do computador que fica ligado a ela. Só esse computador imprime as comandas.");
    const terminal = e.so_este_computador || e.setor ? terminalLocal() : null;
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
      const valores = { loja_id: l, terminal_id: terminal, nome: e.nome, tipo: e.tipo, endereco: e.endereco, largura: e.largura, abre_gaveta: e.abre_gaveta ? 1 : 0, padrao: e.padrao ? 1 : 0, ativa: 1, rodape: e.rodape, setor: e.setor || null };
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
    // documento (spec 67 §26): comprovante (não fiscal), cupom fiscal (DANFCE da NFC-e) ou termo do crediário;
    // "auto" = o de antes: DANFCE se tem nota, senão comprovante
    const e = await corpo(c, z.object({ segunda_via: z.boolean().default(false), abrir_gaveta: z.boolean().default(true), documento: z.enum(["auto", "comprovante", "fiscal", "termo"]).default("auto") }));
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
    if (e.documento === "termo") {
      if (!r.v.titulos.length) throw new ErroApi(409, "sem_crediario", "Esta venda não tem crediário.");
      await enviar(r.imp, montarTermoCrediario({ empresa: r.empresa, venda: r.v }, largura));
      return c.json({ ok: true, impressora: r.imp.nome, documento: "termo" });
    }
    if (e.documento === "fiscal" && !r.nota?.xml) throw new ErroApi(409, "sem_nfce", "Esta venda ainda não tem cupom fiscal (NFC-e) emitido.");
    if (r.nota?.xml && e.documento !== "comprovante") {
      await enviar(r.imp, montarDanfce(dadosDanfce(r.nota.xml), largura, gaveta));
      return c.json({ ok: true, impressora: r.imp.nome, documento: "danfce" });
    }
    const bytes = montarCupom({ empresa: r.empresa, venda: r.v, ...(r.imp.rodape ? { rodape: r.imp.rodape } : {}), segundaVia: e.segunda_via }, r.imp.largura === 32 ? 32 : 48, e.abrir_gaveta && !e.segunda_via && pagouEmDinheiro && r.imp.abre_gaveta === 1);
    await enviar(r.imp, bytes);
    return c.json({ ok: true, impressora: r.imp.nome, documento: "comprovante" });
  });

  /** Comprovante do TEF (via do cliente e/ou da loja) na impressora deste caixa; reimpressão também. */
  rota("POST", "/v1/impressao/tef/:id", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ via: z.enum(["cliente", "loja", "ambas"]).default("ambas") }));
    const enviar = exigirImpressao();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("tef_transacao").select(["loja_id", "comprovante_cliente", "comprovante_loja", "comprovante_reduzido"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!t) throw naoEncontrado("Transação do TEF");
      exigirTela(s.acesso, "pdv", t.loja_id);
      const imp = await impressoraDoCaixa(tx, s.tenantId, t.loja_id);
      if (!imp) throw new ErroApi(409, "sem_impressora", "Nenhuma impressora configurada para este caixa. Cadastre em Periféricos.");
      return { t, imp };
    });
    const vias = [
      ...(e.via !== "loja" && (r.t.comprovante_cliente || r.t.comprovante_reduzido) ? [{ titulo: "VIA DO CLIENTE", texto: (r.t.comprovante_cliente ?? r.t.comprovante_reduzido)! }] : []),
      ...(e.via !== "cliente" && r.t.comprovante_loja ? [{ titulo: "VIA DA LOJA", texto: r.t.comprovante_loja }] : []),
    ];
    if (!vias.length) throw new ErroApi(409, "sem_comprovante", "O TEF não mandou comprovante para esta transação.");
    await enviar(r.imp, montarComprovanteTef(vias, r.imp.largura === 32 ? 32 : 48));
    return c.json({ ok: true, impressora: r.imp.nome, vias: vias.length });
  });

  /** Comprovante do fechamento de caixa (spec 73): quem fechou imprime na hora; o gerente reimprime da tela de fechamentos. */
  rota("POST", "/v1/impressao/caixa/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const enviar = exigirImpressao();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const x = await tx.selectFrom("caixa_sessao").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!x) throw naoEncontrado("Caixa");
      // o próprio operador ou quem vê os fechamentos
      if (x.usuario_id !== s.usuarioId) exigirTela(s.acesso, "fechamentos_caixa", x.loja_id);
      if (x.status !== "fechada") throw new ErroApi(409, "caixa_aberto", "O caixa ainda está aberto.");
      const imp = await impressoraDoCaixa(tx, s.tenantId, x.loja_id);
      if (!imp) throw new ErroApi(409, "sem_impressora", "Nenhuma impressora configurada para este caixa. Cadastre em Periféricos.");
      const movs = await tx.selectFrom("caixa_mov").select(["tipo", "valor", "motivo", "autorizado_por"]).where("tenant_id", "=", s.tenantId).where("sessao_id", "=", id).orderBy("momento").execute();
      const ids = [x.usuario_id, ...movs.map((m) => m.autorizado_por)].filter((v): v is string => !!v);
      const us = new Map((await tx.selectFrom("usuario").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "in", ids).execute()).map((u) => [u.id, u.nome]));
      const pags = await tx.selectFrom("pagamento as p").innerJoin("venda as v", "v.id", "p.venda_id").select(["p.forma", (eb) => eb.fn.sum<number>("p.valor").as("v")]).where("v.tenant_id", "=", s.tenantId).where("v.sessao_id", "=", id).where("v.status", "=", "concluida").groupBy("p.forma").execute();
      const nv = await tx.selectFrom("venda").select((eb) => eb.fn.countAll<number>().as("n")).where("tenant_id", "=", s.tenantId).where("sessao_id", "=", id).where("status", "=", "concluida").executeTakeFirst();
      const tm = x.terminal_id ? await tx.selectFrom("terminal").select("nome").where("id", "=", x.terminal_id).executeTakeFirst() : null;
      const tenant = await tx.selectFrom("tenant").select("nome").where("id", "=", s.tenantId).executeTakeFirst();
      const l = await tx.selectFrom("loja").select(["nome", "cnpj"]).where("id", "=", x.loja_id).executeTakeFirst();
      const js = (v: unknown) => (v == null ? {} : typeof v === "string" ? (JSON.parse(v) as Record<string, number>) : (v as Record<string, number>));
      return {
        imp,
        dados: {
          empresa: { nome: tenant?.nome || l?.nome || "", documento: l?.cnpj ?? null },
          caixa: tm?.nome ?? "Caixa",
          operador: us.get(x.usuario_id) ?? "",
          abertura_em: x.abertura_em,
          fechamento_em: x.fechamento_em,
          valor_abertura: x.valor_abertura,
          vendas: Number(nv?.n ?? 0),
          vendas_por_forma: Object.fromEntries(pags.map((p) => [p.forma, Number(p.v ?? 0)])),
          movimentos: movs.map((m) => ({ tipo: m.tipo, valor: m.valor, motivo: m.motivo, autorizado_por: m.autorizado_por ? (us.get(m.autorizado_por) ?? null) : null })),
          esperado: js(x.esperado_json),
          declarado: js(x.declarado_json),
          diferenca: x.diferenca ?? 0,
        },
      };
    });
    await enviar(r.imp, montarFechamentoCaixa(r.dados, r.imp.largura === 32 ? 32 : 48));
    return c.json({ ok: true, impressora: r.imp.nome });
  });

  /**
   * Comandas da produção: cada item novo (ainda não impresso) sai na impressora do setor dele, agrupado por comanda.
   * A tela da cozinha do caixa instalado chama isto a cada poucos segundos; sem impressora do setor, nada acontece.
   */
  rota("POST", "/v1/producao/imprimir", { tela: "cozinha" }, async (c) => {
    const s = c.get("sessao");
    const enviar = exigirImpressao();
    const loja = s.acesso.lojas[0];
    if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    exigirTela(s.acesso, "cozinha", loja);
    const terminal = terminalLocal();
    const lotes = await a.emTenant(s.tenantId, async (tx) => {
      // spec 97 B1: cada impressora da produção tem UM computador dono e só ele imprime nela (vários computadores,
      // cada um com seu banco, imprimiam a mesma comanda duas vezes). Sem dono (cadastro antigo): continua como era.
      const imps = (await tx.selectFrom("impressora").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("ativa", "=", 1).where("apagado_em", "is", null).where("setor", "is not", null).where((w) => (terminal ? w.or([w("terminal_id", "=", terminal), w("terminal_id", "is", null)]) : w("terminal_id", "is", null))).execute()).filter((i) => !i.terminal_id || i.terminal_id === terminal);
      if (!imps.length) return [];
      const setores = [...new Set(imps.map((i) => i.setor!))];
      const itens = await tx
        .selectFrom("comanda_item as i")
        .innerJoin("comanda as c", "c.id", "i.comanda_id")
        .leftJoin("mesa as m", "m.id", "c.mesa_id")
        .select(["i.id", "i.comanda_id", "i.descricao", "i.quantidade", "i.unidade", "i.obs", "i.setor", "i.momento", "c.numero", "c.cliente_nome", "c.canal as canal_comanda", "m.numero as mesa"])
        .where("i.tenant_id", "=", s.tenantId)
        .where("c.loja_id", "=", loja)
        .where("i.status", "=", "pendente")
        .where("i.impresso_em", "is", null)
        .where("i.setor", "in", setores)
        .orderBy("i.momento")
        .limit(200)
        .execute();
      // delivery: itens com área de produção de pedidos que já podem ser feitos (pagos ou pagamento na entrega)
      const doDelivery = await tx
        .selectFrom("pedido_item as i")
        .innerJoin("pedido as p", "p.id", "i.pedido_id")
        .innerJoin("entrega as e", "e.pedido_id", "p.id")
        .innerJoin("produto as pr", "pr.id", "i.produto_id")
        .select(["i.id", "i.pedido_id", "i.descricao", "i.quantidade", "i.unidade", "pr.setor", "p.momento", "p.numero", "e.nome"])
        .where("i.tenant_id", "=", s.tenantId)
        .where("p.loja_id", "=", loja)
        .where("e.status", "=", "aguardando")
        .where("p.status", "in", ["aberto", "em_separacao"])
        .where("i.impresso_em", "is", null)
        .where("pr.setor", "in", setores)
        .orderBy("p.momento")
        .limit(200)
        .execute();
      // marca antes de mandar: dois caixas olhando não imprimem duas vezes
      if (itens.length) await tx.updateTable("comanda_item").set({ impresso_em: a.agora(), atualizado_em: a.agora() }).where("id", "in", itens.map((i) => i.id)).execute();
      if (doDelivery.length) await tx.updateTable("pedido_item").set({ impresso_em: a.agora(), atualizado_em: a.agora() }).where("id", "in", doDelivery.map((i) => i.id)).execute();
      const todos = [
        ...itens.map((i) => ({ ...i, delivery: false })),
        ...doDelivery.map((i) => ({ id: i.id, comanda_id: i.pedido_id, descricao: i.descricao, quantidade: i.quantidade, unidade: i.unidade, obs: null as string | null, setor: i.setor, momento: i.momento, numero: i.numero, cliente_nome: i.nome as string | null, canal_comanda: "delivery", mesa: null as number | null, delivery: true })),
      ];
      const grupos = new Map<string, typeof todos>();
      for (const i of todos) grupos.set(`${i.setor}|${i.comanda_id}`, [...(grupos.get(`${i.setor}|${i.comanda_id}`) ?? []), i]);
      return [...grupos.values()].map((g) => ({ imp: imps.find((x) => x.setor === g[0]!.setor)!, itens: g }));
    });
    let impressos = 0;
    const falhas: string[] = [];
    for (const l of lotes) {
      const p = l.itens[0]!;
      const destino = p.mesa ? `Mesa ${p.mesa}` : p.delivery ? `Delivery nº ${p.numero}` : p.canal_comanda === "totem" ? `Senha ${p.numero}` : `Comanda ${p.numero}`;
      const hora = new Date(p.momento).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
      const qtd = (q: number, u: string) => (u === "KG" ? `${(q / 1000).toFixed(3).replace(".", ",")}kg` : `${q / 1000}x`);
      try {
        await enviar(l.imp, montarComandaProducao({ setor: l.imp.setor!, destino, cliente: p.cliente_nome, momento: hora, itens: l.itens.map((i) => ({ quantidade: qtd(i.quantidade, i.unidade), descricao: i.descricao, obs: i.obs })) }, l.imp.largura === 32 ? 32 : 48));
        impressos += l.itens.length;
      } catch (e) {
        // não saiu: volta para a fila e tenta de novo na próxima
        const ids = l.itens.map((i) => i.id);
        await a.emTenant(s.tenantId, (tx) => (p.delivery ? tx.updateTable("pedido_item").set({ impresso_em: null }).where("id", "in", ids).execute() : tx.updateTable("comanda_item").set({ impresso_em: null }).where("id", "in", ids).execute()));
        falhas.push(e instanceof Error ? e.message : String(e));
      }
    }
    return c.json({ impressos, falhas });
  });
}
