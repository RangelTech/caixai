/**
 * Pacote de ferramentas do dia a dia do Sócio (pedido do Lucas, 11/12/2026): a parte fiscal inteira (emitir, cancelar,
 * corrigir, inutilizar, devolver, mandar a nota, ver por que rejeitou, NCM do produto) e a operação (venda, estoque, caixa,
 * receber e pagar, ordem de serviço). Mesmo contrato das outras ações: chama a API com o token de quem pede (permissão por
 * tela vale igual), e toda gravação vem em dois passos (sem `confirmado: true` só mostra o que vai fazer).
 * Assim o modelo do dia a dia (Qwen) resolve sem precisar do agente.
 */
import type { FerramentaModelo } from "./ia.js";
import type { ChamarApi } from "./ferramentas.js";
import { executarGestao2, FERRAMENTAS_GESTAO_2, NOMES_GESTAO_2 } from "./acoesGestao2.js";
import { executarGestao3, FERRAMENTAS_GESTAO_3, NOMES_GESTAO_3 } from "./acoesGestao3.js";

const CONFIRMADO = { type: "boolean", description: "false = só mostrar o que vai ser feito (não grava). true = executar; use SÓ depois que o usuário disse sim ao resumo." };
const obj = (props: Record<string, unknown>, obrig: string[] = [], acao = true) => ({
  type: "object",
  properties: acao ? { ...props, confirmado: CONFIRMADO } : props,
  required: acao ? [...obrig, "confirmado"] : obrig,
  additionalProperties: false,
});
const TIPO_NOTA = { type: "string", enum: ["nfce", "nfe", "nfse"], description: "nfce = cupom do consumidor; nfe = nota de produto para empresa; nfse = nota de serviço" };
const reais = { type: "number", description: "Valor em reais (ex.: 125.5)" };
const fn = (name: string, description: string, parameters: object): FerramentaModelo => ({ type: "function", function: { name, description, parameters: parameters as Record<string, unknown> } });

