/**
 * Painel interno do Gesthor (spec 80): caixai-painel.rangeltech.net. Só os sócios (login de admin da Rangel Tech,
 * RT_ADMIN_USUARIO / RT_ADMIN_SENHA). Raio-x de cada cliente: plano, cobrança, quanto rende e já rendeu, lojas,
 * usuários, maquininhas, segmento pelo uso, movimento do negócio dele, máquina própria ou nuvem; e as máquinas com custo.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { CobrancaSmartPos } from "../servicos/smartposCobranca.js";
import { PLANOS, SERVIDOR_EXCLUSIVO, type PlanoId } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi } from "../erros.js";
import { imagemMaisNova } from "../servicos/exclusivo.js";

const DIA = 86_400_000;
/** Custo estimado da máquina por produto da Contabo (R$/mês); conferir na fatura. V153 medido (R$ 33). */
export const CUSTO_PRODUTO_CONTABO: Record<string, number> = { V153: 33, V154: 55, V155: 95, V156: 160 };
const PRECO_SMARTPOS = 45;
const CUSTO_SMARTPOS = 30;

export interface OpcoesPainel {
  usuario: string;
  senha: string;
  segredo?: string;
  artefatos?: string | null;
  /** máquinas da casa (VPS central, VPS do SaaS) com custo mensal */
  maquinasCasa?: { nome: string; papel: string; custo: number }[];
  produtoPorPlano?: Partial<Record<PlanoId, string>>;
}

const mensal = (plano: string, periodo: string) => {
  const p = PLANOS.find((x) => x.id === plano);
  if (!p || periodo === "cortesia") return 0;
  return (periodo === "anual" ? p.anual / 12 : p.mensal) / 100;
};

/** Segmento pelo uso: o que a empresa realmente movimenta. */
async function segmentoDe(tx: Tx, t: string): Promise<string> {
  const tem = async (tabela: string) => !!(await (tx as unknown as { selectFrom: (x: string) => any }).selectFrom(tabela).select("tenant_id").where("tenant_id", "=", t).limit(1).executeTakeFirst());
  if (await tem("veiculo")) return "Revenda de veículos";
  if (await tem("produto_farmacia")) return "Farmácia";
  if (await tem("comanda")) return "Restaurante e food";
  if (await tem("ordem_servico")) return "Oficina e assistência";
  if (await tem("ficha_cliente")) return "Clínica e salão";
  if (await tem("recorrencia")) return "Academia e assinaturas";
  if (await tem("pedido")) return "Distribuidora e atacado";
  if (await tem("agendamento")) return "Serviços com agenda";
  return "Varejo";
}

