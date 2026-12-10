/**
 * Montador de relatórios (spec 79 §2): o "pergunta sem SQL" do Gesthor. O cliente escolhe a fonte, os filtros, por onde
 * agrupar e o que somar/contar; o servidor carrega as linhas da fonte (lista branca de campos, sempre dentro da empresa
 * e das lojas do usuário) e calcula aqui, em memória. Nada de SQL vindo do cliente.
 */
import { z } from "zod";

export type TipoCampo = "texto" | "numero" | "dinheiro" | "quantidade" | "data";
export interface CampoFonte {
  id: string;
  nome: string;
  tipo: TipoCampo;
}
export type Valor = string | number | null;
export type LinhaFonte = Record<string, Valor>;

export const GRAOS = ["dia", "semana", "mes", "ano", "hora", "dia_semana"] as const;
export const AGREGACOES = ["contar", "soma", "media", "minimo", "maximo", "distintos"] as const;
export const OPERADORES = ["igual", "diferente", "contem", "nao_contem", "maior", "menor", "entre", "vazio", "preenchido", "em"] as const;

export const Consulta = z.object({
  fonte: z.string().min(1).max(40),
  de: z.number().int().nonnegative().optional(),
  ate: z.number().int().nonnegative().optional(),
  loja: z.uuid().optional(),
  /** sem agrupar: lista as linhas com estas colunas (vazio = todas) */
  colunas: z.array(z.string().max(40)).max(40).default([]),
  agrupar: z.array(z.object({ campo: z.string().max(40), grao: z.enum(GRAOS).optional() })).max(3).default([]),
  medidas: z.array(z.object({ agregacao: z.enum(AGREGACOES), campo: z.string().max(40).optional() })).max(8).default([]),
  filtros: z.array(z.object({ campo: z.string().max(40), op: z.enum(OPERADORES), valor: z.union([z.string().max(200), z.number()]).optional(), valor2: z.union([z.string().max(200), z.number()]).optional(), valores: z.array(z.string().max(200)).max(200).optional() })).max(12).default([]),
  /** índice da coluna do resultado e direção */
  ordenar: z.object({ coluna: z.number().int().min(0).max(60), desc: z.boolean().default(true) }).optional(),
  limite: z.number().int().min(1).max(5000).default(500),
});
export type ConsultaMontador = z.infer<typeof Consulta>;

export interface ColunaResultado {
  nome: string;
  tipo: TipoCampo;
}
export interface Resultado {
  colunas: ColunaResultado[];
  linhas: Valor[][];
  total_linhas: number;
  truncado: boolean;
  /** totais das medidas (para o "número grande" e o rodapé) */
  totais: Valor[];
}

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/** Momento em ms → data em Brasília (UTC−3, sem horário de verão desde 2019). */
const br = (ms: number) => new Date(ms - 3 * 3600_000);
const p2 = (n: number) => String(n).padStart(2, "0");

/** Chave ordenável e rótulo da data no grão pedido. */
export function rotuloData(ms: number, grao: (typeof GRAOS)[number] | undefined): { chave: string; rotulo: string } {
  const d = br(ms);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const dia = d.getUTCDate();
  switch (grao ?? "dia") {
    case "ano":
      return { chave: String(y), rotulo: String(y) };
    case "mes":
      return { chave: `${y}-${p2(m + 1)}`, rotulo: `${MESES[m]}/${y}` };
    case "semana": {
      const ini = new Date(Date.UTC(y, m, dia - d.getUTCDay()));
      return { chave: ini.toISOString().slice(0, 10), rotulo: `semana de ${p2(ini.getUTCDate())}/${p2(ini.getUTCMonth() + 1)}` };
    }
    case "hora":
      return { chave: p2(d.getUTCHours()), rotulo: `${p2(d.getUTCHours())}h` };
    case "dia_semana":
      return { chave: String(d.getUTCDay()), rotulo: DIAS[d.getUTCDay()]! };
    default:
      return { chave: `${y}-${p2(m + 1)}-${p2(dia)}`, rotulo: `${p2(dia)}/${p2(m + 1)}/${y}` };
  }
}

const norm = (v: Valor) => (v === null ? "" : String(v).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase());

