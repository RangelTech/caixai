/**
 * Tela Início: o resumo de hoje e, para o dono, os primeiros passos (o que já está pronto e o que falta configurar).
 * Cada passo é uma consulta barata; o que o perfil da pessoa não vê não aparece.
 */
import { checklistMontagem, hojeEm, MODULOS_RAMO, podeAcessar, RAMOS_ONBOARDING, tutoriaisDoRamo, usoSugerido, type RamoOnboarding, type Tela, type UsoModulo } from "@caixai/core";
import type { Tx } from "@caixai/db";
import type { Contexto } from "../contexto.js";

interface Passo {
  id: string;
  titulo: string;
  ajuda: string;
  caminho: string;
  feito: boolean;
}

const conta = async (q: Promise<{ n: number | string | bigint } | undefined>) => Number((await q)?.n ?? 0);

export function registrarInicio({ a, rota }: Contexto) {
  rota("GET", "/v1/inicio", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const loja = s.acesso.lojas[0] ?? null;
    const pode = (t: Tela) => !!loja && podeAcessar(s.acesso, t, loja);
    const dia = hojeEm("America/Sao_Paulo", a.agora());
    const inicioDia = Date.parse(`${dia}T03:00:00Z`);
    // índice global: fora da transação da empresa (no SQLite não se abre uma dentro da outra)
    const delivery = s.acesso.dono ? await a.semTenant((t2) => t2.selectFrom("delivery_link").select("id").where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).executeTakeFirst()) : undefined;
    const r = await a.emTenant(s.tenantId, async (tx: Tx) => {
      const n = (t: "produto" | "venda" | "impressora" | "mesa" | "terminal" | "canal" | "entregador" | "usuario") =>
        conta(tx.selectFrom(t).select((eb) => eb.fn.countAll<number>().as("n")).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).executeTakeFirst());
      let hoje: { vendas: number; total: number; ticket: number } | null = null;
      if (pode("vendas") && loja) {
        const v = await tx.selectFrom("venda").select(["total"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "concluida").where("momento", ">=", inicioDia).execute();
        const total = v.reduce((x, y) => x + y.total, 0);
        hoje = { vendas: v.length, total, ticket: v.length ? Math.round(total / v.length) : 0 };
      }
      if (!s.acesso.dono) return { hoje, passos: [] as Passo[] };
      const pag = await tx.selectFrom("config_pagamento").select(["token_cifrado"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).executeTakeFirst();
      const fiscal = await tx.selectFrom("config_fiscal").select(["certificado_cifrado"]).where("tenant_id", "=", s.tenantId).executeTakeFirst();
      const loja0 = loja ? await tx.selectFrom("loja").select(["cnpj", "endereco_json"]).where("id", "=", loja).executeTakeFirst() : undefined;
      const passos: Passo[] = [
        { id: "empresa", titulo: "Dados da loja", ajuda: "CNPJ e endereço aparecem no cupom e nas notas.", caminho: "/empresa", feito: !!loja0?.cnpj && !!loja0.endereco_json },
        { id: "produtos", titulo: "Cadastrar os produtos", ajuda: "Código, preço e estoque. Dá para trazer da nota do fornecedor.", caminho: "/produtos", feito: (await n("produto")) > 0 },
        { id: "computador", titulo: "Instalar o Gesthor no computador do caixa", ajuda: "Vende sem internet e imprime o cupom.", caminho: "/aparelhos", feito: (await n("terminal")) > 0 },
        { id: "impressora", titulo: "Ligar a impressora do cupom", ajuda: "Rede, USB ou serial.", caminho: "/perifericos", feito: (await n("impressora")) > 0 },
        { id: "venda", titulo: "Fazer a primeira venda", ajuda: "Abra o caixa e venda pelo teclado.", caminho: "/pdv", feito: (await n("venda")) > 0 },
        { id: "equipe", titulo: "Cadastrar a equipe", ajuda: "Cada pessoa com o seu usuário e só as telas dela.", caminho: "/usuarios", feito: (await n("usuario")) > 1 },
        { id: "pagamentos", titulo: "Receber Pix e cartão pelo Mercado Pago", ajuda: "Pix na tela do caixa e maquininha integrada.", caminho: "/pagamentos", feito: !!pag?.token_cifrado },
        { id: "fiscal", titulo: "Emitir nota fiscal", ajuda: "Certificado digital e dados fiscais.", caminho: "/notas/config", feito: !!fiscal?.certificado_cifrado },
        ...(pode("mesas_comandas") ? [{ id: "mesas", titulo: "Mesas e QR Code", ajuda: "O cliente pede pelo celular na mesa.", caminho: "/mesas", feito: (await n("mesa")) > 0 }] : []),
        ...(pode("delivery") ? [{ id: "delivery", titulo: "Delivery com cardápio online", ajuda: "Entregadores, bairros e o link para o cliente pedir.", caminho: "/delivery", feito: !!delivery || (await n("entregador")) > 0 }] : []),
        ...(pode("canais") ? [{ id: "canais", titulo: "WhatsApp e Instagram", ajuda: "As conversas no Gesthor e a IA atendendo.", caminho: "/canais", feito: (await n("canal")) > 0 }] : []),
      ];
      return { hoje, passos };
    });
    return c.json(r);
  });

  // spec 94 §6: "Montar com o Sócio" (checklist do básico, feito/não feito lido dos dados) e os tutoriais do ramo
  rota("GET", "/v1/montagem", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const t = await a.semTenant((tx) => tx.selectFrom("tenant").select(["ramo", "respostas_onboarding", "logo_id"]).where("id", "=", s.tenantId).executeTakeFirst());
    const ramo: RamoOnboarding = (RAMOS_ONBOARDING as readonly string[]).includes(t?.ramo ?? "") ? (t!.ramo as RamoOnboarding) : "outro";
    const respostas = (t?.respostas_onboarding ? JSON.parse(t.respostas_onboarding) : {}) as Record<string, unknown>;
    const usos = { ...usoSugerido(ramo, Object.fromEntries(Object.entries(respostas).filter(([, v]) => typeof v === "boolean")) as Record<string, boolean>), ...((respostas.modulos as Record<string, UsoModulo> | undefined) ?? {}) };
    const sinais = await a.emTenant(s.tenantId, async (tx: Tx) => {
      const n = (tb: "produto" | "venda" | "mesa" | "ordem_servico" | "esc_turma" | "agenda_profissional") =>
        conta(tx.selectFrom(tb).select((eb) => eb.fn.countAll<number>().as("n")).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).executeTakeFirst());
      const pix = await tx.selectFrom("pix_config").select("chave").where("tenant_id", "=", s.tenantId).where("chave", "is not", null).executeTakeFirst();
      const loja = await tx.selectFrom("loja_online").select("publicada_em").where("tenant_id", "=", s.tenantId).where("ativa", "=", 1).executeTakeFirst();
      const wa = await tx.selectFrom("canal").select("id").where("tenant_id", "=", s.tenantId).where("provedor", "=", "whatsapp").where("estado", "=", "connected").where("apagado_em", "is", null).executeTakeFirst();
      return { produtos: await n("produto"), pix: !!pix?.chave, logo: !!t?.logo_id, loja_online: !!loja, whatsapp: !!wa, mesas: await n("mesa"), agenda: (await n("agenda_profissional")) > 0, turmas: await n("esc_turma"), vendas: await n("venda"), os: await n("ordem_servico") };
    });
    const itens = checklistMontagem(ramo, usos, sinais);
    return c.json({ ramo, modulos: MODULOS_RAMO[ramo].map((m) => ({ ...m, uso: m.essencial ? "dia_a_dia" : usos[m.id] ?? "experimentar" })), itens, feitos: itens.filter((i) => i.feito).length, tutoriais: tutoriaisDoRamo(ramo) });
  });
}
