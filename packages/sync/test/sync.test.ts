import { PGlite } from "@electric-sql/pglite";
import { PERFIS_PADRAO, uuidv7, type UsuarioAcesso } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JANELA_MS, aplicarLinhas, mudancasDesde, sincronizar, type Transporte } from "../src/index.js";

let agora = 1_764_000_000_000;
const relogioTeste = () => agora;
const passar = (ms: number) => (agora += ms);

const TENANT = uuidv7();
const OUTRO = uuidv7();
const dono: UsuarioAcesso = { id: "dono", ativo: true, dono: true, perfis: [], lojas: [] };
const caixa: UsuarioAcesso = { id: "cx", ativo: true, perfis: [PERFIS_PADRAO.find((p) => p.id === "padrao:caixa")!], lojas: [] };

let nuvem: Armazem;
let t1: Armazem;
let t2: Armazem;

const transporte = (acesso: UsuarioAcesso = dono, limite?: number): Transporte => ({
  enviar: (linhas) => aplicarLinhas(nuvem, TENANT, acesso, linhas),
  buscar: (cursor) => mudancasDesde(nuvem, TENANT, cursor, limite),
});

const sync = async (t: Armazem, id: string, acesso?: UsuarioAcesso, limite?: number) => {
  passar(JANELA_MS + 1); // a nuvem só entrega o que tem mais de 5 s
  return sincronizar(t, TENANT, id, transporte(acesso, limite));
};

const perfilDe = (a: Armazem, id: string) => a.emTenant(TENANT, (tx) => tx.selectFrom("perfil").selectAll().where("id", "=", id).executeTakeFirst());

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvem = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: relogioTeste });
  t1 = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1", agora: relogioTeste });
  t2 = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t2", agora: relogioTeste });
  await nuvem.semTenant((tx) => tx.insertInto("tenant").values({ id: TENANT, nome: "Mercadinho", documento: null, plano: null, ativo: 1, demonstracao: 0, ...nuvem.controle() }).execute());
});
afterAll(async () => {
  await Promise.all([nuvem.fechar(), t1.fechar(), t2.fechar()]);
});

const PERFIL = uuidv7();
const USUARIO = uuidv7();

