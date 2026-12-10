/**
 * Escolas (spec 91): regras puras, sem banco. Usadas pela API, pela tela e pelos testes.
 *  - Horário: o formato do problema (o mesmo JSON que o serviço `apps/horario` resolve) e o VERIFICADOR independente das
 *    regras fortes (nada vai para a escola sem passar por ele, seja grade do otimizador ou ajuste à mão).
 *  - Avaliação: nota de 0 a 10 ou conceito, escolhida pela escola; média do período e do ano; situação com frequência.
 *  - Calendário: mínimo legal de 200 dias letivos e 800 horas (LDB art. 24, I).
 *  - Faculdade: pré-requisito, choque de horário, créditos por semestre e coeficiente de rendimento.
 */

// ============================================================ horário ============================================================

/** Um horário da semana: dia (0 = segunda) × tempo (0 = 1ª aula do turno). `slot = dia * tempos + tempo`. */
export interface InstanciaHorario {
  dias: number;
  tempos: number;
  turmas: { id: string; nome: string; /** horários em que a turma tem aula (turno); vazio = todos */ slots?: number[]; /** dias sem buraco entre aulas */ sem_janela?: boolean; sala?: string | null }[];
  professores: { id: string; nome: string; indisponivel?: number[]; max_semana?: number | null; max_dia?: number | null; /** horários que prefere não dar aula (regra fraca) */ evitar?: number[] }[];
  salas: { id: string; nome: string; tipo?: string | null }[];
  /** Cada aula da grade: a turma tem `quantidade` aulas por semana desta disciplina com este professor. */
  aulas: {
    id: string;
    turma: string;
    disciplina: string;
    nome?: string;
    professor: string;
    quantidade: number;
    /** precisa de sala especial (laboratorio, quadra...); null = sala da turma */
    tipo_sala?: string | null;
    /** no máximo N desta disciplina no mesmo dia (padrão 2) */
    max_dia?: number | null;
    /** disciplina "pesada": evitar a última aula (regra fraca) */
    pesada?: boolean;
    /** aulas em dupla, quando possível (regra fraca) */
    dupla?: boolean;
  }[];
  /** Aulas que a coordenação travou (o gerador não mexe). */
  travadas?: { aula: string; slot: number; sala?: string | null }[];
}

export interface AlocacaoHorario {
  aula: string;
  slot: number;
  sala: string | null;
}

export interface ConflitoHorario {
  regra: "quantidade" | "fora_da_grade" | "fora_do_turno" | "professor_duas_aulas" | "professor_indisponivel" | "professor_carga_semana" | "professor_carga_dia" | "turma_duas_aulas" | "sala_duas_turmas" | "sala_errada" | "turma_com_janela" | "disciplina_dia" | "travada_movida";
  mensagem: string;
  slot?: number;
}

const DIAS_SEMANA = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];
export const nomeDoSlot = (i: Pick<InstanciaHorario, "tempos">, slot: number) => `${DIAS_SEMANA[Math.floor(slot / i.tempos)] ?? "?"}, ${(slot % i.tempos) + 1}ª aula`;