function passa(l: LinhaFonte, f: ConsultaMontador["filtros"][number], campo: CampoFonte): boolean {
  const v = l[f.campo] ?? null;
  const num = (x: unknown) => (typeof x === "number" ? x : Number(String(x).replace(",", ".")));
  // dinheiro e quantidade chegam em reais/unidades na tela; a fonte guarda centavos/milésimos
  const escala = campo.tipo === "dinheiro" ? 100 : campo.tipo === "quantidade" ? 1000 : 1;
  const alvo = (x: unknown) => (campo.tipo === "data" ? num(x) : num(x) * escala);
  switch (f.op) {
    case "vazio":
      return v === null || v === "";
    case "preenchido":
      return v !== null && v !== "";
    case "igual":
      return campo.tipo === "texto" ? norm(v) === norm(f.valor ?? "") : v !== null && Number(v) === alvo(f.valor);
    case "diferente":
      return campo.tipo === "texto" ? norm(v) !== norm(f.valor ?? "") : v === null || Number(v) !== alvo(f.valor);
    case "contem":
      return norm(v).includes(norm(f.valor ?? ""));
    case "nao_contem":
      return !norm(v).includes(norm(f.valor ?? ""));
    case "em":
      return (f.valores ?? []).some((x) => norm(x) === norm(v));
    case "maior":
      return v !== null && Number(v) > alvo(f.valor);
    case "menor":
      return v !== null && Number(v) < alvo(f.valor);
    case "entre":
      return v !== null && Number(v) >= alvo(f.valor) && Number(v) <= alvo(f.valor2);
  }
}

/** Valor da célula na saída: dinheiro em reais, quantidade em unidades, data formatada. */
function saida(v: Valor, tipo: TipoCampo): Valor {
  if (v === null) return null;
  if (tipo === "dinheiro") return Math.round(Number(v)) / 100;
  if (tipo === "quantidade") return Number(v) / 1000;
  if (tipo === "data") return rotuloData(Number(v), "dia").rotulo + " " + (() => { const d = br(Number(v)); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; })();
  return v;
}

