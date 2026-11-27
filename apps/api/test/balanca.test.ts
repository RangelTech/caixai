import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import {
  emuladorBalanca,
  lerBalancaRede,
  type ProtocoloBalanca,
} from "@caixai/impressao";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("balança de checkout", () => {
  let a: Armazem;
  let nuvem: AppCaixai;
  let caixa: AppCaixai;
  let tk: string;
  let peso: number | "instavel" = 1250;
  let em: Awaited<ReturnType<typeof emuladorBalanca>>;
  const req = async (app: AppCaixai, m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, {
      method: m,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tk}`,
      },
      ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
    });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };

  beforeAll(async () => {
    em = await emuladorBalanca(() => peso);
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, {
      no: "nuvem",
    });
    nuvem = criarApp(a, { permiteCadastro: true });
    // o "caixa instalado": mesma base, com o computador e a balança de verdade (emulador TCP)
    caixa = criarApp(a, {
      terminalLocal: () => "01a00000-0000-7000-8000-000000000001",
      perifericos: {
        lerBalanca: (b) =>
          lerBalancaRede(b.endereco, b.protocolo as ProtocoloBalanca),
        listar: async () => ({
          impressoras: [
            { nome: "EPSON TM-T20", porta: "USB001", driver: "EPSON" },
          ],
          portas: ["COM3"],
        }),
      },
    });
    tk = (
      await (
        await nuvem.request("/v1/empresas", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            empresa: "Hortifruti",
            nome: "Ana",
            email: "ana@h.com",
            senha: "senha-forte-1",
          }),
        })
      ).json()
    ).token;
  });
  afterAll(async () => (await em.fechar(), await a.fechar()));

  it("cadastro valida porta e endereço", async () => {
    expect(
      (
        await req(caixa, "POST", "/v1/balancas", {
          nome: "Toledo",
          tipo: "serial",
          endereco: "/dev/ttyS0",
        })
      ).json.erro,
    ).toBe("endereco");
    expect(
      (
        await req(caixa, "POST", "/v1/balancas", {
          nome: "Toledo",
          tipo: "rede",
          endereco: "x y",
        })
      ).json.erro,
    ).toBe("endereco");
    const r = await req(caixa, "POST", "/v1/balancas", {
      nome: "Toledo Prix 4",
      protocolo: "toledo",
      tipo: "rede",
      endereco: `127.0.0.1:${em.porta}`,
    });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const l = (await req(caixa, "GET", "/v1/balancas")).json;
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({
      nome: "Toledo Prix 4",
      deste_computador: true,
    });
  });

  it("no caixa: lê o peso; instável vira aviso", async () => {
    expect((await req(caixa, "GET", "/v1/balanca")).json).toEqual({
      balanca: "Toledo Prix 4",
      pode_ler: true,
    });
    expect((await req(caixa, "GET", "/v1/balanca/peso")).json).toMatchObject({
      peso: 1250,
      situacao: "estavel",
      mensagem: null,
    });
    peso = "instavel";
    expect((await req(caixa, "GET", "/v1/balanca/peso")).json).toMatchObject({
      peso: null,
      situacao: "instavel",
    });
    peso = 412;
    const id = (await req(caixa, "GET", "/v1/balancas")).json[0].id;
    expect(
      (await req(caixa, "POST", `/v1/balancas/${id}/teste`)).json.peso,
    ).toBe(412);
  });

  it("na nuvem (navegador): não lê, explica; balança de outro computador não vale aqui", async () => {
    expect((await req(nuvem, "GET", "/v1/balanca")).json).toEqual({
      balanca: null,
      pode_ler: false,
    });
    expect((await req(nuvem, "GET", "/v1/balanca/peso")).json.erro).toBe(
      "sem_balanca",
    );
    expect(
      (await req(nuvem, "GET", "/v1/perifericos/disponiveis")).json.instalado,
    ).toBe(false);
    expect(
      (await req(caixa, "GET", "/v1/perifericos/disponiveis")).json,
    ).toMatchObject({ instalado: true, portas: ["COM3"] });
  });

  it("balança desligada: mensagem clara", async () => {
    const id = (await req(caixa, "GET", "/v1/balancas")).json[0].id;
    await req(caixa, "PUT", `/v1/balancas/${id}`, {
      nome: "Toledo Prix 4",
      tipo: "rede",
      endereco: "127.0.0.1:1",
    });
    const r = await req(caixa, "GET", "/v1/balanca/peso");
    expect(r.status).toBe(422);
    expect(r.json.mensagem).toMatch(/balança 127\.0\.0\.1:1/);
    expect((await req(caixa, "DELETE", `/v1/balancas/${id}`)).status).toBe(204);
    expect((await req(caixa, "GET", "/v1/balanca")).json.balanca).toBeNull();
  }, 20000);

  it("impressora serial exige COMx:velocidade", async () => {
    expect(
      (
        await req(caixa, "POST", "/v1/impressoras", {
          nome: "Bematech",
          tipo: "serial",
          endereco: "COM3",
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await req(caixa, "POST", "/v1/impressoras", {
          nome: "Bematech",
          tipo: "serial",
          endereco: "LPT1",
        })
      ).json.erro,
    ).toBe("endereco");
    expect(
      (
        await req(caixa, "POST", "/v1/impressoras", {
          nome: "Epson USB",
          tipo: "usb",
          endereco: "EPSON TM-T20 Receipt",
        })
      ).status,
    ).toBe(201);
  });
});