export function registrarPainel({ a, rota, corpo }: Contexto, o: OpcoesPainel | null, cobSmart: CobrancaSmartPos | null = null) {
  const segredo = o?.segredo || randomBytes(32).toString("hex");
  const assinar = (exp: number) => `${exp}.${createHmac("sha256", segredo).update(String(exp)).digest("hex")}`;
  const valido = (tk: string | undefined) => {
    const m = /^Painel (\d+)\.([0-9a-f]{64})$/.exec(tk ?? "");
    if (!m || Number(m[1]) < a.agora()) return false;
    const esperado = Buffer.from(assinar(Number(m[1])).split(".")[1]!, "hex");
    return timingSafeEqual(esperado, Buffer.from(m[2]!, "hex"));
  };
  const exigir = (c: { req: { header: (k: string) => string | undefined } }) => {
    if (!o) throw new ErroApi(503, "painel_desligado", "O painel não está configurado neste servidor.");
    if (!valido(c.req.header("authorization"))) throw new ErroApi(401, "nao_autenticado", "Entre no painel.");
  };
  const igual = (x: string, y: string) => {
    const bx = Buffer.from(x), by = Buffer.from(y);
    return bx.length === by.length && timingSafeEqual(bx, by);
  };

  rota("POST", "/v1/painel/entrar", { publica: true }, async (c) => {
    if (!o || !o.usuario || !o.senha) throw new ErroApi(503, "painel_desligado", "O painel não está configurado neste servidor.");
    const e = await corpo(c, z.object({ usuario: z.string().max(120), senha: z.string().max(200) }));
    if (!igual(e.usuario, o.usuario) || !igual(e.senha, o.senha)) throw new ErroApi(401, "login_invalido", "Usuário ou senha incorretos.");
    return c.json({ token: assinar(a.agora() + 12 * 3600_000) });
  });

  /** Uma linha por empresa, com tudo que interessa para a decisão. */
  async function clientes() {
    const agora = a.agora();
    const tenants = await a.semTenant((tx) => tx.selectFrom("tenant").select(["id", "nome", "documento", "plano", "ativo", "demonstracao", "criado_em", "encerrada_em", "dados_excluidos_em"]).execute());
    const cancelamentos = await a.semTenant((tx) => tx.selectFrom("cancelamento").select(["tenant_id", "tipo", "motivo", "detalhe", "momento"]).orderBy("momento", "desc").execute());
    const ass = await a.semTenant((tx) => tx.selectFrom("assinatura").selectAll().orderBy("atualizado_em", "desc").execute());
    const exc = await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").selectAll().where("status", "!=", "cancelado").execute());
    const linhas = [];
    // com a cobrança da Smart POS ligada, conta o que está pago na Cakto (e não só o que está pareado)
    const pagasSp = cobSmart?.ligada ? await cobSmart.pagasPorEmpresa() : null;
    for (const t of tenants) {
      const as = ass.find((x) => x.tenant_id === t.id) ?? null;
      const d = await a.emTenant(t.id, async (tx) => {
        const lojas = (await tx.selectFrom("loja").select("id").where("tenant_id", "=", t.id).where("apagado_em", "is", null).execute()).length;
        const usuarios = (await tx.selectFrom("usuario").select("id").where("tenant_id", "=", t.id).where("apagado_em", "is", null).where("ativo", "=", 1).execute()).length;
        const dono = await tx.selectFrom("usuario").select(["nome", "email"]).where("tenant_id", "=", t.id).where("dono", "=", 1).executeTakeFirst();
        const maqs = await tx.selectFrom("maquininha").select("point_id").where("tenant_id", "=", t.id).where("apagado_em", "is", null).execute();
        const vendas = await tx.selectFrom("venda").select(["total", "momento"]).where("tenant_id", "=", t.id).where("status", "=", "concluida").where("momento", ">=", agora - 30 * DIA).execute();
        const ultima = await tx.selectFrom("venda").select("momento").where("tenant_id", "=", t.id).orderBy("momento", "desc").limit(1).executeTakeFirst();
        return { lojas, usuarios, dono, maqs, vendas, ultima: ultima?.momento ?? null, segmento: await segmentoDe(tx, t.id) };
      });
      const exclusivo = exc.find((x) => as && x.email === as.email) ?? null;
      const plano = as?.plano ?? t.plano ?? "sem plano";
      const smartpos = pagasSp ? (pagasSp.get(t.id) ?? 0) : d.maqs.filter((m) => m.point_id.startsWith("ctef_")).length;
      const valorMes = as && ["ativa", "recusada"].includes(as.status) ? mensal(plano, as.periodo) + (exclusivo ? (SERVIDOR_EXCLUSIVO[plano as PlanoId]?.mensal ?? 0) / 100 : 0) + smartpos * PRECO_SMARTPOS : 0;
      const meses = as ? Math.max(0, Math.floor((Math.min(agora, as.valido_ate ?? agora) - as.criado_em) / (30 * DIA))) : 0;
      const totalVendas = d.vendas.reduce((s, v) => s + v.total, 0) / 100;
      linhas.push({
        id: t.id, empresa: t.nome, documento: t.documento, dono: d.dono?.nome ?? null, email: d.dono?.email ?? as?.email ?? null,
        demonstracao: t.demonstracao === 1, ativo: t.ativo === 1, criado_em: t.criado_em,
        encerrada_em: t.encerrada_em ?? null, dados_excluidos_em: t.dados_excluidos_em ?? null,
        cancelamento: cancelamentos.find((x) => x.tenant_id === t.id) ?? null,
        plano, periodo: as?.periodo ?? null, cobranca: as?.status ?? (t.demonstracao === 1 ? "demonstração" : "sem assinatura"), forma: as ? "Cakto" : null, valido_ate: as?.valido_ate ?? null,
        valor_mes: Math.round(valorMes * 100) / 100, rendeu: Math.round(valorMes * Math.max(1, meses) * 100) / 100,
        lojas: d.lojas, usuarios: d.usuarios, point: d.maqs.length - smartpos, smartpos,
        segmento: d.segmento, maquina: exclusivo ? { tipo: "própria", endereco: exclusivo.endereco, status: exclusivo.status, versao: exclusivo.versao } : { tipo: "nuvem (SaaS)", endereco: null, status: "ok", versao: null },
        vendas_30d: d.vendas.length, faturamento_30d: totalVendas, ticket_medio_30d: d.vendas.length ? Math.round((totalVendas / d.vendas.length) * 100) / 100 : 0, ultima_venda: d.ultima,
      });
    }
    return linhas;
  }

  /** Reativar uma conta encerrada (spec 81 item 25): só os sócios, com motivo. */
  rota("POST", "/v1/painel/empresas/:id/reativar", { publica: true }, async (c) => {
    exigir(c);
    const id = c.req.param("id") ?? "";
    const e = await corpo(c, z.object({ motivo: z.string().trim().min(3).max(300) }));
    const n = await a.semTenant(async (tx) => {
      const r = await tx.updateTable("tenant").set({ ativo: 1, encerrada_em: null, atualizado_em: a.agora() }).where("id", "=", id).where("encerrada_em", "is not", null).executeTakeFirst();
      await tx.updateTable("loja_online_indice").set({ ativo: 1 }).where("tenant_id", "=", id).where("novo_apelido", "is", null).execute();
      await tx.insertInto("cancelamento").values({ id: crypto.randomUUID(), tenant_id: id, tipo: "reativada", motivo: "painel", detalhe: e.motivo, usuario_id: null, momento: a.agora() }).execute();
      return Number(r.numUpdatedRows);
    });
    if (!n) throw new ErroApi(404, "nao_encontrado", "Empresa encerrada não encontrada.");
    return c.json({ ok: true });
  });

  /**
   * Excluir os dados pessoais a pedido (LGPD, spec 81 item 25): clientes e usuários anonimizados, ninguém mais entra.
   * Documentos fiscais e o movimento ficam (obrigação legal de 5 anos). Só em conta já encerrada.
   */
  rota("POST", "/v1/painel/empresas/:id/excluir-dados", { publica: true }, async (c) => {
    exigir(c);
    const id = c.req.param("id") ?? "";
    const e = await corpo(c, z.object({ confirmacao: z.literal("EXCLUIR"), pedido: z.string().trim().min(3).max(300) }));
    const t = await a.semTenant((tx) => tx.selectFrom("tenant").select(["encerrada_em"]).where("id", "=", id).executeTakeFirst());
    if (!t?.encerrada_em) throw new ErroApi(409, "nao_encerrada", "Só dá para excluir os dados de uma conta encerrada.");
    const agora = a.agora();
    await a.emTenant(id, async (tx) => {
      await tx.updateTable("cliente").set({ nome: "Cliente removido", documento: null, telefone: null, email: null, endereco_json: null, observacao: null, busca: "cliente removido", atualizado_em: agora }).where("tenant_id", "=", id).execute();
      const us = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", id).execute();
      for (const u of us) await tx.updateTable("usuario").set({ nome: "Usuário removido", email: `removido+${u.id}@caixai.invalid`, senha_hash: randomBytes(32).toString("hex"), ativo: 0, atualizado_em: agora }).where("id", "=", u.id).execute();
    });
    await a.semTenant(async (tx) => {
      await tx.deleteFrom("login_indice").where("tenant_id", "=", id).execute();
      await tx.updateTable("tenant").set({ dados_excluidos_em: agora, atualizado_em: agora }).where("id", "=", id).execute();
      await tx.insertInto("cancelamento").values({ id: crypto.randomUUID(), tenant_id: id, tipo: "dados_excluidos", motivo: "pedido_titular", detalhe: e.pedido, usuario_id: null, momento: agora }).execute();
    });
    return c.json({ ok: true, dados_excluidos_em: agora });
  });

  rota("GET", "/v1/painel/clientes", { publica: true }, async (c) => {
    exigir(c);
    return c.json(await clientes());
  });

  rota("GET", "/v1/painel/resumo", { publica: true }, async (c) => {
    exigir(c);
    const cs = await clientes();
    const pag = cs.filter((x) => !x.demonstracao && x.valor_mes > 0);
    const mrr = pag.reduce((s, x) => s + x.valor_mes, 0);
    const exc = await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").selectAll().where("status", "!=", "cancelado").execute());
    const backups = exc.length
      ? await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo_evento").select(["servidor_id", "momento"]).where("tipo", "=", "backup").where("servidor_id", "in", exc.map((s) => s.id)).execute())
      : [];
    const ultimoBackup = (id: string) => backups.filter((b) => b.servidor_id === id).reduce<number | null>((m, b) => (m === null || b.momento > m ? b.momento : m), null);
    const agora = a.agora();
    const maquinas = [
      ...(o?.maquinasCasa ?? []).map((m) => ({ ...m, endereco: null as string | null, status: "ok", versao: null as string | null, ultimo_backup: null as number | null })),
      ...exc.map((s) => {
        const prod = o?.produtoPorPlano?.[s.plano as PlanoId] ?? "V153";
        return { nome: s.nome_maquina, papel: `Servidor exclusivo de ${s.nome ?? s.email}`, custo: CUSTO_PRODUTO_CONTABO[prod] ?? 33, endereco: s.endereco, status: s.status, versao: s.versao, ultimo_backup: ultimoBackup(s.id) };
      }),
    ];
    /** O que o gestor precisa olhar hoje. */
    const alertas: { tipo: string; texto: string }[] = [];
    for (const x of cs.filter((y) => !y.demonstracao)) {
      if (x.cobranca === "recusada") alertas.push({ tipo: "cobranca", texto: `${x.empresa}: cobrança recusada no cartão. Falar com o cliente antes do acesso ser suspenso.` });
      if (x.valor_mes > 0 && (x.ultima_venda === null || agora - x.ultima_venda > 7 * DIA)) alertas.push({ tipo: "uso", texto: `${x.empresa}: paga e não vende há mais de 7 dias. Risco de cancelar: ligar e ajudar.` });
    }
    // bancos: chamadas recusadas nas últimas 24 h (spec 81 item 74), agrupadas por serviço e método
    const recusas = await a.semTenant((tx) => tx.selectFrom("banco_chamada").select(["servico", "metodo", "mensagem"]).where("ok", "=", 0).where("momento", ">=", agora - DIA).execute());
    const porMetodo = new Map<string, { n: number; ultima: string }>();
    for (const r of recusas) {
      const k = `${r.servico}/${r.metodo}`;
      porMetodo.set(k, { n: (porMetodo.get(k)?.n ?? 0) + 1, ultima: r.mensagem ?? "" });
    }
    for (const [k, v] of porMetodo) alertas.push({ tipo: "banco", texto: `Banco: ${v.n} chamada(s) recusada(s) em ${k} nas últimas 24 h. Última: ${v.ultima.slice(0, 120)}` });
    for (const s of exc) {
      const m = maquinas.find((y) => y.nome === s.nome_maquina)!;
      if (s.status !== "pronto") alertas.push({ tipo: "maquina", texto: `Máquina de ${s.nome ?? s.email}: ${s.status}${s.ultimo_erro ? ` (${s.ultimo_erro.slice(0, 120)})` : ""}.` });
      else if (m.ultimo_backup === null || agora - m.ultimo_backup > 36 * 3600_000) alertas.push({ tipo: "backup", texto: `Máquina de ${s.nome ?? s.email}: sem backup há mais de 36 horas.` });
    }
    const custo = maquinas.reduce((s, m) => s + m.custo, 0);
    const porPlano: Record<string, number> = {};
    const porSegmento: Record<string, number> = {};
    for (const x of pag) porPlano[x.plano] = (porPlano[x.plano] ?? 0) + 1;
    for (const x of cs.filter((y) => !y.demonstracao)) porSegmento[x.segmento] = (porSegmento[x.segmento] ?? 0) + 1;
    const smartpos = pag.reduce((s, x) => s + x.smartpos, 0);
    return c.json({
      clientes_pagantes: pag.length, demonstracoes: cs.filter((x) => x.demonstracao).length, total_empresas: cs.length,
      mrr: Math.round(mrr * 100) / 100, ticket_medio: pag.length ? Math.round((mrr / pag.length) * 100) / 100 : 0,
      rendeu_total: Math.round(pag.reduce((s, x) => s + x.rendeu, 0) * 100) / 100,
      smartpos, smartpos_sobra: smartpos * (PRECO_SMARTPOS - CUSTO_SMARTPOS),
      por_plano: porPlano, por_segmento: porSegmento,
      maquinas, custo_maquinas: custo, maquinas_proprias: exc.length,
      versao_central: imagemMaisNova(o?.artefatos ?? null)?.versao ?? null,
      alertas,
    });
  });
}
