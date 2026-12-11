/**
 * Cadastro de produtos por foto (pedido do Lucas, 11/12/2026, "igual a maquininha da InfinitePay"): a pessoa fotografa
 * uns 10 produtos e diz "cadastra esses produtos". O modelo só LÊ a foto (nome, marca, tamanho, código de barras se der
 * para ler); o Gesthor confere o que já existe, acha o NCM na hora, pergunta os preços, mostra o resumo e cadastra no "sim".
 */
import type { ChamarApi } from "./ferramentas.js";
import type { ModeloIa, ParteMensagem } from "./ia.js";
import type { RespostaAtalho } from "./atalhoArquivo.js";
import { resolverNcm, tipoImagem } from "./atalhoFoto.js";

interface ProdutoFoto { nome: string; codigo_barras: string | null; preco: number | null; ncm: string | null; ja_existe: string | null }
interface Pendente { produtos: ProdutoFoto[]; expira: number }
const PENDENTES = new Map<string, Pendente>();
const VALIDADE = 30 * 60_000;
const SIM = /^(sim|s|pode|podes|isso|ok|okay|certo|claro|confirmo|manda|cadastra|faz|vai|bora|beleza|blz)\b/i;
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const centavos = (v: unknown) => Math.round((typeof v === "string" ? Number(v.replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".")) : Number(v)) * 100) || 0;

const INSTRUCAO = `Você lê a foto de produtos de uma loja brasileira (prateleira, balcão, mercadoria em cima da mesa) para cadastrar no sistema.
Liste CADA produto diferente que aparece, uma vez só (10 latas iguais = 1 produto). Escreva o nome como vai na etiqueta: produto + marca + sabor/variação + tamanho com unidade (ex.: "Chocolate KitKat ao leite 41,5 g", "Refrigerante Coca-Cola lata 350 ml"). Não invente marca nem tamanho que não dá para ler.
Se o código de barras (EAN, 8 a 14 números) estiver legível, copie; senão null. Se tiver preço escrito na foto (etiqueta), use; senão null.
Responda SÓ com JSON: {"produtos":[{"nome":"","codigo_barras":null,"preco":null}],"duvidas":["o que não deu para ler"]}`;

function lerJson(t: string): { produtos: ProdutoFoto[]; duvidas: string[] } | null {
  const i = t.indexOf("{"), f = t.lastIndexOf("}");
  if (i < 0 || f <= i) return null;
  try {
    const j = JSON.parse(t.slice(i, f + 1)) as { produtos?: Record<string, unknown>[]; duvidas?: unknown[] };
    const produtos = (j.produtos ?? [])
      .map((p) => ({ nome: String(p.nome ?? "").trim().slice(0, 120), codigo_barras: /^\d{8,14}$/.test(String(p.codigo_barras ?? "")) ? String(p.codigo_barras) : null, preco: p.preco == null || p.preco === "" ? null : centavos(p.preco) || null, ncm: null, ja_existe: null }))
      .filter((p) => p.nome.length >= 3);
    return { produtos, duvidas: (j.duvidas ?? []).filter((d): d is string => typeof d === "string" && !!d.trim()).slice(0, 3) };
  } catch {
    return null;
  }
}

async function falar(modelo: ModeloIa, sistema: string, usuario: string | ParteMensagem[], sinal?: AbortSignal) {
  let t = "";
  for await (const p of modelo.responder([{ role: "system", content: sistema }, { role: "user", content: usuario }], sinal)) if (typeof p === "string") t += p;
  return t;
}