export const FERRAMENTAS_GESTAO: FerramentaModelo[] = [
  // ---------- leitura ----------
  fn("detalhe_nota", "Mostra uma nota emitida pelo número: situação, motivo da rejeição (com o código da SEFAZ ou da Receita), chave, eventos (cancelamento, correção) e o link do PDF.", obj({ tipo: TIPO_NOTA, numero: { type: "integer" } }, ["tipo", "numero"], false)),
  fn("situacao_fiscal", "Como está a emissão de notas da loja: SEFAZ no ar ou fora, certificado (dias para vencer), notas pendentes, contingência esperando transmissão e avisos.", obj({}, [], false)),
  fn("buscar_venda", "Procura vendas pelo número, pelo nome do cliente ou por um item vendido. Devolve número, data, total, situação e se tem nota.", obj({ termo: { type: "string" } }, ["termo"], false)),
  // ---------- fiscal ----------
  fn("emitir_nota_da_venda", "Emite a nota de uma venda já feita: nfce (consumidor), nfe (empresa com CNPJ e endereço) ou nfse (a parte de serviço da venda).", obj({ venda: { type: "integer", description: "Número da venda" }, tipo: TIPO_NOTA }, ["venda", "tipo"])),
  fn("emitir_nota_servico", "Emite uma nota de serviço (NFS-e) avulsa, sem venda: para quem (CPF ou CNPJ e nome), o que foi feito e o valor.", obj({ documento: { type: "string", description: "CPF ou CNPJ do tomador" }, nome: { type: "string" }, descricao: { type: "string" }, valor: reais }, ["documento", "nome", "descricao", "valor"])),
  fn("cancelar_nota", "Cancela uma nota autorizada (NFC-e, NF-e ou NFS-e). Prazos: NFC-e 30 min, NF-e 24 h; fora do prazo, explique a devolução.", obj({ tipo: TIPO_NOTA, numero: { type: "integer" }, motivo: { type: "string", description: "Mínimo 15 letras" } }, ["tipo", "numero", "motivo"])),
  fn("carta_correcao", "Carta de correção da NF-e: corrige texto (endereço, descrição, observação). NUNCA valor, imposto, quantidade, CNPJ ou data.", obj({ numero: { type: "integer", description: "Número da NF-e" }, texto: { type: "string", description: "O que está sendo corrigido, mínimo 15 letras" } }, ["numero", "texto"])),
  fn("inutilizar_numeracao", "Inutiliza números de NF-e ou NFC-e que foram pulados e nunca vão ser usados (exigência da SEFAZ).", obj({ tipo: { type: "string", enum: ["nfce", "nfe"] }, serie: { type: "integer" }, inicio: { type: "integer" }, fim: { type: "integer" }, justificativa: { type: "string", description: "Mínimo 15 letras" } }, ["tipo", "serie", "inicio", "fim", "justificativa"])),
  fn("devolver_nota", "Nota de devolução de uma NF-e emitida (o cliente devolveu a mercadoria). Use quando passou o prazo de cancelar.", obj({ numero: { type: "integer", description: "Número da NF-e original" }, motivo: { type: "string" } }, ["numero", "motivo"])),
  fn("enviar_nota", "Manda a nota (PDF e XML) para o cliente por e-mail ou WhatsApp.", obj({ tipo: TIPO_NOTA, numero: { type: "integer" }, canal: { type: "string", enum: ["email", "whatsapp"] }, para: { type: "string", description: "E-mail ou WhatsApp; vazio = o do cadastro" } }, ["tipo", "numero", "canal"])),
  fn("definir_ncm_produto", "Grava o NCM (8 números) no cadastro de um produto. Ache o código antes com buscar_ncm; nunca invente.", obj({ produto: { type: "string" }, ncm: { type: "string" } }, ["produto", "ncm"])),
  // ---------- operação ----------
  fn("cancelar_venda", "Cancela uma venda (volta o estoque; se tiver NFC-e autorizada no prazo, cancele a nota antes).", obj({ venda: { type: "integer" }, motivo: { type: "string" } }, ["venda", "motivo"])),
  fn("ajustar_estoque", "Acerta o estoque de um produto: soma ou tira unidades (contagem, quebra, vencido, perda).", obj({ produto: { type: "string" }, quantidade: { type: "number", description: "Positivo soma, negativo tira (em unidades)" }, motivo: { type: "string" } }, ["produto", "quantidade", "motivo"])),
  fn("receber_de_cliente", "Dá baixa num pagamento do cliente (fiado, crediário, boleto pago por fora): abate dos títulos mais antigos.", obj({ cliente: { type: "string" }, valor: reais, forma: { type: "string", enum: ["dinheiro", "pix", "cartao_debito", "cartao_credito", "boleto", "outro"] } }, ["cliente", "valor", "forma"])),
  fn("pagar_conta", "Marca como paga uma conta a pagar em aberto (procura pela descrição ou fornecedor).", obj({ conta: { type: "string" }, forma: { type: "string", enum: ["dinheiro", "pix", "cartao_debito", "cartao_credito", "boleto", "outro"] } }, ["conta", "forma"])),
  fn("movimentar_caixa", "Sangria (tira dinheiro do caixa) ou suprimento (põe troco) no caixa aberto.", obj({ tipo: { type: "string", enum: ["sangria", "suprimento"] }, valor: reais, motivo: { type: "string" } }, ["tipo", "valor"])),
  fn("abrir_ordem_servico", "Abre uma ordem de serviço: cliente, o que entrou (carro, aparelho...) e o defeito relatado.", obj({ cliente: { type: "string" }, equipamento: { type: "string" }, defeito: { type: "string" }, placa: { type: "string" } }, ["cliente", "equipamento", "defeito"])),
  // segundo pacote (spec 97 §1.4)
  ...FERRAMENTAS_GESTAO_2,
  // terceiro pacote (spec 97 §1.4.3): food, delivery, agenda, orçamento e pedido, imposto, escola
  ...FERRAMENTAS_GESTAO_3,
];
export const NOMES_GESTAO = new Set(FERRAMENTAS_GESTAO.map((f) => f.function.name));

const MODELO: Record<string, number> = { nfce: 65, nfe: 55, nfse: 0 };
const NOME_TIPO: Record<string, string> = { nfce: "NFC-e", nfe: "NF-e", nfse: "nota de serviço" };
const r$ = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const lista = <T>(j: unknown, ...chaves: string[]): T[] => (Array.isArray(j) ? (j as T[]) : (chaves.map((k) => (j as Record<string, unknown> | null)?.[k]).find(Array.isArray) as T[] | undefined) ?? []);
const msg = (j: unknown) => String((j as { mensagem?: string; erros?: { descricao: string }[]; motivo?: string } | null)?.mensagem ?? (j as { erros?: { codigo: string; descricao: string }[] })?.erros?.map((e) => `${e.codigo} ${e.descricao}`).join("; ") ?? (j as { motivo?: string })?.motivo ?? "");
const resp = (resumo: string, conteudo: unknown) => ({ resumo, conteudo: JSON.stringify(conteudo).slice(0, 12_000) });