/** Confere TODAS as regras fortes (spec 91 §4.2). Lista vazia = grade válida. */
export function verificarHorario(inst: InstanciaHorario, aloc: readonly AlocacaoHorario[]): ConflitoHorario[] {
  const out: ConflitoHorario[] = [];
  const total = inst.dias * inst.tempos;
  const aulas = new Map(inst.aulas.map((a) => [a.id, a]));
  const turmas = new Map(inst.turmas.map((t) => [t.id, t]));
  const profs = new Map(inst.professores.map((p) => [p.id, p]));
  const salas = new Map(inst.salas.map((s) => [s.id, s]));
  const nomeT = (id: string) => turmas.get(id)?.nome ?? id;
  const nomeP = (id: string) => profs.get(id)?.nome ?? id;
  const nomeA = (id: string) => aulas.get(id)?.nome ?? aulas.get(id)?.disciplina ?? id;

  const porAula = new Map<string, number>();
  const ocupProf = new Map<string, string>();
  const ocupTurma = new Map<string, string>();
  const ocupSala = new Map<string, string>();
  const profDia = new Map<string, number>();
  const profSemana = new Map<string, number>();
  const discDia = new Map<string, number>();
  const turmaDia = new Map<string, number[]>();

  for (const x of aloc) {
    const a = aulas.get(x.aula);
    if (!a) continue;
    porAula.set(a.id, (porAula.get(a.id) ?? 0) + 1);
    if (!Number.isInteger(x.slot) || x.slot < 0 || x.slot >= total) {
      out.push({ regra: "fora_da_grade", mensagem: `${nomeA(a.id)} (${nomeT(a.turma)}) num horário que não existe.`, slot: x.slot });
      continue;
    }
    const onde = nomeDoSlot(inst, x.slot);
    const dia = Math.floor(x.slot / inst.tempos);
    const t = turmas.get(a.turma);
    if (t?.slots?.length && !t.slots.includes(x.slot)) out.push({ regra: "fora_do_turno", mensagem: `${nomeT(a.turma)} não tem aula na ${onde}.`, slot: x.slot });
    const kp = `${a.professor}:${x.slot}`;
    if (ocupProf.has(kp)) out.push({ regra: "professor_duas_aulas", mensagem: `${nomeP(a.professor)} está em duas turmas na ${onde} (${nomeT(ocupProf.get(kp)!)} e ${nomeT(a.turma)}).`, slot: x.slot });
    else ocupProf.set(kp, a.turma);
    if (profs.get(a.professor)?.indisponivel?.includes(x.slot)) out.push({ regra: "professor_indisponivel", mensagem: `${nomeP(a.professor)} não está disponível na ${onde}.`, slot: x.slot });
    const kt = `${a.turma}:${x.slot}`;
    if (ocupTurma.has(kt)) out.push({ regra: "turma_duas_aulas", mensagem: `${nomeT(a.turma)} tem duas aulas na ${onde}.`, slot: x.slot });
    else ocupTurma.set(kt, a.id);
    if (x.sala) {
      const ks = `${x.sala}:${x.slot}`;
      if (ocupSala.has(ks)) out.push({ regra: "sala_duas_turmas", mensagem: `${salas.get(x.sala)?.nome ?? x.sala} com duas turmas na ${onde}.`, slot: x.slot });
      else ocupSala.set(ks, a.turma);
    }
    if (a.tipo_sala && (!x.sala || (salas.get(x.sala)?.tipo ?? null) !== a.tipo_sala)) out.push({ regra: "sala_errada", mensagem: `${nomeA(a.id)} (${nomeT(a.turma)}) precisa de ${a.tipo_sala}.`, slot: x.slot });
    const kpd = `${a.professor}:${dia}`;
    profDia.set(kpd, (profDia.get(kpd) ?? 0) + 1);
    profSemana.set(a.professor, (profSemana.get(a.professor) ?? 0) + 1);
    const kdd = `${a.turma}:${a.disciplina}:${dia}`;
    discDia.set(kdd, (discDia.get(kdd) ?? 0) + 1);
    const ktd = `${a.turma}:${dia}`;
    turmaDia.set(ktd, [...(turmaDia.get(ktd) ?? []), x.slot % inst.tempos]);
  }

  for (const a of inst.aulas) {
    const n = porAula.get(a.id) ?? 0;
    if (n !== a.quantidade) out.push({ regra: "quantidade", mensagem: `${nomeA(a.id)} (${nomeT(a.turma)}): ${n} de ${a.quantidade} aulas na semana.` });
  }
  for (const p of inst.professores) {
    const sem = profSemana.get(p.id) ?? 0;
    if (p.max_semana != null && sem > p.max_semana) out.push({ regra: "professor_carga_semana", mensagem: `${p.nome}: ${sem} aulas na semana (máximo ${p.max_semana}).` });
    if (p.max_dia != null)
      for (let d = 0; d < inst.dias; d++) {
        const n = profDia.get(`${p.id}:${d}`) ?? 0;
        if (n > p.max_dia) out.push({ regra: "professor_carga_dia", mensagem: `${p.nome}: ${n} aulas na ${DIAS_SEMANA[d]} (máximo ${p.max_dia}).` });
      }
  }
  for (const a of inst.aulas) {
    const max = a.max_dia ?? 2;
    for (let d = 0; d < inst.dias; d++) {
      const n = discDia.get(`${a.turma}:${a.disciplina}:${d}`) ?? 0;
      if (n > max) out.push({ regra: "disciplina_dia", mensagem: `${nomeA(a.id)} (${nomeT(a.turma)}): ${n} aulas na ${DIAS_SEMANA[d]} (máximo ${max}).` });
    }
  }
  for (const t of inst.turmas) {
    if (!t.sem_janela) continue;
    for (let d = 0; d < inst.dias; d++) {
      const ts = [...(turmaDia.get(`${t.id}:${d}`) ?? [])].sort((x, y) => x - y);
      if (ts.length && ts[ts.length - 1]! - ts[0]! + 1 !== ts.length) out.push({ regra: "turma_com_janela", mensagem: `${t.nome} tem aula vaga na ${DIAS_SEMANA[d]}.` });
    }
  }
  for (const tr of inst.travadas ?? []) {
    if (!aloc.some((x) => x.aula === tr.aula && x.slot === tr.slot && (tr.sala == null || x.sala === tr.sala))) out.push({ regra: "travada_movida", mensagem: `A aula travada de ${nomeA(tr.aula)} saiu da ${nomeDoSlot(inst, tr.slot)}.`, slot: tr.slot });
  }
  return out;
}

