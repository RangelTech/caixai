import { certificadoDeTeste, type Transporte } from "@caixai/fiscal";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Aba "Situação da SEFAZ": o lojista vê se vai conseguir emitir (NFC-e e NF-e do estado dele), sem martelar a SEFAZ.
let agora = Date.UTC(2026, 11, 2, 13, 0);
let resposta: "107" | "108" | "erro" = "107";
const chamadas: string[] = [];
const sefaz: Transporte = async (url) => {
  chamadas.push(url);
  if (resposta === "erro") throw new Error("SEFAZ não respondeu em 30 s");
  return `<Envelope><retConsStatServ><cStat>${resposta}</cStat><xMotivo>${resposta === "107" ? "Servico em Operacao" : "Servico Paralisado Momentaneamente"}</xMotivo><tMed>1</tMed></retConsStatServ></Envelope>`;
};

describe("situação da SEFAZ para o lojista", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const get = async () => (await app.request("/v1/fiscal/sefaz", { headers: { authorization: `Bearer ${tk}` } })).json() as Promise<any>;

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 5), transporte: sefaz } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja SP", nome: "Ana", email: "a@t.com", senha: "senha-forte-1" }) })).json()).token;
    const h = { "content-type": "application/json", authorization: `Bearer ${tk}` };
    await app.request("/v1/fiscal/config", { method: "PUT", headers: h, body: JSON.stringify({ cnpj: "65.505.647/0001-10", ie: "110042490114", regime: "simples", razao_social: "Loja SP Ltda", endereco: { logradouro: "Rua A", numero: "1", bairro: "Se", cMun: "3550308", municipio: "Sao Paulo", uf: "SP", cep: "01001-000" } }) });
  });
  afterAll(async () => a.fechar());

  it("sem certificado: avisa em vez de consultar", async () => {
    const r = await get();
    expect(r).toMatchObject({ uf: "SP", nfce: { situacao: "sem_certificado" }, nfe: { situacao: "sem_certificado" } });
    expect(chamadas).toHaveLength(0);
  });

  it("consulta a SEFAZ do estado da loja (SP: NFC-e e NF-e em endereços diferentes) e guarda por 3 minutos", async () => {
    await app.request("/v1/fiscal/certificado", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, body: JSON.stringify({ pfx_base64: certificadoDeTeste().toString("base64"), senha: "teste" }) });
    const r = await get();
    expect(r.nfce).toMatchObject({ situacao: "em_operacao", cStat: "107", autorizador: "SP" });
    expect(r.nfe).toMatchObject({ situacao: "em_operacao", autorizador: "SP" });
    expect(chamadas.some((u) => u.includes("nfce.fazenda.sp.gov.br"))).toBe(true);
    expect(chamadas.some((u) => u.includes("nfe.fazenda.sp.gov.br") && !u.includes("nfce"))).toBe(true);
    expect(r.certificado.dias_para_vencer).toBeGreaterThan(0);
    const n = chamadas.length;
    resposta = "108";
    await get();
    expect(chamadas.length).toBe(n); // ainda no cache
    agora += 4 * 60_000;
    expect((await get()).nfce.situacao).toBe("paralisado");
    resposta = "erro";
    agora += 4 * 60_000;
    expect((await get()).nfe).toMatchObject({ situacao: "sem_resposta" });
  });
});
