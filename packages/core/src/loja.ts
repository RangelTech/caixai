/**
 * Loja online de cada cliente (spec 67 §29): endereço automático, tema do modelo fechado (a IA só mexe nestas peças),
 * contraste mínimo de leitura e frete de tabela própria. Puro: vale igual na API, na tela e nos testes.
 */

// ---------------- apelido (subdomínio) ----------------

/** Nomes que nunca viram loja (serviços da casa ou confusos para o cliente). */
export const APELIDOS_RESERVADOS: ReadonlySet<string> = new Set([
  "www",
  "api",
  "app",
  "admin",
  "painel",
  "caixai",
  "loja",
  "lojas",
  "suporte",
  "ajuda",
  "contato",
  "status",
  "mail",
  "email",
  "smtp",
  "ftp",
  "rangeltech",
  "rangel",
  "teste",
  "test",
  "demo",
  "dev",
  "staging",
  "stg",
  "prd",
  "producao",
  "login",
  "entrar",
  "conta",
  "cadastro",
  "pagamento",
  "pagamentos",
  "pix",
  "checkout",
  "carrinho",
  "pedido",
  "pedidos",
  "static",
  "cdn",
  "assets",
  "img",
  "imagens",
  "blog",
  "site",
  "marketplace",
]);

/** "Loja da Juju & Cia." -> "lojadajuju-cia" (sem acento, só a-z 0-9 e hífen, 3 a 40 letras). */
export function apelidoDe(nome: string): string {
  const base = nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " e ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(
      (p) => p && !["ltda", "me", "mei", "eireli", "epp", "sa"].includes(p),
    );
  // nome curto gruda tudo ("loja da juju" -> "lojadajuju"); nome comprido separa as palavras por hífen para ler melhor
  const junto = base.join("");
  const s = junto.length <= 20 ? junto : base.join("-");
  return s.slice(0, 40).replace(/-+$/, "");
}

/** null = válido; senão, o motivo em português. */
export function problemaApelido(apelido: string): string | null {
  if (apelido.length < 3) return "O endereço precisa ter pelo menos 3 letras.";
  if (apelido.length > 40) return "O endereço pode ter no máximo 40 letras.";
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(apelido))
    return "Use só letras minúsculas sem acento, números e hífen (sem hífen no começo ou no fim).";
  if (apelido.includes("--")) return "Não use dois hífens seguidos.";
  if (APELIDOS_RESERVADOS.has(apelido))
    return "Este endereço é reservado. Escolha outro.";
  return null;
}

// ---------------- tema (modelo fechado) ----------------

/** Fontes permitidas (Google Fonts). A IA e o editor só escolhem desta lista. */
export const FONTES_LOJA = [
  "Inter",
  "Poppins",
  "Montserrat",
  "Lora",
  "Playfair Display",
  "Nunito",
  "Raleway",
  "Merriweather",
  "DM Sans",
  "Space Grotesk",
] as const;
export type FonteLoja = (typeof FONTES_LOJA)[number];

export const SECOES_LOJA = [
  "banners",
  "destaques",
  "categorias",
  "mais_vendidos",
  "promocoes",
  "sobre",
  "contato",
] as const;
export type SecaoLoja = (typeof SECOES_LOJA)[number];

export interface BannerLoja {
  titulo: string;
  texto: string | null;
  /** id de foto de produto da própria loja ou imagem enviada pelo lojista (nunca URL de fora). */
  imagem: string | null;
  botao: string | null;
  /** categoria ou produto que o botão abre (id); null = lista de produtos. */
  destino: string | null;
}

export interface TemaLoja {
  cores: { primaria: string; fundo: string; texto: string; destaque: string };
  fonte: FonteLoja;
  logo: string | null;
  banners: BannerLoja[];
  secoes: { tipo: SecaoLoja; visivel: boolean }[];
  textos: {
    titulo: string | null;
    subtitulo: string | null;
    rodape: string | null;
  };
  /** cantos: arredondado (padrão) ou reto */
  cantos: "arredondado" | "reto";
}

export const TEMA_PADRAO: TemaLoja = {
  cores: {
    primaria: "#18181b",
    fundo: "#ffffff",
    texto: "#18181b",
    destaque: "#059669",
  },
  fonte: "Inter",
  logo: null,
  banners: [],
  secoes: SECOES_LOJA.map((tipo) => ({ tipo, visivel: tipo !== "promocoes" })),
  textos: { titulo: null, subtitulo: null, rodape: null },
  cantos: "arredondado",
};

const HEX = /^#[0-9a-f]{6}$/i;
export const corValida = (c: unknown): c is string =>
  typeof c === "string" && HEX.test(c);

