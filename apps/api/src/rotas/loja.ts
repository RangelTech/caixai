/**
 * Loja online de cada cliente do Gesthor (spec 67 §29).
 *
 *  - Painel do lojista (tela "loja_online"): endereço <apelido>.loja.rangeltech.net, aparência (rascunho -> publicar, com
 *    histórico e IA que só mexe nas peças do modelo fechado), frete (retirada, entrega própria, tabela por região) e textos.
 *  - Site público (/v1/vitrine/...): a loja é achada pelo endereço (Host) ou pelo cabeçalho x-loja (testes e link direto).
 *    Catálogo com fotos e grade agrupada, entrada do cliente por código no e-mail ou WhatsApp, pedido com o estoque
 *    reservado, pagamento Pix/cartão na conta Mercado Pago da loja (ou na entrega), acompanhamento e desistência.
 *  - O pedido online é um pedido como os outros (via = "online"): aparece na tela de Pedidos e segue o fluxo único.
 */
import {
  apelidoDe,
  linkRastreio,
  mesclarTema,
  normalizarTema,
  opcoesFrete,
  podeDesistir,
  problemaApelido,
  textoBusca,
  TRANSPORTADORAS_RASTREIO,
  uuidv7,
  VALIDADE_PIX_MS,
  exigirTela,
  type ConfigFrete,
  type Forma,
  type RegiaoFrete,
  type TemaLoja,
} from "@caixai/core";
import type { Tx } from "@caixai/db";
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import type { Context } from "hono";
import type { Contexto, Env, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { emailValido, enviarEmSegundoPlano } from "../servicos/email.js";
import type { ModeloIa } from "../servicos/ia.js";
import { travarSequencia } from "../servicos/trava.js";
import { saldos } from "./estoque.js";
import { reservas } from "./comercial.js";

const reais = (c: number) => `R$ ${(c / 100).toFixed(2).replace(".", ",")}`;
const soDigitos = (t: string | null | undefined) =>
  (t ?? "").replace(/\D/g, "");
const DIA = 86_400_000;

export interface DependenciasLoja {
  /** Assina a sessão do cliente da loja (cofre do servidor). */
  chave: Uint8Array;
  /** Base dos endereços: <apelido>.<base> (ex.: loja.rangeltech.net). */
  base: string;
  /** Modelo do endereço público com {apelido} (padrão: https://{apelido}.<base>). */
  url?: string | undefined;
  /** Pix simulado quando a loja não tem conta Mercado Pago (só testes e desenvolvimento; nunca em produção). */
  pixSimulado: boolean;
  criarPedidoCanal: (
    tx: Tx,
    o: {
      tenantId: string;
      loja: string;
      usuarioId: string;
      itens: { produto_id: string; quantidade: number }[];
      entrega: boolean;
      endereco: string | null;
      observacao: string;
      clienteId: string | null;
      taxaEntrega?: number;
    },
  ) => Promise<{ id: string; numero: number; total: number }>;
  faturarPedido: (
    tx: Tx,
    s: Sessao,
    id: string,
    e: { pagamentos: { forma: Forma; valor: number }[] },
  ) => Promise<unknown>;
  historico: (
    tx: Tx,
    tenantId: string,
    pedidoId: string,
    de: string | null,
    para: string,
    usuarioId: string,
  ) => Promise<void>;
  taxaEntregaPropria: (
    tenantId: string,
    loja: string,
    q: {
      cep: string | null;
      endereco: string | null;
      cidade: string | null;
      uf: string | null;
      bairro: string | null;
    },
  ) => Promise<number | null>;
  pagamentos: {
    pagamentoDaLoja(
      tenantId: string,
      loja: string,
    ): Promise<{ online: boolean; cartao: boolean; public_key: string | null }>;
    pixDoPedido(
      tenantId: string,
      pedidoId: string,
      expiraEm?: number,
    ): Promise<{
      id: string;
      qr_code: string | null;
      qr_base64: string | null;
      modo: string;
      criado_em: number;
    }>;
    cartaoDoPedido(
      tenantId: string,
      pedidoId: string,
      cartao: never,
    ): Promise<{ id: string; status: string; motivo: string | null }>;
    simularPagoPedido(tenantId: string, pedidoId: string): Promise<void>;
    cancelarCobrancasDoPedido(
      tx: Tx,
      tenantId: string,
      pedidoId: string,
    ): Promise<void>;
  };
  modeloDa: (tenantId: string) => Promise<ModeloIa | null>;
}

type LinhaConfig = {
  id: string;
  apelido: string;
  ativa: number;
  modo: string;
  tema_json: string | null;
  tema_rascunho_json: string | null;
  sobre: string | null;
  politica_troca: string | null;
  whatsapp: string | null;
  retirada: number | null;
  retirada_info: string | null;
  entrega_propria: number | null;
  frete_tabela_json: string | null;
  frete_gratis_acima: number | null;
  pedido_minimo: number | null;
  publicada_em: number | null;
};

const lerTema = (j: string | null): TemaLoja =>
  normalizarTema(j ? (JSON.parse(j) as Partial<TemaLoja>) : null).tema;
const lerTabela = (j: string | null): RegiaoFrete[] =>
  j ? (JSON.parse(j) as RegiaoFrete[]) : [];
const freteDe = (c: LinhaConfig): ConfigFrete => ({
  retirada: c.retirada === 1,
  entrega_propria: c.entrega_propria === 1,
  tabela: lerTabela(c.frete_tabela_json),
  gratis_acima: c.frete_gratis_acima,
});

/** Política de troca padrão (o lojista edita): direito de arrependimento do CDC + troca por defeito. */
export const POLITICA_PADRAO =
  "Você pode desistir da compra em até 7 dias depois de receber o produto (art. 49 do Código de Defesa do Consumidor): é só pedir pela página do pedido e devolvemos o valor pago. " +
  "Produto com defeito pode ser trocado em até 30 dias (90 dias para produtos duráveis). O produto deve voltar na embalagem original, com nota fiscal.";

const Regiao = z.object({
  nome: z.string().trim().min(2).max(60),
  ufs: z.array(z.string().trim().length(2).toUpperCase()).max(27).optional(),
  cep_de: z
    .string()
    .regex(/^\d{5}-?\d{3}$/)
    .optional(),
  cep_ate: z
    .string()
    .regex(/^\d{5}-?\d{3}$/)
    .optional(),
  valor: z.number().int().min(0).max(1_000_000),
  prazo_dias: z.number().int().min(0).max(90),
});

const Endereco = z.object({
  cep: z.string().regex(/^\d{5}-?\d{3}$/, "CEP inválido."),
  logradouro: z.string().trim().min(2, "Informe a rua.").max(120),
  numero: z.string().trim().min(1, "Informe o número.").max(20),
  complemento: z.string().trim().max(60).nullable().optional(),
  bairro: z.string().trim().min(2, "Informe o bairro.").max(80),
  cidade: z.string().trim().min(2, "Informe a cidade.").max(80),
  uf: z.string().trim().length(2, "UF com 2 letras.").toUpperCase(),
});
type EnderecoCli = z.infer<typeof Endereco>;
const enderecoTexto = (e: EnderecoCli) =>
  `${e.logradouro}, ${e.numero}${e.complemento ? ` ${e.complemento}` : ""} - ${e.bairro}, ${e.cidade}/${e.uf} - CEP ${soDigitos(e.cep).replace(/^(\d{5})(\d{3})$/, "$1-$2")}`;

/** Status do pedido online como o cliente entende. */
export function etapaOnline(p: {
  status: string;
  pago: boolean;
  pagamento_online: boolean;
  frete_tipo: string | null;
  desistencia_em: number | null;
}): { codigo: string; texto: string } {
  if (p.status === "cancelado")
    return { codigo: "cancelado", texto: "Cancelado" };
  if (p.desistencia_em)
    return { codigo: "desistencia", texto: "Desistência pedida" };
  if (p.status === "entregue")
    return {
      codigo: "entregue",
      texto: p.frete_tipo === "retirada" ? "Retirado" : "Entregue",
    };
  if (p.status === "em_rota")
    return {
      codigo: "enviado",
      texto: p.frete_tipo === "tabela" ? "Enviado" : "Saiu para entrega",
    };
  if (p.status === "pronto" || p.status === "faturado")
    return {
      codigo: "pronto",
      texto:
        p.frete_tipo === "retirada"
          ? "Pronto para retirar"
          : "Pronto para envio",
    };
  if (p.status === "em_separacao")
    return { codigo: "separando", texto: "Separando o pedido" };
  if (p.pagamento_online && !p.pago)
    return { codigo: "aguardando_pagamento", texto: "Aguardando pagamento" };
  return {
    codigo: "confirmado",
    texto: p.pago ? "Pago, vamos separar" : "Pedido recebido",
  };
}

export function registrarLoja(
  { a, rota, corpo, idDaRota, correio, whatsapp }: Contexto,
  d: DependenciasLoja,
) {
  const base = d.base.replace(/^\.+|\.+$/g, "").toLowerCase();
  /**
   * Endereço público da loja (e de uma página dela). Modelo com {apelido}: o endereço próprio
   * (https://{apelido}.loja.rangeltech.net) ou, antes do certificado coringa, o caminho (https://caixai.rangeltech.net/#/loja/{apelido}).
   */
  const modelo = d.url ?? `https://{apelido}.${base}`;
  const urlDa = (apelido: string, pagina = "") => {
    const raiz = modelo.replace("{apelido}", apelido);
    return pagina ? (raiz.includes("#") ? `${raiz}${pagina}` : `${raiz}/#${pagina}`) : raiz;
  };

  // ================= sessão do cliente da loja (assinada, sem tabela) =================
  type SessaoCliente = { t: string; c: string; cl: string | null; e: number };
  const assinar = (x: SessaoCliente) => {
    const corpoTk = Buffer.from(JSON.stringify(x)).toString("base64url");
    return `${corpoTk}.${createHmac("sha256", d.chave).update(`cliente:${corpoTk}`).digest("base64url")}`;
  };
  const lerSessao = (
    tk: string | undefined,
    tenantId: string,
  ): SessaoCliente | null => {
    if (!tk) return null;
    const [corpoTk, sig] = tk.split(".");
    if (!corpoTk || !sig) return null;
    const esperado = createHmac("sha256", d.chave)
      .update(`cliente:${corpoTk}`)
      .digest();
    const dado = Buffer.from(sig, "base64url");
    if (dado.length !== esperado.length || !timingSafeEqual(dado, esperado))
      return null;
    const x = JSON.parse(
      Buffer.from(corpoTk, "base64url").toString(),
    ) as SessaoCliente;
    return x.t === tenantId && x.e > a.agora() ? x : null;
  };
  const hashCodigo = (tenantId: string, contato: string, codigo: string) =>
    createHash("sha256")
      .update(`${tenantId}:${contato}:${codigo}`)
      .digest("hex");

  /** Limite simples por chave (IP, contato): n eventos por janela. */
  const limites = new Map<string, number[]>();
  const limitar = (chave: string, n: number, janelaMs: number, msg: string) => {
    const agora = Date.now();
    const lista = (limites.get(chave) ?? []).filter(
      (t) => agora - t < janelaMs,
    );
    if (lista.length >= n) throw new ErroApi(429, "muitas_tentativas", msg);
    lista.push(agora);
    limites.set(chave, lista);
    if (limites.size > 20_000) limites.clear();
  };
  const ipDe = (c: Context<Env>) =>
    (c.req.header("x-forwarded-for") ?? "").split(",")[0]!.trim() ||
    c.req.header("x-real-ip") ||
    "local";

  // ================= achar a loja =================
  const apelidoDoPedido = (c: Context<Env>): string => {
    const direto = (c.req.header("x-loja") ?? c.req.query("loja") ?? "")
      .trim()
      .toLowerCase();
    if (direto) return direto;
    const host = (
      c.req.header("x-forwarded-host") ??
      c.req.header("host") ??
      ""
    )
      .toLowerCase()
      .split(":")[0]!;
    return host.endsWith(`.${base}`) ? host.slice(0, -(base.length + 1)) : "";
  };

  async function lojaPublica(c: Context<Env>) {
    const apelido = apelidoDoPedido(c);
    if (!/^[a-z0-9-]{3,40}$/.test(apelido)) throw new ErroApi(404, "nao_encontrado", "Loja não encontrada.");
    const ix = await a.semTenant((tx) =>
      tx
        .selectFrom("loja_online_indice")
        .select(["tenant_id", "loja_id", "ativo", "novo_apelido"])
        .where("apelido", "=", apelido)
        .executeTakeFirst(),
    );
    if (!ix) throw new ErroApi(404, "nao_encontrado", "Loja não encontrada.");
    if (ix.ativo !== 1) {
      if (ix.novo_apelido)
        throw new ErroApi(
          409,
          "mudou_endereco",
          "Esta loja mudou de endereço.",
          { novo: urlDa(ix.novo_apelido), apelido: ix.novo_apelido },
        );
      throw new ErroApi(404, "nao_encontrado", "Loja não encontrada.");
    }
    const cfg = await a.emTenant(ix.tenant_id, (tx) =>
      tx
        .selectFrom("loja_online")
        .selectAll()
        .where("tenant_id", "=", ix.tenant_id)
        .where("loja_id", "=", ix.loja_id)
        .where("apagado_em", "is", null)
        .executeTakeFirst(),
    );
    if (!cfg || cfg.ativa !== 1)
      throw new ErroApi(404, "loja_fechada", "Esta loja ainda não está no ar.");
    return {
      tenantId: ix.tenant_id,
      loja: ix.loja_id,
      apelido,
      cfg: cfg as unknown as LinhaConfig,
    };
  }

  // ================= catálogo =================
  type ItemCatalogo = {
    id: string;
    nome: string;
    descricao: string | null;
    categoria_id: string | null;
    preco: number;
    preco_ate: number;
    foto: string | null;
    fotos: string[];
    destaque: boolean;
    disponivel: boolean;
    vendidos: number;
    variacoes: {
      id: string;
      cor: string | null;
      tamanho: string | null;
      preco: number;
      disponivel: boolean;
      foto: string | null;
    }[];
    /** Veículo (spec 67 §30): ficha técnica para a página do carro (sem placa nem chassi completos). */
    veiculo: {
      tipo: string;
      marca: string;
      modelo: string;
      versao: string | null;
      ano: string;
      km: number | null;
      cor: string | null;
      combustivel: string | null;
      cambio: string | null;
      portas: number | null;
      final_placa: string | null;
      situacao: string;
      opcionais: string[];
      fipe: number | null;
    } | null;
  };
  const cacheCatalogo = new Map<
    string,
    {
      em: number;
      itens: ItemCatalogo[];
      categorias: { id: string; nome: string }[];
    }
  >();

  async function catalogo(tenantId: string, loja: string, fresco = false) {
    const k = `${tenantId}:${loja}`;
    const ja = cacheCatalogo.get(k);
    if (!fresco && ja && Date.now() - ja.em < 30_000) return ja;
    const r = await a.emTenant(tenantId, async (tx) => {
      const ps = await tx
        .selectFrom("produto")
        .select([
          "id",
          "descricao",
          "descricao_online",
          "categoria_id",
          "preco",
          "controla_estoque",
          "destaque_online",
          "grupo_grade",
          "cor",
          "tamanho",
        ])
        .where("tenant_id", "=", tenantId)
        .where("online", "=", 1)
        .where("ativo", "=", 1)
        .where("por_peso", "=", 0)
        .where("tipo", "!=", "servico")
        .where("apagado_em", "is", null)
        .execute();
      const ids = ps.map((p) => p.id);
      const fotos = ids.length
        ? await tx
            .selectFrom("produto_foto")
            .select(["id", "produto_id"])
            .where("tenant_id", "=", tenantId)
            .where("produto_id", "in", ids)
            .where("apagado_em", "is", null)
            .execute()
        : [];
      const fotoDe = new Map(fotos.map((f) => [f.produto_id, f.id]));
      // galeria (veículos e produtos com várias fotos) e a ficha do veículo
      const galeria = ids.length
        ? await tx
            .selectFrom("produto_galeria")
            .select(["id", "produto_id"])
            .where("tenant_id", "=", tenantId)
            .where("produto_id", "in", ids)
            .where("apagado_em", "is", null)
            .orderBy("ordem")
            .orderBy("id")
            .execute()
        : [];
      const galeriaDe = new Map<string, string[]>();
      for (const f of galeria) galeriaDe.set(f.produto_id, [...(galeriaDe.get(f.produto_id) ?? []), f.id]);
      const fichas = ids.length
        ? await tx.selectFrom("veiculo").selectAll().where("tenant_id", "=", tenantId).where("produto_id", "in", ids).where("apagado_em", "is", null).execute()
        : [];
      const fichaDe = new Map(fichas.map((v) => [v.produto_id, v]));
      const saldo = await saldos(tx, tenantId, loja, ids);
      const reserva = await reservas(tx, tenantId, loja);
      const desde = a.agora() - 90 * DIA;
      const vend = ids.length
        ? await tx
            .selectFrom("venda_item as i")
            .innerJoin("venda as v", "v.id", "i.venda_id")
            .select([
              "i.produto_id",
              sql<string>`coalesce(sum(i.quantidade), 0)`.as("q"),
            ])
            .where("v.tenant_id", "=", tenantId)
            .where("v.status", "=", "concluida")
            .where("v.momento", ">=", desde)
            .where("i.produto_id", "in", ids)
            .groupBy("i.produto_id")
            .execute()
        : [];
      const vendidos = new Map(vend.map((v) => [v.produto_id, Number(v.q)]));
      const cats = await tx
        .selectFrom("categoria")
        .select(["id", "nome", "ordem"])
        .where("tenant_id", "=", tenantId)
        .where("apagado_em", "is", null)
        .orderBy("ordem")
        .orderBy("nome")
        .execute();
      const disponivel = (p: (typeof ps)[number]) =>
        p.controla_estoque !== 1 ||
        (saldo.get(p.id) ?? 0) - (reserva.get(p.id) ?? 0) >= 1000;
      const grupos = new Map<string, typeof ps>();
      for (const p of ps)
        grupos.set(p.grupo_grade ?? p.id, [
          ...(grupos.get(p.grupo_grade ?? p.id) ?? []),
          p,
        ]);
      const itens: ItemCatalogo[] = [...grupos.entries()].map(([id, g]) => {
        const p0 = g[0]!;
        const sufixo = [p0.cor, p0.tamanho].filter(Boolean).join(" ");
        const nome =
          g.length > 1 || p0.grupo_grade
            ? sufixo && p0.descricao.endsWith(sufixo)
              ? p0.descricao.slice(0, -sufixo.length).trim()
              : p0.descricao
            : p0.descricao;
        const precos = g.map((p) => p.preco);
        const gal = galeriaDe.get(p0.id) ?? [];
        const fs = [
          ...gal,
          ...g.map((p) => fotoDe.get(p.id)).filter((x): x is string => !!x),
        ];
        const v = g.length === 1 ? fichaDe.get(p0.id) : undefined;
        return {
          id,
          nome,
          descricao:
            g.find((p) => p.descricao_online)?.descricao_online ?? null,
          categoria_id: p0.categoria_id,
          preco: Math.min(...precos),
          preco_ate: Math.max(...precos),
          foto: gal[0] ?? fs[0] ?? null,
          fotos: [...new Set(gal.length ? gal : fs)].slice(0, v ? 30 : 8),
          destaque: g.some((p) => p.destaque_online === 1),
          disponivel: g.some(disponivel),
          vendidos: g.reduce((s, p) => s + (vendidos.get(p.id) ?? 0), 0),
          variacoes:
            g.length > 1 || p0.grupo_grade
              ? g.map((p) => ({
                  id: p.id,
                  cor: p.cor,
                  tamanho: p.tamanho,
                  preco: p.preco,
                  disponivel: disponivel(p),
                  foto: fotoDe.get(p.id) ?? null,
                }))
              : [],
          veiculo: v
            ? {
                tipo: v.tipo_veiculo,
                marca: v.marca,
                modelo: v.modelo,
                versao: v.versao_modelo,
                ano: v.ano_fabricacao === v.ano_modelo ? String(v.ano_modelo) : `${v.ano_fabricacao}/${v.ano_modelo}`,
                km: v.km,
                cor: v.cor,
                combustivel: v.combustivel,
                cambio: v.cambio,
                portas: v.portas,
                final_placa: v.placa ? v.placa.slice(-1) : null,
                situacao: v.situacao,
                opcionais: v.opcionais_json ? (JSON.parse(v.opcionais_json) as string[]) : [],
                fipe: v.fipe_valor,
              }
            : null,
        };
      });
      itens.sort(
        (x, y) =>
          Number(y.disponivel) - Number(x.disponivel) ||
          Number(y.destaque) - Number(x.destaque) ||
          x.nome.localeCompare(y.nome, "pt-BR"),
      );
      const usadas = new Set(itens.map((i) => i.categoria_id));
      return {
        em: Date.now(),
        itens,
        categorias: cats
          .filter((c) => usadas.has(c.id))
          .map((c) => ({ id: c.id, nome: c.nome })),
      };
    });
    cacheCatalogo.set(k, r);
    return r;
  }
  const esquecerCatalogo = (tenantId: string) => {
    for (const k of cacheCatalogo.keys())
      if (k.startsWith(`${tenantId}:`)) cacheCatalogo.delete(k);
  };

  /** Dados da empresa para o rodapé (Decreto 7.962/2013): razão social, CNPJ, endereço e contato. */
  async function empresaDa(tx: Tx, tenantId: string, loja: string) {
    const l = await tx
      .selectFrom("loja")
      .select(["nome", "cnpj", "telefone", "endereco_json"])
      .where("tenant_id", "=", tenantId)
      .where("id", "=", loja)
      .executeTakeFirst();
    const t = await tx
      .selectFrom("tenant")
      .select(["nome", "documento"])
      .where("id", "=", tenantId)
      .executeTakeFirst();
    const fis = await tx
      .selectFrom("config_fiscal")
      .select("razao_social")
      .where("tenant_id", "=", tenantId)
      .where("loja_id", "=", loja)
      .executeTakeFirst();
    const ej = (
      typeof l?.endereco_json === "string"
        ? JSON.parse(l.endereco_json)
        : l?.endereco_json
    ) as Record<string, string> | null;
    const endereco = ej
      ? [
          ej.logradouro &&
            `${ej.logradouro}${ej.numero ? `, ${ej.numero}` : ""}`,
          ej.bairro,
          [ej.municipio ?? ej.cidade, ej.uf].filter(Boolean).join("/"),
          ej.cep && `CEP ${ej.cep}`,
        ]
          .filter(Boolean)
          .join(" - ")
      : null;
    return {
      nome: l?.nome ?? t?.nome ?? "",
      razao_social: fis?.razao_social ?? t?.nome ?? l?.nome ?? "",
      cnpj: l?.cnpj ?? t?.documento ?? null,
      telefone: l?.telefone ?? null,
      endereco,
      cidade: ej?.municipio ?? ej?.cidade ?? null,
      uf: ej?.uf ?? null,
    };
  }

  /** O que impede de publicar (bloqueia) e o que é só aviso. */
  async function pendencias(
    tenantId: string,
    loja: string,
    cfg: LinhaConfig | null,
  ) {
    // fora da transação: a consulta da conta de pagamento abre a dela (transação dentro de transação trava o banco)
    const pg = await d.pagamentos.pagamentoDaLoja(tenantId, loja);
    return a.emTenant(tenantId, async (tx) => {
      const emp = await empresaDa(tx, tenantId, loja);
      const n = Number(
        (
          await tx
            .selectFrom("produto")
            .select((x) => x.fn.countAll<number>().as("n"))
            .where("tenant_id", "=", tenantId)
            .where("online", "=", 1)
            .where("ativo", "=", 1)
            .where("apagado_em", "is", null)
            .executeTakeFirst()
        )?.n ?? 0,
      );
      const bloqueia: string[] = [];
      const avisos: string[] = [];
      if (!emp.cnpj || soDigitos(emp.cnpj).length < 11)
        bloqueia.push(
          "Cadastre o CNPJ (ou CPF) da loja em Empresa e lojas: a lei do comércio eletrônico exige mostrar no site.",
        );
      if (!emp.endereco)
        bloqueia.push("Cadastre o endereço da loja em Empresa e lojas.");
      if (!n)
        bloqueia.push(
          "Marque pelo menos um produto para vender online (Produtos > Vender online).",
        );
      if (
        cfg &&
        cfg.modo === "loja" &&
        cfg.retirada !== 1 &&
        cfg.entrega_propria !== 1 &&
        !lerTabela(cfg.frete_tabela_json).length
      )
        bloqueia.push(
          "Escolha pelo menos uma forma de entrega: retirada, entrega da loja ou tabela de frete.",
        );
      if (!pg.online)
        avisos.push(
          "Sem conta Mercado Pago escolhida: o cliente combina o pagamento na entrega ou na retirada. Conecte em Pagamentos online para receber Pix e cartão pelo site.",
        );
      if (!emp.telefone && !cfg?.whatsapp)
        avisos.push(
          "Informe um WhatsApp ou telefone de atendimento: o site mostra para o cliente falar com a loja.",
        );
      return {
        bloqueia,
        avisos,
        produtos_online: n,
        pagamento: pg,
        empresa: emp,
      };
    });
  }

  // ================= painel do lojista =================
  const lojaDe = (s: Sessao, pedida: string | undefined) => {
    const l =
      pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
    if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    exigirTela(s.acesso, "loja_online", l);
    return l;
  };
  const configDa = (tx: Tx, tenantId: string, loja: string) =>
    tx
      .selectFrom("loja_online")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("loja_id", "=", loja)
      .where("apagado_em", "is", null)
      .executeTakeFirst() as Promise<LinhaConfig | undefined>;

  /** Apelido livre a partir do nome (lojadajuju, lojadajuju2...). */
  async function apelidoLivre(desejado: string): Promise<string> {
    const b = apelidoDe(desejado) || "minhaloja";
    const raiz = problemaApelido(b)
      ? `loja-${b}`.slice(0, 36).replace(/-+$/, "")
      : b;
    for (let i = 0; i < 50; i++) {
      const c = i ? `${raiz}${i + 1}` : raiz;
      if (problemaApelido(c)) continue;
      const ja = await a.semTenant((tx) =>
        tx
          .selectFrom("loja_online_indice")
          .select("id")
          .where("apelido", "=", c)
          .executeTakeFirst(),
      );
      if (!ja) return c;
    }
    return `${raiz.slice(0, 30)}-${randomBytes(3).toString("hex")}`;
  }

  /** Cria a configuração da loja online na primeira vez (apelido sugerido do nome da loja). */
  async function garantirConfig(
    tenantId: string,
    loja: string,
  ): Promise<LinhaConfig> {
    const ja = await a.emTenant(tenantId, (tx) => configDa(tx, tenantId, loja));
    if (ja) return ja;
    const nome = await a.emTenant(
      tenantId,
      async (tx) => (await empresaDa(tx, tenantId, loja)).nome,
    );
    const apelido = await apelidoLivre(nome);
    const food = await a.emTenant(
      tenantId,
      async (tx) =>
        !!(await tx
          .selectFrom("delivery_link")
          .select("id")
          .where("tenant_id", "=", tenantId)
          .where("loja_id", "=", loja)
          .where("ativo", "=", 1)
          .executeTakeFirst()),
    );
    await a.semTenant((tx) =>
      tx
        .insertInto("loja_online_indice")
        .values({
          id: uuidv7(),
          apelido,
          tenant_id: tenantId,
          loja_id: loja,
          ativo: 1,
          novo_apelido: null,
          criado_em: a.agora(),
        })
        .execute(),
    );
    await a.emTenant(tenantId, (tx) =>
      tx
        .insertInto("loja_online")
        .values({
          id: uuidv7(),
          tenant_id: tenantId,
          loja_id: loja,
          apelido,
          ativa: 0,
          modo: food ? "cardapio" : "loja",
          tema_json: null,
          tema_rascunho_json: null,
          sobre: null,
          politica_troca: POLITICA_PADRAO,
          whatsapp: null,
          retirada: 1,
          retirada_info: null,
          entrega_propria: 0,
          frete_tabela_json: null,
          frete_gratis_acima: null,
          pedido_minimo: null,
          publicada_em: null,
          ...a.controle(),
        })
        .execute(),
    );
    return (await a.emTenant(tenantId, (tx) => configDa(tx, tenantId, loja)))!;
  }

  async function visaoPainel(tenantId: string, loja: string) {
    const cfg = await garantirConfig(tenantId, loja);
    const p = await pendencias(tenantId, loja, cfg);
    const link = await a.semTenant((tx) =>
      tx
        .selectFrom("delivery_link")
        .select("token")
        .where("tenant_id", "=", tenantId)
        .where("loja_id", "=", loja)
        .where("ativo", "=", 1)
        .executeTakeFirst(),
    );
    return {
      apelido: cfg.apelido,
      endereco: urlDa(cfg.apelido),
      base,
      ativa: cfg.ativa === 1,
      modo: cfg.modo,
      tema: lerTema(cfg.tema_json),
      rascunho: cfg.tema_rascunho_json
        ? lerTema(cfg.tema_rascunho_json)
        : lerTema(cfg.tema_json),
      rascunho_pendente:
        !!cfg.tema_rascunho_json && cfg.tema_rascunho_json !== cfg.tema_json,
      sobre: cfg.sobre,
      politica_troca: cfg.politica_troca,
      whatsapp: cfg.whatsapp,
      retirada: cfg.retirada === 1,
      retirada_info: cfg.retirada_info,
      entrega_propria: cfg.entrega_propria === 1,
      frete_tabela: lerTabela(cfg.frete_tabela_json),
      frete_gratis_acima: cfg.frete_gratis_acima,
      pedido_minimo: cfg.pedido_minimo,
      publicada_em: cfg.publicada_em,
      cardapio_token: link?.token ?? null,
      ...p,
    };
  }

  rota("GET", "/v1/loja-online", { tela: "loja_online" }, async (c) => {
    const s = c.get("sessao");
    return c.json(
      await visaoPainel(s.tenantId, lojaDe(s, c.req.query("loja"))),
    );
  });

  rota("PUT", "/v1/loja-online", { tela: "loja_online" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja_id: z.uuid().optional(),
        modo: z.enum(["loja", "cardapio"]).optional(),
        sobre: z.string().trim().max(1500).nullable().optional(),
        politica_troca: z.string().trim().max(3000).nullable().optional(),
        whatsapp: z.string().trim().max(20).nullable().optional(),
        retirada: z.boolean().optional(),
        retirada_info: z.string().trim().max(300).nullable().optional(),
        entrega_propria: z.boolean().optional(),
        frete_tabela: z.array(Regiao).max(40).optional(),
        frete_gratis_acima: z
          .number()
          .int()
          .min(0)
          .max(100_000_000)
          .nullable()
          .optional(),
        pedido_minimo: z
          .number()
          .int()
          .min(0)
          .max(100_000_000)
          .nullable()
          .optional(),
      }),
    );
    const l = lojaDe(s, e.loja_id);
    for (const r of e.frete_tabela ?? []) {
      if (!r.ufs?.length && !(r.cep_de && r.cep_ate))
        throw new ErroApi(
          422,
          "regiao_sem_lugar",
          `A região "${r.nome}" precisa de UF ou de uma faixa de CEP.`,
        );
      if (r.cep_de && r.cep_ate && soDigitos(r.cep_de) > soDigitos(r.cep_ate))
        throw new ErroApi(
          422,
          "faixa_cep",
          `Na região "${r.nome}", o CEP inicial é maior que o final.`,
        );
    }
    if (e.whatsapp && soDigitos(e.whatsapp).length < 10)
      throw new ErroApi(422, "whatsapp", "WhatsApp com DDD, só números.");
    const cfg = await garantirConfig(s.tenantId, l);
    await a.emTenant(s.tenantId, async (tx) => {
      await tx
        .updateTable("loja_online")
        .set({
          ...(e.modo ? { modo: e.modo } : {}),
          ...(e.sobre !== undefined ? { sobre: e.sobre || null } : {}),
          ...(e.politica_troca !== undefined
            ? { politica_troca: e.politica_troca || null }
            : {}),
          ...(e.whatsapp !== undefined
            ? { whatsapp: e.whatsapp ? soDigitos(e.whatsapp) : null }
            : {}),
          ...(e.retirada !== undefined ? { retirada: e.retirada ? 1 : 0 } : {}),
          ...(e.retirada_info !== undefined
            ? { retirada_info: e.retirada_info || null }
            : {}),
          ...(e.entrega_propria !== undefined
            ? { entrega_propria: e.entrega_propria ? 1 : 0 }
            : {}),
          ...(e.frete_tabela !== undefined
            ? {
                frete_tabela_json: JSON.stringify(
                  e.frete_tabela.map((r) => ({
                    ...r,
                    ...(r.cep_de ? { cep_de: soDigitos(r.cep_de) } : {}),
                    ...(r.cep_ate ? { cep_ate: soDigitos(r.cep_ate) } : {}),
                  })),
                ),
              }
            : {}),
          ...(e.frete_gratis_acima !== undefined
            ? { frete_gratis_acima: e.frete_gratis_acima || null }
            : {}),
          ...(e.pedido_minimo !== undefined
            ? { pedido_minimo: e.pedido_minimo || null }
            : {}),
          atualizado_em: a.agora(),
        })
        .where("id", "=", cfg.id)
        .execute();
      await auditar(a, tx, {
        tenantId: s.tenantId,
        usuarioId: s.usuarioId,
        lojaId: l,
        tela: "loja_online",
        acao: "configurar",
        entidade: "loja_online",
        entidadeId: cfg.id,
        depois: e,
      });
    });
    return c.json(await visaoPainel(s.tenantId, l));
  });

  /** Trocar o endereço: o antigo continua respondendo e manda para o novo. */
  rota("PUT", "/v1/loja-online/apelido", { tela: "loja_online" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja_id: z.uuid().optional(),
        apelido: z.string().trim().toLowerCase(),
      }),
    );
    const l = lojaDe(s, e.loja_id);
    const erro = problemaApelido(e.apelido);
    if (erro) throw new ErroApi(422, "apelido_invalido", erro);
    const cfg = await garantirConfig(s.tenantId, l);
    if (cfg.apelido === e.apelido)
      return c.json(await visaoPainel(s.tenantId, l));
    await a.semTenant(async (tx) => {
      const ja = await tx
        .selectFrom("loja_online_indice")
        .select(["tenant_id", "loja_id"])
        .where("apelido", "=", e.apelido)
        .executeTakeFirst();
      if (ja && !(ja.tenant_id === s.tenantId && ja.loja_id === l))
        throw new ErroApi(
          409,
          "apelido_em_uso",
          "Esse endereço já é de outra loja. Escolha outro.",
        );
      // o antigo vira redirecionamento; se o novo já foi desta loja antes, reativa
      await tx
        .updateTable("loja_online_indice")
        .set({ ativo: 0, novo_apelido: e.apelido })
        .where("tenant_id", "=", s.tenantId)
        .where("loja_id", "=", l)
        .where("ativo", "=", 1)
        .execute();
      await tx
        .updateTable("loja_online_indice")
        .set({ novo_apelido: e.apelido })
        .where("tenant_id", "=", s.tenantId)
        .where("loja_id", "=", l)
        .where("ativo", "=", 0)
        .execute();
      if (ja)
        await tx
          .updateTable("loja_online_indice")
          .set({ ativo: 1, novo_apelido: null })
          .where("apelido", "=", e.apelido)
          .execute();
      else
        await tx
          .insertInto("loja_online_indice")
          .values({
            id: uuidv7(),
            apelido: e.apelido,
            tenant_id: s.tenantId,
            loja_id: l,
            ativo: 1,
            novo_apelido: null,
            criado_em: a.agora(),
          })
          .execute();
    });
    await a.emTenant(s.tenantId, async (tx) => {
      await tx
        .updateTable("loja_online")
        .set({ apelido: e.apelido, atualizado_em: a.agora() })
        .where("id", "=", cfg.id)
        .execute();
      await auditar(a, tx, {
        tenantId: s.tenantId,
        usuarioId: s.usuarioId,
        lojaId: l,
        tela: "loja_online",
        acao: "trocar_endereco",
        entidade: "loja_online",
        entidadeId: cfg.id,
        antes: { apelido: cfg.apelido },
        depois: { apelido: e.apelido },
      });
    });
    return c.json(await visaoPainel(s.tenantId, l));
  });

  /** Colocar no ar ou tirar do ar. No ar exige CNPJ, endereço, produto e forma de entrega. */
  rota("POST", "/v1/loja-online/ativar", { tela: "loja_online" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({ loja_id: z.uuid().optional(), ativa: z.boolean() }),
    );
    const l = lojaDe(s, e.loja_id);
    const cfg = await garantirConfig(s.tenantId, l);
    if (e.ativa) {
      const p = await pendencias(s.tenantId, l, cfg);
      if (p.bloqueia.length)
        throw new ErroApi(422, "pendencias", p.bloqueia[0]!, {
          pendencias: p.bloqueia,
        });
      if (cfg.modo === "cardapio") {
        const tem = await a.semTenant((tx) =>
          tx
            .selectFrom("delivery_link")
            .select("id")
            .where("tenant_id", "=", s.tenantId)
            .where("loja_id", "=", l)
            .where("ativo", "=", 1)
            .executeTakeFirst(),
        );
        if (!tem)
          await a.semTenant((tx) =>
            tx
              .insertInto("delivery_link")
              .values({
                id: uuidv7(),
                token: randomBytes(15).toString("base64url"),
                tenant_id: s.tenantId,
                loja_id: l,
                ativo: 1,
                criado_em: a.agora(),
              })
              .execute(),
          );
      }
    }
    await a.emTenant(s.tenantId, async (tx) => {
      await tx
        .updateTable("loja_online")
        .set({
          ativa: e.ativa ? 1 : 0,
          ...(e.ativa && !cfg.publicada_em ? { publicada_em: a.agora() } : {}),
          atualizado_em: a.agora(),
        })
        .where("id", "=", cfg.id)
        .execute();
      await auditar(a, tx, {
        tenantId: s.tenantId,
        usuarioId: s.usuarioId,
        lojaId: l,
        tela: "loja_online",
        acao: e.ativa ? "colocar_no_ar" : "tirar_do_ar",
        entidade: "loja_online",
        entidadeId: cfg.id,
      });
    });
    return c.json(await visaoPainel(s.tenantId, l));
  });

  // ---------------- aparência: rascunho, publicar, histórico, IA ----------------
  const EntradaTema = z.object({
    cores: z
      .object({
        primaria: z.string(),
        fundo: z.string(),
        texto: z.string(),
        destaque: z.string(),
      })
      .partial()
      .optional(),
    fonte: z.string().optional(),
    logo: z.string().nullable().optional(),
    banners: z
      .array(
        z.object({
          titulo: z.string().max(200),
          texto: z.string().max(400).nullable().optional(),
          imagem: z.string().max(80).nullable().optional(),
          botao: z.string().max(60).nullable().optional(),
          destino: z.string().max(40).nullable().optional(),
        }),
      )
      .max(6)
      .optional(),
    secoes: z
      .array(z.object({ tipo: z.string(), visivel: z.boolean() }))
      .max(20)
      .optional(),
    textos: z
      .object({
        titulo: z.string().max(200).nullable(),
        subtitulo: z.string().max(300).nullable(),
        rodape: z.string().max(600).nullable(),
      })
      .partial()
      .optional(),
    cantos: z.enum(["arredondado", "reto"]).optional(),
  });

  async function salvarRascunho(
    s: Sessao,
    l: string,
    patch: Partial<TemaLoja>,
    substituir: boolean,
  ) {
    const cfg = await garantirConfig(s.tenantId, l);
    const atual = cfg.tema_rascunho_json
      ? lerTema(cfg.tema_rascunho_json)
      : lerTema(cfg.tema_json);
    const { tema, ajustes } = substituir
      ? normalizarTema(patch)
      : mesclarTema(atual, patch);
    // imagens só da própria loja (fotos de produto ou enviadas pelo lojista)
    const ids = [tema.logo, ...tema.banners.map((b) => b.imagem)].filter(
      (x): x is string => !!x,
    );
    if (ids.length) {
      const ok = await a.emTenant(s.tenantId, async (tx) => {
        const f = await tx
          .selectFrom("produto_foto")
          .select("id")
          .where("tenant_id", "=", s.tenantId)
          .where("id", "in", ids)
          .where("apagado_em", "is", null)
          .execute();
        const g = await tx
          .selectFrom("loja_online_imagem")
          .select("id")
          .where("tenant_id", "=", s.tenantId)
          .where("id", "in", ids)
          .where("apagado_em", "is", null)
          .execute();
        return new Set([...f, ...g].map((x) => x.id));
      });
      if (tema.logo && !ok.has(tema.logo)) tema.logo = null;
      for (const b of tema.banners)
        if (b.imagem && !ok.has(b.imagem)) b.imagem = null;
    }
    await a.emTenant(s.tenantId, (tx) =>
      tx
        .updateTable("loja_online")
        .set({
          tema_rascunho_json: JSON.stringify(tema),
          atualizado_em: a.agora(),
        })
        .where("id", "=", cfg.id)
        .execute(),
    );
    return { tema, ajustes };
  }

  rota("PUT", "/v1/loja-online/tema", { tela: "loja_online" }, async (c) => {
    const s = c.get("sessao");
    const bruto = (await c.req.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const e = EntradaTema.extend({ loja_id: z.uuid().optional() }).parse(bruto);
    const l = lojaDe(s, e.loja_id);
    const { loja_id: _x, ...tema } = e;
    return c.json(await salvarRascunho(s, l, tema as Partial<TemaLoja>, true));
  });

  rota(
    "POST",
    "/v1/loja-online/tema/publicar",
    { tela: "loja_online" },
    async (c) => {
      const s = c.get("sessao");
      const e = await corpo(c, z.object({ loja_id: z.uuid().optional() }));
      const l = lojaDe(s, e.loja_id);
      const cfg = await garantirConfig(s.tenantId, l);
      const tema =
        cfg.tema_rascunho_json ??
        cfg.tema_json ??
        JSON.stringify(lerTema(null));
      await a.emTenant(s.tenantId, async (tx) => {
        await tx
          .updateTable("loja_online")
          .set({
            tema_json: tema,
            tema_rascunho_json: null,
            atualizado_em: a.agora(),
          })
          .where("id", "=", cfg.id)
          .execute();
        await tx
          .insertInto("loja_online_tema_hist")
          .values({
            id: uuidv7(),
            tenant_id: s.tenantId,
            loja_online_id: cfg.id,
            tema_json: tema,
            usuario_id: s.usuarioId,
            momento: a.agora(),
            ...a.controle(),
          })
          .execute();
        await auditar(a, tx, {
          tenantId: s.tenantId,
          usuarioId: s.usuarioId,
          lojaId: l,
          tela: "loja_online",
          acao: "publicar_aparencia",
          entidade: "loja_online",
          entidadeId: cfg.id,
        });
      });
      return c.json(await visaoPainel(s.tenantId, l));
    },
  );

  rota(
    "POST",
    "/v1/loja-online/tema/descartar",
    { tela: "loja_online" },
    async (c) => {
      const s = c.get("sessao");
      const e = await corpo(c, z.object({ loja_id: z.uuid().optional() }));
      const l = lojaDe(s, e.loja_id);
      const cfg = await garantirConfig(s.tenantId, l);
      await a.emTenant(s.tenantId, (tx) =>
        tx
          .updateTable("loja_online")
          .set({ tema_rascunho_json: null, atualizado_em: a.agora() })
          .where("id", "=", cfg.id)
          .execute(),
      );
      return c.json(await visaoPainel(s.tenantId, l));
    },
  );

  rota(
    "GET",
    "/v1/loja-online/tema/historico",
    { tela: "loja_online" },
    async (c) => {
      const s = c.get("sessao");
      const l = lojaDe(s, c.req.query("loja"));
      const cfg = await garantirConfig(s.tenantId, l);
      const r = await a.emTenant(s.tenantId, (tx) =>
        tx
          .selectFrom("loja_online_tema_hist as h")
          .leftJoin("usuario as u", "u.id", "h.usuario_id")
          .select(["h.id", "h.momento", "h.tema_json", "u.nome as usuario"])
          .where("h.tenant_id", "=", s.tenantId)
          .where("h.loja_online_id", "=", cfg.id)
          .orderBy("h.momento", "desc")
          .orderBy("h.id", "desc")
          .limit(30)
          .execute(),
      );
      return c.json(
        r.map((x) => ({
          id: x.id,
          momento: x.momento,
          usuario: x.usuario,
          tema: lerTema(x.tema_json),
        })),
      );
    },
  );

  /** Voltar uma versão publicada para o rascunho (o lojista confere na prévia e publica). */
  rota(
    "POST",
    "/v1/loja-online/tema/historico/:id/voltar",
    { tela: "loja_online" },
    async (c) => {
      const s = c.get("sessao");
      const id = idDaRota(c);
      const e = await corpo(c, z.object({ loja_id: z.uuid().optional() }));
      const l = lojaDe(s, e.loja_id);
      const cfg = await garantirConfig(s.tenantId, l);
      const h = await a.emTenant(s.tenantId, (tx) =>
        tx
          .selectFrom("loja_online_tema_hist")
          .select("tema_json")
          .where("tenant_id", "=", s.tenantId)
          .where("id", "=", id)
          .where("loja_online_id", "=", cfg.id)
          .executeTakeFirst(),
      );
      if (!h) throw naoEncontrado("Versão");
      await a.emTenant(s.tenantId, (tx) =>
        tx
          .updateTable("loja_online")
          .set({ tema_rascunho_json: h.tema_json, atualizado_em: a.agora() })
          .where("id", "=", cfg.id)
          .execute(),
      );
      return c.json(await visaoPainel(s.tenantId, l));
    },
  );

  /** Imagem para logo ou banner (JPEG/PNG/WebP reduzido no aparelho). Fica no mesmo endereço público das fotos. */
  rota(
    "POST",
    "/v1/loja-online/imagens",
    { tela: "loja_online" },
    async (c) => {
      const s = c.get("sessao");
      const e = await corpo(
        c,
        z.object({
          imagem: z
            .string()
            .regex(
              /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/,
              "Envie uma imagem JPEG, PNG ou WebP.",
            )
            .max(900_000, "Imagem grande demais (até ~650 KB)."),
        }),
      );
      const id = uuidv7();
      await a.emTenant(s.tenantId, (tx) =>
        tx
          .insertInto("loja_online_imagem")
          .values({
            id,
            tenant_id: s.tenantId,
            imagem: e.imagem,
            momento: a.agora(),
            ...a.controle(),
          })
          .execute(),
      );
      return c.json({ id, url: `/v1/publico/fotos/${s.tenantId}/${id}` }, 201);
    },
  );

  /** IA da aparência: o lojista pede em português; a IA devolve só um pedaço do tema (cores, fonte, textos, banners, seções). */
  rota(
    "POST",
    "/v1/loja-online/tema/ia",
    { tela: "loja_online" },
    async (c) => {
      const s = c.get("sessao");
      const e = await corpo(
        c,
        z.object({
          loja_id: z.uuid().optional(),
          pedido: z.string().trim().min(3, "Diga o que quer mudar.").max(800),
        }),
      );
      const l = lojaDe(s, e.loja_id);
      const modelo = await d.modeloDa(s.tenantId);
      if (!modelo)
        throw new ErroApi(
          503,
          "sem_ia",
          "A IA ainda não está ligada neste servidor.",
        );
      const cfg = await garantirConfig(s.tenantId, l);
      const atual = cfg.tema_rascunho_json
        ? lerTema(cfg.tema_rascunho_json)
        : lerTema(cfg.tema_json);
      const cat = await catalogo(s.tenantId, l, true);
      const fotos = cat.itens
        .filter((i) => i.foto)
        .slice(0, 30)
        .map((i) => `${i.foto} = ${i.nome}`);
      const cats = cat.categorias.map((x) => `${x.id} = ${x.nome}`);
      const sistema =
        "Você ajusta a aparência de uma loja online num modelo fechado. Responda SOMENTE com um objeto JSON (sem texto fora dele) com as chaves que mudam:\n" +
        '{"cores":{"primaria":"#rrggbb","fundo":"#rrggbb","texto":"#rrggbb","destaque":"#rrggbb"},"fonte":"Inter|Poppins|Montserrat|Lora|Playfair Display|Nunito|Raleway|Merriweather|DM Sans|Space Grotesk",' +
        '"banners":[{"titulo":"","texto":"","imagem":"id de foto ou null","botao":"","destino":"id de categoria ou null"}],"secoes":[{"tipo":"banners|destaques|categorias|mais_vendidos|promocoes|sobre|contato","visivel":true}],' +
        '"textos":{"titulo":"","subtitulo":"","rodape":""},"cantos":"arredondado|reto","resposta":"uma frase dizendo o que mudou"}\n' +
        "Regras: mande SÓ as chaves que o lojista pediu para mudar (o resto fica como está); no máximo 3 banners; o texto precisa ler bem sobre o fundo; use só ids de foto e de categoria da lista; não invente preço, promoção ou dado da loja que o lojista não disse; português do Brasil, sem emojis.";
      const usuario = [
        `Pedido do lojista: ${e.pedido}`,
        `Tema atual: ${JSON.stringify(atual)}`,
        `Fotos disponíveis (id = produto): ${fotos.join("; ") || "nenhuma"}`,
        `Categorias (id = nome): ${cats.join("; ") || "nenhuma"}`,
      ].join("\n");
      let texto = "";
      for await (const p of modelo.responder([
        { role: "system", content: sistema },
        { role: "user", content: usuario },
      ]))
        if (typeof p === "string") texto += p;
      const ini = texto.indexOf("{");
      const fim = texto.lastIndexOf("}");
      let patch: Partial<TemaLoja> & { resposta?: string } = {};
      try {
        patch = JSON.parse(texto.slice(ini, fim + 1)) as typeof patch;
      } catch {
        throw new ErroApi(
          422,
          "ia_sem_json",
          'A IA não conseguiu montar a mudança. Tente dizer de outro jeito (ex.: "fundo creme e botões verdes").',
        );
      }
      const { resposta, ...tema } = patch;
      // a IA não apaga o que o lojista não pediu: texto vazio (ou título nulo) = não mexe
      if (tema.textos) {
        const t = tema.textos as Record<string, unknown>;
        for (const k of Object.keys(t)) if (t[k] === "" || (k === "titulo" && t[k] === null)) delete t[k];
      }
      const r = await salvarRascunho(s, l, tema, false);
      return c.json({
        ...r,
        resposta:
          typeof resposta === "string"
            ? resposta.slice(0, 300)
            : "Pronto, mudei a prévia. Confira e publique.",
      });
    },
  );

  /** Prévia: o mesmo que o site mostra, com o rascunho do tema (só para o lojista). */
  rota("GET", "/v1/loja-online/previa", { tela: "loja_online" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const cfg = await garantirConfig(s.tenantId, l);
    return c.json(await vitrineDe(s.tenantId, l, cfg, true));
  });

  // ---------------- produtos à venda online (em lote) ----------------
  rota(
    "POST",
    "/v1/loja-online/produtos",
    { tela: "loja_online" },
    async (c) => {
      const s = c.get("sessao");
      const e = await corpo(
        c,
        z.object({
          ids: z.array(z.uuid()).min(1).max(500),
          online: z.boolean(),
          destaque: z.boolean().optional(),
        }),
      );
      const n = await a.emTenant(s.tenantId, async (tx) => {
        // grade: marcar um tamanho marca a grade toda (o site mostra o produto com as opções)
        const grupos = (
          await tx
            .selectFrom("produto")
            .select("grupo_grade")
            .where("tenant_id", "=", s.tenantId)
            .where("id", "in", e.ids)
            .where("grupo_grade", "is not", null)
            .execute()
        ).map((x) => x.grupo_grade!);
        let q = tx
          .updateTable("produto")
          .set({
            online: e.online ? 1 : 0,
            ...(e.destaque !== undefined
              ? { destaque_online: e.destaque ? 1 : 0 }
              : {}),
            atualizado_em: a.agora(),
          })
          .where("tenant_id", "=", s.tenantId)
          .where("apagado_em", "is", null);
        q = grupos.length
          ? q.where((w) =>
              w.or([w("id", "in", e.ids), w("grupo_grade", "in", grupos)]),
            )
          : q.where("id", "in", e.ids);
        const r = await q.executeTakeFirst();
        await auditar(a, tx, {
          tenantId: s.tenantId,
          usuarioId: s.usuarioId,
          tela: "loja_online",
          acao: e.online ? "vender_online" : "tirar_do_site",
          entidade: "produto",
          entidadeId: null,
          depois: { ids: e.ids },
        });
        return Number(r.numUpdatedRows);
      });
      esquecerCatalogo(s.tenantId);
      return c.json({ alterados: n });
    },
  );

  rota(
    "GET",
    "/v1/loja-online/produtos",
    { tela: "loja_online" },
    async (c) => {
      const s = c.get("sessao");
      const l = lojaDe(s, c.req.query("loja"));
      const r = await a.emTenant(s.tenantId, async (tx) => {
        const ps = await tx
          .selectFrom("produto as p")
          .leftJoin("categoria as c", "c.id", "p.categoria_id")
          .leftJoin("produto_foto as f", (j) =>
            j.onRef("f.produto_id", "=", "p.id").on("f.apagado_em", "is", null),
          )
          .select([
            "p.id",
            "p.descricao",
            "p.preco",
            "p.online",
            "p.destaque_online",
            "p.grupo_grade",
            "p.cor",
            "p.tamanho",
            "p.controla_estoque",
            "c.nome as categoria",
            "f.id as foto",
          ])
          .where("p.tenant_id", "=", s.tenantId)
          .where("p.ativo", "=", 1)
          .where("p.por_peso", "=", 0)
          .where("p.tipo", "!=", "servico")
          .where("p.apagado_em", "is", null)
          .where("p.codigo", "not in", ["TAXA-ENTREGA", "TAXA-SERVICO"])
          .orderBy("p.descricao")
          .limit(3000)
          .execute();
        const sd = await saldos(
          tx,
          s.tenantId,
          l,
          ps.map((p) => p.id),
        );
        return ps.map((p) => ({
          ...p,
          online: p.online === 1,
          destaque_online: p.destaque_online === 1,
          saldo: p.controla_estoque === 1 ? (sd.get(p.id) ?? 0) : null,
        }));
      });
      return c.json(r);
    },
  );

  // ================= site público =================
  async function vitrineDe(
    tenantId: string,
    loja: string,
    cfg: LinhaConfig,
    previa: boolean,
  ) {
    const cat = await catalogo(tenantId, loja, previa);
    const pg = await d.pagamentos.pagamentoDaLoja(tenantId, loja);
    const emp = await a.emTenant(tenantId, (tx) =>
      empresaDa(tx, tenantId, loja),
    );
    const link =
      cfg.modo === "cardapio"
        ? await a.semTenant((tx) =>
            tx
              .selectFrom("delivery_link")
              .select("token")
              .where("tenant_id", "=", tenantId)
              .where("loja_id", "=", loja)
              .where("ativo", "=", 1)
              .executeTakeFirst(),
          )
        : null;
    const frete = freteDe(cfg);
    const maisVendidos = [...cat.itens]
      .filter((i) => i.vendidos > 0 && i.disponivel)
      .sort((x, y) => y.vendidos - x.vendidos)
      .slice(0, 8)
      .map((i) => i.id);
    return {
      tenant: tenantId,
      apelido: cfg.apelido,
      endereco: urlDa(cfg.apelido),
      modo: cfg.modo,
      cardapio_token: link?.token ?? null,
      tema:
        previa && cfg.tema_rascunho_json
          ? lerTema(cfg.tema_rascunho_json)
          : lerTema(cfg.tema_json),
      loja: {
        nome: emp.nome,
        razao_social: emp.razao_social,
        cnpj: emp.cnpj,
        endereco: emp.endereco,
        telefone: emp.telefone,
        whatsapp:
          cfg.whatsapp ??
          (soDigitos(emp.telefone).length >= 10
            ? soDigitos(emp.telefone)
            : null),
      },
      sobre: cfg.sobre,
      politica_troca: cfg.politica_troca ?? POLITICA_PADRAO,
      frete: {
        retirada: frete.retirada,
        retirada_info: cfg.retirada_info,
        entrega_propria: frete.entrega_propria,
        envio: frete.tabela.length > 0,
        gratis_acima: frete.gratis_acima,
      },
      pedido_minimo: cfg.pedido_minimo,
      pagamento: {
        online: pg.online || d.pixSimulado,
        pix: pg.online || d.pixSimulado,
        cartao: pg.cartao,
        public_key: pg.public_key,
        na_entrega: !pg.online,
      },
      categorias: cat.categorias,
      produtos: cat.itens.map(({ vendidos: _v, ...i }) => i),
      mais_vendidos: maisVendidos,
    };
  }

  rota("GET", "/v1/vitrine", { publica: true }, async (c) => {
    limitar(
      `v:${ipDe(c)}`,
      240,
      60_000,
      "Muitas visitas seguidas. Espere um minuto.",
    );
    const lj = await lojaPublica(c);
    await expirarPedidos(lj.tenantId).catch(() => null);
    return c.json(await vitrineDe(lj.tenantId, lj.loja, lj.cfg, false));
  });

  // ---------------- entrar com código (sem senha) ----------------
  const contatoDe = (
    bruto: string,
  ): { contato: string; canal: "email" | "whatsapp" } | null => {
    const t = bruto.trim().toLowerCase();
    if (emailValido(t)) return { contato: t, canal: "email" };
    const f = soDigitos(t).replace(/^55(?=\d{10,11}$)/, "");
    if (f.length === 10 || f.length === 11)
      return { contato: f, canal: "whatsapp" };
    return null;
  };

  async function clienteDoContato(
    tx: Tx,
    tenantId: string,
    contato: string,
    canal: "email" | "whatsapp",
  ) {
    if (canal === "email")
      return tx
        .selectFrom("cliente")
        .select([
          "id",
          "nome",
          "documento",
          "telefone",
          "email",
          "endereco_json",
        ])
        .where("tenant_id", "=", tenantId)
        .where(sql`lower(email)`, "=", contato)
        .where("apagado_em", "is", null)
        .executeTakeFirst();
    return tx
      .selectFrom("cliente")
      .select(["id", "nome", "documento", "telefone", "email", "endereco_json"])
      .where("tenant_id", "=", tenantId)
      .where("telefone", "like", `%${contato.slice(-8)}`)
      .where("apagado_em", "is", null)
      .executeTakeFirst();
  }

  rota("POST", "/v1/vitrine/acesso", { publica: true }, async (c) => {
    const lj = await lojaPublica(c);
    const e = await corpo(
      c,
      z.object({ contato: z.string().trim().min(5).max(120) }),
    );
    const ct = contatoDe(e.contato);
    if (!ct)
      throw new ErroApi(
        422,
        "contato_invalido",
        "Informe um e-mail ou um WhatsApp com DDD.",
      );
    limitar(
      `acesso:${ipDe(c)}`,
      10,
      15 * 60_000,
      "Muitos códigos pedidos. Espere alguns minutos.",
    );
    limitar(
      `acesso:${lj.tenantId}:${ct.contato}`,
      4,
      15 * 60_000,
      "Já mandamos códigos para este contato. Espere alguns minutos.",
    );
    const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const nomeLoja = (
      await a.emTenant(lj.tenantId, (tx) => empresaDa(tx, lj.tenantId, lj.loja))
    ).nome;
    let enviado = false;
    if (ct.canal === "email" && correio) {
      enviado = await correio
        .enviar({
          para: ct.contato,
          loja: nomeLoja,
          assunto: `Seu código de acesso: ${codigo}`,
          titulo: `Seu código: ${codigo}`,
          linhas: [
            `Use o código ${codigo} para entrar na loja ${nomeLoja}.`,
            "Ele vale por 10 minutos. Se não foi você, ignore este e-mail.",
          ],
        })
        .then(() => true)
        .catch(() => false);
    }
    if (ct.canal === "whatsapp") {
      const cli = await a.emTenant(lj.tenantId, (tx) =>
        clienteDoContato(tx, lj.tenantId, ct.contato, "whatsapp"),
      );
      enviado = await whatsapp
        .avisar(
          lj.tenantId,
          cli?.id ?? null,
          ct.contato,
          `${nomeLoja}: seu código de acesso é ${codigo}. Vale por 10 minutos.`,
        )
        .catch(() => false);
    }
    if (!enviado && !d.pixSimulado)
      throw new ErroApi(
        422,
        "sem_envio",
        ct.canal === "whatsapp"
          ? "Não conseguimos mandar o código pelo WhatsApp agora. Tente com o seu e-mail."
          : "Não conseguimos mandar o e-mail agora. Tente de novo em instantes.",
      );
    await a.emTenant(lj.tenantId, (tx) =>
      tx
        .insertInto("cliente_acesso")
        .values({
          id: uuidv7(),
          tenant_id: lj.tenantId,
          contato: ct.contato,
          canal: ct.canal,
          codigo_hash: hashCodigo(lj.tenantId, ct.contato, codigo),
          expira_em: a.agora() + 10 * 60_000,
          tentativas: 0,
          usado_em: null,
          criado_em: a.agora(),
        })
        .execute(),
    );
    // só em teste (sem envio de verdade): devolve o código para o teste automático
    return c.json({
      canal: ct.canal,
      enviado,
      ...(d.pixSimulado && !enviado ? { codigo_teste: codigo } : {}),
    });
  });

  rota("POST", "/v1/vitrine/acesso/confirmar", { publica: true }, async (c) => {
    const lj = await lojaPublica(c);
    const e = await corpo(
      c,
      z.object({
        contato: z.string().trim().min(5).max(120),
        codigo: z
          .string()
          .trim()
          .regex(/^\d{6}$/, "O código tem 6 números."),
      }),
    );
    const ct = contatoDe(e.contato);
    if (!ct)
      throw new ErroApi(
        422,
        "contato_invalido",
        "Informe um e-mail ou um WhatsApp com DDD.",
      );
    limitar(
      `conf:${ipDe(c)}`,
      30,
      15 * 60_000,
      "Muitas tentativas. Espere alguns minutos.",
    );
    const r = await a.emTenant(lj.tenantId, async (tx) => {
      const ac = await tx
        .selectFrom("cliente_acesso")
        .selectAll()
        .where("tenant_id", "=", lj.tenantId)
        .where("contato", "=", ct.contato)
        .where("usado_em", "is", null)
        .where("expira_em", ">", a.agora())
        .orderBy("criado_em", "desc")
        .executeTakeFirst();
      if (!ac)
        throw new ErroApi(
          422,
          "codigo_vencido",
          "Código vencido ou não pedido. Peça um novo.",
        );
      if (ac.tentativas >= 5)
        throw new ErroApi(
          429,
          "muitas_tentativas",
          "Muitas tentativas com este código. Peça um novo.",
        );
      const certo = Buffer.from(hashCodigo(lj.tenantId, ct.contato, e.codigo));
      const guardado = Buffer.from(ac.codigo_hash);
      if (
        certo.length !== guardado.length ||
        !timingSafeEqual(certo, guardado)
      ) {
        await tx
          .updateTable("cliente_acesso")
          .set({ tentativas: ac.tentativas + 1 })
          .where("id", "=", ac.id)
          .execute();
        throw new ErroApi(
          422,
          "codigo_errado",
          `Código errado. ${4 - ac.tentativas > 0 ? `Restam ${4 - ac.tentativas} tentativas.` : "Peça um novo."}`,
        );
      }
      await tx
        .updateTable("cliente_acesso")
        .set({ usado_em: a.agora() })
        .where("id", "=", ac.id)
        .execute();
      return clienteDoContato(tx, lj.tenantId, ct.contato, ct.canal);
    });
    const token = assinar({
      t: lj.tenantId,
      c: ct.contato,
      cl: r?.id ?? null,
      e: a.agora() + 30 * DIA,
    });
    return c.json({
      token,
      cliente: r ? publicoCliente(r) : null,
      contato: ct.contato,
      canal: ct.canal,
    });
  });

  type LinhaCliente = {
    id: string;
    nome: string;
    documento: string | null;
    telefone: string | null;
    email: string | null;
    endereco_json: string | null;
  };
  const publicoCliente = (r: LinhaCliente) => {
    const ej = r.endereco_json
      ? (JSON.parse(r.endereco_json) as Record<string, string | null>)
      : null;
    return {
      nome: r.nome,
      documento: r.documento,
      telefone: r.telefone,
      email: r.email,
      endereco: ej
        ? {
            cep: ej.cep ?? "",
            logradouro: ej.logradouro ?? "",
            numero: ej.numero ?? "",
            complemento: ej.complemento ?? null,
            bairro: ej.bairro ?? "",
            cidade: ej.municipio ?? ej.cidade ?? "",
            uf: ej.uf ?? "",
          }
        : null,
    };
  };

  async function sessaoCliente(c: Context<Env>, tenantId: string) {
    const x = lerSessao(c.req.header("x-cliente"), tenantId);
    if (!x)
      throw new ErroApi(
        401,
        "entrar",
        "Entre com o seu e-mail ou WhatsApp para continuar.",
      );
    const cli = await a.emTenant(tenantId, async (tx) => {
      if (x.cl) {
        const r = await tx
          .selectFrom("cliente")
          .select([
            "id",
            "nome",
            "documento",
            "telefone",
            "email",
            "endereco_json",
          ])
          .where("tenant_id", "=", tenantId)
          .where("id", "=", x.cl)
          .where("apagado_em", "is", null)
          .executeTakeFirst();
        if (r) return r;
      }
      return clienteDoContato(
        tx,
        tenantId,
        x.c,
        emailValido(x.c) ? "email" : "whatsapp",
      );
    });
    return { s: x, cliente: cli ?? null };
  }

  rota("GET", "/v1/vitrine/eu", { publica: true }, async (c) => {
    const lj = await lojaPublica(c);
    const { s, cliente } = await sessaoCliente(c, lj.tenantId);
    const pedidos = cliente
      ? await a.emTenant(lj.tenantId, async (tx) => {
          const ps = await tx
            .selectFrom("pedido")
            .select([
              "id",
              "numero",
              "status",
              "total",
              "taxa_entrega",
              "momento",
              "token_publico",
              "frete_tipo",
              "desistencia_em",
              "pagamento_json",
            ])
            .where("tenant_id", "=", lj.tenantId)
            .where("cliente_id", "=", cliente.id)
            .where("via", "=", "online")
            .where("apagado_em", "is", null)
            .orderBy("momento", "desc")
            .limit(50)
            .execute();
          const pagos = new Set(
            ps.length
              ? (
                  await tx
                    .selectFrom("cobranca")
                    .select("origem_id")
                    .where("tenant_id", "=", lj.tenantId)
                    .where("origem_tipo", "=", "pedido")
                    .where(
                      "origem_id",
                      "in",
                      ps.map((p) => p.id),
                    )
                    .where("status", "=", "pago")
                    .execute()
                ).map((x) => x.origem_id)
              : [],
          );
          return ps.map((p) => ({
            numero: p.numero,
            total: p.total + p.taxa_entrega,
            momento: p.momento,
            token: p.token_publico,
            etapa: etapaOnline({
              status: p.status,
              pago: pagos.has(p.id),
              pagamento_online: formaPedido(p.pagamento_json) === "online",
              frete_tipo: p.frete_tipo,
              desistencia_em: p.desistencia_em,
            }),
          }));
        })
      : [];
    return c.json({
      contato: s.c,
      cliente: cliente ? publicoCliente(cliente) : null,
      pedidos,
    });
  });

  /** Cadastro básico do cliente da loja (cria ou atualiza o cliente do lojista). */
  rota("PUT", "/v1/vitrine/eu", { publica: true }, async (c) => {
    const lj = await lojaPublica(c);
    const { s, cliente } = await sessaoCliente(c, lj.tenantId);
    const e = await corpo(
      c,
      z.object({
        nome: z.string().trim().min(3, "Informe o nome completo.").max(80),
        documento: z.string().trim().max(18).nullable().optional(),
        telefone: z.string().trim().max(20).nullable().optional(),
        email: z.string().trim().max(120).nullable().optional(),
        endereco: Endereco.nullable().optional(),
        aceite_privacidade: z.literal(
          true,
          "Para comprar, aceite a política de privacidade da loja.",
        ),
      }),
    );
    const doc = soDigitos(e.documento);
    if (doc && doc.length !== 11 && doc.length !== 14)
      throw new ErroApi(
        422,
        "documento",
        "CPF com 11 números (ou CNPJ com 14).",
      );
    const email = emailValido(s.c)
      ? s.c
      : e.email?.trim().toLowerCase() || null;
    if (email && !emailValido(email))
      throw new ErroApi(422, "email", "E-mail inválido.");
    const telefone = emailValido(s.c) ? soDigitos(e.telefone) || null : s.c;
    if (!telefone || telefone.length < 10)
      throw new ErroApi(
        422,
        "telefone",
        "Informe um WhatsApp com DDD para a loja falar com você sobre o pedido.",
      );
    const endereco_json = e.endereco
      ? JSON.stringify({
          cep: soDigitos(e.endereco.cep),
          logradouro: e.endereco.logradouro,
          numero: e.endereco.numero,
          complemento: e.endereco.complemento ?? null,
          bairro: e.endereco.bairro,
          municipio: e.endereco.cidade,
          uf: e.endereco.uf,
        })
      : (cliente?.endereco_json ?? null);
    const id = await a.emTenant(lj.tenantId, async (tx) => {
      const v = {
        nome: e.nome,
        documento: doc || cliente?.documento || null,
        telefone,
        email,
        endereco_json,
        busca: textoBusca(e.nome, doc, telefone, email),
        atualizado_em: a.agora(),
      };
      if (cliente) {
        await tx
          .updateTable("cliente")
          .set(v)
          .where("tenant_id", "=", lj.tenantId)
          .where("id", "=", cliente.id)
          .execute();
        return cliente.id;
      }
      const novo = uuidv7();
      await tx
        .insertInto("cliente")
        .values({
          id: novo,
          tenant_id: lj.tenantId,
          ...v,
          limite_credito: 0,
          bloqueado: 0,
          observacao:
            "Cadastro pela loja online (aceitou a política de privacidade)",
          ativo: 1,
          ...a.controle(),
        })
        .execute();
      return novo;
    });
    const token = assinar({ ...s, cl: id });
    const r = await a.emTenant(lj.tenantId, (tx) =>
      tx
        .selectFrom("cliente")
        .select([
          "id",
          "nome",
          "documento",
          "telefone",
          "email",
          "endereco_json",
        ])
        .where("id", "=", id)
        .executeTakeFirstOrThrow(),
    );
    return c.json({ token, cliente: publicoCliente(r) });
  });

  // ---------------- frete e pedido ----------------
  const ItensCarrinho = z
    .array(
      z.object({
        produto_id: z.uuid(),
        quantidade: z.number().int().min(1, "Quantidade mínima 1.").max(999),
      }),
    )
    .min(1, "O carrinho está vazio.")
    .max(60);

  /** Confere o carrinho com o catálogo de agora (preço do servidor, nunca do navegador). */
  async function conferirCarrinho(
    tenantId: string,
    loja: string,
    itens: z.infer<typeof ItensCarrinho>,
  ) {
    const cat = await catalogo(tenantId, loja, true);
    const porId = new Map<
      string,
      { nome: string; preco: number; disponivel: boolean }
    >();
    for (const i of cat.itens) {
      if (i.variacoes.length)
        for (const v of i.variacoes)
          porId.set(v.id, {
            nome: `${i.nome}${[v.cor, v.tamanho].filter(Boolean).length ? ` (${[v.cor, v.tamanho].filter(Boolean).join(" ")})` : ""}`,
            preco: v.preco,
            disponivel: v.disponivel,
          });
      else if (!i.veiculo)
        porId.set(i.id, {
          nome: i.nome,
          preco: i.preco,
          disponivel: i.disponivel,
        });
    }
    // veículo não vai para o carrinho: a compra é combinada com a loja (proposta, financiamento, documentação)
    const veiculos = new Set(cat.itens.filter((i) => i.veiculo).map((i) => i.id));
    if (itens.some((i) => veiculos.has(i.produto_id)))
      throw new ErroApi(422, "veiculo_online", "Veículo se compra falando com a loja: use o botão de interesse na página do veículo.");
    let subtotal = 0;
    const linhas = itens.map((i) => {
      const p = porId.get(i.produto_id);
      if (!p)
        throw new ErroApi(
          422,
          "produto_fora",
          "Um produto do carrinho saiu da loja. Atualize o carrinho.",
        );
      subtotal += p.preco * i.quantidade;
      return { ...i, ...p };
    });
    return { linhas, subtotal };
  }

  const EntradaFrete = z.object({
    itens: ItensCarrinho,
    endereco: Endereco.nullable().optional(),
  });
  async function opcoesDe(
    lj: Awaited<ReturnType<typeof lojaPublica>>,
    e: z.infer<typeof EntradaFrete>,
  ) {
    const { subtotal } = await conferirCarrinho(lj.tenantId, lj.loja, e.itens);
    const cfg = freteDe(lj.cfg);
    const propria =
      cfg.entrega_propria && e.endereco
        ? await d.taxaEntregaPropria(lj.tenantId, lj.loja, {
            cep: e.endereco.cep,
            endereco: `${e.endereco.logradouro}, ${e.endereco.numero}`,
            cidade: e.endereco.cidade,
            uf: e.endereco.uf,
            bairro: e.endereco.bairro,
          })
        : null;
    const todas = opcoesFrete(
      cfg,
      subtotal,
      { cep: e.endereco?.cep ?? null, uf: e.endereco?.uf ?? null },
      propria,
    );
    return {
      subtotal,
      opcoes: e.endereco ? todas : todas.filter((o) => o.tipo === "retirada"),
    };
  }

  /**
   * Carrinho do cliente identificado (spec 99 §6.1): a vitrine guarda aqui o que ele pôs no carrinho; se não comprar, a
   * régua "carrinho esquecido" avisa (se a loja ligou). Sem cliente identificado não guarda nada.
   */
  rota("POST", "/v1/vitrine/carrinho", { publica: true }, async (c) => {
    const lj = await lojaPublica(c);
    const sc = await sessaoCliente(c, lj.tenantId).catch(() => null);
    if (!sc?.cliente) return c.body(null, 204);
    const cliente = sc.cliente;
    const e = await corpo(c, z.object({ itens: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1).max(999) })).max(100) }));
    await a.emTenant(lj.tenantId, async (tx) => {
      const ja = await tx.selectFrom("vitrine_carrinho").select(["id"]).where("tenant_id", "=", lj.tenantId).where("loja_id", "=", lj.loja).where("cliente_id", "=", cliente.id).executeTakeFirst();
      const dados = { itens_json: JSON.stringify(e.itens), atualizado: a.agora(), etapa: 0, fechado: e.itens.length ? 0 : 1 };
      if (ja) await tx.updateTable("vitrine_carrinho").set({ ...dados, ...a.controle() } as never).where("id", "=", ja.id).execute();
      else await tx.insertInto("vitrine_carrinho").values({ id: uuidv7(), tenant_id: lj.tenantId, loja_id: lj.loja, cliente_id: cliente.id, ...dados, ...a.controle() }).execute();
    });
    return c.body(null, 204);
  });

  rota("POST", "/v1/vitrine/frete", { publica: true }, async (c) => {
    const lj = await lojaPublica(c);
    limitar(
      `frete:${ipDe(c)}`,
      60,
      60_000,
      "Muitas consultas de frete. Espere um minuto.",
    );
    return c.json(await opcoesDe(lj, await corpo(c, EntradaFrete)));
  });

  const formaPedido = (j: string | null) =>
    j ? ((JSON.parse(j) as { forma?: string }).forma ?? null) : null;

  rota("POST", "/v1/vitrine/pedidos", { publica: true }, async (c) => {
    const lj = await lojaPublica(c);
    const { cliente } = await sessaoCliente(c, lj.tenantId);
    if (!cliente)
      throw new ErroApi(
        422,
        "cadastro",
        "Complete o seu cadastro (nome e WhatsApp) para fechar o pedido.",
      );
    limitar(
      `pedido:${ipDe(c)}`,
      20,
      10 * 60_000,
      "Muitos pedidos seguidos. Espere alguns minutos ou fale com a loja.",
    );
    const e = await corpo(
      c,
      z.object({
        itens: ItensCarrinho,
        frete: z.enum(["retirada", "entrega_propria", "tabela"]),
        endereco: Endereco.nullable().optional(),
        pagamento: z.enum(["online", "na_entrega"]),
        observacao: z.string().trim().max(300).optional(),
      }),
    );
    if (e.frete !== "retirada" && !e.endereco)
      throw new ErroApi(422, "endereco", "Informe o endereço da entrega.");
    const pg = await d.pagamentos.pagamentoDaLoja(lj.tenantId, lj.loja);
    const online = pg.online || d.pixSimulado;
    if (e.pagamento === "online" && !online)
      throw new ErroApi(
        422,
        "sem_pagamento_online",
        "Esta loja ainda não recebe pelo site. Escolha pagar na entrega ou na retirada.",
      );
    if (e.pagamento === "na_entrega" && online)
      throw new ErroApi(
        422,
        "pague_online",
        "Nesta loja o pagamento é pelo site (Pix ou cartão).",
      );
    const { opcoes, subtotal } = await opcoesDe(lj, {
      itens: e.itens,
      endereco: e.endereco ?? null,
    });
    const op = opcoes.find((o) => o.tipo === e.frete);
    if (!op)
      throw new ErroApi(
        422,
        "frete_indisponivel",
        e.frete === "retirada"
          ? "Esta loja não tem retirada."
          : "Não entregamos nesse endereço. Confira o CEP ou escolha outra forma.",
      );
    if (lj.cfg.pedido_minimo && subtotal < lj.cfg.pedido_minimo)
      throw new ErroApi(
        422,
        "pedido_minimo",
        `O pedido mínimo é de ${reais(lj.cfg.pedido_minimo)}.`,
      );
    const token = randomBytes(15).toString("base64url");
    const r = await a.emTenant(lj.tenantId, async (tx) => {
      // um pedido por vez nesta loja: o último item não é vendido duas vezes
      await travarSequencia(tx, "loja-online-estoque", lj.tenantId, lj.loja);
      const ids = [...new Set(e.itens.map((i) => i.produto_id))];
      const ps = await tx
        .selectFrom("produto")
        .select(["id", "descricao", "controla_estoque"])
        .where("tenant_id", "=", lj.tenantId)
        .where("id", "in", ids)
        .execute();
      const sd = await saldos(tx, lj.tenantId, lj.loja, ids);
      const rs = await reservas(tx, lj.tenantId, lj.loja);
      const pedidoQ = new Map<string, number>();
      for (const i of e.itens)
        pedidoQ.set(
          i.produto_id,
          (pedidoQ.get(i.produto_id) ?? 0) + i.quantidade * 1000,
        );
      for (const p of ps) {
        if (p.controla_estoque !== 1) continue;
        const livre = (sd.get(p.id) ?? 0) - (rs.get(p.id) ?? 0);
        const quer = pedidoQ.get(p.id) ?? 0;
        if (livre < quer)
          throw new ErroApi(
            409,
            "sem_estoque",
            livre >= 1000
              ? `Só temos ${Math.floor(livre / 1000)} de "${p.descricao}". Ajuste a quantidade.`
              : `"${p.descricao}" acabou de esgotar. Tire do carrinho para continuar.`,
          );
      }
      const dono = await tx
        .selectFrom("usuario")
        .select("id")
        .where("tenant_id", "=", lj.tenantId)
        .where("dono", "=", 1)
        .where("apagado_em", "is", null)
        .executeTakeFirstOrThrow();
      const endereco =
        e.frete === "retirada" ? null : enderecoTexto(e.endereco!);
      const p = await d.criarPedidoCanal(tx, {
        tenantId: lj.tenantId,
        loja: lj.loja,
        usuarioId: dono.id,
        itens: e.itens.map((i) => ({
          produto_id: i.produto_id,
          quantidade: i.quantidade * 1000,
        })),
        entrega: e.frete !== "retirada",
        endereco,
        observacao: ["Loja online", e.observacao].filter(Boolean).join(" · "),
        clienteId: cliente.id,
        taxaEntrega: op.valor,
      });
      await tx
        .updateTable("pedido")
        .set({
          via: "online",
          frete_tipo: op.tipo,
          frete_nome: op.nome,
          frete_prazo: op.prazo_dias,
          transporte:
            op.tipo === "retirada"
              ? "retira"
              : op.tipo === "tabela"
                ? "transportadora"
                : "entrega",
          mod_frete: op.tipo === "retirada" ? 9 : 0,
          pagamento_json: JSON.stringify({ forma: e.pagamento }),
          token_publico: token,
          atualizado_em: a.agora(),
        })
        .where("id", "=", p.id)
        .execute();
      // cliente que entregou num endereço novo: guarda como o endereço do cadastro (a próxima compra já vem preenchida)
      if (e.endereco && !cliente.endereco_json)
        await tx
          .updateTable("cliente")
          .set({
            endereco_json: JSON.stringify({
              cep: soDigitos(e.endereco.cep),
              logradouro: e.endereco.logradouro,
              numero: e.endereco.numero,
              complemento: e.endereco.complemento ?? null,
              bairro: e.endereco.bairro,
              municipio: e.endereco.cidade,
              uf: e.endereco.uf,
            }),
            atualizado_em: a.agora(),
          })
          .where("id", "=", cliente.id)
          .execute();
      return { ...p, taxa: op.valor };
    });
    await a.semTenant((tx) =>
      tx
        .insertInto("pedido_indice")
        .values({
          id: uuidv7(),
          token,
          tenant_id: lj.tenantId,
          pedido_id: r.id,
          criado_em: a.agora(),
        })
        .execute(),
    );
    esquecerCatalogo(lj.tenantId);
    // comprou: o carrinho guardado fecha (não manda "esqueceu algo?" depois)
    await a
      .emTenant(lj.tenantId, (tx) =>
        tx.updateTable("vitrine_carrinho").set({ fechado: 1, ...a.controle() } as never).where("tenant_id", "=", lj.tenantId).where("cliente_id", "=", cliente.id).execute(),
      )
      .catch(() => null);
    if (e.pagamento === "na_entrega")
      void avisarCliente(lj.tenantId, r.id, "recebido").catch(() => null);
    return c.json({ numero: r.numero, total: r.total + r.taxa, token }, 201);
  });

  // ---------------- página do pedido (acompanhar, pagar, desistir) ----------------
  async function pedidoDoToken(token: string) {
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) throw naoEncontrado("Pedido");
    const ix = await a.semTenant((tx) =>
      tx
        .selectFrom("pedido_indice")
        .select(["tenant_id", "pedido_id"])
        .where("token", "=", token)
        .executeTakeFirst(),
    );
    if (!ix) throw naoEncontrado("Pedido");
    return ix;
  }

  async function dadosPedido(tenantId: string, pedidoId: string) {
    return a.emTenant(tenantId, async (tx) => {
      const p = await tx
        .selectFrom("pedido")
        .selectAll()
        .where("tenant_id", "=", tenantId)
        .where("id", "=", pedidoId)
        .executeTakeFirstOrThrow();
      const itens = await tx
        .selectFrom("pedido_item")
        .select(["descricao", "quantidade", "preco_unitario", "total"])
        .where("tenant_id", "=", tenantId)
        .where("pedido_id", "=", pedidoId)
        .orderBy("ordem")
        .execute();
      const pago = await tx
        .selectFrom("cobranca")
        .select(["tipo", "pago_em"])
        .where("tenant_id", "=", tenantId)
        .where("origem_tipo", "=", "pedido")
        .where("origem_id", "=", pedidoId)
        .where("status", "=", "pago")
        .executeTakeFirst();
      const pix = await tx
        .selectFrom("cobranca")
        .select(["qr_code", "qr_base64", "modo", "momento"])
        .where("tenant_id", "=", tenantId)
        .where("origem_tipo", "=", "pedido")
        .where("origem_id", "=", pedidoId)
        .where("tipo", "=", "pix")
        .where("status", "=", "pendente")
        .executeTakeFirst();
      const cli = p.cliente_id
        ? await tx
            .selectFrom("cliente")
            .select(["nome", "email", "telefone"])
            .where("id", "=", p.cliente_id)
            .executeTakeFirst()
        : null;
      const emp = await empresaDa(tx, tenantId, p.loja_id);
      const cfg = await configDa(tx, tenantId, p.loja_id);
      return { p, itens, pago, pix, cli, emp, cfg };
    });
  }

  const publicoPedido = (
    x: Awaited<ReturnType<typeof dadosPedido>>,
    pg: { cartao: boolean; public_key: string | null },
  ) => {
    const { p } = x;
    const online = formaPedido(p.pagamento_json) === "online";
    const etapa = etapaOnline({
      status: p.status,
      pago: !!x.pago,
      pagamento_online: online,
      frete_tipo: p.frete_tipo,
      desistencia_em: p.desistencia_em,
    });
    return {
      numero: p.numero,
      loja: {
        nome: x.emp.nome,
        apelido: x.cfg?.apelido ?? null,
        whatsapp:
          x.cfg?.whatsapp ??
          (soDigitos(x.emp.telefone).length >= 10
            ? soDigitos(x.emp.telefone)
            : null),
        retirada_info: x.cfg?.retirada_info ?? null,
        endereco: x.emp.endereco,
      },
      cliente: (x.cli?.nome ?? "").split(" ")[0],
      etapa,
      momento: p.momento,
      itens: x.itens.map((i) => ({
        descricao: i.descricao,
        quantidade: i.quantidade / 1000,
        preco: i.preco_unitario,
        total: i.total,
      })),
      subtotal: p.total,
      frete: {
        tipo: p.frete_tipo,
        nome: p.frete_nome,
        valor: p.taxa_entrega,
        prazo_dias: p.frete_prazo,
      },
      total: p.total + p.taxa_entrega,
      endereco: p.endereco,
      pagamento: {
        online,
        pago: !!x.pago,
        forma: x.pago?.tipo ?? null,
        pix:
          online && !x.pago && x.pix
            ? {
                qr_code: x.pix.qr_code,
                qr_base64: x.pix.qr_base64,
                simulado: x.pix.modo === "simulado",
                vence_em: p.momento + VALIDADE_PIX_MS,
              }
            : null,
        cartao: online && pg.cartao,
        public_key: pg.public_key,
        vence_em: online && !x.pago ? p.momento + VALIDADE_PIX_MS : null,
      },
      rastreio: p.rastreio_codigo
        ? {
            transportadora:
              TRANSPORTADORAS_RASTREIO[p.rastreio_transportadora ?? "outra"]
                ?.nome ?? p.rastreio_transportadora,
            codigo: p.rastreio_codigo,
            link: linkRastreio(p.rastreio_transportadora, p.rastreio_codigo),
          }
        : null,
      enviado_em: p.enviado_em,
      entregue_em: p.entregue_em,
      pode_desistir:
        !p.desistencia_em &&
        p.status === "entregue" &&
        podeDesistir(p.entregue_em, a.agora()),
      desistencia_em: p.desistencia_em,
      politica_troca: x.cfg?.politica_troca ?? POLITICA_PADRAO,
    };
  };

  rota("GET", "/v1/vitrine/pedidos/:token", { publica: true }, async (c) => {
    const ix = await pedidoDoToken(c.req.param("token") ?? "");
    await expirarPedidos(ix.tenant_id).catch(() => null);
    const x = await dadosPedido(ix.tenant_id, ix.pedido_id);
    const pg = await d.pagamentos.pagamentoDaLoja(ix.tenant_id, x.p.loja_id);
    return c.json(publicoPedido(x, pg));
  });

  rota(
    "POST",
    "/v1/vitrine/pedidos/:token/pix",
    { publica: true },
    async (c) => {
      const ix = await pedidoDoToken(c.req.param("token") ?? "");
      limitar(
        `pix:${ipDe(c)}`,
        20,
        10 * 60_000,
        "Muitas tentativas. Espere alguns minutos.",
      );
      const x = await dadosPedido(ix.tenant_id, ix.pedido_id);
      if (formaPedido(x.p.pagamento_json) !== "online")
        throw new ErroApi(
          409,
          "na_entrega",
          "Este pedido é pago na entrega ou na retirada.",
        );
      if (a.agora() > x.p.momento + VALIDADE_PIX_MS)
        throw new ErroApi(
          409,
          "vencido",
          "O prazo para pagar este pedido acabou. Faça o pedido de novo.",
        );
      const pg = await d.pagamentos.pagamentoDaLoja(ix.tenant_id, x.p.loja_id);
      if (!pg.online && !d.pixSimulado)
        throw new ErroApi(
          409,
          "sem_pagamento_online",
          "Esta loja ainda não recebe pelo site.",
        );
      const r = await d.pagamentos.pixDoPedido(
        ix.tenant_id,
        ix.pedido_id,
        x.p.momento + VALIDADE_PIX_MS,
      );
      return c.json(
        {
          qr_code: r.qr_code,
          qr_base64: r.qr_base64,
          simulado: r.modo === "simulado",
          vence_em: x.p.momento + VALIDADE_PIX_MS,
        },
        201,
      );
    },
  );

  rota(
    "POST",
    "/v1/vitrine/pedidos/:token/cartao",
    { publica: true },
    async (c) => {
      const ix = await pedidoDoToken(c.req.param("token") ?? "");
      limitar(
        `cartao:${ipDe(c)}`,
        10,
        10 * 60_000,
        "Muitas tentativas com cartão. Espere alguns minutos.",
      );
      const x = await dadosPedido(ix.tenant_id, ix.pedido_id);
      if (formaPedido(x.p.pagamento_json) !== "online")
        throw new ErroApi(
          409,
          "na_entrega",
          "Este pedido é pago na entrega ou na retirada.",
        );
      if (a.agora() > x.p.momento + VALIDADE_PIX_MS)
        throw new ErroApi(
          409,
          "vencido",
          "O prazo para pagar este pedido acabou. Faça o pedido de novo.",
        );
      const bruto = (await c.req.json().catch(() => ({}))) as {
        cartao?: unknown;
      };
      const r = await d.pagamentos.cartaoDoPedido(
        ix.tenant_id,
        ix.pedido_id,
        bruto.cartao as never,
      );
      return c.json(r, r.status === "pago" ? 201 : 200);
    },
  );

  /** Só com Pix simulado (testes): o "banco" confirma o pagamento. */
  rota(
    "POST",
    "/v1/vitrine/pedidos/:token/simular-pago",
    { publica: true },
    async (c) => {
      if (!d.pixSimulado) throw naoEncontrado("Rota");
      const ix = await pedidoDoToken(c.req.param("token") ?? "");
      await d.pagamentos.simularPagoPedido(ix.tenant_id, ix.pedido_id);
      return c.body(null, 204);
    },
  );

  rota(
    "POST",
    "/v1/vitrine/pedidos/:token/desistir",
    { publica: true },
    async (c) => {
      const ix = await pedidoDoToken(c.req.param("token") ?? "");
      const e = await corpo(
        c,
        z.object({
          motivo: z
            .string()
            .trim()
            .min(3, "Conte o motivo em poucas palavras.")
            .max(300),
        }),
      );
      await a.emTenant(ix.tenant_id, async (tx) => {
        const p = await tx
          .selectFrom("pedido")
          .select(["status", "entregue_em", "desistencia_em", "loja_id"])
          .where("tenant_id", "=", ix.tenant_id)
          .where("id", "=", ix.pedido_id)
          .executeTakeFirstOrThrow();
        if (p.desistencia_em)
          throw new ErroApi(
            409,
            "ja_pedido",
            "A desistência deste pedido já foi pedida. A loja vai entrar em contato.",
          );
        if (p.status !== "entregue" || !podeDesistir(p.entregue_em, a.agora()))
          throw new ErroApi(
            409,
            "fora_prazo",
            "A desistência vale até 7 dias depois de receber. Fale com a loja pelo WhatsApp.",
          );
        await tx
          .updateTable("pedido")
          .set({
            desistencia_em: a.agora(),
            desistencia_motivo: e.motivo,
            atualizado_em: a.agora(),
          })
          .where("id", "=", ix.pedido_id)
          .execute();
        await auditar(a, tx, {
          tenantId: ix.tenant_id,
          usuarioId: null,
          lojaId: p.loja_id,
          tela: "loja_online",
          acao: "desistencia_cliente",
          entidade: "pedido",
          entidadeId: ix.pedido_id,
          depois: { motivo: e.motivo },
        });
      });
      return c.body(null, 204);
    },
  );

  // ================= avisos ao cliente =================
  const TEXTOS: Record<
    string,
    (
      n: number,
      loja: string,
      extra: string,
    ) => { titulo: string; linha: string }
  > = {
    pago: (n) => ({
      titulo: `Pedido nº ${n} confirmado`,
      linha: `Recebemos o pagamento do seu pedido nº ${n}. Agora vamos separar.`,
    }),
    recebido: (n) => ({
      titulo: `Pedido nº ${n} recebido`,
      linha: `Recebemos o seu pedido nº ${n}. O pagamento é na entrega ou na retirada.`,
    }),
    separando: (n) => ({
      titulo: `Separando o pedido nº ${n}`,
      linha: `Estamos separando o seu pedido nº ${n}.`,
    }),
    pronto_retirar: (n, _l, extra) => ({
      titulo: `Pedido nº ${n} pronto para retirar`,
      linha: `O seu pedido nº ${n} está pronto. Pode vir buscar${extra ? `: ${extra}` : "."}`,
    }),
    enviado: (n, _l, extra) => ({
      titulo: `Pedido nº ${n} enviado`,
      linha: `O seu pedido nº ${n} foi enviado.${extra ? ` ${extra}` : ""}`,
    }),
    saiu: (n) => ({
      titulo: `Pedido nº ${n} saiu para entrega`,
      linha: `O seu pedido nº ${n} saiu para entrega.`,
    }),
    entregue: (n) => ({
      titulo: `Pedido nº ${n} entregue`,
      linha: `O seu pedido nº ${n} foi entregue. Obrigado pela compra!`,
    }),
    cancelado: (n, _l, extra) => ({
      titulo: `Pedido nº ${n} cancelado`,
      linha: `O seu pedido nº ${n} foi cancelado.${extra ? ` ${extra}` : ""}`,
    }),
  };

  async function avisarCliente(
    tenantId: string,
    pedidoId: string,
    evento: keyof typeof TEXTOS,
    extra = "",
  ) {
    const x = await dadosPedido(tenantId, pedidoId);
    if (!x.cli || !x.p.token_publico || !x.cfg) return;
    const t = TEXTOS[evento]!(x.p.numero, x.emp.nome, extra);
    const url = urlDa(x.cfg.apelido, `/pedido/${x.p.token_publico}`);
    if (emailValido(x.cli.email))
      enviarEmSegundoPlano(correio, {
        para: x.cli.email!.trim(),
        loja: x.emp.nome,
        assunto: `${t.titulo} - ${x.emp.nome}`,
        titulo: t.titulo,
        linhas: [
          `Olá, ${x.cli.nome.split(" ")[0]}!`,
          t.linha,
          `Total: ${reais(x.p.total + x.p.taxa_entrega)}.`,
        ],
        botao: { texto: "Acompanhar o pedido", url },
      });
    await whatsapp
      .avisar(
        tenantId,
        x.p.cliente_id,
        x.cli.telefone,
        `${x.emp.nome}: ${t.linha}\nAcompanhe: ${url}`,
      )
      .catch(() => false);
  }

  // ================= lado do lojista: andar o pedido online =================
  async function pedidoOnlineDaSessao(tx: Tx, s: Sessao, id: string) {
    const p = await tx
      .selectFrom("pedido")
      .selectAll()
      .where("tenant_id", "=", s.tenantId)
      .where("id", "=", id)
      .where("apagado_em", "is", null)
      .executeTakeFirst();
    if (!p || p.via !== "online") throw naoEncontrado("Pedido online");
    exigirTela(s.acesso, "pedidos", p.loja_id);
    const pago = await tx
      .selectFrom("cobranca")
      .select(["tipo"])
      .where("tenant_id", "=", s.tenantId)
      .where("origem_tipo", "=", "pedido")
      .where("origem_id", "=", id)
      .where("status", "=", "pago")
      .executeTakeFirst();
    return { p, pago, online: formaPedido(p.pagamento_json) === "online" };
  }
  const formaDoPago = (tipo: string | undefined): Forma =>
    tipo === "pix"
      ? "pix"
      : tipo === "cartao" || tipo === "point" || tipo === "link"
        ? "cartao_credito"
        : "outro";

  /** Fatura se ainda não faturou (a nota acompanha a mercadoria): pago online usa a forma da cobrança; na entrega, a que o lojista disser. */
  async function faturarSePreciso(
    tx: Tx,
    s: Sessao,
    x: Awaited<ReturnType<typeof pedidoOnlineDaSessao>>,
    formaNaEntrega: Forma | null,
  ) {
    if (x.p.venda_id) return;
    if (x.online && !x.pago)
      throw new ErroApi(
        409,
        "nao_pago",
        "O pagamento deste pedido ainda não foi confirmado.",
      );
    const forma = x.pago ? formaDoPago(x.pago.tipo) : formaNaEntrega;
    if (!forma) throw new ErroApi(422, "forma", "Diga como o cliente pagou.");
    await d.faturarPedido(tx, s, x.p.id, {
      pagamentos: [{ forma, valor: x.p.total + x.p.taxa_entrega }],
    });
  }

  rota("POST", "/v1/pedidos/:id/online", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(
      c,
      z.object({
        acao: z.enum([
          "separar",
          "pronto",
          "enviar",
          "entregue",
          "cancelar",
          "desistencia_resolvida",
        ]),
        transportadora: z
          .enum(Object.keys(TRANSPORTADORAS_RASTREIO) as [string, ...string[]])
          .optional(),
        codigo: z.string().trim().max(60).optional(),
        forma: z
          .enum(["dinheiro", "pix", "cartao_debito", "cartao_credito", "outro"])
          .optional(),
        motivo: z.string().trim().max(200).optional(),
      }),
    );
    let aviso: { ev: keyof typeof TEXTOS; extra?: string } | null = null;
    await a.emTenant(s.tenantId, async (tx) => {
      const x = await pedidoOnlineDaSessao(tx, s, id);
      const ir = async (para: string) => {
        const de = (
          await tx
            .selectFrom("pedido")
            .select("status")
            .where("id", "=", id)
            .executeTakeFirstOrThrow()
        ).status;
        await tx
          .updateTable("pedido")
          .set({
            status: para,
            atualizado_em: a.agora(),
            ...(para === "em_rota" ? { enviado_em: a.agora() } : {}),
            ...(para === "entregue" ? { entregue_em: a.agora() } : {}),
          })
          .where("id", "=", id)
          .execute();
        await d.historico(tx, s.tenantId, id, de, para, s.usuarioId);
      };
      if (e.acao === "separar") {
        if (x.online && !x.pago)
          throw new ErroApi(
            409,
            "nao_pago",
            "Espere o pagamento antes de separar.",
          );
        if (x.p.status !== "aberto")
          throw new ErroApi(
            409,
            "transicao_invalida",
            "Este pedido já está em separação.",
          );
        await ir("em_separacao");
        aviso = { ev: "separando" };
      } else if (e.acao === "pronto") {
        if (!["aberto", "em_separacao"].includes(x.p.status))
          throw new ErroApi(
            409,
            "transicao_invalida",
            "Este pedido já passou dessa etapa.",
          );
        if (x.online && !x.pago)
          throw new ErroApi(
            409,
            "nao_pago",
            "Espere o pagamento antes de separar.",
          );
        await ir("pronto");
        if (x.p.frete_tipo === "retirada")
          aviso = {
            ev: "pronto_retirar",
            extra:
              (await configDa(tx, s.tenantId, x.p.loja_id))?.retirada_info ??
              "",
          };
      } else if (e.acao === "enviar") {
        if (x.p.frete_tipo === "retirada")
          throw new ErroApi(
            409,
            "retirada",
            "Pedido para retirar: marque como entregue quando o cliente buscar.",
          );
        if (x.p.status !== "pronto")
          throw new ErroApi(
            409,
            "nao_pronto",
            "Marque o pedido como pronto antes de enviar.",
          );
        if (x.p.frete_tipo === "tabela" && (!e.transportadora || !e.codigo))
          throw new ErroApi(
            422,
            "rastreio",
            "Informe a transportadora e o código de rastreio.",
          );
        await faturarSePreciso(tx, s, x, e.forma ?? null);
        if (e.codigo)
          await tx
            .updateTable("pedido")
            .set({
              rastreio_transportadora: e.transportadora ?? "outra",
              rastreio_codigo: e.codigo,
            })
            .where("id", "=", id)
            .execute();
        await ir("em_rota");
        const link = linkRastreio(e.transportadora ?? null, e.codigo ?? null);
        aviso =
          x.p.frete_tipo === "tabela"
            ? {
                ev: "enviado",
                extra: e.codigo
                  ? `${TRANSPORTADORAS_RASTREIO[e.transportadora ?? "outra"]?.nome ?? ""}, código ${e.codigo}${link ? `: ${link}` : "."}`
                  : "",
              }
            : { ev: "saiu" };
      } else if (e.acao === "entregue") {
        if (
          x.p.frete_tipo === "retirada"
            ? !["pronto", "faturado"].includes(x.p.status)
            : x.p.status !== "em_rota"
        )
          throw new ErroApi(
            409,
            "transicao_invalida",
            x.p.frete_tipo === "retirada"
              ? "Marque como pronto antes."
              : "Marque o envio antes.",
          );
        await faturarSePreciso(tx, s, x, e.forma ?? null);
        await ir("entregue");
        aviso = { ev: "entregue" };
      } else if (e.acao === "cancelar") {
        if (
          !["aberto", "em_separacao", "pronto"].includes(x.p.status) ||
          x.p.venda_id
        )
          throw new ErroApi(
            409,
            "nao_cancela",
            "Pedido já faturado: use a devolução da venda (e o estorno no Mercado Pago).",
          );
        await d.pagamentos.cancelarCobrancasDoPedido(tx, s.tenantId, id);
        await tx
          .updateTable("pedido")
          .set({
            observacao: [x.p.observacao, e.motivo && `Cancelado: ${e.motivo}`]
              .filter(Boolean)
              .join(" · ")
              .slice(0, 500),
          })
          .where("id", "=", id)
          .execute();
        await ir("cancelado");
        aviso = {
          ev: "cancelado",
          extra: x.pago ? "O valor pago será devolvido pela loja." : "",
        };
      } else {
        if (!x.p.desistencia_em)
          throw new ErroApi(
            409,
            "sem_desistencia",
            "O cliente não pediu desistência.",
          );
        await tx
          .updateTable("pedido")
          .set({
            observacao: [x.p.observacao, "Desistência resolvida pela loja"]
              .filter(Boolean)
              .join(" · ")
              .slice(0, 500),
            atualizado_em: a.agora(),
          })
          .where("id", "=", id)
          .execute();
      }
      await auditar(a, tx, {
        tenantId: s.tenantId,
        usuarioId: s.usuarioId,
        lojaId: x.p.loja_id,
        tela: "pedidos",
        acao: `online_${e.acao}`,
        entidade: "pedido",
        entidadeId: id,
        depois: e,
      });
    });
    esquecerCatalogo(s.tenantId);
    const av = aviso as { ev: keyof typeof TEXTOS; extra?: string } | null;
    if (av)
      void avisarCliente(s.tenantId, id, av.ev, av.extra ?? "").catch(
        () => null,
      );
    return c.json({ ok: true });
  });

  // ================= pedidos não pagos no prazo =================
  const ultimaLimpeza = new Map<string, number>();
  async function expirarPedidos(tenantId: string) {
    if (Date.now() - (ultimaLimpeza.get(tenantId) ?? 0) < 60_000) return 0;
    ultimaLimpeza.set(tenantId, Date.now());
    const limite = a.agora() - VALIDADE_PIX_MS - 2 * 60_000;
    return a.emTenant(tenantId, async (tx) => {
      const ps = await tx
        .selectFrom("pedido")
        .select(["id", "status", "pagamento_json"])
        .where("tenant_id", "=", tenantId)
        .where("via", "=", "online")
        .where("status", "=", "aberto")
        .where("momento", "<", limite)
        .where("apagado_em", "is", null)
        .limit(200)
        .execute();
      let n = 0;
      for (const p of ps) {
        if (formaPedido(p.pagamento_json) !== "online") continue;
        const pago = await tx
          .selectFrom("cobranca")
          .select("id")
          .where("tenant_id", "=", tenantId)
          .where("origem_tipo", "=", "pedido")
          .where("origem_id", "=", p.id)
          .where("status", "=", "pago")
          .executeTakeFirst();
        if (pago) continue;
        await d.pagamentos.cancelarCobrancasDoPedido(tx, tenantId, p.id);
        await tx
          .updateTable("pedido")
          .set({
            status: "cancelado",
            observacao: "Loja online: não pago no prazo (o estoque voltou)",
            atualizado_em: a.agora(),
          })
          .where("id", "=", p.id)
          .execute();
        const dono = await tx
          .selectFrom("usuario")
          .select("id")
          .where("tenant_id", "=", tenantId)
          .where("dono", "=", 1)
          .executeTakeFirstOrThrow();
        await d.historico(tx, tenantId, p.id, "aberto", "cancelado", dono.id);
        n++;
      }
      if (n) esquecerCatalogo(tenantId);
      return n;
    });
  }

  // ================= mensagens automáticas da loja (spec 99 §6.1) =================
  type Reguas = { carrinho: boolean; pos_compra: boolean; reconquista: boolean };
  const REGUAS_PADRAO: Reguas = { carrinho: false, pos_compra: false, reconquista: false };
  const lerReguas = (j: string | null): Reguas => ({ ...REGUAS_PADRAO, ...(j ? (JSON.parse(j) as Partial<Reguas>) : {}) });

  rota("GET", "/v1/loja-online/reguas", { tela: "loja_online" }, async (c) => {
    const s = c.get("sessao");
    const loja = s.acesso.lojas[0];
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("loja_online").select("reguas_json").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja ?? "").executeTakeFirst());
    return c.json(lerReguas(r?.reguas_json ?? null));
  });
  rota("PUT", "/v1/loja-online/reguas", { tela: "loja_online" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ carrinho: z.boolean(), pos_compra: z.boolean(), reconquista: z.boolean() }));
    const loja = s.acesso.lojas[0];
    const n = await a.emTenant(s.tenantId, (tx) => tx.updateTable("loja_online").set({ reguas_json: JSON.stringify(e), ...a.controle() } as never).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja ?? "").executeTakeFirst());
    if (!Number(n.numUpdatedRows)) throw new ErroApi(409, "loja_inativa", "Ative a loja online antes.");
    return c.json(e);
  });

  /**
   * Passa as réguas de todas as lojas online (de hora em hora, 9h às 20h): carrinho esquecido (1 h e 24 h depois),
   * pós-compra (3 dias depois de entregue: obrigado + comprar de novo) e reconquista (60 dias sem comprar, uma vez a cada
   * 90 dias). WhatsApp da loja quando conectado; senão e-mail. Devolve quantas mensagens saíram.
   */
  async function executarReguas(): Promise<number> {
    const agora = a.agora();
    const H = 3_600_000, D = 86_400_000;
    const lojas = await a.semTenant((tx) => tx.selectFrom("loja_online").select(["tenant_id", "loja_id", "apelido", "reguas_json"]).where("ativa", "=", 1).where("reguas_json", "is not", null).execute());
    let enviadas = 0;
    for (const lo of lojas) {
      const rg = lerReguas(lo.reguas_json);
      if (!rg.carrinho && !rg.pos_compra && !rg.reconquista) continue;
      const empresa = (await a.semTenant((tx) => tx.selectFrom("tenant").select("nome").where("id", "=", lo.tenant_id).executeTakeFirst()))?.nome ?? "A loja";
      const mandar = async (clienteId: string, titulo: string, linha: string, pagina = "") => {
        const cli = await a.emTenant(lo.tenant_id, (tx) => tx.selectFrom("cliente").select(["nome", "email", "telefone"]).where("tenant_id", "=", lo.tenant_id).where("id", "=", clienteId).where("apagado_em", "is", null).executeTakeFirst());
        if (!cli) return false;
        const url = urlDa(lo.apelido, pagina);
        const foiZap = await whatsapp.avisar(lo.tenant_id, clienteId, cli.telefone, `${empresa}: ${linha}\n${url}`).catch(() => false);
        if (!foiZap && emailValido(cli.email)) {
          enviarEmSegundoPlano(correio, { para: cli.email!.trim(), loja: empresa, assunto: `${titulo} - ${empresa}`, titulo, linhas: [`Olá, ${cli.nome.split(" ")[0]}!`, linha], botao: { texto: "Abrir a loja", url } });
          return true;
        }
        return !!foiZap;
      };
      if (rg.carrinho) {
        const carts = await a.emTenant(lo.tenant_id, (tx) => tx.selectFrom("vitrine_carrinho").select(["id", "cliente_id", "itens_json", "atualizado", "etapa"]).where("tenant_id", "=", lo.tenant_id).where("loja_id", "=", lo.loja_id).where("fechado", "=", 0).where("etapa", "<", 2).where("atualizado", ">", agora - 3 * D).execute());
        for (const ct of carts) {
          const idade = agora - ct.atualizado;
          const etapa = ct.etapa === 0 && idade >= H ? 1 : ct.etapa === 1 && idade >= D ? 2 : 0;
          if (!etapa) continue;
          const itens = JSON.parse(ct.itens_json) as { produto_id: string; quantidade: number }[];
          if (!itens.length) continue;
          const nomes = await a.emTenant(lo.tenant_id, (tx) => tx.selectFrom("produto").select(["descricao"]).where("tenant_id", "=", lo.tenant_id).where("id", "in", itens.map((i) => i.produto_id)).execute());
          const lista = nomes.map((n) => n.descricao).slice(0, 3).join(", ") + (nomes.length > 3 ? "..." : "");
          const ok = await mandar(ct.cliente_id, etapa === 1 ? "Esqueceu algo no carrinho?" : "Seu carrinho ainda está aqui", etapa === 1 ? `Você deixou no carrinho: ${lista}. Quer terminar o pedido?` : `Seu carrinho com ${lista} ainda está guardado. É só abrir e finalizar.`, "/carrinho");
          await a.emTenant(lo.tenant_id, (tx) => tx.updateTable("vitrine_carrinho").set({ etapa, ...a.controle() } as never).where("id", "=", ct.id).execute());
          if (ok) enviadas++;
        }
      }
      if (rg.pos_compra) {
        const peds = await a.emTenant(lo.tenant_id, (tx) => tx.selectFrom("pedido").select(["id", "cliente_id", "numero", "entregue_em"]).where("tenant_id", "=", lo.tenant_id).where("loja_id", "=", lo.loja_id).where("via", "=", "online").where("status", "=", "entregue").where("entregue_em", "<", agora - 3 * D).where("entregue_em", ">", agora - 10 * D).execute());
        for (const p of peds) {
          if (!p.cliente_id) continue;
          const ja = await a.emTenant(lo.tenant_id, (tx) => tx.selectFrom("loja_regua_envio").select("id").where("tenant_id", "=", lo.tenant_id).where("tipo", "=", "pos_compra").where("referencia", "=", p.id).executeTakeFirst());
          if (ja) continue;
          const ok = await mandar(p.cliente_id, "Obrigado pela compra", `Obrigado pelo pedido nº ${p.numero}! Deu tudo certo? Se precisar de algo, é só responder. Quando quiser de novo, a loja está aqui.`);
          await a.emTenant(lo.tenant_id, (tx) => tx.insertInto("loja_regua_envio").values({ id: uuidv7(), tenant_id: lo.tenant_id, cliente_id: p.cliente_id!, tipo: "pos_compra", referencia: p.id, momento: agora, ...a.controle() }).execute());
          if (ok) enviadas++;
        }
      }
      if (rg.reconquista) {
        const ultimos = await a.emTenant(lo.tenant_id, (tx) =>
          tx.selectFrom("pedido").select(["cliente_id", sql<number>`max(momento)`.as("ultimo")]).where("tenant_id", "=", lo.tenant_id).where("loja_id", "=", lo.loja_id).where("via", "=", "online").where("cliente_id", "is not", null).where("status", "!=", "cancelado").groupBy("cliente_id").execute(),
        );
        for (const u of ultimos) {
          const ultimo = Number(u.ultimo);
          if (!u.cliente_id || ultimo > agora - 60 * D || ultimo < agora - 120 * D) continue;
          const ja = await a.emTenant(lo.tenant_id, (tx) => tx.selectFrom("loja_regua_envio").select("id").where("tenant_id", "=", lo.tenant_id).where("tipo", "=", "reconquista").where("cliente_id", "=", u.cliente_id!).where("momento", ">", agora - 90 * D).executeTakeFirst());
          if (ja) continue;
          const ok = await mandar(u.cliente_id, "Sentimos sua falta", "Faz tempo que você não passa por aqui. Chegaram novidades na loja: dá uma olhada.");
          await a.emTenant(lo.tenant_id, (tx) => tx.insertInto("loja_regua_envio").values({ id: uuidv7(), tenant_id: lo.tenant_id, cliente_id: u.cliente_id!, tipo: "reconquista", referencia: null, momento: agora, ...a.controle() }).execute());
          if (ok) enviadas++;
        }
      }
    }
    return enviadas;
  }

  return {
    executarReguas,
    /** Pagamento confirmado (aviso do Mercado Pago ou simulado): avisa o cliente com o link do pedido. */
    pedidoPago(tenantId: string, pedidoId: string) {
      esquecerCatalogo(tenantId);
      void avisarCliente(tenantId, pedidoId, "pago").catch(() => null);
    },
    /** De tempos em tempos: cai o pedido online não pago no prazo, em todas as empresas com pedido recente. */
    async expirarTodos() {
      const desde = a.agora() - DIA;
      const ts = await a.semTenant((tx) =>
        tx
          .selectFrom("pedido_indice")
          .select("tenant_id")
          .where("criado_em", ">=", desde)
          .groupBy("tenant_id")
          .execute(),
      );
      let n = 0;
      for (const t of ts) {
        ultimaLimpeza.delete(t.tenant_id);
        n += await expirarPedidos(t.tenant_id).catch(() => 0);
      }
      return n;
    },
    /** Dados para a página inicial servida pelo servidor (título e imagem na prévia do link no WhatsApp). */
    async meta(
      host: string,
    ): Promise<{
      titulo: string;
      descricao: string;
      imagem: string | null;
    } | null> {
      const h = host.toLowerCase().split(":")[0]!;
      if (!h.endsWith(`.${base}`)) return null;
      const apelido = h.slice(0, -(base.length + 1));
      if (!/^[a-z0-9-]{3,40}$/.test(apelido)) return null;
      const ix = await a.semTenant((tx) =>
        tx
          .selectFrom("loja_online_indice")
          .select(["tenant_id", "loja_id", "ativo"])
          .where("apelido", "=", apelido)
          .executeTakeFirst(),
      );
      if (!ix || ix.ativo !== 1) return null;
      return a.emTenant(ix.tenant_id, async (tx) => {
        const cfg = await configDa(tx, ix.tenant_id, ix.loja_id);
        if (!cfg || cfg.ativa !== 1) return null;
        const emp = await empresaDa(tx, ix.tenant_id, ix.loja_id);
        const tema = lerTema(cfg.tema_json);
        const img = tema.banners.find((b) => b.imagem)?.imagem ?? tema.logo;
        return {
          titulo: tema.textos.titulo ?? emp.nome,
          descricao: (
            tema.textos.subtitulo ??
            cfg.sobre ??
            `Compre online na ${emp.nome}.`
          ).slice(0, 200),
          imagem: img ? `/v1/publico/fotos/${ix.tenant_id}/${img}` : null,
        };
      });
    },
  };
}
