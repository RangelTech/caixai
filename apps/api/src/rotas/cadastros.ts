import { UNIDADES, documentoValido, filtrosPessoa, passaFiltroPessoa, type PessoaFiltravel, normalizarChavePix, normalizarCodigo, soDigitos, textoBusca, uuidv7, validarProduto } from "@caixai/core";
import { aprenderNcm } from "../servicos/ncmApelido.js";
import type { Tx } from "@caixai/db";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { saldos } from "./estoque.js";
import { ehImagemDeVerdade, NAO_E_FOTO } from "../servicos/imagemReal.js";

const centavos = z.number().int().min(0).max(1_000_000_000_00);

/** Filtro de busca: cada palavra precisa aparecer (sem acento, sem maiúscula). */
export function palavrasDaBusca(q: string | undefined): string[] {
  return textoBusca(q ?? "")
    .split(" ")
    .filter((p) => p.length > 0)
    .slice(0, 6);
}

const escaparLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

/** Próximo código interno numérico livre (curto, para caber na etiqueta da balança). */
async function proximoCodigo(tx: Tx, tenantId: string, dialeto: "postgres" | "sqlite"): Promise<string> {
  const soNumeros = dialeto === "postgres" ? sql<boolean>`codigo ~ '^[0-9]{1,15}$'` : sql<boolean>`codigo <> '' and codigo not glob '*[^0-9]*' and length(codigo) <= 15`;
  const maior = dialeto === "postgres" ? sql<string>`max(codigo::bigint)` : sql<string>`max(cast(codigo as integer))`;
  const r = await tx.selectFrom("produto").select(maior.as("m")).where("tenant_id", "=", tenantId).where(soNumeros).executeTakeFirst();
  return String(Number(r?.m ?? 0) + 1);
}

