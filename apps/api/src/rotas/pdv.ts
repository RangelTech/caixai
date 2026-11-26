import {
  ErroVenda,
  FORMAS,
  autorizarComOutroUsuario,
  calcularVenda,
  conferirCrediario,
  conferirPagamentos,
  documentoValido,
  exigeAutorizacaoDesconto,
  exigirTela,
  lerEtiquetaBalanca,
  normalizarCodigo,
  parcelasCrediario,
  podeAcessar,
  resumoCaixa,
  uuidv7,
  valorEfetivo,
  type Forma,
  type ItemEntrada,
} from "@caixai/core";
import type { Tx } from "@caixai/db";
import { sql } from "kysely";
import { z } from "zod";
import { carregarAcesso } from "../acesso.js";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { conferirSenha } from "../seguranca.js";
import { auditar } from "../servicos/empresa.js";
import { palavrasDaBusca } from "./cadastros.js";

/** Desconto acima disto (em % do subtotal) pede autorização de quem tem a tela "Autorizações do caixa". */
export const TETO_DESCONTO_PB = 1000; // 10%

const centavos = z.number().int().min(0).max(1_000_000_000_00);
const Autorizacao = z.object({ usuario_id: z.uuid(), pin: z.string().regex(/^\d{4,8}$/) }).optional();

function lojaDo(s: Sessao, pedida: string | undefined, tela: "pdv" | "caixa_sessao" | "vendas"): string {
  const loja = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, tela, loja);
  return loja;
}

const erroVenda = (e: unknown): never => {
  if (e instanceof ErroVenda) throw new ErroApi(422, e.codigo, e.message);
  throw e;
};

