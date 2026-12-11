/**
 * CPF/CNPJ é a identidade da empresa no Gesthor: um documento, uma empresa, e o teste de 7 dias só uma vez por documento.
 * CNPJ é conferido na Receita (BrasilAPI, grátis): precisa existir e estar ATIVO. CPF só pelos dígitos (não há consulta
 * pública grátis de CPF); o CPF de quem paga vem da Cakto e amarra o teste ao pagador.
 */
import { cnpjValido, cpfValido } from "@caixai/core";
import { ErroApi } from "../erros.js";

export type ConsultaCnpj = (cnpj: string) => Promise<{ situacao: string; razao: string; fantasia?: string; cnae?: string; cidade?: string; uf?: string } | "nao_encontrado" | null>;

/** Dados completos de um CNPJ para o cadastro de cliente, fornecedor e transportadora. */
export interface FichaCnpj {
  cnpj: string;
  razao: string;
  fantasia: string | null;
  situacao: string;
  telefone: string | null;
  email: string | null;
  ie: string | null;
  endereco: { logradouro: string; numero: string; complemento: string | null; bairro: string; cMun: string; municipio: string; uf: string; cep: string };
}
export type BuscaFichaCnpj = (cnpj: string) => Promise<FichaCnpj | "nao_encontrado" | null>;

const MINUSCULAS = new Set(["de", "da", "do", "das", "dos", "e"]);
/** "RUA ROSIMIRA MARQUES" → "Rua Rosimira Marques" (a Receita manda tudo em maiúsculas). */
export const capitalizar = (t: string) =>
  t.trim().replace(/\s+/g, " ").toLowerCase().split(" ").map((p, i) => (i && MINUSCULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1))).join(" ");

/** Inscrição estadual ativa na UF da empresa (cnpj.ws, aberto). É só um complemento: sem resposta, o usuário preenche. */
async function ieDoCnpj(cnpj: string, uf: string, buscar: typeof fetch): Promise<string | null> {
  try {
    const r = await buscar(`https://publica.cnpj.ws/cnpj/${cnpj}`, { signal: AbortSignal.timeout(5000), headers: { "user-agent": "gesthor/1.0" } });
    if (!r.ok) return null;
    const j = (await r.json()) as { estabelecimento?: { inscricoes_estaduais?: { inscricao_estadual?: string; ativo?: boolean; estado?: { sigla?: string } }[] } };
    return j.estabelecimento?.inscricoes_estaduais?.find((x) => x.ativo && x.estado?.sigla === uf)?.inscricao_estadual ?? null;
  } catch {
    return null;
  }
}

export async function buscarFichaCnpj(cnpj: string, buscar: typeof fetch = fetch): Promise<FichaCnpj | "nao_encontrado" | null> {
  try {
    const r = await buscar(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { signal: AbortSignal.timeout(6000), headers: { "user-agent": "gesthor/1.0" } });
    if (r.status === 404) return "nao_encontrado";
    if (!r.ok) return null;
    const j = (await r.json()) as Record<string, string | number | null | undefined>;
    const t = (k: string) => String(j[k] ?? "").trim();
    const uf = t("uf");
    return {
      cnpj,
      razao: t("razao_social"),
      fantasia: t("nome_fantasia") || null,
      situacao: t("descricao_situacao_cadastral").toUpperCase(),
      telefone: soDigitos(t("ddd_telefone_1")) || null,
      email: t("email").toLowerCase() || null,
      ie: await ieDoCnpj(cnpj, uf, buscar),
      endereco: {
        logradouro: capitalizar(`${t("descricao_tipo_de_logradouro")} ${t("logradouro")}`).slice(0, 60),
        numero: t("numero") || "S/N",
        complemento: capitalizar(t("complemento")).slice(0, 60) || null,
        bairro: capitalizar(t("bairro")).slice(0, 60),
        cMun: t("codigo_municipio_ibge"),
        municipio: capitalizar(t("municipio")),
        uf,
        cep: soDigitos(t("cep")).replace(/^(\d{5})(\d{3})$/, "$1-$2"),
      },
    };
  } catch {
    return null;
  }
}

export const soDigitos = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");

/** BrasilAPI (dados abertos da Receita). Sem resposta = null (não trava o cadastro por instabilidade de terceiro). */
export const consultarCnpjBrasilApi: ConsultaCnpj = async (cnpj) => {
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { signal: AbortSignal.timeout(6000), headers: { "user-agent": "caixai/1.0" } });
    if (r.status === 404) return "nao_encontrado";
    if (!r.ok) return null;
    const j = (await r.json()) as { descricao_situacao_cadastral?: string; razao_social?: string; nome_fantasia?: string; cnae_fiscal?: number | string; municipio?: string; uf?: string };
    return { situacao: (j.descricao_situacao_cadastral ?? "").toUpperCase(), razao: j.razao_social ?? "", fantasia: j.nome_fantasia ?? "", cnae: j.cnae_fiscal ? String(j.cnae_fiscal) : "", cidade: j.municipio ?? "", uf: j.uf ?? "" };
  } catch {
    return null;
  }
};

/** Confere o documento do cadastro. Devolve só os dígitos. */
export async function conferirDocumento(doc: string, consultar: ConsultaCnpj | null): Promise<string> {
  const d = soDigitos(doc);
  if (d.length === 11) {
    if (!cpfValido(d)) throw new ErroApi(422, "documento_invalido", "CPF inválido. Confira os números.");
    return d;
  }
  if (d.length !== 14 || !cnpjValido(d)) throw new ErroApi(422, "documento_invalido", "Informe um CPF ou CNPJ válido.");
  const r = consultar ? await consultar(d) : null;
  if (r === "nao_encontrado") throw new ErroApi(422, "cnpj_inexistente", "Este CNPJ não existe na Receita Federal.");
  if (r && r.situacao && r.situacao !== "ATIVA") throw new ErroApi(422, "cnpj_inativo", `Este CNPJ está ${r.situacao.toLowerCase()} na Receita Federal.`);
  return d;
}
