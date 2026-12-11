import { describe, expect, it } from "vitest";
import { buscarFichaCnpj, capitalizar } from "../src/servicos/documento.js";

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status });

describe("ficha do CNPJ no cadastro", () => {
  it("monta o endereço e a inscrição estadual ativa da UF", async () => {
    const r = await buscarFichaCnpj("50588514000188", (async (u: string) =>
      u.includes("brasilapi")
        ? resposta(200, { razao_social: "RF TUBOS LTDA", nome_fantasia: "", descricao_situacao_cadastral: "ATIVA", descricao_tipo_de_logradouro: "RUA", logradouro: "ROSIMIRA MARQUES", numero: "214", complemento: "QUADRA02 LOTE 09", bairro: "PRQ BURITI", cep: "74485812", municipio: "GOIANIA", uf: "GO", codigo_municipio_ibge: 5208707, ddd_telefone_1: "6295342234", email: null })
        : resposta(200, { estabelecimento: { inscricoes_estaduais: [{ inscricao_estadual: "111", ativo: false, estado: { sigla: "GO" } }, { inscricao_estadual: "201341859", ativo: true, estado: { sigla: "GO" } }] } })) as never);
    expect(r).toMatchObject({ razao: "RF TUBOS LTDA", fantasia: null, ie: "201341859", telefone: "6295342234", endereco: { logradouro: "Rua Rosimira Marques", numero: "214", cMun: "5208707", uf: "GO", cep: "74485-812" } });
  });
  it("CNPJ que não existe e consulta fora do ar", async () => {
    expect(await buscarFichaCnpj("0", (async () => resposta(404, {})) as never)).toBe("nao_encontrado");
    expect(await buscarFichaCnpj("0", (async () => Promise.reject(new Error("rede"))) as never)).toBeNull();
    expect(capitalizar("AVENIDA DAS NACOES")).toBe("Avenida das Nacoes");
  });
});