function luminancia(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const canal = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * canal((n >> 16) & 255) +
    0.7152 * canal((n >> 8) & 255) +
    0.0722 * canal(n & 255)
  );
}

/** Razão de contraste WCAG (1 a 21). */
export function contraste(a: string, b: string): number {
  const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m) as [
    number,
    number,
  ];
  return (x + 0.05) / (y + 0.05);
}

/** Texto legível sobre o fundo (WCAG AA texto normal = 4,5). */
export const CONTRASTE_MINIMO = 4.5;

/** Preto ou branco, o que ler melhor sobre a cor (texto de botão sobre a cor primária). */
export const textoSobre = (fundo: string) =>
  contraste(fundo, "#ffffff") >= contraste(fundo, "#18181b")
    ? "#ffffff"
    : "#18181b";

/**
 * Deixa o tema seguro: cores inválidas voltam ao padrão, texto ilegível sobre o fundo vira preto ou branco,
 * seções sem repetir e todas presentes, no máximo 3 banners. Devolve o tema e o que foi corrigido (para avisar o lojista).
 */
export function normalizarTema(entrada: Partial<TemaLoja> | null | undefined): {
  tema: TemaLoja;
  ajustes: string[];
} {
  const ajustes: string[] = [];
  const e = entrada ?? {};
  const cores = { ...TEMA_PADRAO.cores };
  for (const k of Object.keys(cores) as (keyof TemaLoja["cores"])[]) {
    const v = e.cores?.[k];
    if (v === undefined) continue;
    if (corValida(v)) cores[k] = v.toLowerCase();
    else ajustes.push(`A cor "${k}" não é válida; ficou a padrão.`);
  }
  if (contraste(cores.texto, cores.fundo) < CONTRASTE_MINIMO) {
    const melhor = textoSobre(cores.fundo);
    ajustes.push(
      `O texto ficaria difícil de ler sobre o fundo; troquei para ${melhor === "#ffffff" ? "branco" : "preto"}.`,
    );
    cores.texto = melhor;
  }
  const fonte = (FONTES_LOJA as readonly string[]).includes(e.fonte ?? "")
    ? (e.fonte as FonteLoja)
    : TEMA_PADRAO.fonte;
  if (e.fonte && fonte !== e.fonte)
    ajustes.push(`A fonte "${e.fonte}" não está disponível; ficou ${fonte}.`);
  const limpar = (t: unknown, max: number) =>
    typeof t === "string"
      ? t
          .replace(/<[^>]*>/g, "")
          .trim()
          .slice(0, max) || null
      : null;
  const banners = (Array.isArray(e.banners) ? e.banners : [])
    .slice(0, 3)
    .map((b) => ({
      titulo: limpar(b?.titulo, 80) ?? "",
      texto: limpar(b?.texto, 200),
      imagem:
        typeof b?.imagem === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(b.imagem)
          ? b.imagem
          : null,
      botao: limpar(b?.botao, 30),
      destino:
        typeof b?.destino === "string" && /^[0-9a-f-]{36}$/i.test(b.destino)
          ? b.destino
          : null,
    }))
    .filter((b) => b.titulo || b.imagem);
  if (Array.isArray(e.banners) && e.banners.length > 3)
    ajustes.push(
      "A loja mostra no máximo 3 banners; fiquei com os 3 primeiros.",
    );
  const vistas = new Set<SecaoLoja>();
  const secoes: TemaLoja["secoes"] = [];
  for (const s of Array.isArray(e.secoes) ? e.secoes : []) {
    if (
      !s ||
      !(SECOES_LOJA as readonly string[]).includes(s.tipo) ||
      vistas.has(s.tipo)
    )
      continue;
    vistas.add(s.tipo);
    secoes.push({ tipo: s.tipo, visivel: s.visivel !== false });
  }
  for (const s of TEMA_PADRAO.secoes)
    if (!vistas.has(s.tipo)) secoes.push({ ...s });
  const tema: TemaLoja = {
    cores,
    fonte,
    logo:
      typeof e.logo === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(e.logo)
        ? e.logo
        : null,
    banners,
    secoes,
    textos: {
      titulo: limpar(e.textos?.titulo, 80),
      subtitulo: limpar(e.textos?.subtitulo, 160),
      rodape: limpar(e.textos?.rodape, 300),
    },
    cantos: e.cantos === "reto" ? "reto" : "arredondado",
  };
  return { tema, ajustes };
}

