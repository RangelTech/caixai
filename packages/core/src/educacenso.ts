/**
 * Educacenso (spec 91 §9.6, leiaute OFICIAL desde a spec 94): arquivo de migração da 1ª etapa do Censo Escolar.
 * O leiaute muda todo ano e vem da planilha do Inep (scripts/educacenso_leiaute.py gera `educacenso/leiaute<ANO>.ts`);
 * as regras condicionais estão em `educacenso/regras<ANO>.ts`. Aqui: montar as linhas (00, 10, 20, 30, 40, 50, 60 e 99),
 * limpar o que o Inep manda deixar nulo, conferir obrigatório/domínio/formato/tamanho e gerar o .txt em ISO-8859-1,
 * maiúsculo e sem acento. Também o arquivo de IDENTIFICAÇÃO (quem ainda não tem ID do Inep) e a leitura dos retornos.
 */
import { cpfValido } from "./cadastro.js";
import type { CampoLeiaute, Leiaute, RegistroLeiaute } from "./educacenso/leiaute.js";
import { LEIAUTE_2026 } from "./educacenso/leiaute2026.js";
import { CONDICOES, etapaAgregada, GRUPOS, type Contexto, type Ler } from "./educacenso/regras2026.js";

export type { CampoLeiaute, Leiaute, RegistroLeiaute } from "./educacenso/leiaute.js";
export { etapaAgregada } from "./educacenso/regras2026.js";

/** Leiaute em vigor (o do ano da coleta). */
export const LEIAUTE_CENSO: Leiaute = LEIAUTE_2026;
export const ETAPAS_CENSO: Record<string, string> = LEIAUTE_2026.tabelas.etapas;

/** Valores de um registro: chave = número do campo ("6" = campo 6). */
export type Valores = Record<string, string | null | undefined>;
export type AlvoCenso = "escola" | "turma" | "aluno" | "professor";
export interface RefCenso { alvo: AlvoCenso; id: string; nome: string }
export interface PessoaCenso {
  ref: RefCenso;
  codigo: string;
  r30: Valores;
  /** registro 40 (gestor), quando a pessoa é diretora ou outro cargo de gestão */
  gestor?: Valores | null;
  docencias: { turma: string; v: Valores }[];
  matriculas: { turma: string; v: Valores }[];
}
export interface EntradaCenso {
  escola: { ref: RefCenso; r00: Valores; r10: Valores };
  turmas: { ref: RefCenso; codigo: string; r20: Valores }[];
  pessoas: PessoaCenso[];
}
/** `inativos` = campos que a regra do Inep manda deixar nulos para este registro (a tela não pergunta). */
export interface LinhaCenso { tipo: string; ref: RefCenso; campos: string[]; inativos?: number[] }
/** `grupo` = campos da regra de grupo ("pelo menos um dos campos de X a Y"), para a tela mostrar onde marcar. */
export interface ProblemaCenso { alvo: AlvoCenso; id: string; nome: string; registro: string; campo: number | null; nomeCampo: string; mensagem: string; grupo?: number[] }

/** Regra 28 do Inep: sem minúscula e sem acento. Ç vira C; o resto que não for letra/dígito/pontuação aceita vira espaço. */
export function textoCenso(s: string, tipo = "alfa"): string {
  let t = s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
  if (tipo === "email") return t.replace(/[^A-Z0-9_.@-]/g, "");
  t = t.replace(/[^A-Z0-9 ªº°\-.,/]/g, " ").replace(/\s+/g, " ").trim();
  return t;
}
const dataBr = (s: string) => (/^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10).split("-").reverse().join("/") : s);
const soDigitos = (s: string) => s.replace(/\D/g, "");

function dataValida(s: string): boolean {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[3]!, +m[2]! - 1, +m[1]!));
  return d.getUTCDate() === +m[1]! && d.getUTCMonth() === +m[2]! - 1;
}

