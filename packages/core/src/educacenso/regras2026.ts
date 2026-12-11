/**
 * Regras CONDICIONAIS do leiaute oficial 2026 (campos "c" da planilha do Inep), transcritas das colunas "regra".
 * Cada condição diz, para um conjunto de campos, quando eles são OBRIGATÓRIOS ("obrig"), quando PODEM vir ("opcional")
 * e, fora disso, o campo tem de ir NULO: o gerador limpa sozinho o que o Inep manda deixar vazio, o que evita a recusa
 * mais comum ("... senão deve ser nulo"). Grupos ("pelo menos um dos campos de X a Y deve ser 1") vêm em GRUPOS.
 * Campo "c" sem condição aqui vai como a escola informou (o Educacenso confere o resto na importação).
 */
export type Ler = (n: number) => string;
export interface Contexto {
  r00: Ler;
  /** registro 20 da turma do vínculo (50/60) */
  r20?: Ler;
  /** registro 30 da pessoa (40/50/60) */
  r30?: Ler;
  /** vínculos da pessoa (registro 30) */
  vinc?: { r40: boolean; r50: boolean; r60: boolean; etapas60: string[] };
}
export type Modo = "obrig" | "opcional";
export interface Condicao { campos: number[]; quando: (v: Ler, c: Contexto) => Modo | false }
export interface Grupo { campos: number[]; quando: (v: Ler, c: Contexto) => boolean; regra: "algum_1" | "algum_preenchido" | "nem_todos_iguais"; texto: string }

const faixa = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const em = (x: string, ...l: string[]) => l.includes(x);
const se = (cond: boolean, modo: Modo = "obrig"): Modo | false => (cond ? modo : false);
const publica = (c: Contexto) => em(c.r00(21), "1", "2", "3");
const ativa = (c: Contexto) => c.r00(3) === "1";
/** etapa agregada (campo 23 do registro 20) a partir da etapa de ensino (campo 24) */
export function etapaAgregada(etapa: string): string {
  const e = Number(etapa);
  if ([1, 2, 3].includes(e)) return "301";
  if ([14, 15, 16, 17, 18, 19, 20, 21, 41].includes(e)) return "302";
  if ([22, 23, 56].includes(e)) return "303";
  if ([25, 26, 27, 28, 29].includes(e)) return "304";
  if ([35, 36, 37, 38].includes(e)) return "305";
  if ([67, 69, 70, 71, 72, 73, 74].includes(e)) return "306";
  if ([39, 40, 64, 68, 75].includes(e)) return "308";
  return "";
}

