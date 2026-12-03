/**
 * Painel interno do Caixaí (spec 80): caixai-painel.rangeltech.net. Só os sócios (login de admin da Rangel Tech,
 * RT_ADMIN_USUARIO / RT_ADMIN_SENHA). Raio-x de cada cliente: plano, cobrança, quanto rende e já rendeu, lojas,
 * usuários, maquininhas, segmento pelo uso, movimento do negócio dele, máquina própria ou nuvem; e as máquinas com custo.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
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
  if (!p) return 0;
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

export function registrarPainel({ a, rota, corpo }: Contexto, o: OpcoesPainel | null) {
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
    const tenants = await a.semTenant((tx) => tx.selectFrom("tenant").select(["id", "nome", "documento", "plano", "ativo", "demonstracao", "criado_em"]).execute());
    const ass = await a.semTenant((tx) => tx.selectFrom("assinatura").selectAll().orderBy("atualizado_em", "desc").execute());
    const exc = await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").selectAll().where("status", "!=", "cancelado").execute());
    const linhas = [];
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
      const smartpos = d.maqs.filter((m) => m.point_id.startsWith("ctef_")).length;
      const valorMes = as && ["ativa", "recusada"].includes(as.status) ? mensal(plano, as.periodo) + (exclusivo ? (SERVIDOR_EXCLUSIVO[plano as PlanoId]?.mensal ?? 0) / 100 : 0) + smartpos * PRECO_SMARTPOS : 0;
      const meses = as ? Math.max(0, Math.floor((Math.min(agora, as.valido_ate ?? agora) - as.criado_em) / (30 * DIA))) : 0;
      const totalVendas = d.vendas.reduce((s, v) => s + v.total, 0) / 100;
      linhas.push({
        id: t.id, empresa: t.nome, documento: t.documento, dono: d.dono?.nome ?? null, email: d.dono?.email ?? as?.email ?? null,
        demonstracao: t.demonstracao === 1, ativo: t.ativo === 1, criado_em: t.criado_em,
        plano, periodo: as?.periodo ?? null, cobranca: as?.status ?? (t.demonstracao === 1 ? "demonstração" : "sem assinatura"), forma: as ? "Cakto" : null, valido_ate: as?.valido_ate ?? null,
        valor_mes: Math.round(valorMes * 100) / 100, rendeu: Math.round(valorMes * Math.max(1, meses) * 100) / 100,
        lojas: d.lojas, usuarios: d.usuarios, point: d.maqs.length - smartpos, smartpos,
        segmento: d.segmento, maquina: exclusivo ? { tipo: "própria", endereco: exclusivo.endereco, status: exclusivo.status, versao: exclusivo.versao } : { tipo: "nuvem (SaaS)", endereco: null, status: "ok", versao: null },
        vendas_30d: d.vendas.length, faturamento_30d: totalVendas, ticket_medio_30d: d.vendas.length ? Math.round((totalVendas / d.vendas.length) * 100) / 100 : 0, ultima_venda: d.ultima,
      });
    }
    return linhas;
  }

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
    const maquinas = [
      ...(o?.maquinasCasa ?? []).map((m) => ({ ...m, endereco: null as string | null, status: "ok" })),
      ...exc.map((s) => {
        const prod = o?.produtoPorPlano?.[s.plano as PlanoId] ?? "V153";
        return { nome: s.nome_maquina, papel: `Servidor exclusivo de ${s.nome ?? s.email}`, custo: CUSTO_PRODUTO_CONTABO[prod] ?? 33, endereco: s.endereco, status: s.status };
      }),
    ];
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
    });
  });
}
