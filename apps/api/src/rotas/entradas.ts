import { exigirTela, hojeEm, normalizarCodigo, textoBusca, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { ErroEntrada, custoUnitario, gerarDanfePdf, lerNotaCompra, type NotaCompra } from "@caixai/fiscal";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";

function lojaDe(s: Sessao, pedida: string | undefined): string {
  const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, "estoque", l);
  return l;
}

function ler(xml: string): NotaCompra {
  try {
    return lerNotaCompra(xml);
  } catch (e) {
    if (e instanceof ErroEntrada) throw new ErroApi(422, "xml_invalido", e.message);
    throw new ErroApi(422, "xml_invalido", "Não consegui ler esse XML.");
  }
}

/** Sugestão de produto para cada item: primeiro o que já foi casado com esse fornecedor, depois o código de barras. */
async function conferir(tx: Tx, tenantId: string, fornecedorId: string | null, n: NotaCompra) {
  const lembrados = fornecedorId ? await tx.selectFrom("produto_fornecedor").select(["codigo", "produto_id", "fator"]).where("tenant_id", "=", tenantId).where("fornecedor_id", "=", fornecedorId).where("apagado_em", "is", null).execute() : [];
  const eans = n.itens.map((i) => i.ean).filter((e): e is string => !!e);
  const porCodigo = eans.length
    ? await tx.selectFrom("produto_codigo").select(["codigo", "produto_id"]).where("tenant_id", "=", tenantId).where("codigo", "in", eans).where("apagado_em", "is", null).execute()
    : [];
  const porProduto = eans.length ? await tx.selectFrom("produto").select(["codigo", "id"]).where("tenant_id", "=", tenantId).where("codigo", "in", eans).where("apagado_em", "is", null).execute() : [];
  const ids = new Set<string>([...lembrados.map((l) => l.produto_id), ...porCodigo.map((p) => p.produto_id), ...porProduto.map((p) => p.id)]);
  const prods = ids.size ? await tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "custo", "preco"]).where("tenant_id", "=", tenantId).where("id", "in", [...ids]).where("apagado_em", "is", null).execute() : [];
  return n.itens.map((i) => {
    const lem = lembrados.find((l) => l.codigo === i.codigo);
    const idEan = i.ean ? (porCodigo.find((p) => p.codigo === i.ean)?.produto_id ?? porProduto.find((p) => p.codigo === i.ean)?.id) : undefined;
    const produtoId = lem?.produto_id ?? idEan ?? null;
    const produto = prods.find((p) => p.id === produtoId) ?? null;
    return { ...i, produto, fator: lem?.fator ?? 1000, como: produto ? (lem ? "lembrado" : "codigo_barras") : null };
  });
}

