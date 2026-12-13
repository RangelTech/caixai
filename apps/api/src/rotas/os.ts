import { filtroBusca, palavrasDe } from "../servicos/busca.js";
import { travarSequencia } from "../servicos/trava.js";
/**
 * Ordens de serviço (spec 67 §3): abertura (cliente, equipamento, defeito, fotos), orçamento com serviços e peças, aprovação do
 * cliente por link, execução, entrega com assinatura e faturamento (vira venda: serviço sai em NFS-e, peça em NFC-e/NF-e).
 */
import { FORMAS, exigirTela, uuidv7, type ItemEntrada } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { sessaoAberta } from "../servicos/caixa.js";
import { auditar } from "../servicos/empresa.js";
import { gravarVenda } from "../servicos/vendas.js";
import { ehImagemDeVerdade, NAO_E_FOTO } from "../servicos/imagemReal.js";

export const STATUS_OS = ["aberta", "orcamento", "aprovada", "recusada", "execucao", "pronta", "entregue", "cancelada"] as const;
export type StatusOs = (typeof STATUS_OS)[number];

/** Quais passos são válidos (o resto é recusado). */
const PASSOS: Record<StatusOs, StatusOs[]> = {
  aberta: ["orcamento", "execucao", "cancelada"],
  orcamento: ["aprovada", "recusada", "aberta", "cancelada"],
  aprovada: ["execucao", "cancelada"],
  recusada: ["orcamento", "pronta", "cancelada"],
  execucao: ["pronta", "cancelada"],
  pronta: ["entregue", "execucao"],
  entregue: [],
  cancelada: [],
};
export function passoValido(de: StatusOs, para: StatusOs): boolean {
  return PASSOS[de].includes(para);
}

const centavos = z.number().int().min(0).max(100_000_000);

function lojaDe(s: Sessao, pedida: string | undefined): string {
  const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, "ordens_servico", l);
  return l;
}

async function detalheOs(tx: Tx, tenantId: string, id: string, comFotos = true) {
  const os = await tx.selectFrom("ordem_servico").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
  if (!os) return null;
  const itens = await tx.selectFrom("os_item").select(["id", "produto_id", "tipo", "descricao", "unidade", "quantidade", "preco_unitario", "total"]).where("tenant_id", "=", tenantId).where("os_id", "=", id).where("apagado_em", "is", null).orderBy("momento").execute();
  const fotos = comFotos ? await tx.selectFrom("os_foto").select(["id", "imagem", "legenda"]).where("tenant_id", "=", tenantId).where("os_id", "=", id).where("apagado_em", "is", null).orderBy("momento").execute() : [];
  const servicos = itens.filter((i) => i.tipo === "servico").reduce((t, i) => t + i.total, 0);
  const pecas = itens.filter((i) => i.tipo !== "servico").reduce((t, i) => t + i.total, 0);
  const { versao: _v, sinc: _s, origem: _o, apagado_em: _a, ...limpo } = os;
  const tecnico = os.tecnico_id ? ((await tx.selectFrom("usuario").select("nome").where("tenant_id", "=", tenantId).where("id", "=", os.tecnico_id).executeTakeFirst())?.nome ?? null) : null;
  return { ...limpo, tecnico, itens, fotos, servicos, pecas, total: servicos + pecas };
}

