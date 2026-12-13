/**
 * Terceiro pacote de ferramentas do Sócio (spec 97 §1.4.3, pedido do Lucas 13/12/2026): os ramos que ainda não tinham
 * ferramenta no chat. Food (mesas e comandas), delivery, agenda, orçamento e pedido (distribuidora), faturamento e
 * imposto (teto do MEI, faixa do Simples) e recado da escola.
 * Mesmo contrato dos pacotes 1 e 2: chama a API com o token de quem pede (a permissão por tela vale igual) e toda
 * gravação vem em dois passos (sem `confirmado: true` só mostra o que vai fazer).
 */
import { randomUUID } from "node:crypto";
import type { FerramentaModelo } from "./ia.js";
import type { ChamarApi } from "./ferramentas.js";

const CONFIRMADO = { type: "boolean", description: "false = só mostrar o que vai ser feito (não grava). true = executar; use SÓ depois que o usuário disse sim ao resumo." };
const obj = (props: Record<string, unknown>, obrig: string[] = [], acao = true) => ({
  type: "object",
  properties: acao ? { ...props, confirmado: CONFIRMADO } : props,
  required: acao ? [...obrig, "confirmado"] : obrig,
  additionalProperties: false,
});
const fn = (name: string, description: string, parameters: object): FerramentaModelo => ({ type: "function", function: { name, description, parameters: parameters as Record<string, unknown> } });
const FORMA = { type: "string", enum: ["dinheiro", "pix", "cartao_debito", "cartao_credito", "crediario", "vale_refeicao", "outro"] };
const ITENS = {
  type: "array",
  items: { type: "object", properties: { produto: { type: "string", description: "Nome ou código do produto" }, quantidade: { type: "number", description: "Em unidades (ou kg)" }, obs: { type: "string", description: "Observação (sem cebola, bem passado...)" } }, required: ["produto", "quantidade"], additionalProperties: false },
};
const MESA = { type: "integer", description: "Número da mesa" };
const DIA = { type: "string", description: "AAAA-MM-DD" };