/** Normaliza o valor conforme o tipo do campo (data ISO -> dd/mm/aaaa, CPF/CEP/telefone só números, texto maiúsculo sem acento). */
function normalizar(f: CampoLeiaute, v: string | null | undefined): string {
  let s = v == null ? "" : String(v).trim();
  if (!s) return "";
  if (f.tipo === "data") return dataBr(s);
  if (f.tipo === "num") return /^[\d.\-/() ]+$/.test(s) ? soDigitos(s) : s;
  if (f.tipo === "hora") return s.replace(/\s/g, "");
  if (f.tipo === "selec") return s;
  s = textoCenso(s, f.tipo);
  return s;
}

function conferirCampo(f: CampoLeiaute, s: string): string | null {
  if (f.dominio && !(s in f.dominio)) return `valor "${s}" fora da lista`;
  if (f.tipo === "num" && !/^\d+$/.test(s)) return "só números";
  if (f.tipo === "data" && !dataValida(s)) return "data inválida (dd/mm/aaaa)";
  if (f.tipo === "hora" && !/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(s)) return "horário no formato hh:mm-hh:mm";
  if (f.tipo === "email" && !/^[A-Z0-9_.-]+@[A-Z0-9_.-]+\.[A-Z]{2,}$/.test(s)) return "e-mail inválido";
  if (f.tm && s.length > f.tm) return `passa de ${f.tm} caracteres`;
  return null;
}

const ler = (campos: string[]): Ler => (n) => campos[n - 1] ?? "";

/** Monta e confere um registro: aplica as condições (limpa o que deve ir nulo), confere campo a campo e os grupos. */
function registro(leiaute: Leiaute, tipo: string, ref: RefCenso, valores: Valores, ctx: Contexto, problemas: ProblemaCenso[]): LinhaCenso {
  const reg = leiaute.registros.find((r) => r.tipo === tipo)!;
  const campos = reg.campos.map((f) => (f.n === 1 ? tipo : f.tm === 0 ? "" : normalizar(f, valores[String(f.n)])));
  const v = ler(campos);
  const modo = new Map<number, "obrig" | "opcional" | false>();
  for (const c of CONDICOES[tipo] ?? []) {
    const m = c.quando(v, ctx);
    for (const n of c.campos) modo.set(n, m);
  }
  // grupo de marcação (0-Não/1-Sim) com algum item marcado: o que ficou em branco vai como 0 (o Inep exige 0 ou 1 em cada)
  for (const g of GRUPOS[tipo] ?? []) {
    if (!g.quando(v, ctx) || !g.campos.some((n) => campos[n - 1])) continue;
    for (const n of g.campos) {
      const f = reg.campos[n - 1]!;
      if (!campos[n - 1] && f.dominio && "0" in f.dominio && modo.get(n) !== false) campos[n - 1] = "0";
    }
  }
  const p = (f: CampoLeiaute | null, mensagem: string) =>
    problemas.push({ alvo: ref.alvo, id: ref.id, nome: ref.nome, registro: tipo, campo: f?.n ?? null, nomeCampo: f ? f.nome : "", mensagem });
  for (const f of reg.campos) {
    const m = modo.get(f.n);
    if (m === false) campos[f.n - 1] = ""; // "senão deve ser nulo"
    const s = campos[f.n - 1]!;
    const obrigatorio = m === "obrig" || (m === undefined && f.obg === "s");
    if (!s) {
      if (obrigatorio) p(f, "falta");
      continue;
    }
    const erro = conferirCampo(f, s);
    if (erro) p(f, erro);
  }
  for (const g of GRUPOS[tipo] ?? []) {
    if (!g.quando(v, ctx)) continue;
    const vals = g.campos.map((n) => campos[n - 1] ?? "");
    const ok = g.regra === "algum_1" ? vals.includes("1") : g.regra === "algum_preenchido" ? vals.some(Boolean) : vals.includes("1") && vals.includes("0");
    if (!ok) problemas.push({ alvo: ref.alvo, id: ref.id, nome: ref.nome, registro: tipo, campo: null, nomeCampo: "", mensagem: g.texto, grupo: g.campos });
  }
  return { tipo, ref, campos, inativos: [...modo].filter(([, m]) => m === false).map(([n]) => n) };
}