export function executarConsulta(linhas: LinhaFonte[], campos: CampoFonte[], q: ConsultaMontador): Resultado {
  const porId = new Map(campos.map((c) => [c.id, c]));
  const exigir = (id: string) => {
    const c = porId.get(id);
    if (!c) throw new Error(`campo_desconhecido:${id}`);
    return c;
  };
  let base = linhas;
  for (const f of q.filtros) {
    const c = exigir(f.campo);
    base = base.filter((l) => passa(l, f, c));
  }

  let colunas: ColunaResultado[];
  let saidaLinhas: Valor[][];
  let totais: Valor[] = [];
  if (!q.agrupar.length && !q.medidas.length) {
    const cols = (q.colunas.length ? q.colunas : campos.map((c) => c.id)).map(exigir);
    colunas = cols.map((c) => ({ nome: c.nome, tipo: c.tipo }));
    saidaLinhas = base.map((l) => cols.map((c) => l[c.id] ?? null));
    if (q.ordenar && q.ordenar.coluna < cols.length) {
      const j = q.ordenar.coluna;
      const dir = q.ordenar.desc ? -1 : 1;
      saidaLinhas.sort((a, b) => cmp(a[j]!, b[j]!) * dir);
    }
    totais = cols.map((c) => (c.tipo === "dinheiro" || c.tipo === "quantidade" ? saida(base.reduce((t, l) => t + Number(l[c.id] ?? 0), 0), c.tipo) : null));
    const total = saidaLinhas.length;
    saidaLinhas = saidaLinhas.slice(0, q.limite).map((l) => l.map((v, j) => saida(v, cols[j]!.tipo)));
    return { colunas, linhas: saidaLinhas, total_linhas: total, truncado: total > q.limite, totais };
  }

  const dims = q.agrupar.map((g) => ({ ...g, c: exigir(g.campo) }));
  const medidas = (q.medidas.length ? q.medidas : [{ agregacao: "contar" as const }]).map((m) => ({ ...m, c: m.campo ? exigir(m.campo) : null }));
  type Grupo = { chaves: string[]; rotulos: Valor[]; acc: { soma: number; n: number; min: number | null; max: number | null; dist: Set<string> }[] };
  const grupos = new Map<string, Grupo>();
  for (const l of base) {
    const chaves: string[] = [];
    const rotulos: Valor[] = [];
    for (const d of dims) {
      const v = l[d.campo] ?? null;
      if (d.c.tipo === "data" && v !== null) {
        const r = rotuloData(Number(v), d.grao);
        chaves.push(r.chave);
        rotulos.push(r.rotulo);
      } else {
        chaves.push(v === null || v === "" ? "\u0000" : String(v));
        rotulos.push(v === null || v === "" ? "(sem)" : d.c.tipo === "dinheiro" || d.c.tipo === "quantidade" ? saida(v, d.c.tipo) : v);
      }
    }
    const k = chaves.join("\u0001");
    let g = grupos.get(k);
    if (!g) {
      g = { chaves, rotulos, acc: medidas.map(() => ({ soma: 0, n: 0, min: null, max: null, dist: new Set<string>() })) };
      grupos.set(k, g);
    }
    medidas.forEach((m, i) => {
      const a = g!.acc[i]!;
      if (!m.c) return void a.n++;
      const v = l[m.c.id] ?? null;
      if (v === null || v === "") return;
      if (m.agregacao === "distintos") return void a.dist.add(String(v));
      if (m.agregacao === "contar") return void a.n++;
      const x = Number(v);
      if (!Number.isFinite(x)) return;
      a.soma += x;
      a.n++;
      a.min = a.min === null ? x : Math.min(a.min, x);
      a.max = a.max === null ? x : Math.max(a.max, x);
    });
  }
  const NOME_AGG: Record<(typeof AGREGACOES)[number], string> = { contar: "Quantidade", soma: "Soma de", media: "Média de", minimo: "Menor", maximo: "Maior", distintos: "Distintos de" };
  const tipoMedida = (m: (typeof medidas)[number]): TipoCampo => (m.agregacao === "contar" || m.agregacao === "distintos" || !m.c ? "numero" : m.c.tipo === "data" ? "data" : m.c.tipo);
  const valorMedida = (m: (typeof medidas)[number], a: Grupo["acc"][number]): Valor => {
    switch (m.agregacao) {
      case "contar":
        return a.n;
      case "distintos":
        return a.dist.size;
      case "soma":
        return a.n ? a.soma : null;
      case "media":
        return a.n ? Math.round(a.soma / a.n) : null;
      case "minimo":
        return a.min;
      case "maximo":
        return a.max;
    }
  };
  colunas = [
    ...dims.map((d) => ({ nome: d.c.tipo === "data" ? `${d.c.nome} (${({ dia: "dia", semana: "semana", mes: "mês", ano: "ano", hora: "hora", dia_semana: "dia da semana" } as const)[d.grao ?? "dia"]})` : d.c.nome, tipo: d.c.tipo === "data" ? ("texto" as const) : d.c.tipo })),
    ...medidas.map((m) => ({ nome: m.c && m.agregacao !== "contar" ? `${NOME_AGG[m.agregacao]} ${m.c.nome.toLowerCase()}` : m.c ? `Quantidade de ${m.c.nome.toLowerCase()}` : "Quantidade", tipo: tipoMedida(m) })),
  ];
  let gs = [...grupos.values()];
  // padrão: data em ordem cronológica; senão, maior primeira medida primeiro
  const temData = dims.some((d) => d.c.tipo === "data");
  const linhasCalc = gs.map((g) => ({ g, vals: g.acc.map((a, i) => valorMedida(medidas[i]!, a)) }));
  if (q.ordenar) {
    const j = q.ordenar.coluna;
    const dir = q.ordenar.desc ? -1 : 1;
    linhasCalc.sort((a, b) => {
      const va = j < dims.length ? a.g.chaves[j]! : a.vals[j - dims.length]!;
      const vb = j < dims.length ? b.g.chaves[j]! : b.vals[j - dims.length]!;
      return cmp(va, vb) * dir;
    });
  } else if (temData) linhasCalc.sort((a, b) => a.g.chaves.join("|").localeCompare(b.g.chaves.join("|")));
  else linhasCalc.sort((a, b) => cmp(b.vals[0] ?? null, a.vals[0] ?? null));
  gs = linhasCalc.map((x) => x.g);
  const total = linhasCalc.length;
  saidaLinhas = linhasCalc.slice(0, q.limite).map((x) => [...x.g.rotulos, ...x.vals.map((v, i) => (tipoMedida(medidas[i]!) === "data" ? saida(v, "data") : saida(v, tipoMedida(medidas[i]!))))]);
  // total geral de cada medida (recalculado sobre a base filtrada, não soma de médias)
  const geral = medidas.map(() => ({ soma: 0, n: 0, min: null as number | null, max: null as number | null, dist: new Set<string>() }));
  for (const g of grupos.values())
    g.acc.forEach((a, i) => {
      const t = geral[i]!;
      t.soma += a.soma;
      t.n += a.n;
      t.min = a.min === null ? t.min : t.min === null ? a.min : Math.min(t.min, a.min);
      t.max = a.max === null ? t.max : t.max === null ? a.max : Math.max(t.max, a.max);
      a.dist.forEach((d) => t.dist.add(d));
    });
  totais = [...dims.map(() => null), ...medidas.map((m, i) => saida(valorMedida(m, geral[i]!), tipoMedida(m)))];
  return { colunas, linhas: saidaLinhas, total_linhas: total, truncado: total > q.limite, totais };
}

function cmp(a: Valor, b: Valor): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "pt-BR", { numeric: true });
}