export const FERRAMENTAS_GESTAO_3: FerramentaModelo[] = [
  // ---------- food: mesas e comandas ----------
  fn("consultar_mesas", "Mapa das mesas agora: livres, ocupadas e pedindo a conta, com o total de cada uma, itens prontos para levar e quem chamou o garçom.", obj({}, [], false)),
  fn("lancar_na_mesa", "Lança itens do cardápio numa mesa (abre a comanda se a mesa estiver livre). O preço é o do cadastro; a produção recebe na hora.", obj({ mesa: MESA, itens: ITENS, pessoas: { type: "integer", description: "Quantas pessoas (só ao abrir)" } }, ["mesa", "itens"])),
  fn("fechar_conta_mesa", "Fecha a conta da mesa: total com ou sem os 10% de serviço, forma de pagamento e CPF na nota (opcional). Vira venda.", obj({ mesa: MESA, forma: FORMA, taxa_servico: { type: "boolean", description: "true = cobra os 10% (padrão)" }, cpf: { type: "string" } }, ["mesa", "forma"])),
  fn("transferir_mesa", "Passa a comanda inteira de uma mesa para outra que esteja livre.", obj({ de: MESA, para: MESA }, ["de", "para"])),
  fn("cancelar_item_mesa", "Cancela um item lançado na mesa (pelo nome do item), com o motivo.", obj({ mesa: MESA, item: { type: "string", description: "Nome do item" }, motivo: { type: "string" } }, ["mesa", "item", "motivo"])),
  // ---------- delivery ----------
  fn("consultar_delivery", "Pedidos de entrega de hoje e os que estão em andamento: número, cliente, bairro, etapa, entregador e valor.", obj({}, [], false)),
  fn("novo_delivery", "Pedido de entrega por telefone: nome, telefone, endereço, bairro, itens e como vai pagar (troco para quanto, se dinheiro).", obj({ nome: { type: "string" }, telefone: { type: "string" }, endereco: { type: "string" }, bairro: { type: "string" }, itens: ITENS, forma: { type: "string", enum: ["dinheiro", "pix", "cartao_debito", "cartao_credito", "pago"] }, troco_para: { type: "number", description: "Em reais" }, observacao: { type: "string" } }, ["nome", "endereco", "bairro", "itens"])),
  fn("andamento_delivery", "Anda com o pedido de entrega: avancar (aceitar/preparo/pronto), saiu (com o entregador), entregue (com a forma recebida) ou cancelar (com motivo).", obj({ pedido: { type: "integer", description: "Número do pedido" }, acao: { type: "string", enum: ["avancar", "saiu", "entregue", "cancelar"] }, entregador: { type: "string" }, forma: { type: "string", enum: ["dinheiro", "pix", "cartao_debito", "cartao_credito", "outro", "pago"] }, motivo: { type: "string" } }, ["pedido", "acao"])),
  // ---------- agenda ----------
  fn("remarcar_agendamento", "Remarca um horário da agenda (procura pelo nome do cliente; diga o dia atual se ele tiver mais de um).", obj({ cliente: { type: "string" }, dia_atual: DIA, novo_dia: DIA, nova_hora: { type: "string", description: "HH:MM" } }, ["cliente", "novo_dia", "nova_hora"])),
  fn("situacao_agendamento", "Muda a situação de um horário: confirmado, faltou, concluido ou cancelado (com motivo).", obj({ cliente: { type: "string" }, dia: DIA, para: { type: "string", enum: ["confirmado", "em_atendimento", "concluido", "faltou", "cancelado"] }, motivo: { type: "string" } }, ["cliente", "para"])),
  // ---------- orçamento e pedido ----------
  fn("criar_orcamento", "Faz um orçamento para o cliente com os itens do cadastro (validade em dias, padrão 7).", obj({ cliente: { type: "string" }, itens: ITENS, validade_dias: { type: "integer" }, observacao: { type: "string" } }, ["itens"])),
  fn("aprovar_orcamento", "Aprova (vira pedido) ou recusa um orçamento pelo número.", obj({ orcamento: { type: "integer" }, decisao: { type: "string", enum: ["aprovar", "recusar"] } }, ["orcamento", "decisao"])),
  fn("criar_pedido", "Lança um pedido de venda (distribuidora, encomenda): cliente, itens, se é entrega (com endereço) e a data prevista.", obj({ cliente: { type: "string" }, itens: ITENS, entrega: { type: "boolean" }, endereco: { type: "string" }, previsto_para: DIA, observacao: { type: "string" } }, ["cliente", "itens"])),
  fn("faturar_pedido", "Fatura o pedido (vira venda): à vista numa forma, ou no boleto com os prazos em dias (ex.: [15, 30]). A NF-e sai depois com emitir_nota_da_venda.", obj({ pedido: { type: "integer" }, forma: { type: "string", enum: ["dinheiro", "pix", "cartao_debito", "cartao_credito", "boleto", "outro"] }, prazos_boleto: { type: "array", items: { type: "integer" } } }, ["pedido", "forma"])),
  fn("situacao_pedido", "Muda a etapa do pedido: em_separacao, pronto, em_rota, entregue ou cancelado (com motivo).", obj({ pedido: { type: "integer" }, para: { type: "string", enum: ["aberto", "em_separacao", "pronto", "em_rota", "entregue", "cancelado"] }, motivo: { type: "string" } }, ["pedido", "para"])),
  // ---------- imposto ----------
  fn("faturamento_e_imposto", "Quanto a loja faturou no ano e nos últimos 12 meses (pelas vendas lançadas) e o que isso significa: MEI = quanto falta para o teto; Simples = faixa e alíquota efetiva estimada.", obj({ atividade: { type: "string", enum: ["comercio", "servico"], description: "Padrão: comércio" } }, [], false)),
  // ---------- Pix ----------
  fn("conferir_pix", "Confere se um Pix caiu de verdade (print que o cliente mandou): procura no banco ligado pelo código E2E do comprovante, no extrato e nos Pix do Gesthor. Diz se caiu, se é provável ou se não achou, e se o comprovante já foi usado.", obj({ e2e: { type: "string", description: "Código E2E/ID da transação (começa com E, 32 caracteres), se aparecer" }, valor: { type: "number", description: "Valor em reais" }, data: DIA, pagador: { type: "string" } }, ["valor"], false)),
  // ---------- escola ----------
  fn("recado_escola", "Manda um recado para a escola toda (aparece no app dos responsáveis e vai pelo WhatsApp).", obj({ titulo: { type: "string" }, texto: { type: "string" }, whatsapp: { type: "boolean" } }, ["titulo", "texto"])),
];
export const NOMES_GESTAO_3 = new Set(FERRAMENTAS_GESTAO_3.map((f) => f.function.name));