/** Regras fracas (spec 91 §4.3): quanto menor, melhor. O relatório mostra cada item. */
export function custoHorario(inst: InstanciaHorario, aloc: readonly AlocacaoHorario[]) {
  const aulas = new Map(inst.aulas.map((a) => [a.id, a]));
  const profs = new Map(inst.professores.map((p) => [p.id, p]));
  let janelas = 0;
  let preferencias = 0;
  let pesadasNoFim = 0;
  let concentracao = 0;
  const profDia = new Map<string, number[]>();
  const discDias = new Map<string, Set<number>>();
  for (const x of aloc) {
    const a = aulas.get(x.aula);
    if (!a) continue;
    const dia = Math.floor(x.slot / inst.tempos);
    const t = x.slot % inst.tempos;
    const k = `${a.professor}:${dia}`;
    profDia.set(k, [...(profDia.get(k) ?? []), t]);
    if (profs.get(a.professor)?.evitar?.includes(x.slot)) preferencias++;
    if (a.pesada && t === inst.tempos - 1) pesadasNoFim++;
    const kd = `${a.turma}:${a.disciplina}`;
    discDias.set(kd, (discDias.get(kd) ?? new Set()).add(dia));
  }
  for (const ts of profDia.values()) {
    const o = ts.sort((x, y) => x - y);
    janelas += o[o.length - 1]! - o[0]! + 1 - o.length;
  }
  for (const a of inst.aulas) {
    const ideal = Math.min(a.quantidade, inst.dias);
    concentracao += Math.max(0, ideal - (discDias.get(`${a.turma}:${a.disciplina}`)?.size ?? 0));
  }
  return { janelas, preferencias, pesadasNoFim, concentracao, total: janelas * 3 + preferencias * 2 + pesadasNoFim * 2 + concentracao };
}

/**
 * Diagnóstico ANTES de rodar o otimizador: contas simples que já provam que não tem solução (e dizem o porquê).
 * O otimizador também detecta, mas esta lista é o que a coordenação entende.
 */
export function diagnosticarHorario(inst: InstanciaHorario): string[] {
  const out: string[] = [];
  const total = inst.dias * inst.tempos;
  const aulasProf = new Map<string, number>();
  const aulasTurma = new Map<string, number>();
  for (const a of inst.aulas) {
    aulasProf.set(a.professor, (aulasProf.get(a.professor) ?? 0) + a.quantidade);
    aulasTurma.set(a.turma, (aulasTurma.get(a.turma) ?? 0) + a.quantidade);
    if (a.quantidade > inst.dias * (a.max_dia ?? 2)) out.push(`${a.nome ?? a.disciplina}: ${a.quantidade} aulas por semana não cabem com no máximo ${a.max_dia ?? 2} por dia.`);
    if (a.tipo_sala && !inst.salas.some((s) => s.tipo === a.tipo_sala)) out.push(`Não há sala do tipo "${a.tipo_sala}" cadastrada.`);
  }
  for (const p of inst.professores) {
    const n = aulasProf.get(p.id) ?? 0;
    const livres = total - new Set(p.indisponivel ?? []).size;
    if (n > livres) out.push(`${p.nome} tem ${n} aulas na grade e só ${livres} horários livres.`);
    if (p.max_semana != null && n > p.max_semana) out.push(`${p.nome} tem ${n} aulas na grade e a carga máxima é ${p.max_semana}.`);
    if (p.max_dia != null && n > p.max_dia * inst.dias) out.push(`${p.nome} tem ${n} aulas e no máximo ${p.max_dia} por dia (${p.max_dia * inst.dias} na semana).`);
  }
  for (const t of inst.turmas) {
    const n = aulasTurma.get(t.id) ?? 0;
    const cabe = t.slots?.length ? t.slots.length : total;
    if (n > cabe) out.push(`${t.nome} tem ${n} aulas na grade e só ${cabe} horários no turno.`);
  }
  const porTipo = new Map<string, number>();
  for (const a of inst.aulas) if (a.tipo_sala) porTipo.set(a.tipo_sala, (porTipo.get(a.tipo_sala) ?? 0) + a.quantidade);
  for (const [tipo, n] of porTipo) {
    const cap = inst.salas.filter((s) => s.tipo === tipo).length * total;
    if (cap && n > cap) out.push(`${n} aulas precisam de ${tipo} e só cabem ${cap} na semana.`);
  }
  return out;
}

