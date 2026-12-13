/**
 * Veículos (spec 67 §30): estoque de carros, motos e caminhões de concessionária e revenda.
 * Cada veículo é um produto (estoque 1, vende no caixa, no pedido e na loja online) com a ficha em `veiculo` e várias fotos
 * em `produto_galeria` (a primeira vira a foto principal). A tabela FIPE vem da API pública (parallelum), com cache.
 */
import {
  descricaoVeiculo,
  exigirTela,
  hojeEm,
  normalizarChassi,
  normalizarPlaca,
  problemasVeiculo,
  SITUACOES_VEICULO,
  textoBusca,
  TIPOS_VEICULO,
  uuidv7,
  valorFipe,
} from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { saldos } from "./estoque.js";
import { ehImagemDeVerdade, NAO_E_FOTO } from "../servicos/imagemReal.js";

const centavos = z.number().int().min(0).max(10_000_000_000);
const FIPE = "https://parallelum.com.br/fipe/api/v1";

export const EntradaVeiculo = z.object({
  loja_id: z.uuid().optional(),
  tipo_veiculo: z.enum(TIPOS_VEICULO).default("carros"),
  marca: z.string().trim().min(1).max(60),
  modelo: z.string().trim().min(1).max(80),
  versao: z.string().trim().max(80).nullable().default(null),
  ano_fabricacao: z.number().int(),
  ano_modelo: z.number().int(),
  cor: z.string().trim().max(30).nullable().default(null),
  combustivel: z.string().trim().max(20).nullable().default(null),
  cambio: z.string().trim().max(20).nullable().default(null),
  km: z.number().int().min(0).nullable().default(null),
  placa: z.string().trim().max(10).nullable().default(null),
  chassi: z.string().trim().max(20).nullable().default(null),
  renavam: z.string().trim().max(15).nullable().default(null),
  portas: z.number().int().min(0).max(9).nullable().default(null),
  opcionais: z.array(z.string().trim().min(1).max(40)).max(60).default([]),
  situacao: z.enum(SITUACOES_VEICULO).default("seminovo"),
  preco: centavos,
  preco_minimo: centavos.nullable().default(null),
  custo: centavos.nullable().default(null),
  fipe_codigo: z.string().trim().max(20).nullable().default(null),
  fipe_valor: centavos.nullable().default(null),
  fipe_referencia: z.string().trim().max(40).nullable().default(null),
  observacao: z.string().trim().max(2000).nullable().default(null),
  online: z.boolean().default(false),
  descricao_online: z.string().trim().max(3000).nullable().default(null),
});
type Entrada = z.infer<typeof EntradaVeiculo>;

/**
 * NCM padrão do veículo (a NF-e da venda precisa): carro de passeio 1.5 a 3.0 (8703.23.10), moto (8711.20.20) e caminhão
 * diesel até 5 t (8704.21.90). O contador ajusta no cadastro do produto quando o veículo for outro (elétrico, 1.0, utilitário).
 */
export const NCM_VEICULO: Record<string, string> = { carros: "87032310", motos: "87112020", caminhoes: "87042190" };

