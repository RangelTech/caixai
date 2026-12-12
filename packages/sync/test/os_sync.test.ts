// Spec 97 §3 (técnico offline): OS e serviço em campo sobem e descem; número repetido entre aparelhos sem internet.
import { PGlite } from "@electric-sql/pglite";
import { uuidv7, type UsuarioAcesso } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JANELA_MS, aplicarLinhas, mudancasDesde, sincronizar, type Transporte } from "../src/index.js";

let agora = 1_765_000_000_000;
const TENANT = uuidv7();
const LOJA = uuidv7();
const dono: UsuarioAcesso = { id: "dono", ativo: true, dono: true, perfis: [], lojas: [] };
let nuvem: Armazem, celA: Armazem, celB: Armazem;
const transporte: Transporte = { enviar: (l) => aplicarLinhas(nuvem, TENANT, dono, l), buscar: (c) => mudancasDesde(nuvem, TENANT, c) };
const sync = (cel: Armazem, id: string) => {
  agora += JANELA_MS + 1;
  return sincronizar(cel, TENANT, id, transporte);
};
const abrirOs = async (a: Armazem, cliente: string) => {
  const id = uuidv7();
  await a.emTenant(TENANT, async (tx) => {
    const m = await tx.selectFrom("ordem_servico").select((eb) => eb.fn.max("numero").as("n")).where("tenant_id", "=", TENANT).where("loja_id", "=", LOJA).executeTakeFirst();
    await tx.insertInto("ordem_servico").values({
      id, tenant_id: TENANT, loja_id: LOJA, numero: Number(m?.n ?? 0) + 1, status: "aberta", cliente_id: null, cliente_nome: cliente, telefone: null,
      equipamento: "Geladeira", marca_modelo: null, serie: null, defeito: "Não gela", observacoes: null, laudo: null, responsavel_id: null, previsao: null,
      token: `tk-${id}`, aprovada_em: null, aprovado_por: null, recusa_motivo: null, entregue_em: null, recebido_por: null, assinatura: null, venda_id: null,
      usuario_id: uuidv7(), momento: agora, tecnico_id: null, placa: null, veiculo_ano: null, veiculo_motor: null, veiculo_combustivel: null, km: null, ...a.controle(),
    }).execute();
  });
  return id;
};
const numeros = (a: Armazem) => a.emTenant(TENANT, (tx) => tx.selectFrom("ordem_servico").select(["id", "numero"]).where("tenant_id", "=", TENANT).orderBy("numero").execute());

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvem = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => agora });
  celA = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "celA", agora: () => agora });
  celB = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "celB", agora: () => agora });
  await nuvem.semTenant((tx) => tx.insertInto("tenant").values({ id: TENANT, nome: "Refrigeração", documento: null, plano: null, ativo: 1, demonstracao: 0, ...nuvem.controle() }).execute());
});
afterAll(async () => {
  await Promise.all([nuvem.fechar(), celA.fechar(), celB.fechar()]);
});

describe("OS sem internet (spec 97)", () => {
  it("dois técnicos abrem a OS nº 1 sem internet: a nuvem guarda as duas (1 e 2), com link público, e todos ficam iguais", async () => {
    const a = await abrirOs(celA, "Ana");
    const b = await abrirOs(celB, "Bruno");
    expect((await sync(celA, "celA")).aceitas).toBe(1);
    expect((await sync(celB, "celB")).aceitas).toBe(1);
    const naNuvem = await numeros(nuvem);
    expect(naNuvem.map((x) => [x.id, x.numero])).toEqual([[a, 1], [b, 2]]);
    const idx = await nuvem.semTenant((tx) => tx.selectFrom("os_indice").select(["os_id", "token"]).where("tenant_id", "=", TENANT).execute());
    expect(idx.map((x) => x.os_id).sort()).toEqual([a, b].sort());
    // ida e volta: os dois aparelhos terminam com a mesma numeração da nuvem
    await sync(celA, "celA");
    await sync(celB, "celB");
    await sync(celA, "celA");
    expect((await numeros(celA)).map((x) => [x.id, x.numero])).toEqual([[a, 1], [b, 2]]);
    expect((await numeros(celB)).map((x) => [x.id, x.numero])).toEqual([[a, 1], [b, 2]]);
  });

  it("cliente antigo (sem os=1) não recebe OS; foto da OS sobe mas não desce", async () => {
    const tudo = await mudancasDesde(nuvem, TENANT, "0", 500, { os: false });
    expect(tudo.linhas.some((l) => l.tabela === "ordem_servico")).toBe(false);
    const os = (await numeros(celA))[0]!.id;
    const foto = uuidv7();
    await celA.emTenant(TENANT, (tx) => tx.insertInto("os_foto").values({ id: foto, tenant_id: TENANT, os_id: os, imagem: "data:image/jpeg;base64,AAAA", legenda: null, momento: agora, tipo: "antes", lat: null, lng: null, ...celA.controle() }).execute());
    expect((await sync(celA, "celA")).aceitas).toBe(1);
    expect(await nuvem.emTenant(TENANT, (tx) => tx.selectFrom("os_foto").select("id").where("id", "=", foto).executeTakeFirst())).toBeTruthy();
    const novas = await mudancasDesde(nuvem, TENANT, "0");
    expect(novas.linhas.some((l) => l.tabela === "os_foto")).toBe(false);
  });
});