export function registrarCadastros({ a, rota, corpo, idDaRota }: Contexto) {
  // ================= categorias =================
  rota("GET", "/v1/categorias", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx.selectFrom("categoria").select(["id", "nome", "ordem"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).orderBy("ordem").orderBy("nome").execute(),
    );
    return c.json(r);
  });

  const EntradaCategoria = z.object({ nome: z.string().trim().min(1).max(60), ordem: z.number().int().min(0).max(9999).optional() });

  rota("POST", "/v1/categorias", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaCategoria);
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const existe = await tx.selectFrom("categoria").select("id").where("tenant_id", "=", s.tenantId).where("nome", "=", e.nome).where("apagado_em", "is", null).executeTakeFirst();
      if (existe) throw new ErroApi(409, "categoria_existe", "Já existe uma categoria com esse nome.");
      await tx.insertInto("categoria").values({ id, tenant_id: s.tenantId, nome: e.nome, ordem: e.ordem ?? 0, ...a.controle() }).execute();
    });
    return c.json({ id }, 201);
  });

  rota("PUT", "/v1/categorias/:id", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, EntradaCategoria);
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      const r = await tx
        .updateTable("categoria")
        .set({ nome: e.nome, ordem: e.ordem ?? 0, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", id)
        .where("apagado_em", "is", null)
        .executeTakeFirst();
      if (!r.numUpdatedRows) throw naoEncontrado("Categoria");
    });
    return c.json({ id });
  });

  /** Loja para mostrar o saldo: a pedida ou a única que a pessoa acessa (sem loja definida, a lista vem sem saldo). */
  function lojaDoEstoque(s: { acesso: { lojas: readonly string[] } }, pedida: string | undefined): string | null {
    if (pedida && s.acesso.lojas.includes(pedida)) return pedida;
    return s.acesso.lojas[0] ?? null;
  }

  /** Ordem das categorias (é a ordem do cardápio, do totem e dos filtros): a lista inteira na ordem nova. */
  rota("PUT", "/v1/categorias-ordem", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ ids: z.array(z.uuid()).min(1).max(500) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      for (const [n, id] of e.ids.entries()) await tx.updateTable("categoria").set({ ordem: n + 1, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).execute();
    });
    return c.body(null, 204);
  });

  /** Apaga a categoria: os produtos dela ficam sem categoria (nada some do caixa). */
  rota("DELETE", "/v1/categorias/:id", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const cat = await tx.selectFrom("categoria").select(["nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!cat) throw naoEncontrado("Categoria");
      const ctl = a.controle();
      await tx.updateTable("produto").set({ categoria_id: null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("categoria_id", "=", id).execute();
      // o nome fica livre para uma categoria nova (o nome é único na empresa)
      await tx.updateTable("categoria").set({ nome: `${cat.nome} ·${id.slice(-6)}`.slice(0, 80), apagado_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "produtos", acao: "apagar", entidade: "categoria", entidadeId: id, antes: { nome: cat.nome } });
    });
    return c.body(null, 204);
  });

  // ================= produtos =================
  const EntradaProduto = z.object({
    codigo: z.string().trim().max(30).optional(),
    descricao: z.string().trim().min(2).max(120),
    tipo: z.enum(["produto", "servico"]).default("produto"),
    unidade: z.enum(UNIDADES).default("UN"),
    por_peso: z.boolean().default(false),
    preco: centavos,
    custo: centavos.nullable().default(null),
    controla_estoque: z.boolean().default(true),
    estoque_minimo: z.number().int().min(0).nullable().default(null),
    categoria_id: z.uuid().nullable().default(null),
    ncm: z.string().nullable().default(null),
    cest: z.string().regex(/^\d{7}$/, "CEST tem 7 números.").nullable().default(null),
    modelo_tributario_id: z.uuid().nullable().default(null),
    codigos: z.array(z.string().max(30)).max(20).default([]),
    ativo: z.boolean().default(true),
    /** Food: setor que prepara (cozinha, bar...); vazio = sai pronto. */
    setor: z.string().trim().toLowerCase().max(30).nullable().default(null),
    /** Food: aparece no cardápio/totem/delivery. */
    no_cardapio: z.boolean().default(true),
    /** Disponível no iFood (spec 88 §4): vai no cardápio do iFood com o código do produto como externalCode. */
    no_ifood: z.boolean().default(false),
    /** Food: oferecer no totem antes de pagar (spec 99 §4.1). */
    oferta_totem: z.boolean().default(false),
    marca: z.string().trim().max(60).nullable().default(null),
    referencia: z.string().trim().max(60).nullable().default(null),
    localizacao: z.string().trim().max(40).nullable().default(null),
    embalagem_qtd: z.number().int().min(2).max(100000).nullable().default(null),
    preco_atacado: centavos.nullable().default(null),
    atacado_min: z.number().int().min(1).nullable().default(null),
    ctribnac: z.string().regex(/^\d{6}$/, "Código de tributação nacional tem 6 números.").nullable().default(null),
    cnbs: z.string().regex(/^\d{9}$/, "NBS tem 9 números.").nullable().default(null),
    /** Agenda: duração do serviço em minutos e se o cliente pode marcar pelo link. */
    duracao_min: z.number().int().min(5).max(1440).nullable().default(null),
    agenda_online: z.boolean().default(false),
    /** Loja online (spec 67 §29): vende no site, texto do site, destaque na página inicial e peso (frete). */
    online: z.boolean().default(false),
    descricao_online: z.string().trim().max(2000).nullable().default(null),
    destaque_online: z.boolean().default(false),
    peso_g: z.number().int().min(1).max(1_000_000).nullable().default(null),
  });
  type EntradaP = z.infer<typeof EntradaProduto> & { grupo_grade?: string | null; cor?: string | null; tamanho?: string | null };

  async function gravarCodigos(tx: Tx, tenantId: string, produtoId: string, codigos: readonly string[]) {
    const lista = [...new Set(codigos.map(normalizarCodigo).filter(Boolean))];
    if (lista.length) {
      const usados = await tx
        .selectFrom("produto_codigo as pc")
        .innerJoin("produto as p", "p.id", "pc.produto_id")
        .select(["pc.codigo", "p.descricao"])
        .where("pc.tenant_id", "=", tenantId)
        .where("pc.codigo", "in", lista)
        .where("pc.produto_id", "<>", produtoId)
        .where("pc.apagado_em", "is", null)
        .execute();
      if (usados.length) throw new ErroApi(409, "codigo_em_uso", `O código ${usados[0]!.codigo} já é do produto "${usados[0]!.descricao}".`);
    }
    await tx.deleteFrom("produto_codigo").where("tenant_id", "=", tenantId).where("produto_id", "=", produtoId).execute();
    for (const codigo of lista) await tx.insertInto("produto_codigo").values({ id: uuidv7(), tenant_id: tenantId, produto_id: produtoId, codigo, ...a.controle() }).execute();
  }

  function conferir(e: EntradaP) {
    if ((e.preco_atacado == null) !== (e.atacado_min == null)) throw new ErroApi(422, "atacado_incompleto", "Para vender no atacado, informe o preço e a partir de quantas unidades.");
    if (e.preco_atacado != null && e.preco_atacado >= e.preco) throw new ErroApi(422, "atacado_caro", "O preço de atacado precisa ser menor que o preço normal.");
    const problemas = validarProduto({ descricao: e.descricao, tipo: e.tipo, unidade: e.unidade, porPeso: e.por_peso, preco: e.preco, custo: e.custo, codigos: e.codigos, ncm: e.ncm });
    if (problemas.length) throw new ErroApi(422, "produto_invalido", problemas.map((p) => p.mensagem).join(" "), problemas);
  }

  async function categoriaExiste(tx: Tx, tenantId: string, id: string | null) {
    if (!id) return;
    const c = await tx.selectFrom("categoria").select("id").where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!c) throw new ErroApi(422, "categoria_inexistente", "Categoria não encontrada.");
  }

  rota("GET", "/v1/produtos", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const palavras = palavrasDaBusca(c.req.query("q"));
    const categoria = c.req.query("categoria");
    const incluirInativos = c.req.query("inativos") === "1";
    const limite = Math.min(Number(c.req.query("limite") ?? 50) || 50, 200);
    const pagina = Math.max(Number(c.req.query("pagina") ?? 0) || 0, 0);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx
        .selectFrom("produto as p")
        .select(["p.id", "p.codigo", "p.descricao", "p.tipo", "p.unidade", "p.por_peso", "p.preco", "p.custo", "p.controla_estoque", "p.estoque_minimo", "p.categoria_id", "p.ativo", "p.setor", "p.marca", "p.referencia", "p.localizacao", "p.preco_atacado", "p.atacado_min", "p.duracao_min", "p.agenda_online"])
        .where("p.tenant_id", "=", s.tenantId)
        .where("p.apagado_em", "is", null);
      if (!incluirInativos) q = q.where("p.ativo", "=", 1);
      if (categoria) q = q.where("p.categoria_id", "=", categoria);
      const termo = (c.req.query("q") ?? "").trim();
      if (palavras.length) {
        const cod = normalizarCodigo(termo);
        q = q.where((eb) =>
          eb.or([
            eb.and(palavras.map((p) => eb("p.busca", "like", `%${escaparLike(p)}%`))),
            eb("p.codigo", "=", cod),
            eb.exists(eb.selectFrom("produto_codigo as pc").select("pc.id").whereRef("pc.produto_id", "=", "p.id").where("pc.codigo", "=", cod).where("pc.apagado_em", "is", null)),
          ]),
        );
      }
      const lista = await q.orderBy("p.descricao").limit(limite).offset(pagina * limite).execute();
      const ids = lista.map((p) => p.id);
      const loja = lojaDoEstoque(s, c.req.query("loja"));
      const sal = loja && ids.length ? await saldos(tx, s.tenantId, loja, ids) : new Map<string, number>();
      const fotos = new Set(ids.length ? (await tx.selectFrom("produto_foto").select("produto_id").where("tenant_id", "=", s.tenantId).where("produto_id", "in", ids).where("apagado_em", "is", null).execute()).map((x) => x.produto_id) : []);
      return lista.map((p) => ({ ...p, saldo: loja && p.controla_estoque === 1 ? (sal.get(p.id) ?? 0) : null, tem_foto: fotos.has(p.id) }));
    });
    return c.json(r.map((p) => ({ ...p, por_peso: p.por_peso === 1, controla_estoque: p.controla_estoque === 1, ativo: p.ativo === 1, agenda_online: p.agenda_online === 1 })));
  });

  rota("GET", "/v1/produtos/:id", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("produto").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Produto");
      const codigos = await tx.selectFrom("produto_codigo").select("codigo").where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).where("apagado_em", "is", null).orderBy("codigo").execute();
      const loja = lojaDoEstoque(s, c.req.query("loja"));
      const saldo = loja && p.controla_estoque === 1 ? ((await saldos(tx, s.tenantId, loja, [id])).get(id) ?? 0) : null;
      const foto = await tx.selectFrom("produto_foto").select("imagem").where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      return { ...p, codigos: codigos.map((x) => x.codigo), saldo, foto: foto?.imagem ?? null };
    });
    const { busca: _b, sinc: _s, versao: _v, origem: _o, apagado_em: _a, ...limpo } = r;
    return c.json({ ...limpo, por_peso: r.por_peso === 1, controla_estoque: r.controla_estoque === 1, ativo: r.ativo === 1, no_cardapio: r.no_cardapio !== 0, oferta_totem: r.oferta_totem === 1, agenda_online: r.agenda_online === 1, online: r.online === 1, destaque_online: r.destaque_online === 1, no_ifood: r.no_ifood === 1 });
  });

  /** Foto do produto (cardápio, totem, delivery). Vem reduzida do aparelho; uma por produto. */
  rota("PUT", "/v1/produtos/:id/foto", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ imagem: z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "Envie uma foto JPEG, PNG ou WebP.").max(700_000, "Foto grande demais.").refine(ehImagemDeVerdade, NAO_E_FOTO) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("produto").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Produto");
      // id novo a cada troca: o endereço público muda e o navegador não mostra a foto velha do cache
      await tx.deleteFrom("produto_foto").where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).execute();
      await tx.insertInto("produto_foto").values({ id: uuidv7(), tenant_id: s.tenantId, produto_id: id, imagem: e.imagem, momento: a.agora(), ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "produtos", acao: "foto", entidade: "produto", entidadeId: id });
    });
    return c.body(null, 204);
  });

  rota("DELETE", "/v1/produtos/:id/foto", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, (tx) => tx.deleteFrom("produto_foto").where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).execute());
    return c.body(null, 204);
  });

  /** A foto em si (pública: o cardápio do QR e o totem abrem sem login). O id muda a cada troca, então guarda em cache. */
  rota("GET", "/v1/publico/fotos/:tenant/:foto", { publica: true }, async (c) => {
    const tenant = c.req.param("tenant") ?? "";
    const foto = (c.req.param("foto") ?? "").replace(/\.jpg$/, "");
    if (!/^[0-9a-f-]{36}$/.test(tenant) || !/^[0-9a-f-]{36}$/.test(foto)) throw naoEncontrado("Foto");
    const f = await a.emTenant(tenant, async (tx) =>
      (await tx.selectFrom("produto_foto").select("imagem").where("tenant_id", "=", tenant).where("id", "=", foto).where("apagado_em", "is", null).executeTakeFirst()) ??
      (await tx.selectFrom("loja_online_imagem").select("imagem").where("tenant_id", "=", tenant).where("id", "=", foto).where("apagado_em", "is", null).executeTakeFirst()) ??
      (await tx.selectFrom("produto_galeria").select("imagem").where("tenant_id", "=", tenant).where("id", "=", foto).where("apagado_em", "is", null).executeTakeFirst()),
    );
    if (!f) throw naoEncontrado("Foto");
    const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(f.imagem);
    if (!m) throw naoEncontrado("Foto");
    return new Response(Buffer.from(m[2]!, "base64"), { headers: { "content-type": m[1]!, "cache-control": "public, max-age=31536000, immutable" } });
  });

  /** Grava um produto novo (código automático quando não vem). Usado no cadastro e na grade. */
  async function inserirProduto(tx: Tx, s: Sessao, id: string, e: EntradaP): Promise<string> {
    const cod = e.codigo ? normalizarCodigo(e.codigo) : await proximoCodigo(tx, s.tenantId, a.dialeto);
    const repetido = await tx.selectFrom("produto").select("descricao").where("tenant_id", "=", s.tenantId).where("codigo", "=", cod).where("apagado_em", "is", null).executeTakeFirst();
    if (repetido) throw new ErroApi(409, "codigo_em_uso", `O código ${cod} já é do produto "${repetido.descricao}".`);
    await tx
      .insertInto("produto")
      .values({
        id, tenant_id: s.tenantId, codigo: cod, descricao: e.descricao, tipo: e.tipo, unidade: e.unidade, por_peso: e.por_peso ? 1 : 0,
        preco: e.preco, custo: e.custo, controla_estoque: e.tipo === "servico" ? 0 : e.controla_estoque ? 1 : 0, estoque_minimo: e.estoque_minimo, setor: e.setor || null, no_cardapio: e.no_cardapio ? 1 : 0, oferta_totem: e.oferta_totem ? 1 : 0,
        marca: e.marca || null, referencia: e.referencia || null, localizacao: e.localizacao || null, embalagem_qtd: e.embalagem_qtd, preco_atacado: e.preco_atacado, atacado_min: e.atacado_min, duracao_min: e.duracao_min, agenda_online: e.agenda_online ? 1 : 0,
        ctribnac: e.tipo === "servico" ? e.ctribnac : null, cnbs: e.tipo === "servico" ? e.cnbs : null,
        categoria_id: e.categoria_id, ncm: e.ncm, cest: e.cest, modelo_tributario_id: e.modelo_tributario_id, ativo: e.ativo ? 1 : 0,
        online: e.online ? 1 : 0, descricao_online: e.descricao_online || null, destaque_online: e.destaque_online ? 1 : 0, peso_g: e.peso_g, no_ifood: e.no_ifood ? 1 : 0,
        grupo_grade: e.grupo_grade ?? null, cor: e.cor ?? null, tamanho: e.tamanho ?? null,
        busca: textoBusca(e.descricao, cod, e.marca, e.referencia), ...a.controle(),
      })
      .execute();
    await gravarCodigos(tx, s.tenantId, id, e.codigos);
    await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "produtos", acao: "criar", entidade: "produto", entidadeId: id, depois: { ...e, codigo: cod } });
    return cod;
  }

  rota("POST", "/v1/produtos", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaProduto);
    conferir(e);
    const id = uuidv7();
    const codigo = await a.emTenant(s.tenantId, async (tx) => {
      await categoriaExiste(tx, s.tenantId, e.categoria_id);
      return inserirProduto(tx, s, id, e);
    });
    if (e.ncm && e.tipo !== "servico") void aprenderNcm(a, [{ termo: e.descricao, ncm: e.ncm, fonte: "produto" }]);
    return c.json({ id, codigo }, 201);
  });

  /**
   * Grade (loja de roupa, calçado): um modelo vira um produto por cor e tamanho, cada um com estoque e código próprios.
   * "Camiseta básica" + [Azul, Preta] x [P, M, G] = 6 produtos "Camiseta básica Azul P"...; a referência ganha o sufixo.
   */
  rota("POST", "/v1/produtos/grade", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const rotulo = z.string().trim().min(1).max(20);
    const e = await corpo(c, z.object({ base: EntradaProduto.omit({ codigo: true, codigos: true }), tamanhos: z.array(rotulo).max(20).default([]), cores: z.array(rotulo).max(20).default([]) }));
    const tamanhos = [...new Set(e.tamanhos)];
    const cores = [...new Set(e.cores)];
    if (!tamanhos.length && !cores.length) throw new ErroApi(422, "grade_vazia", "Informe os tamanhos ou as cores.");
    const combos = (cores.length ? cores : [""]).flatMap((cor) => (tamanhos.length ? tamanhos : [""]).map((tam) => ({ cor, tam })));
    if (combos.length > 100) throw new ErroApi(422, "grade_grande", "No máximo 100 combinações por vez.");
    const grupo = uuidv7();
    const criados = await a.emTenant(s.tenantId, async (tx) => {
      await categoriaExiste(tx, s.tenantId, e.base.categoria_id ?? null);
      const out: { id: string; codigo: string; descricao: string }[] = [];
      for (const { cor, tam } of combos) {
        const sufixo = [cor, tam].filter(Boolean).join(" ");
        const descricao = `${e.base.descricao} ${sufixo}`.slice(0, 120);
        const referencia = e.base.referencia ? `${e.base.referencia}-${[cor, tam].filter(Boolean).join("-")}`.toUpperCase().replace(/\s+/g, "").slice(0, 60) : null;
        const item = { ...e.base, descricao, referencia, codigos: [], grupo_grade: grupo, cor: cor || null, tamanho: tam || null } as EntradaP;
        conferir(item);
        const id = uuidv7();
        out.push({ id, codigo: await inserirProduto(tx, s, id, item), descricao });
      }
      return out;
    });
    return c.json({ criados }, 201);
  });

  rota("PATCH", "/v1/produtos/:id", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    // só os campos enviados: o partial() do zod mantém os default() e zeraria o que não veio
    const bruto = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const analisado = EntradaProduto.partial().parse(bruto) as Partial<EntradaP>;
    const parcial: Partial<EntradaP> = Object.fromEntries(Object.entries(analisado).filter(([k]) => k in bruto));
    await a.emTenant(s.tenantId, async (tx) => {
      const atual = await tx.selectFrom("produto").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!atual) throw naoEncontrado("Produto");
      const codigosAtuais = (await tx.selectFrom("produto_codigo").select("codigo").where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).where("apagado_em", "is", null).execute()).map((x) => x.codigo);
      const e: EntradaP = {
        codigo: parcial.codigo ?? atual.codigo,
        descricao: parcial.descricao ?? atual.descricao,
        tipo: parcial.tipo ?? (atual.tipo as EntradaP["tipo"]),
        unidade: parcial.unidade ?? (atual.unidade as EntradaP["unidade"]),
        por_peso: parcial.por_peso ?? atual.por_peso === 1,
        preco: parcial.preco ?? atual.preco,
        custo: parcial.custo !== undefined ? parcial.custo : atual.custo,
        controla_estoque: parcial.controla_estoque ?? atual.controla_estoque === 1,
        estoque_minimo: parcial.estoque_minimo !== undefined ? parcial.estoque_minimo : atual.estoque_minimo,
        categoria_id: parcial.categoria_id !== undefined ? parcial.categoria_id : atual.categoria_id,
        ncm: parcial.ncm !== undefined ? parcial.ncm : atual.ncm,
        cest: parcial.cest !== undefined ? parcial.cest : atual.cest,
        setor: parcial.setor !== undefined ? parcial.setor : atual.setor,
        no_cardapio: parcial.no_cardapio ?? atual.no_cardapio !== 0,
        oferta_totem: parcial.oferta_totem ?? atual.oferta_totem === 1,
        marca: parcial.marca !== undefined ? parcial.marca : atual.marca,
        referencia: parcial.referencia !== undefined ? parcial.referencia : atual.referencia,
        localizacao: parcial.localizacao !== undefined ? parcial.localizacao : atual.localizacao,
        embalagem_qtd: parcial.embalagem_qtd !== undefined ? parcial.embalagem_qtd : atual.embalagem_qtd,
        preco_atacado: parcial.preco_atacado !== undefined ? parcial.preco_atacado : atual.preco_atacado,
        atacado_min: parcial.atacado_min !== undefined ? parcial.atacado_min : atual.atacado_min,
        duracao_min: parcial.duracao_min !== undefined ? parcial.duracao_min : atual.duracao_min,
        agenda_online: parcial.agenda_online ?? atual.agenda_online === 1,
        online: parcial.online ?? atual.online === 1,
        no_ifood: parcial.no_ifood ?? atual.no_ifood === 1,
        descricao_online: parcial.descricao_online !== undefined ? parcial.descricao_online : atual.descricao_online,
        destaque_online: parcial.destaque_online ?? atual.destaque_online === 1,
        peso_g: parcial.peso_g !== undefined ? parcial.peso_g : atual.peso_g,
        ctribnac: parcial.ctribnac !== undefined ? parcial.ctribnac : atual.ctribnac,
        cnbs: parcial.cnbs !== undefined ? parcial.cnbs : atual.cnbs,
        modelo_tributario_id: parcial.modelo_tributario_id !== undefined ? parcial.modelo_tributario_id : atual.modelo_tributario_id,
        codigos: parcial.codigos ?? codigosAtuais,
        ativo: parcial.ativo ?? atual.ativo === 1,
      };
      conferir(e);
      await categoriaExiste(tx, s.tenantId, e.categoria_id);
      const cod = normalizarCodigo(e.codigo ?? atual.codigo);
      if (cod !== atual.codigo) {
        const repetido = await tx.selectFrom("produto").select("descricao").where("tenant_id", "=", s.tenantId).where("codigo", "=", cod).where("id", "<>", id).where("apagado_em", "is", null).executeTakeFirst();
        if (repetido) throw new ErroApi(409, "codigo_em_uso", `O código ${cod} já é do produto "${repetido.descricao}".`);
      }
      const ctl = a.controle();
      await tx
        .updateTable("produto")
        .set({
          codigo: cod, descricao: e.descricao, tipo: e.tipo, unidade: e.unidade, por_peso: e.por_peso ? 1 : 0, preco: e.preco, custo: e.custo,
          controla_estoque: e.tipo === "servico" ? 0 : e.controla_estoque ? 1 : 0, estoque_minimo: e.estoque_minimo, categoria_id: e.categoria_id, setor: e.setor || null, no_cardapio: e.no_cardapio ? 1 : 0, oferta_totem: e.oferta_totem ? 1 : 0,
          marca: e.marca || null, referencia: e.referencia || null, localizacao: e.localizacao || null, embalagem_qtd: e.embalagem_qtd, preco_atacado: e.preco_atacado, atacado_min: e.atacado_min, duracao_min: e.duracao_min, agenda_online: e.agenda_online ? 1 : 0,
          ctribnac: e.tipo === "servico" ? e.ctribnac : null, cnbs: e.tipo === "servico" ? e.cnbs : null,
          ncm: e.ncm, cest: e.cest, modelo_tributario_id: e.modelo_tributario_id, ativo: e.ativo ? 1 : 0, busca: textoBusca(e.descricao, cod, e.marca, e.referencia),
          online: e.online ? 1 : 0, descricao_online: e.descricao_online || null, destaque_online: e.destaque_online ? 1 : 0, peso_g: e.peso_g, no_ifood: e.no_ifood ? 1 : 0,
          atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc,
        })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", id)
        .execute();
      if (parcial.codigos) await gravarCodigos(tx, s.tenantId, id, parcial.codigos);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "produtos", acao: "alterar", entidade: "produto", entidadeId: id, antes: { preco: atual.preco, descricao: atual.descricao }, depois: parcial });
    });
    return c.json({ id });
  });

  // ================= clientes e fornecedores =================
  const documento = z
    .string()
    .transform(soDigitos)
    .refine((d) => d === "" || documentoValido(d), "CPF ou CNPJ inválido.")
    .transform((d) => (d === "" ? null : d))
    .nullable()
    .default(null);
  const telefone = z.string().transform(soDigitos).refine((t) => t === "" || (t.length >= 10 && t.length <= 13), "Telefone com DDD.").transform((t) => t || null).nullable().default(null);
  const email = z.union([z.email(), z.literal("")]).transform((e) => e || null).nullable().default(null);

  const EntradaCliente = z.object({
    nome: z.string().trim().min(2).max(120),
    documento,
    telefone,
    email,
    limite_credito: centavos.default(0),
    bloqueado: z.boolean().default(false),
    observacao: z.string().max(500).nullable().default(null),
    ativo: z.boolean().default(true),
    /** Endereço (necessário para NF-e); ie = inscrição estadual de cliente contribuinte. */
    endereco: z
      .object({
        logradouro: z.string().trim().min(2).max(60),
        numero: z.string().trim().min(1).max(60),
        complemento: z.string().trim().max(60).nullable().optional(),
        bairro: z.string().trim().min(2).max(60),
        cMun: z.string().regex(/^\d{7}$/, "Código do município (IBGE) tem 7 números."),
        municipio: z.string().trim().min(2).max(60),
        uf: z.string().regex(/^[A-Z]{2}$/, "UF com 2 letras maiúsculas."),
        cep: z.string().regex(/^\d{5}-?\d{3}$/, "CEP inválido."),
        ie: z.string().trim().max(20).nullable().optional(),
      })
      .nullable()
      .default(null),
  });

  // ================= transportadoras (pedido e NF-e) =================
  const EntradaTransportadora = z.object({
    nome: z.string().trim().min(2).max(120),
    documento,
    ie: z.string().trim().max(20).nullable().default(null),
    telefone,
    email,
    endereco: z.string().trim().max(120).nullable().default(null),
    municipio: z.string().trim().max(60).nullable().default(null),
    uf: z.string().regex(/^[A-Z]{2}$/, "UF com 2 letras maiúsculas.").nullable().default(null),
    placa: z.string().trim().toUpperCase().regex(/^[A-Z]{3}-?\d[A-Z0-9]\d{2}$/, "Placa inválida.").nullable().default(null),
    placa_uf: z.string().regex(/^[A-Z]{2}$/).nullable().default(null),
    rntc: z.string().trim().max(20).nullable().default(null),
    ativo: z.boolean().default(true),
  });
  const limparTransp = (x: Record<string, unknown>) => {
    const { busca: _b, sinc: _s, versao: _v, origem: _o, apagado_em: _a, ...l } = x;
    return { ...l, ativo: x.ativo === 1 };
  };

  // qualquer um que faz pedido escolhe a transportadora; cadastrar é da tela de fornecedores
  rota("GET", "/v1/transportadoras", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const palavras = palavrasDaBusca(c.req.query("q"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx.selectFrom("transportadora").selectAll().where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null);
      for (const p of palavras) q = q.where("busca", "like", `%${escaparLike(p)}%`);
      return q.orderBy("nome").limit(100).execute();
    });
    return c.json(r.map((x) => limparTransp(x as unknown as Record<string, unknown>)));
  });

  rota("POST", "/v1/transportadoras", { tela: "fornecedores" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaTransportadora);
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      if (e.documento) {
        const dup = await tx.selectFrom("transportadora").select("nome").where("tenant_id", "=", s.tenantId).where("documento", "=", e.documento).where("apagado_em", "is", null).executeTakeFirst();
        if (dup) throw new ErroApi(409, "documento_em_uso", `Esse documento já é da transportadora ${dup.nome}.`);
      }
      await tx.insertInto("transportadora").values({ id, tenant_id: s.tenantId, ...e, ativo: e.ativo ? 1 : 0, busca: textoBusca(e.nome, e.documento, e.placa), ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "fornecedores", acao: "criar", entidade: "transportadora", entidadeId: id, depois: e });
    });
    return c.json({ id }, 201);
  });

  rota("PATCH", "/v1/transportadoras/:id", { tela: "fornecedores" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const bruto = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const p = EntradaTransportadora.partial().parse(bruto);
    const novo: Record<string, unknown> = Object.fromEntries(Object.entries(p).filter(([k]) => k in bruto));
    if ("ativo" in novo) novo.ativo = novo.ativo ? 1 : 0;
    await a.emTenant(s.tenantId, async (tx) => {
      const atual = await tx.selectFrom("transportadora").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!atual) throw naoEncontrado("Transportadora");
      const ctl = a.controle();
      const final = { ...atual, ...novo } as typeof atual;
      await tx.updateTable("transportadora").set({ ...novo, busca: textoBusca(final.nome, final.documento, final.placa), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
    });
    return c.json({ id });
  });

  /** Como pagar o fornecedor pelo banco (spec 72 §10): chave Pix e/ou conta para TED. */
  const PagamentoFornecedor = z
    .object({
      pix_chave: z.string().trim().max(77).optional(),
      banco: z.string().regex(/^\d{3}$/, "Banco com 3 números.").optional(),
      agencia: z.string().trim().regex(/^\d{1,5}$/, "Agência só com números.").optional(),
      agencia_dv: z.string().trim().max(1).optional(),
      conta: z.string().trim().regex(/^\d{1,12}$/, "Conta só com números.").optional(),
      conta_dv: z.string().trim().max(2).optional(),
    })
    .refine((p) => !p.pix_chave || normalizarChavePix(p.pix_chave), "Chave Pix inválida.")
    .nullable()
    .default(null);
  const EntradaFornecedor = z.object({ nome: z.string().trim().min(2).max(120), documento, telefone, email, observacao: z.string().max(500).nullable().default(null), ativo: z.boolean().default(true), pagamento: PagamentoFornecedor });

  for (const [entidade, tabela, tela, Entrada] of [
    ["clientes", "cliente", "clientes", EntradaCliente],
    ["fornecedores", "fornecedor", "fornecedores", EntradaFornecedor],
  ] as const) {
    rota("GET", `/v1/${entidade}`, { tela }, async (c) => {
      const s = c.get("sessao");
      const palavras = palavrasDaBusca(c.req.query("q"));
      const limite = Math.min(Number(c.req.query("limite") ?? 50) || 50, 200);
      const pagina = Math.max(Number(c.req.query("pagina") ?? 0) || 0, 0);
      // filtros do painel (spec 73 §8): começa com, UF, cidade, bairro, situação, com e-mail/telefone
      const f = filtrosPessoa(c.req.query());
      const r = await a.emTenant(s.tenantId, async (tx) => {
        let q = (tx as unknown as Tx).selectFrom(tabela).selectAll().where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null);
        for (const p of palavras) q = q.where("busca", "like", `%${escaparLike(p)}%`);
        // sem filtro de endereço a paginação vai direto no banco; com filtro, filtra o conjunto e pagina depois
        return f.ativo ? q.orderBy("nome").execute() : q.orderBy("nome").limit(limite).offset(pagina * limite).execute();
      });
      const lista = r.map((x) => {
        const { busca: _b, sinc: _s, versao: _v, origem: _o, apagado_em: _a, ...limpo } = x as Record<string, unknown>;
        const { endereco_json, banco_json, ...semJson } = limpo as Record<string, unknown>;
        return { ...semJson, ativo: x.ativo === 1, ...("bloqueado" in x ? { bloqueado: x.bloqueado === 1, endereco: endereco_json ? JSON.parse(String(endereco_json)) : null } : { pagamento: banco_json ? JSON.parse(String(banco_json)) : null }) } as PessoaFiltravel;
      });
      return c.json(f.ativo ? lista.filter((p) => passaFiltroPessoa(p, f)).slice(pagina * limite, pagina * limite + limite) : lista);
    });

    rota("POST", `/v1/${entidade}`, { tela }, async (c) => {
      const s = c.get("sessao");
      const e = (await corpo(c, Entrada)) as z.infer<typeof EntradaCliente>;
      const id = uuidv7();
      await a.emTenant(s.tenantId, async (tx) => {
        if (e.documento) {
          const dup = await tx.selectFrom(tabela).select("nome").where("tenant_id", "=", s.tenantId).where("documento", "=", e.documento).where("apagado_em", "is", null).executeTakeFirst();
          if (dup) throw new ErroApi(409, "documento_em_uso", `Esse documento já está cadastrado para ${dup.nome}.`);
        }
        const base = { id, tenant_id: s.tenantId, nome: e.nome, documento: e.documento, telefone: e.telefone, email: e.email, observacao: e.observacao, ativo: e.ativo ? 1 : 0, busca: textoBusca(e.nome, e.documento, e.telefone), ...a.controle() };
        if (tabela === "cliente") await tx.insertInto("cliente").values({ ...base, endereco_json: e.endereco ? JSON.stringify(e.endereco) : null, limite_credito: e.limite_credito, bloqueado: e.bloqueado ? 1 : 0 }).execute();
        else await tx.insertInto("fornecedor").values({ ...base, banco_json: (e as unknown as z.infer<typeof EntradaFornecedor>).pagamento ? JSON.stringify((e as unknown as z.infer<typeof EntradaFornecedor>).pagamento) : null }).execute();
        await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela, acao: "criar", entidade: tabela, entidadeId: id, depois: e });
      });
      return c.json({ id }, 201);
    });

    rota("PATCH", `/v1/${entidade}/:id`, { tela }, async (c) => {
      const s = c.get("sessao");
      const id = idDaRota(c);
      const bruto = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      // aplica os padrões só aos campos enviados
      const e = (Entrada as typeof EntradaCliente).partial().parse(bruto);
      const enviados = Object.keys(bruto);
      await a.emTenant(s.tenantId, async (tx) => {
        const atual = (await (tx as unknown as Tx).selectFrom(tabela).selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst()) as Record<string, any> | undefined;
        if (!atual) throw naoEncontrado(tabela === "cliente" ? "Cliente" : "Fornecedor");
        const novo: Record<string, unknown> = {};
        for (const k of enviados) if (k in e) novo[k] = (e as Record<string, unknown>)[k];
        for (const k of ["ativo", "bloqueado"]) if (k in novo) novo[k] = novo[k] ? 1 : 0;
        if (tabela !== "cliente") {
          delete novo.limite_credito;
          delete novo.bloqueado;
          if ("pagamento" in bruto) novo.banco_json = bruto.pagamento ? JSON.stringify(EntradaFornecedor.shape.pagamento.parse(bruto.pagamento)) : null;
        } else if ("endereco" in novo) novo.endereco_json = novo.endereco ? JSON.stringify(novo.endereco) : null;
        delete novo.endereco;
        delete novo.pagamento;
        if (novo.documento && novo.documento !== atual.documento) {
          const dup = await tx.selectFrom(tabela).select("nome").where("tenant_id", "=", s.tenantId).where("documento", "=", String(novo.documento)).where("id", "<>", id).where("apagado_em", "is", null).executeTakeFirst();
          if (dup) throw new ErroApi(409, "documento_em_uso", `Esse documento já está cadastrado para ${dup.nome}.`);
        }
        const final = { ...atual, ...novo };
        const ctl = a.controle();
        await (tx as unknown as Tx)
          .updateTable(tabela)
          .set({ ...novo, busca: textoBusca(String(final.nome), final.documento as string | null, final.telefone as string | null), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
          .where("tenant_id", "=", s.tenantId)
          .where("id", "=", id)
          .execute();
        await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela, acao: "alterar", entidade: tabela, entidadeId: id, antes: { nome: atual.nome, limite_credito: atual.limite_credito }, depois: novo });
      });
      return c.json({ id });
    });
  }
}