/**
 * Monta o arquivo inteiro de UMA escola na ordem que o Inep exige: 00, 10, 20 (turmas), 30 (pessoas), 40, 50, 60 e 99.
 * Também confere as regras entre registros (turma sem aluno ou sem profissional, até 3 gestores, CPF repetido).
 */
export function montarCenso(entrada: EntradaCenso, leiaute: Leiaute = LEIAUTE_CENSO): { linhas: LinhaCenso[]; problemas: ProblemaCenso[] } {
  const problemas: ProblemaCenso[] = [];
  const inep = soDigitos(String(entrada.escola.r00["2"] ?? ""));
  const vazio: Ler = () => "";
  const l00 = registro(leiaute, "00", entrada.escola.ref, { ...entrada.escola.r00, 2: inep }, { r00: vazio }, problemas);
  const r00 = ler(l00.campos);
  const l10 = registro(leiaute, "10", entrada.escola.ref, { ...entrada.escola.r10, 2: inep }, { r00 }, problemas);
  const turmas = new Map<string, { linha: LinhaCenso; alunos: number; profs: number }>();
  const l20 = entrada.turmas.map((t) => {
    const v: Valores = { ...t.r20, 2: inep, 3: t.codigo };
    if (v["24"] && !v["23"]) v["23"] = etapaAgregada(String(v["24"]));
    if (["304", "305"].includes(String(v["23"] ?? "")) && !v["30"] && !v["31"] && !v["32"]) Object.assign(v, { 30: "1", 31: "0", 32: "0" });
    const linha = registro(leiaute, "20", t.ref, v, { r00 }, problemas);
    turmas.set(t.codigo, { linha, alunos: 0, profs: 0 });
    return linha;
  });
  const l30: LinhaCenso[] = [], l40: LinhaCenso[] = [], l50: LinhaCenso[] = [], l60: LinhaCenso[] = [];
  const cpfs = new Map<string, string>();
  for (const pe of entrada.pessoas) {
    const vinc = { r40: !!pe.gestor, r50: pe.docencias.length > 0, r60: pe.matriculas.length > 0, etapas60: pe.matriculas.map((m) => ler(turmas.get(m.turma)?.linha.campos ?? [])(24)) };
    const linha30 = registro(leiaute, "30", pe.ref, { ...pe.r30, 2: inep, 3: pe.codigo }, { r00, vinc }, problemas);
    const cpf = linha30.campos[4]!;
    if (cpf) {
      if (!cpfValido(cpf)) problemas.push({ alvo: pe.ref.alvo, id: pe.ref.id, nome: pe.ref.nome, registro: "30", campo: 5, nomeCampo: "Número do CPF", mensagem: "CPF inválido" });
      const outro = cpfs.get(cpf);
      if (outro && outro !== pe.ref.id) problemas.push({ alvo: pe.ref.alvo, id: pe.ref.id, nome: pe.ref.nome, registro: "30", campo: 5, nomeCampo: "Número do CPF", mensagem: "CPF repetido em outra pessoa da escola" });
      cpfs.set(cpf, pe.ref.id);
    }
    l30.push(linha30);
    const r30 = ler(linha30.campos);
    const base = { 2: inep, 3: pe.codigo, 4: linha30.campos[3] };
    if (pe.gestor) l40.push(registro(leiaute, "40", pe.ref, { ...pe.gestor, ...base }, { r00, r30 }, problemas));
    for (const d of pe.docencias) {
      const t = turmas.get(d.turma);
      if (t) t.profs++;
      l50.push(registro(leiaute, "50", pe.ref, { ...d.v, ...base, 5: d.turma }, { r00, r30, r20: ler(t?.linha.campos ?? []) }, problemas));
    }
    for (const m of pe.matriculas) {
      const t = turmas.get(m.turma);
      if (t) t.alunos++;
      l60.push(registro(leiaute, "60", pe.ref, { ...m.v, ...base, 5: m.turma }, { r00, r30, r20: ler(t?.linha.campos ?? []) }, problemas));
    }
  }
  const ativa = r00(3) === "1";
  if (ativa) {
    for (const [, t] of turmas) {
      const ref = t.linha.ref;
      if (!t.alunos) problemas.push({ alvo: "turma", id: ref.id, nome: ref.nome, registro: "20", campo: null, nomeCampo: "", mensagem: "Turma sem aluno matriculado (o Inep exige pelo menos um)" });
      if (!t.profs) problemas.push({ alvo: "turma", id: ref.id, nome: ref.nome, registro: "20", campo: null, nomeCampo: "", mensagem: "Turma sem professor vinculado (o Inep exige pelo menos um)" });
    }
    if (!l40.length) problemas.push({ alvo: "escola", id: entrada.escola.ref.id, nome: entrada.escola.ref.nome, registro: "40", campo: null, nomeCampo: "", mensagem: "Informe o(a) diretor(a) ou gestor(a) da escola" });
  }
  if (l40.length > 3) problemas.push({ alvo: "escola", id: entrada.escola.ref.id, nome: entrada.escola.ref.nome, registro: "40", campo: null, nomeCampo: "", mensagem: "No máximo 3 gestores por escola" });
  return { linhas: [l00, l10, ...l20, ...l30, ...l40, ...l50, ...l60], problemas };
}

