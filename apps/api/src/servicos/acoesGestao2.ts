/**
 * Segundo pacote de ferramentas do Sócio (spec 94 §11 coluna "Falta", spec 97 §1.4): venda pelo chat, fechar caixa,
 * inventário, compra, boleto, cobrança, régua, extrato, fluxo projetado, pagar pelo banco (só pede; o dono aprova),
 * cadastro de cliente e produto, reajuste em lote, modelo tributário, notas recebidas e a OS (itens e etapas).
 * Mesmo contrato do primeiro pacote: chama a API com o token de quem pede (a permissão por tela vale igual) e toda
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
const reais = { type: "number", description: "Valor em reais (ex.: 125.5)" };
const FORMA = { type: "string", enum: ["dinheiro", "pix", "cartao_debito", "cartao_credito", "crediario", "outro"] };
const fn = (name: string, description: string, parameters: object): FerramentaModelo => ({ type: "function", function: { name, description, parameters: parameters as Record<string, unknown> } });
const ITENS = {
  type: "array",
  items: { type: "object", properties: { produto: { type: "string", description: "Nome ou código do produto" }, quantidade: { type: "number", description: "Em unidades (ou kg)" } }, required: ["produto", "quantidade"], additionalProperties: false },
};

export const FERRAMENTAS_GESTAO_2: FerramentaModelo[] = [
  // ---------- leitura ----------
  fn("sugestao_compra", "O que comprar: produtos abaixo do estoque mínimo, quanto pedir, último fornecedor e custo.", obj({}, [], false)),
  fn("fluxo_caixa_projetado", "Fluxo de caixa projetado: entradas e saídas previstas (contas a receber e a pagar) dia a dia e o saldo esperado.", obj({ dias: { type: "integer", description: "Quantos dias para a frente (padrão 30)" } }, [], false)),
  fn("extrato_a_identificar", "Lançamentos do extrato do banco que ainda não foram conciliados (o que entrou ou saiu e não bate com conta nenhuma).", obj({}, [], false)),
  fn("notas_recebidas", "Notas emitidas CONTRA a loja (compras) que a SEFAZ tem e ainda não foram lançadas; busca as novas na SEFAZ.", obj({}, [], false)),
  fn("regua_cobranca", "Mostra como está a régua de cobrança automática (avisos antes, no dia e depois do vencimento).", obj({}, [], false)),
  // ---------- vendas e caixa ----------
  fn("registrar_venda", "Registra uma venda pelo chat (caixa aberto): itens com quantidade, forma de pagamento e cliente opcional. O preço é o do cadastro.", obj({ itens: ITENS, forma: FORMA, cliente: { type: "string", description: "Nome do cliente (opcional; obrigatório no crediário)" } }, ["itens", "forma"])),
  fn("fechar_caixa", "Fecha o caixa aberto com a conferência: quanto foi contado em cada forma (dinheiro na gaveta, Pix, cartões).", obj({ dinheiro: reais, pix: reais, cartao_debito: reais, cartao_credito: reais }, [])),
  // ---------- estoque e compras ----------
  fn("inventario", "Grava a contagem do estoque (inventário): para cada produto, quanto tem de verdade na prateleira. Acerta a diferença.", obj({ itens: { type: "array", items: { type: "object", properties: { produto: { type: "string" }, contado: { type: "number", description: "Quantidade contada em unidades" } }, required: ["produto", "contado"], additionalProperties: false } } }, ["itens"])),
  fn("pedido_compra", "Faz um pedido de compra ao fornecedor (fica como pedido; o estoque entra quando chegar a nota).", obj({ fornecedor: { type: "string" }, itens: { type: "array", items: { type: "object", properties: { produto: { type: "string" }, quantidade: { type: "number" }, custo: reais }, required: ["produto", "quantidade"], additionalProperties: false } }, previsto_para: { type: "string", description: "AAAA-MM-DD" } }, ["fornecedor", "itens"])),
  // ---------- financeiro e cobrança ----------
  fn("emitir_boleto", "Emite o boleto de uma conta a receber em aberto do cliente (pelo banco ligado).", obj({ cliente: { type: "string" }, vencimento: { type: "string", description: "AAAA-MM-DD do título, se houver mais de um" } }, ["cliente"])),
  fn("cobrar_cliente", "Manda a cobrança ao cliente (boleto/link e o valor) pelo WhatsApp ou e-mail do cadastro, das contas em aberto.", obj({ cliente: { type: "string" } }, ["cliente"])),
  fn("ajustar_regua_cobranca", "Liga ou ajusta a régua de cobrança automática: avisar N dias antes, no dia e depois do vencimento.", obj({ ligada: { type: "boolean" }, dias_antes: { type: "integer" }, no_dia: { type: "boolean" }, dias_depois: { type: "array", items: { type: "integer" } } }, ["ligada"])),
  fn("conciliar_lancamento", "Resolve um lançamento do extrato que estava a identificar: conferido, tarifa do banco, despesa ou ignorar.", obj({ descricao: { type: "string", description: "Parte da descrição do lançamento" }, valor: reais, acao: { type: "string", enum: ["conferido", "tarifa", "despesa", "ignorar"] } }, ["descricao", "acao"])),
  fn("pagar_pelo_banco", "Pede o pagamento de uma conta a pagar pelo banco ligado (boleto ou Pix). NÃO paga: o dono aprova no banco/no Gesthor.", obj({ conta: { type: "string" }, linha: { type: "string", description: "Linha digitável do boleto (se a conta não tiver)" }, pix_chave: { type: "string" } }, ["conta"])),
  // ---------- cadastros ----------
  fn("editar_cliente", "Muda dados do cadastro do cliente: telefone, e-mail, nome, documento.", obj({ cliente: { type: "string" }, nome: { type: "string" }, telefone: { type: "string" }, email: { type: "string" }, documento: { type: "string" } }, ["cliente"])),
  fn("editar_produto", "Muda o cadastro do produto: nome, código de barras, estoque mínimo, custo.", obj({ produto: { type: "string" }, descricao: { type: "string" }, codigo: { type: "string" }, estoque_minimo: { type: "number", description: "Em unidades" }, custo: reais }, ["produto"])),
  fn("reajustar_precos", "Reajusta em lote o preço de venda dos produtos que batem com um termo (nome ou categoria), em porcentagem.", obj({ termo: { type: "string" }, percentual: { type: "number", description: "Ex.: 10 sobe 10%; -5 baixa 5%" } }, ["termo", "percentual"])),
  fn("trocar_modelo_tributario", "Troca o modelo tributário (o jeito de calcular os impostos) de um produto.", obj({ produto: { type: "string" }, modelo: { type: "string", description: "Nome do modelo tributário" } }, ["produto", "modelo"])),
  fn("manifestar_nota", "Manifesta na SEFAZ uma nota emitida contra a loja: confirmar (recebi), desconhecer (não comprei) ou não realizada.", obj({ fornecedor: { type: "string" }, numero: { type: "integer" }, tipo: { type: "string", enum: ["confirmacao", "desconhecimento", "nao_realizada"] }, justificativa: { type: "string" } }, ["numero", "tipo"])),
  // ---------- ordem de serviço ----------
  fn("itens_ordem_servico", "Põe peça ou serviço do cadastro numa OS (pelo número da OS).", obj({ os: { type: "integer", description: "Número da OS" }, produto: { type: "string" }, quantidade: { type: "number" }, preco: reais }, ["os", "produto"])),
  fn("etapa_ordem_servico", "Muda a etapa da OS: orcamento (manda o link para o cliente aprovar), aprovada, execucao, pronta (avisa o cliente), cancelada.", obj({ os: { type: "integer" }, etapa: { type: "string", enum: ["orcamento", "aprovada", "recusada", "execucao", "pronta", "cancelada"] }, motivo: { type: "string" } }, ["os", "etapa"])),
];
export const NOMES_GESTAO_2 = new Set(FERRAMENTAS_GESTAO_2.map((f) => f.function.name));

const r$ = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const lista = <T>(j: unknown, ...chaves: string[]): T[] => (Array.isArray(j) ? (j as T[]) : (chaves.map((k) => (j as Record<string, unknown> | null)?.[k]).find(Array.isArray) as T[] | undefined) ?? []);
const msg = (j: unknown) => String((j as { mensagem?: string } | null)?.mensagem ?? "");
const resp = (resumo: string, conteudo: unknown) => ({ resumo, conteudo: JSON.stringify(conteudo).slice(0, 12_000) });
const qtd = (u: number) => Math.round(u * 1000);

export async function executarGestao2(nome: string, a: Record<string, unknown>, chamar: ChamarApi): Promise<{ resumo: string; conteudo: string }> {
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
    const l = lista<{ id: string; descricao: string; preco: number; codigo: string | null; unidade: string }>(r.json, "itens", "produtos");
    return l.find((p) => p.codigo === termo || p.descricao.toLowerCase() === termo.toLowerCase()) ?? l[0] ?? null;
  };
  const acharCliente = async (termo: string) => {
    const r = await chamar(`/v1/clientes?limite=5&q=${encodeURIComponent(termo)}`);
    return lista<{ id: string; nome: string; documento: string | null; telefone: string | null; email: string | null }>(r.json, "clientes", "itens")[0] ?? null;
  };
  const acharOs = async (numero: number) => {
    const r = await chamar("/v1/os");
    return lista<{ id: string; numero: number; status: string; cliente_nome: string; equipamento: string }>(r.json, "itens", "os").find((o) => o.numero === numero) ?? null;
  };
  const titulosDe = async (clienteId: string) => {
    const r = await chamar(`/v1/receber/titulos?cliente_id=${clienteId}`);
    // em aberto = com saldo; o valor que importa é o saldo (o que falta pagar)
    return lista<{ id: string; saldo: number; vencimento: string; descricao?: string }>(r.json, "titulos", "itens")
      .filter((t) => t.saldo > 0)
      .map((t) => ({ ...t, valor: t.saldo }));
  };

  switch (nome) {
    case "sugestao_compra":
      return resp("sugestão de compra", lista((await chamar("/v1/compras/sugestao")).json).slice(0, 60));
    case "fluxo_caixa_projetado": {
      const dias = Math.min(Math.max(n("dias") || 30, 1), 180);
      return resp(`fluxo projetado ${dias} dias`, (await chamar(`/v1/financeiro/fluxo?dias=${dias}`)).json);
    }
    case "extrato_a_identificar": {
      const j = (await chamar("/v1/conciliacao?situacao=a_identificar")).json as { a_identificar?: unknown[]; totais?: unknown } | null;
      return resp("extrato a identificar", { totais: j?.totais, lancamentos: (j?.a_identificar ?? []).slice(0, 60) });
    }
    case "notas_recebidas": {
      await chamar("/v1/entradas/sefaz/buscar", "POST", {});
      return resp("notas recebidas na SEFAZ", lista((await chamar("/v1/entradas/sefaz")).json, "notas", "itens").slice(0, 40));
    }
    case "regua_cobranca":
      return resp("régua de cobrança", (await chamar("/v1/regua")).json);

    case "registrar_venda": {
      const itens = Array.isArray(a.itens) ? (a.itens as { produto?: string; quantidade?: number }[]) : [];
      if (!itens.length) return resp("venda (sem itens)", { erro: "Diga os produtos e as quantidades." });
      const achados: { id: string; descricao: string; preco: number; q: number }[] = [];
      for (const i of itens) {
        const p = await acharProduto(String(i.produto ?? ""));
        if (!p) return naoAchei(`o produto "${i.produto}"`);
        achados.push({ id: p.id, descricao: p.descricao, preco: p.preco, q: Number(i.quantidade) || 1 });
      }
      const total = achados.reduce((x, i) => x + Math.round(i.preco * i.q), 0);
      const cli = s("cliente") ? await acharCliente(s("cliente")) : null;
      if (s("cliente") && !cli) return naoAchei(`o cliente "${s("cliente")}"`);
      const o_que = `registrar a venda de ${achados.map((i) => `${i.q} ${i.descricao}`).join(", ")} = ${r$(total)} em ${s("forma")}${cli ? ` para ${cli.nome}` : ""}`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/vendas", "POST", { id: randomUUID(), ...(cli ? { cliente_id: cli.id } : {}), itens: achados.map((i) => ({ produto_id: i.id, quantidade: qtd(i.q) })), pagamentos: [{ forma: s("forma"), valor: total }] });
      const j = r.json as { numero?: number; total?: number } | null;
      return r.status >= 300 ? falhou(o_que, r) : feito(`venda nº ${j?.numero ?? ""} de ${r$(j?.total ?? total)} registrada`, { numero: j?.numero });
    }
    case "fechar_caixa": {
      const atual = await chamar("/v1/caixa/atual");
      if (atual.status !== 200 || !(atual.json as { sessao?: unknown } | null)?.sessao) return resp("fechar caixa", { erro: "Não há caixa aberto." });
      const declarado: Record<string, number> = {};
      for (const f of ["dinheiro", "pix", "cartao_debito", "cartao_credito"]) if (tem(f)) declarado[f] = Math.round(n(f) * 100);
      const o_que = `fechar o caixa com a conferência: ${Object.entries(declarado).map(([f, v]) => `${f.replace("_", " ")} ${r$(v)}`).join(", ") || "sem valores contados"}`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/caixa/fechar", "POST", { declarado });
      return r.status >= 300 ? falhou(o_que, r) : feito("caixa fechado", r.json);
    }
    case "inventario": {
      const itens = Array.isArray(a.itens) ? (a.itens as { produto?: string; contado?: number }[]) : [];
      const achados: { id: string; descricao: string; contado: number }[] = [];
      for (const i of itens) {
        const p = await acharProduto(String(i.produto ?? ""));
        if (!p) return naoAchei(`o produto "${i.produto}"`);
        achados.push({ id: p.id, descricao: p.descricao, contado: Number(i.contado) || 0 });
      }
      if (!achados.length) return resp("inventário", { erro: "Diga os produtos e quanto contou de cada." });
      const o_que = `gravar a contagem: ${achados.map((i) => `${i.descricao} = ${i.contado}`).join(", ")} (a diferença vira acerto de estoque)`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/estoque/inventario", "POST", { itens: achados.map((i) => ({ produto_id: i.id, contado: qtd(i.contado) })) });
      return r.status >= 300 ? falhou(o_que, r) : feito("inventário gravado", r.json);
    }
    case "pedido_compra": {
      const fr = await chamar(`/v1/fornecedores?limite=5&q=${encodeURIComponent(s("fornecedor"))}`);
      const forn = lista<{ id: string; nome: string }>(fr.json, "fornecedores", "itens")[0];
      if (!forn) return naoAchei(`o fornecedor "${s("fornecedor")}"`);
      const itens = Array.isArray(a.itens) ? (a.itens as { produto?: string; quantidade?: number; custo?: number }[]) : [];
      const achados: { id: string; descricao: string; q: number; custo: number }[] = [];
      for (const i of itens) {
        const p = await acharProduto(String(i.produto ?? ""));
        if (!p) return naoAchei(`o produto "${i.produto}"`);
        achados.push({ id: p.id, descricao: p.descricao, q: Number(i.quantidade) || 1, custo: Math.round((Number(i.custo) || 0) * 100) });
      }
      const o_que = `fazer o pedido de compra a ${forn.nome}: ${achados.map((i) => `${i.q} ${i.descricao}${i.custo ? ` a ${r$(i.custo)}` : ""}`).join(", ")}${s("previsto_para") ? `, para ${s("previsto_para")}` : ""}`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/compras", "POST", { fornecedor_id: forn.id, itens: achados.map((i) => ({ produto_id: i.id, quantidade: qtd(i.q), custo_unitario: i.custo })), ...(s("previsto_para") ? { previsto_para: s("previsto_para") } : {}) });
      return r.status >= 300 ? falhou(o_que, r) : feito(`pedido de compra a ${forn.nome} feito`, r.json);
    }
    case "emitir_boleto":
    case "cobrar_cliente": {
      const cli = await acharCliente(s("cliente"));
      if (!cli) return naoAchei(`o cliente "${s("cliente")}"`);
      const tit = await titulosDe(cli.id);
      if (!tit.length) return resp(`${cli.nome} sem contas em aberto`, { erro: "Esse cliente não tem conta a receber em aberto." });
      if (nome === "emitir_boleto") {
        const t = s("vencimento") ? tit.find((x) => x.vencimento === s("vencimento")) : tit.length === 1 ? tit[0] : null;
        if (!t) return resp(`contas de ${cli.nome}`, { erro: "Há mais de uma conta em aberto; pergunte qual (pelo vencimento).", contas: tit.slice(0, 10) });
        const o_que = `emitir o boleto de ${r$(t.valor)} (vence ${t.vencimento}) para ${cli.nome}`;
        if (!ok) return previa(o_que);
        const r = await chamar(`/v1/receber/titulos/${t.id}/boleto`, "POST", {});
        return r.status >= 300 ? falhou(o_que, r) : feito(`boleto de ${r$(t.valor)} emitido para ${cli.nome}`, { pdf: `/v1/receber/titulos/${t.id}/boleto.pdf` });
      }
      const total = tit.reduce((x, t) => x + t.valor, 0);
      const o_que = `mandar a cobrança a ${cli.nome} (${tit.length} conta${tit.length > 1 ? "s" : ""}, ${r$(total)}) pelo ${cli.telefone ? "WhatsApp" : "e-mail"} do cadastro`;
      if (!ok) return previa(o_que);
      let enviados = 0;
      for (const t of tit) {
        const r = await chamar(`/v1/receber/titulos/${t.id}/boleto/enviar`, "POST", {});
        if (r.status < 300) enviados++;
      }
      return enviados ? feito(`cobrança de ${r$(total)} mandada a ${cli.nome}`, { enviados }) : resp("cobrança (não deu)", { erro: "Não consegui mandar: emita o boleto primeiro (emitir_boleto) ou confira o contato do cliente." });
    }
    case "ajustar_regua_cobranca": {
      const atual = ((await chamar("/v1/regua")).json ?? {}) as { ligada?: boolean; dias_antes?: number; no_dia?: boolean; dias_depois?: number[] };
      const nova = { ligada: a.ligada === true, dias_antes: tem("dias_antes") ? n("dias_antes") : (atual.dias_antes ?? 2), no_dia: typeof a.no_dia === "boolean" ? (a.no_dia as boolean) : (atual.no_dia ?? true), dias_depois: Array.isArray(a.dias_depois) ? (a.dias_depois as number[]) : (atual.dias_depois ?? [3, 7]) };
      const o_que = nova.ligada ? `ligar a régua: avisar ${nova.dias_antes} dia(s) antes${nova.no_dia ? ", no dia" : ""} e ${nova.dias_depois.join(", ")} dia(s) depois do vencimento` : "desligar a régua de cobrança";
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/regua", "PUT", nova);
      return r.status >= 300 ? falhou(o_que, r) : feito(nova.ligada ? "régua de cobrança ligada" : "régua desligada");
    }
    case "conciliar_lancamento": {
      const j = (await chamar("/v1/conciliacao?situacao=a_identificar")).json as { a_identificar?: { id: string; data: string; valor: number; descricao: string; credito: boolean }[] } | null;
      const t = s("descricao").toLowerCase();
      const v = tem("valor") ? Math.round(n("valor") * 100) : null;
      const achados = (j?.a_identificar ?? []).filter((l) => l.descricao.toLowerCase().includes(t) && (v === null || l.valor === v));
      if (achados.length !== 1) return resp(`lançamento "${s("descricao")}"`, achados.length ? { erro: "Achei mais de um; pergunte qual (valor ou data).", lancamentos: achados.slice(0, 10) } : { erro: "Não achei esse lançamento entre os a identificar." });
      const l = achados[0]!;
      const o_que = `marcar o lançamento "${l.descricao}" de ${r$(l.valor)} (${l.data}) como ${s("acao")}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/conciliacao/${l.id}`, "POST", { acao: s("acao") });
      return r.status >= 300 ? falhou(o_que, r) : feito(`lançamento "${l.descricao}" resolvido`);
    }
    case "pagar_pelo_banco": {
      const contas = lista<{ id: string; descricao: string; fornecedor?: string | null; valor: number; vencimento: string }>((await chamar("/v1/pagar?situacao=aberto")).json, "contas", "itens");
      const t = s("conta").toLowerCase();
      const achadas = contas.filter((x) => `${x.descricao} ${x.fornecedor ?? ""}`.toLowerCase().includes(t));
      if (achadas.length !== 1) return resp(`conta "${s("conta")}"`, achadas.length ? { erro: "Achei mais de uma; pergunte qual.", contas: achadas.slice(0, 10) } : { erro: "Não achei conta em aberto com esse nome." });
      const bancos = lista<{ id: string }>((await chamar("/v1/pagar/banco-direto/contas")).json, "contas", "itens");
      if (!bancos.length) return resp("pagar pelo banco", { erro: "Nenhum banco ligado para pagar direto. Ligue em Bancos." });
      const x = achadas[0]!;
      const o_que = `pedir ao banco o pagamento da conta "${x.descricao}" de ${r$(x.valor)} (vence ${x.vencimento}); o dono aprova antes de sair o dinheiro`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/pagar/${x.id}/banco-direto/solicitar`, "POST", { conta_id: bancos[0]!.id, forma: s("pix_chave") ? "pix" : "boleto", ...(s("linha") ? { linha: s("linha") } : {}), ...(s("pix_chave") ? { pix_chave: s("pix_chave") } : {}) });
      return r.status >= 300 ? falhou(o_que, r) : feito(`pagamento da conta "${x.descricao}" pedido ao banco (falta a aprovação do dono)`, r.json);
    }
    case "editar_cliente": {
      const cli = await acharCliente(s("cliente"));
      if (!cli) return naoAchei(`o cliente "${s("cliente")}"`);
      const mud: Record<string, string> = {};
      for (const k of ["nome", "telefone", "email", "documento"]) if (s(k)) mud[k] = s(k);
      if (!Object.keys(mud).length) return resp("editar cliente", { erro: "Diga o que mudar." });
      const o_que = `mudar no cadastro de ${cli.nome}: ${Object.entries(mud).map(([k, v]) => `${k} = ${v}`).join(", ")}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/clientes/${cli.id}`, "PATCH", mud);
      return r.status >= 300 ? falhou(o_que, r) : feito(`cadastro de ${cli.nome} atualizado`);
    }
    case "editar_produto": {
      const p = await acharProduto(s("produto"));
      if (!p) return naoAchei(`o produto "${s("produto")}"`);
      const mud: Record<string, unknown> = {};
      if (s("descricao")) mud.descricao = s("descricao");
      if (s("codigo")) mud.codigo = s("codigo");
      if (tem("estoque_minimo")) mud.estoque_minimo = qtd(n("estoque_minimo"));
      if (tem("custo")) mud.custo = Math.round(n("custo") * 100);
      if (!Object.keys(mud).length) return resp("editar produto", { erro: "Diga o que mudar." });
      const o_que = `mudar no produto "${p.descricao}": ${Object.keys(mud).map((k) => `${k} = ${k === "custo" ? r$(mud[k] as number) : k === "estoque_minimo" ? n("estoque_minimo") : mud[k]}`).join(", ")}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/produtos/${p.id}`, "PATCH", mud);
      return r.status >= 300 ? falhou(o_que, r) : feito(`produto "${p.descricao}" atualizado`);
    }
    case "reajustar_precos": {
      const pct = n("percentual");
      if (!pct || Math.abs(pct) > 100) return resp("reajuste", { erro: "Diga a porcentagem (entre -100 e 100)." });
      const r0 = await chamar(`/v1/produtos?limite=300&q=${encodeURIComponent(s("termo"))}`);
      const prods = lista<{ id: string; descricao: string; preco: number }>(r0.json, "itens", "produtos").filter((p) => p.preco > 0);
      if (!prods.length) return naoAchei(`produto com "${s("termo")}"`);
      const novo = (c: number) => Math.max(1, Math.round((c * (100 + pct)) / 100));
      const exemplos = prods.slice(0, 3).map((p) => `${p.descricao} ${r$(p.preco)} → ${r$(novo(p.preco))}`).join("; ");
      const o_que = `${pct > 0 ? "subir" : "baixar"} ${Math.abs(pct)}% o preço de ${prods.length} produto(s) com "${s("termo")}" (ex.: ${exemplos})`;
      if (!ok) return previa(o_que);
      let feitos = 0;
      for (const p of prods) if ((await chamar(`/v1/produtos/${p.id}`, "PATCH", { preco: novo(p.preco) })).status < 300) feitos++;
      return feito(`preço de ${feitos} produto(s) reajustado`, { reajustados: feitos, de: prods.length });
    }
    case "trocar_modelo_tributario": {
      const p = await acharProduto(s("produto"));
      if (!p) return naoAchei(`o produto "${s("produto")}"`);
      const modelos = lista<{ id: string; nome: string }>((await chamar("/v1/fiscal/modelos")).json, "modelos", "itens");
      const m = modelos.find((x) => x.nome.toLowerCase() === s("modelo").toLowerCase()) ?? modelos.find((x) => x.nome.toLowerCase().includes(s("modelo").toLowerCase()));
      if (!m) return resp(`modelo "${s("modelo")}" (não achei)`, { erro: "Não achei esse modelo tributário.", modelos: modelos.map((x) => x.nome) });
      const o_que = `trocar o modelo tributário do produto "${p.descricao}" para "${m.nome}"`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/produtos/${p.id}`, "PATCH", { modelo_tributario_id: m.id });
      return r.status >= 300 ? falhou(o_que, r) : feito(`produto "${p.descricao}" no modelo "${m.nome}"`);
    }
    case "manifestar_nota": {
      const notas = lista<{ id: string; numero: number; emitente?: string; fornecedor?: string; valor?: number; total?: number }>((await chamar("/v1/entradas/sefaz")).json, "notas", "itens");
      const t = s("fornecedor").toLowerCase();
      const achadas = notas.filter((x) => x.numero === n("numero") && (!t || `${x.emitente ?? ""} ${x.fornecedor ?? ""}`.toLowerCase().includes(t)));
      if (achadas.length !== 1) return resp(`nota nº ${n("numero")}`, achadas.length ? { erro: "Achei mais de uma; diga o fornecedor.", notas: achadas.slice(0, 10) } : { erro: "Não achei essa nota recebida (use notas_recebidas)." });
      const x = achadas[0]!;
      const nomes: Record<string, string> = { confirmacao: "confirmar que recebeu", desconhecimento: "dizer que não reconhece", nao_realizada: "dizer que a operação não aconteceu" };
      const o_que = `${nomes[s("tipo")]} a nota nº ${x.numero} de ${x.emitente ?? x.fornecedor ?? "fornecedor"} (vale na SEFAZ)`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/entradas/${x.id}/manifestar`, "POST", { tipo: s("tipo"), ...(s("justificativa") ? { justificativa: s("justificativa") } : {}) });
      return r.status >= 300 ? falhou(o_que, r) : feito(`nota nº ${x.numero} manifestada`);
    }
    case "itens_ordem_servico": {
      const os = await acharOs(n("os"));
      if (!os) return naoAchei(`a OS nº ${n("os")}`);
      const p = await acharProduto(s("produto"));
      if (!p) return naoAchei(`o produto "${s("produto")}"`);
      const q = n("quantidade") || 1;
      const preco = tem("preco") ? Math.round(n("preco") * 100) : p.preco;
      const o_que = `pôr ${q} ${p.descricao} (${r$(preco)}) na OS nº ${os.numero} de ${os.cliente_nome}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/os/${os.id}/itens`, "POST", { produto_id: p.id, quantidade: qtd(q), ...(tem("preco") ? { preco } : {}) });
      return r.status >= 300 ? falhou(o_que, r) : feito(`${p.descricao} na OS nº ${os.numero}`);
    }
    case "etapa_ordem_servico": {
      const os = await acharOs(n("os"));
      if (!os) return naoAchei(`a OS nº ${n("os")}`);
      const nomes: Record<string, string> = { orcamento: "mandar o orçamento ao cliente", aprovada: "marcar como aprovada", recusada: "marcar como recusada", execucao: "pôr em execução", pronta: "marcar como pronta (avisa o cliente)", cancelada: "cancelar" };
      const o_que = `${nomes[s("etapa")] ?? s("etapa")} a OS nº ${os.numero} (${os.equipamento}, ${os.cliente_nome})`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/os/${os.id}/status`, "POST", { status: s("etapa"), ...(s("motivo") ? { motivo: s("motivo") } : {}) });
      return r.status >= 300 ? falhou(o_que, r) : feito(`OS nº ${os.numero}: ${s("etapa")}`);
    }
  }
  return resp(`ferramenta ${nome}`, { erro: "Ferramenta desconhecida." });
}
