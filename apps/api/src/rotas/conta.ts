/**
 * Conta da empresa (spec 81 itens 24 a 29, decisão do Lucas 03/12): baixar os dados, cancelar a assinatura e encerrar a
 * conta. Encerrar NÃO apaga nada: a empresa fica inativa, ninguém entra, os computadores param de sincronizar, a loja
 * online sai do ar e as assinaturas da Cakto são canceladas. Reativar ou excluir os dados pessoais só pelos sócios
 * (painel interno), a pedido do cliente por e-mail ou suporte.
 */
import { gerarXlsx, uuidv7 } from "@caixai/core";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi } from "../erros.js";
import { conferirSenha } from "../seguranca.js";
import { auditar } from "../servicos/empresa.js";

export const MOTIVOS_CANCELAMENTO = ["preco", "faltou_funcao", "dificil_de_usar", "fechei_a_empresa", "troquei_de_sistema", "suporte", "outro"] as const;

export interface OpcoesConta {
  /** cancela uma assinatura na Cakto (POST /public_api/subscriptions/{id}/cancel/) */
  cancelarCakto?: ((assinatura: string) => Promise<void>) | null;
  /** e-mail do suporte para os avisos (encerramento, assinatura sem id da Cakto) */
  suporte?: string;
}

export function registrarConta({ a, rota, corpo, correio }: Contexto, o: OpcoesConta = {}) {
  const soDono = (s: Sessao) => {
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono da empresa pode fazer isso.");
  };
  const avisarSuporte = (assunto: string, linhas: string[]) => {
    if (correio) void correio.enviar({ para: o.suporte ?? process.env.CAIXAI_SUPORTE_EMAIL ?? "comercial@rangeltech.net", loja: "Gesthor", assunto, titulo: assunto, linhas }).catch(() => undefined);
  };

  /** Cancela na Cakto tudo que a empresa assina (plano, lojas adicionais, maquininhas). Devolve o que não deu para cancelar pela API. */
  async function cancelarAssinaturas(tenantId: string): Promise<{ canceladas: number; manuais: string[] }> {
    const [plano, lojas, maqs] = await Promise.all([
      a.semTenant((tx) => tx.selectFrom("assinatura").select(["id", "pedido", "cakto_assinatura", "status", "plano"]).where("tenant_id", "=", tenantId).where("status", "in", ["ativa", "recusada", "teste"]).execute()),
      a.semTenant((tx) => tx.selectFrom("loja_adicional").select(["id", "pedido", "cakto_assinatura", "status"]).where("tenant_id", "=", tenantId).where("status", "in", ["ativa", "recusada"]).execute()),
      a.semTenant((tx) => tx.selectFrom("smartpos_assinatura").select(["id", "pedido", "assinatura", "status"]).where("tenant_id", "=", tenantId).where("status", "in", ["ativa", "recusada"]).execute()),
    ]);
    const todas = [...plano.map((x) => ({ id: x.cakto_assinatura, pedido: x.pedido ?? "", nome: `plano ${x.plano}` })), ...lojas.map((x) => ({ id: x.cakto_assinatura, pedido: x.pedido, nome: "loja adicional" })), ...maqs.map((x) => ({ id: x.assinatura, pedido: x.pedido, nome: "maquininha Smart POS" }))];
    let canceladas = 0;
    const manuais: string[] = [];
    for (const t of todas) {
      if (t.id && o.cancelarCakto) {
        try {
          await o.cancelarCakto(t.id);
          canceladas++;
          continue;
        } catch {
          /* cai para o manual */
        }
      }
      manuais.push(`${t.nome} (pedido ${t.pedido || "?"})`);
    }
    return { canceladas, manuais };
  }

  /** Baixar os dados da empresa numa planilha (antes de encerrar, ou quando quiser). */
  rota("GET", "/v1/empresa/exportar", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const t = s.tenantId;
    const d = await a.emTenant(t, async (tx) => ({
      clientes: await tx.selectFrom("cliente").select(["nome", "documento", "telefone", "email", "limite_credito"]).where("tenant_id", "=", t).where("apagado_em", "is", null).execute(),
      fornecedores: await tx.selectFrom("fornecedor").select(["nome", "documento", "telefone", "email"]).where("tenant_id", "=", t).where("apagado_em", "is", null).execute(),
      produtos: await tx.selectFrom("produto").select(["codigo", "descricao", "preco", "custo", "ncm", "unidade"]).where("tenant_id", "=", t).where("apagado_em", "is", null).execute(),
      vendas: await tx.selectFrom("venda").select(["numero", "momento", "total", "status"]).where("tenant_id", "=", t).orderBy("momento", "desc").limit(50000).execute(),
      receber: await tx.selectFrom("titulo_receber").select(["vencimento", "valor", "status", "parcela", "parcelas", "forma"]).where("tenant_id", "=", t).where("apagado_em", "is", null).execute(),
      pagar: await tx.selectFrom("titulo_pagar").select(["vencimento", "descricao", "valor", "status", "documento"]).where("tenant_id", "=", t).where("apagado_em", "is", null).execute(),
    }));
    const r = (v: number | null | undefined) => (v ?? 0) / 100;
    const xlsx = gerarXlsx([
      { aba: "Clientes", colunas: ["Nome", "CPF/CNPJ", "Telefone", "E-mail", "Limite (R$)"], linhas: d.clientes.map((x) => [x.nome, x.documento ?? "", x.telefone ?? "", x.email ?? "", r(x.limite_credito)]) },
      { aba: "Fornecedores", colunas: ["Nome", "CPF/CNPJ", "Telefone", "E-mail"], linhas: d.fornecedores.map((x) => [x.nome, x.documento ?? "", x.telefone ?? "", x.email ?? ""]) },
      { aba: "Produtos", colunas: ["Código", "Descrição", "Preço (R$)", "Custo (R$)", "NCM", "Unidade"], linhas: d.produtos.map((x) => [x.codigo ?? "", x.descricao, r(x.preco), r(x.custo), x.ncm ?? "", x.unidade ?? ""]) },
      { aba: "Vendas", colunas: ["Número", "Data", "Total (R$)", "Situação"], linhas: d.vendas.map((x) => [x.numero, new Date(x.momento).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }), r(x.total), x.status]) },
      { aba: "Contas a receber", colunas: ["Vencimento", "Valor (R$)", "Situação", "Parcela", "Forma"], linhas: d.receber.map((x) => [x.vencimento.split("-").reverse().join("/"), r(x.valor), x.status, `${x.parcela}/${x.parcelas}`, x.forma ?? "crediário"]) },
      { aba: "Contas a pagar", colunas: ["Vencimento", "Descrição", "Valor (R$)", "Situação", "Documento"], linhas: d.pagar.map((x) => [x.vencimento.split("-").reverse().join("/"), x.descricao, r(x.valor), x.status, x.documento ?? ""]) },
    ]);
    await a.emTenant(t, (tx) => auditar(a, tx, { tenantId: t, usuarioId: s.usuarioId, tela: "empresa_lojas", acao: "exportar_dados", entidade: "tenant", entidadeId: t, depois: null }));
    return new Response(Buffer.from(xlsx), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": 'attachment; filename="dados-da-empresa.xlsx"' } });
  });

  /** Cancelar a assinatura (spec 81 item 26): cancela na Cakto; o acesso vale até o fim do período pago. A conta continua. */
  rota("POST", "/v1/assinatura/cancelar", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const e = await corpo(c, z.object({ motivo: z.enum(MOTIVOS_CANCELAMENTO), detalhe: z.string().trim().max(500).optional() }));
    const r = await cancelarAssinaturas(s.tenantId);
    await a.semTenant((tx) => tx.insertInto("cancelamento").values({ id: uuidv7(), tenant_id: s.tenantId, tipo: "assinatura", motivo: e.motivo, detalhe: e.detalhe ?? null, usuario_id: s.usuarioId, momento: a.agora() }).execute());
    await a.emTenant(s.tenantId, (tx) => auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "empresa_lojas", acao: "cancelar_assinatura", entidade: "tenant", entidadeId: s.tenantId, depois: { motivo: e.motivo, canceladas: r.canceladas, manuais: r.manuais.length } }));
    if (r.manuais.length) avisarSuporte("Cancelar assinatura na Cakto (manual)", [`Empresa ${s.tenantId}`, "Cancelar no painel da Cakto:", ...r.manuais, `Motivo: ${e.motivo}${e.detalhe ? ` (${e.detalhe})` : ""}`]);
    return c.json({ ok: true, canceladas: r.canceladas, pendentes: r.manuais.length });
  });

  /**
   * Pedido de exclusão dos dados pessoais (LGPD art. 18, spec 89 §7.4). Não apaga nada na hora: registra o pedido e avisa
   * o suporte (e o dono, quando quem pede é funcionário). A exclusão em si continua no painel interno, depois de conferir
   * o que a lei obriga a guardar (notas fiscais 5 anos, prontuário 20 anos). Um pedido por pessoa a cada 24 h.
   */
  rota("POST", "/v1/conta/pedir-exclusao", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ detalhe: z.string().trim().max(500).optional() }));
    const t = s.tenantId;
    const agora = a.agora();
    const dados = await a.emTenant(t, async (tx) => ({
      empresa: await tx.selectFrom("tenant").select(["nome"]).where("id", "=", t).executeTakeFirstOrThrow(),
      eu: await tx.selectFrom("usuario").select(["nome", "email"]).where("tenant_id", "=", t).where("id", "=", s.usuarioId).executeTakeFirstOrThrow(),
      dono: await tx.selectFrom("usuario").select(["email"]).where("tenant_id", "=", t).where("dono", "=", 1).where("ativo", "=", 1).orderBy("criado_em").executeTakeFirst(),
    }));
    const quem = s.acesso.dono ? "dono" : "funcionario";
    const ja = await a.semTenant((tx) => tx.selectFrom("cancelamento").select("momento").where("tenant_id", "=", t).where("tipo", "=", "pedido_exclusao").where("usuario_id", "=", s.usuarioId).where("momento", ">", agora - 86_400_000).executeTakeFirst());
    if (ja) return c.json({ ok: true, repetido: true, quem });
    await a.semTenant((tx) => tx.insertInto("cancelamento").values({ id: uuidv7(), tenant_id: t, tipo: "pedido_exclusao", motivo: quem, detalhe: e.detalhe ?? null, usuario_id: s.usuarioId, momento: agora }).execute());
    await a.emTenant(t, (tx) => auditar(a, tx, { tenantId: t, usuarioId: s.usuarioId, tela: "empresa_lojas", acao: "pedir_exclusao_dados", entidade: "usuario", entidadeId: s.usuarioId, depois: { quem, ip: c.req.header("x-forwarded-for") ?? null } }));
    const linhas = [`Empresa ${dados.empresa.nome} (${t})`, `Quem pede: ${dados.eu.nome} <${dados.eu.email}> (${quem === "dono" ? "dono" : "funcionário"})`, ...(e.detalhe ? [`Detalhe: ${e.detalhe}`] : []), "Prazo da LGPD: responder em até 15 dias."];
    avisarSuporte(`Pedido de exclusão de dados: ${dados.empresa.nome}`, linhas);
    if (quem === "funcionario" && dados.dono && correio)
      void correio.enviar({ para: dados.dono.email, loja: "Gesthor", assunto: "Um funcionário pediu a exclusão dos dados dele", titulo: "Pedido de exclusão de dados", linhas: [`${dados.eu.nome} pediu a exclusão dos dados pessoais dele no Gesthor.`, "O suporte vai conferir o que a lei obriga a guardar e falar com vocês. Se a pessoa saiu da empresa, desative o usuário em Equipe."] }).catch(() => undefined);
    return c.json({ ok: true, repetido: false, quem });
  });

  /** Encerrar a conta (spec 81 item 25): confirmação forte; inativa tudo e não apaga nada. */
  rota("POST", "/v1/empresa/encerrar", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const e = await corpo(c, z.object({ confirmacao: z.string().trim().max(200), senha: z.string().max(200), motivo: z.enum(MOTIVOS_CANCELAMENTO), detalhe: z.string().trim().max(500).optional() }));
    const t = s.tenantId;
    const dados = await a.emTenant(t, async (tx) => ({
      empresa: await tx.selectFrom("tenant").select(["nome"]).where("id", "=", t).executeTakeFirstOrThrow(),
      dono: await tx.selectFrom("usuario").select(["senha_hash", "email"]).where("tenant_id", "=", t).where("id", "=", s.usuarioId).executeTakeFirstOrThrow(),
    }));
    if (e.confirmacao.toLowerCase() !== dados.empresa.nome.trim().toLowerCase()) throw new ErroApi(422, "confirmacao", "Digite o nome da empresa exatamente como aparece para confirmar.");
    if (!(await conferirSenha(e.senha, dados.dono.senha_hash))) throw new ErroApi(422, "senha", "Senha não confere.");
    const r = await cancelarAssinaturas(t);
    const agora = a.agora();
    await a.semTenant(async (tx) => {
      await tx.updateTable("tenant").set({ ativo: 0, encerrada_em: agora, atualizado_em: agora }).where("id", "=", t).execute();
      await tx.updateTable("loja_online_indice").set({ ativo: 0 }).where("tenant_id", "=", t).execute();
      await tx.insertInto("cancelamento").values({ id: uuidv7(), tenant_id: t, tipo: "conta", motivo: e.motivo, detalhe: e.detalhe ?? null, usuario_id: s.usuarioId, momento: agora }).execute();
    });
    await a.emTenant(t, async (tx) => {
      await tx.updateTable("sessao").set({ revogada_em: agora }).where("tenant_id", "=", t).where("revogada_em", "is", null).execute();
      await tx.updateTable("terminal").set({ ativo: 0, atualizado_em: agora }).where("tenant_id", "=", t).execute();
      await auditar(a, tx, { tenantId: t, usuarioId: s.usuarioId, tela: "empresa_lojas", acao: "encerrar_conta", entidade: "tenant", entidadeId: t, depois: { motivo: e.motivo, assinaturas_canceladas: r.canceladas, ip: c.req.header("x-forwarded-for") ?? null } });
    });
    avisarSuporte(`Conta encerrada: ${dados.empresa.nome}`, [`Empresa ${t} · dono ${dados.dono.email}`, `Motivo: ${e.motivo}${e.detalhe ? ` (${e.detalhe})` : ""}`, `Assinaturas canceladas pela API: ${r.canceladas}`, ...(r.manuais.length ? ["Cancelar à mão na Cakto:", ...r.manuais] : [])]);
    return c.json({ ok: true, encerrada_em: agora });
  });
}