const r$ = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const lista = <T>(j: unknown, ...chaves: string[]): T[] => (Array.isArray(j) ? (j as T[]) : (chaves.map((k) => (j as Record<string, unknown> | null)?.[k]).find(Array.isArray) as T[] | undefined) ?? []);
const msg = (j: unknown) => String((j as { mensagem?: string } | null)?.mensagem ?? "");
const resp = (resumo: string, conteudo: unknown) => ({ resumo, conteudo: JSON.stringify(conteudo).slice(0, 12_000) });
const qtd = (u: number) => Math.round(u * 1000);
const semAcento = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const DIA_MS = 86_400_000;
const diaIso = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);

/** Simples Nacional (LC 123, anexos I e III): [teto da faixa em centavos, alíquota nominal, parcela a deduzir em centavos]. */
const ANEXOS: Record<"comercio" | "servico", [number, number, number][]> = {
  comercio: [[18_000_000, 0.04, 0], [36_000_000, 0.073, 594_000], [72_000_000, 0.095, 1_386_000], [180_000_000, 0.107, 2_250_000], [360_000_000, 0.143, 8_730_000], [480_000_000, 0.19, 37_800_000]],
  servico: [[18_000_000, 0.06, 0], [36_000_000, 0.112, 936_000], [72_000_000, 0.135, 1_764_000], [180_000_000, 0.16, 3_564_000], [360_000_000, 0.21, 12_564_000], [480_000_000, 0.33, 64_800_000]],
};
const TETO_MEI = 8_100_000;