// ============================================================ avaliação ============================================================

export type TipoAvaliacao = "nota" | "conceito";

export interface ConceitoFaixa {
  /** "A", "B", "Atingiu"... */
  conceito: string;
  /** a partir desta nota (0 a 10) */
  minimo: number;
}

export interface ConfigAvaliacao {
  tipo: TipoAvaliacao;
  /** períodos do ano: 2 (semestre), 3 (trimestre) ou 4 (bimestre) */
  periodos: 2 | 3 | 4;
  /** média para passar (0 a 10) */
  media_aprovacao: number;
  /** abaixo desta vai direto para reprovação (sem recuperação); null = toda nota abaixo da média tem recuperação */
  media_recuperacao: number | null;
  /** peso de cada período na média do ano (mesmo tamanho de `periodos`); vazio = pesos iguais */
  pesos_periodo: number[];
  /** frequência mínima (LDB art. 24, VI: 75%) */
  frequencia_minima: number;
  /** faixas do conceito, da maior para a menor */
  conceitos: ConceitoFaixa[];
  /** educação infantil: parecer descritivo, sem nota nem reprovação */
  parecer_descritivo: boolean;
  /** casas da média */
  casas: number;
}

export const CONCEITOS_PADRAO: ConceitoFaixa[] = [
  { conceito: "A", minimo: 9 },
  { conceito: "B", minimo: 7 },
  { conceito: "C", minimo: 5 },
  { conceito: "D", minimo: 0 },
];

export const CONFIG_AVALIACAO_PADRAO: ConfigAvaliacao = {
  tipo: "nota",
  periodos: 4,
  media_aprovacao: 6,
  media_recuperacao: null,
  pesos_periodo: [],
  frequencia_minima: 75,
  conceitos: CONCEITOS_PADRAO,
  parecer_descritivo: false,
  casas: 1,
};

/** Confere a configuração que a escola mandou (página de configuração). Lista de problemas em português. */
export function validarConfigAvaliacao(c: ConfigAvaliacao): string[] {
  const out: string[] = [];
  if (![2, 3, 4].includes(c.periodos)) out.push("Escolha semestre, trimestre ou bimestre.");
  if (c.media_aprovacao < 0 || c.media_aprovacao > 10) out.push("A média para passar vai de 0 a 10.");
  if (c.media_recuperacao != null && (c.media_recuperacao < 0 || c.media_recuperacao >= c.media_aprovacao)) out.push("A nota mínima da recuperação tem de ser menor que a média para passar.");
  if (c.pesos_periodo.length && (c.pesos_periodo.length !== c.periodos || c.pesos_periodo.some((p) => p <= 0))) out.push(`Informe ${c.periodos} pesos maiores que zero (um por período) ou deixe os pesos iguais.`);
  if (c.frequencia_minima < 0 || c.frequencia_minima > 100) out.push("A frequência mínima vai de 0 a 100%.");
  if (c.tipo === "conceito") {
    if (c.conceitos.length < 2) out.push("Cadastre pelo menos dois conceitos.");
    const nomes = new Set(c.conceitos.map((x) => x.conceito.trim().toLowerCase()));
    if (nomes.size !== c.conceitos.length || c.conceitos.some((x) => !x.conceito.trim())) out.push("Cada conceito precisa de um nome diferente.");
    if (!c.conceitos.some((x) => x.minimo === 0)) out.push("Um dos conceitos tem de começar em 0.");
  }
  return out;
}

