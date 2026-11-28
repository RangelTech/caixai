/**
 * Busca na tabela oficial de NCM (Siscomex). A tabela vem de infra/ncm/atualizar_ncm.py e fica na memória:
 * ~10 mil linhas, busca por palavra ou por começo do código em poucos milissegundos.
 */
import { NCM_TABELA, NCM_VIGENCIA } from "../dados/ncm.js";

export interface ItemNcm {
  codigo: string;
  /** Último nível (o que diferencia este NCM dos vizinhos). */
  nome: string;
  /** Caminho completo, da posição até o item. */
  descricao: string;
}

const semAcento = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

let indice: { codigo: string; descricao: string; nome: string; busca: string; buscaNome: string }[] | null = null;
function carregar() {
  if (!indice)
    indice = NCM_TABELA.map(([codigo, descricao]) => {
      const partes = descricao.split(" › ");
      const nome = partes.length > 1 && partes.at(-1) === "outros" ? `${partes.at(-2)} (outros)` : partes.at(-1)!;
      return { codigo, descricao, nome, busca: semAcento(descricao), buscaNome: semAcento(nome) };
    });
  return indice;
}

const item = (x: { codigo: string; nome: string; descricao: string }): ItemNcm => ({ codigo: x.codigo, nome: x.nome, descricao: x.descricao });

export const vigenciaNcm = () => NCM_VIGENCIA;

export function ncmPorCodigo(codigo: string): ItemNcm | null {
  const d = codigo.replace(/\D/g, "");
  const x = carregar().find((n) => n.codigo === d);
  return x ? item(x) : null;
}

/** Por código (começo) ou por palavras (todas precisam aparecer). Quem tem a palavra no último nível vem antes. */
export function buscarNcm(q: string, limite = 20): ItemNcm[] {
  const t = q.trim();
  if (!t) return [];
  const digitos = t.replace(/[.\s]/g, "");
  if (/^\d{2,8}$/.test(digitos)) return carregar().filter((n) => n.codigo.startsWith(digitos)).slice(0, limite).map(item);
  const palavras = semAcento(t)
    .split(/\s+/)
    .filter((p) => p.length >= 2)
    // plural simples: "biscoitos" acha "biscoito" e vice-versa
    .map((p) => (p.length > 4 && p.endsWith("s") ? p.slice(0, -1) : p));
  if (!palavras.length) return [];
  const achados = carregar().filter((n) => palavras.every((p) => n.busca.includes(p)));
  const pontos = (n: (typeof achados)[number]) => palavras.filter((p) => n.buscaNome.includes(p)).length * 10 - n.descricao.length / 200;
  return achados
    .sort((x, y) => pontos(y) - pontos(x))
    .slice(0, limite)
    .map(item);
}