export async function executarGestao(nome: string, argumentosJson: string, chamar: ChamarApi): Promise<{ resumo: string; conteudo: string }> {
  let a: Record<string, unknown> = {};
  try {
    a = argumentosJson ? (JSON.parse(argumentosJson) as Record<string, unknown>) : {};
  } catch {
    return resp("pedido inválido", { erro: "Argumentos inválidos (JSON)." });
  }
  const s = (k: string) => (typeof a[k] === "string" ? (a[k] as string).trim() : "");
  const n = (k: string) => (typeof a[k] === "number" ? (a[k] as number) : Number(s(k)) || 0);
  const cent = (k: string) => Math.round(n(k) * 100);
  const ok = a.confirmado === true;
  const previa = (o_que: string) => resp(`vou ${o_que} (esperando sua confirmação)`, { nao_gravado: true, vai_fazer: o_que, instrucao: "Mostre ao usuário em uma frase e pergunte se pode fazer. Só chame de novo com confirmado=true depois do sim." });
  const falhou = (o_que: string, r: { status: number; json: unknown }) => resp(`${o_que} (não deu)`, { erro: r.status === 403 ? "Este usuário não tem permissão para isso." : msg(r.json) || `falhou (${r.status})`, detalhe: r.json });
  const feito = (o_que: string, extra: unknown = {}) => resp(`feito: ${o_que}`, { feito: true, ...(extra as object) });

  const acharNota = async (tipo: string, numero: number) => {
    const r = await chamar("/v1/notas");
    const l = lista<{ id: string; modelo: number; numero: number; serie: number; status: string; total: number; chave: string | null; cliente: string | null; motivo: string | null }>(r.json);
    const x = l.filter((x) => x.modelo === MODELO[tipo] && x.numero === numero);
    return x.find((y) => y.status === "autorizada") ?? x[0] ?? null;
  };
  const acharVenda = async (numero: number) => {
    const r = await chamar(`/v1/vendas?q=${numero}`);
    return lista<{ id: string; numero: number; total: number; status: string; cliente: string | null }>(r.json, "vendas", "itens").find((v) => v.numero === numero) ?? null;
  };
  const acharProduto = async (termo: string) => {
    const r = await chamar(`/v1/produtos?limite=5&q=${encodeURIComponent(termo)}`);
    return lista<{ id: string; descricao: string; ncm: string | null }>(r.json, "itens", "produtos");
  };
  const acharCliente = async (termo: string) => {
    const r = await chamar(`/v1/clientes?limite=5&q=${encodeURIComponent(termo)}`);
    return lista<{ id: string; nome: string; documento: string | null }>(r.json, "clientes", "itens");
  };
  const tipo = s("tipo");
  if (["detalhe_nota", "emitir_nota_da_venda", "cancelar_nota", "enviar_nota"].includes(nome) && !(tipo in MODELO)) return resp("tipo de nota", { erro: "Diga se é nfce, nfe ou nfse." });

  switch (nome) {
    case "detalhe_nota": {
      const x = await acharNota(tipo, n("numero"));
      if (!x) return resp(`${NOME_TIPO[tipo]} nº ${n("numero")} (não achei)`, { erro: "Não achei essa nota nesta loja." });
      const d = await chamar(`/v1/notas/${x.id}`);
      return resp(`${NOME_TIPO[tipo]} nº ${x.numero}`, { ...(d.json as object), pdf: x.status === "autorizada" || x.status === "cancelada" ? `/v1/notas/${x.id}?pdf=1` : null });
    }
    case "situacao_fiscal": {
      const [st, av, cf] = await Promise.all([chamar("/v1/fiscal/sefaz"), chamar("/v1/fiscal/avisos"), chamar("/v1/fiscal/config")]);
      const c = cf.json as { regime?: string; ambiente?: number; certificado?: unknown; nfse?: { ambiente?: number } } | null;
      return resp("situação fiscal da loja", { sefaz: st.json, avisos: av.json, regime: c?.regime, nota_de_produto: c?.ambiente === 1 ? "produção" : "teste (homologação)", nota_de_servico: c?.nfse?.ambiente === 1 ? "produção" : "teste (homologação)", certificado: c?.certificado ?? "sem certificado" });
    }
    case "buscar_venda": {
      const r = await chamar(`/v1/vendas?q=${encodeURIComponent(s("termo"))}`);
      return resp(`vendas "${s("termo")}"`, lista(r.json, "vendas", "itens").slice(0, 20));
    }
    case "emitir_nota_da_venda": {
      const v = await acharVenda(n("venda"));
      if (!v) return resp(`venda nº ${n("venda")} (não achei)`, { erro: "Não achei essa venda." });
      const o_que = `emitir a ${NOME_TIPO[tipo]} da venda nº ${v.numero} (${r$(v.total)}${v.cliente ? `, ${v.cliente}` : ""})`;
      if (!ok) return previa(o_que);
      const r = tipo === "nfse" ? await chamar("/v1/nfse", "POST", { venda_id: v.id }) : await chamar(`/v1/vendas/${v.id}/${tipo}`, "POST", {});
      const j = r.json as { status?: string; numero?: number; chave?: string; id?: string };
      if (r.status >= 300 || (j.status && j.status !== "autorizada")) return falhou(o_que, r);
      return feito(`${NOME_TIPO[tipo]} da venda nº ${v.numero} autorizada`, { chave: j.chave, pdf: j.id ? `/v1/notas/${j.id}?pdf=1` : null });
    }
    case "emitir_nota_servico": {
      const valor = cent("valor");
      if (valor < 1 || s("descricao").length < 5) return resp("nota de serviço (faltam dados)", { erro: "Preciso do valor e da descrição do serviço." });
      const o_que = `emitir a nota de serviço de ${r$(valor)} para ${s("nome")} (${s("documento")}): "${s("descricao")}"`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/nfse", "POST", { tomador: { documento: s("documento"), nome: s("nome") }, descricao: s("descricao"), valor });
      const j = r.json as { status?: string; chave?: string; id?: string };
      if (r.status >= 300 || j.status !== "autorizada") return falhou(o_que, r);
      return feito(`nota de serviço de ${r$(valor)} autorizada`, { chave: j.chave, pdf: j.id ? `/v1/notas/${j.id}?pdf=1` : null });
    }
    case "cancelar_nota": {
      const x = await acharNota(tipo, n("numero"));
      if (!x) return resp(`${NOME_TIPO[tipo]} nº ${n("numero")} (não achei)`, { erro: "Não achei essa nota." });
      if (x.status !== "autorizada") return resp(`${NOME_TIPO[tipo]} nº ${x.numero} está ${x.status}`, { erro: `Só nota autorizada se cancela; esta está ${x.status}.` });
      if (s("motivo").length < 15) return resp("cancelamento (falta o motivo)", { erro: "O motivo precisa de pelo menos 15 letras." });
      const o_que = `cancelar a ${NOME_TIPO[tipo]} nº ${x.numero} de ${r$(x.total)}${x.cliente ? ` (${x.cliente})` : ""}. Motivo: "${s("motivo")}". Vale na Receita e não dá para desfazer`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/notas/${x.id}/cancelar`, "POST", { motivo: s("motivo") });
      if (r.status >= 300) return falhou(o_que, r);
      return feito(`${NOME_TIPO[tipo]} nº ${x.numero} cancelada`, r.json);
    }
    case "carta_correcao": {
      const x = await acharNota("nfe", n("numero"));
      if (!x) return resp(`NF-e nº ${n("numero")} (não achei)`, { erro: "Não achei essa NF-e." });
      const o_que = `mandar carta de correção da NF-e nº ${x.numero}: "${s("texto")}"`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/notas/${x.id}/correcao`, "POST", { texto: s("texto") });
      return r.status >= 300 ? falhou(o_que, r) : feito(`carta de correção da NF-e nº ${x.numero} registrada`, r.json);
    }
    case "inutilizar_numeracao": {
      const t = s("tipo");
      if (t !== "nfce" && t !== "nfe") return resp("inutilização", { erro: "Só NF-e e NFC-e têm inutilização." });
      const o_que = `inutilizar ${NOME_TIPO[t]} série ${n("serie")}, números ${n("inicio")} a ${n("fim")}. Motivo: "${s("justificativa")}"`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/fiscal/inutilizacoes", "POST", { modelo: MODELO[t], serie: n("serie"), inicio: n("inicio"), fim: n("fim"), justificativa: s("justificativa") });
      return r.status >= 300 ? falhou(o_que, r) : feito(`números ${n("inicio")} a ${n("fim")} inutilizados`, r.json);
    }
    case "devolver_nota": {
      const x = await acharNota("nfe", n("numero"));
      if (!x) return resp(`NF-e nº ${n("numero")} (não achei)`, { erro: "Não achei essa NF-e." });
      const o_que = `emitir a nota de devolução da NF-e nº ${x.numero} (${r$(x.total)}). Motivo: "${s("motivo")}"`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/notas/devolucao", "POST", { tipo: "venda", origem_id: x.id, motivo: s("motivo") });
      return r.status >= 300 ? falhou(o_que, r) : feito(`devolução da NF-e nº ${x.numero} emitida`, r.json);
    }
    case "enviar_nota": {
      const x = await acharNota(tipo, n("numero"));
      if (!x) return resp(`${NOME_TIPO[tipo]} nº ${n("numero")} (não achei)`, { erro: "Não achei essa nota." });
      const o_que = `mandar a ${NOME_TIPO[tipo]} nº ${x.numero} por ${s("canal") === "email" ? "e-mail" : "WhatsApp"}${s("para") ? ` para ${s("para")}` : " para o contato do cadastro"}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/notas/${x.id}/enviar`, "POST", { canal: s("canal"), ...(s("para") ? { para: s("para") } : {}) });
      return r.status >= 300 ? falhou(o_que, r) : feito(`${NOME_TIPO[tipo]} nº ${x.numero} enviada`);
    }
    case "definir_ncm_produto": {
      const ncm = s("ncm").replace(/\D/g, "");
      const of = await chamar(`/v1/fiscal/ncm/${ncm}`);
      if (ncm.length !== 8 || of.status !== 200) return resp(`NCM ${s("ncm")} (não existe)`, { erro: "Esse NCM não está na tabela vigente. Procure com buscar_ncm." });
      const p = (await acharProduto(s("produto")))[0];
      if (!p) return resp(`produto "${s("produto")}" (não achei)`, { erro: "Produto não encontrado." });
      const o_que = `gravar o NCM ${ncm} (${(of.json as { nome?: string }).nome ?? ""}) no produto "${p.descricao}"${p.ncm ? ` (hoje está ${p.ncm})` : ""}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/produtos/${p.id}`, "PATCH", { ncm });
      return r.status >= 300 ? falhou(o_que, r) : feito(`NCM ${ncm} no produto "${p.descricao}"`);
    }
    case "cancelar_venda": {
      const v = await acharVenda(n("venda"));
      if (!v) return resp(`venda nº ${n("venda")} (não achei)`, { erro: "Não achei essa venda." });
      const o_que = `cancelar a venda nº ${v.numero} de ${r$(v.total)}${v.cliente ? ` (${v.cliente})` : ""}. Motivo: "${s("motivo")}"`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/vendas/${v.id}/cancelar`, "POST", { motivo: s("motivo") });
      return r.status >= 300 ? falhou(o_que, r) : feito(`venda nº ${v.numero} cancelada`, r.json);
    }
    case "ajustar_estoque": {
      const p = (await acharProduto(s("produto")))[0];
      if (!p) return resp(`produto "${s("produto")}" (não achei)`, { erro: "Produto não encontrado." });
      const q = n("quantidade");
      if (!q) return resp("ajuste de estoque", { erro: "Diga quantas unidades somar ou tirar." });
      const o_que = `${q > 0 ? "somar" : "tirar"} ${Math.abs(q)} no estoque de "${p.descricao}". Motivo: "${s("motivo")}"`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/estoque/movimentos", "POST", { tipo: "ajuste", motivo: s("motivo") || "ajuste pelo Sócio", itens: [{ produto_id: p.id, quantidade: Math.round(q * 1000) }] });
      return r.status >= 300 ? falhou(o_que, r) : feito(`estoque de "${p.descricao}" ajustado`);
    }
    case "receber_de_cliente": {
      const c = (await acharCliente(s("cliente")))[0];
      if (!c) return resp(`cliente "${s("cliente")}" (não achei)`, { erro: "Cliente não encontrado." });
      const valor = cent("valor");
      const o_que = `dar baixa de ${r$(valor)} recebidos de ${c.nome} (${s("forma")}), abatendo dos títulos mais antigos`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/receber/recebimentos", "POST", { cliente_id: c.id, valor, forma: s("forma") });
      return r.status >= 300 ? falhou(o_que, r) : feito(`recebidos ${r$(valor)} de ${c.nome}`, r.json);
    }
    case "pagar_conta": {
      const r0 = await chamar("/v1/pagar?situacao=aberto");
      const contas = lista<{ id: string; descricao: string; fornecedor?: string | null; valor: number; vencimento: string }>(r0.json, "contas", "itens");
      const t = s("conta").toLowerCase();
      const achadas = contas.filter((x) => `${x.descricao} ${x.fornecedor ?? ""}`.toLowerCase().includes(t));
      if (achadas.length !== 1) return resp(`conta "${s("conta")}"`, achadas.length ? { erro: "Achei mais de uma; pergunte qual.", contas: achadas.slice(0, 10) } : { erro: "Não achei conta em aberto com esse nome." });
      const x = achadas[0]!;
      const o_que = `marcar como paga a conta "${x.descricao}" de ${r$(x.valor)} (vence ${x.vencimento}), pago em ${s("forma")}`;
      if (!ok) return previa(o_que);
      const r = await chamar(`/v1/pagar/${x.id}/pagar`, "POST", { forma: s("forma") });
      return r.status >= 300 ? falhou(o_que, r) : feito(`conta "${x.descricao}" paga`);
    }
    case "movimentar_caixa": {
      const valor = cent("valor");
      const o_que = `fazer ${s("tipo")} de ${r$(valor)} no caixa${s("motivo") ? ` (${s("motivo")})` : ""}`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/caixa/movimentos", "POST", { tipo: s("tipo"), valor, ...(s("motivo") ? { motivo: s("motivo") } : {}) });
      return r.status >= 300 ? falhou(o_que, r) : feito(`${s("tipo")} de ${r$(valor)} feita`);
    }
    case "abrir_ordem_servico": {
      const c = (await acharCliente(s("cliente")))[0];
      const o_que = `abrir ordem de serviço para ${c?.nome ?? s("cliente")}: ${s("equipamento")}${s("placa") ? ` (placa ${s("placa")})` : ""}, defeito "${s("defeito")}"`;
      if (!ok) return previa(o_que);
      const r = await chamar("/v1/os", "POST", { ...(c ? { cliente_id: c.id } : { cliente_nome: s("cliente") }), equipamento: s("equipamento"), defeito: s("defeito"), ...(s("placa") ? { placa: s("placa") } : {}) });
      return r.status >= 300 ? falhou(o_que, r) : feito(`ordem de serviço aberta`, r.json);
    }
  }
  if (NOMES_GESTAO_2.has(nome)) return executarGestao2(nome, a, chamar);
  if (NOMES_GESTAO_3.has(nome)) return executarGestao3(nome, a, chamar);
  return resp(`ferramenta ${nome}`, { erro: "Ferramenta desconhecida." });
}

/**
 * Ações pequenas e reversíveis que o Sócio pode fazer sem perguntar quando o dono liga a autonomia (spec 99 §5). Tudo o que
 * mexe em dinheiro, nota fiscal, estoque ou apaga/cancela continua pedindo "sim". `args` decide os casos de meio-termo.
 */
export function acaoPequena(nome: string, args: Record<string, unknown>): boolean {
  const para = String(args.para ?? args.acao ?? args.etapa ?? "");
  switch (nome) {
    case "lancar_na_mesa":
    case "transferir_mesa":
    case "remarcar_agendamento":
    case "marcar_agendamento":
    case "cadastrar_cliente":
    case "editar_cliente":
    case "criar_orcamento":
    case "itens_ordem_servico":
      return true;
    case "situacao_agendamento":
      return para === "confirmado" || para === "em_atendimento" || para === "concluido";
    case "situacao_pedido":
      return para === "em_separacao" || para === "pronto";
    case "andamento_delivery":
      return para === "avancar" || para === "saiu";
    case "etapa_ordem_servico":
      return para === "execucao" || para === "pronta" || para === "orcamento";
    default:
      return false;
  }
}
