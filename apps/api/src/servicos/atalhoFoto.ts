/**
 * Foto do serviço feito (caderno, ordem de serviço, orçamento à mão) → nota de produto e nota de serviço (spec 94 §10).
 * O modelo só LÊ a foto e devolve os itens. Quem separa, soma, confere o CNPJ na Receita, confere o NCM na tabela oficial,
 * mostra o resumo e emite é o Gesthor, pela mesma API da tela e só depois do "sim". Foto de nota de compra vai para o agente.
 */
import { documentoValido, uuidv7 } from "@caixai/core";
import type { ChamarApi } from "./ferramentas.js";
import type { ModeloIa, ParteMensagem } from "./ia.js";
import type { RespostaAtalho } from "./atalhoArquivo.js";

export interface ItemFoto { descricao: string; tipo: "servico" | "peca"; quantidade: number; valor_unitario: number; ncm: string | null }
export interface LeituraFoto {
  assunto: "notas" | "compra" | "outro";
  itens: ItemFoto[];
  /** Somas que a pessoa escreveu na folha (para apontar quando não bate). */
  somas: { valor: number; de: "servico" | "peca" | "tudo" }[];
  documento: string | null;
  cliente: string | null;
  pagamento: string | null;
  referencia: string | null;
  duvidas: string[];
}
interface Cliente { id?: string; nome: string; documento: string; telefone?: string | null; email?: string | null; endereco?: Record<string, string | null> | null }
interface Pendente { leitura: LeituraFoto; cliente: Cliente | null; venda: string; pronto: boolean; expira: number }

const PENDENTES = new Map<string, Pendente>();
const VALIDADE = 30 * 60_000;
const SIM = /^(sim|s|pode|podes|isso|ok|okay|certo|claro|confirmo|confirmado|manda|emite|emitir|faz|faça|vai|bora|beleza|blz)\b/i;
const MUDA = /\b(n[ãa]o|cancela|espera|muda|troca|altera|tira|s[óo]\s+(a|o|as|os)|menos|exceto|sem\s+[oa]|mas|por[ée]m|corrige|valor)\b/i;
const FORMAS: [RegExp, string, string][] = [[/pix/i, "pix", "Pix"], [/dinheiro|esp[ée]cie/i, "dinheiro", "dinheiro"], [/d[ée]bito/i, "cartao_debito", "cartão de débito"], [/cr[ée]dito|cart[ãa]o/i, "cartao_credito", "cartão de crédito"]];
const dig = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const simples = (v: string) => v.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const recusa = (j: unknown, status: number) => String((j as { mensagem?: string } | null)?.mensagem ?? `erro ${status}`);
const centavos = (v: unknown) => Math.round((typeof v === "string" ? Number(v.replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".")) : Number(v)) * 100) || 0;
const total = (l: ItemFoto[]) => l.reduce((t, i) => t + Math.round(i.quantidade * i.valor_unitario), 0);

const FORMATO = `Responda SÓ com um JSON, sem texto antes ou depois:
{"assunto":"notas|compra|outro","itens":[{"descricao":"","tipo":"servico|peca","quantidade":1,"valor_unitario":0.00,"ncm":"8 números ou null"}],"somas":[{"valor":0.00,"de":"servico|peca|tudo"}],"documento":"CPF ou CNPJ do cliente ou null","cliente":"nome ou null","pagamento":"pix|dinheiro|debito|credito|null","referencia":"veículo, equipamento ou null","duvidas":["o que você não conseguiu ler com certeza"]}`;
const INSTRUCAO = `Você lê a foto de uma anotação de trabalho (caderno, ordem de serviço, orçamento) de uma empresa brasileira e devolve os itens.
- assunto "notas": serviço ou venda feita PARA um cliente. "compra": nota, cupom ou boleto de um FORNECEDOR. "outro": não é nada disso.
- tipo "servico": mão de obra ("troca de", "serviço", "limpeza", "instalação"). tipo "peca": produto ou material. Uma lista só com nomes de peças é de produtos, mesmo que as mesmas palavras apareçam nos serviços.
- Escreva cada item em português correto e completo (ex.: "troca coxinho cambio e tira quadro" vira "Troca do coxim do câmbio com retirada do quadro"). Não invente item nem valor.
- "60 cada 2 = 120" é quantidade 2 e valor_unitario 60. valor_unitario em reais com ponto (110.00).
- Inclua TODOS os itens com valor, mesmo os que ficaram fora da soma escrita. Copie em "somas" os totais que a pessoa escreveu.
- Ignore o que está riscado. ncm só para peça: o código de 8 números da NCM que melhor serve (peça de carro sem código próprio: 87089990); se não souber, null.
- "duvidas": só leitura incerta (letra ilegível, palavra que pode ser outra), em poucas palavras. Não comente somas nem o que você já resolveu.
${FORMATO}`;