export function registrarOs({ a, rota, corpo, idDaRota, terminalLocal }: Contexto) {
  const carregar = async (tx: Tx, s: Sessao, id: string) => {
    const os = await tx.selectFrom("ordem_servico").select(["loja_id", "status", "tecnico_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!os) throw naoEncontrado("Ordem de serviço");
    exigirTela(s.acesso, "ordens_servico", os.loja_id);
    return { ...os, status: os.status as StatusOs };
  };
  const mudar = async (tx: Tx, s: Sessao, id: string, de: StatusOs, para: StatusOs, extra: Record<string, unknown> = {}) => {
    if (!passoValido(de, para)) throw new ErroApi(409, "passo_invalido", `A OS está "${de}" e não pode ir para "${para}".`);
    const ctl = a.controle();
    await tx.updateTable("ordem_servico").set({ status: para, ...extra, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
    // quem põe a OS em execução ou pronta é o técnico que fez o serviço (se ninguém foi marcado antes)
    if (para === "execucao" || para === "pronta") await tx.updateTable("ordem_servico").set({ tecnico_id: s.usuarioId }).where("id", "=", id).where("tecnico_id", "is", null).execute();
    await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "ordens_servico", acao: `os_${para}`, entidade: "ordem_servico", entidadeId: id, antes: { status: de }, depois: { status: para } });
  };

  rota("GET", "/v1/os", { tela: "ordens_servico" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const st = c.req.query("status");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx
        .selectFrom("ordem_servico")
        .select(["id", "numero", "status", "cliente_nome", "telefone", "equipamento", "marca_modelo", "defeito", "previsao", "momento", "aprovada_em", "entregue_em"])
        .where("tenant_id", "=", s.tenantId)
        .where("loja_id", "=", loja)
        .where("apagado_em", "is", null);
      const busca = filtroBusca(palavrasDe(c.req.query("q")), { alias: "ordem_servico", textos: ["ordem_servico.cliente_nome", "ordem_servico.equipamento", "ordem_servico.marca_modelo", "ordem_servico.defeito", "ordem_servico.telefone"], itens: { tabela: "os_item", fk: "os_id" } });
      if (busca) q = q.where(busca);
      if (st === "abertas") q = q.where("status", "not in", ["entregue", "cancelada"]);
      else if (st && (STATUS_OS as readonly string[]).includes(st)) q = q.where("status", "=", st);
      const lista = await q.orderBy("momento", "desc").limit(300).execute();
      const totais = lista.length ? await tx.selectFrom("os_item").select(["os_id", "total"]).where("tenant_id", "=", s.tenantId).where("os_id", "in", lista.map((x) => x.id)).where("apagado_em", "is", null).execute() : [];
      return lista.map((x) => ({ ...x, total: totais.filter((t) => t.os_id === x.id).reduce((t, i) => t + i.total, 0) }));
    });
    return c.json(r);
  });

  /** Abre a OS (também usada pela agenda: o atendimento vira OS). Devolve id e token do link do cliente. */
  async function criarOs(tx: Tx, s: Sessao, loja: string, e: { cliente_id?: string | undefined; cliente_nome?: string | undefined; telefone?: string | undefined; equipamento: string; marca_modelo?: string | undefined; serie?: string | undefined; defeito: string; observacoes?: string | undefined; previsao?: string | undefined; placa?: string | undefined; veiculo_ano?: string | undefined; veiculo_motor?: string | undefined; veiculo_combustivel?: string | undefined; km?: string | undefined }) {
    let nome = e.cliente_nome ?? "";
    let fone = e.telefone ?? null;
    if (e.cliente_id) {
      const cli = await tx.selectFrom("cliente").select(["nome", "telefone"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.cliente_id).executeTakeFirst();
      if (!cli) throw naoEncontrado("Cliente");
      nome = cli.nome;
      fone = fone ?? cli.telefone;
    }
    if (nome.trim().length < 2) throw new ErroApi(422, "sem_cliente", "Informe o cliente.");
    await travarSequencia(tx, "ordem_servico", s.tenantId, loja);
    const ultimo = await tx.selectFrom("ordem_servico").select((eb) => eb.fn.max("numero").as("n")).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).executeTakeFirst();
    const id = uuidv7();
    const token = randomBytes(18).toString("base64url");
    await tx
      .insertInto("ordem_servico")
      .values({
        id, tenant_id: s.tenantId, loja_id: loja, numero: Number(ultimo?.n ?? 0) + 1, status: "aberta", cliente_id: e.cliente_id ?? null, cliente_nome: nome.trim(), telefone: fone,
        equipamento: e.equipamento, marca_modelo: e.marca_modelo ?? null, serie: e.serie ?? null, defeito: e.defeito, observacoes: e.observacoes ?? null, laudo: null,
        responsavel_id: s.usuarioId, previsao: e.previsao ?? null, token, aprovada_em: null, aprovado_por: null, recusa_motivo: null, entregue_em: null, recebido_por: null,
        assinatura: null, venda_id: null, usuario_id: s.usuarioId, momento: a.agora(),
        placa: e.placa || null, veiculo_ano: e.veiculo_ano ?? null, veiculo_motor: e.veiculo_motor ?? null, veiculo_combustivel: e.veiculo_combustivel ?? null, km: e.km ?? null, ...a.controle(),
      })
      .execute();
    return { id, token };
  }

  rota("POST", "/v1/os", { tela: "ordens_servico" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja: z.uuid().optional(),
        cliente_id: z.uuid().optional(),
        cliente_nome: z.string().trim().max(120).optional(),
        telefone: z.string().trim().max(20).optional(),
        equipamento: z.string().trim().min(2, "Diga qual é o equipamento ou objeto.").max(120),
        marca_modelo: z.string().trim().max(120).optional(),
        serie: z.string().trim().max(60).optional(),
        defeito: z.string().trim().min(3, "Descreva o defeito que o cliente relatou.").max(2000),
        observacoes: z.string().trim().max(2000).optional(),
        previsao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        placa: z.string().trim().max(10).transform((x) => x.toUpperCase().replace(/[^A-Z0-9]/g, "")).optional(), veiculo_ano: z.string().trim().max(9).optional(), veiculo_motor: z.string().trim().max(40).optional(), veiculo_combustivel: z.string().trim().max(20).optional(), km: z.string().trim().max(12).optional(),
      }),
    );
    const loja = lojaDe(s, e.loja);
    const r = await a.emTenant(s.tenantId, (tx) => criarOs(tx, s, loja, e));
    await a.semTenant((tx) => tx.insertInto("os_indice").values({ id: uuidv7(), token: r.token, tenant_id: s.tenantId, os_id: r.id, criado_em: a.agora() }).execute());
    return c.json(await a.emTenant(s.tenantId, (tx) => detalheOs(tx, s.tenantId, r.id)), 201);
  });

  /** Peças e serviços para a OS: o técnico busca sem precisar da tela Produtos (o perfil Técnico não tem). */
  rota("GET", "/v1/os/catalogo", { tela: "ordens_servico" }, async (c) => {
    const s = c.get("sessao");
    const palavras = palavrasDe(c.req.query("q") ?? "");
    if (!palavras.length) return c.json([]);
    const r = await a.emTenant(s.tenantId, (tx) => {
      let q = tx.selectFrom("produto").select(["id", "descricao", "preco", "tipo"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).where("ativo", "=", 1);
      for (const p of palavras) q = q.where("busca", "like", `%${p.replace(/[%_\\]/g, "")}%`);
      return q.orderBy("descricao").limit(8).execute();
    });
    return c.json(r);
  });

  rota("GET", "/v1/os/:id", { tela: "ordens_servico" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      await carregar(tx, s, id);
      return detalheOs(tx, s.tenantId, id);
    });
    return c.json(r);
  });

  rota("PATCH", "/v1/os/:id", { tela: "ordens_servico" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ laudo: z.string().trim().max(4000).nullable().optional(), tecnico_id: z.uuid().nullable().optional(), observacoes: z.string().trim().max(2000).nullable().optional(), previsao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), telefone: z.string().trim().max(20).nullable().optional(), placa: z.string().trim().max(10).transform((x) => x.toUpperCase().replace(/[^A-Z0-9]/g, "")).nullable().optional(), veiculo_ano: z.string().trim().max(9).nullable().optional(), veiculo_motor: z.string().trim().max(40).nullable().optional(), veiculo_combustivel: z.string().trim().max(20).nullable().optional(), km: z.string().trim().max(12).nullable().optional(), }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const os = await carregar(tx, s, id);
      if (os.status === "entregue" || os.status === "cancelada") throw new ErroApi(409, "os_encerrada", "Esta OS já foi encerrada.");
      const ctl = a.controle();
      if (e.tecnico_id) {
        const u = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.tecnico_id).executeTakeFirst();
        if (!u) throw naoEncontrado("Técnico");
      }
      // quem escreve o laudo fez o serviço, se ninguém foi marcado
      const tec = e.tecnico_id === undefined && e.laudo && !os.tecnico_id ? { tecnico_id: s.usuarioId } : {};
      await tx.updateTable("ordem_servico").set({ ...e, ...tec, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      return detalheOs(tx, s.tenantId, id);
    });
    return c.json(r);
  });

  /** Serviços e peças (produtos do cadastro; preço pode ser ajustado no orçamento). */
  rota("POST", "/v1/os/:id/itens", { tela: "ordens_servico" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1).max(999_000).default(1000), preco: centavos.optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const os = await carregar(tx, s, id);
      if (!["aberta", "orcamento", "aprovada", "execucao", "recusada"].includes(os.status)) throw new ErroApi(409, "os_travada", "Não dá para mudar os itens nesta etapa.");
      const p = await tx.selectFrom("produto").select(["descricao", "unidade", "preco", "tipo"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.produto_id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Produto");
      const preco = e.preco ?? p.preco;
      await tx
        .insertInto("os_item")
        .values({ id: uuidv7(), tenant_id: s.tenantId, os_id: id, produto_id: e.produto_id, tipo: p.tipo === "servico" ? "servico" : "peca", descricao: p.descricao, unidade: p.unidade, quantidade: e.quantidade, preco_unitario: preco, total: Math.round((e.quantidade * preco) / 1000), momento: a.agora(), ...a.controle() })
        .execute();
      // mexer no orçamento aprovado volta para aprovação do cliente
      if (os.status === "aprovada" || os.status === "recusada") await tx.updateTable("ordem_servico").set({ status: "orcamento", aprovada_em: null, aprovado_por: null, atualizado_em: a.agora() }).where("id", "=", id).execute();
      return detalheOs(tx, s.tenantId, id);
    });
    return c.json(r, 201);
  });

  rota("DELETE", "/v1/os/:id/itens/:item", { tela: "ordens_servico" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const item = idDaRota(c, "item");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const os = await carregar(tx, s, id);
      if (!["aberta", "orcamento", "aprovada", "execucao", "recusada"].includes(os.status)) throw new ErroApi(409, "os_travada", "Não dá para mudar os itens nesta etapa.");
      await tx.updateTable("os_item").set({ apagado_em: a.agora(), atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", item).where("os_id", "=", id).execute();
      return detalheOs(tx, s.tenantId, id);
    });
    return c.json(r);
  });

  rota("POST", "/v1/os/:id/fotos", { tela: "ordens_servico" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ imagem: z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "Envie uma foto JPEG, PNG ou WebP.").max(900_000, "Foto grande demais.").refine(ehImagemDeVerdade, NAO_E_FOTO), legenda: z.string().trim().max(120).optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      await carregar(tx, s, id);
      const n = await tx.selectFrom("os_foto").select((eb) => eb.fn.countAll().as("n")).where("tenant_id", "=", s.tenantId).where("os_id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (Number(n?.n ?? 0) >= 8) throw new ErroApi(422, "muitas_fotos", "Até 8 fotos por OS.");
      await tx.insertInto("os_foto").values({ id: uuidv7(), tenant_id: s.tenantId, os_id: id, imagem: e.imagem, legenda: e.legenda ?? null, tipo: null, lat: null, lng: null, momento: a.agora(), ...a.controle() }).execute();
      return detalheOs(tx, s.tenantId, id);
    });
    return c.json(r, 201);
  });

  /** Avança a OS (orçamento, execução, pronta, cancelada...). */
  rota("POST", "/v1/os/:id/status", { tela: "ordens_servico" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ status: z.enum(STATUS_OS), motivo: z.string().trim().max(300).optional() }));
    if (e.status === "entregue") throw new ErroApi(422, "use_entregar", "Para entregar, use a entrega (com o pagamento e a assinatura).");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const os = await carregar(tx, s, id);
      if (e.status === "orcamento") {
        const n = await tx.selectFrom("os_item").select("id").where("tenant_id", "=", s.tenantId).where("os_id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
        if (!n) throw new ErroApi(422, "orcamento_vazio", "Coloque pelo menos um serviço ou peça no orçamento.");
      }
      const extra = e.status === "aprovada" ? { aprovada_em: a.agora(), aprovado_por: "balcão" } : e.status === "recusada" ? { recusa_motivo: e.motivo ?? null } : {};
      await mudar(tx, s, id, os.status, e.status, extra);
      return detalheOs(tx, s.tenantId, id);
    });
    return c.json(r);
  });

  /** Entrega: o cliente assina, paga e a OS vira venda (serviço em NFS-e, peças em NFC-e/NF-e pelo fluxo da venda). */
  rota("POST", "/v1/os/:id/entregar", { tela: "ordens_servico" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(
      c,
      z.object({
        recebido_por: z.string().trim().min(2, "Quem está retirando?").max(120),
        assinatura: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/, "Falta a assinatura.").max(400_000).refine(ehImagemDeVerdade, NAO_E_FOTO),
        pagamentos: z.array(z.object({ forma: z.enum(FORMAS), valor: centavos.min(1), detalhe: z.string().max(100).optional() })).max(10).default([]),
      }),
    );
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const os = await carregar(tx, s, id);
      if (os.status !== "pronta") throw new ErroApi(409, "os_nao_pronta", "Só OS pronta pode ser entregue.");
      const d = (await detalheOs(tx, s.tenantId, id, false))!;
      let vendaId: string | null = null;
      if (d.itens.length) {
        if (!e.pagamentos.length) throw new ErroApi(422, "sem_pagamento", "Informe como o cliente pagou.");
        const prods = await tx.selectFrom("produto").select(["id", "codigo", "controla_estoque"]).where("tenant_id", "=", s.tenantId).where("id", "in", [...new Set(d.itens.map((i) => i.produto_id))]).execute();
        const itens: (ItemEntrada & { produto: { id: string; codigo: string; descricao: string; unidade: string; controla_estoque: number } })[] = d.itens.map((i) => {
          const p = prods.find((x) => x.id === i.produto_id);
          return { produto: { id: i.produto_id, codigo: p?.codigo ?? "", descricao: i.descricao, unidade: i.unidade, controla_estoque: p?.controla_estoque ?? 0 }, precoUnitario: i.preco_unitario, quantidade: i.quantidade, desconto: 0 };
        });
        const terminal = terminalLocal();
        const sessao = await sessaoAberta(tx, s.tenantId, s.usuarioId, os.loja_id, terminal);
        if (!sessao && e.pagamentos.some((x) => x.forma === "dinheiro")) throw new ErroApi(409, "caixa_fechado", "Para receber em dinheiro, abra o caixa.");
        vendaId = uuidv7();
        await gravarVenda(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, loja: os.loja_id, terminal, sessaoId: sessao?.id ?? null, id: vendaId, itens, desconto: 0, pagamentos: e.pagamentos, clienteId: d.cliente_id, cpfNota: null });
      }
      await mudar(tx, s, id, "pronta", "entregue", { entregue_em: a.agora(), recebido_por: e.recebido_por, assinatura: e.assinatura, venda_id: vendaId });
      return { ...(await detalheOs(tx, s.tenantId, id, false)), venda_id: vendaId };
    });
    return c.json(r, 201);
  });

  // ================= link de aprovação do orçamento (cliente, sem login) =================
  async function osDoToken(token: string) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw naoEncontrado("Orçamento");
    const ix = await a.semTenant((tx) => tx.selectFrom("os_indice").select(["tenant_id", "os_id"]).where("token", "=", token).executeTakeFirst());
    if (!ix) throw naoEncontrado("Orçamento");
    return ix;
  }

  rota("GET", "/v1/publico/os/:token", { publica: true }, async (c) => {
    const ix = await osDoToken(c.req.param("token") ?? "");
    const r = await a.emTenant(ix.tenant_id, async (tx) => {
      const d = await detalheOs(tx, ix.tenant_id, ix.os_id, false);
      if (!d) throw naoEncontrado("Orçamento");
      const loja = await tx.selectFrom("loja").select(["nome", "telefone"]).where("id", "=", d.loja_id).executeTakeFirst();
      return {
        loja: loja?.nome ?? "", telefone_loja: loja?.telefone ?? null, numero: d.numero, status: d.status, cliente: d.cliente_nome, equipamento: d.equipamento, marca_modelo: d.marca_modelo,
        defeito: d.defeito, laudo: d.laudo, previsao: d.previsao, itens: d.itens.map((i) => ({ descricao: i.descricao, tipo: i.tipo, quantidade: i.quantidade, total: i.total })),
        servicos: d.servicos, pecas: d.pecas, total: d.total, aprovada_em: d.aprovada_em,
      };
    });
    return c.json(r);
  });

  rota("POST", "/v1/publico/os/:token/resposta", { publica: true }, async (c) => {
    const ix = await osDoToken(c.req.param("token") ?? "");
    const e = await corpo(c, z.object({ aprovado: z.boolean(), nome: z.string().trim().min(2, "Digite o seu nome.").max(80), motivo: z.string().trim().max(300).optional() }));
    await a.emTenant(ix.tenant_id, async (tx) => {
      const os = await tx.selectFrom("ordem_servico").select("status").where("id", "=", ix.os_id).executeTakeFirstOrThrow();
      if (os.status !== "orcamento") throw new ErroApi(409, "fora_de_hora", "Este orçamento não está esperando resposta.");
      const ctl = a.controle();
      await tx
        .updateTable("ordem_servico")
        .set({ status: e.aprovado ? "aprovada" : "recusada", ...(e.aprovado ? { aprovada_em: a.agora(), aprovado_por: e.nome } : { recusa_motivo: e.motivo ?? null, aprovado_por: e.nome }), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("id", "=", ix.os_id)
        .execute();
      await auditar(a, tx, { tenantId: ix.tenant_id, usuarioId: null, acao: e.aprovado ? "os_aprovada_cliente" : "os_recusada_cliente", entidade: "ordem_servico", entidadeId: ix.os_id, depois: { nome: e.nome } });
    });
    return c.json({ ok: true, status: e.aprovado ? "aprovada" : "recusada" });
  });

  /** Abre a OS fora da rota (agenda): grava e registra o link público. */
  async function abrirOs(s: Sessao, loja: string, e: Parameters<typeof criarOs>[3]): Promise<string> {
    const r = await a.emTenant(s.tenantId, (tx) => criarOs(tx, s, loja, e));
    await a.semTenant((tx) => tx.insertInto("os_indice").values({ id: uuidv7(), token: r.token, tenant_id: s.tenantId, os_id: r.id, criado_em: a.agora() }).execute());
    return r.id;
  }
  return { abrirOs };
}
