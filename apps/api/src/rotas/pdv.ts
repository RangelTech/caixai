import { emailValido, enviarEmSegundoPlano } from "../servicos/email.js";
import { filtroBusca, palavrasDe } from "../servicos/busca.js";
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
  precoNaQuantidade,
} from "@caixai/core";
import type { Tx } from "@caixai/db";
import { sql } from "kysely";
import { z } from "zod";
import { carregarAcesso } from "../acesso.js";
import type { Contexto, Sessao } from "../contexto.js";
import { aplicarAdicionais } from "../servicos/adicionais.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { conferirSenha } from "../seguranca.js";
import { auditar } from "../servicos/empresa.js";
import { emAbertoPorCliente, sessaoAberta as sessaoAbertaDe } from "../servicos/caixa.js";
import { detalheVenda, gravarVenda } from "../servicos/vendas.js";
import { formasEfetivas } from "./caixa.js";
import { formasAceitas, formasLigadas } from "@caixai/core";
import { palavrasDaBusca } from "./cadastros.js";
import { devolverVales } from "./trocas.js";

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

export function registrarPdv({ a, rota, corpo, idDaRota, terminalLocal, correio, whatsapp }: Contexto) {
  /** Crediário: o cliente com e-mail recebe as parcelas e os vencimentos. */
  async function avisarCrediario(tenantId: string, vendaId: string) {
    const d = await a.emTenant(tenantId, async (tx) => {
      const ts = await tx.selectFrom("titulo_receber").select(["cliente_id", "loja_id", "parcela", "parcelas", "vencimento", "valor"]).where("tenant_id", "=", tenantId).where("origem_id", "=", vendaId).orderBy("parcela").execute();
      if (!ts.length) return null;
      const cl = await tx.selectFrom("cliente").select(["nome", "email", "telefone"]).where("tenant_id", "=", tenantId).where("id", "=", ts[0]!.cliente_id).executeTakeFirst();
      const lj = await tx.selectFrom("loja").select("nome").where("tenant_id", "=", tenantId).where("id", "=", ts[0]!.loja_id).executeTakeFirst();
      return { ts, cl, loja: lj?.nome ?? "Sua loja" };
    });
    if (!d || !d.cl) return;
    const brl0 = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    void whatsapp
      .avisar(tenantId, d.ts[0]!.cliente_id, d.cl.telefone, [`Compra no crediário em ${d.loja}:`, ...d.ts.map((t) => `Parcela ${t.parcela}/${t.parcelas}: ${brl0(t.valor)} vence em ${t.vencimento.split("-").reverse().join("/")}`)].join("\n"))
      .catch(() => null);
    if (!emailValido(d.cl.email)) return;
    const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    const data = (v: string) => v.split("-").reverse().join("/");
    enviarEmSegundoPlano(correio, {
      para: d.cl!.email!.trim(),
      loja: d.loja,
      assunto: `Sua compra no crediário - ${d.loja}`,
      titulo: "Sua compra no crediário",
      linhas: [`Olá, ${d.cl!.nome.split(" ")[0]}!`, `Total no crediário: ${brl(d.ts.reduce((t, x) => t + x.valor, 0))}.`, ...d.ts.map((t) => `Parcela ${t.parcela}/${t.parcelas}: ${brl(t.valor)}, vence em ${data(t.vencimento)}.`)],
    });
  }
  const sessaoAberta = (tx: Tx, s: Sessao, loja: string) => sessaoAbertaDe(tx, s.tenantId, s.usuarioId, loja, terminalLocal());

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
  rota("GET", "/v1/pdv/produto", { telas: ["pdv", "balcao"] }, async (c) => {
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
    const adicionais = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("adicional").select(["id", "nome", "preco", "grupo", "grupo_min", "grupo_max"]).where("tenant_id", "=", s.tenantId).where("produto_id", "=", r.produto.id).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("ordem").execute());
    return c.json({ ...r.produto, por_peso: r.produto.por_peso === 1, controla_estoque: r.produto.controla_estoque === 1, etiqueta: r.etiqueta, codigo_lido: codigo, adicionais });
  });

  rota("GET", "/v1/pdv/produtos", { telas: ["pdv", "balcao"] }, async (c) => {
    const s = c.get("sessao");
    const palavras = palavrasDaBusca(c.req.query("q"));
    if (!palavras.length) return c.json([]);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "por_peso", "preco", "preco_atacado", "atacado_min"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("apagado_em", "is", null);
      for (const p of palavras) q = q.where("busca", "like", `%${p}%`);
      const ps = await q.orderBy("descricao").limit(20).execute();
      // miniatura na busca (o caixa confere o produto); offline a busca local segue sem foto
      const fotos = new Map(
        ps.length ? (await tx.selectFrom("produto_foto").select(["id", "produto_id"]).where("tenant_id", "=", s.tenantId).where("produto_id", "in", ps.map((p) => p.id)).where("apagado_em", "is", null).execute()).map((f) => [f.produto_id, `/v1/publico/fotos/${s.tenantId}/${f.id}.jpg`]) : [],
      );
      return ps.map((p) => ({ ...p, foto: fotos.get(p.id) ?? null }));
    });
    return c.json(r.map((p) => ({ ...p, por_peso: p.por_peso === 1 })));
  });

  rota("GET", "/v1/pdv/clientes", { telas: ["pdv", "balcao"] }, async (c) => {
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
    // o que sai sozinho ao finalizar a venda (configuração da loja; nada marcado = o caixa pergunta)
    const lj = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("loja").select(["nfce_auto", "comprovante_auto"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst());
    // formas de pagamento deste caixa (spec 73): o caixa só mostra as ligadas, cada uma no modo escolhido
    const formas = await a.emTenant(s.tenantId, (tx) => formasEfetivas(tx, s.tenantId, loja, terminalLocal()));
    return c.json({ sessao: r, loja_id: loja, teto_desconto_pb: TETO_DESCONTO_PB, documentos: { nfce_auto: lj?.nfce_auto === 1, comprovante_auto: lj?.comprovante_auto === 1 }, formas });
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
      if (e.tipo === "sangria") {
        const { esperado } = await conferenciaDa(tx, s, sessao);
        const naGaveta = esperado.dinheiro ?? 0;
        if (e.valor > naGaveta) throw new ErroApi(422, "sangria_maior", `A gaveta tem ${(naGaveta / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} em dinheiro. A sangria não pode passar disso.`);
      }
      const autorizadoPor = e.tipo === "sangria" ? await autorizar(tx, s, loja, e.autorizacao, "A sangria") : null;
      await tx.insertInto("caixa_mov").values({ id, tenant_id: s.tenantId, sessao_id: sessao.id, tipo: e.tipo, valor: e.valor, motivo: e.motivo ?? null, usuario_id: s.usuarioId, autorizado_por: autorizadoPor, momento: a.agora(), ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "caixa_sessao", acao: e.tipo, entidade: "caixa_mov", entidadeId: id, autorizadoPor, depois: { valor: e.valor, motivo: e.motivo } });
    });
    return c.json({ id }, 201);
  });

  /** O que a gaveta e cada forma devem ter agora (fechamento e limite da sangria). */
  async function conferenciaDa(tx: Tx, s: Sessao, sessao: { id: string; valor_abertura: number }) {
      const movs: { tipo: string; valor: number }[] = await tx.selectFrom("caixa_mov").select(["tipo", "valor"]).where("tenant_id", "=", s.tenantId).where("sessao_id", "=", sessao.id).execute();
      // conta paga em dinheiro com este caixa aberto saiu da gaveta
      const contas = await tx.selectFrom("pagamento_conta").select(["valor", "juros", "desconto"]).where("tenant_id", "=", s.tenantId).where("sessao_id", "=", sessao.id).where("forma", "=", "dinheiro").execute();
      for (const p of contas) movs.push({ tipo: "sangria", valor: p.valor + p.juros - p.desconto });
      const vendas = await tx.selectFrom("venda").select(["id", "troco"]).where("tenant_id", "=", s.tenantId).where("sessao_id", "=", sessao.id).where("status", "=", "concluida").execute();
      const pags = vendas.length ? await tx.selectFrom("pagamento").select(["venda_id", "forma", "valor"]).where("tenant_id", "=", s.tenantId).where("venda_id", "in", vendas.map((v) => v.id)).execute() : [];
      const recebimentos: { forma: Forma; valor: number }[] = [];
      for (const v of vendas) {
        const efetivo = valorEfetivo(pags.filter((p) => p.venda_id === v.id).map((p) => ({ forma: p.forma as Forma, valor: p.valor })), v.troco);
        for (const [forma, valor] of efetivo) recebimentos.push({ forma, valor });
      }
      // recebimentos de crediário feitos neste caixa também entram na gaveta
      const baixas = await tx.selectFrom("baixa").select(["forma", "total_recebido"]).where("tenant_id", "=", s.tenantId).where("sessao_id", "=", sessao.id).execute();
      for (const b of baixas) recebimentos.push({ forma: b.forma as Forma, valor: b.total_recebido });
      const resumo = resumoCaixa(sessao.valor_abertura, movs as { tipo: "sangria" | "suprimento"; valor: number }[], recebimentos);
      // o crediário não entra na gaveta: não se confere no fechamento
      const esperado: Record<string, number> = { ...resumo.porForma, dinheiro: resumo.dinheiroEsperado };
      delete esperado.crediario;
    return { vendas, esperado, resumo };
  }

  /** Fechamento cego: a pessoa declara o que contou antes de ver o esperado. */
  rota("POST", "/v1/caixa/fechar", { tela: "caixa_sessao" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), declarado: z.partialRecord(z.enum(FORMAS), centavos) }));
    const loja = lojaDo(s, e.loja_id, "caixa_sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const sessao = await sessaoAberta(tx, s, loja);
      if (!sessao) throw new ErroApi(409, "caixa_fechado", "Não há caixa aberto.");
      const { vendas, esperado, resumo } = await conferenciaDa(tx, s, sessao);
      // só aparece no fechamento o que teve movimento ou foi contado (dinheiro sempre)
      for (const f of Object.keys(esperado)) if (f !== "dinheiro" && !esperado[f] && e.declarado[f as Forma] === undefined) delete esperado[f];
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
    itens: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1).optional(), desconto: centavos.optional(), etiqueta: z.string().max(20).optional(), adicionais: z.array(z.uuid()).max(15).optional() })).min(1).max(500),
    pagamentos: z.array(z.object({ forma: z.enum(FORMAS), valor: centavos.min(1), detalhe: z.string().max(100).optional() })).min(1).max(10),
    crediario: z.object({ parcelas: z.number().int().min(1).max(24), primeiro_vencimento: z.string(), intervalo: z.union([z.literal("mensal"), z.number().int().min(1).max(90)]).default("mensal") }).optional(),
    autorizacao: Autorizacao,
    /** Pré-venda do balcão que esta venda fecha (o caixa puxou pelo número). */
    prevenda_id: z.uuid().optional(),
    /** Farmácia (spec 73 §8.5): receita de cada medicamento que retém receita. */
    receitas: z
      .array(
        z.object({
          produto_id: z.uuid(),
          prescritor: z.string().trim().max(120),
          conselho: z.string().trim().toUpperCase().max(6),
          numero_conselho: z.string().trim().max(12),
          uf_conselho: z.string().trim().toUpperCase().max(2),
          data_receita: z.string().max(10),
          tipo_receita: z.string().max(40).optional(),
          paciente: z.string().trim().max(120),
          paciente_documento: z.string().max(20).nullable().optional(),
          comprador: z.string().trim().max(120).nullable().optional(),
          comprador_documento: z.string().max(20).nullable().optional(),
          // SNGPC
          numero_notificacao: z.string().trim().max(10).nullable().optional(),
          comprador_tipo_doc: z.string().max(3).nullable().optional(),
          comprador_orgao: z.string().trim().toUpperCase().max(6).nullable().optional(),
          comprador_uf: z.string().trim().toUpperCase().max(2).nullable().optional(),
          veterinario: z.boolean().optional(),
          uso_prolongado: z.boolean().nullable().optional(),
          paciente_idade: z.number().int().min(0).max(150).nullable().optional(),
          paciente_unidade_idade: z.union([z.literal(1), z.literal(2)]).nullable().optional(),
          paciente_sexo: z.union([z.literal(1), z.literal(2)]).nullable().optional(),
          cid: z.string().trim().toUpperCase().max(4).nullable().optional(),
        }),
      )
      .max(50)
      .optional(),
  });

  rota("POST", "/v1/vendas", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaVenda);
    const loja = lojaDo(s, e.loja_id, "pdv");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ja = await detalheVenda(tx, s.tenantId, e.id);
      if (ja) return { venda: ja, nova: false };

      const sessao = await sessaoAberta(tx, s, loja);
      if (!sessao) throw new ErroApi(409, "caixa_fechado", "Abra o caixa antes de vender.");
      if (e.prevenda_id) {
        const pv = await tx.selectFrom("prevenda").select(["status", "loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.prevenda_id).executeTakeFirst();
        if (!pv || pv.loja_id !== loja) throw new ErroApi(404, "prevenda_inexistente", "Pré-venda não encontrada nesta loja.");
        if (pv.status !== "aberta") throw new ErroApi(409, "prevenda_fechada", "Essa pré-venda já foi paga ou cancelada.");
      }
      // forma desligada neste caixa não entra (spec 73 §3.2)
      const ligadas = new Set(formasAceitas(await formasEfetivas(tx, s.tenantId, loja, terminalLocal())));
      const fora = e.pagamentos.find((p) => !ligadas.has(p.forma));
      if (fora) throw new ErroApi(422, "forma_desligada", `${fora.forma === "outro" ? "Essa forma" : fora.forma.replace(/_/g, " ")} não está ligada neste caixa. Ligue em Pagamentos > Formas no caixa.`);

      const ids = [...new Set(e.itens.map((i) => i.produto_id))];
      const produtos = await tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "por_peso", "preco", "controla_estoque", "tipo", "preco_atacado", "atacado_min"]).where("tenant_id", "=", s.tenantId).where("id", "in", ids).where("ativo", "=", 1).where("apagado_em", "is", null).execute();
      const porId = new Map(produtos.map((p) => [p.id, p]));
      const adics = e.itens.some((i) => i.adicionais?.length) ? await tx.selectFrom("adicional").select(["id", "produto_id", "nome", "preco", "grupo", "grupo_min", "grupo_max"]).where("tenant_id", "=", s.tenantId).where("produto_id", "in", ids).where("ativo", "=", 1).where("apagado_em", "is", null).execute() : [];

      // preço vem do cadastro (ou da etiqueta da balança), nunca do caixa
      const entrada: (ItemEntrada & { produto: (typeof produtos)[number] })[] = e.itens.map((i, n) => {
        const p0 = porId.get(i.produto_id);
        if (!p0) throw new ErroApi(422, "produto_inexistente", `Produto do item ${n + 1} não encontrado ou inativo.`);
        // adicionais escolhidos no caixa somam no preço e entram no nome do item
        const p = i.adicionais?.length ? { ...p0, ...aplicarAdicionais(p0, i.adicionais, adics) } : p0;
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
        // atacado só no preço de tabela (com adicionais o preço já é outro)
        return { produto: p, precoUnitario: i.adicionais?.length ? p.preco : precoNaQuantidade(p0, quantidade), quantidade, ...(i.desconto ? { desconto: i.desconto } : {}) };
      });

      const venda = await gravarVenda(a, tx, {
        tenantId: s.tenantId,
        usuarioId: s.usuarioId,
        loja,
        terminal: terminalLocal(),
        sessaoId: sessao.id,
        id: e.id,
        itens: entrada,
        desconto: e.desconto,
        pagamentos: e.pagamentos,
        clienteId: e.cliente_id ?? null,
        cpfNota: e.cpf_nota || null,
        crediario: e.crediario,
        receitas: e.receitas,
        autorizarDesconto: (t) => (exigeAutorizacaoDesconto(t, TETO_DESCONTO_PB) ? autorizar(tx, s, loja, e.autorizacao, "Desconto acima de 10%") : Promise.resolve(null)),
      });
      if (e.prevenda_id) {
        const ctl = a.controle();
        await tx.updateTable("prevenda").set({ status: "fechada", venda_id: e.id, fechada_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", e.prevenda_id).execute();
      }
      return { venda, nova: true };
    });
    if (r.nova) void avisarCrediario(s.tenantId, e.id).catch(() => null);
    return c.json(r.venda, r.nova ? 201 : 200);
  });

  rota("GET", "/v1/vendas", { tela: "vendas" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDo(s, c.req.query("loja"), "vendas");
    const de = Number(c.req.query("de") ?? 0) || 0;
    const ate = Number(c.req.query("ate") ?? 0) || Number.MAX_SAFE_INTEGER;
    const busca = filtroBusca(palavrasDe(c.req.query("q")), { alias: "v", clienteAlias: "cl", itens: { tabela: "venda_item", fk: "venda_id" } });
    const r = await a.emTenant(s.tenantId, (tx) => {
      let q = tx
        .selectFrom("venda as v")
        .leftJoin("usuario as u", "u.id", "v.operador_id")
        .leftJoin("cliente as cl", "cl.id", "v.cliente_id")
        .leftJoin("terminal as te", "te.id", "v.terminal_id")
        .select(["v.id", "v.numero", "v.terminal_id", "v.status", "v.total", "v.desconto", "v.momento", "u.nome as operador", "cl.nome as cliente", "te.nome as caixa"])
        .where("v.tenant_id", "=", s.tenantId)
        .where("v.loja_id", "=", loja)
        .where("v.momento", ">=", de)
        .where("v.momento", "<=", ate);
      if (busca) q = q.where(busca);
      return q.orderBy("v.momento", "desc").limit(500).execute();
    });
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
      // Nota fiscal viva: cancelar só a venda deixaria a nota valendo na SEFAZ (achado na NFC-e real de 13/12).
      // Primeiro cancela a nota (POST /v1/notas/:id/cancelar; a tela de Vendas faz as duas coisas num botão).
      // teve troca: o cliente já recebeu vale/dinheiro por parte dela; cancelar devolveria de novo
      if (await tx.selectFrom("troca").select("id").where("tenant_id", "=", s.tenantId).where("venda_id", "=", id).executeTakeFirst())
        throw new ErroApi(409, "venda_com_troca", "Esta venda já teve troca. Para desfazer o resto, faça outra troca dos itens que faltam.");
      const viva = await tx.selectFrom("nota_fiscal").select(["modelo", "numero", "status"]).where("tenant_id", "=", s.tenantId).where("venda_id", "=", id).where("status", "in", ["autorizada", "pendente", "contingencia"]).executeTakeFirst();
      if (viva) {
        const nome = viva.modelo === 65 ? "NFC-e" : viva.modelo === 55 ? "NF-e" : "NFS-e";
        throw new ErroApi(409, "nota_viva", viva.status === "autorizada" ? `Esta venda tem a ${nome} nº ${viva.numero} autorizada. Cancele a nota antes de cancelar a venda.` : `A ${nome} nº ${viva.numero} desta venda ainda está sendo processada. Espere a resposta da SEFAZ e tente de novo.`);
      }
      const ctl = a.controle();
      await tx.updateTable("venda").set({ status: "cancelada", cancelada_em: a.agora(), cancelada_por: s.usuarioId, motivo_cancelamento: e.motivo, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      // o que foi pago com vale-troca volta para o saldo do vale
      await devolverVales(a, tx, s.tenantId, id);
      // devolve ao estoque o que a venda tirou
      const saidas = await tx.selectFrom("estoque_mov").select(["produto_id", "quantidade", "loja_id", "lote_id"]).where("tenant_id", "=", s.tenantId).where("origem_id", "=", id).where("tipo", "=", "venda").execute();
      for (const m of saidas) {
        // volta para o mesmo lote de onde saiu (farmácia)
        await tx
          .insertInto("estoque_mov")
          .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: m.loja_id, produto_id: m.produto_id, tipo: "cancelamento", quantidade: -m.quantidade, custo_unitario: null, origem_tipo: "venda", origem_id: id, motivo: e.motivo, usuario_id: s.usuarioId, momento: a.agora(), lote_id: m.lote_id ?? null, ...a.controle() })
          .execute();
      }
      const t2 = a.controle();
      await tx.updateTable("titulo_receber").set({ status: "cancelado", atualizado_em: t2.atualizado_em, versao: t2.versao, origem: t2.origem, sinc: t2.sinc }).where("tenant_id", "=", s.tenantId).where("origem_id", "=", id).where("status", "=", "aberto").execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: v.loja_id, tela: "vendas", acao: "cancelar", entidade: "venda", entidadeId: id, depois: { motivo: e.motivo } });
    });
    return c.json({ id, status: "cancelada" });
  });
}