export const CONDICOES: Record<string, Condicao[]> = {
  "00": [
    { campos: [4, 5], quando: (v) => se(v(3) === "1") },
    { campos: faixa(22, 25), quando: (_, c) => se(publica(c)) },
    { campos: faixa(26, 31), quando: (v) => se(v(3) === "1" && v(21) === "4") },
    { campos: [32], quando: (v) => se(v(21) === "4") },
    { campos: [33, 34], quando: (v) => se(v(3) === "1") },
    { campos: faixa(35, 40), quando: (v) => se(v(33) === "1") },
    { campos: faixa(41, 46), quando: (v) => se(v(34) === "1") },
    { campos: [47], quando: (v) => (v(3) === "1" && v(21) === "4" ? (v(29) === "1" && v(49) === "1" ? "obrig" : "opcional") : false) },
    { campos: [49], quando: (v) => se(v(3) === "1") },
    { campos: [50], quando: (v) => se(v(3) === "1", "opcional") },
    { campos: [51], quando: (v) => se(v(3) === "1") },
    { campos: [52], quando: (v) => se(v(51) === "1") },
    { campos: [53], quando: (v) => se(v(51) === "2") },
  ],
  "10": [
    { campos: [9, 10], quando: (v) => se(v(3) === "1") },
    { campos: [11], quando: (v) => se(v(10) === "1") },
    { campos: faixa(12, 16), quando: (v) => se(v(10) === "1", "opcional") },
    { campos: [91], quando: (v) => se(v(3) === "1") },
    { campos: [92], quando: (v) => (v(3) === "0" ? "obrig" : "opcional") },
    { campos: [93, 94, 95], quando: (v) => se(!!(v(91) || v(92))) },
    { campos: [116], quando: (v) => se(v(113) === "1") },
    { campos: [117], quando: (v) => se(v(115) === "0") },
    { campos: [161], quando: (v) => se(em(v(160), "1", "3")) },
    { campos: [162, 163], quando: (v) => se(em(v(160), "1", "3"), "opcional") },
    { campos: faixa(165, 170), quando: (v) => se(v(164) === "1") },
    { campos: faixa(182, 187), quando: (v) => se(v(181) === "1") },
  ],
  "20": [
    { campos: faixa(7, 13), quando: (v) => se(v(6) === "1", "opcional") },
    { campos: [15], quando: (v) => se(em(v(14), "4", "9")) },
    { campos: faixa(16, 20), quando: (v) => se(em(v(14), "4", "9"), "opcional") },
    { campos: [22, 23], quando: (v) => se(em(v(14), "6", "9")) },
    { campos: [24], quando: (v) => se(em(v(23), "301", "302", "303", "306", "308") || v(30) === "1") },
    { campos: [25], quando: (v) => se(em(v(24), "67", "68", "73", "75")) },
    { campos: [26], quando: (v) => se(em(v(24), "39", "40", "64", "74")) },
    { campos: [27], quando: (v) => se(v(32) === "1" || em(v(24), "39", "40", "67", "68", "73", "75"), "opcional") },
    { campos: [28], quando: (v) => se(!!v(24) && !em(v(24), "1", "2", "3")) },
    { campos: faixa(30, 32), quando: (v) => se(em(v(23), "304", "305")) },
    { campos: faixa(33, 36), quando: (v) => se(v(31) === "1") },
    { campos: [37], quando: (v) => se(v(32) === "1") },
    { campos: [38], quando: (v) => se(v(37) === "1") },
    { campos: faixa(39, 65), quando: (v) => se(!!v(24) && !em(v(24), "1", "2", "3")) },
  ],
  "30": [
    { campos: [5], quando: (v, c) => (c.vinc && (c.vinc.r40 || (c.vinc.r50 && em(v(14), "1", "2")) || c.vinc.etapas60.some((e) => em(e, "67", "69", "70", "71", "72", "73", "74"))) ? "obrig" : "opcional") },
    { campos: [9, 10], quando: (v) => se(v(8) === "1", "opcional") },
    { campos: [13], quando: (v) => se(v(12) === "5") },
    { campos: [16], quando: (v) => se(v(14) === "1") },
    { campos: faixa(18, 28), quando: (v) => se(v(17) === "1") },
    { campos: [29], quando: (_, c) => se(!!c.vinc?.r60) },
    { campos: faixa(30, 35), quando: (v) => se(v(29) === "1") },
    { campos: faixa(36, 49), quando: (v, c) => se((v(17) === "1" || v(29) === "1") && !!c.vinc?.r60) },
    { campos: [50], quando: (_, c) => se(!!c.vinc?.r60, "opcional") },
    { campos: [51], quando: (_, c) => (c.vinc?.r60 ? "obrig" : "opcional") },
    { campos: [52], quando: (v) => se(v(51) === "76", "opcional") },
    { campos: [53], quando: (v) => (v(52) ? "obrig" : "opcional") },
    { campos: [56], quando: (_, c) => se(!!(c.vinc?.r40 || c.vinc?.r50)) },
    { campos: [57], quando: (v) => se(em(v(56), "6", "7")) },
    { campos: [58, 59, 60], quando: (v) => se(v(56) === "6") },
    { campos: faixa(61, 66), quando: (v) => se(v(56) === "6", "opcional") },
    { campos: [67, 68, 69], quando: (v, c) => se(v(56) === "6" && !!c.vinc?.r50, "opcional") },
    { campos: faixa(70, 88), quando: (v) => se(v(56) === "6", "opcional") },
    { campos: faixa(89, 109), quando: (_, c) => se(!!(c.vinc?.r40 || c.vinc?.r50), "opcional") },
  ],
  "40": [
    { campos: [6], quando: (v, c) => se(v(5) === "1" && ativa(c)) },
    { campos: [7], quando: (v, c) => se(v(5) === "1" && ativa(c) && publica(c)) },
  ],
  "50": [
    { campos: [8], quando: (v, c) => se(em(v(7), "1", "5", "6") && publica(c)) },
    { campos: faixa(9, 33), quando: (v) => se(em(v(7), "1", "5"), "opcional") },
    { campos: faixa(34, 37), quando: (v, c) => se(em(v(7), "1", "5") && c.r20?.(30) === "1" && c.r20?.(31) === "1") },
    { campos: [38], quando: (v, c) => se(em(v(7), "1", "5", "9") && c.r20?.(32) === "1") },
  ],
  "60": [
    { campos: [8], quando: (_, c) => se(em(c.r20?.(24) ?? "", "3", "22", "23", "72", "56", "64")) },
    { campos: [9], quando: (_, c) => se(c.r20?.(32) === "1" || em(c.r20?.(24) ?? "", "39", "40", "67", "68", "73", "75"), "opcional") },
    { campos: faixa(10, 20), quando: (_, c) => se(c.r20?.(14) === "5") },
    { campos: [21], quando: (_, c) => se(em(c.r20?.(14) ?? "", "6", "9") && c.r20?.(6) === "1" && c.r20?.(21) === "0") },
    { campos: [22], quando: (_, c) => se(em(c.r20?.(6) ?? "", "1", "2") && em(c.r20?.(14) ?? "", "6", "9") && c.r30?.(51) === "76") },
    { campos: [23], quando: (v) => se(v(22) === "1") },
    { campos: faixa(24, 33), quando: (v) => se(v(22) === "1") },
  ],
};