/** Tipo da imagem pelo conteúdo (o nome do arquivo mente: o WhatsApp manda PNG como .jpeg e o modelo recusa). */
export function tipoImagem(base64: string, ext = ""): string {
  const b = Buffer.from(base64.slice(0, 24), "base64");
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (b.subarray(0, 3).toString("latin1") === "GIF") return "image/gif";
  return ext.startsWith("jp") ? "image/jpeg" : `image/${ext || "jpeg"}`;
}

export function lerJsonFoto(t: string): LeituraFoto | null {
  const ini = t.indexOf("{"), fim = t.lastIndexOf("}");
  if (ini < 0 || fim <= ini) return null;
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(t.slice(ini, fim + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const lista = <T>(x: unknown) => (Array.isArray(x) ? (x as T[]) : []);
  const txt = (x: unknown) => (typeof x === "string" && x.trim() && x.trim().toLowerCase() !== "null" ? x.trim() : null);
  const itens = lista<Record<string, unknown>>(j.itens)
    .map((i) => ({ descricao: (txt(i.descricao) ?? "").slice(0, 120), tipo: i.tipo === "peca" ? ("peca" as const) : ("servico" as const), quantidade: Math.max(Number(i.quantidade) || 1, 0.001), valor_unitario: centavos(i.valor_unitario), ncm: /^\d{8}$/.test(dig(i.ncm)) ? dig(i.ncm) : null }))
    .filter((i) => i.descricao.length >= 2 && i.valor_unitario > 0);
  const doc = dig(j.documento);
  return {
    assunto: j.assunto === "notas" || j.assunto === "compra" ? j.assunto : "outro",
    itens,
    somas: lista<Record<string, unknown>>(j.somas).map((s) => ({ valor: centavos(s.valor), de: s.de === "servico" || s.de === "peca" ? (s.de as "servico" | "peca") : ("tudo" as const) })).filter((s) => s.valor > 0),
    documento: documentoValido(doc) ? doc : null,
    cliente: txt(j.cliente),
    pagamento: FORMAS.find(([re]) => re.test(String(j.pagamento ?? "")))?.[1] ?? null,
    referencia: txt(j.referencia)?.slice(0, 80) ?? null,
    duvidas: lista<string>(j.duvidas).filter((d) => typeof d === "string" && d.trim()).map((d) => d.trim().replace(/[.;]+$/, "").slice(0, 160)).slice(0, 3),
  };
}

async function perguntar(modelo: ModeloIa, partes: string | ParteMensagem[], sinal?: AbortSignal): Promise<LeituraFoto | null> {
  let t = "";
  for await (const p of modelo.responder([{ role: "system", content: INSTRUCAO }, { role: "user", content: partes }], sinal)) if (typeof p === "string") t += p;
  return lerJsonFoto(t);
}

/** CPF/CNPJ e forma de pagamento que a pessoa digitou valem mais que o que o modelo leu. */
function completarPeloTexto(l: LeituraFoto, msg: string) {
  for (const m of msg.matchAll(/\d[\d.\-/ ]{9,20}\d/g)) if (documentoValido(dig(m[0]))) l.documento = dig(m[0]);
  const f = FORMAS.find(([re]) => re.test(msg));
  if (f) l.pagamento = f[1];
}

async function acharCliente(l: LeituraFoto, chamar: ChamarApi): Promise<{ cliente: Cliente | null; aviso: string }> {
  if (!l.documento) return { cliente: null, aviso: "" };
  const r = await chamar(`/v1/clientes?q=${l.documento}`);
  const achado = r.status === 200 ? (r.json as Cliente[]).find((c) => c.documento === l.documento) : undefined;
  if (achado) return { cliente: achado, aviso: "" };
  if (l.documento.length !== 14) return { cliente: l.cliente ? { nome: l.cliente, documento: l.documento } : null, aviso: l.cliente ? "" : "Como é o nome do cliente desse CPF?" };
  const f = await chamar(`/v1/cnpj/${l.documento}`);
  if (f.status !== 200) return { cliente: null, aviso: recusa(f.json, f.status) };
  const x = f.json as { razao: string; situacao: string; telefone: string | null; email: string | null; ie: string | null; endereco: Record<string, string | null> };
  return { cliente: { nome: x.razao, documento: l.documento, telefone: x.telefone, email: x.email, endereco: { ...x.endereco, ie: x.ie } }, aviso: x.situacao && x.situacao !== "ATIVA" ? `Atenção: esse CNPJ está ${x.situacao.toLowerCase()} na Receita.` : "" };
}

/**
 * NCM resolvido na hora, sem tabela chumbada (vale daqui a 10 anos, com a tabela que estiver vigente):
 *  1. a base aprendida com notas de compra e produtos (nome do dia a dia -> NCM), se já viu esse nome;
 *  2. senão o modelo diz a posição (4 dígitos) e escolhe o código dentro da lista OFICIAL vigente dessa posição.
 * Nunca sai código fora da tabela; a nota mostra "confira com a nota de compra".
 */
export async function resolverNcm(descricao: string, chamar: ChamarApi, modelo: ModeloIa | null, sinal?: AbortSignal): Promise<string | null> {
  const lista = async (q: string) => {
    const r = await chamar(`/v1/fiscal/ncm?limite=80&q=${encodeURIComponent(q)}`);
    return (r.status === 200 ? ((r.json as { itens?: { codigo: string; nome: string; apelido?: string }[] }).itens ?? []) : []);
  };
  const aprendido = (await lista(descricao)).find((x) => x.apelido);
  if (aprendido) return aprendido.codigo;
  if (!modelo) return null;
  const falar = async (t: string) => {
    let r = "";
    for await (const p of modelo.responder([{ role: "user", content: t }], sinal)) if (typeof p === "string") r += p;
    return r;
  };
  const posicao = /\b(\d{4})\b/.exec(await falar(`Classificação fiscal brasileira (NCM/SH). Qual é a POSIÇÃO de 4 dígitos do produto "${descricao}"? Pense pelas Regras Gerais de Interpretação do SH (peça de veículo costuma ser 8708; filtros 8421; válvulas 8481). Responda só os 4 dígitos.`))?.[1];
  if (!posicao) return null;
  const opcoes = await lista(posicao);
  if (!opcoes.length) return null;
  const escolha = /\b(\d{8})\b/.exec(await falar(`Produto: "${descricao}". Escolha o NCM mais específico desta lista OFICIAL vigente (posição ${posicao}). Responda só os 8 dígitos.\n${opcoes.map((o) => `${o.codigo} ${o.nome}`).join("\n")}`))?.[1];
  return escolha && opcoes.some((o) => o.codigo === escolha) ? escolha : null;
}

async function resumir(p: Pendente, chamar: ChamarApi, curto = false, modelo: ModeloIa | null = null): Promise<string> {
  const l = p.leitura;
  const { cliente, aviso } = await acharCliente(l, chamar);
  p.cliente = cliente;
  for (const i of l.itens) if (i.tipo === "peca" && i.ncm && (await chamar(`/v1/fiscal/ncm/${i.ncm}`)).status !== 200) i.ncm = null;
  // peça sem NCM: resolve na hora (base aprendida ou posição + lista oficial); só pergunta o que não der
  for (const i of l.itens) if (i.tipo === "peca" && !i.ncm) i.ncm = await resolverNcm(i.descricao, chamar, modelo).catch(() => null);
  const serv = l.itens.filter((i) => i.tipo === "servico"), pec = l.itens.filter((i) => i.tipo === "peca");
  const linha = (i: ItemFoto) => `| ${i.descricao}${i.quantidade === 1 ? "" : ` (${i.quantidade.toLocaleString("pt-BR")} x ${reais(i.valor_unitario)})`} | ${reais(Math.round(i.quantidade * i.valor_unitario))} |`;
  const tabela = (t: string, li: ItemFoto[]) => (li.length ? `**${t}: ${reais(total(li))}**\n\n| Item | Valor |\n|---|---|\n${li.map(linha).join("\n")}` : "");
  const valorDe = { servico: total(serv), peca: total(pec), tudo: total(l.itens) };
  const diferencas = l.somas
    .filter((s) => ![valorDe.servico, valorDe.peca, valorDe.tudo].includes(s.valor))
    .map((s) => {
      const alvo = valorDe[s.de], dif = alvo - s.valor;
      const fora = l.itens.find((i) => Math.round(i.quantidade * i.valor_unitario) === dif);
      return `**A soma não bate:** na folha está ${reais(s.valor)}, mas os itens dão ${reais(alvo)}.${fora ? ` O que ficou de fora é "${fora.descricao}" (${reais(dif)}).` : ""} Vou usar ${reais(alvo)}; se não for para cobrar, me diga o que tirar.`;
    });
  const falta = [
    !p.cliente ? (aviso || "Me manda o CPF ou CNPJ do cliente.") : "",
    !l.pagamento ? "Como o cliente pagou? (Pix, dinheiro, débito ou crédito)" : "",
    ...pec.filter((i) => !i.ncm).map((i) => `Qual é o NCM de "${i.descricao}"? Está na nota de compra da peça.`),
  ].filter(Boolean);
  p.pronto = !falta.length;
  const notas = [serv.length ? "nota de serviço" : "", pec.length ? "nota de produto" : ""].filter(Boolean).join(" e ");
  // mesma folha mandada de novo: nota autorizada nos últimos 30 dias com o mesmo valor
  const ja = await chamar("/v1/notas?status=autorizada").catch(() => null);
  const desde = Date.now() - 30 * 86_400_000;
  const iguais = (Array.isArray(ja?.json) ? (ja.json as { modelo: number; numero: number; total: number; momento: number; cliente: string | null }[]) : []).filter(
    (n) => n.momento >= desde && ((n.modelo === 0 && serv.length && n.total === valorDe.servico) || (n.modelo !== 0 && pec.length && n.total === valorDe.peca)),
  );
  const repetida = iguais.length
    ? `**Atenção:** já tem nota emitida com esse mesmo valor: ${iguais.map((n) => `${n.modelo === 0 ? "serviço" : "produto"} nº ${n.numero} de ${reais(n.total)} em ${new Date(n.momento).toLocaleDateString("pt-BR")}${n.cliente ? ` para ${n.cliente}` : ""}`).join("; ")}. Se é o mesmo carro, não precisa emitir de novo. Se é outro, siga.`
    : "";
  // depois da primeira resposta, fala só o que mudou e o que falta (quem escreve no caderno não lê a tabela de novo)
  if (curto)
    return [
      p.cliente ? `Cliente: **${p.cliente.nome}**.${aviso ? ` ${aviso}` : ""}${l.pagamento ? ` Pagamento: ${FORMAS.find((f) => f[1] === l.pagamento)![2]}.` : ""}` : "",
      repetida,
      falta.length ? `Falta só isto:\n${falta.join("\n")}` : `Tudo certo: ${serv.length ? `nota de serviço de ${reais(valorDe.servico)}` : ""}${serv.length && pec.length ? " e " : ""}${pec.length ? `nota de produto de ${reais(valorDe.peca)}` : ""}. Posso emitir? São notas de verdade, no total de ${reais(valorDe.tudo)}.`,
    ]
      .filter(Boolean)
      .join("\n\n");
  return [
    `Li a foto${l.referencia ? ` (${l.referencia})` : ""}. Separei assim:`,
    tabela("Serviços (nota de serviço)", serv),
    tabela("Peças (nota de produto)", pec),
    pec.some((i) => i.ncm) ? `NCM que vou usar: ${pec.filter((i) => i.ncm).map((i) => `${i.descricao} ${i.ncm}`).join("; ")}. Confira com a nota de compra.` : "",
    p.cliente ? `Cliente: **${p.cliente.nome}**.${aviso ? ` ${aviso}` : ""}${l.pagamento ? ` Pagamento: ${FORMAS.find((f) => f[1] === l.pagamento)![2]}.` : ""}` : "",
    ...diferencas,
    l.duvidas.length ? `Não li com certeza: ${l.duvidas.join("; ")}.` : "",
    repetida,
    falta.length ? falta.join("\n") : `Posso emitir a ${notas}? São notas de verdade, no total de ${reais(valorDe.tudo)}.`,
  ].filter(Boolean).join("\n\n");
}

async function executar(p: Pendente, chamar: ChamarApi, pdf: (notaId: string, nome: string) => Promise<string | null>): Promise<RespostaAtalho & { refazer: boolean }> {
  const feitos: string[] = [], linhas: string[] = [];
  const parar = (t: string) => ({ texto: [...linhas, t, "Nada se perdeu: resolva isso e me diga \"pode\" que eu continuo daqui."].join("\n\n"), feitos, pediuOk: true, refazer: true });
  const l = p.leitura, c = p.cliente!;
  const cfg = await chamar("/v1/fiscal/config");
  if (cfg.status !== 200) return parar(`Não consegui abrir os dados fiscais: ${recusa(cfg.json, cfg.status)}`);
  const conf = cfg.json as { regime: string | null; ambiente: number; certificado: unknown; nfse?: { ctribnac_padrao: string | null; ambiente: number } };
  if (!conf.certificado) return parar("Falta o certificado digital da empresa. Coloque em Notas › Configuração.");
  const serv = l.itens.filter((i) => i.tipo === "servico"), pec = l.itens.filter((i) => i.tipo === "peca");
  if (serv.length && !conf.nfse?.ctribnac_padrao) return parar("Falta o código do serviço da empresa. Preencha em Notas › Configuração › Nota de serviço.");
  if (!c.id) {
    const r = await chamar("/v1/clientes", "POST", { nome: c.nome.slice(0, 120), documento: c.documento, telefone: c.telefone ?? null, email: c.email ?? null, endereco: c.endereco ?? null });
    if (r.status >= 300) return parar(`Não consegui cadastrar o cliente: ${recusa(r.json, r.status)}`);
    c.id = (r.json as { id: string }).id;
    feitos.push(`feito: cliente ${c.nome} cadastrado`);
  }
  if (pec.length) {
    const m = await chamar("/v1/fiscal/modelos");
    if (m.status === 200 && !(m.json as { padrao?: unknown }[]).some((x) => x.padrao)) {
      if (conf.regime !== "mei" && conf.regime !== "simples") return parar("Falta o modelo de imposto das peças. Cadastre em Notas › Impostos.");
      const n = await chamar("/v1/fiscal/modelos", "POST", { nome: "Venda comum", perfil: { icms: "tributado", aliq_icms_bp: 0, pis_cofins: "tributado" }, padrao: true });
      if (n.status >= 300) return parar(`Não consegui criar o modelo de imposto: ${recusa(n.json, n.status)}`);
    }
  }
  // o preço da venda sai do cadastro: usa o item que já existe com esse nome e preço, ou cadastra
  const itens: { produto_id: string; quantidade: number }[] = [];
  for (const i of l.itens) {
    const tipo = i.tipo === "servico" ? "servico" : "produto";
    const r = await chamar(`/v1/produtos?q=${encodeURIComponent(simples(i.descricao))}&limite=50`);
    const achados = (Array.isArray(r.json) ? r.json : ((r.json as { itens?: unknown[] } | null)?.itens ?? [])) as { id: string; descricao: string; preco: number; tipo?: string }[];
    let id = achados.find((x) => simples(x.descricao) === simples(i.descricao) && x.preco === i.valor_unitario && (x.tipo ?? tipo) === tipo)?.id;
    if (!id) {
      const n = await chamar("/v1/produtos", "POST", { descricao: i.descricao, preco: i.valor_unitario, tipo, controla_estoque: false, ...(tipo === "produto" ? { ncm: i.ncm } : { ctribnac: conf.nfse!.ctribnac_padrao }) });
      if (n.status >= 300) return parar(`Não consegui cadastrar "${i.descricao}": ${recusa(n.json, n.status)}`);
      id = (n.json as { id: string }).id;
    }
    itens.push({ produto_id: id, quantidade: Math.round(i.quantidade * 1000) });
  }
  const corpoVenda = { id: p.venda, cliente_id: c.id, itens, pagamentos: [{ forma: l.pagamento!, valor: total(l.itens) }] };
  let v = await chamar("/v1/vendas", "POST", corpoVenda);
  if (v.status === 409 && (v.json as { erro?: string }).erro === "caixa_fechado") {
    const ab = await chamar("/v1/caixa/abrir", "POST", { valor_abertura: 0 });
    if (ab.status >= 300) return parar(`O caixa está fechado e não consegui abrir: ${recusa(ab.json, ab.status)}`);
    feitos.push("feito: caixa aberto");
    v = await chamar("/v1/vendas", "POST", corpoVenda);
  }
  if (v.status >= 300) return parar(`A venda não entrou: ${recusa(v.json, v.status)}`);
  feitos.push(`feito: venda de ${reais(total(l.itens))} registrada`);

  let pendencia = "";
  const emitir = async (rotulo: string, valor: number, caminho: string, corpo?: unknown) => {
    const r = await chamar(caminho, "POST", corpo);
    const j = (r.json ?? {}) as { id?: string; status?: string; erro?: string; motivo?: string; mensagem?: string; chave?: string; erros?: { codigo: string; descricao: string }[] };
    if (j.erro === "ja_tem_nota" || j.erro === "venda_ja_tem_nfse") { linhas.push(`**${rotulo}** (${reais(valor)}): já estava emitida.`); return; }
    if (r.status < 300 && j.status === "autorizada" && j.id) {
      feitos.push(`feito: ${rotulo.toLowerCase()} de ${reais(valor)} emitida`);
      const url = await pdf(j.id, `${rotulo} ${c.nome.split(" ").slice(0, 2).join(" ")}.pdf`).catch(() => null);
      if (url) feitos.push(`arquivo: ${rotulo}.pdf|${url}`);
      linhas.push(`**${rotulo}** (${reais(valor)}): autorizada. Chave ${j.chave}.`);
      return;
    }
    pendencia ||= rotulo;
    const motivo = j.erros?.map((e) => e.descricao).join("; ") || j.motivo || j.mensagem || `erro ${r.status}`;
    linhas.push(`**${rotulo}** (${reais(valor)}): ${j.status === "pendente" ? "a Receita não respondeu, ficou pendente" : `não saiu. ${motivo}`}`);
  };
  if (pec.length) await emitir("Nota de produto", total(pec), c.documento.length === 14 || c.endereco ? `/v1/vendas/${p.venda}/nfe` : `/v1/vendas/${p.venda}/nfce`);
  if (serv.length) {
    const desc = `${l.referencia ? `${l.referencia}. ` : ""}${serv.map((i) => `${i.descricao}: ${reais(Math.round(i.quantidade * i.valor_unitario)).replace(/ /g, " ")}`).join("; ")}.`;
    await emitir("Nota de serviço", total(serv), "/v1/nfse", { venda_id: p.venda, ctribnac: conf.nfse!.ctribnac_padrao, descricao: desc.slice(0, 2000) });
  }
  if (pendencia) return parar(`Falta resolver: ${pendencia.toLowerCase()}.`);
  const teste = (pec.length && conf.ambiente !== 1) || (serv.length && conf.nfse?.ambiente !== 1) ? "\n\n_A empresa está no ambiente de teste: a nota não vale de verdade. Para valer, ligue a produção em Notas › Configuração._" : "";
  return { texto: `Pronto.\n\n${linhas.join("\n\n")}${teste}`, feitos, pediuOk: false, refazer: false };
}

/** Trata a foto (ou a resposta sobre ela), ou devolve null para o agente assumir. `quem` = empresa:usuário:conversa. */
export async function atalhoFoto(o: { quem: string; mensagem: string; arquivos: { nome: string; base64: string }[]; chamar: ChamarApi; modelo: ModeloIa; pdf: (notaId: string, nome: string) => Promise<string | null>; agora: number; sinal?: AbortSignal; avisar?: (t: string) => Promise<void> }): Promise<RespostaAtalho | null> {
  for (const [k, v] of PENDENTES) if (v.expira < o.agora) PENDENTES.delete(k);
  const msg = o.mensagem.trim();
  if (o.arquivos.length) {
    PENDENTES.delete(o.quem);
    const a = o.arquivos[0]!;
    const ext = /\.(jpe?g|png|webp)$/i.exec(a.nome)?.[1]?.toLowerCase();
    if (o.arquivos.length !== 1 || !ext) return null;
    if (/cadastr|lan[çc]a|entrada|compr(a|ei)|fornecedor|pagar|boleto/i.test(msg)) return null;
    await o.avisar?.("Lendo a foto");
    const leitura = await perguntar(o.modelo, [{ type: "text", text: `Pedido da pessoa: ${msg}` }, { type: "image_url", image_url: { url: `data:${tipoImagem(a.base64, ext)};base64,${a.base64}` } }], o.sinal);
    if (!leitura || leitura.assunto !== "notas" || !leitura.itens.length) {
      console.log(`ia foto: segue para o agente (${!leitura ? "leitura sem JSON" : `assunto ${leitura.assunto}, ${leitura.itens.length} itens`})`);
      return null;
    }
    completarPeloTexto(leitura, msg);
    const p: Pendente = { leitura, cliente: null, venda: uuidv7(), pronto: false, expira: o.agora + VALIDADE };
    const texto = await resumir(p, o.chamar, false, o.modelo);
    PENDENTES.set(o.quem, p);
    return { texto, feitos: [], pediuOk: true };
  }
  const p = PENDENTES.get(o.quem);
  if (!p) return null;
  if (p.pronto && msg.length <= 60 && SIM.test(msg) && !MUDA.test(msg)) {
    PENDENTES.delete(o.quem); // antes de gravar: dois "sim" seguidos não emitem duas vezes
    await o.avisar?.("Emitindo as notas");
    const r = await executar(p, o.chamar, o.pdf);
    if (r.refazer) PENDENTES.set(o.quem, { ...p, expira: o.agora + VALIDADE });
    return { texto: r.texto, feitos: r.feitos, pediuOk: r.pediuOk };
  }
  if (/^(cancela|deixa|esquece|n[ãa]o)[.! ]*$/i.test(msg)) {
    PENDENTES.delete(o.quem);
    return { texto: "Tudo bem, não emiti nada.", feitos: [], pediuOk: false };
  }
  // só o dado que faltava (CNPJ, forma de pagamento): não precisa do modelo
  const antes = JSON.stringify(p.leitura);
  const nova = structuredClone(p.leitura);
  completarPeloTexto(nova, msg);
  if (JSON.stringify(nova) === antes || MUDA.test(msg)) {
    const dados = { ...p.leitura, itens: p.leitura.itens.map((i) => ({ ...i, valor_unitario: i.valor_unitario / 100 })), somas: p.leitura.somas.map((s) => ({ ...s, valor: s.valor / 100 })) };
    const r = await perguntar(o.modelo, `Estes são os dados já lidos da foto:\n${JSON.stringify(dados)}\n\nA pessoa respondeu: "${msg}"\n\nAplique só o que ela pediu e devolva o JSON inteiro. Se a resposta não tem a ver com essas notas, devolva "assunto":"outro".`, o.sinal);
    if (!r || r.assunto !== "notas" || !r.itens.length) return null;
    completarPeloTexto(r, msg);
    p.leitura = r;
  } else p.leitura = nova;
  p.expira = o.agora + VALIDADE;
  return { texto: await resumir(p, o.chamar, true, o.modelo), feitos: [], pediuOk: true };
}