function resumo(p: Pendente, duvidas: string[] = []): { texto: string; pronto: boolean } {
  const linhas = p.produtos.map((x, i) => `| ${i + 1} | ${x.nome}${x.codigo_barras ? ` (${x.codigo_barras})` : ""} | ${x.preco ? reais(x.preco) : "**falta o preço**"} | ${x.ncm ?? "—"} |${x.ja_existe ? ` já cadastrado como "${x.ja_existe}"` : ""}`);
  const novos = p.produtos.filter((x) => !x.ja_existe);
  const semPreco = novos.filter((x) => !x.preco);
  const pronto = novos.length > 0 && !semPreco.length;
  return {
    pronto,
    texto: [
      `Vi ${p.produtos.length === 1 ? "1 produto" : `${p.produtos.length} produtos`} na foto:`,
      `| # | Produto | Preço | NCM |\n|---|---|---|---|\n${linhas.join("\n")}`,
      duvidas.length ? `Não li com certeza: ${duvidas.join("; ")}.` : "",
      p.produtos.some((x) => x.ja_existe) ? "Os que já estão no cadastro eu não repito." : "",
      !novos.length
        ? "Todos já estão cadastrados. Não tem nada novo para cadastrar."
        : semPreco.length
          ? `Qual o preço de venda de cada um? Pode mandar assim: "${semPreco.slice(0, 2).map((x) => `${x.nome.split(" ").slice(0, 2).join(" ").toLowerCase()} 5,00`).join(", ")}". Se quiser corrigir um nome, é só dizer.`
          : `Posso cadastrar ${novos.length === 1 ? "esse produto" : `os ${novos.length}`}? O NCM sai sugerido: confira com a nota de compra.`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

/** Trata a foto de produtos (ou a resposta sobre ela). null = não é com ele. `quem` = empresa:usuário:conversa. */
export async function atalhoProdutos(o: { quem: string; mensagem: string; arquivos: { nome: string; base64: string }[]; chamar: ChamarApi; modelo: ModeloIa; agora: number; sinal?: AbortSignal; avisar?: (t: string) => Promise<void> }): Promise<RespostaAtalho | null> {
  for (const [k, v] of PENDENTES) if (v.expira < o.agora) PENDENTES.delete(k);
  const msg = o.mensagem.trim();
  if (o.arquivos.length) {
    PENDENTES.delete(o.quem);
    if (!/cadastr|produto/i.test(msg) || /nota|caderno|servi[çc]o|emit|lan[çc]a|compra|fornecedor/i.test(msg)) return null;
    const fotos = o.arquivos.filter((a) => /\.(jpe?g|png|webp|heic)$/i.test(a.nome)).slice(0, 4);
    if (!fotos.length) return null;
    await o.avisar?.("Olhando os produtos da foto");
    const lido = lerJson(await falar(o.modelo, INSTRUCAO, [{ type: "text", text: `Pedido: ${msg}` }, ...fotos.map((a) => ({ type: "image_url" as const, image_url: { url: `data:${tipoImagem(a.base64, a.nome.split(".").pop()!.toLowerCase())};base64,${a.base64}` } }))], o.sinal));
    if (!lido || !lido.produtos.length) return null;
    const p: Pendente = { produtos: lido.produtos.slice(0, 40), expira: o.agora + VALIDADE };
    await o.avisar?.("Conferindo o cadastro e o NCM");
    for (const x of p.produtos) {
      const r = await o.chamar(`/v1/produtos?limite=3&q=${encodeURIComponent(x.codigo_barras ?? x.nome)}`);
      const achado = (Array.isArray(r.json) ? (r.json as { descricao: string; codigo?: string | null }[]) : [])[0];
      if (achado && (x.codigo_barras || achado.descricao.toLowerCase() === x.nome.toLowerCase())) x.ja_existe = achado.descricao;
      if (!x.ja_existe) x.ncm = await resolverNcm(x.nome, o.chamar, o.modelo, o.sinal).catch(() => null);
    }
    PENDENTES.set(o.quem, p);
    const r = resumo(p, lido.duvidas);
    return { texto: r.texto, feitos: [], pediuOk: true };
  }
  const p = PENDENTES.get(o.quem);
  if (!p) return null;
  if (/^(cancela|deixa|esquece|n[ãa]o)[.! ]*$/i.test(msg)) {
    PENDENTES.delete(o.quem);
    return { texto: "Tudo bem, não cadastrei nada.", feitos: [], pediuOk: false };
  }
  const atual = resumo(p);
  if (atual.pronto && msg.length <= 60 && SIM.test(msg)) {
    PENDENTES.delete(o.quem); // antes de gravar: dois "sim" não cadastram duas vezes
    const feitos: string[] = [], falhas: string[] = [];
    for (const x of p.produtos.filter((y) => !y.ja_existe)) {
      const r = await o.chamar("/v1/produtos", "POST", { descricao: x.nome, preco: x.preco, ...(x.ncm ? { ncm: x.ncm } : {}), ...(x.codigo_barras ? { codigos: [x.codigo_barras] } : {}), controla_estoque: true });
      if (r.status < 300) feitos.push(x.nome);
      else falhas.push(`${x.nome}: ${String((r.json as { mensagem?: string } | null)?.mensagem ?? r.status)}`);
    }
    return {
      texto: `${feitos.length ? `Cadastrei ${feitos.length === 1 ? "1 produto" : `${feitos.length} produtos`}: ${feitos.join(", ")}.` : "Nenhum produto foi cadastrado."}${falhas.length ? `\n\nNão entrou:\n${falhas.map((f) => `- ${f}`).join("\n")}` : ""}\n\nO estoque começa em zero: quando a mercadoria chegar, lance a nota de compra que a quantidade entra sozinha.`,
      feitos: feitos.length ? [`feito: ${feitos.length} produto(s) cadastrado(s)`] : [],
      pediuOk: false,
    };
  }
  // preços, nomes corrigidos ou itens tirados: o modelo aplica a resposta na lista
  const dados = p.produtos.map((x, i) => ({ n: i + 1, nome: x.nome, preco: x.preco ? x.preco / 100 : null }));
  const t = await falar(o.modelo, 'Você atualiza uma lista de produtos com a resposta da pessoa. Aplique só o que ela disse: preço (em reais), nome corrigido ou produto removido. Responda SÓ com JSON: {"produtos":[{"n":1,"nome":"","preco":0.00}],"assunto":"lista|outro"}. Se a resposta não tem a ver com a lista, "assunto":"outro".', `Lista: ${JSON.stringify(dados)}\nResposta: "${msg}"`, o.sinal);
  let j: { produtos?: { n: number; nome?: string; preco?: unknown }[]; assunto?: string } = {};
  try {
    j = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
  } catch {
    return null;
  }
  if (j.assunto === "outro" || !Array.isArray(j.produtos)) return null;
  const novos: ProdutoFoto[] = [];
  for (const q of j.produtos) {
    const x = p.produtos[q.n - 1];
    if (!x) continue;
    novos.push({ ...x, nome: (q.nome ?? x.nome).trim().slice(0, 120) || x.nome, preco: q.preco == null ? x.preco : centavos(q.preco) || x.preco });
  }
  if (novos.length) p.produtos = novos;
  p.expira = o.agora + VALIDADE;
  return { texto: resumo(p).texto, feitos: [], pediuOk: true };
}
