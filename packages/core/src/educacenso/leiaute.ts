/** Descritor do leiaute de importação/exportação do Educacenso (gerado da planilha oficial do Inep, ver scripts/educacenso_leiaute.py). */
export interface CampoLeiaute {
  /** posição do campo no registro (1 = tipo de registro) */
  n: number;
  nome: string;
  /** s = obrigatório, n = opcional, c = condicional (regra em `regras`) */
  obg: "s" | "n" | "c" | "";
  /** tamanho máximo (0 = sem tamanho: o campo vai vazio na importação) */
  tm: number;
  tipo: string;
  dominio?: Record<string, string>;
  tabela?: string;
  regras: string[];
}
export interface RegistroLeiaute {
  tipo: string;
  descricao: string;
  campos: CampoLeiaute[];
  grupos: { campos: string; nome: string; regra: string }[];
}
export interface Leiaute {
  ano: number;
  versao: string;
  situacao: "referencia" | "oficial";
  delimitador: string;
  registros: RegistroLeiaute[];
  regrasGerais: string[];
  tabelas: { etapas: Record<string, string>; paises: Record<string, string>; areas: Record<string, string> };
}
