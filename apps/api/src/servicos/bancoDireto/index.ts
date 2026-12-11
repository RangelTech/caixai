/**
 * Conexão direta com o banco (spec 95), a segunda opção ao lado da NeXT. `provedorDireto` devolve o adaptador do banco:
 * Inter e Asaas completos; os demais, Pix padrão do Banco Central (o boleto e o extrato deles continuam pela NeXT).
 */
import { bancoDireto } from "@caixai/core";
import { asaas } from "./asaas.js";
import { ClienteBanco, type CredenciaisDiretas, type OpcoesHttpDireto } from "./http.js";
import { inter } from "./inter.js";
import { PERFIS_PIX, pixBcb } from "./pixBcb.js";
import type { Ambiente, ProvedorDireto } from "./tipos.js";

export { ErroBanco, type ChamadaDireta, type CredenciaisDiretas, type OpcoesHttpDireto } from "./http.js";
export type * from "./tipos.js";

export interface ConexaoDireta { banco: string; ambiente: Ambiente; cred: CredenciaisDiretas; empresa: { nome: string; documento: string } }
export interface OpcoesDireto extends OpcoesHttpDireto {
  /** chave do cofre (cifra as credenciais do lojista) */
  chave: Uint8Array;
  /** espera entre consultas (testes passam uma que não espera) */
  dorme?: (ms: number) => Promise<void>;
  hoje?: () => string;
}

export function provedorDireto(c: ConexaoDireta, o: Omit<OpcoesDireto, "chave"> = {}): ProvedorDireto {
  const cli = new ClienteBanco(c.banco, c.cred, o);
  if (c.banco === "inter") return inter(cli, c.ambiente, o.dorme);
  if (c.banco === "asaas") return asaas(cli, c.ambiente, c.empresa, o.hoje);
  if (PERFIS_PIX[c.banco] && bancoDireto(c.banco)) {
    const pix = pixBcb(cli, c.banco, c.ambiente);
    return { banco: c.banco, capacidades: new Set(["pix"]), testar: pix.testar, pix: { criar: pix.criar, consultar: pix.consultar, cancelar: pix.cancelar } };
  }
  throw new Error(`Banco sem conexão direta: ${c.banco}`);
}

/** PEM a partir do que a tela manda (arquivo em base64, que pode ser PEM ou DER). */
export function pemDe(b64: string | undefined, tipo: "CERTIFICATE" | "PRIVATE KEY"): string | undefined {
  if (!b64) return undefined;
  const bruto = Buffer.from(b64.replace(/\s/g, ""), "base64");
  const texto = bruto.toString("utf8");
  if (texto.includes("-----BEGIN")) return texto;
  const linhas = bruto.toString("base64").match(/.{1,64}/g)?.join("\n") ?? "";
  return `-----BEGIN ${tipo}-----\n${linhas}\n-----END ${tipo}-----\n`;
}