const g = (a: number, b: number, texto: string, regra: Grupo["regra"] = "algum_1", quando: Grupo["quando"] = () => true): Grupo => ({ campos: faixa(a, b), quando, regra, texto });

export const GRUPOS: Record<string, Grupo[]> = {
  "00": [
    { campos: faixa(22, 25), quando: (_, c) => publica(c), regra: "algum_1", texto: "Marque a qual órgão a escola pública está vinculada" },
    { campos: faixa(26, 31), quando: (v) => v(3) === "1" && v(21) === "4", regra: "algum_1", texto: "Marque a mantenedora da escola privada" },
    { campos: faixa(35, 40), quando: (v) => v(33) === "1", regra: "algum_1", texto: "Marque a forma do convênio com a Secretaria Estadual" },
    { campos: faixa(41, 46), quando: (v) => v(34) === "1", regra: "algum_1", texto: "Marque a forma do convênio com a Secretaria Municipal" },
  ],
  "10": [
    g(3, 8, "Marque onde a escola funciona"), g(18, 23, "Marque a origem da água"), g(24, 27, "Marque a fonte de energia"), g(28, 31, "Marque o esgoto"),
    g(32, 36, "Marque o destino do lixo"), g(37, 40, "Marque o tratamento do lixo"), g(41, 80, "Marque as dependências da escola"),
    g(81, 90, "Marque os recursos de acessibilidade"), g(96, 102, "Marque os equipamentos"), g(111, 115, "Marque o acesso à internet"),
    g(119, 138, "Informe os funcionários (ou marque que não há)", "algum_preenchido"), g(140, 159, "Informe os instrumentos e materiais (ou marque nenhum)"),
    g(165, 170, "Marque a reserva de vagas do exame de seleção", "algum_1", (v) => v(164) === "1"),
    g(174, 179, "Marque os órgãos colegiados"), g(182, 187, "Marque como a educação ambiental é trabalhada", "algum_1", (v) => v(181) === "1"),
  ],
  "20": [
    { campos: faixa(7, 13), quando: (v) => v(6) === "1", regra: "algum_preenchido", texto: "Informe o horário da turma em pelo menos um dia da semana" },
    { campos: faixa(15, 20), quando: (v) => em(v(14), "4", "9"), regra: "algum_preenchido", texto: "Informe a atividade complementar" },
    { campos: faixa(30, 32), quando: (v) => em(v(23), "304", "305"), regra: "algum_1", texto: "Marque a organização curricular do ensino médio (FGB, IFA ou IFTP)" },
    { campos: faixa(33, 36), quando: (v) => v(31) === "1", regra: "algum_1", texto: "Marque a área do itinerário formativo" },
    { campos: faixa(39, 65), quando: (v) => !!v(24) && !em(v(24), "1", "2", "3"), regra: "algum_1", texto: "Marque as disciplinas (componentes curriculares) da turma" },
  ],
  "30": [
    { campos: [9, 10], quando: (v) => v(8) === "1", regra: "algum_preenchido", texto: "Informe o nome da mãe ou do pai (filiação)" },
    { campos: faixa(18, 28), quando: (v) => v(17) === "1", regra: "algum_1", texto: "Marque o tipo de deficiência, TEA ou altas habilidades" },
    { campos: faixa(30, 35), quando: (v) => v(29) === "1", regra: "algum_1", texto: "Marque o transtorno de aprendizagem" },
    { campos: faixa(36, 49), quando: (v, c) => (v(17) === "1" || v(29) === "1") && !!c.vinc?.r60, regra: "algum_1", texto: "Marque os recursos para provas do Inep (ou nenhum)" },
    { campos: faixa(70, 88), quando: (v) => v(56) === "6", regra: "algum_preenchido", texto: "Informe a pós-graduação (ou marque que não tem)" },
    { campos: faixa(89, 109), quando: (_, c) => !!(c.vinc?.r40 || c.vinc?.r50), regra: "algum_1", texto: "Marque a formação continuada (ou nenhum)" },
  ],
  "60": [
    { campos: faixa(10, 20), quando: (_, c) => c.r20?.(14) === "5", regra: "algum_1", texto: "Marque o atendimento educacional especializado" },
    { campos: faixa(24, 33), quando: (v) => v(22) === "1", regra: "nem_todos_iguais", texto: "Marque o tipo de veículo do transporte escolar" },
  ],
};
