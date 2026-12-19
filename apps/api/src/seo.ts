/**
 * SEO do site do Gesthor (19/12/2026). O site é uma SPA com rotas por #, e o Google e os buscadores de IA (ChatGPT, Perplexity,
 * Bing) quase não executam JavaScript: sem isto, eles viam uma página vazia. A API devolve a página inicial e /solucoes/<ramo>
 * com título, descrição, endereço canônico, dados estruturados (schema.org) e o texto da página dentro de #raiz. O React
 * substitui esse texto ao abrir, então quem usa vê o site de sempre.
 * O texto vem de seo.json, gravado pelo build do web (plugin "gesthor-seo" em apps/web/vite.config.ts) a partir de ramos.ts.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface RamoSeo {
  id: string;
  nome: string;
  titulo: string;
  chamada: string;
  destaques: string[];
  solucao: boolean;
  foto: string;
  pessoas: { quem: string; frase: string; passos: { titulo: string; texto: string }[] }[];
  ia: string;
  numeros: [string, string][];
  recursos: { grupo: string; itens: string[] }[];
}

export const SITE_GESTHOR = new Set(["gesthor.rangeltech.net", "www.gesthor.rangeltech.net", "caixai.rangeltech.net"]);
const CANON = "https://gesthor.rangeltech.net";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

let cache: { arq: string; ramos: RamoSeo[] } | null = null;
export function ramosSeo(pastaWeb: string): RamoSeo[] {
  const arq = join(pastaWeb, "seo.json");
  if (cache?.arq === arq) return cache.ramos;
  if (!existsSync(arq)) return [];
  try {
    const ramos = (JSON.parse(readFileSync(arq, "utf8")) as { ramos: RamoSeo[] }).ramos ?? [];
    cache = { arq, ramos };
    return ramos;
  } catch {
    return [];
  }
}

export const FAQ_GESTHOR: [string, string][] = [
  ["O que é o Gesthor?", "Gesthor é o sistema de gestão com inteligência artificial da Rangel Tech para pequeno comércio: frente de caixa, estoque, financeiro, nota fiscal, Pix, delivery e um assistente de IA, o Sócio, que atende no WhatsApp e responde com os números da empresa."],
  ["Quanto custa o Gesthor?", "O plano Essencial começa em R$ 129,90 por mês, com 3 dias de teste grátis. Todo plano tem todas as funções; o que muda é o porte (lojas e caixas)."],
  ["O Gesthor emite nota fiscal?", "Sim: NFC-e e NF-e em todos os estados e NFS-e pelo emissor nacional, direto do caixa, sem custo por nota, já com a reforma tributária (IBS e CBS)."],
  ["O Gesthor funciona sem internet?", "Funciona. O caixa continua vendendo quando a internet cai e sincroniza sozinho quando ela volta."],
  ["Para quais negócios o Gesthor serve?", "Mercado e conveniência, restaurante, bar e delivery, distribuidora e atacado, oficina e auto center, clínica, salão e estética, técnico em campo, loja de roupa, farmácia, academia, escola e assistência técnica."],
  ["Quem faz o Gesthor?", "A Rangel Tech (RANGEL TECHNOLOGIA E INFORMACAO LTDA, CNPJ 65.505.647/0001-10), empresa de software de Trindade, na Grande Goiânia (GO), fundada por Lucas Rangel. Avaliações de clientes em avaliacoes-gesthor.rangeltech.net."],
];

function ld(pagina: string, nome: string, desc: string, ramo?: RamoSeo): string {
  const app = {
    "@type": "SoftwareApplication", "@id": `${CANON}/#app`, name: "Gesthor", applicationCategory: "BusinessApplication",
    operatingSystem: "Windows, Android, Web", url: `${CANON}/`, description: "Sistema de gestão com IA para pequeno comércio: caixa que vende sem internet, nota fiscal nos 27 estados, Pix no seu banco, delivery e IA no WhatsApp.",
    offers: { "@type": "Offer", price: "129.90", priceCurrency: "BRL", description: "Plano Essencial por mês, 3 dias de teste grátis" },
    publisher: { "@type": "Organization", name: "Rangel Tech", url: "https://rangeltech.net", founder: { "@type": "Person", name: "Lucas Rangel" } },
    sameAs: ["https://rangeltech.net/gesthor/", "https://avaliacoes-gesthor.rangeltech.net/"],
  };
  const grafo: object[] = [app, { "@type": "WebPage", url: pagina, name: nome, description: desc, about: { "@id": `${CANON}/#app` } }];
  if (!ramo) grafo.push({ "@type": "FAQPage", mainEntity: FAQ_GESTHOR.map(([q, r]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: r } })) });
  return `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": grafo }).replace(/</g, "\\u003c")}</script>`;
}

function corpoInicio(ramos: RamoSeo[]): string {
  const lista = ramos.map((r) => `<li><a href="/solucoes/${r.id}">Gesthor para ${esc(r.nome.toLowerCase())}</a>: ${esc(r.chamada)}</li>`).join("");
  return `<main id="seo-estatico"><h1>Gesthor: sistema de caixa, nota fiscal, Pix e delivery com IA</h1>
<p>Frente de caixa que vende sem internet, NFC-e, NF-e e NFS-e sem custo por nota, Pix e boleto direto no seu banco, mesas, delivery e o Sócio, a IA que atende no WhatsApp e responde com os números da sua empresa. Um sistema só, por um preço fechado: plano Essencial a partir de R$ 129,90 por mês, com 3 dias de teste grátis.</p>
<h2>Para cada tipo de negócio</h2><ul>${lista}</ul>
<h2>Perguntas frequentes</h2>${FAQ_GESTHOR.map(([q, r]) => `<h3>${esc(q)}</h3><p>${esc(r)}</p>`).join("")}
<p><a href="https://avaliacoes-gesthor.rangeltech.net/">Avaliações de clientes do Gesthor</a> · <a href="https://rangeltech.net/gesthor/">Gesthor na Rangel Tech</a> · WhatsApp (62) 99967-1998</p></main>`;
}

function corpoRamo(r: RamoSeo, ramos: RamoSeo[]): string {
  const pessoas = r.pessoas.map((p) => `<h2>${esc(p.quem)}</h2><p>${esc(p.frase)}</p><ul>${p.passos.map((x) => `<li><b>${esc(x.titulo)}</b>: ${esc(x.texto)}</li>`).join("")}</ul>`).join("");
  const recursos = r.recursos.map((g) => `<h3>${esc(g.grupo)}</h3><ul>${g.itens.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`).join("");
  const numeros = r.numeros.map(([n, t]) => `<li><b>${esc(n)}</b> ${esc(t)}</li>`).join("");
  const outros = ramos.filter((x) => x.id !== r.id).map((x) => `<a href="/solucoes/${x.id}">${esc(x.nome)}</a>`).join(" · ");
  return `<main id="seo-estatico"><p><a href="/">Gesthor</a> › ${esc(r.nome)}</p><h1>Gesthor para ${esc(r.nome.toLowerCase())}: ${esc(r.titulo)}</h1>
<p>${esc(r.chamada)}</p>${numeros ? `<ul>${numeros}</ul>` : ""}<ul>${r.destaques.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>
${pessoas}<h2>Tudo o que o Gesthor faz em ${esc(r.nome.toLowerCase())}</h2>${recursos}<p>${esc(r.ia)}</p>
<p>Plano Essencial a partir de R$ 129,90 por mês, com 3 dias de teste grátis. <a href="https://avaliacoes-gesthor.rangeltech.net/">Avaliações de clientes</a>.</p>
<p>Outros negócios: ${outros}</p></main>`;
}

/** HTML da página com o conteúdo para robôs, ou null quando o caminho não é página de SEO. */
export function paginaSeo(pastaWeb: string, caminho: string): string | null {
  const arqIndex = join(pastaWeb, "index.html");
  if (!existsSync(arqIndex)) return null;
  const ramos = ramosSeo(pastaWeb);
  let titulo: string, desc: string, url: string, corpo: string, json: string;
  if (caminho === "/" || caminho === "/index.html") {
    titulo = "Gesthor · Sistema de caixa, nota fiscal, Pix e delivery com IA";
    desc = "Sistema de gestão com IA para pequeno comércio: caixa que vende sem internet, NFC-e, NF-e e NFS-e sem custo por nota, Pix no seu banco, delivery e IA no WhatsApp. Teste 3 dias grátis.";
    url = `${CANON}/`;
    corpo = corpoInicio(ramos);
    json = ld(url, titulo, desc);
  } else {
    const m = /^\/solucoes\/([a-z0-9-]+)\/?$/.exec(caminho);
    const r = m ? ramos.find((x) => x.id === m[1]) : undefined;
    if (!r) return null;
    titulo = `Gesthor para ${r.nome.toLowerCase()} · sistema com nota fiscal e IA`;
    desc = r.chamada.length > 155 ? `${r.chamada.slice(0, 152)}...` : r.chamada;
    url = `${CANON}/solucoes/${r.id}`;
    corpo = corpoRamo(r, ramos);
    json = ld(url, titulo, desc, r);
  }
  const tags = `<title>${esc(titulo)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${url}">`
    + `<meta property="og:url" content="${url}"><meta property="og:image" content="${CANON}/icone-512.png">${json}`;
  return readFileSync(arqIndex, "utf8")
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace(/<meta name="description"[^>]*>/, "")
    // assets do build são relativos (base "./"): em /solucoes/<ramo> viram absolutos, sem <base> (que quebraria as âncoras #)
    .replace(/(src|href)="\.\//g, '$1="/')
    .replace("</head>", `${tags}</head>`)
    .replace('<div id="raiz"></div>', `<div id="raiz">${corpo}</div>`);
}

export function sitemapGesthor(pastaWeb: string): string[] {
  return [`${CANON}/`, ...ramosSeo(pastaWeb).map((r) => `${CANON}/solucoes/${r.id}`)];
}