export function registrarVeiculos({ a, rota, corpo, idDaRota }: Contexto) {
  const lojaDe = (s: Sessao, pedida: string | undefined) => {
    const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
    if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    exigirTela(s.acesso, "veiculos", l);
    return l;
  };
  const anoAtual = () => Number(hojeEm("America/Sao_Paulo", a.agora()).slice(0, 4));

  function conferir(e: Entrada) {
    const p = problemasVeiculo(e, anoAtual());
    if (e.preco_minimo !== null && e.preco_minimo > e.preco) p.push("O preço mínimo não pode passar do preço de venda.");
    if (e.preco <= 0) p.push("Informe o preço de venda.");
    if (p.length) throw new ErroApi(422, "ficha_invalida", p[0]!, { problemas: p });
  }

  /** Placa e chassi não se repetem entre os veículos da empresa (ainda ativos). */
  async function conferirRepetido(tx: Tx, tenantId: string, e: Entrada, ignorar: string | null) {
    const placa = e.placa ? normalizarPlaca(e.placa) : null;
    const chassi = e.chassi ? normalizarChassi(e.chassi) : null;
    if (!placa && !chassi) return;
    let q = tx
      .selectFrom("veiculo as v")
      .innerJoin("produto as p", "p.id", "v.produto_id")
      .select(["v.placa", "v.chassi", "p.descricao"])
      .where("v.tenant_id", "=", tenantId)
      .where("v.apagado_em", "is", null)
      .where("p.ativo", "=", 1)
      .where((w) => w.or([...(placa ? [w("v.placa", "=", placa)] : []), ...(chassi ? [w("v.chassi", "=", chassi)] : [])]));
    if (ignorar) q = q.where("v.produto_id", "!=", ignorar);
    const ja = await q.executeTakeFirst();
    if (ja) throw new ErroApi(409, "veiculo_repetido", `${placa && ja.placa === placa ? "Essa placa" : "Esse chassi"} já está no estoque: ${ja.descricao}.`);
  }

  const ficha = (e: Entrada) => ({
    tipo_veiculo: e.tipo_veiculo, marca: e.marca, modelo: e.modelo, versao_modelo: e.versao || null, ano_fabricacao: e.ano_fabricacao, ano_modelo: e.ano_modelo,
    cor: e.cor || null, combustivel: e.combustivel || null, cambio: e.cambio || null, km: e.km, placa: e.placa ? normalizarPlaca(e.placa) : null,
    chassi: e.chassi ? normalizarChassi(e.chassi) : null, renavam: e.renavam ? e.renavam.replace(/\D/g, "") : null, portas: e.portas,
    opcionais_json: e.opcionais.length ? JSON.stringify([...new Set(e.opcionais)]) : null, situacao: e.situacao, preco_minimo: e.preco_minimo,
    fipe_codigo: e.fipe_codigo || null, fipe_valor: e.fipe_valor, fipe_referencia: e.fipe_referencia || null, observacao: e.observacao || null,
  });

  rota("POST", "/v1/veiculos", { tela: "veiculos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaVeiculo);
    const l = lojaDe(s, e.loja_id);
    conferir(e);
    const produtoId = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      await conferirRepetido(tx, s.tenantId, e, null);
      const descricao = descricaoVeiculo(e);
      const placa = e.placa ? normalizarPlaca(e.placa) : null;
      // código do produto: a placa (ou o fim do chassi); sem os dois, um sequencial "VEI-"
      let codigo = placa ?? (e.chassi ? `CH${normalizarChassi(e.chassi).slice(-8)}` : `VEI-${produtoId.slice(-8)}`);
      if (await tx.selectFrom("produto").select("id").where("tenant_id", "=", s.tenantId).where("codigo", "=", codigo).where("apagado_em", "is", null).executeTakeFirst()) codigo = `${codigo}-${produtoId.slice(-4)}`;
      await tx
        .insertInto("produto")
        .values({
          id: produtoId, tenant_id: s.tenantId, codigo, descricao, tipo: "produto", unidade: "UN", por_peso: 0, preco: e.preco, custo: e.custo, controla_estoque: 1,
          estoque_minimo: null, categoria_id: null, ncm: NCM_VEICULO[e.tipo_veiculo] ?? null, cest: null, modelo_tributario_id: null, ativo: 1, setor: null, no_cardapio: 0,
          marca: e.marca, referencia: placa, online: e.online ? 1 : 0, descricao_online: e.descricao_online || null,
          busca: textoBusca(descricao, codigo, placa, e.chassi, e.marca), ...a.controle(),
        })
        .execute();
      await tx.insertInto("veiculo").values({ id: uuidv7(), tenant_id: s.tenantId, produto_id: produtoId, ...ficha(e), entrada_em: a.agora(), ...a.controle() }).execute();
      // entra no estoque da loja (1 unidade, com o custo de aquisição)
      await tx
        .insertInto("estoque_mov")
        .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: l, produto_id: produtoId, tipo: "entrada", quantidade: 1000, custo_unitario: e.custo, origem_tipo: "manual", origem_id: null, motivo: "Entrada do veículo", usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() })
        .execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: l, tela: "veiculos", acao: "criar", entidade: "veiculo", entidadeId: produtoId, depois: { descricao, placa } });
    });
    return c.json({ id: produtoId }, 201);
  });

  async function lista(tx: Tx, s: Sessao, loja: string, q: string | undefined, situacao: string | undefined, estado: string | undefined) {
    let x = tx
      .selectFrom("veiculo as v")
      .innerJoin("produto as p", "p.id", "v.produto_id")
      .leftJoin("produto_foto as f", (j) => j.onRef("f.produto_id", "=", "p.id").on("f.apagado_em", "is", null))
      .select(["p.id", "p.descricao", "p.preco", "p.custo", "p.online", "p.ativo", "v.tipo_veiculo", "v.marca", "v.modelo", "v.versao_modelo as versao", "v.ano_fabricacao", "v.ano_modelo", "v.cor", "v.km", "v.placa", "v.situacao", "v.fipe_valor", "v.preco_minimo", "v.entrada_em", "f.id as foto"])
      .where("v.tenant_id", "=", s.tenantId)
      .where("v.apagado_em", "is", null)
      .where("p.apagado_em", "is", null);
    for (const pal of textoBusca(q ?? "").split(" ").filter(Boolean).slice(0, 6)) x = x.where("p.busca", "like", `%${pal}%`);
    if (situacao && (SITUACOES_VEICULO as readonly string[]).includes(situacao)) x = x.where("v.situacao", "=", situacao);
    const r = await x.orderBy("v.entrada_em", "desc").limit(1000).execute();
    const sd = await saldos(tx, s.tenantId, loja, r.map((v) => v.id));
    const linhas = r.map((v) => {
      const saldo = sd.get(v.id) ?? 0;
      return { ...v, online: v.online === 1, ativo: v.ativo === 1, disponivel: v.ativo === 1 && saldo >= 1000, vendido: saldo < 1000, dias_estoque: Math.floor((a.agora() - v.entrada_em) / 86_400_000) };
    });
    return estado === "vendidos" ? linhas.filter((v) => v.vendido) : estado === "todos" ? linhas : linhas.filter((v) => !v.vendido && v.ativo);
  }

  rota("GET", "/v1/veiculos", { tela: "veiculos" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    return c.json(await a.emTenant(s.tenantId, (tx) => lista(tx, s, l, c.req.query("q"), c.req.query("situacao"), c.req.query("estado"))));
  });

  async function detalhe(tx: Tx, tenantId: string, id: string) {
    const v = await tx.selectFrom("veiculo").selectAll().where("tenant_id", "=", tenantId).where("produto_id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!v) return null;
    const p = await tx.selectFrom("produto").select(["id", "codigo", "descricao", "preco", "custo", "online", "descricao_online", "ativo"]).where("id", "=", id).executeTakeFirstOrThrow();
    const fotos = await tx.selectFrom("produto_galeria").select(["id", "ordem"]).where("tenant_id", "=", tenantId).where("produto_id", "=", id).where("apagado_em", "is", null).orderBy("ordem").orderBy("id").execute();
    const { versao: _v, sinc: _s, origem: _o, apagado_em: _a, opcionais_json, versao_modelo, ...f } = v;
    return { ...f, opcionais: opcionais_json ? (JSON.parse(opcionais_json) as string[]) : [], produto: { ...p, online: p.online === 1, ativo: p.ativo === 1 }, versao: versao_modelo, fotos: fotos.map((x) => x.id) };
  }

  rota("GET", "/v1/veiculos/:id", { tela: "veiculos" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) => detalhe(tx, s.tenantId, idDaRota(c)));
    if (!r) throw naoEncontrado("Veículo");
    return c.json(r);
  });

  rota("PUT", "/v1/veiculos/:id", { tela: "veiculos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, EntradaVeiculo);
    lojaDe(s, e.loja_id);
    conferir(e);
    await a.emTenant(s.tenantId, async (tx) => {
      const v = await tx.selectFrom("veiculo").select(["id"]).where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!v) throw naoEncontrado("Veículo");
      await conferirRepetido(tx, s.tenantId, e, id);
      const descricao = descricaoVeiculo(e);
      const placa = e.placa ? normalizarPlaca(e.placa) : null;
      await tx
        .updateTable("produto")
        .set({ descricao, preco: e.preco, custo: e.custo, marca: e.marca, referencia: placa, online: e.online ? 1 : 0, descricao_online: e.descricao_online || null, busca: textoBusca(descricao, placa, e.chassi, e.marca), atualizado_em: a.agora() })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", id)
        .execute();
      await tx.updateTable("veiculo").set({ ...ficha(e), atualizado_em: a.agora() }).where("id", "=", v.id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "veiculos", acao: "alterar", entidade: "veiculo", entidadeId: id, depois: { descricao, preco: e.preco } });
    });
    return c.json({ id });
  });

  /** Tirar do estoque sem vender (devolvido ao dono do consignado, cadastro errado). Fica no histórico. */
  rota("POST", "/v1/veiculos/:id/desativar", { tela: "veiculos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ motivo: z.string().trim().min(3, "Diga o motivo.").max(200) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const r = await tx.updateTable("produto").set({ ativo: 0, online: 0, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!Number(r.numUpdatedRows)) throw naoEncontrado("Veículo");
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "veiculos", acao: "desativar", entidade: "veiculo", entidadeId: id, depois: e });
    });
    return c.body(null, 204);
  });

  // ---------------- fotos (galeria) ----------------
  /** A primeira foto da galeria vira a foto principal (lista, caixa, carrinho da loja). */
  async function capa(tx: Tx, tenantId: string, produtoId: string) {
    const f = await tx.selectFrom("produto_galeria").select(["imagem"]).where("tenant_id", "=", tenantId).where("produto_id", "=", produtoId).where("apagado_em", "is", null).orderBy("ordem").orderBy("id").executeTakeFirst();
    await tx.deleteFrom("produto_foto").where("tenant_id", "=", tenantId).where("produto_id", "=", produtoId).execute();
    if (f) await tx.insertInto("produto_foto").values({ id: uuidv7(), tenant_id: tenantId, produto_id: produtoId, imagem: f.imagem, momento: a.agora(), ...a.controle() }).execute();
  }
  const existe = async (tx: Tx, tenantId: string, id: string) => {
    if (!(await tx.selectFrom("veiculo").select("id").where("tenant_id", "=", tenantId).where("produto_id", "=", id).where("apagado_em", "is", null).executeTakeFirst())) throw naoEncontrado("Veículo");
  };

  rota("POST", "/v1/veiculos/:id/fotos", { tela: "veiculos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ imagem: z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "Envie uma foto JPEG, PNG ou WebP.").max(900_000, "Foto grande demais.").refine(ehImagemDeVerdade, NAO_E_FOTO) }));
    const fotoId = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      await existe(tx, s.tenantId, id);
      const n = Number((await tx.selectFrom("produto_galeria").select((x) => x.fn.countAll<number>().as("n")).where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).where("apagado_em", "is", null).executeTakeFirst())?.n ?? 0);
      if (n >= 30) throw new ErroApi(422, "fotos_demais", "No máximo 30 fotos por veículo.");
      await tx.insertInto("produto_galeria").values({ id: fotoId, tenant_id: s.tenantId, produto_id: id, imagem: e.imagem, ordem: n, momento: a.agora(), ...a.controle() }).execute();
      if (n === 0) await capa(tx, s.tenantId, id);
    });
    return c.json({ id: fotoId }, 201);
  });

  rota("DELETE", "/v1/veiculos/:id/fotos/:foto", { tela: "veiculos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const foto = idDaRota(c, "foto");
    await a.emTenant(s.tenantId, async (tx) => {
      await existe(tx, s.tenantId, id);
      await tx.deleteFrom("produto_galeria").where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).where("id", "=", foto).execute();
      await capa(tx, s.tenantId, id);
    });
    return c.body(null, 204);
  });

  /** Nova ordem (a primeira é a capa). */
  rota("PUT", "/v1/veiculos/:id/fotos", { tela: "veiculos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ ordem: z.array(z.uuid()).max(30) }));
    await a.emTenant(s.tenantId, async (tx) => {
      await existe(tx, s.tenantId, id);
      for (const [n, f] of e.ordem.entries()) await tx.updateTable("produto_galeria").set({ ordem: n, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).where("id", "=", f).execute();
      await capa(tx, s.tenantId, id);
    });
    return c.body(null, 204);
  });

  // ---------------- tabela FIPE: API pública (parallelum) e, se ela falhar ou bater no limite, a da própria FIPE ----------------
  const cacheFipe = new Map<string, { em: number; dados: unknown }>();
  const guardar = <T,>(k: string, d: T) => {
    if (cacheFipe.size > 5000) cacheFipe.clear();
    cacheFipe.set(k, { em: Date.now(), dados: d });
    return d;
  };
  const doCache = <T,>(k: string): T | undefined => {
    const x = cacheFipe.get(k);
    return x && Date.now() - x.em < 86_400_000 ? (x.dados as T) : undefined;
  };
  async function parallelum<T>(caminho: string): Promise<T> {
    const r = await fetch(`${FIPE}${caminho}`, { headers: { "user-agent": "Caixai/1.0" }, signal: AbortSignal.timeout(12_000) });
    if (!r.ok) throw new Error(`parallelum ${r.status}`);
    return (await r.json()) as T;
  }
  const TIPO_FIPE: Record<string, number> = { carros: 1, motos: 2, caminhoes: 3 };
  async function oficial<T>(metodo: string, corpoFipe: Record<string, unknown>): Promise<T> {
    const r = await fetch(`https://veiculos.fipe.org.br/api/veiculos/${metodo}`, {
      method: "POST",
      headers: { "content-type": "application/json", referer: "https://veiculos.fipe.org.br/", "user-agent": "Mozilla/5.0 (Caixai)" },
      body: JSON.stringify(corpoFipe),
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`fipe ${r.status}`);
    const j = (await r.json()) as T & { erro?: string };
    if (j && typeof j === "object" && "erro" in j && j.erro) throw new Error(`fipe ${j.erro}`);
    return j;
  }
  async function referencia(): Promise<number> {
    const ja = doCache<number>("ref");
    if (ja) return ja;
    const r = await oficial<{ Codigo: number }[]>("ConsultarTabelaDeReferencia", {});
    return guardar("ref", r[0]!.Codigo);
  }
  /** Tenta a pública e cai para a oficial; as duas fora: mensagem clara (o lojista preenche à mão). */
  async function comReserva<T>(k: string, a1: () => Promise<T>, a2: () => Promise<T>): Promise<T> {
    const ja = doCache<T>(k);
    if (ja) return ja;
    try {
      return guardar(k, await a1());
    } catch {
      try {
        return guardar(k, await a2());
      } catch {
        throw new ErroApi(503, "fipe_fora", "A tabela FIPE não respondeu agora. Preencha à mão ou tente de novo em instantes.");
      }
    }
  }
  const fipeMarcas = (t: string) =>
    comReserva(
      `m:${t}`,
      async () => (await parallelum<{ codigo: string; nome: string }[]>(`/${t}/marcas`)).map((m) => ({ codigo: String(m.codigo), nome: m.nome })),
      async () => (await oficial<{ Label: string; Value: string }[]>("ConsultarMarcas", { codigoTabelaReferencia: await referencia(), codigoTipoVeiculo: TIPO_FIPE[t] })).map((m) => ({ codigo: String(m.Value), nome: m.Label })),
    );
  const fipeModelos = (t: string, m: string) =>
    comReserva(
      `mo:${t}:${m}`,
      async () => (await parallelum<{ modelos: { codigo: number; nome: string }[] }>(`/${t}/marcas/${m}/modelos`)).modelos.map((x) => ({ codigo: String(x.codigo), nome: x.nome })),
      async () => (await oficial<{ Modelos: { Label: string; Value: number }[] }>("ConsultarModelos", { codigoTabelaReferencia: await referencia(), codigoTipoVeiculo: TIPO_FIPE[t], codigoMarca: Number(m) })).Modelos.map((x) => ({ codigo: String(x.Value), nome: x.Label })),
    );
  const fipeAnos = (t: string, m: string, mo: string) =>
    comReserva(
      `a:${t}:${m}:${mo}`,
      async () => (await parallelum<{ codigo: string; nome: string }[]>(`/${t}/marcas/${m}/modelos/${mo}/anos`)).map((x) => ({ codigo: x.codigo, nome: x.nome })),
      async () => (await oficial<{ Label: string; Value: string }[]>("ConsultarAnoModelo", { codigoTabelaReferencia: await referencia(), codigoTipoVeiculo: TIPO_FIPE[t], codigoMarca: Number(m), codigoModelo: Number(mo) })).map((x) => ({ codigo: x.Value, nome: x.Label })),
    );
  type ValorFipe = { Valor: string; Marca: string; Modelo: string; AnoModelo: number; Combustivel: string; CodigoFipe: string; MesReferencia: string };
  const fipeValor = (t: string, m: string, mo: string, an: string) =>
    comReserva(
      `v:${t}:${m}:${mo}:${an}`,
      () => parallelum<ValorFipe>(`/${t}/marcas/${m}/modelos/${mo}/anos/${an}`),
      async () => {
        const [ano, comb] = an.split("-");
        return oficial<ValorFipe>("ConsultarValorComTodosParametros", { codigoTabelaReferencia: await referencia(), codigoTipoVeiculo: TIPO_FIPE[t], codigoMarca: Number(m), codigoModelo: Number(mo), anoModelo: Number(ano), codigoTipoCombustivel: Number(comb), tipoConsulta: "tradicional" });
      },
    );
  const Tipo = z.enum(TIPOS_VEICULO).default("carros");
  const cod = z.string().regex(/^[0-9A-Za-z-]{1,20}$/);
  rota("GET", "/v1/veiculos/fipe/marcas", { tela: "veiculos" }, async (c) => c.json(await fipeMarcas(Tipo.parse(c.req.query("tipo") ?? undefined))));
  rota("GET", "/v1/veiculos/fipe/modelos", { tela: "veiculos" }, async (c) => c.json(await fipeModelos(Tipo.parse(c.req.query("tipo") ?? undefined), cod.parse(c.req.query("marca")))));
  rota("GET", "/v1/veiculos/fipe/anos", { tela: "veiculos" }, async (c) => c.json(await fipeAnos(Tipo.parse(c.req.query("tipo") ?? undefined), cod.parse(c.req.query("marca")), cod.parse(c.req.query("modelo")))));
  rota("GET", "/v1/veiculos/fipe/valor", { tela: "veiculos" }, async (c) => {
    const r = await fipeValor(Tipo.parse(c.req.query("tipo") ?? undefined), cod.parse(c.req.query("marca")), cod.parse(c.req.query("modelo")), cod.parse(c.req.query("ano")));
    return c.json({ valor: valorFipe(r.Valor), marca: r.Marca, modelo: r.Modelo, ano_modelo: r.AnoModelo === 32000 ? anoAtual() + 1 : r.AnoModelo, zero_km: r.AnoModelo === 32000, combustivel: r.Combustivel, codigo: r.CodigoFipe, referencia: String(r.MesReferencia).trim() });
  });
}
