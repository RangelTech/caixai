import { exigirTela, hojeEm, normalizarCodigo, textoBusca, uuidv7 } from "@caixai/core";
import { aprenderNcm } from "../servicos/ncmApelido.js";
import { travarSequencia } from "../servicos/trava.js";
import type { Tx } from "@caixai/db";
import { ErroEntrada, custoUnitario, gerarDanfePdf, lerNotaCompra, type NotaCompra } from "@caixai/fiscal";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { saldos } from "./estoque.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { modeloDaChave, sugerirChave } from "../servicos/catalogoModelos.js";

function modeloSugerido(modelos: Parameters<typeof modeloDaChave>[0], ncm: string | null, cfop: string | null): string | null {
  const sug = sugerirChave(ncm, cfop);
  return sug ? (modeloDaChave(modelos, sug.chave)?.id ?? null) : null;
}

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
  const prods = ids.size ? await tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "custo", "preco", "embalagem_qtd"]).where("tenant_id", "=", tenantId).where("id", "in", [...ids]).where("apagado_em", "is", null).execute() : [];
  return n.itens.map((i) => {
    const lem = lembrados.find((l) => l.codigo === i.codigo);
    const idEan = i.ean ? (porCodigo.find((p) => p.codigo === i.ean)?.produto_id ?? porProduto.find((p) => p.codigo === i.ean)?.id) : undefined;
    const produtoId = lem?.produto_id ?? idEan ?? null;
    const produto = prods.find((p) => p.id === produtoId) ?? null;
    // fornecedor vende em caixa/fardo e o produto diz "caixa com N": já sugere N (senão 1 para 1)
    const emCaixa = /^(CX|CXA|FD|FARDO|PCT|PC|PAC|DZ|DUZ|BD|EMB)/i.test(i.unidade) && (produto?.embalagem_qtd ?? 0) >= 2;
    return { ...i, produto, fator: lem?.fator ?? (emCaixa ? produto!.embalagem_qtd! * 1000 : 1000), como: produto ? (lem ? "lembrado" : "codigo_barras") : null };
  });
}