const arred = (n: number, casas: number) => Math.round(n * 10 ** casas) / 10 ** casas;

/** Conceito de uma nota de 0 a 10. */
export function conceitoDaNota(nota: number, faixas: readonly ConceitoFaixa[] = CONCEITOS_PADRAO): string {
  const f = [...faixas].sort((a, b) => b.minimo - a.minimo).find((x) => nota >= x.minimo);
  return f?.conceito ?? faixas[faixas.length - 1]?.conceito ?? "";
}

/** Nota equivalente de um conceito (o piso da faixa), para a média do ano quando a escola lança conceito. */
export function notaDoConceito(conceito: string, faixas: readonly ConceitoFaixa[] = CONCEITOS_PADRAO): number | null {
  const ord = [...faixas].sort((a, b) => b.minimo - a.minimo);
  const i = ord.findIndex((x) => x.conceito.toLowerCase() === conceito.trim().toLowerCase());
  if (i < 0) return null;
  const teto = i === 0 ? 10 : ord[i - 1]!.minimo;
  return (ord[i]!.minimo + teto) / 2;
}

export interface AvaliacaoLancada {
  /** 0 a 10 (quando a escola lança conceito, a tela converte com notaDoConceito) */
  nota: number | null;
  peso: number;
  /** recuperação do período: substitui a média do período se for maior */
  recuperacao?: boolean;
}

/** Média de um período: ponderada pelas avaliações; a recuperação substitui se for maior. Sem nenhuma nota = null. */
export function mediaDoPeriodo(av: readonly AvaliacaoLancada[], casas = 1): number | null {
  const normais = av.filter((a) => !a.recuperacao && a.nota != null);
  const rec = av.filter((a) => a.recuperacao && a.nota != null).map((a) => a.nota!);
  if (!normais.length && !rec.length) return null;
  const somaPesos = normais.reduce((s, a) => s + (a.peso > 0 ? a.peso : 1), 0);
  const media = normais.length ? normais.reduce((s, a) => s + a.nota! * (a.peso > 0 ? a.peso : 1), 0) / somaPesos : 0;
  return arred(Math.max(media, ...rec), casas);
}

export type SituacaoAluno = "cursando" | "aprovado" | "recuperacao" | "reprovado_nota" | "reprovado_falta" | "parecer";

/**
 * Situação do aluno numa disciplina no ano: média dos períodos (com pesos), frequência e recuperação final.
 * `ano_fechado`: todos os períodos já têm média (antes disso, "cursando").
 */
export function situacaoNaDisciplina(c: ConfigAvaliacao, o: { medias: (number | null)[]; aulas_dadas: number; faltas: number; recuperacao_final?: number | null }) {
  const freq = o.aulas_dadas > 0 ? arred(((o.aulas_dadas - o.faltas) / o.aulas_dadas) * 100, 1) : 100;
  if (c.parecer_descritivo) return { media: null, conceito: null, frequencia: freq, situacao: "parecer" as SituacaoAluno };
  const pesos = c.pesos_periodo.length === c.periodos ? c.pesos_periodo : Array<number>(c.periodos).fill(1);
  const lancadas = o.medias.slice(0, c.periodos);
  const validas = lancadas.map((m, i) => ({ m, p: pesos[i]! })).filter((x) => x.m != null);
  const media = validas.length ? arred(validas.reduce((s, x) => s + x.m! * x.p, 0) / validas.reduce((s, x) => s + x.p, 0), c.casas) : null;
  const fechado = lancadas.length === c.periodos && lancadas.every((m) => m != null);
  let situacao: SituacaoAluno = "cursando";
  if (fechado && media != null) {
    if (freq < c.frequencia_minima) situacao = "reprovado_falta";
    else if (media >= c.media_aprovacao) situacao = "aprovado";
    else if (o.recuperacao_final != null) situacao = o.recuperacao_final >= c.media_aprovacao ? "aprovado" : "reprovado_nota";
    else if (c.media_recuperacao != null && media < c.media_recuperacao) situacao = "reprovado_nota";
    else situacao = "recuperacao";
  }
  const final = o.recuperacao_final != null && media != null ? Math.max(media, o.recuperacao_final) : media;
  return { media: final, conceito: final != null && c.tipo === "conceito" ? conceitoDaNota(final, c.conceitos) : null, frequencia: freq, situacao };
}