export function registrarPdv({ a, rota, corpo, idDaRota, terminalLocal }: Contexto) {
  /** Sessão de caixa aberta deste computador (instalado) ou desta pessoa (navegador). */
  async function sessaoAberta(tx: Tx, s: Sessao, loja: string) {
    const terminal = terminalLocal();
    let q = tx.selectFrom("caixa_sessao").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "aberta").where("apagado_em", "is", null);
    q = terminal ? q.where("terminal_id", "=", terminal) : q.where("terminal_id", "is", null).where("usuario_id", "=", s.usuarioId);
    return q.executeTakeFirst();
  }

  /** Autorização no próprio caixa: quem está logado tem a tela, ou outra pessoa digita o PIN dela. */
  async function autorizar(tx: Tx, s: Sessao, loja: string, aut: { usuario_id: string; pin: string } | undefined, oque: string): Promise<string | null> {
    if (podeAcessar(s.acesso, "autorizacoes_caixa", loja)) return null;
    if (!aut) throw new ErroApi(403, "autorizacao_necessaria", `${oque} precisa da autorização de um gerente.`);
    const u = await tx.selectFrom("usuario").select(["id", "pin_hash", "ativo"]).where("tenant_id", "=", s.tenantId).where("id", "=", aut.usuario_id).where("apagado_em", "is", null).executeTakeFirst();
    if (!u || u.ativo !== 1 || !(await conferirSenha(aut.pin, u.pin_hash))) throw new ErroApi(403, "autorizacao_invalida", "PIN de autorização não confere.");
    const acesso = await carregarAcesso(tx, s.tenantId, u.id);
    if (!acesso || !podeAcessar(acesso, "autorizacoes_caixa", loja)) throw new ErroApi(403, "autorizacao_invalida", "Essa pessoa não pode autorizar.");
    autorizarComOutroUsuario(acesso, "autorizacoes_caixa", loja);
    return u.id;
  }

  // ================= produto no caixa =================
  /** Código lido no caixa: código interno, código de barras ou etiqueta da balança. */
  rota("GET", "/v1/pdv/produto", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const codigo = normalizarCodigo(c.req.query("codigo") ?? "");
    if (!codigo) throw new ErroApi(422, "codigo", "Informe o código.");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const campos = ["p.id", "p.codigo", "p.descricao", "p.unidade", "p.por_peso", "p.preco", "p.controla_estoque"] as const;
      const direto = await tx
        .selectFrom("produto as p")
        .select(campos)
        .where("p.tenant_id", "=", s.tenantId)
        .where("p.ativo", "=", 1)
        .where("p.apagado_em", "is", null)
        .where((eb) => eb.or([eb("p.codigo", "=", codigo), eb.exists(eb.selectFrom("produto_codigo as pc").select("pc.id").whereRef("pc.produto_id", "=", "p.id").where("pc.codigo", "=", codigo).where("pc.apagado_em", "is", null))]))
        .executeTakeFirst();
      if (direto) return { produto: direto, etiqueta: null as null | { preco?: number; peso?: number } };
      const etiqueta = lerEtiquetaBalanca(codigo);
      if (!etiqueta) return null;
      const doBalanca = await tx
        .selectFrom("produto as p")
        .select(campos)
        .where("p.tenant_id", "=", s.tenantId)
        .where("p.ativo", "=", 1)
        .where("p.apagado_em", "is", null)
        .where("p.codigo", "=", String(Number(etiqueta.codigoProduto)))
        .executeTakeFirst();
      return doBalanca ? { produto: doBalanca, etiqueta: "preco" in etiqueta ? { preco: etiqueta.preco } : { peso: etiqueta.peso } } : null;
    });
    if (!r) throw new ErroApi(404, "produto_nao_encontrado", "Produto não encontrado.");
    return c.json({ ...r.produto, por_peso: r.produto.por_peso === 1, controla_estoque: r.produto.controla_estoque === 1, etiqueta: r.etiqueta, codigo_lido: codigo });
  });

  rota("GET", "/v1/pdv/produtos", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const palavras = palavrasDaBusca(c.req.query("q"));
    if (!palavras.length) return c.json([]);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "por_peso", "preco"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("apagado_em", "is", null);
      for (const p of palavras) q = q.where("busca", "like", `%${p}%`);
      return q.orderBy("descricao").limit(20).execute();
    });
    return c.json(r.map((p) => ({ ...p, por_peso: p.por_peso === 1 })));
  });

  rota("GET", "/v1/pdv/clientes", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const palavras = palavrasDaBusca(c.req.query("q"));
    if (!palavras.length) return c.json([]);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx.selectFrom("cliente").select(["id", "nome", "documento", "telefone", "limite_credito", "bloqueado"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("apagado_em", "is", null);
      for (const p of palavras) q = q.where("busca", "like", `%${p}%`);
      const clientes = await q.orderBy("nome").limit(10).execute();
      const abertos = await emAbertoPorCliente(tx, s.tenantId, clientes.map((x) => x.id));
      return clientes.map((x) => ({ ...x, bloqueado: x.bloqueado === 1, em_aberto: abertos.get(x.id) ?? 0, disponivel: Math.max(x.limite_credito - (abertos.get(x.id) ?? 0), 0) }));
    });
    return c.json(r);
  });

  async function emAbertoPorCliente(tx: Tx, tenantId: string, ids: readonly string[]): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const r = await tx
      .selectFrom("titulo_receber")
      .select(["cliente_id", sql<string>`coalesce(sum(valor), 0)`.as("aberto")])
      .where("tenant_id", "=", tenantId)
      .where("cliente_id", "in", ids)
      .where("status", "=", "aberto")
      .where("apagado_em", "is", null)
      .groupBy("cliente_id")
      .execute();
    return new Map(r.map((x) => [x.cliente_id, Number(x.aberto)]));
  }

  /** Quem pode autorizar no caixa (para a pessoa escolher o nome e digitar o PIN). */
  rota("GET", "/v1/pdv/autorizadores", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDo(s, c.req.query("loja"), "pdv");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const us = await tx.selectFrom("usuario").select(["id", "nome", "pin_hash"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("nome").execute();
      const lista: { id: string; nome: string }[] = [];
      for (const u of us) {
        if (!u.pin_hash) continue;
        const ac = await carregarAcesso(tx, s.tenantId, u.id);
        if (ac && podeAcessar(ac, "autorizacoes_caixa", loja)) lista.push({ id: u.id, nome: u.nome });
      }
      return lista;
    });
    return c.json(r);
  });

  // ================= caixa do dia =================
  rota("GET", "/v1/caixa/atual", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDo(s, c.req.query("loja"), "pdv");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const sessao = await sessaoAberta(tx, s, loja);
      if (!sessao) return null;
      const vendas = await tx.selectFrom("venda").select(sql<string>`count(*)`.as("n")).where("tenant_id", "=", s.tenantId).where("sessao_id", "=", sessao.id).where("status", "=", "concluida").executeTakeFirst();
      return { id: sessao.id, abertura_em: sessao.abertura_em, usuario_id: sessao.usuario_id, vendas: Number(vendas?.n ?? 0) };
    });
    return c.json({ sessao: r, loja_id: loja, teto_desconto_pb: TETO_DESCONTO_PB });
  });

  rota("POST", "/v1/caixa/abrir", { tela: "caixa_sessao" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), valor_abertura: centavos }));
    const loja = lojaDo(s, e.loja_id, "caixa_sessao");
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      if (await sessaoAberta(tx, s, loja)) throw new ErroApi(409, "caixa_aberto", "O caixa já está aberto.");
      await tx
        .insertInto("caixa_sessao")
        .values({ id, tenant_id: s.tenantId, loja_id: loja, terminal_id: terminalLocal(), usuario_id: s.usuarioId, status: "aberta", abertura_em: a.agora(), valor_abertura: e.valor_abertura, fechamento_em: null, fechado_por: null, declarado_json: null, esperado_json: null, diferenca: null, ...a.controle() })
        .execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "caixa_sessao", acao: "abrir_caixa", entidade: "caixa_sessao", entidadeId: id, depois: { valor_abertura: e.valor_abertura } });
    });
    return c.json({ id }, 201);
  });

  rota("POST", "/v1/caixa/movimentos", { tela: "caixa_sessao" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), tipo: z.enum(["sangria", "suprimento"]), valor: centavos.min(1), motivo: z.string().trim().max(200).optional(), autorizacao: Autorizacao }));
    const loja = lojaDo(s, e.loja_id, "caixa_sessao");
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const sessao = await sessaoAberta(tx, s, loja);
      if (!sessao) throw new ErroApi(409, "caixa_fechado", "Abra o caixa primeiro.");
      const autorizadoPor = e.tipo === "sangria" ? await autorizar(tx, s, loja, e.autorizacao, "A sangria") : null;
      await tx.insertInto("caixa_mov").values({ id, tenant_id: s.tenantId, sessao_id: sessao.id, tipo: e.tipo, valor: e.valor, motivo: e.motivo ?? null, usuario_id: s.usuarioId, autorizado_por: autorizadoPor, momento: a.agora(), ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "caixa_sessao", acao: e.tipo, entidade: "caixa_mov", entidadeId: id, autorizadoPor, depois: { valor: e.valor, motivo: e.motivo } });
    });
    return c.json({ id }, 201);
  });

  /** Fechamento cego: a pessoa declara o que contou antes de ver o esperado. */
  rota("POST", "/v1/caixa/fechar", { tela: "caixa_sessao" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), declarado: z.partialRecord(z.enum(FORMAS), centavos) }));
    const loja = lojaDo(s, e.loja_id, "caixa_sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const sessao = await sessaoAberta(tx, s, loja);
      if (!sessao) throw new ErroApi(409, "caixa_fechado", "Não há caixa aberto.");
      const movs = await tx.selectFrom("caixa_mov").select(["tipo", "valor"]).where("tenant_id", "=", s.tenantId).where("sessao_id", "=", sessao.id).execute();
      const vendas = await tx.selectFrom("venda").select(["id", "troco"]).where("tenant_id", "=", s.tenantId).where("sessao_id", "=", sessao.id).where("status", "=", "concluida").execute();
      const pags = vendas.length ? await tx.selectFrom("pagamento").select(["venda_id", "forma", "valor"]).where("tenant_id", "=", s.tenantId).where("venda_id", "in", vendas.map((v) => v.id)).execute() : [];
      const recebimentos: { forma: Forma; valor: number }[] = [];
      for (const v of vendas) {
        const efetivo = valorEfetivo(pags.filter((p) => p.venda_id === v.id).map((p) => ({ forma: p.forma as Forma, valor: p.valor })), v.troco);
        for (const [forma, valor] of efetivo) recebimentos.push({ forma, valor });
      }
      const resumo = resumoCaixa(sessao.valor_abertura, movs as { tipo: "sangria" | "suprimento"; valor: number }[], recebimentos);
      // o crediário não entra na gaveta: não se confere no fechamento
      const esperado: Record<string, number> = { ...resumo.porForma, dinheiro: resumo.dinheiroEsperado };
      delete esperado.crediario;
      const diferencas: Record<string, number> = {};
      for (const f of Object.keys(esperado)) diferencas[f] = (e.declarado[f as Forma] ?? 0) - (esperado[f] ?? 0);
      const diferenca = Object.values(diferencas).reduce((x, y) => x + y, 0);
      const ctl = a.controle();
      await tx
        .updateTable("caixa_sessao")
        .set({ status: "fechada", fechamento_em: a.agora(), fechado_por: s.usuarioId, declarado_json: JSON.stringify(e.declarado), esperado_json: JSON.stringify(esperado), diferenca, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", sessao.id)
        .execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "caixa_sessao", acao: "fechar_caixa", entidade: "caixa_sessao", entidadeId: sessao.id, depois: { diferenca } });
      return { id: sessao.id, vendas: vendas.length, esperado, declarado: e.declarado, diferencas, diferenca, resumo };
    });
    return c.json(r);
  });

  // ================= venda =================
  const EntradaVenda = z.object({
    id: z.uuid(), // gerado no caixa: reenviar a mesma venda não duplica
    loja_id: z.uuid().optional(),
    cliente_id: z.uuid().nullable().optional(),
    cpf_nota: z.string().transform((d) => d.replace(/\D/g, "")).refine((d) => d === "" || documentoValido(d), "CPF/CNPJ da nota inválido.").optional(),
    desconto: centavos.default(0),
    itens: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1).optional(), desconto: centavos.optional(), etiqueta: z.string().max(20).optional() })).min(1).max(500),
    pagamentos: z.array(z.object({ forma: z.enum(FORMAS), valor: centavos.min(1), detalhe: z.string().max(100).optional() })).min(1).max(10),
    crediario: z.object({ parcelas: z.number().int().min(1).max(24), primeiro_vencimento: z.string(), intervalo: z.union([z.literal("mensal"), z.number().int().min(1).max(90)]).default("mensal") }).optional(),
    autorizacao: Autorizacao,
  });

  async function detalheVenda(tx: Tx, tenantId: string, id: string) {
    const v = await tx.selectFrom("venda").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).executeTakeFirst();
    if (!v) return null;
    const itens = await tx.selectFrom("venda_item").select(["id", "ordem", "produto_id", "codigo", "descricao", "unidade", "quantidade", "preco_unitario", "desconto", "total"]).where("tenant_id", "=", tenantId).where("venda_id", "=", id).orderBy("ordem").execute();
    const pagamentos = await tx.selectFrom("pagamento").select(["forma", "valor", "detalhe"]).where("tenant_id", "=", tenantId).where("venda_id", "=", id).execute();
    const titulos = await tx.selectFrom("titulo_receber").select(["parcela", "parcelas", "vencimento", "valor", "status"]).where("tenant_id", "=", tenantId).where("origem_id", "=", id).orderBy("parcela").execute();
    const operador = await tx.selectFrom("usuario").select("nome").where("id", "=", v.operador_id).executeTakeFirst();
    const cliente = v.cliente_id ? await tx.selectFrom("cliente").select(["nome", "documento"]).where("id", "=", v.cliente_id).executeTakeFirst() : undefined;
    const { versao: _v, sinc: _s, origem: _o, apagado_em: _a, ...limpo } = v;
    return { ...limpo, operador: operador?.nome ?? null, cliente: cliente ?? null, itens, pagamentos, titulos };
  }

  rota("POST", "/v1/vendas", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaVenda);
    const loja = lojaDo(s, e.loja_id, "pdv");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ja = await detalheVenda(tx, s.tenantId, e.id);
      if (ja) return { venda: ja, nova: false };

      const sessao = await sessaoAberta(tx, s, loja);
      if (!sessao) throw new ErroApi(409, "caixa_fechado", "Abra o caixa antes de vender.");

      const ids = [...new Set(e.itens.map((i) => i.produto_id))];
      const produtos = await tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "por_peso", "preco", "controla_estoque", "tipo"]).where("tenant_id", "=", s.tenantId).where("id", "in", ids).where("ativo", "=", 1).where("apagado_em", "is", null).execute();
      const porId = new Map(produtos.map((p) => [p.id, p]));

      // preço vem do cadastro (ou da etiqueta da balança), nunca do caixa
      const entrada: (ItemEntrada & { produto: (typeof produtos)[number] })[] = e.itens.map((i, n) => {
        const p = porId.get(i.produto_id);
        if (!p) throw new ErroApi(422, "produto_inexistente", `Produto do item ${n + 1} não encontrado ou inativo.`);
        if (i.etiqueta) {
          const et = lerEtiquetaBalanca(normalizarCodigo(i.etiqueta));
          if (!et || Number(et.codigoProduto) !== Number(p.codigo)) throw new ErroApi(422, "etiqueta", `Etiqueta da balança não é de "${p.descricao}".`);
          if (et.preco !== undefined) {
            const q = p.preco > 0 ? Math.max(1, Math.round((et.preco * 1000) / p.preco)) : 1000;
            return { produto: p, precoUnitario: p.preco, quantidade: q, totalFixo: et.preco, ...(i.desconto ? { desconto: i.desconto } : {}) };
          }
          return { produto: p, precoUnitario: p.preco, quantidade: et.peso!, ...(i.desconto ? { desconto: i.desconto } : {}) };
        }
        const quantidade = i.quantidade ?? 1000;
        if (p.por_peso !== 1 && quantidade % 1000 !== 0) throw new ErroApi(422, "quantidade_fracionada", `"${p.descricao}" é vendido por unidade.`);
        return { produto: p, precoUnitario: p.preco, quantidade, ...(i.desconto ? { desconto: i.desconto } : {}) };
      });

      let totais;
      let pagto;
      try {
        totais = calcularVenda(entrada, e.desconto);
        pagto = conferirPagamentos(totais.total, e.pagamentos);
      } catch (err) {
        return erroVenda(err);
      }
      const autorizadoPor = exigeAutorizacaoDesconto(totais, TETO_DESCONTO_PB) ? await autorizar(tx, s, loja, e.autorizacao, "Desconto acima de 10%") : null;

      const valorCrediario = e.pagamentos.filter((p) => p.forma === "crediario").reduce((x, p) => x + p.valor, 0);
      let parcelas: ReturnType<typeof parcelasCrediario> = [];
      if (valorCrediario > 0) {
        if (!e.cliente_id) throw new ErroApi(422, "cliente_obrigatorio", "Crediário precisa de um cliente.");
        if (!e.crediario) throw new ErroApi(422, "parcelas", "Informe as parcelas do crediário.");
        const cli = await tx.selectFrom("cliente").select(["id", "limite_credito", "bloqueado"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.cliente_id).where("apagado_em", "is", null).executeTakeFirst();
        if (!cli) throw new ErroApi(422, "cliente_inexistente", "Cliente não encontrado.");
        const aberto = (await emAbertoPorCliente(tx, s.tenantId, [cli.id])).get(cli.id) ?? 0;
        const recusa = conferirCrediario({ bloqueado: cli.bloqueado === 1, limite: cli.limite_credito, emAberto: aberto }, valorCrediario);
        if (recusa) throw new ErroApi(422, "crediario_recusado", recusa);
        try {
          parcelas = parcelasCrediario(valorCrediario, e.crediario.parcelas, e.crediario.primeiro_vencimento, e.crediario.intervalo);
        } catch (err) {
          return erroVenda(err);
        }
      } else if (e.cliente_id) {
        const cli = await tx.selectFrom("cliente").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.cliente_id).executeTakeFirst();
        if (!cli) throw new ErroApi(422, "cliente_inexistente", "Cliente não encontrado.");
      }

      const terminal = terminalLocal();
      let qNumero = tx.selectFrom("venda").select(sql<string>`coalesce(max(numero), 0)`.as("n")).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja);
      qNumero = terminal ? qNumero.where("terminal_id", "=", terminal) : qNumero.where("terminal_id", "is", null);
      const numero = Number((await qNumero.executeTakeFirst())?.n ?? 0) + 1;
      const agora = a.agora();

      await tx
        .insertInto("venda")
        .values({
          id: e.id, tenant_id: s.tenantId, loja_id: loja, sessao_id: sessao.id, terminal_id: terminal, numero, operador_id: s.usuarioId, cliente_id: e.cliente_id ?? null,
          status: "concluida", subtotal: totais.subtotal, desconto: totais.descontoTotal, total: totais.total, troco: pagto.troco, cpf_nota: e.cpf_nota || null,
          autorizado_por: autorizadoPor, momento: agora, cancelada_em: null, cancelada_por: null, motivo_cancelamento: null, ...a.controle(),
        })
        .execute();
      for (const [n, it] of entrada.entries()) {
        const calc = totais.itens[n]!;
        await tx
          .insertInto("venda_item")
          .values({ id: uuidv7(), tenant_id: s.tenantId, venda_id: e.id, ordem: n + 1, produto_id: it.produto.id, codigo: it.produto.codigo, descricao: it.produto.descricao, unidade: it.produto.unidade, quantidade: it.quantidade, preco_unitario: it.precoUnitario, desconto: calc.descontoItem + calc.descontoRateado, total: calc.total, ...a.controle() })
          .execute();
        if (it.produto.controla_estoque === 1) {
          await tx
            .insertInto("estoque_mov")
            .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, produto_id: it.produto.id, tipo: "venda", quantidade: -it.quantidade, custo_unitario: null, origem_tipo: "venda", origem_id: e.id, motivo: null, usuario_id: s.usuarioId, momento: agora, ...a.controle() })
            .execute();
        }
      }
      for (const p of e.pagamentos) await tx.insertInto("pagamento").values({ id: uuidv7(), tenant_id: s.tenantId, venda_id: e.id, forma: p.forma, valor: p.valor, detalhe: p.detalhe ?? null, ...a.controle() }).execute();
      for (const p of parcelas) {
        await tx
          .insertInto("titulo_receber")
          .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, cliente_id: e.cliente_id!, origem_tipo: "venda", origem_id: e.id, parcela: p.numero, parcelas: parcelas.length, vencimento: p.vencimento, valor: p.valor, status: "aberto", momento: agora, ...a.controle() })
          .execute();
      }
      if (autorizadoPor) await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "pdv", acao: "desconto_autorizado", entidade: "venda", entidadeId: e.id, autorizadoPor, depois: { desconto: totais.descontoTotal } });
      return { venda: (await detalheVenda(tx, s.tenantId, e.id))!, nova: true };
    });
    return c.json(r.venda, r.nova ? 201 : 200);
  });

  rota("GET", "/v1/vendas", { tela: "vendas" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDo(s, c.req.query("loja"), "vendas");
    const de = Number(c.req.query("de") ?? 0) || 0;
    const ate = Number(c.req.query("ate") ?? 0) || Number.MAX_SAFE_INTEGER;
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx
        .selectFrom("venda as v")
        .leftJoin("usuario as u", "u.id", "v.operador_id")
        .leftJoin("cliente as cl", "cl.id", "v.cliente_id")
        .select(["v.id", "v.numero", "v.terminal_id", "v.status", "v.total", "v.desconto", "v.momento", "u.nome as operador", "cl.nome as cliente"])
        .where("v.tenant_id", "=", s.tenantId)
        .where("v.loja_id", "=", loja)
        .where("v.momento", ">=", de)
        .where("v.momento", "<=", ate)
        .orderBy("v.momento", "desc")
        .limit(500)
        .execute(),
    );
    return c.json(r);
  });

  rota("GET", "/v1/vendas/:id", { tela: "vendas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const v = await a.emTenant(s.tenantId, (tx) => detalheVenda(tx, s.tenantId, id));
    if (!v) throw naoEncontrado("Venda");
    exigirTela(s.acesso, "vendas", v.loja_id);
    return c.json(v);
  });

  rota("POST", "/v1/vendas/:id/cancelar", { tela: "vendas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ motivo: z.string().trim().min(3, "Diga o motivo do cancelamento.").max(200) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const v = await tx.selectFrom("venda").select(["id", "status", "loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!v) throw naoEncontrado("Venda");
      exigirTela(s.acesso, "vendas", v.loja_id);
      if (v.status === "cancelada") throw new ErroApi(409, "ja_cancelada", "Esta venda já foi cancelada.");
      const ctl = a.controle();
      await tx.updateTable("venda").set({ status: "cancelada", cancelada_em: a.agora(), cancelada_por: s.usuarioId, motivo_cancelamento: e.motivo, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      // devolve ao estoque o que a venda tirou
      const saidas = await tx.selectFrom("estoque_mov").select(["produto_id", "quantidade", "loja_id"]).where("tenant_id", "=", s.tenantId).where("origem_id", "=", id).where("tipo", "=", "venda").execute();
      for (const m of saidas) {
        await tx
          .insertInto("estoque_mov")
          .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: m.loja_id, produto_id: m.produto_id, tipo: "cancelamento", quantidade: -m.quantidade, custo_unitario: null, origem_tipo: "venda", origem_id: id, motivo: e.motivo, usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() })
          .execute();
      }
      const t2 = a.controle();
      await tx.updateTable("titulo_receber").set({ status: "cancelado", atualizado_em: t2.atualizado_em, versao: t2.versao, origem: t2.origem, sinc: t2.sinc }).where("tenant_id", "=", s.tenantId).where("origem_id", "=", id).where("status", "=", "aberto").execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: v.loja_id, tela: "vendas", acao: "cancelar", entidade: "venda", entidadeId: id, depois: { motivo: e.motivo } });
    });
    return c.json({ id, status: "cancelada" });
  });
}