export function registrarEntradas({ a, rota, corpo, idDaRota }: Contexto) {
  rota("POST", "/v1/entradas/xml", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), xml: z.string().min(200).max(5_000_000) }));
    const loja = lojaDe(s, e.loja);
    const n = ler(e.xml);
    // cada item ensina a base de nomes -> NCM (o nome do fornecedor e o NCM que ele declarou)
    void aprenderNcm(a, n.itens.map((i) => ({ termo: i.descricao, ncm: i.ncm ?? "", fonte: "nota" as const })));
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
        .select(["e.id", "e.numero", "e.serie", "e.emissao", "e.total", "e.status", "e.momento", "e.fonte", "e.manifestacao", "e.emitente_nome", "e.chave", "f.nome as fornecedor"])
        .where("e.tenant_id", "=", s.tenantId)
        .where("e.loja_id", "=", loja)
        .where("e.apagado_em", "is", null)
        .orderBy("e.momento", "desc")
        .limit(100)
        .execute(),
    );
    return c.json(r);
  });

  /**
   * De qual fornecedor comprar (spec 94 §5.7): pelas notas de compra já recebidas, o custo de cada fornecedor para o item e o
   * crédito de ICMS que a nota dá. Crédito só vale para quem é do regime normal (Presumido ou Real); no Simples e no MEI o custo
   * real é o preço pago. Cálculo nosso, pelo XML: o modelo só explica.
   */
  rota("GET", "/v1/entradas/comparar", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const palavras = textoBusca(c.req.query("q") ?? "").split(" ").filter((p) => p.length >= 3);
    if (!palavras.length) throw new ErroApi(422, "sem_termo", "Diga qual produto comparar.");
    const r = await a.emTenant(s.tenantId, async (tx) => ({
      l: await tx.selectFrom("loja").select("regime").where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst(),
      notas: await tx.selectFrom("entrada_nota").select(["xml", "emissao"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).orderBy("momento", "desc").limit(300).execute(),
    }));
    const credita = r.l?.regime === "presumido" || r.l?.regime === "real";
    const porForn = new Map<string, { fornecedor: string; cnpj: string | null; item: string; unidade: string; emissao: string; custo: number; credito: number; aliq: number }>();
    for (const n of r.notas) {
      let nota: NotaCompra;
      try {
        nota = lerNotaCompra(n.xml);
      } catch {
        continue;
      }
      for (const i of nota.itens) {
        if (!i.quantidade || !palavras.every((p) => textoBusca(i.descricao).includes(p))) continue;
        const k = nota.emitente.cnpj ?? nota.emitente.nome;
        const atual = porForn.get(k);
        if (atual && atual.emissao >= nota.emissao) continue; // vale a compra mais recente de cada fornecedor
        porForn.set(k, { fornecedor: nota.emitente.nome, cnpj: nota.emitente.cnpj, item: i.descricao, unidade: i.unidade, emissao: nota.emissao, custo: Math.round((i.total * 1000) / i.quantidade), credito: Math.round((i.creditoIcms * 1000) / i.quantidade), aliq: i.aliqCredito });
      }
    }
    const lista = [...porForn.values()].map((x) => ({ ...x, custo_real: credita ? x.custo - x.credito : x.custo })).sort((p, q) => p.custo_real - q.custo_real);
    const melhor = lista[0];
    return c.json({
      regime: r.l?.regime ?? null,
      aproveita_credito: credita,
      regra: credita ? "Regime normal: o ICMS destacado na nota de compra vira crédito e abate o imposto da venda. Custo real = preço pago − crédito." : "Simples Nacional ou MEI: a empresa não usa o crédito de ICMS da compra. Custo real = preço pago.",
      valores_em: "centavos por unidade da nota",
      fornecedores: lista,
      melhor: melhor ? { fornecedor: melhor.fornecedor, custo_real: melhor.custo_real, economia_por_unidade: lista.length > 1 ? lista.at(-1)!.custo_real - melhor.custo_real : 0 } : null,
    });
  });

  rota("GET", "/v1/entradas/:id", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const e = await tx.selectFrom("entrada_nota").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!e) return null;
      // resumo da SEFAZ (sem itens): mostra o que veio e espera o XML completo
      if (e.status === "sefaz_resumo" || (e.fonte === "sefaz" && !e.xml.includes("<det "))) return { resumo: e };
      const n = ler(e.xml);
      const f = e.fornecedor_id ? await tx.selectFrom("fornecedor").select(["id", "nome"]).where("id", "=", e.fornecedor_id).executeTakeFirst() : null;
      return { e, n, f, itens: await conferir(tx, s.tenantId, e.fornecedor_id, n) };
    });
    if (!r) throw naoEncontrado("Entrada");
    if ("resumo" in r) {
      const e = r.resumo;
      exigirTela(s.acesso, "estoque", e.loja_id);
      return c.json({ id, status: e.status, chave: e.chave, numero: e.numero, serie: e.serie, emissao: e.emissao, total: e.total, autorizada: true, fornecedor: e.emitente_nome ? { id: null, nome: e.emitente_nome } : null, duplicatas: [], itens: [], fonte: e.fonte, manifestacao: e.manifestacao, resumo: true });
    }
    exigirTela(s.acesso, "estoque", r.e.loja_id);
    if (c.req.query("pdf") === "1") return c.body((await gerarDanfePdf(r.e.xml)) as unknown as ArrayBuffer, 200, { "content-type": "application/pdf", "content-disposition": `inline; filename="${r.n.chave}.pdf"` });
    return c.json({ id, status: r.e.status, fonte: r.e.fonte, manifestacao: r.e.manifestacao, resumo: false, chave: r.n.chave, numero: r.n.numero, serie: r.n.serie, emissao: r.n.emissao, total: r.n.total, autorizada: r.n.autorizada, fornecedor: r.f, duplicatas: r.n.duplicatas, itens: r.itens });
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
      // nota que chegou só como resumo da SEFAZ: o XML completo vem na próxima busca, depois da ciência
      if (en.status === "sefaz_resumo") throw new ErroApi(409, "so_resumo", "A SEFAZ mandou só o resumo desta nota. O XML completo chega na próxima busca (até 6 horas), aí dá para lançar.");
      if (en.status === "recusada") throw new ErroApi(409, "recusada", "Esta nota foi recusada (desconhecida ou não realizada).");
      const n = ler(en.xml);
      const forn = en.fornecedor_id ? await tx.selectFrom("fornecedor").select("nome").where("id", "=", en.fornecedor_id).executeTakeFirst() : undefined;
      const escolhas = new Map(e.itens.map((i) => [i.n, i]));
      const faltando = n.itens.filter((i) => {
        const x = escolhas.get(i.n);
        return !x || (!x.ignorar && !x.produto_id && !x.novo);
      });
      if (faltando.length) throw new ErroApi(422, "itens_sem_produto", `Escolha o produto de: ${faltando.slice(0, 3).map((i) => i.descricao).join("; ")}.`);

      let entradas = 0;
      // produto novo já entra com o modelo tributário sugerido pelo NCM e pelo CFOP do fornecedor (spec 81 item 45)
      const modelos = await tx.selectFrom("modelo_tributario").select(["id", "nome", "perfil_json", "padrao"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute();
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
              controla_estoque: 1, estoque_minimo: null, categoria_id: null, ncm: item.ncm, cest: item.cest, modelo_tributario_id: modeloSugerido(modelos, item.ncm, item.cfop), ativo: 1, no_cardapio: 1, busca: textoBusca(x.novo!.descricao, cod), ...a.controle(),
            })
            .execute();
        }
        const { quantidade, custo } = custoUnitario(item, x.fator);
        // lote e validade da nota (rastro): o estoque entra por lote; o que a nota não detalhou entra sem lote
        const partes: { lote_id: string | null; quantidade: number }[] = [];
        let restante = quantidade;
        for (const r of item.rastros ?? []) {
          const q = Math.min(restante, Math.round((r.quantidade * (x.fator ?? 1000)) / 1000));
          if (q <= 0) continue;
          let lote = await tx.selectFrom("estoque_lote").select("id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", en.loja_id).where("produto_id", "=", produtoId).where("lote", "=", r.lote).executeTakeFirst();
          if (!lote) {
            lote = { id: uuidv7() };
            await tx.insertInto("estoque_lote").values({ id: lote.id, tenant_id: s.tenantId, loja_id: en.loja_id, produto_id: produtoId, lote: r.lote.slice(0, 30), fabricacao: r.fabricacao ?? null, validade: r.validade!, momento: a.agora(), ...a.controle() }).execute();
          }
          partes.push({ lote_id: lote.id, quantidade: q });
          restante -= q;
        }
        if (restante > 0) partes.push({ lote_id: null, quantidade: restante });
        for (const p of partes)
          await tx
            .insertInto("estoque_mov")
            .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: en.loja_id, produto_id: produtoId, tipo: "entrada", quantidade: p.quantidade, custo_unitario: custo, origem_tipo: "entrada_nota", origem_id: en.id, motivo: `NF-e ${n.numero} ${forn?.nome ?? ""}`.trim(), usuario_id: s.usuarioId, momento: a.agora(), lote_id: p.lote_id, ...a.controle() })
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

  /**
   * Entrada de nota sem XML (nota de papel, fornecedor pequeno): fornecedor, número, itens com custo e as parcelas.
   * Mesmo efeito da do XML: estoque, custo do produto, contas a pagar e o registro da nota para o fiscal.
   */
  const EntradaManual = z.object({
        loja: z.uuid().optional(),
        fornecedor_id: z.uuid(),
        numero: z.number().int().min(1).max(999_999_999),
        serie: z.number().int().min(0).max(999).default(1),
        emissao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        /** chave de 44 números, se a nota tiver (sem XML em mãos) */
        chave: z.string().regex(/^\d{44}$/).optional(),
        // lote e validade (medicamento e alimento): entram no estoque por lote e vão para o SNGPC
        itens: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1), custo_unitario: z.number().int().min(0), lote: z.string().trim().min(1).max(30).optional(), validade: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })).min(1).max(300),
        /** outros valores da nota (frete, IPI, ST) que entram no total a pagar */
        acrescimos: z.number().int().min(0).default(0),
        parcelas: z.array(z.object({ vencimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), valor: z.number().int().min(1) })).max(24).default([]),
  });

  async function lancarManual(tx: Tx, s: Sessao, loja: string, e: z.infer<typeof EntradaManual>) {
      const forn = await tx.selectFrom("fornecedor").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.fornecedor_id).where("apagado_em", "is", null).executeTakeFirst();
      if (!forn) throw naoEncontrado("Fornecedor");
      const prods = await tx.selectFrom("produto").select(["id", "controla_estoque"]).where("tenant_id", "=", s.tenantId).where("id", "in", e.itens.map((i) => i.produto_id)).where("apagado_em", "is", null).execute();
      if (prods.length !== new Set(e.itens.map((i) => i.produto_id)).size) throw new ErroApi(422, "produto_inexistente", "Algum produto não foi encontrado.");
      const total = e.itens.reduce((t, i) => t + Math.round((i.quantidade * i.custo_unitario) / 1000), 0) + e.acrescimos;
      if (e.parcelas.length && e.parcelas.reduce((t, p) => t + p.valor, 0) !== total) throw new ErroApi(422, "parcelas_diferentes", "A soma das parcelas precisa dar o total da nota.");
      const chave = e.chave ?? `MANUAL-${forn.id.slice(-8)}-${e.serie}-${e.numero}`;
      const dup = await tx.selectFrom("entrada_nota").select("id").where("tenant_id", "=", s.tenantId).where("chave", "=", chave).where("apagado_em", "is", null).executeTakeFirst();
      if (dup) throw new ErroApi(409, "ja_lancada", "Essa nota desse fornecedor já foi lançada.");
      const id = uuidv7();
      await tx
        .insertInto("entrada_nota")
        .values({ id, tenant_id: s.tenantId, loja_id: loja, fornecedor_id: forn.id, chave, numero: e.numero, serie: e.serie, emissao: e.emissao, total, status: "lancada", xml: "", usuario_id: s.usuarioId, momento: a.agora(), lancada_em: a.agora(), ...a.controle() })
        .execute();
      const ctl = a.controle();
      for (const it of e.itens) {
        const p = prods.find((x) => x.id === it.produto_id)!;
        let loteId: string | null = null;
        if (it.lote) {
          if (!it.validade) throw new ErroApi(422, "validade_obrigatoria", `Informe a validade do lote ${it.lote}.`);
          const ja = await tx.selectFrom("estoque_lote").select(["id", "validade"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("produto_id", "=", it.produto_id).where("lote", "=", it.lote).executeTakeFirst();
          if (ja && ja.validade !== it.validade) throw new ErroApi(409, "lote_outra_validade", `O lote ${it.lote} já entrou com validade ${ja.validade.split("-").reverse().join("/")}. Confira a nota.`);
          loteId = ja?.id ?? uuidv7();
          if (!ja) await tx.insertInto("estoque_lote").values({ id: loteId, tenant_id: s.tenantId, loja_id: loja, produto_id: it.produto_id, lote: it.lote, fabricacao: null, validade: it.validade, momento: a.agora(), ...a.controle() }).execute();
        }
        if (p.controla_estoque === 1 || loteId)
          await tx
            .insertInto("estoque_mov")
            .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, produto_id: it.produto_id, tipo: "entrada", quantidade: it.quantidade, custo_unitario: it.custo_unitario, origem_tipo: "entrada_nota", origem_id: id, motivo: `Nota ${e.numero} ${forn.nome}`, usuario_id: s.usuarioId, momento: a.agora(), lote_id: loteId, ...a.controle() })
            .execute();
        await tx.updateTable("produto").set({ custo: it.custo_unitario, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", it.produto_id).execute();
      }
      const grupo = uuidv7();
      for (const [n, d] of e.parcelas.entries()) {
        await tx
          .insertInto("titulo_pagar")
          .values({
            id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, fornecedor_id: forn.id, categoria_id: null, descricao: `Compra nota ${e.numero} · ${forn.nome}`, documento: `NF ${e.numero}${e.parcelas.length > 1 ? `/${n + 1}` : ""}`,
            vencimento: d.vencimento, valor: d.valor, status: "aberto", grupo_id: e.parcelas.length > 1 ? grupo : null, parcela: n + 1, parcelas: e.parcelas.length, origem_tipo: "entrada_nota", origem_id: id, momento: a.agora(), ...a.controle(),
          })
          .execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "estoque", acao: "entrada_manual", entidade: "entrada_nota", entidadeId: id, depois: { numero: e.numero, itens: e.itens.length, total } });
      return { id, total, contas: e.parcelas.length };
  }

  rota("POST", "/v1/entradas/manual", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaManual);
    const loja = lojaDe(s, e.loja);
    const r = await a.emTenant(s.tenantId, (tx) => lancarManual(tx, s, loja, e));
    return c.json({ ok: true, ...r, itens_lancados: e.itens.length, contas_a_pagar: r.contas }, 201);
  });

  // ================= pedido de compra ao fornecedor =================
  const ItensCompra = z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1), custo_unitario: z.number().int().min(0) })).min(1).max(300);

  async function detalheCompra(tx: Tx, tenantId: string, id: string) {
    const p = await tx.selectFrom("pedido_compra as p").innerJoin("fornecedor as f", "f.id", "p.fornecedor_id").select(["p.id", "p.numero", "p.status", "p.fornecedor_id", "f.nome as fornecedor", "f.telefone as fornecedor_telefone", "p.previsto_para", "p.observacao", "p.total", "p.entrada_id", "p.momento"]).where("p.tenant_id", "=", tenantId).where("p.id", "=", id).where("p.apagado_em", "is", null).executeTakeFirst();
    if (!p) return null;
    const itens = await tx.selectFrom("pedido_compra_item").select(["produto_id", "descricao", "unidade", "quantidade", "custo_unitario", "total"]).where("tenant_id", "=", tenantId).where("pedido_compra_id", "=", id).orderBy("ordem").execute();
    return { ...p, itens };
  }

  rota("GET", "/v1/compras", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx.selectFrom("pedido_compra as p").innerJoin("fornecedor as f", "f.id", "p.fornecedor_id").select(["p.id", "p.numero", "p.status", "f.nome as fornecedor", "p.total", "p.previsto_para", "p.momento"]).where("p.tenant_id", "=", s.tenantId).where("p.loja_id", "=", loja).where("p.apagado_em", "is", null).orderBy("p.momento", "desc").limit(200).execute(),
    );
    return c.json(r);
  });

  /** O que comprar: produtos abaixo do mínimo, com quantidade para voltar ao dobro do mínimo (arredondada à caixa), o último fornecedor e o custo. */
  rota("GET", "/v1/compras/sugestao", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const prods = await tx.selectFrom("produto").select(["id", "descricao", "unidade", "estoque_minimo", "custo", "embalagem_qtd", "por_peso"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("controla_estoque", "=", 1).where("estoque_minimo", "is not", null).where("apagado_em", "is", null).execute();
      if (!prods.length) return [];
      const sal = await saldos(tx, s.tenantId, loja, prods.map((p) => p.id));
      const baixos = prods.filter((p) => (sal.get(p.id) ?? 0) < p.estoque_minimo!);
      if (!baixos.length) return [];
      // fornecedor: o da última entrada desse produto
      const ultimos = await tx
        .selectFrom("estoque_mov as m")
        .innerJoin("entrada_nota as en", "en.id", "m.origem_id")
        .innerJoin("fornecedor as f", "f.id", "en.fornecedor_id")
        .select(["m.produto_id", "f.id as fornecedor_id", "f.nome as fornecedor", "m.momento"])
        .where("m.tenant_id", "=", s.tenantId)
        .where("m.origem_tipo", "=", "entrada_nota")
        .where("m.produto_id", "in", baixos.map((p) => p.id))
        .orderBy("m.momento", "desc")
        .execute();
      return baixos.map((p) => {
        const saldo = sal.get(p.id) ?? 0;
        const falta = p.estoque_minimo! * 2 - saldo;
        const caixa = (p.embalagem_qtd ?? 1) * 1000;
        const quantidade = Math.max(caixa, Math.ceil(falta / caixa) * caixa);
        const u = ultimos.find((x) => x.produto_id === p.id);
        return { produto_id: p.id, descricao: p.descricao, unidade: p.unidade, saldo, estoque_minimo: p.estoque_minimo, quantidade, custo_unitario: p.custo, fornecedor_id: u?.fornecedor_id ?? null, fornecedor: u?.fornecedor ?? null };
      });
    });
    return c.json(r);
  });

  rota("GET", "/v1/compras/:id", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) => detalheCompra(tx, s.tenantId, idDaRota(c)));
    if (!r) throw naoEncontrado("Pedido de compra");
    return c.json(r);
  });

  rota("POST", "/v1/compras", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), fornecedor_id: z.uuid(), itens: ItensCompra, previsto_para: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), observacao: z.string().max(500).nullable().optional() }));
    const loja = lojaDe(s, e.loja);
    const id = uuidv7();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const forn = await tx.selectFrom("fornecedor").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.fornecedor_id).where("apagado_em", "is", null).executeTakeFirst();
      if (!forn) throw naoEncontrado("Fornecedor");
      const prods = await tx.selectFrom("produto").select(["id", "descricao", "unidade"]).where("tenant_id", "=", s.tenantId).where("id", "in", e.itens.map((i) => i.produto_id)).where("apagado_em", "is", null).execute();
      if (prods.length !== new Set(e.itens.map((i) => i.produto_id)).size) throw new ErroApi(422, "produto_inexistente", "Algum produto não foi encontrado.");
      await travarSequencia(tx, "pedido_compra", s.tenantId, loja);
      const numero = Number((await tx.selectFrom("pedido_compra").select((eb) => eb.fn.max("numero").as("n")).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).executeTakeFirst())?.n ?? 0) + 1;
      const total = e.itens.reduce((t, i) => t + Math.round((i.quantidade * i.custo_unitario) / 1000), 0);
      await tx.insertInto("pedido_compra").values({ id, tenant_id: s.tenantId, loja_id: loja, numero, fornecedor_id: e.fornecedor_id, status: "aberto", previsto_para: e.previsto_para ?? null, observacao: e.observacao ?? null, total, entrada_id: null, usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() }).execute();
      for (const [n, it] of e.itens.entries()) {
        const p = prods.find((x) => x.id === it.produto_id)!;
        await tx.insertInto("pedido_compra_item").values({ id: uuidv7(), tenant_id: s.tenantId, pedido_compra_id: id, ordem: n + 1, produto_id: p.id, descricao: p.descricao, unidade: p.unidade, quantidade: it.quantidade, custo_unitario: it.custo_unitario, total: Math.round((it.quantidade * it.custo_unitario) / 1000), ...a.controle() }).execute();
      }
      return detalheCompra(tx, s.tenantId, id);
    });
    return c.json(r, 201);
  });

  rota("POST", "/v1/compras/:id/status", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ para: z.enum(["enviado", "cancelado"]) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("pedido_compra").select("status").where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Pedido de compra");
      if (p.status === "recebido" || p.status === "cancelado") throw new ErroApi(409, "fechado", "Este pedido de compra já foi recebido ou cancelado.");
      await tx.updateTable("pedido_compra").set({ status: e.para, atualizado_em: a.agora() }).where("id", "=", id).execute();
      return detalheCompra(tx, s.tenantId, id);
    });
    return c.json(r);
  });

  /** Chegou a mercadoria: lança a entrada da nota com os itens (conferidos) e fecha o pedido de compra. */
  rota("POST", "/v1/compras/:id/receber", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, EntradaManual.omit({ fornecedor_id: true }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("pedido_compra").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Pedido de compra");
      if (p.status === "recebido" || p.status === "cancelado") throw new ErroApi(409, "fechado", "Este pedido de compra já foi recebido ou cancelado.");
      const en = await lancarManual(tx, s, p.loja_id, { ...e, fornecedor_id: p.fornecedor_id });
      await tx.updateTable("pedido_compra").set({ status: "recebido", entrada_id: en.id, atualizado_em: a.agora() }).where("id", "=", id).execute();
      return { ...en, compra: await detalheCompra(tx, s.tenantId, id) };
    });
    return c.json(r, 201);
  });
}