export const ROTULO_SITUACAO: Record<SituacaoAluno, string> = {
  cursando: "Cursando",
  aprovado: "Aprovado",
  recuperacao: "Recuperação",
  reprovado_nota: "Reprovado por nota",
  reprovado_falta: "Reprovado por falta",
  parecer: "Parecer descritivo",
};

/** Frequência abaixo do mínimo (alerta da coordenação, spec 91 §3.2). */
export const emRiscoDeFalta = (c: Pick<ConfigAvaliacao, "frequencia_minima">, aulasDadas: number, faltas: number) => aulasDadas > 0 && ((aulasDadas - faltas) / aulasDadas) * 100 < c.frequencia_minima;

// ============================================================ calendário ============================================================

export const LDB_DIAS_MINIMOS = 200;
export const LDB_HORAS_MINIMAS = 800;

/** Calendário do ano letivo (LDB art. 24, I). `minutosPorDia`: carga diária de aula. Cursos livres não têm mínimo legal. */
export function conferirCalendario(o: { diasLetivos: number; minutosPorDia: number; livre?: boolean }) {
  const horas = Math.round(((o.diasLetivos * o.minutosPorDia) / 60) * 10) / 10;
  const avisos: string[] = [];
  if (!o.livre) {
    if (o.diasLetivos < LDB_DIAS_MINIMOS) avisos.push(`O calendário tem ${o.diasLetivos} dias letivos; a lei pede pelo menos ${LDB_DIAS_MINIMOS}.`);
    if (horas < LDB_HORAS_MINIMAS) avisos.push(`O calendário tem ${horas} horas de aula; a lei pede pelo menos ${LDB_HORAS_MINIMAS}.`);
  }
  return { horas, ok: avisos.length === 0, avisos };
}

