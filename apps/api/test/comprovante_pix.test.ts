// Spec 99 §1.1: conferir comprovante de Pix (pelo código E2E ou pela foto) no extrato do banco e nos Pix do Gesthor;
// aceitar grava o E2E e o mesmo comprovante não serve de novo.
import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import type { ModeloIa } from "../src/servicos/ia.js";

const E2E = "E18236120202612131402s0a1b2c3d4e";
const E2E_OK = "E18236120202612131402A0B1C2D3E4F".slice(0, 32);
const JPEG = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("print-do-pix")]).toString("base64")}`;
let a: Armazem, app: AppCaixai, tk = "", tenantId = "";
let leitura = "{}";
const ia: ModeloIa = { async *responder() { yield leitura; } };
const req = async (m: string, c: string, corpo?: unknown) => {
  const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};

beforeAll(async () => {
  a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
  app = criarApp(a, { permiteCadastro: true, ia });
  const r = await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Açaí da Praça", nome: "Leo", email: "leo@a.com", senha: "senha-forte-1" }) })).json();
  tk = r.token;
  tenantId = r.tenantId ?? r.tenant_id;
  // extrato do banco já importado: entrou R$ 58,90 do João em 13/12 com o E2E no identificador
  await a.emTenant(tenantId, (tx) =>
    tx.insertInto("extrato_lancamento").values({ id: uuidv7(), tenant_id: tenantId, conta_id: uuidv7(), identificador: `pix-${E2E_OK}`, data: "2026-12-13", valor: 5890, credito: 1, descricao: "PIX RECEBIDO", contraparte: "JOAO SILVA", casado_tipo: null, casado_id: null, situacao: "a_identificar", momento: Date.now() } as never).execute(),
  );
});
afterAll(async () => a.fechar());

describe("conferir comprovante de Pix", () => {
  it("pelo código: caiu; aceitar grava; usar de novo é barrado", async () => {
    const r = await req("POST", "/v1/pix/conferir", { e2e: E2E_OK, valor: 5890 });
    expect(r.json).toMatchObject({ situacao: "confirmado", data: "2026-12-13" });
    expect(r.json.mensagem).toMatch(/JOAO SILVA/);
    expect((await req("POST", "/v1/pix/conferir", { e2e: E2E_OK, valor: 5890, aceitar: { origem_tipo: "caixa" } })).json.aceito).toBe(true);
    const de2 = await req("POST", "/v1/pix/conferir", { e2e: E2E_OK, valor: 5890 });
    expect(de2.json.situacao).toBe("ja_usado");
  });

  it("valor que não entrou: não caiu; código inválido é recusado", async () => {
    const r = await req("POST", "/v1/pix/conferir", { e2e: "E18236120202612131403B0B1C2D3E4F", valor: 9999 });
    expect(r.json.situacao).toBe("nao_achado");
    expect((await req("POST", "/v1/pix/conferir", { e2e: "123", valor: 100 })).json.erro).toBe("e2e_invalido");
  });

  it("pela foto: lê o print, avisa agendamento e valor diferente do digitado", async () => {
    leitura = JSON.stringify({ e2e: null, valor: "58,90", data: "2026-12-13", hora: "14:02", pagador: "João Silva", banco_pagador: "Nubank" });
    const r = await req("POST", "/v1/pix/comprovante", { imagem: JPEG });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ situacao: "provavel", lido: { valor: 5890, pagador: "João Silva" } });
    const dif = await req("POST", "/v1/pix/comprovante", { imagem: JPEG, valor: 6890 });
    expect(dif.json.alerta).toMatch(/diferente do valor digitado/);
    leitura = JSON.stringify({ valor: "58.90", agendado: true });
    const ag = await req("POST", "/v1/pix/comprovante", { imagem: JPEG });
    expect(ag.json.mensagem).toMatch(/AGENDAMENTO/);
    // a tela formata lido.valor como centavos: o agendado tem de vir no mesmo formato do Pix comum (antes vinha "58.90" e o caixa ficava em branco)
    expect(ag.json).toMatchObject({ situacao: "nao_achado", lido: { valor: 5890 } });
    expect(E2E.length).toBe(32);
  });
});
