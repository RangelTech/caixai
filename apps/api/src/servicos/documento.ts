/**
 * CPF/CNPJ é a identidade da empresa no Gesthor: um documento, uma empresa, e o teste de 7 dias só uma vez por documento.
 * CNPJ é conferido na Receita (BrasilAPI, grátis): precisa existir e estar ATIVO. CPF só pelos dígitos (não há consulta
 * pública grátis de CPF); o CPF de quem paga vem da Cakto e amarra o teste ao pagador.
 */
import { cnpjValido, cpfValido } from "@caixai/core";
import { ErroApi } from "../erros.js";

export type ConsultaCnpj = (cnpj: string) => Promise<{ situacao: string; razao: string; fantasia?: string; cnae?: string; cidade?: string; uf?: string } | "nao_encontrado" | null>;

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