/** Dias letivos entre duas datas (aaaa-mm-dd), de segunda a sexta (e sábado quando a escola usa), sem os dias marcados. */
export function contarDiasLetivos(inicio: string, fim: string, o: { sabado?: boolean; semAula?: readonly string[] } = {}): number {
  const sem = new Set(o.semAula ?? []);
  let n = 0;
  const d = new Date(`${inicio}T12:00:00Z`);
  const f = new Date(`${fim}T12:00:00Z`);
  while (d <= f) {
    const dow = d.getUTCDay();
    const iso = d.toISOString().slice(0, 10);
    if ((dow >= 1 && dow <= 5) || (o.sabado && dow === 6)) if (!sem.has(iso)) n++;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return n;
}

// ============================================================ faculdade ============================================================

export interface DisciplinaCurso {
  id: string;
  nome: string;
  creditos: number;
  /** ids das disciplinas que precisam estar aprovadas antes */
  pre_requisitos: string[];
  /** semestre sugerido na matriz (0 = optativa) */
  semestre: number;
  optativa?: boolean;
}

export interface TurmaOfertada {
  id: string;
  disciplina: string;
  /** slots da semana (mesmo sistema do horário) */
  slots: number[];
  vagas: number;
  ocupadas: number;
}

export interface ProblemaGrade {
  tipo: "pre_requisito" | "choque" | "sem_vaga" | "creditos_max" | "creditos_min" | "ja_aprovada" | "repetida";
  mensagem: string;
}

/**
 * O aluno monta a grade do semestre (spec 91 §7.1 item 3): confere pré-requisito, choque de horário, vagas, disciplina já
 * aprovada ou escolhida duas vezes e o limite de créditos. Lista vazia = pode matricular.
 */
export function conferirGradeDoAluno(
  o: { disciplinas: readonly DisciplinaCurso[]; escolhidas: readonly TurmaOfertada[]; aprovadas: readonly string[]; creditos_min?: number; creditos_max?: number; tempos: number },
): ProblemaGrade[] {
  const out: ProblemaGrade[] = [];
  const disc = new Map(o.disciplinas.map((d) => [d.id, d]));
  const aprovadas = new Set(o.aprovadas);
  const nome = (id: string) => disc.get(id)?.nome ?? id;
  const vistas = new Set<string>();
  const ocup = new Map<number, string>();
  let creditos = 0;
  for (const t of o.escolhidas) {
    const d = disc.get(t.disciplina);
    if (vistas.has(t.disciplina)) out.push({ tipo: "repetida", mensagem: `${nome(t.disciplina)} foi escolhida duas vezes.` });
    vistas.add(t.disciplina);
    if (aprovadas.has(t.disciplina)) out.push({ tipo: "ja_aprovada", mensagem: `${nome(t.disciplina)} já está aprovada no seu histórico.` });
    const faltam = (d?.pre_requisitos ?? []).filter((p) => !aprovadas.has(p));
    if (faltam.length) out.push({ tipo: "pre_requisito", mensagem: `${nome(t.disciplina)} pede antes: ${faltam.map(nome).join(", ")}.` });
    if (t.ocupadas >= t.vagas) out.push({ tipo: "sem_vaga", mensagem: `A turma de ${nome(t.disciplina)} está cheia.` });
    for (const s of t.slots) {
      const outra = ocup.get(s);
      if (outra && outra !== t.disciplina) out.push({ tipo: "choque", mensagem: `${nome(t.disciplina)} e ${nome(outra)} no mesmo horário (${nomeDoSlot({ tempos: o.tempos }, s)}).` });
      else ocup.set(s, t.disciplina);
    }
    creditos += d?.creditos ?? 0;
  }
  if (o.creditos_max != null && creditos > o.creditos_max) out.push({ tipo: "creditos_max", mensagem: `${creditos} créditos passam do máximo de ${o.creditos_max} no semestre.` });
  if (o.creditos_min != null && o.escolhidas.length && creditos < o.creditos_min) out.push({ tipo: "creditos_min", mensagem: `${creditos} créditos ficam abaixo do mínimo de ${o.creditos_min} no semestre.` });
  return out;
}

/** Disciplinas que o aluno já pode cursar (pré-requisitos cumpridos e ainda não aprovadas), na ordem da matriz. */
export function disciplinasLiberadas(disciplinas: readonly DisciplinaCurso[], aprovadas: readonly string[]): DisciplinaCurso[] {
  const ok = new Set(aprovadas);
  return disciplinas.filter((d) => !ok.has(d.id) && d.pre_requisitos.every((p) => ok.has(p))).sort((a, b) => (a.semestre || 99) - (b.semestre || 99) || a.nome.localeCompare(b.nome));
}

/** Coeficiente de rendimento: média das notas finais ponderada pelos créditos (reprovadas entram; trancadas não). */
export function coeficienteRendimento(h: readonly { nota: number | null; creditos: number; situacao: "aprovado" | "reprovado" | "trancado" | "cursando" }[], casas = 2): number | null {
  const v = h.filter((x) => (x.situacao === "aprovado" || x.situacao === "reprovado") && x.nota != null && x.creditos > 0);
  if (!v.length) return null;
  return arred(v.reduce((s, x) => s + x.nota! * x.creditos, 0) / v.reduce((s, x) => s + x.creditos, 0), casas);
}

/** Integralização: créditos aprovados sobre o total do curso. */
export function integralizacao(disciplinas: readonly DisciplinaCurso[], aprovadas: readonly string[], creditosCurso?: number) {
  const ok = new Set(aprovadas);
  const feitos = disciplinas.filter((d) => ok.has(d.id)).reduce((s, d) => s + d.creditos, 0);
  const total = creditosCurso ?? disciplinas.filter((d) => !d.optativa).reduce((s, d) => s + d.creditos, 0);
  return { feitos, total, percentual: total ? Math.min(100, Math.round((feitos / total) * 1000) / 10) : 0 };
}

/** Detecta ciclo nos pré-requisitos (cadastro errado da matriz). Devolve um caminho do ciclo ou null. */
export function cicloDePreRequisito(disciplinas: readonly DisciplinaCurso[]): string[] | null {
  const mapa = new Map(disciplinas.map((d) => [d.id, d.pre_requisitos]));
  const estado = new Map<string, 1 | 2>();
  const pilha: string[] = [];
  const visitar = (id: string): string[] | null => {
    if (estado.get(id) === 2) return null;
    if (estado.get(id) === 1) return [...pilha.slice(pilha.indexOf(id)), id];
    estado.set(id, 1);
    pilha.push(id);
    for (const p of mapa.get(id) ?? []) {
      const c = visitar(p);
      if (c) return c;
    }
    pilha.pop();
    estado.set(id, 2);
    return null;
  };
  for (const d of disciplinas) {
    const c = visitar(d.id);
    if (c) return c;
  }
  return null;
}
