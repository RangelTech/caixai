import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { cestsDoNcm } from "../src/servicos/cest.js";
import { sugestaoReforma } from "../src/servicos/reforma.js";

describe("tributação pelo NCM: CEST (Conv. ICMS 142/18) e reforma (LC 214/2025)", () => {
  it("CEST: refrigerante tem as opções da bebida; arroz não tem CEST", () => {
    const r = cestsDoNcm("22021000").map((x) => x.cest);
    expect(r).toContain("0301002"); // refrigerante em lata
    expect(cestsDoNcm("22021000")[0]!.segmento).not.toMatch(/porta a porta/i);
    expect(cestsDoNcm("8708.30.90")[0]!.segmento).toMatch(/Autope/);
    expect(cestsDoNcm("10063021")).toEqual([]);
  });

  it("reforma: arroz e café na cesta básica (zero), mel no Anexo VII (60%), cerveja sem redução", () => {
    expect(sugestaoReforma("10063021")[0]).toMatchObject({ anexo: "I", cclass_trib: "200003", reducao_pct: 100, cst: "200" });
    expect(sugestaoReforma("09012100")[0]).toMatchObject({ anexo: "I" });
    expect(sugestaoReforma("04090000")[0]).toMatchObject({ anexo: "VII", cclass_trib: "200034", reducao_pct: 60 });
    expect(sugestaoReforma("07020000")[0]).toMatchObject({ anexo: "XV", reducao_pct: 100 });
    expect(sugestaoReforma("22030000")).toEqual([]);
  });

  describe("rotas", () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    const req = async (m: string, c: string, corpo?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : null };
    };
    beforeAll(async () => {
      a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
      app = criarApp(a, { permiteCadastro: true });
      tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho", nome: "Bia", email: "bia@m.com", senha: "senha-forte-1" }) })).json()).token;
    });
    afterAll(async () => a.fechar());

    it("usar a sugestão cria o modelo a partir do padrão (mesmo ICMS) e reaproveita na segunda vez", async () => {
      const pad = await req("POST", "/v1/fiscal/modelos", { nome: "Normal", padrao: true, perfil: { icms: "tributado", aliq_icms_bp: 1900, pis_cofins: "tributado" } });
      expect(pad.status, JSON.stringify(pad.json)).toBe(201);
      expect((await req("GET", "/v1/fiscal/reforma?ncm=04090000")).json.sugestoes[0].cclass_trib).toBe("200034");
      const m1 = await req("POST", "/v1/fiscal/modelos/reforma", { cclass_trib: "200034", titulo: "Alimentos" });
      expect(m1.status, JSON.stringify(m1.json)).toBe(201);
      const m = (await req("GET", "/v1/fiscal/modelos")).json.find((x: { id: string }) => x.id === m1.json.id);
      expect(m.perfil).toMatchObject({ icms: "tributado", aliq_icms_bp: 1900, cst_ibscbs: "200", cclass_trib: "200034", reducao_ibscbs_bp: 6000 });
      expect((await req("POST", "/v1/fiscal/modelos/reforma", { cclass_trib: "200034" })).json).toMatchObject({ id: m1.json.id, criado: false });
      expect((await req("POST", "/v1/fiscal/modelos/reforma", { cclass_trib: "999999" })).json.erro).toBe("cclass_inexistente");
      expect((await req("GET", "/v1/fiscal/cest?ncm=22021000")).json.length).toBeGreaterThan(3);
      expect((await req("GET", "/v1/fiscal/cclasstrib?q=200003")).json[0]).toMatchObject({ cst: "200", nfce: true });
    });
  });
});
