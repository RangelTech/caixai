import { PGlite } from "@electric-sql/pglite";
import {
  abrirSqliteNode,
  criarArmazem,
  gerarDdl,
  kyselyPglite,
  type Armazem,
} from "@caixai/db";
import { apelidoDe } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import type { ModeloIa } from "../src/servicos/ia.js";

const INICIO = Date.UTC(2026, 10, 30, 13, 0);
let agora = INICIO;
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () =>
    criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, {
      no: "nuvem",
      agora: () => agora,
    }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), {
      no: "nuvem",
      agora: () => agora,
    });
  },
};

/** IA de mentira: devolve o JSON combinado (ou lixo). */
let respostaIa = "";
const ia: ModeloIa = {
  async *responder() {
    yield respostaIa;
  },
};

const END = {
  cep: "74230-010",
  logradouro: "Rua 9",
  numero: "100",
  complemento: "Sala 2",
  bairro: "Setor Oeste",
  municipio: "Goiânia",
  uf: "GO",
};
const END_CLI = {
  cep: "74150-020",
  logradouro: "Av. T-7",
  numero: "50",
  complemento: null,
  bairro: "Setor Bueno",
  cidade: "Goiânia",
  uf: "GO",
};

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`loja online (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let dono: string;
    let loja: string;
    let caneca: string;
    let bone: string;
    let camisetas: { id: string; descricao: string }[] = [];
    let apelido = "";
    let tkCli = "";
    let pedidoTk = "";
    let pedidoId = "";
    const req = async (
      m: string,
      c: string,
      corpo?: unknown,
      h: Record<string, string> = {},
      t: string | null = dono,
    ) => {
      const r = await app.request(c, {
        method: m,
        headers: {
          "content-type": "application/json",
          ...(t ? { authorization: `Bearer ${t}` } : {}),
          ...h,
        },
        ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
      });
      const x = await r.text();
      return { status: r.status, json: x ? JSON.parse(x) : null };
    };
    const site = (
      m: string,
      c: string,
      corpo?: unknown,
      cliente: string | null = tkCli,
      ap = apelido,
    ) =>
      req(
        m,
        c,
        corpo,
        { "x-loja": ap, ...(cliente ? { "x-cliente": cliente } : {}) },
        null,
      );

    beforeAll(async () => {
      agora = INICIO;
      a = await fabrica();
      app = criarApp(a, {
        permiteCadastro: true,
        ia,
        lojaOnline: { pixSimulado: true },
      });
      dono = (
        await (
          await app.request("/v1/empresas", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              empresa: "Loja da Juju",
              nome: "Juju",
              email: "juju@l.com",
              senha: "senha-forte-1",
            }),
          })
        ).json()
      ).token;
      const lj = (await req("GET", "/v1/lojas")).json[0];
      loja = lj.id;
      apelido = apelidoDe(lj.nome);
      caneca = (
        await req("POST", "/v1/produtos", {
          descricao: "Caneca Floral",
          preco: 4990,
        })
      ).json.id;
      bone = (
        await req("POST", "/v1/produtos", {
          descricao: "Boné Preto",
          preco: 5900,
          online: true,
        })
      ).json.id;
      await req("POST", "/v1/produtos", {
        descricao: "Ajuste de barra",
        tipo: "servico",
        preco: 1500,
        online: true,
      });
      camisetas = (
        await req("POST", "/v1/produtos/grade", {
          base: { descricao: "Camiseta Básica", preco: 7990 },
          cores: ["Azul"],
          tamanhos: ["P", "M"],
        })
      ).json.criados;
      await req("POST", "/v1/estoque/movimentos", {
        tipo: "entrada",
        itens: [
          { produto_id: caneca, quantidade: 2000 },
          { produto_id: camisetas[0]!.id, quantidade: 5000 },
          { produto_id: camisetas[1]!.id, quantidade: 1000 },
        ],
      });
    });
    afterAll(async () => a.fechar());

    it("painel: cria com endereço sugerido do nome, mostra o que falta e não publica sem CNPJ/endereço/produto", async () => {
      const r = await req("GET", "/v1/loja-online");
      expect(r.status).toBe(200);
      expect(r.json.apelido).toBe(apelido);
      expect(r.json.endereco).toBe(`https://${apelido}.loja.rangeltech.net`);
      expect(r.json.ativa).toBe(false);
      expect(r.json.modo).toBe("loja");
      expect(r.json.bloqueia.join(" ")).toMatch(/CNPJ/);
      const at = await req("POST", "/v1/loja-online/ativar", { ativa: true });
      expect(at.status).toBe(422);
      expect(at.json.erro).toBe("pendencias");
      // a vitrine ainda não abre
      expect(
        (await site("GET", "/v1/vitrine", undefined, null)).json.erro,
      ).toBe("loja_fechada");
    });

    it("produtos online em lote: marcar um tamanho marca a grade toda; serviço e por peso ficam fora", async () => {
      expect(
        (
          await req("POST", "/v1/loja-online/produtos", {
            ids: [caneca, camisetas[0]!.id],
            online: true,
            destaque: true,
          })
        ).json.alterados,
      ).toBe(3);
      const lista = (await req("GET", "/v1/loja-online/produtos")).json as {
        id: string;
        online: boolean;
        saldo: number | null;
      }[];
      expect(lista.filter((p) => p.online).length).toBe(4);
      expect(lista.find((p) => p.id === caneca)!.saldo).toBe(2000);
      expect(
        lista.some(
          (p) =>
            (p as unknown as { descricao: string }).descricao ===
            "Ajuste de barra",
        ),
      ).toBe(false);
    });

    it("endereço da loja e CNPJ pelo cadastro da loja; frete; coloca no ar", async () => {
      expect(
        (
          await req("PATCH", `/v1/lojas/${loja}`, {
            cnpj: "11222333000181",
            telefone: "62999990000",
            endereco: END,
          })
        ).status,
      ).toBe(200);
      const l = (await req("GET", "/v1/lojas")).json[0];
      expect(l.endereco).toMatchObject({
        logradouro: "Rua 9",
        cep: "74230010",
      });
      const sem = await req("PUT", "/v1/loja-online", {
        retirada: false,
        entrega_propria: false,
        frete_tabela: [],
      });
      expect(sem.json.bloqueia.join(" ")).toMatch(/forma de entrega/);
      expect(
        (
          await req("PUT", "/v1/loja-online", {
            frete_tabela: [{ nome: "Sem lugar", valor: 100, prazo_dias: 1 }],
          })
        ).json.erro,
      ).toBe("regiao_sem_lugar");
      const ok = await req("PUT", "/v1/loja-online", {
        retirada: true,
        retirada_info: "Seg a sex, 9h às 18h",
        whatsapp: "62999990000",
        frete_tabela: [
          {
            nome: "Goiânia",
            cep_de: "74000-000",
            cep_ate: "74999-999",
            valor: 1200,
            prazo_dias: 2,
          },
          {
            nome: "Centro-Oeste",
            ufs: ["GO", "DF"],
            valor: 2500,
            prazo_dias: 5,
          },
        ],
        frete_gratis_acima: 30000,
        sobre: "Moda e casa.",
      });
      expect(ok.status).toBe(200);
      expect(ok.json.bloqueia).toEqual([]);
      expect(ok.json.avisos.join(" ")).toMatch(/Mercado Pago/);
      expect(
        (await req("POST", "/v1/loja-online/ativar", { ativa: true })).json
          .ativa,
      ).toBe(true);
    });

    it("vitrine: catálogo com grade agrupada, esgotado, rodapé legal e pela Host", async () => {
      const v = await site("GET", "/v1/vitrine", undefined, null);
      expect(v.status).toBe(200);
      expect(v.json.loja).toMatchObject({
        nome: expect.any(String),
        cnpj: "11222333000181",
        whatsapp: "62999990000",
      });
      expect(v.json.loja.endereco).toMatch(/Rua 9, 100/);
      const cam = v.json.produtos.find(
        (p: { nome: string }) => p.nome === "Camiseta Básica",
      );
      expect(cam.variacoes).toHaveLength(2);
      expect(
        cam.variacoes.map((x: { tamanho: string }) => x.tamanho).sort(),
      ).toEqual(["M", "P"]);
      expect(cam.destaque).toBe(true);
      const b = v.json.produtos.find((p: { id: string }) => p.id === bone);
      expect(b.disponivel).toBe(false);
      expect(
        v.json.produtos.some(
          (p: { nome: string }) => p.nome === "Ajuste de barra",
        ),
      ).toBe(false);
      // custo e quantidade nunca saem
      expect(JSON.stringify(v.json)).not.toMatch(/custo|saldo/);
      expect(v.json.frete).toMatchObject({
        retirada: true,
        envio: true,
        gratis_acima: 30000,
      });
      const h = await req(
        "GET",
        "/v1/vitrine",
        undefined,
        { host: `${apelido}.loja.rangeltech.net` },
        null,
      );
      expect(h.status).toBe(200);
      expect(h.json.apelido).toBe(apelido);
      expect(
        (
          await req(
            "GET",
            "/v1/vitrine",
            undefined,
            { host: "naoexiste.loja.rangeltech.net" },
            null,
          )
        ).status,
      ).toBe(404);
    });

    it("tema: rascunho com texto ilegível é corrigido; publicar; histórico e voltar; IA só mexe no tema", async () => {
      const r = await req("PUT", "/v1/loja-online/tema", {
        cores: {
          primaria: "#0f766e",
          fundo: "#fefce8",
          texto: "#fef08a",
          destaque: "#f59e0b",
        },
        fonte: "Poppins",
        textos: { titulo: "Juju <b>Modas</b>" },
      });
      expect(r.json.tema.cores.texto).toBe("#18181b");
      expect(r.json.ajustes.join(" ")).toMatch(/difícil de ler/);
      expect(r.json.tema.textos.titulo).toBe("Juju Modas");
      // o site ainda mostra o tema antigo até publicar
      expect(
        (await site("GET", "/v1/vitrine", undefined, null)).json.tema.fonte,
      ).toBe("Inter");
      expect((await req("GET", "/v1/loja-online/previa")).json.tema.fonte).toBe(
        "Poppins",
      );
      await req("POST", "/v1/loja-online/tema/publicar", {});
      expect(
        (await site("GET", "/v1/vitrine", undefined, null)).json.tema.fonte,
      ).toBe("Poppins");
      respostaIa =
        'Claro! {"cores":{"primaria":"#166534"},"textos":{"subtitulo":"Coleção de verão"},"resposta":"Deixei verde e coloquei o subtítulo."}';
      const i = await req("POST", "/v1/loja-online/tema/ia", {
        pedido: "deixa verde e escreve coleção de verão",
      });
      expect(i.status).toBe(200);
      expect(i.json.tema.cores.primaria).toBe("#166534");
      expect(i.json.tema.fonte).toBe("Poppins");
      expect(i.json.resposta).toMatch(/verde/);
      respostaIa = "não sei";
      expect(
        (await req("POST", "/v1/loja-online/tema/ia", { pedido: "faz bonito" }))
          .json.erro,
      ).toBe("ia_sem_json");
      await req("POST", "/v1/loja-online/tema/publicar", {});
      const hist = (await req("GET", "/v1/loja-online/tema/historico"))
        .json as { id: string; tema: { cores: { primaria: string } } }[];
      expect(hist).toHaveLength(2);
      const volta = await req(
        "POST",
        `/v1/loja-online/tema/historico/${hist[1]!.id}/voltar`,
        {},
      );
      expect(volta.json.rascunho.cores.primaria).toBe("#0f766e");
      expect(volta.json.rascunho_pendente).toBe(true);
      await req("POST", "/v1/loja-online/tema/descartar", {});
    });

    it("endereço: inválido, reservado, troca e o antigo manda para o novo", async () => {
      expect(
        (await req("PUT", "/v1/loja-online/apelido", { apelido: "Ju Ju" })).json
          .erro,
      ).toBe("apelido_invalido");
      expect(
        (await req("PUT", "/v1/loja-online/apelido", { apelido: "admin" })).json
          .erro,
      ).toBe("apelido_invalido");
      const antigo = apelido;
      const r = await req("PUT", "/v1/loja-online/apelido", {
        apelido: "jujumodas",
      });
      expect(r.json.apelido).toBe("jujumodas");
      apelido = "jujumodas";
      const v = await site("GET", "/v1/vitrine", undefined, null, antigo);
      expect(v.json.erro).toBe("mudou_endereco");
      expect(v.json.detalhe.apelido).toBe("jujumodas");
      expect((await site("GET", "/v1/vitrine", undefined, null)).status).toBe(
        200,
      );
    });

    it("cliente entra com código (errado conta tentativa), cadastro exige aceite da privacidade", async () => {
      const p = await site(
        "POST",
        "/v1/vitrine/acesso",
        { contato: "Maria@Email.com" },
        null,
      );
      expect(p.json.canal).toBe("email");
      expect(p.json.codigo_teste).toMatch(/^\d{6}$/);
      const errado = p.json.codigo_teste === "000000" ? "111111" : "000000";
      expect(
        (
          await site(
            "POST",
            "/v1/vitrine/acesso/confirmar",
            { contato: "maria@email.com", codigo: errado },
            null,
          )
        ).json.erro,
      ).toBe("codigo_errado");
      const ok = await site(
        "POST",
        "/v1/vitrine/acesso/confirmar",
        { contato: "maria@email.com", codigo: p.json.codigo_teste },
        null,
      );
      expect(ok.status).toBe(200);
      expect(ok.json.cliente).toBeNull();
      tkCli = ok.json.token;
      // o mesmo código não serve duas vezes
      expect(
        (
          await site(
            "POST",
            "/v1/vitrine/acesso/confirmar",
            { contato: "maria@email.com", codigo: p.json.codigo_teste },
            null,
          )
        ).json.erro,
      ).toBe("codigo_vencido");
      expect(
        (
          await site("PUT", "/v1/vitrine/eu", {
            nome: "Maria Souza",
            telefone: "62988887777",
            endereco: END_CLI,
          })
        ).status,
      ).toBe(422);
      const cad = await site("PUT", "/v1/vitrine/eu", {
        nome: "Maria Souza",
        telefone: "62988887777",
        documento: "529.982.247-25",
        endereco: END_CLI,
        aceite_privacidade: true,
      });
      expect(cad.status).toBe(200);
      expect(cad.json.cliente).toMatchObject({
        nome: "Maria Souza",
        email: "maria@email.com",
        telefone: "62988887777",
      });
      tkCli = cad.json.token;
      // virou cliente do lojista
      const cl = (await req("GET", "/v1/clientes?q=maria")).json;
      expect(
        (Array.isArray(cl) ? cl : (cl.itens ?? [])).some(
          (x: { nome: string }) => x.nome === "Maria Souza",
        ),
      ).toBe(true);
      // sem sessão: 401
      expect(
        (await site("GET", "/v1/vitrine/eu", undefined, null)).status,
      ).toBe(401);
    });

    it("frete: retirada + tabela pelo CEP; fora da tabela só retirada; grátis acima de R$ 300", async () => {
      const r = await site("POST", "/v1/vitrine/frete", {
        itens: [{ produto_id: caneca, quantidade: 1 }],
        endereco: END_CLI,
      });
      expect(r.json.subtotal).toBe(4990);
      expect(
        r.json.opcoes.map((o: { tipo: string; valor: number }) => [
          o.tipo,
          o.valor,
        ]),
      ).toEqual([
        ["retirada", 0],
        ["tabela", 1200],
      ]);
      const am = await site("POST", "/v1/vitrine/frete", {
        itens: [{ produto_id: caneca, quantidade: 1 }],
        endereco: { ...END_CLI, cep: "69000-000", uf: "AM", cidade: "Manaus" },
      });
      expect(am.json.opcoes.map((o: { tipo: string }) => o.tipo)).toEqual([
        "retirada",
      ]);
      const gratis = await site("POST", "/v1/vitrine/frete", {
        itens: [{ produto_id: camisetas[0]!.id, quantidade: 4 }],
        endereco: END_CLI,
      });
      expect(
        gratis.json.opcoes.find((o: { tipo: string }) => o.tipo === "tabela")
          .valor,
      ).toBe(0);
    });

    it("pedido: preço do servidor, estoque conferido e reservado; esgotado e serviço recusados", async () => {
      expect(
        (
          await site("POST", "/v1/vitrine/pedidos", {
            itens: [{ produto_id: caneca, quantidade: 3 }],
            frete: "tabela",
            endereco: END_CLI,
            pagamento: "online",
          })
        ).json.erro,
      ).toBe("sem_estoque");
      expect(
        (
          await site("POST", "/v1/vitrine/pedidos", {
            itens: [{ produto_id: bone, quantidade: 1 }],
            frete: "retirada",
            pagamento: "online",
          })
        ).json.erro,
      ).toBe("sem_estoque");
      expect(
        (
          await site("POST", "/v1/vitrine/pedidos", {
            itens: [{ produto_id: caneca, quantidade: 1 }],
            frete: "tabela",
            endereco: { ...END_CLI, cep: "69000-000", uf: "AM" },
            pagamento: "online",
          })
        ).json.erro,
      ).toBe("frete_indisponivel");
      expect(
        (
          await site("POST", "/v1/vitrine/pedidos", {
            itens: [{ produto_id: caneca, quantidade: 1 }],
            frete: "retirada",
            pagamento: "na_entrega",
          })
        ).json.erro,
      ).toBe("pague_online");
      const r = await site("POST", "/v1/vitrine/pedidos", {
        itens: [
          { produto_id: caneca, quantidade: 2 },
          { produto_id: camisetas[1]!.id, quantidade: 1 },
        ],
        frete: "tabela",
        endereco: END_CLI,
        pagamento: "online",
        observacao: "presente",
      });
      expect(r.status).toBe(201);
      expect(r.json.total).toBe(4990 * 2 + 7990 + 1200);
      pedidoTk = r.json.token;
      // reservado: a caneca e a camiseta M esgotaram no site
      const v = await site("GET", "/v1/vitrine", undefined, null);
      expect(
        v.json.produtos.find((p: { id: string }) => p.id === caneca).disponivel,
      ).toBe(false);
      expect(
        (
          await site("POST", "/v1/vitrine/pedidos", {
            itens: [{ produto_id: caneca, quantidade: 1 }],
            frete: "retirada",
            pagamento: "online",
          })
        ).json.erro,
      ).toBe("sem_estoque");
      const pg = await site(
        "GET",
        `/v1/vitrine/pedidos/${pedidoTk}`,
        undefined,
        null,
      );
      expect(pg.json.etapa.codigo).toBe("aguardando_pagamento");
      expect(pg.json.frete).toMatchObject({
        tipo: "tabela",
        nome: "Goiânia",
        valor: 1200,
        prazo_dias: 2,
      });
      expect(pg.json.total).toBe(4990 * 2 + 7990 + 1200);
      // na tela de Pedidos do lojista, com a etiqueta online e ainda não pago
      const lista = (await req("GET", "/v1/pedidos?via=online")).json;
      expect(lista).toHaveLength(1);
      expect(lista[0]).toMatchObject({
        via: "online",
        pago_online: false,
        frete_tipo: "tabela",
        cliente: "Maria Souza",
      });
      pedidoId = lista[0].id;
      // cliente vê na conta
      expect((await site("GET", "/v1/vitrine/eu")).json.pedidos[0].token).toBe(
        pedidoTk,
      );
    });

    it("lojista não separa antes de pagar; Pix (simulado) pago confirma o pedido", async () => {
      expect(
        (
          await req("POST", `/v1/pedidos/${pedidoId}/online`, {
            acao: "separar",
          })
        ).json.erro,
      ).toBe("nao_pago");
      const pix = await site(
        "POST",
        `/v1/vitrine/pedidos/${pedidoTk}/pix`,
        {},
        null,
      );
      expect(pix.status).toBe(201);
      expect(pix.json.simulado).toBe(true);
      // recarregar não gera outro Pix
      expect(
        (await site("POST", `/v1/vitrine/pedidos/${pedidoTk}/pix`, {}, null))
          .json.qr_code,
      ).toBe(pix.json.qr_code);
      expect(
        (
          await site(
            "POST",
            `/v1/vitrine/pedidos/${pedidoTk}/simular-pago`,
            {},
            null,
          )
        ).status,
      ).toBe(204);
      const pg = await site(
        "GET",
        `/v1/vitrine/pedidos/${pedidoTk}`,
        undefined,
        null,
      );
      expect(pg.json.pagamento.pago).toBe(true);
      expect(pg.json.etapa.codigo).toBe("confirmado");
      expect(
        (await site("POST", `/v1/vitrine/pedidos/${pedidoTk}/pix`, {}, null))
          .json.erro,
      ).toBe("ja_pago");
      expect(
        (await req("GET", "/v1/pedidos?via=online")).json[0].pago_online,
      ).toBe(true);
    });

    it("andamento: separar, pronto, enviar exige rastreio, fatura (baixa estoque) e entregue; desistência em 7 dias", async () => {
      expect(
        (
          await req("POST", `/v1/pedidos/${pedidoId}/online`, {
            acao: "enviar",
            transportadora: "correios",
            codigo: "AA1BR",
          })
        ).json.erro,
      ).toBe("nao_pronto");
      expect(
        (
          await req("POST", `/v1/pedidos/${pedidoId}/online`, {
            acao: "separar",
          })
        ).status,
      ).toBe(200);
      expect(
        (await site("GET", `/v1/vitrine/pedidos/${pedidoTk}`, undefined, null))
          .json.etapa.codigo,
      ).toBe("separando");
      expect(
        (
          await req("POST", `/v1/pedidos/${pedidoId}/online`, {
            acao: "pronto",
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await req("POST", `/v1/pedidos/${pedidoId}/online`, {
            acao: "enviar",
          })
        ).json.erro,
      ).toBe("rastreio");
      expect(
        await req("POST", `/v1/pedidos/${pedidoId}/online`, {
          acao: "enviar",
          transportadora: "correios",
          codigo: "AA123456789BR",
        }),
      ).toMatchObject({ status: 200 });
      const pg = await site(
        "GET",
        `/v1/vitrine/pedidos/${pedidoTk}`,
        undefined,
        null,
      );
      expect(pg.json.etapa.codigo).toBe("enviado");
      expect(pg.json.rastreio).toMatchObject({
        transportadora: "Correios",
        codigo: "AA123456789BR",
      });
      expect(pg.json.rastreio.link).toMatch(/AA123456789BR/);
      // faturou: a venda baixou o estoque (2 canecas saíram de verdade)
      const lista = (await req("GET", "/v1/loja-online/produtos")).json as {
        id: string;
        saldo: number;
      }[];
      expect(lista.find((p) => p.id === caneca)!.saldo).toBe(0);
      const det = (await req("GET", "/v1/pedidos?via=online")).json[0];
      expect(det.status).toBe("em_rota");
      expect(det.venda_id).toBeTruthy();
      // desistir só depois de receber
      expect(
        (
          await site(
            "POST",
            `/v1/vitrine/pedidos/${pedidoTk}/desistir`,
            { motivo: "não serviu" },
            null,
          )
        ).json.erro,
      ).toBe("fora_prazo");
      expect(
        (
          await req("POST", `/v1/pedidos/${pedidoId}/online`, {
            acao: "entregue",
          })
        ).status,
      ).toBe(200);
      expect(
        (await site("GET", `/v1/vitrine/pedidos/${pedidoTk}`, undefined, null))
          .json.pode_desistir,
      ).toBe(true);
      expect(
        (
          await site(
            "POST",
            `/v1/vitrine/pedidos/${pedidoTk}/desistir`,
            { motivo: "não serviu" },
            null,
          )
        ).status,
      ).toBe(204);
      expect(
        (
          await site(
            "POST",
            `/v1/vitrine/pedidos/${pedidoTk}/desistir`,
            { motivo: "de novo" },
            null,
          )
        ).json.erro,
      ).toBe("ja_pedido");
      expect(
        (await req("GET", "/v1/pedidos?via=online")).json[0].desistencia_em,
      ).toBeTruthy();
      expect(
        (
          await req("POST", `/v1/pedidos/${pedidoId}/online`, {
            acao: "desistencia_resolvida",
          })
        ).status,
      ).toBe(200);
    });

    it("prazo de desistência: depois de 7 dias não vale", async () => {
      agora += 8 * 86_400_000;
      // a sessão da equipe vence em 7 dias: entra de novo
      dono = (
        await (
          await app.request("/v1/sessoes", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              email: "juju@l.com",
              senha: "senha-forte-1",
            }),
          })
        ).json()
      ).token;
      expect(
        (await site("GET", `/v1/vitrine/pedidos/${pedidoTk}`, undefined, null))
          .json.pode_desistir,
      ).toBe(false);
    });

    it("pedido não pago em 30 min cai e o estoque volta; retirada pronta avisa", async () => {
      const r = await site("POST", "/v1/vitrine/pedidos", {
        itens: [{ produto_id: camisetas[0]!.id, quantidade: 5 }],
        frete: "retirada",
        pagamento: "online",
      });
      expect(r.status).toBe(201);
      expect(
        (await site("GET", "/v1/vitrine", undefined, null)).json.produtos.find(
          (p: { nome: string }) => p.nome === "Camiseta Básica",
        ).disponivel,
      ).toBe(false);
      agora += 31 * 60_000;
      expect(
        (
          await site(
            "POST",
            `/v1/vitrine/pedidos/${r.json.token}/pix`,
            {},
            null,
          )
        ).json.erro,
      ).toBe("vencido");
      agora += 2 * 60_000;
      expect(await app.lojaOnline.expirar()).toBe(1);
      expect(
        (
          await site(
            "GET",
            `/v1/vitrine/pedidos/${r.json.token}`,
            undefined,
            null,
          )
        ).json.etapa.codigo,
      ).toBe("cancelado");
      expect(
        (await site("GET", "/v1/vitrine", undefined, null)).json.produtos.find(
          (p: { nome: string }) => p.nome === "Camiseta Básica",
        ).disponivel,
      ).toBe(true);
    });

    it("isolamento: cliente de uma loja não entra na outra; lojista sem a tela não mexe", async () => {
      const t2 = (
        await (
          await app.request("/v1/empresas", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              empresa: "Outra Casa",
              nome: "Beto",
              email: "beto@o.com",
              senha: "senha-forte-1",
            }),
          })
        ).json()
      ).token;
      const ap2 = (await req("GET", "/v1/loja-online", undefined, {}, t2)).json
        .apelido;
      expect(ap2).not.toBe(apelido);
      // a outra loja não está no ar e o token do cliente da Juju não vale lá
      expect(
        (await site("GET", "/v1/vitrine/eu", undefined, tkCli, ap2)).status,
      ).toBe(404);
      // o dono da outra empresa não mexe no pedido da Juju
      expect(
        (
          await req(
            "POST",
            `/v1/pedidos/${pedidoId}/online`,
            { acao: "cancelar" },
            {},
            t2,
          )
        ).status,
      ).toBe(404);
      // caixa (sem a tela loja_online) não abre o painel
      const perfis = (await req("GET", "/v1/perfis")).json as {
        id: string;
        nome: string;
      }[];
      await req("POST", "/v1/usuarios", {
        nome: "Caixa",
        email: "cx@l.com",
        senha: "senha-forte-1",
        perfis: [perfis.find((p) => p.nome === "Caixa")!.id],
        lojas: [loja],
      });
      const cx = (
        await (
          await app.request("/v1/sessoes", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: "cx@l.com", senha: "senha-forte-1" }),
          })
        ).json()
      ).token;
      expect(
        (await req("GET", "/v1/loja-online", undefined, {}, cx)).status,
      ).toBe(403);
    });

    it("mensagens automáticas (spec 99 §6.1): carrinho guardado, aviso com 1 h e 24 h, compra fecha o carrinho", async () => {
      expect((await req("PUT", "/v1/loja-online/reguas", { carrinho: true, pos_compra: true, reconquista: false })).status).toBe(200);
      expect((await req("GET", "/v1/loja-online/reguas")).json).toEqual({ carrinho: true, pos_compra: true, reconquista: false });
      expect((await site("POST", "/v1/vitrine/carrinho", { itens: [{ produto_id: caneca, quantidade: 2 }] })).status).toBe(204);
      // sem cliente identificado não guarda nada
      expect((await site("POST", "/v1/vitrine/carrinho", { itens: [{ produto_id: caneca, quantidade: 1 }] }, null)).status).toBe(204);
      const etapa = async () => (await a.semTenant((tx) => tx.selectFrom("vitrine_carrinho").select(["etapa", "fechado"]).execute()))[0];
      await app.lojaOnline.reguas();
      expect((await etapa())?.etapa).toBe(0); // ainda não deu 1 hora
      agora += 61 * 60_000;
      await app.lojaOnline.reguas();
      expect((await etapa())?.etapa).toBe(1);
      agora += 25 * 3_600_000;
      await app.lojaOnline.reguas();
      expect((await etapa())?.etapa).toBe(2);
      await app.lojaOnline.reguas();
      expect((await etapa())?.etapa).toBe(2); // não repete
      // mexeu no carrinho de novo: recomeça
      await site("POST", "/v1/vitrine/carrinho", { itens: [{ produto_id: caneca, quantidade: 1 }] });
      expect(await etapa()).toMatchObject({ etapa: 0, fechado: 0 });
    });

    it("tirar do ar fecha o site", async () => {
      expect(
        (await req("POST", "/v1/loja-online/ativar", { ativa: false })).json
          .ativa,
      ).toBe(false);
      expect(
        (await site("GET", "/v1/vitrine", undefined, null)).json.erro,
      ).toBe("loja_fechada");
    });
  });
}