export async function executarGestao3(nome: string, a: Record<string, unknown>, chamar: ChamarApi): Promise<{ resumo: string; conteudo: string }> {
  const s = (k: string) => (typeof a[k] === "string" ? (a[k] as string).trim() : "");
  const n = (k: string) => (typeof a[k] === "number" ? (a[k] as number) : Number(s(k)) || 0);
  const tem = (k: string) => a[k] !== undefined && a[k] !== null && a[k] !== "";
  const ok = a.confirmado === true;
  const previa = (o_que: string) => resp(`vou ${o_que} (esperando sua confirmação)`, { nao_gravado: true, vai_fazer: o_que, instrucao: "Mostre ao usuário em uma frase e pergunte se pode fazer. Só chame de novo com confirmado=true depois do sim." });
  const falhou = (o_que: string, r: { status: number; json: unknown }) => resp(`${o_que} (não deu)`, { erro: r.status === 403 ? "Este usuário não tem permissão para isso." : msg(r.json) || `falhou (${r.status})`, detalhe: r.json });
  const feito = (o_que: string, extra: unknown = {}) => resp(`feito: ${o_que}`, { feito: true, ...(extra as object) });
  const naoAchei = (o: string) => resp(`${o} (não achei)`, { erro: `Não achei ${o}.` });

  const acharProduto = async (termo: string) => {
    const r = await chamar(`/v1/produtos?limite=5&q=${encodeURIComponent(termo)}`);
    const l = lista<{ id: string; descricao: string; preco: number; codigo: string | null }>(r.json, "itens", "produtos");
    return l.find((p) => p.codigo === termo || semAcento(p.descricao) === semAcento(termo)) ?? l[0] ?? null;
  };
  const acharCliente = async (termo: string) => {
    const r = await chamar(`/v1/clientes?limite=5&q=${encodeURIComponent(termo)}`);
    return lista<{ id: string; nome: string; documento: string | null }>(r.json, "clientes", "itens")[0] ?? null;
  };
  /** Itens do pedido: acha cada produto no cadastro. Devolve null + o erro se algum não existir. */
  const acharItens = async () => {
    const itens = Array.isArray(a.itens) ? (a.itens as { produto?: string; quantidade?: number; obs?: string }[]) : [];
    if (!itens.length) return { erro: resp("itens", { erro: "Diga os produtos e as quantidades." }) };
    const achados: { id: string; descricao: string; preco: number; q: number; obs: string }[] = [];
    for (const i of itens) {
      const p = await acharProduto(String(i.produto ?? ""));
      if (!p) return { erro: naoAchei(`o produto "${i.produto}"`) };
      achados.push({ id: p.id, descricao: p.descricao, preco: p.preco, q: Number(i.quantidade) || 1, obs: String(i.obs ?? "").trim() });
    }
    return { achados, total: achados.reduce((x, i) => x + Math.round(i.preco * i.q), 0), texto: achados.map((i) => `${i.q} ${i.descricao}${i.obs ? ` (${i.obs})` : ""}`).join(", ") };
  };
  type Mesa = { id: string; numero: number; nome: string | null; situacao: string; comanda_id: string | null; total: number; prontos: number; chamados: { tipo: string }[] };
  const mesas = async () => lista<Mesa>((await chamar("/v1/mesas")).json);
  const acharMesa = async (numero: number) => (await mesas()).find((m) => m.numero === numero) ?? null;
  type Entrega = { pedido_id: string; numero: number; nome: string; bairro: string; etapa: string; status: string; total: number; taxa_entrega: number; entregador: string | null; forma_prevista: string };
  const acharEntrega = async (numero: number) => lista<Entrega>((await chamar("/v1/delivery")).json, "pedidos", "itens").find((e) => e.numero === numero) ?? null;
  type Ag = { id: string; cliente_nome: string | null; titulo: string | null; status: string; dia: string; hora_inicio: string; profissional: string };
  const acharAgendamento = async (cliente: string, dia: string) => {
    const hoje = diaIso(Date.now());
    const de = dia || hoje;
    const ate = dia || diaIso(Date.now() + 60 * DIA_MS);
    const j = (await chamar(`/v1/agenda?de=${de}&ate=${ate}`)).json as { agendamentos?: Ag[] } | null;
    const alvo = semAcento(cliente);
    const l = (j?.agendamentos ?? []).filter((g) => semAcento(`${g.cliente_nome ?? ""} ${g.titulo ?? ""}`).includes(alvo) && !["cancelado", "concluido", "faltou"].includes(g.status));
    return { achado: l.length === 1 ? l[0]! : null, varios: l.length > 1 ? l.map((g) => `${g.dia} ${g.hora_inicio} ${g.cliente_nome ?? g.titulo} (${g.profissional})`) : [] };
  };
  const acharPorNumero = async (tipo: "orcamentos" | "pedidos", numero: number) =>
    lista<{ id: string; numero: number; status: string; total: number; cliente: string | null }>((await chamar(`/v1/${tipo}?q=${numero}`)).json, "itens", tipo).find((x) => x.numero === numero) ?? null;

  switch (nome) {
    // ================= food =================
    case "consultar_mesas": {
      const l = await mesas();
      return resp("mesas agora", {
        livres: l.filter((m) => m.situacao === "livre").map((m) => m.numero),
        ocupadas: l.filter((m) => m.situacao !== "livre").map((m) => ({ mesa: m.numero, situacao: m.situacao === "conta" ? "pediu a conta" : "ocupada", total: r$(m.total), prontos_para_levar: m.prontos, chamou: m.chamados.map((c) => c.tipo) })),
      });
    }
    case "lancar_na_mesa": {
      const m = await acharMesa(n("mesa"));
      if (!m) return naoAchei(`a mesa ${n("mesa")}`);
      const it = await acharItens();
      if ("erro" in it) return it.erro!;
      const o_que = `lançar na mesa ${m.numero}: ${it.texto} = ${r$(it.total)}${m.situacao === "livre" ? " (abre a mesa)" : ""}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/mesas/${m.id}/itens`, "POST", { itens: it.achados.map((i) => ({ produto_id: i.id, quantidade: qtd(i.q), ...(i.obs ? { obs: i.obs } : {}) })), ...(tem("pessoas") && m.situacao === "livre" ? { pessoas: n("pessoas") } : {}) });
      return r.status >= 300 ? falhou(o_que, r) : feito(`lançado na mesa ${m.numero}`, { mesa: m.numero });
    }
    case "fechar_conta_mesa": {
      const m = await acharMesa(n("mesa"));
      if (!m?.comanda_id) return resp("fechar conta", { erro: `A mesa ${n("mesa")} não tem conta aberta.` });
      const d = (await chamar(`/v1/comandas/${m.comanda_id}`)).json as { subtotal: number; taxa_servico: number; total_com_taxa: number } | null;
      if (!d) return naoAchei(`a comanda da mesa ${m.numero}`);
      const comTaxa = a.taxa_servico !== false;
      const total = comTaxa ? d.total_com_taxa : d.subtotal;
      const o_que = `fechar a conta da mesa ${m.numero}: ${r$(total)}${comTaxa && d.taxa_servico ? ` (com ${r$(d.taxa_servico)} de serviço)` : " (sem os 10%)"} em ${s("forma")}${s("cpf") ? `, CPF ${s("cpf")} na nota` : ""}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/comandas/${m.comanda_id}/fechar`, "POST", { pagamentos: [{ forma: s("forma"), valor: total }], taxa_servico: comTaxa, ...(s("cpf") ? { cpf_nota: s("cpf").replace(/\D/g, "") } : {}) });
      const v = (r.json as { venda?: { numero?: number } } | null)?.venda;
      return r.status >= 300 ? falhou(o_que, r) : feito(`conta da mesa ${m.numero} fechada${v?.numero ? ` (venda nº ${v.numero})` : ""}`, { venda: v?.numero });
    }
    case "transferir_mesa": {
      const l = await mesas();
      const de = l.find((m) => m.numero === n("de"));
      const para = l.find((m) => m.numero === n("para"));
      if (!de?.comanda_id) return resp("transferir mesa", { erro: `A mesa ${n("de")} não tem conta aberta.` });
      if (!para) return naoAchei(`a mesa ${n("para")}`);
      if (para.situacao !== "livre") return resp("transferir mesa", { erro: `A mesa ${para.numero} está ocupada.` });
      const o_que = `passar a conta da mesa ${de.numero} (${r$(de.total)}) para a mesa ${para.numero}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/comandas/${de.comanda_id}/transferir`, "POST", { mesa_id: para.id });
      return r.status >= 300 ? falhou(o_que, r) : feito(`conta passada para a mesa ${para.numero}`);
    }
    case "cancelar_item_mesa": {
      const m = await acharMesa(n("mesa"));
      if (!m?.comanda_id) return resp("cancelar item", { erro: `A mesa ${n("mesa")} não tem conta aberta.` });
      const d = (await chamar(`/v1/comandas/${m.comanda_id}`)).json as { itens: { id: string; descricao: string; status: string; total: number }[] } | null;
      const alvo = semAcento(s("item"));
      const it = (d?.itens ?? []).filter((i) => i.status !== "cancelado" && semAcento(i.descricao).includes(alvo)).pop();
      if (!it) return naoAchei(`"${s("item")}" na mesa ${m.numero}`);
      const o_que = `cancelar ${it.descricao} (${r$(it.total)}) da mesa ${m.numero}, motivo: ${s("motivo")}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/comandas/${m.comanda_id}/itens/${it.id}/cancelar`, "POST", { motivo: s("motivo") });
      return r.status >= 300 ? falhou(o_que, r) : feito(`${it.descricao} cancelado na mesa ${m.numero}`);
    }

    // ================= delivery =================
    case "consultar_delivery": {
      const l = lista<Entrega>((await chamar("/v1/delivery")).json, "pedidos", "itens");
      return resp(`${l.length} entregas hoje`, l.slice(0, 60).map((e) => ({ pedido: e.numero, cliente: e.nome, bairro: e.bairro, etapa: e.etapa, entregador: e.entregador, total: r$(e.total), paga_com: e.forma_prevista })));
    }
    case "novo_delivery": {
      const it = await acharItens();
      if ("erro" in it) return it.erro!;
      const forma = s("forma") || "dinheiro";
      const o_que = `lançar a entrega para ${s("nome")} em ${s("endereco")}, ${s("bairro")}: ${it.texto} = ${r$(it.total)} + taxa do bairro, paga em ${forma}${tem("troco_para") ? ` (troco para ${r$(Math.round(n("troco_para") * 100))})` : ""}`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/delivery", "POST", {
        nome: s("nome"), endereco: s("endereco"), bairro: s("bairro"), ...(s("telefone") ? { telefone: s("telefone") } : {}),
        itens: it.achados.map((i) => ({ produto_id: i.id, quantidade: qtd(i.q) })), forma_prevista: forma,
        ...(tem("troco_para") ? { troco_para: Math.round(n("troco_para") * 100) } : {}), ...(s("observacao") ? { observacao: s("observacao") } : {}),
      });
      const j = r.json as { numero?: number; total?: number } | null;
      return r.status >= 300 ? falhou(o_que, r) : feito(`entrega nº ${j?.numero ?? ""} lançada${j?.total ? ` (${r$(j.total)})` : ""}`, { numero: j?.numero });
    }
    case "andamento_delivery": {
      const e = await acharEntrega(n("pedido"));
      if (!e) return naoAchei(`a entrega nº ${n("pedido")} (só aparecem as de hoje e as em andamento)`);
      const acao = s("acao");
      let corpo: Record<string, unknown> = {};
      let o_que = "";
      if (acao === "saiu") {
        const ents = lista<{ id: string; nome: string; ativo: boolean }>((await chamar("/v1/entregadores")).json).filter((x) => x.ativo);
        const alvo = semAcento(s("entregador"));
        const en = alvo ? ents.find((x) => semAcento(x.nome).includes(alvo)) : ents.length === 1 ? ents[0] : undefined;
        if (!en) return resp("saiu para entrega", { erro: alvo ? `Não achei o entregador "${s("entregador")}".` : "Diga qual entregador.", entregadores: ents.map((x) => x.nome) });
        corpo = { entregador_id: en.id };
        o_que = `marcar que a entrega nº ${e.numero} (${e.nome}, ${e.bairro}) saiu com ${en.nome}`;
      } else if (acao === "entregue") {
        corpo = { forma: s("forma") || "pago" };
        o_que = `marcar a entrega nº ${e.numero} como entregue, recebido em ${s("forma") || "já pago"} (${r$(e.total)})`;
      } else if (acao === "cancelar") {
        if (s("motivo").length < 3) return resp("cancelar entrega", { erro: "Diga o motivo do cancelamento." });
        corpo = { motivo: s("motivo") };
        o_que = `cancelar a entrega nº ${e.numero} (${e.nome}), motivo: ${s("motivo")}`;
      } else o_que = `passar a entrega nº ${e.numero} (${e.nome}) para a próxima etapa (agora: ${e.etapa})`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/delivery/${e.pedido_id}/${acao}`, "POST", corpo);
      return r.status >= 300 ? falhou(o_que, r) : feito(o_que.replace(/^marcar (que )?/, "").replace(/^passar/, "passou"), r.json ?? {});
    }

    // ================= agenda =================
    case "remarcar_agendamento": {
      const { achado, varios } = await acharAgendamento(s("cliente"), s("dia_atual"));
      if (varios.length) return resp("remarcar (mais de um)", { erro: "Achei mais de um horário dessa pessoa. Diga o dia atual.", horarios: varios });
      if (!achado) return naoAchei(`horário marcado de "${s("cliente")}"`);
      const o_que = `remarcar ${achado.cliente_nome ?? achado.titulo} de ${achado.dia} ${achado.hora_inicio} para ${s("novo_dia")} às ${s("nova_hora")} (${achado.profissional})`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/agenda/${achado.id}`, "PATCH", { dia: s("novo_dia"), hora: s("nova_hora") });
      return r.status >= 300 ? falhou(o_que, r) : feito(`remarcado para ${s("novo_dia")} às ${s("nova_hora")}`);
    }
    case "situacao_agendamento": {
      const { achado, varios } = await acharAgendamento(s("cliente"), s("dia"));
      if (varios.length) return resp("agenda (mais de um)", { erro: "Achei mais de um horário dessa pessoa. Diga o dia.", horarios: varios });
      if (!achado) return naoAchei(`horário marcado de "${s("cliente")}"`);
      if (s("para") === "cancelado" && !s("motivo")) return resp("cancelar horário", { erro: "Diga o motivo do cancelamento." });
      const o_que = `marcar o horário de ${achado.cliente_nome ?? achado.titulo} (${achado.dia} ${achado.hora_inicio}) como ${s("para").replace("_", " ")}${s("motivo") ? `, motivo: ${s("motivo")}` : ""}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/agenda/${achado.id}/status`, "POST", { para: s("para"), ...(s("motivo") ? { motivo: s("motivo") } : {}) });
      return r.status >= 300 ? falhou(o_que, r) : feito(o_que.replace(/^marcar/, "marcado:"));
    }

    // ================= orçamento e pedido =================
    case "criar_orcamento":
    case "criar_pedido": {
      const pedido = nome === "criar_pedido";
      const cli = s("cliente") ? await acharCliente(s("cliente")) : null;
      if (s("cliente") && !cli) return naoAchei(`o cliente "${s("cliente")}"`);
      if (pedido && !cli) return resp("pedido", { erro: "Diga para qual cliente é o pedido." });
      const it = await acharItens();
      if ("erro" in it) return it.erro!;
      if (pedido && a.entrega === true && !s("endereco")) return resp("pedido", { erro: "Diga o endereço da entrega." });
      const o_que = `${pedido ? "lançar o pedido" : "fazer o orçamento"}${cli ? ` de ${cli.nome}` : ""}: ${it.texto} = ${r$(it.total)}${pedido && a.entrega === true ? `, entrega em ${s("endereco")}` : ""}${s("previsto_para") ? `, para ${s("previsto_para")}` : ""}${!pedido ? `, válido por ${n("validade_dias") || 7} dias` : ""}`;
      if (!ok) return previa(o_que);
      const base = { id: randomUUID(), ...(cli ? { cliente_id: cli.id } : {}), itens: it.achados.map((i) => ({ produto_id: i.id, quantidade: qtd(i.q) })), ...(s("observacao") ? { observacao: s("observacao") } : {}) };
      const r = pedido
        ? await chamar("/v1/pedidos", "POST", { ...base, entrega: a.entrega === true, ...(s("endereco") ? { endereco: s("endereco") } : {}), ...(s("previsto_para") ? { previsto_para: s("previsto_para") } : {}) })
        : await chamar("/v1/orcamentos", "POST", { ...base, validade_dias: Math.min(Math.max(n("validade_dias") || 7, 1), 90) });
      const j = r.json as { numero?: number; total?: number } | null;
      return r.status >= 300 ? falhou(o_que, r) : feito(`${pedido ? "pedido" : "orçamento"} nº ${j?.numero ?? ""} de ${r$(j?.total ?? it.total)}`, { numero: j?.numero });
    }
    case "aprovar_orcamento": {
      const o = await acharPorNumero("orcamentos", n("orcamento"));
      if (!o) return naoAchei(`o orçamento nº ${n("orcamento")}`);
      const aprovar = s("decisao") !== "recusar";
      const o_que = `${aprovar ? "aprovar (vira pedido)" : "recusar"} o orçamento nº ${o.numero}${o.cliente ? ` de ${o.cliente}` : ""} (${r$(o.total)})`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/orcamentos/${o.id}/${aprovar ? "aprovar" : "recusar"}`, "POST", aprovar ? {} : undefined);
      const p = (r.json as { pedido?: { numero?: number }; numero?: number } | null) ?? null;
      return r.status >= 300 ? falhou(o_que, r) : feito(aprovar ? `orçamento aprovado${p?.pedido?.numero ? `: pedido nº ${p.pedido.numero}` : ""}` : "orçamento recusado", r.json ?? {});
    }
    case "faturar_pedido": {
      const p = await acharPorNumero("pedidos", n("pedido"));
      if (!p) return naoAchei(`o pedido nº ${n("pedido")}`);
      const d = (await chamar(`/v1/pedidos/${p.id}`)).json as { total?: number; taxa_entrega?: number; frete?: number } | null;
      const total = (d?.total ?? p.total) + (d?.taxa_entrega ?? 0);
      const boleto = s("forma") === "boleto";
      const prazos = Array.isArray(a.prazos_boleto) ? (a.prazos_boleto as number[]).map(Number).filter((x) => x >= 0) : [];
      if (boleto && !prazos.length) return resp("faturar no boleto", { erro: "Diga os prazos do boleto em dias (ex.: 15 e 30)." });
      const o_que = `faturar o pedido nº ${p.numero}${p.cliente ? ` de ${p.cliente}` : ""}: ${r$(total)} ${boleto ? `no boleto em ${prazos.join("/")} dias` : `em ${s("forma")}`}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/pedidos/${p.id}/faturar`, "POST", { pagamentos: [{ forma: s("forma"), valor: total }], ...(boleto ? { boleto: { prazos } } : {}) });
      const v = (r.json as { venda?: { numero?: number }; numero?: number } | null) ?? null;
      return r.status >= 300 ? falhou(o_que, r) : feito(`pedido nº ${p.numero} faturado${v?.venda?.numero ? ` (venda nº ${v.venda.numero}; para a NF-e use emitir_nota_da_venda)` : ""}`, { venda: v?.venda?.numero });
    }
    case "situacao_pedido": {
      const p = await acharPorNumero("pedidos", n("pedido"));
      if (!p) return naoAchei(`o pedido nº ${n("pedido")}`);
      if (s("para") === "cancelado" && !s("motivo")) return resp("cancelar pedido", { erro: "Diga o motivo do cancelamento." });
      const o_que = `passar o pedido nº ${p.numero}${p.cliente ? ` de ${p.cliente}` : ""} para ${s("para").replace("_", " ")}${s("motivo") ? `, motivo: ${s("motivo")}` : ""}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/pedidos/${p.id}/status`, "POST", { para: s("para"), ...(s("motivo") ? { motivo: s("motivo") } : {}) });
      return r.status >= 300 ? falhou(o_que, r) : feito(`pedido nº ${p.numero}: ${s("para").replace("_", " ")}`);
    }

    // ================= imposto =================
    case "faturamento_e_imposto": {
      const agora = Date.now();
      const ano = new Date(agora - 3 * 3_600_000).getUTCFullYear();
      const inicioAno = Date.UTC(ano, 0, 1, 3);
      const [cfg, noAno, em12] = await Promise.all([
        chamar("/v1/fiscal/config"),
        chamar(`/v1/vendas/resumo?de=${inicioAno}&ate=${agora}`),
        chamar(`/v1/vendas/resumo?de=${agora - 365 * DIA_MS}&ate=${agora}`),
      ]);
      const regime = String((cfg.json as { regime?: string } | null)?.regime ?? "");
      const tAno = (noAno.json as { total?: number } | null)?.total ?? 0;
      const t12 = (em12.json as { total?: number } | null)?.total ?? 0;
      const base = { regime: regime || "não informado no cadastro fiscal", faturado_no_ano: r$(tAno), faturado_12_meses: r$(t12), aviso: "Estimativa pelas vendas lançadas no Gesthor (não conta o que foi vendido fora dele). Confira com o contador." };
      if (regime === "mei") {
        const falta = TETO_MEI - tAno;
        return resp("faturamento e teto do MEI", {
          ...base, teto_mei_ano: r$(TETO_MEI), usado: `${Math.round((tAno / TETO_MEI) * 100)}%`, falta_para_o_teto: r$(Math.max(falta, 0)),
          situacao: tAno > TETO_MEI * 1.2 ? "Passou mais de 20% do teto: o desenquadramento é retroativo a janeiro. Fale com o contador já." : tAno > TETO_MEI ? "Passou do teto (até 20%): vira ME no ano que vem e paga a diferença sobre o excesso." : tAno > TETO_MEI * 0.8 ? "Perto do teto (mais de 80%): planeje com o contador." : "Dentro do teto.",
          das_mei: "Valor fixo por mês: 5% do salário mínimo do ano + R$ 1 (comércio/indústria) ou R$ 5 (serviço).",
        });
      }
      const atividade = s("atividade") === "servico" ? "servico" : "comercio";
      const faixas = ANEXOS[atividade];
      const i = faixas.findIndex((f) => t12 <= f[0]);
      if (i < 0) return resp("faturamento e Simples", { ...base, situacao: "Acima de R$ 4,8 milhões em 12 meses: fora do Simples Nacional." });
      const [, aliq, deduz] = faixas[i]!;
      const efetiva = t12 > 0 ? Math.max((t12 * aliq - deduz) / t12, 0) : aliq;
      const mesAtual = (await chamar(`/v1/vendas/resumo?de=${Date.UTC(ano, new Date(agora - 3 * 3_600_000).getUTCMonth(), 1, 3)}&ate=${agora}`)).json as { total?: number } | null;
      return resp("faturamento e Simples Nacional", {
        ...base, ...(regime && regime !== "simples" ? { atencao: `O regime no cadastro fiscal é "${regime}": a conta abaixo vale só para o Simples Nacional.` } : {}),
        anexo: atividade === "servico" ? "III (serviços)" : "I (comércio)", faixa: i + 1, aliquota_nominal: `${(aliq * 100).toFixed(1)}%`,
        aliquota_efetiva_estimada: `${(efetiva * 100).toFixed(2)}%`, faturado_no_mes: r$(mesAtual?.total ?? 0), das_estimado_do_mes: r$(Math.round((mesAtual?.total ?? 0) * efetiva)),
      });
    }

    // ================= Pix =================
    case "conferir_pix": {
      const r = await chamar("/v1/pix/conferir", "POST", { ...(s("e2e") ? { e2e: s("e2e") } : {}), valor: Math.round(n("valor") * 100), ...(s("data") ? { data: s("data") } : {}), ...(s("pagador") ? { pagador: s("pagador") } : {}) });
      const j = r.json as { situacao?: string; mensagem?: string } | null;
      return r.status >= 300 ? falhou("conferir o Pix", r) : resp(`Pix: ${j?.situacao ?? "?"}`, j);
    }
    // ================= escola =================
    case "recado_escola": {
      const o_que = `mandar o recado "${s("titulo")}" para a escola toda${a.whatsapp === false ? " (só no app)" : " (app e WhatsApp dos responsáveis)"}`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/escola/recados", "POST", { titulo: s("titulo"), texto: s("texto"), alvo: "escola", whatsapp: a.whatsapp !== false });
      return r.status >= 300 ? falhou(o_que, r) : feito("recado enviado", r.json ?? {});
    }
  }
  return resp("ferramenta desconhecida", { erro: `Não conheço ${nome}.` });
}