/** Texto do arquivo (linhas separadas por CRLF, campos por "|", vazio = "||", termina em "99|"). Grave em ISO-8859-1 (`latin1`, de sngpc). */
export function gerarArquivoCenso(linhas: readonly LinhaCenso[], leiaute: Leiaute = LEIAUTE_CENSO): string {
  return [...linhas.map((l) => l.campos.map((c) => c.replaceAll(leiaute.delimitador, " ")).join(leiaute.delimitador)), "99|"].join("\r\n") + "\r\n";
}


/** Arquivo de IDENTIFICAÇÃO (leiaute de identificação, 9 campos): quem ainda não tem ID do Inep. */
type Opc = string | null | undefined;
export function gerarIdentificacao(pessoas: readonly { codigo: string; cpf?: Opc; certidao?: Opc; nome: string; nascimento?: Opc; filiacao1?: Opc; filiacao2?: Opc; municipio_nascimento?: Opc }[]): string {
  return pessoas
    .map((p) => [p.codigo, soDigitos(p.cpf ?? ""), (p.certidao ?? "").toUpperCase(), textoCenso(p.nome), p.nascimento ? dataBr(p.nascimento) : "", textoCenso(p.filiacao1 ?? ""), textoCenso(p.filiacao2 ?? ""), soDigitos(p.municipio_nascimento ?? ""), ""].join("|"))
    .join("\r\n") + "\r\n";
}

/**
 * Lê o que o Educacenso devolve e tira (tipo, código na escola, ID do Inep):
 *  - arquivo de EXPORTAÇÃO da migração (mesmo leiaute): registros 30 (campo 3 = código, 4 = ID) e 20;
 *  - RETORNO da identificação: 9 campos (campo 1 = código, campo 9 = ID).
 */
export function lerRetornoCenso(texto: string): { tipo: "20" | "30"; codigo: string; inep_id: string }[] {
  const out: { tipo: "20" | "30"; codigo: string; inep_id: string }[] = [];
  for (const linha of texto.split(/\r?\n/)) {
    const p = linha.split("|").map((x) => x.trim());
    if ((p[0] === "30" || p[0] === "20") && p.length > 4) {
      if (p[2] && /^\d+$/.test(p[3] ?? "")) out.push({ tipo: p[0], codigo: p[2], inep_id: p[3]! });
      continue;
    }
    if (p.length >= 9 && p[0] && /^\d{12}$/.test(p[8] ?? "")) out.push({ tipo: "30", codigo: p[0], inep_id: p[8]! });
  }
  return out;
}

