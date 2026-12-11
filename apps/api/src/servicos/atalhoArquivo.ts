/**
 * Caminho rápido do Sócio para arquivo enviado no chat (spec 94 §5.7). "Cadastra esse Excel de clientes" e "lança essa
 * nota" (XML da NF-e) não precisam do agente, que leva minutos lendo linha por linha: aqui o Gesthor lê o arquivo, mostra
 * o resumo, e grava depois do "sim" pela mesma API da tela (permissão, validação e auditoria iguais). O que não é
 * reconhecido com certeza devolve null e segue para o agente.
 */
import { documentoValido } from "@caixai/core";
import { lerZip } from "./extrair.js";
import type { ChamarApi } from "./ferramentas.js";

interface ClienteLido { nome: string; documento: string | null; telefone: string | null; email: string | null; observacao: string | null }
type Plano =
  | { tipo: "clientes"; novos: ClienteLido[] }
  | { tipo: "nota"; entradaId: string; numero: number; itens: { n: number; produto_id?: string; novo?: { descricao: string; preco: number; unidade: string }; fator: number }[]; duplicatas: number };
export interface RespostaAtalho { texto: string; feitos: string[]; pediuOk: boolean }

const PENDENTES = new Map<string, { chave: string; plano: Plano; expira: number }>();
const VALIDADE = 30 * 60_000;
const SIM = /^(sim|s|pode|podes|isso|ok|okay|certo|claro|confirmo|confirmado|manda|faz|faça|vai|bora|beleza|blz|cadastra|lança|lanca)\b/i;
const NAO = /\b(n[ãa]o|cancela|espera|para|muda|troca|altera|s[óo]\s+os?|menos|exceto|sem\s+[oa])\b/i;
const dig = (v: string) => v.replace(/\D/g, "");
const chaveNome = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const desescapar = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&");
const qtd = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Primeira aba do .xlsx em linhas e colunas. A posição vem da referência da célula (C2): vazias não aparecem no arquivo. */
export function tabelaXlsx(buf: Buffer): string[][] {
  const z = lerZip(buf, (n) => n === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const strings = [...(z.get("xl/sharedStrings.xml")?.toString("utf8") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => desescapar([...m[1]!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const folha = [...z.keys()].filter((n) => n.startsWith("xl/worksheets/")).sort((a, b) => Number(/(\d+)/.exec(a)![1]) - Number(/(\d+)/.exec(b)![1]))[0];
  if (!folha) return [];
  const linhas: string[][] = [];
  for (const row of z.get(folha)!.toString("utf8").matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cels: string[] = [];
    for (const c of row[1]!.matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const letras = /\br="([A-Z]+)\d+"/.exec(c[1] ?? "")?.[1];
      const col = letras ? [...letras].reduce((t, l) => t * 26 + l.charCodeAt(0) - 64, 0) - 1 : cels.length;
      if (col > 200) continue;
      const v = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? "")?.[1];
      const solto = [...(c[2] ?? "").matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("");
      let txt = /t="s"/.test(c[1] ?? "") && v !== undefined ? (strings[Number(v)] ?? "") : solto ? desescapar(solto) : v !== undefined ? desescapar(v) : "";
      if (/^\d(\.\d+)?E\+?\d+$/i.test(txt)) txt = String(Math.round(Number(txt))); // telefone/CPF guardado como número
      while (cels.length < col) cels.push("");
      cels[col] = txt.trim();
    }
    if (cels.some(Boolean)) linhas.push(cels);
    if (linhas.length > 5001) break;
  }
  return linhas;
}

export function tabelaCsv(buf: Buffer): string[][] {
  let t = buf.toString("utf8");
  if (t.includes("�")) t = buf.toString("latin1");
  t = t.replace(/^﻿/, "");
  const cab = t.split(/\r?\n/, 1)[0] ?? "";
  const sep = [";", "\t", ","].sort((a, b) => cab.split(b).length - cab.split(a).length)[0]!;
  const linhas: string[][] = [];
  let cel = "", linha: string[] = [], aspas = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (aspas) { if (ch === '"') { if (t[i + 1] === '"') { cel += '"'; i++; } else aspas = false; } else cel += ch; }
    else if (ch === '"') aspas = true;
    else if (ch === sep) { linha.push(cel.trim()); cel = ""; }
    else if (ch === "\n") { linha.push(cel.trim()); if (linha.some(Boolean)) linhas.push(linha); linha = []; cel = ""; }
    else if (ch !== "\r") cel += ch;
  }
  linha.push(cel.trim());
  if (linha.some(Boolean)) linhas.push(linha);
  return linhas.slice(0, 5002);
}

/** Colunas pelo cabeçalho, do jeito que o lojista escreve. Null = não é (com certeza) uma lista de clientes. */
export function lerClientes(linhas: string[][]): { lidos: ClienteLido[]; repetidos: number; semNome: number; documentoRuim: number } | null {
  const cabNo = linhas.slice(0, 10).findIndex((l) => l.some((c) => /^(nome|cliente|raz[ãa]o)/i.test(c.trim())) && l.filter(Boolean).length >= 2);
  if (cabNo < 0) return null;
  const cab = linhas[cabNo]!.map(chaveNome);
  const acha = (re: RegExp) => cab.findIndex((c) => re.test(c));
  const cNome = acha(/^(nome|cliente|razao)/), cTel = acha(/celular|whats|telefone|fone|contato/), cDoc = acha(/cpf|cnpj|documento/), cMail = acha(/mail/);
  if (cTel < 0 && cDoc < 0 && cMail < 0) return null;
  // preço, estoque ou código de barras: é outra planilha
  if (cab.some((c) => /preco|estoque|ean|ncm|codigo de barras/.test(c))) return null;
  const outras = cab.map((c, i) => ({ c: linhas[cabNo]![i]!, i })).filter(({ c, i }) => c && ![cNome, cTel, cDoc, cMail].includes(i));
  const vistos = new Map<string, ClienteLido>();
  let repetidos = 0, semNome = 0, documentoRuim = 0;
  for (const l of linhas.slice(cabNo + 1)) {
    const nome = (l[cNome] ?? "").replace(/\s+/g, " ").slice(0, 120);
    if (nome.length < 2) { semNome++; continue; }
    let doc = cDoc >= 0 ? dig(l[cDoc] ?? "") : "";
    if (doc.length > 8 && doc.length < 11) doc = doc.padStart(11, "0"); // o Excel come o zero da frente
    if (doc && !documentoValido(doc)) { documentoRuim++; doc = ""; }
    let tel = cTel >= 0 ? dig(l[cTel] ?? "") : "";
    if (tel.length < 10 || tel.length > 13) tel = "";
    const mail = cMail >= 0 ? (l[cMail] ?? "").trim() : "";
    const obs = outras.map(({ c, i }) => (l[i] ? `${c}: ${l[i]}` : "")).filter(Boolean).join(" · ").slice(0, 500);
    const novo: ClienteLido = { nome, documento: doc || null, telefone: tel || null, email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) ? mail : null, observacao: obs || null };
    const ch = doc ? `d${doc}` : `n${chaveNome(nome)}|${tel.slice(-8)}`;
    const ja = vistos.get(ch);
    if (ja) { repetidos++; ja.telefone ??= novo.telefone; ja.email ??= novo.email; ja.documento ??= novo.documento; }
    else vistos.set(ch, novo);
  }
  return vistos.size ? { lidos: [...vistos.values()], repetidos, semNome, documentoRuim } : null;
}

const recusa = (j: unknown, status: number) => String((j as { mensagem?: string } | null)?.mensagem ?? `erro ${status}`);

async function planejarClientes(linhas: string[][], chamar: ChamarApi): Promise<{ texto: string; plano: Plano | null } | null> {
  const r = lerClientes(linhas);
  if (!r) return null;
  const docs = new Set<string>(), nomes = new Set<string>();
  for (let pagina = 0; pagina < 100; pagina++) {
    const p = await chamar(`/v1/clientes?limite=200&pagina=${pagina}`);
    if (p.status !== 200) return { texto: `Não consegui abrir os clientes: ${recusa(p.json, p.status)}`, plano: null };
    const l = p.json as { nome: string; documento: string | null; telefone: string | null }[];
    for (const c of l) { if (c.documento) docs.add(c.documento); nomes.add(`${chaveNome(c.nome)}|${(c.telefone ?? "").slice(-8)}`); }
    if (l.length < 200) break;
  }
  const novos = r.lidos.filter((c) => !(c.documento && docs.has(c.documento)) && !nomes.has(`${chaveNome(c.nome)}|${(c.telefone ?? "").slice(-8)}`));
  const ja = r.lidos.length - novos.length;
  const semDoc = novos.filter((c) => !c.documento).length, semTel = novos.filter((c) => !c.telefone).length;
  const notas = [
    r.repetidos ? `juntei ${qtd(r.repetidos, "linha repetida", "linhas repetidas")}` : "",
    ja ? `${qtd(ja, "já estava cadastrado", "já estavam cadastrados")}` : "",
    semDoc ? `${semDoc} sem CPF ou CNPJ` : "",
    r.documentoRuim ? `${qtd(r.documentoRuim, "documento inválido (entra sem ele)", "documentos inválidos (entram sem eles)")}` : "",
    semTel ? `${semTel} sem telefone` : "",
    r.semNome ? `${qtd(r.semNome, "linha sem nome ficou", "linhas sem nome ficaram")} de fora` : "",
  ].filter(Boolean);
  const resumo = `Li a planilha: **${qtd(r.lidos.length, "cliente", "clientes")}**${notas.length ? ` (${notas.join("; ")})` : ""}.`;
  if (!novos.length) return { texto: `${resumo}\n\nTodos já estão no sistema. Não tem nada para cadastrar.`, plano: null };
  const ex = novos.slice(0, 5).map((c) => `- ${c.nome}${c.telefone ? ` · ${c.telefone}` : ""}`).join("\n");
  return { texto: `${resumo}\n\n${ex}${novos.length > 5 ? `\n- e mais ${novos.length - 5}` : ""}\n\nPosso cadastrar ${novos.length === 1 ? "esse cliente" : `os ${novos.length}`}?`, plano: { tipo: "clientes", novos } };
}

interface ItemEntrada { n: number; descricao: string; unidade: string; quantidade: number; total: number; fator?: number | null; como?: string | null; produto: { id: string; descricao: string; unidade?: string | null } | null }

async function planejarNota(xml: string, chamar: ChamarApi): Promise<{ texto: string; plano: Plano | null } | null> {
  // importar só abre a conferência: estoque e contas a pagar mudam no lançar, depois do "sim"
  const r = await chamar("/v1/entradas/xml", "POST", { xml });
  if (r.status >= 300) return { texto: `Não deu para lançar essa nota: ${recusa(r.json, r.status)}`, plano: null };
  const e = r.json as { id: string; numero: number; total: number; fornecedor: { nome: string; novo: boolean }; duplicatas: { vencimento?: string; valor?: number }[]; itens: ItemEntrada[] };
  // vem em caixa ou fardo e não sabemos quantas unidades: chutar 1 para 1 estraga o estoque. O agente pergunta.
  const caixa = (u: string) => /^(CX|CXA|FD|FARDO|PCT|PC|PAC|DZ|DUZ|BD|EMB)/i.test(u);
  if (e.itens.some((i) => caixa(i.unidade) && (!i.produto || (i.como !== "lembrado" && (i.fator ?? 1000) === 1000 && !caixa(i.produto.unidade ?? "UN"))))) return null;
  const itens = e.itens.map((i) => {
    const custo = i.quantidade > 0 ? Math.round((i.total * 1000) / i.quantidade) : 0;
    return i.produto
      ? { n: i.n, produto_id: i.produto.id, fator: i.fator ?? 1000 }
      : { n: i.n, novo: { descricao: i.descricao.slice(0, 120), preco: Math.round(custo * 1.3), unidade: (i.unidade || "UN").slice(0, 6) }, fator: 1000 };
  });
  const novos = itens.filter((i) => "novo" in i && i.novo) as { novo: { descricao: string; preco: number } }[];
  const venc = e.duplicatas.map((d) => `${d.valor ? reais(d.valor) : ""}${d.vencimento ? ` em ${d.vencimento.split("-").reverse().join("/")}` : ""}`.trim()).filter(Boolean);
  const partes = [
    `Nota **${e.numero}** de **${e.fornecedor.nome}**${e.fornecedor.novo ? " (fornecedor novo, já cadastrei)" : ""}: ${qtd(e.itens.length, "item", "itens")}, total **${reais(e.total)}**.`,
    e.itens.slice(0, 8).map((i) => `- ${(i.quantidade / 1000).toLocaleString("pt-BR")} ${i.unidade} · ${i.produto ? i.produto.descricao : i.descricao}${i.produto ? "" : " (produto novo)"}`).join("\n") + (e.itens.length > 8 ? `\n- e mais ${e.itens.length - 8}` : ""),
    novos.length ? `Nos produtos novos, coloco o preço de venda com 30% sobre o custo (ex.: ${novos[0]!.novo.descricao} a ${reais(novos[0]!.novo.preco)}). Você muda depois, se quiser.` : "",
    venc.length ? `No contas a pagar: ${venc.join("; ")}.` : "A nota não traz vencimento: entra uma conta no dia da emissão.",
    "Posso dar entrada no estoque e lançar as contas?",
  ].filter(Boolean);
  return { texto: partes.join("\n\n"), plano: { tipo: "nota", entradaId: e.id, numero: e.numero, itens, duplicatas: e.duplicatas.length } };
}

async function executar(p: Plano, chamar: ChamarApi): Promise<RespostaAtalho> {
  if (p.tipo === "nota") {
    const r = await chamar(`/v1/entradas/${p.entradaId}/lancar`, "POST", { itens: p.itens, contas: "duplicatas" });
    if (r.status >= 300) return { texto: `O sistema não aceitou lançar a nota ${p.numero}: ${recusa(r.json, r.status)}`, feitos: [], pediuOk: false };
    const j = r.json as { itens_lancados: number; contas_a_pagar: number };
    return { texto: `Nota ${p.numero} lançada: ${qtd(j.itens_lancados, "item entrou", "itens entraram")} no estoque e ${j.contas_a_pagar === 1 ? "uma conta foi" : `${j.contas_a_pagar} contas foram`} para o contas a pagar.`, feitos: [`feito: entrada da nota ${p.numero}`], pediuOk: false };
  }
  let ok = 0;
  const falhas: string[] = [];
  // de 8 em 8: centenas de clientes em segundos, sem tomar o servidor
  for (let i = 0; i < p.novos.length; i += 8) {
    const rs = await Promise.all(p.novos.slice(i, i + 8).map(async (c) => ({ c, r: await chamar("/v1/clientes", "POST", c) })));
    for (const { c, r } of rs) if (r.status < 300) ok++; else falhas.push(`${c.nome}: ${recusa(r.json, r.status)}`);
  }
  const f = falhas.length ? `\n\n${qtd(falhas.length, "não entrou", "não entraram")}:\n${falhas.slice(0, 10).map((x) => `- ${x}`).join("\n")}` : "";
  return { texto: ok ? `${ok === 1 ? "1 cliente cadastrado" : `${ok} clientes cadastrados`}.${f}` : `Nenhum cliente foi cadastrado.${f}`, feitos: ok ? [`feito: ${qtd(ok, "cliente cadastrado", "clientes cadastrados")}`] : [], pediuOk: false };
}

/** Trata o pedido por aqui, ou devolve null para o agente assumir. `quem` = empresa:usuário:conversa. */
export async function atalhoArquivo(o: { quem: string; mensagem: string; arquivos: { nome: string; base64: string }[]; chamar: ChamarApi; agora: number }): Promise<RespostaAtalho | null> {
  for (const [k, v] of PENDENTES) if (v.expira < o.agora) PENDENTES.delete(k);
  const msg = o.mensagem.trim();
  if (!o.arquivos.length) {
    const pend = PENDENTES.get(o.quem);
    if (!pend || msg.length > 120 || NAO.test(msg) || !SIM.test(msg)) return null;
    PENDENTES.delete(o.quem); // antes de gravar: dois "sim" seguidos não gravam duas vezes
    return executar(pend.plano, o.chamar);
  }
  PENDENTES.delete(o.quem);
  if (o.arquivos.length !== 1) return null;
  const { nome, base64 } = o.arquivos[0]!;
  const buf = Buffer.from(base64, "base64");
  let r: { texto: string; plano: Plano | null } | null = null;
  if (/\.xml$/i.test(nome) && /nota|lan[çc]|entrada|compra/i.test(msg)) r = await planejarNota(buf.toString("utf8"), o.chamar);
  else if (/\.(xlsx|csv)$/i.test(nome) && /cadastr|import|p[õo]e|coloca|sobe/i.test(msg) && !/produto|fornecedor|estoque/i.test(msg)) r = await planejarClientes(/\.csv$/i.test(nome) ? tabelaCsv(buf) : tabelaXlsx(buf), o.chamar);
  if (!r) return null;
  if (r.plano) PENDENTES.set(o.quem, { chave: o.quem, plano: r.plano, expira: o.agora + VALIDADE });
  return { texto: r.texto, feitos: [], pediuOk: !!r.plano };
}
