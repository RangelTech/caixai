/**
 * Educacenso (spec 91 §9.6): arquivo de migração do Censo Escolar. O leiaute muda TODO ANO e vem do Inep (portal do
 * Educacenso); por isso ele é DADO (descritor versionado), não código. O descritor abaixo é a REFERÊNCIA de trabalho
 * (registros 00 escola, 20 turma, 30 pessoa física, 50 docente na turma, 60 matrícula; campos separados por "|", datas
 * dd/mm/aaaa) e precisa ser conferido campo a campo com o leiaute oficial do ano antes da importação em produção, que
 * o Educacenso aceita UMA vez. O que o sistema garante: nenhum campo obrigatório vazio, domínio e formato conferidos.
 */

export interface CampoLeiaute {
  chave: string;
  nome: string;
  obrigatorio: boolean;
  formato?: "texto" | "num" | "data" | "cpf";
  max?: number;
  dominio?: Record<string, string>;
}
export interface RegistroLeiaute { tipo: string; descricao: string; campos: CampoLeiaute[] }
export interface Leiaute { ano: number; versao: string; situacao: "referencia" | "oficial"; delimitador: string; registros: RegistroLeiaute[] }

export const DOMINIOS_CENSO = {
  sexo: { "1": "Masculino", "2": "Feminino" },
  cor_raca: { "0": "Não declarada", "1": "Branca", "2": "Preta", "3": "Parda", "4": "Amarela", "5": "Indígena" },
  nacionalidade: { "1": "Brasileira", "2": "Brasileira nascida no exterior ou naturalizada", "3": "Estrangeira" },
  sim_nao: { "0": "Não", "1": "Sim" },
  escolaridade: { "1": "Não concluiu o ensino fundamental", "2": "Ensino fundamental", "3": "Ensino médio", "4": "Ensino superior" },
  funcao_docente: { "1": "Docente", "2": "Auxiliar/assistente educacional", "3": "Profissional/monitor de atividade complementar", "4": "Tradutor e intérprete de Libras" },
  mediacao: { "1": "Presencial", "2": "Semipresencial", "3": "Educação a distância" },
} as const;

/** Etapas mais usadas (código da etapa de ensino do Censo). Conferir a tabela completa no leiaute oficial do ano. */
export const ETAPAS_CENSO: Record<string, string> = {
  "1": "Educação infantil - creche", "2": "Educação infantil - pré-escola",
  "14": "Ensino fundamental de 9 anos - 1º ano", "15": "Ensino fundamental de 9 anos - 2º ano", "16": "Ensino fundamental de 9 anos - 3º ano",
  "17": "Ensino fundamental de 9 anos - 4º ano", "18": "Ensino fundamental de 9 anos - 5º ano", "19": "Ensino fundamental de 9 anos - 6º ano",
  "20": "Ensino fundamental de 9 anos - 7º ano", "21": "Ensino fundamental de 9 anos - 8º ano", "41": "Ensino fundamental de 9 anos - 9º ano",
  "25": "Ensino médio - 1ª série", "26": "Ensino médio - 2ª série", "27": "Ensino médio - 3ª série",
};

const c = (chave: string, nome: string, obrigatorio: boolean, x: Partial<CampoLeiaute> = {}): CampoLeiaute => ({ chave, nome, obrigatorio, ...x });

export const LEIAUTE_REFERENCIA: Leiaute = {
  ano: 2026,
  versao: "referência 1 (conferir com o leiaute oficial do Inep)",
  situacao: "referencia",
  delimitador: "|",
  registros: [
    { tipo: "00", descricao: "Escola", campos: [c("inep_escola", "Código INEP da escola", true, { formato: "num", max: 8 }), c("inicio", "Início do ano letivo", true, { formato: "data" }), c("fim", "Fim do ano letivo", true, { formato: "data" })] },
    { tipo: "20", descricao: "Turma", campos: [c("inep_escola", "Código INEP da escola", true, { formato: "num", max: 8 }), c("codigo", "Código da turma na escola", true, { max: 20 }), c("inep_id", "Código INEP da turma", false, { formato: "num", max: 10 }), c("nome", "Nome da turma", true, { max: 80 }), c("mediacao", "Tipo de mediação", true, { dominio: DOMINIOS_CENSO.mediacao }), c("hora_inicio", "Hora de início", true, { max: 5 }), c("hora_fim", "Hora de fim", true, { max: 5 }), c("etapa", "Etapa de ensino", true, { dominio: ETAPAS_CENSO })] },
    { tipo: "30", descricao: "Pessoa física", campos: [
      c("inep_escola", "Código INEP da escola", true, { formato: "num", max: 8 }), c("codigo", "Código da pessoa na escola", true, { max: 20 }), c("inep_id", "Identificação única (INEP)", false, { formato: "num", max: 12 }),
      c("cpf", "CPF", false, { formato: "cpf" }), c("nome", "Nome completo", true, { max: 100 }), c("nascimento", "Data de nascimento", true, { formato: "data" }),
      c("mae", "Nome da mãe (filiação 1)", false, { max: 100 }), c("pai", "Nome do pai (filiação 2)", false, { max: 100 }),
      c("sexo", "Sexo", true, { dominio: DOMINIOS_CENSO.sexo }), c("cor_raca", "Cor/raça", true, { dominio: DOMINIOS_CENSO.cor_raca }),
      c("nacionalidade", "Nacionalidade", true, { dominio: DOMINIOS_CENSO.nacionalidade }), c("municipio_nascimento", "Município de nascimento (código IBGE)", true, { formato: "num", max: 7 }),
      c("deficiencia", "Tem deficiência, TEA ou altas habilidades", true, { dominio: DOMINIOS_CENSO.sim_nao }),
      c("escolaridade", "Escolaridade (só docente)", false, { dominio: DOMINIOS_CENSO.escolaridade }),
    ] },
    { tipo: "50", descricao: "Docente na turma", campos: [c("inep_escola", "Código INEP da escola", true, { formato: "num", max: 8 }), c("pessoa", "Código da pessoa na escola", true), c("turma", "Código da turma na escola", true), c("funcao", "Função", true, { dominio: DOMINIOS_CENSO.funcao_docente })] },
    { tipo: "60", descricao: "Matrícula", campos: [c("inep_escola", "Código INEP da escola", true, { formato: "num", max: 8 }), c("pessoa", "Código da pessoa na escola", true), c("turma", "Código da turma na escola", true), c("transporte", "Usa transporte escolar público", true, { dominio: DOMINIOS_CENSO.sim_nao })] },
  ],
};