export function registrarEntradas({ a, rota, corpo, idDaRota }: Contexto) {
  rota("POST", "/v1/entradas/xml", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), xml: z.string().min(200).max(5_000_000) }));
    const loja = lojaDe(s, e.loja);
    const n = ler(e.xml);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("loja").select("cnpj").where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      // nota para outra empresa (raiz do CNPJ diferente) não entra
      if (l?.cnpj && n.destinatario.cnpj && l.cnpj.slice(0, 8) !== n.destinatario.cnpj.slice(0, 8)) throw new ErroApi(422, "nota_de_outra_empresa", "Essa nota foi emitida para outra empresa.");
      const ja = await tx.selectFrom("entrada_nota").select(["id", "status"]).where("tenant_id", "=", s.tenantId).where("chave", "=", n.chave).where("apagado_em", "is", null).executeTakeFirst();
      if (ja?.status === "lancada") throw new ErroApi(409, "ja_lancada", "Essa nota já foi lançada.");

      // fornecedor pelo CNPJ/CPF; se não existe, cadastra
      const doc = n.emitente.cnpj ?? n.emitente.cpf;
      let forn = doc ? await tx.selectFrom("fornecedor").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("documento", "=", doc).where("apagado_em", "is", null).executeTakeFirst() : undefined;
      let fornecedorNovo = false;
      if (!forn) {
        const id = uuidv7();
        const nome = n.emitente.fantasia || n.emitente.nome;
        await tx.insertInto("fornecedor").values({ id, tenant_id: s.tenantId, nome, documento: doc, telefone: null, email: null, observacao: `Cadastrado pela NF-e ${n.numero}.`, ativo: 1, busca: textoBusca(nome, doc), ...a.controle() }).execute();
        forn = { id, nome };
        fornecedorNovo = true;
      }
      const id = ja?.id ?? uuidv7();
      if (!ja) {
        await tx
          .insertInto("entrada_nota")
          .values({ id, tenant_id: s.tenantId, loja_id: loja, fornecedor_id: forn.id, chave: n.chave, numero: n.numero, serie: n.serie, emissao: n.emissao, total: n.total, status: "conferindo", xml: e.xml, usuario_id: s.usuarioId, momento: a.agora(), lancada_em: null, ...a.controle() })
          .execute();
      }
      return { id, forn, fornecedorNovo, itens: await conferir(tx, s.tenantId, forn.id, n) };
    });
    return c.json(
      { id: r.id, chave: n.chave, numero: n.numero, serie: n.serie, emissao: n.emissao, total: n.total, autorizada: n.autorizada, fornecedor: { ...r.forn, novo: r.fornecedorNovo }, duplicatas: n.duplicatas, itens: r.itens },
      201,
    );
  });

  rota("GET", "/v1/entradas", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx
        .selectFrom("entrada_nota as e")
        .leftJoin("fornecedor as f", "f.id", "e.fornecedor_id")
        .select(["e.id", "e.numero", "e.serie", "e.emissao", "e.total", "e.status", "e.momento", "f.nome as fornecedor"])
        .where("e.tenant_id", "=", s.tenantId)
        .where("e.loja_id", "=", loja)
        .where("e.apagado_em", "is", null)
        .orderBy("e.momento", "desc")
        .limit(100)
        .execute(),
    );
    return c.json(r);
  });

  rota("GET", "/v1/entradas/:id", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const e = await tx.selectFrom("entrada_nota").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!e) return null;
      const n = ler(e.xml);
      const f = e.fornecedor_id ? await tx.selectFrom("fornecedor").select(["id", "nome"]).where("id", "=", e.fornecedor_id).executeTakeFirst() : null;
      return { e, n, f, itens: await conferir(tx, s.tenantId, e.fornecedor_id, n) };
    });
    if (!r) throw naoEncontrado("Entrada");
    exigirTela(s.acesso, "estoque", r.e.loja_id);
    if (c.req.query("pdf") === "1") return c.body((await gerarDanfePdf(r.e.xml)) as unknown as ArrayBuffer, 200, { "content-type": "application/pdf", "content-disposition": `inline; filename="${r.n.chave}.pdf"` });
    return c.json({ id, status: r.e.status, chave: r.n.chave, numero: r.n.numero, serie: r.n.serie, emissao: r.n.emissao, total: r.n.total, autorizada: r.n.autorizada, fornecedor: r.f, duplicatas: r.n.duplicatas, itens: r.itens });
  });

  rota("POST", "/v1/entradas/:id/lancar", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(
      c,
      z.object({
        itens: z
          .array(
            z.object({
              n: z.number().int().min(1),
              produto_id: z.uuid().optional(),
              /** Cadastra o produto na hora, com o preço de venda informado. */
              novo: z.object({ descricao: z.string().trim().min(2).max(120), preco: z.number().int().min(0), unidade: z.string().trim().min(1).max(6).default("UN") }).optional(),
              /** Quantas unidades nossas vêm em 1 do fornecedor (milésimos): caixa com 12 = 12000. */
              fator: z.number().int().min(1).max(100_000_000).default(1000),
              ignorar: z.boolean().default(false),
            }),
          )
          .min(1),
        /** duplicatas: uma conta por duplicata (ou uma no dia da emissão); nenhuma: já foi paga. */
        contas: z.enum(["duplicatas", "nenhuma"]).default("duplicatas"),
      }),
    );
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const en = await tx.selectFrom("entrada_nota").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!en) throw naoEncontrado("Entrada");
      exigirTela(s.acesso, "estoque", en.loja_id);
      if (en.status === "lancada") throw new ErroApi(409, "ja_lancada", "Essa nota já foi lançada.");
      const n = ler(en.xml);
      const forn = en.fornecedor_id ? await tx.selectFrom("fornecedor").select("nome").where("id", "=", en.fornecedor_id).executeTakeFirst() : undefined;
      const escolhas = new Map(e.itens.map((i) => [i.n, i]));
      const faltando = n.itens.filter((i) => {
        const x = escolhas.get(i.n);
        return !x || (!x.ignorar && !x.produto_id && !x.novo);
      });
      if (faltando.length) throw new ErroApi(422, "itens_sem_produto", `Escolha o produto de: ${faltando.slice(0, 3).map((i) => i.descricao).join("; ")}.`);

      let entradas = 0;
      for (const item of n.itens) {
        const x = escolhas.get(item.n)!;
        if (x.ignorar) continue;
        let produtoId = x.produto_id ?? null;
        if (produtoId) {
          const p = await tx.selectFrom("produto").select(["id", "ncm"]).where("tenant_id", "=", s.tenantId).where("id", "=", produtoId).where("apagado_em", "is", null).executeTakeFirst();
          if (!p) throw new ErroApi(422, "produto_inexistente", `Produto do item ${item.n} não existe.`);
        } else {
          // produto novo: código = código de barras da nota (ou o do fornecedor com prefixo)
          produtoId = uuidv7();
          let cod = normalizarCodigo(item.ean ?? `F${item.codigo}`).slice(0, 30);
          const usado = await tx.selectFrom("produto").select("id").where("tenant_id", "=", s.tenantId).where("codigo", "=", cod).where("apagado_em", "is", null).executeTakeFirst();
          if (usado) cod = `${cod.slice(0, 24)}-${produtoId.slice(-5)}`;
          await tx
            .insertInto("produto")
            .values({
              id: produtoId, tenant_id: s.tenantId, codigo: cod, descricao: x.novo!.descricao, tipo: "produto", unidade: x.novo!.unidade.toUpperCase(), por_peso: 0, preco: x.novo!.preco, custo: null,
              controla_estoque: 1, estoque_minimo: null, categoria_id: null, ncm: item.ncm, cest: item.cest, modelo_tributario_id: null, ativo: 1, no_cardapio: 1, busca: textoBusca(x.novo!.descricao, cod), ...a.controle(),
            })
            .execute();
        }
        const { quantidade, custo } = custoUnitario(item, x.fator);
        await tx
          .insertInto("estoque_mov")
          .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: en.loja_id, produto_id: produtoId, tipo: "entrada", quantidade, custo_unitario: custo, origem_tipo: "entrada_nota", origem_id: en.id, motivo: `NF-e ${n.numero} ${forn?.nome ?? ""}`.trim(), usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() })
          .execute();
        const ctl = a.controle();
        const atual = await tx.selectFrom("produto").select(["ncm", "cest"]).where("id", "=", produtoId).executeTakeFirstOrThrow();
        await tx
          .updateTable("produto")
          .set({ custo, ...(atual.ncm ? {} : { ncm: item.ncm }), ...(atual.cest || !item.cest ? {} : { cest: item.cest }), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
          .where("id", "=", produtoId)
          .execute();
        // lembra o casamento para a próxima nota desse fornecedor
        if (en.fornecedor_id) {
          const mem = await tx.selectFrom("produto_fornecedor").select("id").where("tenant_id", "=", s.tenantId).where("fornecedor_id", "=", en.fornecedor_id).where("codigo", "=", item.codigo).executeTakeFirst();
          if (mem) await tx.updateTable("produto_fornecedor").set({ produto_id: produtoId, fator: x.fator, apagado_em: null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", mem.id).execute();
          else await tx.insertInto("produto_fornecedor").values({ id: uuidv7(), tenant_id: s.tenantId, fornecedor_id: en.fornecedor_id, codigo: item.codigo, produto_id: produtoId, fator: x.fator, ...a.controle() }).execute();
        }
        entradas++;
      }

      // contas a pagar pelas duplicatas (ou uma só, vencendo na emissão)
      const contas: string[] = [];
      if (e.contas === "duplicatas") {
        const parcelas = n.duplicatas.length ? n.duplicatas : [{ numero: "1", vencimento: n.emissao || hojeEm("America/Sao_Paulo", a.agora()), valor: n.total }];
        const grupo = uuidv7();
        for (const [i, d] of parcelas.entries()) {
          const tid = uuidv7();
          await tx
            .insertInto("titulo_pagar")
            .values({
              id: tid, tenant_id: s.tenantId, loja_id: en.loja_id, fornecedor_id: en.fornecedor_id, categoria_id: null, descricao: `Compra NF-e ${n.numero}${forn ? ` · ${forn.nome}` : ""}`, documento: `NF ${n.numero}${parcelas.length > 1 ? `/${d.numero}` : ""}`,
              vencimento: d.vencimento, valor: d.valor, status: "aberto", grupo_id: parcelas.length > 1 ? grupo : null, parcela: i + 1, parcelas: parcelas.length, origem_tipo: "entrada_nota", origem_id: en.id, momento: a.agora(), ...a.controle(),
            })
            .execute();
          contas.push(tid);
        }
      }
      const ctl = a.controle();
      await tx.updateTable("entrada_nota").set({ status: "lancada", lancada_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", en.id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: en.loja_id, tela: "estoque", acao: "entrada_nota", entidade: "entrada_nota", entidadeId: en.id, depois: { numero: n.numero, itens: entradas, contas: contas.length } });
      return { entradas, contas };
    });
    return c.json({ ok: true, itens_lancados: r.entradas, contas_a_pagar: r.contas.length });
  });
}