describe("sincronização instalado ↔ nuvem", () => {
  it("o que a nuvem grava desce para o terminal, sem a senha", async () => {
    await nuvem.emTenant(TENANT, async (tx) => {
      await tx.insertInto("perfil").values({ id: PERFIL, tenant_id: TENANT, nome: "Caixa", padrao: 1, ...nuvem.controle() }).execute();
      await tx.insertInto("usuario").values({ id: USUARIO, tenant_id: TENANT, nome: "Ana", email: "ana@m.com", senha_hash: "scrypt$segredo", pin_hash: "pin", dono: 1, ativo: 1, ...nuvem.controle() }).execute();
    });
    const r = await sync(t1, "t1");
    expect(r.recebidas).toBe(2);
    const u = await t1.emTenant(TENANT, (tx) => tx.selectFrom("usuario").selectAll().where("id", "=", USUARIO).executeTakeFirstOrThrow());
    expect(u.senha_hash).toBeNull();
    expect(u.pin_hash).toBe("pin");
    expect(u.sinc).not.toBeNull();
  });

  it("cadastro feito offline num terminal sobe e chega no outro", async () => {
    const novo = uuidv7();
    await t1.emTenant(TENANT, async (tx) => {
      await tx.insertInto("perfil").values({ id: novo, tenant_id: TENANT, nome: "Estoquista", padrao: 0, ...t1.controle() }).execute();
      await tx.insertInto("perfil_tela").values({ id: uuidv7(), tenant_id: TENANT, perfil_id: novo, tela: "estoque", ...t1.controle() }).execute();
    });
    const r1 = await sync(t1, "t1");
    expect(r1.aceitas).toBe(2);
    expect(r1.recusadas).toEqual([]);
    expect((await perfilDe(nuvem, novo))?.nome).toBe("Estoquista");
    // não reenvia o que já subiu
    expect((await sync(t1, "t1")).enviadas).toBe(0);
    await sync(t2, "t2");
    expect((await perfilDe(t2, novo))?.nome).toBe("Estoquista");
  });

  it("duas edições do mesmo cadastro: vence a mais recente, e todos convergem", async () => {
    await sync(t2, "t2");
    const editar = (a: Armazem, nome: string) =>
      a.emTenant(TENANT, async (tx) => {
        const c = a.controle();
        await tx.updateTable("perfil").set({ nome, versao: c.versao, atualizado_em: c.atualizado_em, sinc: null, origem: c.origem }).where("id", "=", PERFIL).execute();
      });
    await editar(t1, "Caixa da manhã");
    passar(10);
    await editar(t2, "Caixa da tarde"); // mais nova
    await sync(t2, "t2");
    await sync(t1, "t1"); // a do t1 chega depois, mas é mais antiga
    await sync(t2, "t2");
    for (const a of [nuvem, t1, t2]) expect((await perfilDe(a, PERFIL))?.nome).toBe("Caixa da tarde");
  });

  it("terminal que ficou dias offline: a alteração antiga ainda chega aos outros", async () => {
    const velho = uuidv7();
    // t1 grava agora, mas só sincroniza 3 dias depois; t2 sincroniza várias vezes no meio
    await t1.emTenant(TENANT, (tx) => tx.insertInto("perfil").values({ id: velho, tenant_id: TENANT, nome: "Feito offline", padrao: 0, ...t1.controle() }).execute());
    for (let i = 0; i < 3; i++) {
      passar(24 * 60 * 60 * 1000);
      await sync(t2, "t2");
    }
    await sync(t1, "t1");
    await sync(t2, "t2");
    expect((await perfilDe(t2, velho))?.nome).toBe("Feito offline");
  });

  it("terminal não apaga a senha nem vira dono", async () => {
    // t1 altera o nome do usuário (a linha local não tem a senha)
    await t1.emTenant(TENANT, async (tx) => {
      const c = t1.controle();
      await tx.updateTable("usuario").set({ nome: "Ana Paula", dono: 0, versao: c.versao, sinc: null }).where("id", "=", USUARIO).execute();
    });
    await sync(t1, "t1");
    const n = await nuvem.emTenant(TENANT, (tx) => tx.selectFrom("usuario").selectAll().where("id", "=", USUARIO).executeTakeFirstOrThrow());
    expect(n.nome).toBe("Ana Paula");
    expect(n.senha_hash).toBe("scrypt$segredo");
    expect(n.dono).toBe(1); // protegido: vale o da nuvem

    const intruso = uuidv7();
    await t1.emTenant(TENANT, (tx) => tx.insertInto("usuario").values({ id: intruso, tenant_id: TENANT, nome: "Novo", email: "novo@m.com", senha_hash: null, pin_hash: null, dono: 1, ativo: 1, ...t1.controle() }).execute());
    await sync(t1, "t1");
    const i = await nuvem.emTenant(TENANT, (tx) => tx.selectFrom("usuario").select("dono").where("id", "=", intruso).executeTakeFirstOrThrow());
    expect(i.dono).toBe(0);
  });

  it("recusa linha de outra empresa, tabela que não sobe, falta de tela e relógio adiantado", async () => {
    const c = t1.controle();
    const r = await aplicarLinhas(nuvem, TENANT, dono, [
      { tabela: "perfil", dados: { id: uuidv7(), tenant_id: OUTRO, nome: "X", padrao: 0, ...c } },
      { tabela: "terminal", dados: { id: uuidv7(), tenant_id: TENANT, ...c } },
      { tabela: "perfil", dados: { id: uuidv7(), tenant_id: TENANT, nome: "Y", padrao: 0, ...c, versao: `${String(agora + 3_600_000).padStart(15, "0")}-00000-t1` } },
    ]);
    expect(r.map((x) => x.resultado === "recusado" && x.motivo).sort()).toEqual(["outra_empresa", "relogio_adiantado", "tabela_nao_sobe"]);
    const semTela = await aplicarLinhas(nuvem, TENANT, caixa, [{ tabela: "perfil", dados: { id: uuidv7(), tenant_id: TENANT, nome: "Z", padrao: 0, ...t1.controle() } }]);
    expect(semTela[0]).toMatchObject({ resultado: "recusado", motivo: "sem_tela:usuarios_perfis" });
  });

  it("recusa fica registrada no terminal e não volta a ser enviada", async () => {
    const id = uuidv7();
    await t2.emTenant(TENANT, (tx) => tx.insertInto("perfil").values({ id, tenant_id: TENANT, nome: "Do caixa", padrao: 0, ...t2.controle() }).execute());
    const r = await sync(t2, "t2", caixa);
    expect(r.recusadas).toEqual([{ tabela: "perfil", id, motivo: "sem_tela:usuarios_perfis" }]);
    expect((await sync(t2, "t2", caixa)).enviadas).toBe(0);
    const ev = await t2.emTenant(TENANT, (tx) => tx.selectFrom("evento_sync").selectAll().where("resultado", "=", "recusado").execute());
    expect(ev.length).toBeGreaterThan(0);
  });

  it("a nuvem só entrega o que tem mais de 5 s (commit fora de ordem não fica para trás)", async () => {
    const id = uuidv7();
    await nuvem.emTenant(TENANT, (tx) => tx.insertInto("perfil").values({ id, tenant_id: TENANT, nome: "Recente", padrao: 0, ...nuvem.controle() }).execute());
    const m = await mudancasDesde(nuvem, TENANT, "0");
    expect(m.linhas.some((l) => l.dados.id === id)).toBe(false);
    passar(JANELA_MS + 1);
    const m2 = await mudancasDesde(nuvem, TENANT, "0");
    expect(m2.linhas.some((l) => l.dados.id === id)).toBe(true);
  });

  it("paginação: terminal novo recebe tudo em páginas pequenas", async () => {
    const t3 = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t3", agora: relogioTeste });
    const r = await sync(t3, "t3", dono, 2);
    const naNuvem = await nuvem.emTenant(TENANT, async (tx) => {
      let n = 0;
      for (const t of ["perfil", "perfil_tela", "usuario"] as const) n += (await tx.selectFrom(t).select("id").execute()).length;
      return n;
    });
    expect(r.recebidas).toBe(naNuvem);
    await t3.fechar();
  });
});