export interface LinhaCenso { tipo: string; ref: { alvo: "escola" | "turma" | "aluno" | "professor"; id: string; nome: string }; valores: Record<string, string | number | null | undefined> }
export interface ProblemaCenso { alvo: LinhaCenso["ref"]["alvo"]; id: string; nome: string; campo: string; mensagem: string }

const dataBr = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("/") : iso);

/** Confere cada linha contra o leiaute: obrigatório, domínio, formato e tamanho. */
export function conferirCenso(leiaute: Leiaute, linhas: readonly LinhaCenso[]): ProblemaCenso[] {
  const out: ProblemaCenso[] = [];
  for (const l of linhas) {
    const reg = leiaute.registros.find((r) => r.tipo === l.tipo);
    if (!reg) continue;
    for (const f of reg.campos) {
      const v = l.valores[f.chave];
      const s = v == null ? "" : String(v).trim();
      const p = (m: string) => out.push({ alvo: l.ref.alvo, id: l.ref.id, nome: l.ref.nome, campo: f.nome, mensagem: m });
      if (!s) {
        if (f.obrigatorio) p("falta");
        continue;
      }
      if (f.dominio && !(s in f.dominio)) p(`valor "${s}" fora da lista`);
      if (f.formato === "num" && !/^\d+$/.test(s)) p("só números");
      if (f.formato === "data" && !/^(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})$/.test(s)) p("data inválida");
      if (f.formato === "cpf" && s.replace(/\D/g, "").length !== 11) p("CPF com 11 números");
      if (f.max && s.length > f.max) p(`passa de ${f.max} caracteres`);
    }
  }
  return out;
}

/** Monta o arquivo (uma linha por registro, campos na ordem do leiaute, sem o delimitador dentro dos valores). */
export function gerarArquivoCenso(leiaute: Leiaute, linhas: readonly LinhaCenso[]): string {
  const ordem = leiaute.registros.map((r) => r.tipo);
  return [...linhas]
    .sort((a, b) => ordem.indexOf(a.tipo) - ordem.indexOf(b.tipo))
    .map((l) => {
      const reg = leiaute.registros.find((r) => r.tipo === l.tipo)!;
      const vals = reg.campos.map((f) => {
        const v = l.valores[f.chave];
        let s = v == null ? "" : String(v).trim();
        if (f.formato === "data") s = dataBr(s);
        if (f.formato === "cpf") s = s.replace(/\D/g, "");
        return s.replaceAll(leiaute.delimitador, " ").normalize("NFC");
      });
      return [l.tipo, ...vals].join(leiaute.delimitador);
    })
    .join("\r\n");
}

/** Lê o arquivo que o Educacenso devolve e tira (tipo, código na escola, ID do Inep) de turmas e pessoas. */
export function lerRetornoCenso(texto: string, leiaute: Leiaute = LEIAUTE_REFERENCIA): { tipo: "20" | "30"; codigo: string; inep_id: string }[] {
  const out: { tipo: "20" | "30"; codigo: string; inep_id: string }[] = [];
  for (const linha of texto.split(/\r?\n/)) {
    const p = linha.split(leiaute.delimitador);
    const tipo = p[0];
    if (tipo !== "20" && tipo !== "30") continue;
    const reg = leiaute.registros.find((r) => r.tipo === tipo)!;
    const iCod = reg.campos.findIndex((f) => f.chave === "codigo") + 1;
    const iInep = reg.campos.findIndex((f) => f.chave === "inep_id") + 1;
    const codigo = (p[iCod] ?? "").trim();
    const inep = (p[iInep] ?? "").trim();
    if (codigo && /^\d+$/.test(inep)) out.push({ tipo, codigo, inep_id: inep });
  }
  return out;
}
