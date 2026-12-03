import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 10, 30, 13, 0);
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};
const FOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==";
const AMAROK = { marca: "VW", modelo: "Amarok", versao: "Highline 2.0", ano_fabricacao: 2014, ano_modelo: 2015, cor: "Prata", combustivel: "Diesel", cambio: "Automático", km: 98000, placa: "ABC1D23", chassi: "9BWZZZ377VT004251", renavam: "00639884962", portas: 4, opcionais: ["Ar-condicionado", "Câmera de ré"], situacao: "seminovo", preco: 11990000, preco_minimo: 11500000, custo: 10000000 };

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`veículos (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let dono: string;
    let amarok: string;
    const req = async (m: string, c: string, corpo?: unknown, h: Record<string, string> = {}, t: string | null = dono) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}), ...h }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const x = await r.text();
      return { status: r.status, json: x ? JSON.parse(x) : null };
    };

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true, lojaOnline: { pixSimulado: true } });
      dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Revenda Goiás Motors", nome: "Rui", email: "rui@r.com", senha: "senha-forte-1" }) })).json()).token;
    });
    afterAll(async () => {
      vi.unstubAllGlobals();
      await a.fechar();
    });

    it("cadastra: produto com estoque 1, nome gerado, placa como código", async () => {
      const r = await req("POST", "/v1/veiculos", AMAROK);
      expect(r.status).toBe(201);
      amarok = r.json.id;
      const d = (await req("GET", `/v1/veiculos/${amarok}`)).json;
      expect(d.produto.descricao).toBe("VW Amarok Highline 2.0 2014/2015 Prata");
      expect(d.produto.codigo).toBe("ABC1D23");
      // NCM padrão de carro: a NF-e da venda sai sem o cadastro fiscal manual
      expect((await req("GET", `/v1/produtos/${d.produto_id}`)).json.ncm).toBe("87032310");
      expect(d.versao).toBe("Highline 2.0");
      expect(d.opcionais).toEqual(["Ar-condicionado", "Câmera de ré"]);
      const l = (await req("GET", "/v1/veiculos")).json;
      expect(l).toHaveLength(1);
      expect(l[0]).toMatchObject({ disponivel: true, vendido: false, placa: "ABC1D23" });
    });

    it("recusa ficha inválida e placa/chassi repetidos", async () => {
      expect((await req("POST", "/v1/veiculos", { ...AMAROK, placa: "X1", chassi: null })).json.erro).toBe("ficha_invalida");
      expect((await req("POST", "/v1/veiculos", { ...AMAROK, ano_modelo: 2017, placa: null, chassi: null })).json.erro).toBe("ficha_invalida");
      expect((await req("POST", "/v1/veiculos", { ...AMAROK, preco_minimo: 99999999 })).json.erro).toBe("ficha_invalida");
      expect((await req("POST", "/v1/veiculos", { ...AMAROK, chassi: null })).json.erro).toBe("veiculo_repetido");
      expect((await req("POST", "/v1/veiculos", { ...AMAROK, placa: "XYZ9A99" })).json.erro).toBe("veiculo_repetido");
    });

    it("galeria: a primeira foto vira a capa; ordem e remoção", async () => {
      const f1 = (await req("POST", `/v1/veiculos/${amarok}/fotos`, { imagem: FOTO })).json.id;
      const f2 = (await req("POST", `/v1/veiculos/${amarok}/fotos`, { imagem: FOTO })).json.id;
      expect((await req("GET", `/v1/veiculos/${amarok}`)).json.fotos).toEqual([f1, f2]);
      expect((await req("GET", "/v1/veiculos")).json[0].foto).toBeTruthy();
      await req("PUT", `/v1/veiculos/${amarok}/fotos`, { ordem: [f2, f1] });
      expect((await req("GET", `/v1/veiculos/${amarok}`)).json.fotos).toEqual([f2, f1]);
      expect((await req("DELETE", `/v1/veiculos/${amarok}/fotos/${f2}`)).status).toBe(204);
      expect((await req("GET", `/v1/veiculos/${amarok}`)).json.fotos).toEqual([f1]);
      // a foto da galeria abre pelo endereço público
      const tenant = (await req("GET", "/v1/eu")).json.empresa.id;
      expect((await app.request(`/v1/publico/fotos/${tenant}/${f1}`)).status).toBe(200);
    });

    it("FIPE: marcas, modelos, anos e valor (com cache)", async () => {
      const chamadas: string[] = [];
      vi.stubGlobal("fetch", async (url: string) => {
        chamadas.push(url);
        const u = String(url);
        const j = u.endsWith("/carros/marcas")
          ? [{ codigo: "59", nome: "VW - VolksWagen" }]
          : u.endsWith("/marcas/59/modelos")
            ? { modelos: [{ codigo: 5940, nome: "AMAROK High.CD 2.0 16V TDI 4x4 Dies. Aut" }], anos: [] }
            : u.endsWith("/modelos/5940/anos")
              ? [{ codigo: "2014-3", nome: "2014 Diesel" }]
              : { Valor: "R$ 85.386,00", Marca: "VW - VolksWagen", Modelo: "AMAROK", AnoModelo: 2014, Combustivel: "Diesel", CodigoFipe: "005340-6", MesReferencia: "novembro de 2026" };
        return new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
      });
      expect((await req("GET", "/v1/veiculos/fipe/marcas")).json[0]).toEqual({ codigo: "59", nome: "VW - VolksWagen" });
      expect((await req("GET", "/v1/veiculos/fipe/modelos?marca=59")).json[0].codigo).toBe("5940");
      expect((await req("GET", "/v1/veiculos/fipe/anos?marca=59&modelo=5940")).json[0].codigo).toBe("2014-3");
      const v = (await req("GET", "/v1/veiculos/fipe/valor?marca=59&modelo=5940&ano=2014-3")).json;
      expect(v).toMatchObject({ valor: 8538600, codigo: "005340-6", combustivel: "Diesel", ano_modelo: 2014 });
      await req("GET", "/v1/veiculos/fipe/marcas");
      expect(chamadas.filter((c) => c.endsWith("/carros/marcas"))).toHaveLength(1);
      vi.unstubAllGlobals();
    });

    it("FIPE: pública no limite (429) cai para a oficial; as duas fora dá mensagem clara", async () => {
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.includes("parallelum")) return new Response("{}", { status: 429 });
        const corpo = JSON.parse(String(init?.body ?? "{}")) as Record<string, number>;
        const j = u.endsWith("ConsultarTabelaDeReferencia")
          ? [{ Codigo: 339, Mes: "novembro/2026" }]
          : u.endsWith("ConsultarMarcas")
            ? [{ Label: "Fiat", Value: "21" }]
            : u.endsWith("ConsultarModelos")
              ? { Modelos: [{ Label: "Strada", Value: 4000 + corpo.codigoTipoVeiculo! }] }
              : u.endsWith("ConsultarAnoModelo")
                ? [{ Label: "2020 Flex", Value: "2020-1" }]
                : { Valor: "R$ 70.000,00", Marca: "Fiat", Modelo: "Strada", AnoModelo: corpo.anoModelo, Combustivel: "Flex", CodigoFipe: "001-1", MesReferencia: "novembro de 2026 " };
        return new Response(JSON.stringify(j), { status: 200 });
      });
      expect((await req("GET", "/v1/veiculos/fipe/marcas?tipo=motos")).json).toEqual([{ codigo: "21", nome: "Fiat" }]);
      expect((await req("GET", "/v1/veiculos/fipe/modelos?tipo=motos&marca=21")).json[0].codigo).toBe("4002");
      expect((await req("GET", "/v1/veiculos/fipe/anos?tipo=motos&marca=21&modelo=4002")).json[0]).toEqual({ codigo: "2020-1", nome: "2020 Flex" });
      expect((await req("GET", "/v1/veiculos/fipe/valor?tipo=motos&marca=21&modelo=4002&ano=2020-1")).json).toMatchObject({ valor: 7000000, ano_modelo: 2020, referencia: "novembro de 2026" });
      vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 }));
      expect((await req("GET", "/v1/veiculos/fipe/marcas?tipo=caminhoes")).json.erro).toBe("fipe_fora");
      vi.unstubAllGlobals();
    });

    it("loja online: ficha técnica sem placa inteira; veículo não entra no carrinho", async () => {
      const lj = (await req("GET", "/v1/lojas")).json[0];
      await req("PATCH", `/v1/lojas/${lj.id}`, { cnpj: "11222333000181", endereco: { cep: "74230-010", logradouro: "Av. T-9", numero: "1", bairro: "Bueno", municipio: "Goiânia", uf: "GO" } });
      const d = (await req("GET", `/v1/veiculos/${amarok}`)).json;
      await req("PUT", `/v1/veiculos/${amarok}`, { ...AMAROK, online: true, descricao_online: "Revisada, pneus novos." });
      expect(d.produto.online).toBe(false);
      const p = await req("GET", "/v1/loja-online");
      await req("POST", "/v1/loja-online/ativar", { ativa: true });
      const v = (await req("GET", "/v1/vitrine", undefined, { "x-loja": p.json.apelido }, null)).json;
      const car = v.produtos.find((x: { id: string }) => x.id === amarok);
      expect(car.veiculo).toMatchObject({ marca: "VW", modelo: "Amarok", ano: "2014/2015", km: 98000, final_placa: "3", cambio: "Automático" });
      expect(JSON.stringify(car)).not.toMatch(/ABC1D23|9BWZZZ|00639884962/);
      expect(car.descricao).toBe("Revisada, pneus novos.");
      const ac = (await req("POST", "/v1/vitrine/acesso", { contato: "c@c.com" }, { "x-loja": p.json.apelido }, null)).json;
      const tk = (await req("POST", "/v1/vitrine/acesso/confirmar", { contato: "c@c.com", codigo: ac.codigo_teste }, { "x-loja": p.json.apelido }, null)).json.token;
      const f = await req("POST", "/v1/vitrine/frete", { itens: [{ produto_id: amarok, quantidade: 1 }] }, { "x-loja": p.json.apelido, "x-cliente": tk }, null);
      expect(f.json.erro).toBe("veiculo_online");
    });

    it("vendido no pedido: sai do estoque e vai para 'vendidos'", async () => {
      const ped = await req("POST", "/v1/pedidos", { itens: [{ produto_id: amarok, quantidade: 1000 }] });
      expect(ped.status).toBe(201);
      expect((await req("POST", `/v1/pedidos/${ped.json.id}/faturar`, { pagamentos: [{ forma: "pix", valor: 11990000 }] })).status).toBe(201);
      expect((await req("GET", "/v1/veiculos")).json).toHaveLength(0);
      const vend = (await req("GET", "/v1/veiculos?estado=vendidos")).json;
      expect(vend).toHaveLength(1);
      expect(vend[0].vendido).toBe(true);
      // a mesma placa pode voltar ao estoque? não enquanto o produto estiver ativo
      expect((await req("POST", "/v1/veiculos", { ...AMAROK, chassi: null })).json.erro).toBe("veiculo_repetido");
      expect((await req("POST", `/v1/veiculos/${amarok}/desativar`, { motivo: "vendido e entregue" })).status).toBe(204);
      expect((await req("POST", "/v1/veiculos", { ...AMAROK, chassi: null, km: 120000 })).status).toBe(201);
    });

    it("permissão: caixa não vê o estoque de veículos", async () => {
      const perfis = (await req("GET", "/v1/perfis")).json as { id: string; nome: string }[];
      const lj = (await req("GET", "/v1/lojas")).json[0].id;
      await req("POST", "/v1/usuarios", { nome: "Cx", email: "cx@r.com", senha: "senha-forte-1", perfis: [perfis.find((p) => p.nome === "Caixa")!.id], lojas: [lj] });
      const cx = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "cx@r.com", senha: "senha-forte-1" }) })).json()).token;
      expect((await req("GET", "/v1/veiculos", undefined, {}, cx)).status).toBe(403);
    });
  });
}