describe("estoque na sincronização", () => {
  it("movimento sobe; alterar depois é recusado; sinal errado é recusado pela regra do core", async () => {
    const loja = uuidv7();
    const produto = uuidv7();
    const mov = { id: uuidv7(), tenant_id: TENANT, loja_id: loja, produto_id: produto, tipo: "venda", quantidade: -2000, custo_unitario: null, origem_tipo: "venda", origem_id: null, motivo: null, usuario_id: null, momento: agora };
    const r1 = await aplicarLinhas(nuvem, TENANT, dono, [{ tabela: "estoque_mov", dados: { ...mov, ...t1.controle() } }]);
    expect(r1[0]!.resultado).toBe("aceito");
    passar(10);
    const r2 = await aplicarLinhas(nuvem, TENANT, dono, [{ tabela: "estoque_mov", dados: { ...mov, quantidade: -1000, ...t1.controle() } }]);
    expect(r2[0]).toMatchObject({ resultado: "recusado", motivo: "imutavel" });
    const r3 = await aplicarLinhas(nuvem, TENANT, dono, [{ tabela: "estoque_mov", dados: { ...mov, id: uuidv7(), quantidade: 5000, ...t1.controle() } }]);
    expect(r3[0]).toMatchObject({ resultado: "recusado", motivo: "regra:Venda tira do estoque." });
  });
});