/** Aplica um pedaço (patch da IA ou do editor) sobre o tema atual e normaliza. */
export function mesclarTema(
  atual: TemaLoja,
  patch: Partial<TemaLoja>,
): { tema: TemaLoja; ajustes: string[] } {
  return normalizarTema({
    ...atual,
    ...patch,
    cores: { ...atual.cores, ...(patch.cores ?? {}) },
    textos: { ...atual.textos, ...(patch.textos ?? {}) },
  });
}

// ---------------- frete ----------------

/** Região da tabela própria: por UF ou por faixa de CEP (8 dígitos), com valor (centavos) e prazo em dias úteis. */
export interface RegiaoFrete {
  nome: string;
  ufs?: string[];
  cep_de?: string;
  cep_ate?: string;
  valor: number;
  prazo_dias: number;
}

export interface ConfigFrete {
  retirada: boolean;
  /** entrega própria (bairro/distância do delivery) */
  entrega_propria: boolean;
  tabela: RegiaoFrete[];
  /** centavos; null = sem frete grátis */
  gratis_acima: number | null;
}

export interface OpcaoFrete {
  tipo: "retirada" | "entrega_propria" | "tabela";
  nome: string;
  valor: number;
  prazo_dias: number | null;
}

const soDigitos = (s: string | null | undefined) =>
  (s ?? "").replace(/\D/g, "");

/** A região da tabela que atende o CEP/UF: faixa de CEP ganha da UF (mais específica). */
export function regiaoDoCep(
  tabela: readonly RegiaoFrete[],
  cep: string | null,
  uf: string | null,
): RegiaoFrete | null {
  const c = soDigitos(cep);
  if (c.length === 8) {
    const porCep = tabela.find(
      (r) =>
        r.cep_de &&
        r.cep_ate &&
        c >= soDigitos(r.cep_de).padEnd(8, "0") &&
        c <= soDigitos(r.cep_ate).padEnd(8, "9"),
    );
    if (porCep) return porCep;
  }
  const u = (uf ?? "").toUpperCase();
  return (
    (u && tabela.find((r) => r.ufs?.map((x) => x.toUpperCase()).includes(u))) ||
    null
  );
}

/**
 * Opções de frete para o carrinho. entregaPropria = taxa já calculada pelo delivery (null = não atende o endereço).
 * Frete grátis vale para entrega própria e tabela quando o subtotal passa do limite.
 */
export function opcoesFrete(
  cfg: ConfigFrete,
  subtotal: number,
  destino: { cep: string | null; uf: string | null },
  entregaPropria: number | null,
): OpcaoFrete[] {
  const gratis = cfg.gratis_acima !== null && subtotal >= cfg.gratis_acima;
  const out: OpcaoFrete[] = [];
  if (cfg.retirada)
    out.push({
      tipo: "retirada",
      nome: "Retirar na loja",
      valor: 0,
      prazo_dias: null,
    });
  if (cfg.entrega_propria && entregaPropria !== null)
    out.push({
      tipo: "entrega_propria",
      nome: "Entrega da loja",
      valor: gratis ? 0 : entregaPropria,
      prazo_dias: null,
    });
  const r = regiaoDoCep(cfg.tabela, destino.cep, destino.uf);
  if (r)
    out.push({
      tipo: "tabela",
      nome: r.nome,
      valor: gratis ? 0 : r.valor,
      prazo_dias: r.prazo_dias,
    });
  return out;
}

// ---------------- pedido online ----------------

/** Transportadoras do rastreio e o link de consulta (o código entra no fim). */
export const TRANSPORTADORAS_RASTREIO: Record<
  string,
  { nome: string; link: string | null }
> = {
  correios: {
    nome: "Correios",
    link: "https://rastreamento.correios.com.br/app/index.php?objeto=",
  },
  jadlog: {
    nome: "Jadlog",
    link: "https://www.jadlog.com.br/jadlog/tracking?cte=",
  },
  loggi: { nome: "Loggi", link: "https://www.loggi.com/rastreador/" },
  outra: { nome: "Outra", link: null },
};

export function linkRastreio(
  transportadora: string | null,
  codigo: string | null,
): string | null {
  if (!transportadora || !codigo) return null;
  const t = TRANSPORTADORAS_RASTREIO[transportadora];
  return t?.link ? `${t.link}${encodeURIComponent(codigo)}` : null;
}

/** Prazo do direito de arrependimento (CDC art. 49): 7 dias corridos depois de receber. */
export const DIAS_DESISTENCIA = 7;
export const podeDesistir = (entregueEm: number | null, agora: number) =>
  entregueEm !== null && agora - entregueEm <= DIAS_DESISTENCIA * 86_400_000;

/** Pix da loja online vale 30 min; depois o pedido não pago cai (e o estoque volta). */
export const VALIDADE_PIX_MS = 30 * 60_000;