/** Campo do leiaute por "registro.campo" (ex.: "30.11"), para a tela montar o formulário. */
export function campoCenso(chave: string, leiaute: Leiaute = LEIAUTE_CENSO): CampoLeiaute | undefined {
  const [t, n] = chave.split(".");
  return leiaute.registros.find((r) => r.tipo === t)?.campos[Number(n) - 1];
}

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** Disciplina da escola -> campo do componente curricular no registro 20 (39 a 65). O código da área (50.9 a 50.33) é o número no nome do campo. */
const COMPONENTES: [RegExp, number][] = [
  [/quimica/, 39], [/fisica/, 40], [/matematica/, 41], [/biologia/, 42], [/ciencias/, 43], [/libras/, 55], [/portugues.*segunda|segunda lingua/, 62],
  [/portugues|lingua portuguesa|redacao|literatura/, 44], [/ingles/, 45], [/espanhol/, 46], [/frances/, 61], [/arte|musica|danca|teatro/, 48],
  [/educacao fisica/, 49], [/historia/, 50], [/geografia/, 51], [/filosofia/, 52], [/informatica|computacao|robotica|programacao/, 53],
  [/religios/, 57], [/indigena/, 58], [/estudos sociais/, 59], [/sociologia/, 60], [/estagio/, 63], [/projeto de vida/, 64], [/lingua|idioma/, 47],
];
export function componenteCenso(disciplina: string): number {
  const d = semAcento(disciplina);
  if (/educacao fisica/.test(d)) return 49;
  return COMPONENTES.find(([r]) => r.test(d))?.[1] ?? 65;
}
/** Código da área do conhecimento (tabela do Inep) de um campo 39..65 do registro 20 ("13. Geografia" -> 13). */
export function areaDoComponente(campo: number, leiaute: Leiaute = LEIAUTE_CENSO): string {
  return String(parseInt(leiaute.registros.find((r) => r.tipo === "20")!.campos[campo - 1]!.nome, 10));
}
/** Etapa de ensino do Censo a partir do nível do curso e do nome da série ("3º ano" do fundamental -> 16). Vazio quando não dá para saber. */
export function etapaDaSerie(nivel: string | null | undefined, serie: string | null | undefined): string {
  const s = semAcento(serie ?? "");
  const n = Number(/(\d+)/.exec(s)?.[1] ?? 0);
  if (nivel === "infantil") return /creche|bercario|maternal|0 a 3|[0-3] anos/.test(s) ? "1" : /pre|jardim|[45] anos/.test(s) ? "2" : "";
  if (nivel === "fundamental" && n >= 1 && n <= 9) return n === 9 ? "41" : String(13 + n);
  if (nivel === "medio" && n >= 1 && n <= 4) return String(24 + n);
  return "";
}
/** Chaves usadas antes do leiaute oficial -> "registro.campo". */
export const CHAVES_ANTIGAS_CENSO: Record<string, string> = {
  cpf: "30.5", nascimento: "30.7", mae: "30.9", pai: "30.10", sexo: "30.11", cor_raca: "30.12", nacionalidade: "30.14", municipio_nascimento: "30.16",
  deficiencia: "30.17", escolaridade: "30.56", transporte: "60.22", mediacao: "20.6", etapa: "20.24",
};
/** Converte o que está gravado (chaves antigas ou "rr.n") para "rr.n"; escolaridade antiga 3/4 vira 7/6. */
export function dadosCenso(gravado: Record<string, string | null | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(gravado)) {
    if (v == null || v === "") continue;
    const chave = /^\d{2}\.\d{1,3}$/.test(k) ? k : CHAVES_ANTIGAS_CENSO[k];
    if (!chave || (chave in out && !/^\d{2}\./.test(k))) continue;
    out[chave] = k === "escolaridade" ? ({ "3": "7", "4": "6" } as Record<string, string>)[v] ?? v : v;
  }
  return out;
}
/** Os valores de um registro ("30") a partir de dados "rr.n". */
export function doRegistro(d: Record<string, string>, tipo: string): Valores {
  const v: Valores = {};
  for (const [k, x] of Object.entries(d)) if (k.startsWith(`${tipo}.`)) v[k.slice(3)] = x;
  return v;
}
