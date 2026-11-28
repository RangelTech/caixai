/**
 * Régua de cobrança (pedido do Lucas, 28/11): o cliente do crediário recebe aviso automático antes do vencimento, no dia
 * e depois (padrão: 3 dias antes, no dia, 1 e 7 dias depois), por e-mail (quem tem e-mail no cadastro) e pelo WhatsApp da
 * loja (quando conectado). Uma mensagem por cliente com tudo o que está vencendo e, com conta de pagamento escolhida,
 * o link para pagar (Pix, cartão ou boleto); pago pelo link, as parcelas baixam sozinhas. Cada parcela recebe cada etapa
 * uma vez só. Roda de hora em hora entre 8h e 20h (horário de Brasília).
 */
import { hojeEm, somarDiasIso, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { emailValido, enviarEmSegundoPlano } from "../servicos/email.js";

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const data = (iso: string) => iso.split("-").reverse().join("/");

export interface ConfigRegua {
  ligada: boolean;
  dias_antes: number;
  no_dia: boolean;
  dias_depois: number[];
}
const PADRAO: ConfigRegua = { ligada: true, dias_antes: 3, no_dia: true, dias_depois: [1, 7] };

type LinkPagamento = (tenantId: string, loja: string, usuarioId: string, valor: number, descricao: string, origem: { tipo: string; id: string }, clienteId: string | null) => Promise<string | null>;

export function registrarRegua({ a, rota, corpo, correio, whatsapp, assinatura }: Contexto, linkPagamento: LinkPagamento) {
  async function config(tx: Tx, tenantId: string): Promise<ConfigRegua & { id: string | null }> {
    const r = await tx.selectFrom("regua_config").selectAll().where("tenant_id", "=", tenantId).executeTakeFirst();
    if (!r) return { ...PADRAO, id: null };
    return { id: r.id, ligada: r.ligada === 1, dias_antes: r.dias_antes, no_dia: r.no_dia === 1, dias_depois: r.dias_depois.split(",").map(Number).filter((n) => n > 0) };
  }

  rota("GET", "/v1/regua", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const cf = await a.emTenant(s.tenantId, (tx) => config(tx, s.tenantId));
    const { id: _id, ...resto } = cf;
    return c.json(resto);
  });

  rota("PUT", "/v1/regua", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ ligada: z.boolean(), dias_antes: z.number().int().min(0).max(15), no_dia: z.boolean(), dias_depois: z.array(z.number().int().min(1).max(60)).max(5) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await config(tx, s.tenantId);
      const dados = { ligada: e.ligada ? 1 : 0, dias_antes: e.dias_antes, no_dia: e.no_dia ? 1 : 0, dias_depois: [...new Set(e.dias_depois)].sort((x, y) => x - y).join(","), atualizado_em: a.agora() };
      if (ja.id) await tx.updateTable("regua_config").set(dados).where("id", "=", ja.id).execute();
      else await tx.insertInto("regua_config").values({ id: uuidv7(), tenant_id: s.tenantId, ...dados, criado_em: a.agora() }).execute();
    });
    return c.json({ ok: true });
  });

  /** Etapa da régua para um vencimento (null = hoje não é dia de avisar). */
  const etapaDe = (cf: ConfigRegua, hoje: string, venc: string): string | null => {
    if (cf.dias_antes > 0 && somarDiasIso(hoje, cf.dias_antes) === venc) return `antes${cf.dias_antes}`;
    if (cf.no_dia && venc === hoje) return "dia";
    for (const d of cf.dias_depois) if (somarDiasIso(venc, d) === hoje) return `depois${d}`;
    return null;
  };

  /** Passa a régua de todas as empresas. Devolve quantos clientes foram avisados. */
  async function executar(): Promise<number> {
    const agora = a.agora();
    const hoje = hojeEm("America/Sao_Paulo", agora);
    // empresas com parcela aberta vencendo entre 60 dias atrás e 15 dias à frente
    const tenants = (
      await a.semTenant((tx) =>
        tx
          .selectFrom("titulo_receber")
          .select("tenant_id")
          .distinct()
          .where("apagado_em", "is", null)
          .where("status", "not in", ["pago", "cancelado"])
          .where("vencimento", ">=", somarDiasIso(hoje, -60))
          .where("vencimento", "<=", somarDiasIso(hoje, 15))
          .execute(),
      )
    ).map((x) => x.tenant_id);
    let avisados = 0;
    for (const tenantId of tenants) {
      if (assinatura.ligado && !(await assinatura.situacao(tenantId)).liberado) continue;
      const lote = await a.emTenant(tenantId, async (tx) => {
        const cf = await config(tx, tenantId);
        if (!cf.ligada) return [];
        const tits = await tx
          .selectFrom("titulo_receber")
          .select(["id", "loja_id", "cliente_id", "parcela", "parcelas", "vencimento", "valor"])
          .where("tenant_id", "=", tenantId)
          .where("apagado_em", "is", null)
          .where("status", "not in", ["pago", "cancelado"])
          .execute();
        if (!tits.length) return [];
        const pagos = await tx.selectFrom("baixa").select(["titulo_id", sql<string>`coalesce(sum(valor), 0)`.as("v")]).where("tenant_id", "=", tenantId).where("titulo_id", "in", tits.map((t) => t.id)).groupBy("titulo_id").execute();
        const pago = new Map(pagos.map((p) => [p.titulo_id, Number(p.v)]));
        const ja = new Set((await tx.selectFrom("regua_aviso").select(["titulo_id", "etapa"]).where("tenant_id", "=", tenantId).where("titulo_id", "in", tits.map((t) => t.id)).execute()).map((x) => `${x.titulo_id}:${x.etapa}`));
        const porCliente = new Map<string, { loja: string; itens: { id: string; etapa: string; parcela: number; parcelas: number; vencimento: string; saldo: number }[] }>();
        for (const t of tits) {
          const saldo = Math.max(t.valor - (pago.get(t.id) ?? 0), 0);
          const etapa = saldo > 0 ? etapaDe(cf, hoje, t.vencimento) : null;
          if (!etapa || ja.has(`${t.id}:${etapa}`)) continue;
          const g = porCliente.get(t.cliente_id) ?? { loja: t.loja_id, itens: [] };
          g.itens.push({ id: t.id, etapa, parcela: t.parcela, parcelas: t.parcelas, vencimento: t.vencimento, saldo });
          porCliente.set(t.cliente_id, g);
        }
        const out = [];
        for (const [clienteId, g] of porCliente) {
          const cl = await tx.selectFrom("cliente").select(["nome", "email", "telefone"]).where("tenant_id", "=", tenantId).where("id", "=", clienteId).executeTakeFirst();
          const lj = await tx.selectFrom("loja").select("nome").where("tenant_id", "=", tenantId).where("id", "=", g.loja).executeTakeFirst();
          const dono = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", tenantId).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirst();
          if (!cl || !dono) continue;
          out.push({ clienteId, cliente: cl, loja: g.loja, nomeLoja: lj?.nome ?? "Sua loja", dono: dono.id, itens: g.itens });
        }
        return out;
      });
      for (const g of lote) {
        const total = g.itens.reduce((x, i) => x + i.saldo, 0);
        const vencido = g.itens.some((i) => i.etapa.startsWith("depois"));
        const hojeVence = g.itens.some((i) => i.etapa === "dia");
        // link de pagamento (só com conta escolhida; sem conta, o aviso vai sem link e a loja recebe do jeito dela)
        const link = await linkPagamento(tenantId, g.loja, g.dono, total, `Parcelas de ${g.cliente.nome}`.slice(0, 200), { tipo: "titulo", id: g.itens[0]!.id }, g.clienteId).catch(() => null);
        const titulo = vencido ? "Parcela em atraso" : hojeVence ? "Sua parcela vence hoje" : "Lembrete de vencimento";
        const linhas = [
          `Olá, ${g.cliente.nome.split(" ")[0]}!`,
          vencido ? `Consta em aberto no seu crediário em ${g.nomeLoja}:` : `Seu crediário em ${g.nomeLoja}:`,
          ...g.itens.map((i) => `Parcela ${i.parcela}/${i.parcelas}: ${brl(i.saldo)}, vencimento ${data(i.vencimento)}.`),
          `Total: ${brl(total)}.`,
          ...(link ? ["Dá para pagar agora pelo link, com Pix, cartão ou boleto."] : ["Para pagar, fale com a loja."]),
        ];
        let canais = 0;
        if (emailValido(g.cliente.email)) {
          enviarEmSegundoPlano(correio, { para: g.cliente.email!.trim(), loja: g.nomeLoja, assunto: `${titulo} - ${g.nomeLoja}`, titulo, linhas, ...(link ? { botao: { texto: "Pagar agora", url: link } } : {}) });
          if (correio) canais++;
        }
        const foiWhats = await whatsapp.avisar(tenantId, g.clienteId, g.cliente.telefone, [titulo, ...linhas.slice(1), ...(link ? [link] : [])].join("\n")).catch(() => false);
        if (foiWhats) canais++;
        // registra a etapa mesmo sem canal: não fica tentando de hora em hora para quem não tem e-mail nem WhatsApp
        await a.emTenant(tenantId, async (tx) => {
          for (const i of g.itens) await tx.insertInto("regua_aviso").values({ id: uuidv7(), tenant_id: tenantId, titulo_id: i.id, etapa: i.etapa, canais, momento: agora }).execute();
        });
        if (canais) avisados++;
      }
    }
    return avisados;
  }

  return { executar };
}
