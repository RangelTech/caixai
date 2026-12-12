// Spec 97 B3: servidor da loja entre os aparelhos e a nuvem (internet caiu, Wi-Fi da loja continua).
import { PGlite } from "@electric-sql/pglite";
import { uuidv7, type UsuarioAcesso } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErroTransporte, JANELA_MS, aplicarLinhas, criarHubLoja, mudancasDesde, sincronizar, type Transporte } from "../src/index.js";

let agora = 1_765_000_000_000;
const passar = (ms: number) => (agora += ms);
const TENANT = uuidv7();
const dono: UsuarioAcesso = { id: "dono", ativo: true, dono: true, perfis: [], lojas: [] };

let nuvem: Armazem, loja: Armazem, celA: Armazem, celB: Armazem;
let internet = true; // internet da loja (o Wi-Fi interno sempre funciona)

const direto: Transporte = { enviar: (l) => aplicarLinhas(nuvem, TENANT, dono, l), buscar: (c) => mudancasDesde(nuvem, TENANT, c) };
const caiu = () => {
  throw new ErroTransporte(0, "sem_rede", "sem internet");
};
/** A nuvem vista de dentro da loja: some quando a internet cai. */
const nuvemDaLoja: Transporte = {
  enviar: async (l) => (internet ? direto.enviar(l) : caiu()),
  buscar: async (c) => (internet ? direto.buscar(c) : caiu()),
};
const hub = () => criarHubLoja({ a: loja, tenantId: TENANT, nuvem: nuvemDaLoja });
const syncCel = async (cel: Armazem, id: string) => {
  passar(JANELA_MS + 1);
  return sincronizar(cel, TENANT, id, hub());
};
const syncLoja = async () => {
  passar(JANELA_MS + 1);
  return sincronizar(loja, TENANT, "loja", nuvemDaLoja);
};
const nome = (a: Armazem, id: string) => a.emTenant(TENANT, (tx) => tx.selectFrom("perfil").select(["nome", "sinc"]).where("id", "=", id).executeTakeFirst());
const criar = (a: Armazem, n: string) => {
  const id = uuidv7();
  return a.emTenant(TENANT, (tx) => tx.insertInto("perfil").values({ id, tenant_id: TENANT, nome: n, padrao: 0, ...a.controle() }).execute()).then(() => id);
};

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvem = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => agora });
  loja = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "loja", agora: () => agora });
  celA = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "celA", agora: () => agora });
  celB = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "celB", agora: () => agora });
  await nuvem.semTenant((tx) => tx.insertInto("tenant").values({ id: TENANT, nome: "Bar do Zé", documento: null, plano: null, ativo: 1, demonstracao: 0, ...nuvem.controle() }).execute());
});
afterAll(async () => {
  await Promise.all([nuvem.fechar(), loja.fechar(), celA.fechar(), celB.fechar()]);
});

describe("servidor da loja (aparelho ↔ loja ↔ nuvem)", () => {
  it("com internet: o que o celular manda vai para a nuvem e fica na loja na hora", async () => {
    const id = await criar(celA, "Garçom");
    const r = await syncCel(celA, "celA");
    expect(r.aceitas).toBe(1);
    expect((await nome(nuvem, id))?.nome).toBe("Garçom");
    const naLoja = await nome(loja, id);
    expect(naLoja?.nome).toBe("Garçom"); // já está na loja, sem esperar a rodada da loja
    expect(naLoja?.sinc).not.toBeNull(); // com o sinc da nuvem: a loja não reenvia
    expect((await syncLoja()).enviadas).toBe(0);
  });

  it("internet caiu: o celular A lança, o celular B vê pela loja, nada vai para a nuvem ainda", async () => {
    internet = false;
    const id = await criar(celA, "Comanda da mesa 4");
    const r = await syncCel(celA, "celA");
    expect(r.aceitas).toBe(1);
    expect((await nome(celA, id))?.sinc).toBe("loja"); // entregue na loja: o celular não reenvia
    expect((await syncCel(celA, "celA")).enviadas).toBe(0);
    expect(await nome(nuvem, id)).toBeUndefined();
    expect((await nome(loja, id))?.sinc).toBeNull(); // pendente na loja
    await syncCel(celB, "celB");
    expect((await nome(celB, id))?.nome).toBe("Comanda da mesa 4"); // o outro garçom vê, sem internet
  });

  it("a internet volta: a loja sobe o pendente e todos convergem com o sinc da nuvem", async () => {
    internet = true;
    const pend = await criar(celA, "Item lançado sem internet");
    internet = false;
    await syncCel(celA, "celA");
    internet = true;
    const r = await syncLoja();
    expect(r.aceitas).toBeGreaterThanOrEqual(2); // a comanda da mesa 4 e este item
    expect((await nome(nuvem, pend))?.nome).toBe("Item lançado sem internet");
    expect(await criarHubLoja({ a: loja, tenantId: TENANT, nuvem: nuvemDaLoja }).pendentes()).toHaveLength(0);
    await syncCel(celA, "celA");
    await syncCel(celB, "celB");
    for (const a of [celA, celB]) {
      const p = await nome(a, pend);
      expect(p?.nome).toBe("Item lançado sem internet");
      expect(p?.sinc).not.toBe("loja"); // trocou o marcador da loja pelo sinc real da nuvem
    }
  });

  it("dois celulares editam o mesmo cadastro sem internet: vence o mais recente, em todos", async () => {
    internet = true;
    const id = await criar(celA, "Mesa 7");
    await syncCel(celA, "celA");
    await syncCel(celB, "celB");
    internet = false;
    const editar = (a: Armazem, n: string) =>
      a.emTenant(TENANT, async (tx) => {
        const c = a.controle();
        await tx.updateTable("perfil").set({ nome: n, versao: c.versao, atualizado_em: c.atualizado_em, sinc: null, origem: c.origem }).where("id", "=", id).execute();
      });
    await editar(celA, "Mesa 7 (A)");
    passar(10);
    await editar(celB, "Mesa 7 (B)"); // mais nova
    await syncCel(celB, "celB");
    await syncCel(celA, "celA"); // a do A chega depois, mas é mais antiga
    await syncCel(celA, "celA");
    internet = true;
    await syncLoja();
    await syncCel(celA, "celA");
    await syncCel(celB, "celB");
    for (const a of [nuvem, loja, celA, celB]) expect((await nome(a, id))?.nome).toBe("Mesa 7 (B)");
  });

  it("erro de regra da nuvem (não é falta de rede) continua sendo erro: não esconde recusa", async () => {
    const recusa: Transporte = {
      enviar: async () => {
        throw new ErroTransporte(403, "sem_permissao", "sem permissão");
      },
      buscar: (c) => direto.buscar(c),
    };
    const h = criarHubLoja({ a: loja, tenantId: TENANT, nuvem: recusa });
    await expect(h.enviar([{ tabela: "perfil", dados: { id: uuidv7() } }])).rejects.toThrow("sem permissão");
  });
});
