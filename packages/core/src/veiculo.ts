/**
 * Veículos (spec 67 §30): concessionária, revenda e loja de motos. O veículo é um produto com estoque 1 e uma ficha
 * (placa, chassi, Renavam, ano, km...). Aqui ficam as validações e os textos, iguais na API e na tela.
 */

export const TIPOS_VEICULO = ["carros", "motos", "caminhoes"] as const;
export type TipoVeiculo = (typeof TIPOS_VEICULO)[number];
export const NOME_TIPO_VEICULO: Record<TipoVeiculo, string> = { carros: "Carro", motos: "Moto", caminhoes: "Caminhão" };

export const COMBUSTIVEIS = ["Flex", "Gasolina", "Etanol", "Diesel", "Elétrico", "Híbrido", "GNV"] as const;
export const CAMBIOS = ["Manual", "Automático", "Automatizado", "CVT"] as const;
export const SITUACOES_VEICULO = ["seminovo", "novo", "consignado"] as const;
export type SituacaoVeiculo = (typeof SITUACOES_VEICULO)[number];
export const NOME_SITUACAO_VEICULO: Record<SituacaoVeiculo, string> = { seminovo: "Seminovo", novo: "0 km", consignado: "Consignado" };

/** Opcionais mais comuns (a tela oferece como chips; o lojista pode escrever outros). */
export const OPCIONAIS_COMUNS = [
  "Ar-condicionado", "Direção hidráulica", "Direção elétrica", "Vidros elétricos", "Travas elétricas", "Alarme", "Airbag", "Freio ABS",
  "Câmera de ré", "Sensor de estacionamento", "Central multimídia", "Bancos de couro", "Teto solar", "Rodas de liga leve", "Piloto automático",
  "Faróis de LED", "Partida sem chave", "Único dono", "Revisões na concessionária", "IPVA pago",
] as const;

/** Placa antiga (ABC1234) ou Mercosul (ABC1D23), sem traço e em maiúsculas. */
export const normalizarPlaca = (p: string) => p.toUpperCase().replace(/[^A-Z0-9]/g, "");
export function placaValida(p: string): boolean {
  return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(normalizarPlaca(p));
}
export function formatarPlaca(p: string | null | undefined): string {
  const x = normalizarPlaca(p ?? "");
  if (!x) return "";
  return /^[A-Z]{3}[0-9]{4}$/.test(x) ? `${x.slice(0, 3)}-${x.slice(3)}` : x;
}

/** Chassi (VIN): 17 caracteres, sem I, O e Q. */
export const normalizarChassi = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");
export function chassiValido(c: string): boolean {
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(normalizarChassi(c));
}

/** Renavam: 11 números com dígito verificador (os antigos de 9 completam com zeros à esquerda). */
export function renavamValido(r: string): boolean {
  let d = r.replace(/\D/g, "");
  if (d.length === 9) d = `00${d}`;
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const base = d.slice(0, 10).split("").reverse().map(Number);
  const pesos = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3];
  const soma = base.reduce((s, n, i) => s + n * pesos[i]!, 0);
  let dv = 11 - (soma % 11);
  if (dv >= 10) dv = 0;
  return dv === Number(d[10]);
}

export interface FichaVeiculo {
  tipo_veiculo: TipoVeiculo;
  marca: string;
  modelo: string;
  versao?: string | null;
  ano_fabricacao: number;
  ano_modelo: number;
  cor?: string | null;
  combustivel?: string | null;
  cambio?: string | null;
  km?: number | null;
  placa?: string | null;
  chassi?: string | null;
  renavam?: string | null;
  portas?: number | null;
  situacao: SituacaoVeiculo;
}

/** Nome do produto para listas, cupom e loja: "VW Amarok Highline 2.0 2014/2014 Prata". */
export function descricaoVeiculo(v: Pick<FichaVeiculo, "marca" | "modelo" | "versao" | "ano_fabricacao" | "ano_modelo" | "cor">): string {
  const anos = v.ano_fabricacao === v.ano_modelo ? String(v.ano_modelo) : `${v.ano_fabricacao}/${v.ano_modelo}`;
  return [v.marca, v.modelo, v.versao, anos, v.cor].filter((x) => x && String(x).trim()).join(" ").replace(/\s+/g, " ").trim().slice(0, 120);
}

/** Problemas da ficha (vazio = ok). Ano de modelo pode ser o de fabricação ou o seguinte. */
export function problemasVeiculo(v: FichaVeiculo, anoAtual: number): string[] {
  const p: string[] = [];
  if (!v.marca.trim()) p.push("Informe a marca.");
  if (!v.modelo.trim()) p.push("Informe o modelo.");
  if (v.ano_fabricacao < 1900 || v.ano_fabricacao > anoAtual + 1) p.push("Ano de fabricação inválido.");
  if (v.ano_modelo < v.ano_fabricacao || v.ano_modelo > v.ano_fabricacao + 1) p.push("O ano do modelo é o de fabricação ou o seguinte.");
  if (v.placa && !placaValida(v.placa)) p.push("Placa inválida (ex.: ABC1D23 ou ABC-1234).");
  if (v.chassi && !chassiValido(v.chassi)) p.push("Chassi inválido: 17 letras e números, sem I, O e Q.");
  if (v.renavam && !renavamValido(v.renavam)) p.push("Renavam inválido (11 números).");
  if (v.km != null && (v.km < 0 || v.km > 5_000_000)) p.push("Quilometragem inválida.");
  if (v.situacao === "novo" && v.km && v.km > 300) p.push("Carro 0 km com mais de 300 km rodados: marque como seminovo.");
  return p;
}

/** "R$ 85.386,00" (FIPE) -> centavos. */
export function valorFipe(t: string | null | undefined): number | null {
  const d = (t ?? "").replace(/[^\d,]/g, "").replace(",", ".");
  const n = Number(d);
  return d && Number.isFinite(n) ? Math.round(n * 100) : null;
}
