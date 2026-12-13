// Spec 99 §2 (sessão roubada): Meus aparelhos lista onde a conta está aberta, encerra um ou todos os outros, e entrar por
// um aparelho novo avisa por e-mail.
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
let a: Armazem, app: AppCaixai;
const emails: { para: string; assunto: string; linhas?: string[] }[] = [];
const entrar = async (ua: string) => (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json", "user-agent": ua }, body: JSON.stringify({ email: "ana@m.com", senha: "senha-forte-1" }) })).json()).token as string;
const req = async (tk: string, m: string, c: string, corpo?: unknown) => {
  const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};
const espera = () => new Promise((r) => setTimeout(r, 30));

beforeAll(async () => {
  a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
  app = criarApp(a, { permiteCadastro: true, correio: { enviar: async (m) => void emails.push(m as never) } });
  await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho", nome: "Ana Lima", email: "ana@m.com", senha: "senha-forte-1" }) });
});
afterAll(async () => a.fechar());

describe("Meus aparelhos", () => {
  it("lista com o nome do aparelho, avisa aparelho novo, encerra um e sai de todos os outros", async () => {
    const pc = await entrar(WIN);
    await espera();
    const avisosAntes = emails.filter((e) => /Novo acesso/.test(e.assunto)).length;
    await entrar(WIN); // mesmo aparelho: não avisa
    await espera();
    expect(emails.filter((e) => /Novo acesso/.test(e.assunto)).length).toBe(avisosAntes);
    const cel = await entrar(IPHONE); // aparelho novo: avisa
    await espera();
    const aviso = emails.filter((e) => /Novo acesso/.test(e.assunto)).at(-1);
    expect(aviso?.para).toBe("ana@m.com");
    expect(JSON.stringify(aviso?.linhas)).toContain("Safari no iPhone");

    const l = (await req(pc, "GET", "/v1/eu/sessoes")).json as { id: string; aparelho: string; este: boolean }[];
    expect(l.map((x) => x.aparelho)).toEqual(expect.arrayContaining(["Chrome no Windows", "Safari no iPhone"]));
    expect(l.filter((x) => x.este)).toHaveLength(1);

    const doCel = l.find((x) => x.aparelho === "Safari no iPhone")!;
    expect((await req(pc, "DELETE", `/v1/eu/sessoes/${doCel.id}`)).status).toBe(204);
    expect((await req(cel, "GET", "/v1/eu")).status).toBe(401);

    const r = await req(pc, "POST", "/v1/eu/sessoes/sair-de-todos", {});
    expect(r.json.encerradas).toBeGreaterThanOrEqual(1); // a 2ª do Windows
    expect((await req(pc, "GET", "/v1/eu")).status).toBe(200); // este continua
    expect((await req(pc, "GET", "/v1/eu/sessoes")).json).toHaveLength(1);
  });

  it("não encerra acesso de outra pessoa", async () => {
    const tk = await entrar(WIN);
    expect((await req(tk, "DELETE", "/v1/eu/sessoes/01a00000-0000-7000-8000-000000000000")).status).toBe(404);
  });
});
