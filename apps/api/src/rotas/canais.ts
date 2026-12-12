/**
 * Canais (spec 67 §11): WhatsApp e Instagram pelo gateway de canais da casa, caixa de conversas e o atendente de IA.
 * Regras: IA desligada até o dono revisar o perfil de atendimento e ligar; o atendente nunca inventa preço nem prazo
 * (consulta o cadastro); quando a pessoa da loja responde, a IA para naquela conversa.
 */
import QRCode from "qrcode";
import { textoBusca, uuidv7 } from "@caixai/core";
import type { ParteMensagem } from "../servicos/ia.js";
import type { Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { contextoBase } from "./iaBase.js";
import { assinaturaValida, ERROS_GATEWAY, ErroGateway, type AnexoGateway, type ClienteGateway, type EventoCanal, type PassoGateway } from "../servicos/canais.js";
import { cifrar, decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";
import type { ChamadaFerramenta, FerramentaModelo, MensagemModelo, ModeloIa } from "../servicos/ia.js";

export interface OpcoesCanais {
  gateway: ClienteGateway | null;
  /** Chave (32 bytes) que cifra o segredo dos avisos. */
  chave: Uint8Array;
  urlPublica: string;
  /** Testes: o aviso só responde depois do atendente terminar. */
  esperarAtendente?: boolean;
  /** Baixar o anexo do cliente (testes trocam). */
  fetchAnexo?: typeof fetch;
}

export interface DependenciasCanais {
  modeloDa: (tenantId: string) => Promise<ModeloIa | null>;
  /** Áudio do cliente vira texto na chegada (spec 88 §5.3, caminho de gravação da spec 89 §9). */
  transcrever?: (tenantId: string, url: string, mime: string | null, nome: string | null) => Promise<string>;
  /** IA que aprende (spec 79 §4): resposta de uma pessoa da loja vira memória sugerida. */
  aprender?: (tenantId: string, conversaId: string, pergunta: string, resposta: string) => Promise<void>;
  criarPedidoCanal: (
    tx: Tx,
    o: { tenantId: string; loja: string; usuarioId: string; itens: { produto_id: string; quantidade: number }[]; entrega: boolean; endereco: string | null; observacao: string; clienteId: string | null; taxaEntrega?: number },
  ) => Promise<{ id: string; numero: number; total: number; itens: { descricao: string; quantidade: number; total: number }[] }>;
  linkPagamento: (tenantId: string, loja: string, usuarioId: string, valor: number, descricao: string, origem: { tipo: string; id: string }, clienteId: string | null) => Promise<string | null>;
  /** Orçamento pela IA do atendimento (spec 88 §5): grava e o PDF vai anexo na resposta. */
  criarOrcamentoCanal?: (tx: Tx, o: { tenantId: string; loja: string; usuarioId: string; itens: { produto_id: string; quantidade: number }[]; clienteId: string | null; observacao: string; validadeDias?: number }) => Promise<{ id: string; numero: number; total: number; itens: { descricao: string; quantidade: number }[] }>;
  anexoComercial?: (tenantId: string, tipo: "pedido" | "orcamento", id: string) => Promise<AnexoGateway[]>;
  /** Pix com QR na conversa (spec 88 §5.2): imagem + copia-e-cola. */
  pixDaConversa?: (tenantId: string, loja: string, usuarioId: string, valor: number, descricao: string, origem: { tipo: string; id: string }, clienteId: string | null) => Promise<{ copia_e_cola: string; qr_base64: string | null } | null>;
  anexoImagem?: (bytes: Uint8Array, nome: string) => AnexoGateway[];
  /** Técnico em campo (spec 81 item 91): o atendente abre o chamado e ele cai na fila do despacho. */
  campo?: { abrirDeFora: (tenantId: string, loja: string, d: { cliente_nome: string; telefone: string; problema: string; endereco: string; contrato?: string }) => Promise<{ numero: number; link: string }> };
  /** Agenda (spec 67 §25): a IA marca horário pelas mesmas regras do link público. */
  agenda?: {
    servicosOnline: (tenantId: string, loja: string) => Promise<{ id: string; descricao: string; preco: number; duracao_min: number | null }[]>;
    livres: (tenantId: string, loja: string, servico: string, dia: string) => Promise<{ inicio: number; hora: string; profissional: string }[]>;
    marcarDeFora: (tenantId: string, loja: string, e: { servico_id: string; inicio: number; nome: string; telefone: string; profissional_id?: string | null; observacao?: string }, origem: "link" | "whatsapp") => Promise<{ quando: string; servico: string; profissional: string; token: string }>;
  };
}

const reais = (c: number) => `R$ ${(c / 100).toFixed(2).replace(".", ",")}`;
const soDigitos = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");

const FERRAMENTAS_ATENDENTE: FerramentaModelo[] = [
  {
    type: "function",
    function: {
      name: "estoque_de_veiculos",
      description:
        "Revenda de veículos: lista os carros, motos e caminhões DISPONÍVEIS (marca, modelo, versão, ano, km, câmbio, combustível, cor, preço, opcionais). Use quando o cliente perguntar por tipo (SUV, sedã, picape, hatch), faixa de preço, câmbio ou marca: você decide pelo modelo quais são SUV, sedã etc. Nunca informe placa nem preço mínimo.",
      parameters: { type: "object", properties: { preco_max: { type: "number", description: "preço máximo em reais" }, cambio: { type: "string", description: "Automático, Manual, CVT..." }, marca: { type: "string" }, tipo: { type: "string", enum: ["carros", "motos", "caminhoes"] } } },
    },
  },
  {
    type: "function",
    function: {
      name: "buscar_produtos",
      description: "Procura produtos da loja pelo nome e devolve preço, unidade e se tem disponível. Use SEMPRE antes de falar preço ou disponibilidade.",
      parameters: { type: "object", properties: { termo: { type: "string", description: "nome ou parte do nome do produto" } }, required: ["termo"] },
    },
  },
  {
    type: "function",
    function: {
      name: "anotar_pedido",
      description: "Anota o pedido do cliente depois que ele CONFIRMOU os itens e quantidades. Devolve número, total e, se a loja tiver, link de pagamento.",
      parameters: {
        type: "object",
        properties: {
          itens: { type: "array", items: { type: "object", properties: { produto_id: { type: "string" }, quantidade: { type: "number", description: "unidades, ou kg para produto por peso" } }, required: ["produto_id", "quantidade"] } },
          entrega: { type: "boolean", description: "true se é para entregar" },
          endereco: { type: "string", description: "endereço da entrega" },
          bairro: { type: "string", description: "bairro da entrega (define a taxa)" },
          nome_cliente: { type: "string" },
          observacao: { type: "string" },
        },
        required: ["itens", "entrega"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "montar_orcamento",
      description: "Monta o orçamento com os itens que o cliente pediu (preço do cadastro, sem desconto) e manda o PDF nesta conversa. Use quando o cliente pedir orçamento ou cotação; confirme itens e quantidades antes.",
      parameters: {
        type: "object",
        properties: {
          itens: { type: "array", items: { type: "object", properties: { produto_id: { type: "string" }, quantidade: { type: "number" } }, required: ["produto_id", "quantidade"] } },
          nome_cliente: { type: "string" },
          observacao: { type: "string" },
        },
        required: ["itens"],
      },
    },
  },
  {
    type: "function",
    function: { name: "link_cardapio", description: "Link do cardápio de delivery da loja, para o cliente ver tudo e pedir pelo celular. Use quando pedir o cardápio ou quiser ver as opções.", parameters: { type: "object", properties: {} } },
  },
  {
    type: "function",
    function: { name: "meu_crediario", description: "Saldo do crediário (fiado) do cliente desta conversa: quanto deve, quanto venceu e a próxima parcela.", parameters: { type: "object", properties: {} } },
  },
  {
    type: "function",
    function: { name: "servicos_agendaveis", description: "Serviços que o cliente pode marcar horário (consulta, corte, revisão...), com preço e duração. Use antes de falar de agendamento.", parameters: { type: "object", properties: {} } },
  },
  {
    type: "function",
    function: {
      name: "horarios_livres",
      description: "Horários livres de um serviço num dia. Use SEMPRE antes de oferecer horário; ofereça só o que ela devolver.",
      parameters: { type: "object", properties: { servico_id: { type: "string" }, dia: { type: "string", description: "AAAA-MM-DD" } }, required: ["servico_id", "dia"] },
    },
  },
  {
    type: "function",
    function: {
      name: "agendar_horario",
      description: "Marca o horário depois que o cliente ESCOLHEU o serviço, o dia e o horário e disse o nome. 'inicio' é o número que horarios_livres devolveu.",
      parameters: { type: "object", properties: { servico_id: { type: "string" }, inicio: { type: "number" }, nome_cliente: { type: "string" } }, required: ["servico_id", "inicio", "nome_cliente"] },
    },
  },
  {
    type: "function",
    function: {
      name: "abrir_chamado_tecnico",
      description: "SÓ para empresa que atende na casa do cliente (provedor de internet, manutenção, instalação): abre o chamado de visita técnica quando o cliente relata um problema. Antes, pergunte o endereço completo e confirme o problema. O suporte marca o dia depois.",
      parameters: { type: "object", properties: { nome_cliente: { type: "string" }, endereco: { type: "string", description: "Rua, número, bairro e cidade" }, problema: { type: "string" }, contrato: { type: "string", description: "Número do contrato, se o cliente souber" } }, required: ["nome_cliente", "endereco", "problema"] },
    },
  },
  {
    type: "function",
    function: {
      name: "chamar_atendente",
      description: "Passa a conversa para uma pessoa da loja (reclamação, troca, pedido especial, ou quando o cliente pedir).",
      parameters: { type: "object", properties: { motivo: { type: "string" } }, required: ["motivo"] },
    },
  },
];

/** O WhatsApp e o Instagram não entendem markdown: **negrito** vira *negrito*, títulos e linhas de tabela viram texto. */
export function paraWhatsApp(texto: string): string {
  return texto
    .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
    .replace(/__([^_\n]+)__/g, "*$1*")
    .split("\n")
    .filter((l) => !/^\s*\|?[\s:-]*\|[\s|:-]*$/.test(l))
    .map((l) => l.replace(/^#{1,6}\s+/, "").replace(/^\s*\|(.*)\|\s*$/, (_, m: string) => m.split("|").map((c) => c.trim()).filter(Boolean).join(" · ")))
    .join("\n")
    .trim();
}

function instrucoesAtendente(empresa: string, perfil: string): string {
  return [
    `Você é o atendente da ${empresa} conversando com um cliente pelo WhatsApp ou Instagram.`,
    "Responda curto (até 4 linhas), simpático, em português do Brasil simples, sem emoji em excesso.",
    "NUNCA invente preço, prazo, produto ou promoção: use buscar_produtos e fale só o que ela devolver. Se não achar, diga que não tem ou que vai confirmar.",
    "Para pedido: confirme itens, quantidades e se é entrega (com endereço) ou retirada; só então use anotar_pedido. Depois diga o número e o total.",
    "Orçamento/cotação: ache cada item com buscar_produtos, confirme as quantidades e use montar_orcamento; o PDF vai junto. Desconto nunca: isso é com uma pessoa da loja.",
    "Se o cliente reclamar, pedir troca, desconto, ou algo fora do que você sabe, use chamar_atendente.",
    "Para marcar horário: servicos_agendaveis, depois horarios_livres do dia que o cliente quer (ofereça 3 ou 4 opções), confirme serviço, dia, hora e nome, e só então agendar_horario. Nunca invente horário.",
    `Hoje é ${new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10).split("-").reverse().join("/")} (${["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"][new Date(Date.now() - 3 * 3_600_000).getUTCDay()]}).`,
    "Nunca fale de outros clientes nem de dados internos da loja.",
    "Escreva texto corrido de WhatsApp: sem markdown, sem tabela, sem títulos. Para destacar use *um asterisco* só.",
    "",
    "Perfil da loja (escrito pelo dono):",
    perfil,
  ].join("\n");
}

/** Rascunho do perfil a partir dos dados da empresa: o dono só revisa. */
async function rascunhoPerfil(tx: Tx, tenantId: string): Promise<string> {
  const t = await tx.selectFrom("tenant").select("nome").where("id", "=", tenantId).executeTakeFirst();
  const lojas = await tx.selectFrom("loja").select(["nome", "telefone", "endereco_json"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute();
  const cats = await tx.selectFrom("categoria").select("nome").where("tenant_id", "=", tenantId).where("apagado_em", "is", null).limit(12).execute();
  const pag = await tx.selectFrom("config_pagamento").select("token_cifrado").where("tenant_id", "=", tenantId).where("ativo", "=", 1).executeTakeFirst();
  const end = (j: unknown) => {
    const e = (typeof j === "string" ? JSON.parse(j) : j) as Record<string, string> | null;
    return e ? [e.logradouro, e.numero, e.bairro, e.municipio ?? e.cidade, e.uf].filter(Boolean).join(", ") : "";
  };
  return [
    `Loja: ${t?.nome ?? ""}`,
    ...lojas.map((l) => `Endereço: ${end(l.endereco_json) || "(preencha)"}${l.telefone ? ` · Telefone: ${l.telefone}` : ""}`),
    "Horário: segunda a sábado, das 8h às 18h (ajuste).",
    cats.length ? `Vendemos: ${cats.map((c) => c.nome).join(", ")}.` : "Vendemos: (descreva o que a loja vende).",
    "Entrega: fazemos entrega no bairro e arredores; taxa combinada na hora (ajuste). Também dá para retirar na loja.",
    `Pagamento: dinheiro, Pix e cartão${pag?.token_cifrado ? "; pedidos pelo WhatsApp recebem link de pagamento" : ""}.`,
    "Tom: educado e direto, chamando o cliente pelo nome quando souber.",
  ].join("\n");
}

export function registrarCanais({ a, rota, corpo, idDaRota }: Contexto, o: OpcoesCanais, d: DependenciasCanais) {
  const gw = () => {
    if (!o.gateway) throw new ErroApi(503, "sem_gateway", "A conexão com WhatsApp e Instagram ainda não está ligada neste servidor.");
    return o.gateway;
  };
  const traduzir = (e: unknown): never => {
    if (e instanceof ErroGateway) throw new ErroApi(e.status === 404 ? 404 : 422, "canal", ERROS_GATEWAY[e.codigo] ?? "O serviço de canais recusou o pedido. Tente de novo.");
    throw e;
  };
  const soDono = (s: Sessao) => {
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono liga canais e a IA de atendimento.");
  };
  const lojaPadrao = (s: Sessao) => s.acesso.lojas[0] ?? null;

  /** Número da empresa no gateway: um por empresa, nunca repetido. */
  async function contaDa(tenantId: string): Promise<number> {
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      const ja = await a.semTenant((tx) => tx.selectFrom("canal_conta").select("numero").where("tenant_id", "=", tenantId).executeTakeFirst());
      if (ja) return ja.numero;
      try {
        await a.semTenant(async (tx) => {
          const max = await tx.selectFrom("canal_conta").select(sql<string>`coalesce(max(numero), 8000000)`.as("m")).executeTakeFirst();
          await tx.insertInto("canal_conta").values({ id: uuidv7(), tenant_id: tenantId, numero: Number(max?.m ?? 8000000) + 1, criado_em: a.agora() }).execute();
        });
      } catch {
        /* outra empresa pegou o mesmo número ao mesmo tempo: tenta de novo */
      }
    }
    throw new ErroApi(503, "conta_canal", "Não foi possível preparar a conta de canais. Tente de novo.");
  }

  const visaoCanal = (c: { id: string; provedor: string; estado: string; rotulo: string | null; ia_ligada: number; ultimo_erro: string | null }) => ({
    id: c.id,
    provedor: c.provedor,
    estado: c.estado,
    rotulo: c.rotulo,
    ia_ligada: c.ia_ligada === 1,
    erro: c.ultimo_erro ? (ERROS_GATEWAY[c.ultimo_erro] ?? c.ultimo_erro) : null,
  });
  const visaoPasso = (p: PassoGateway | null | undefined) =>
    p
      ? {
          step_id: p.step_id,
          kind: p.kind,
          campos: (p.fields ?? []).map((f) => ({ id: f.id, tipo: f.type, secreto: f.secret })),
          qr: p.qr?.data ?? null,
          renovar_em: p.qr?.refresh_after_s ?? null,
          codigo_pareamento: p.pairing_code ?? null,
          erro: p.error_code ? (ERROS_GATEWAY[p.error_code] ?? p.error_code) : null,
        }
      : null;

  /** Atualiza o canal com o que o gateway disse; ao conectar, registra para onde mandar os avisos. */
  async function aplicarConexao(tenantId: string, canalId: string, cx: { state: string; external_label: string | null; last_error_code: string | null }) {
    const canal = await a.emTenant(tenantId, async (tx) => {
      await tx.updateTable("canal").set({ estado: cx.state, rotulo: cx.external_label, ultimo_erro: cx.last_error_code, atualizado_em: a.agora() }).where("tenant_id", "=", tenantId).where("id", "=", canalId).execute();
      return tx.selectFrom("canal").selectAll().where("tenant_id", "=", tenantId).where("id", "=", canalId).executeTakeFirstOrThrow();
    });
    if (cx.state === "connected" && canal.entregue !== 1) {
      const segredo = randomBytes(32).toString("hex");
      await gw()
        .entrega(await contaDa(tenantId), canal.conexao_id, `${o.urlPublica.replace(/\/$/, "")}/v1/webhooks/canais/${canal.token}`, segredo, canal.id)
        .catch(traduzir);
      await a.emTenant(tenantId, (tx) => tx.updateTable("canal").set({ entregue: 1, segredo_cifrado: cifrar(o.chave, segredo), atualizado_em: a.agora() }).where("id", "=", canalId).execute());
      canal.entregue = 1;
    }
    return canal;
  }

  rota("GET", "/v1/canais", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const canais = await tx.selectFrom("canal").selectAll().where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).where("estado", "not in", ["disconnected", "revoked"]).orderBy("criado_em").execute();
      const perfil = await tx.selectFrom("perfil_atendimento").select(["revisado"]).where("tenant_id", "=", s.tenantId).executeTakeFirst();
      return { canais: canais.map(visaoCanal), perfil_revisado: perfil?.revisado === 1 };
    });
    return c.json({ disponivel: !!o.gateway, ...r });
  });

  rota("POST", "/v1/canais", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const e = await corpo(c, z.object({ provedor: z.enum(["whatsapp", "instagram"]), consentimento: z.literal(true, { error: "Aceite os termos para conectar." }) }));
    const loja = lojaPadrao(s);
    if (!loja) throw new ErroApi(422, "escolher_loja", "Cadastre uma loja primeiro.");
    const conta = await contaDa(s.tenantId);
    const r = await gw().conectar(conta, e.provedor, s.usuarioId).catch(traduzir);
    const id = uuidv7();
    const token = randomBytes(18).toString("base64url");
    await a.emTenant(s.tenantId, async (tx) => {
      await tx
        .insertInto("canal")
        .values({ id, tenant_id: s.tenantId, loja_id: loja, provedor: e.provedor, conexao_id: r.connection.id, estado: r.connection.state, rotulo: r.connection.external_label, ia_ligada: 0, token, segredo_cifrado: null, entregue: 0, ultimo_erro: null, ...a.controle() })
        .execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "canais", acao: "conectar", entidade: "canal", entidadeId: id, depois: { provedor: e.provedor, consentimento: true } });
    });
    await a.semTenant((tx) => tx.insertInto("canal_indice").values({ id: uuidv7(), token, tenant_id: s.tenantId, canal_id: id, criado_em: a.agora() }).execute());
    const canal = await aplicarConexao(s.tenantId, id, r.connection);
    return c.json({ canal: visaoCanal(canal), passo: visaoPasso(r.step) }, 201);
  });

  const canalDo = async (s: Sessao, id: string) => {
    const cn = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("canal").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst());
    if (!cn) throw naoEncontrado("Canal");
    return cn;
  };

  /** A tela pergunta a cada poucos segundos durante a conexão (QR novo, aprovação no celular). */
  rota("GET", "/v1/canais/:id", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    const cn = await canalDo(s, idDaRota(c));
    const r = await gw().ver(await contaDa(s.tenantId), cn.conexao_id).catch(traduzir);
    const canal = await aplicarConexao(s.tenantId, cn.id, r.connection);
    return c.json({ canal: visaoCanal(canal), passo: visaoPasso(r.step) });
  });

  /** Usuário e senha do Instagram, código de 2 fatores: passam direto ao gateway e não ficam gravados aqui. */
  rota("POST", "/v1/canais/:id/passo", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const cn = await canalDo(s, idDaRota(c));
    const e = await corpo(c, z.object({ step_id: z.string().min(1).max(100), kind: z.string().min(1).max(40), data: z.record(z.string(), z.string().max(200)) }));
    const r = await gw().passo(await contaDa(s.tenantId), cn.conexao_id, e).catch(traduzir);
    const canal = await aplicarConexao(s.tenantId, cn.id, r.connection);
    return c.json({ canal: visaoCanal(canal), passo: visaoPasso(r.step) });
  });

  rota("POST", "/v1/canais/:id/desconectar", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const cn = await canalDo(s, idDaRota(c));
    await gw()
      .desconectar(await contaDa(s.tenantId), cn.conexao_id)
      .catch((e) => (e instanceof ErroGateway && e.status === 404 ? null : traduzir(e)));
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("canal").set({ estado: "disconnected", ia_ligada: 0, atualizado_em: a.agora() }).where("id", "=", cn.id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "canais", acao: "desconectar", entidade: "canal", entidadeId: cn.id });
    });
    return c.body(null, 204);
  });

  /** Liga ou desliga a IA no canal. Ligar exige o perfil revisado. */
  rota("PATCH", "/v1/canais/:id", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const cn = await canalDo(s, idDaRota(c));
    const e = await corpo(c, z.object({ ia_ligada: z.boolean() }));
    await a.emTenant(s.tenantId, async (tx) => {
      if (e.ia_ligada) {
        const p = await tx.selectFrom("perfil_atendimento").select("revisado").where("tenant_id", "=", s.tenantId).executeTakeFirst();
        if (p?.revisado !== 1) throw new ErroApi(409, "perfil_nao_revisado", "Revise e salve o perfil de atendimento antes de ligar a IA.");
      }
      await tx.updateTable("canal").set({ ia_ligada: e.ia_ligada ? 1 : 0, atualizado_em: a.agora() }).where("id", "=", cn.id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "canais", acao: e.ia_ligada ? "ligar_ia" : "desligar_ia", entidade: "canal", entidadeId: cn.id });
    });
    return c.json({ ia_ligada: e.ia_ligada });
  });

  // ---------------- perfil de atendimento ----------------
  rota("GET", "/v1/atendimento/perfil", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("perfil_atendimento").select(["texto", "revisado"]).where("tenant_id", "=", s.tenantId).executeTakeFirst();
      return p ? { texto: p.texto, revisado: p.revisado === 1, rascunho: false } : { texto: await rascunhoPerfil(tx, s.tenantId), revisado: false, rascunho: true };
    });
    return c.json(r);
  });

  rota("PUT", "/v1/atendimento/perfil", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const e = await corpo(c, z.object({ texto: z.string().trim().min(40, "Escreva um pouco mais sobre a loja (horário, entrega, pagamento).").max(4000) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("perfil_atendimento").select("id").where("tenant_id", "=", s.tenantId).executeTakeFirst();
      if (ja) await tx.updateTable("perfil_atendimento").set({ texto: e.texto, revisado: 1, usuario_id: s.usuarioId, momento: a.agora(), atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      else await tx.insertInto("perfil_atendimento").values({ id: uuidv7(), tenant_id: s.tenantId, texto: e.texto, revisado: 1, usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "canais", acao: "perfil_atendimento", entidade: "perfil_atendimento", entidadeId: s.tenantId });
    });
    return c.json({ revisado: true });
  });

  // ---------------- o que a IA pode fazer pelo cliente (spec 88 §5.2) ----------------
  rota("GET", "/v1/atendimento/acoes", { tela: "canais" }, async (c) => c.json(await acoesIa(c.get("sessao").tenantId)));
  rota("PUT", "/v1/atendimento/acoes", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const e = await corpo(c, z.object({ cobrar_pix: z.boolean().default(false), aprovar_antes: z.boolean().default(false), orcamento: z.boolean(), limite_orcamento: z.number().int().min(0).max(100_000_000).nullable().default(null), validade_dias: z.number().int().min(1).max(90).default(7) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("perfil_atendimento").select("id").where("tenant_id", "=", s.tenantId).executeTakeFirst();
      if (!ja) throw new ErroApi(409, "perfil_antes", "Revise o perfil de atendimento antes de escolher o que a IA pode fazer.");
      await tx.updateTable("perfil_atendimento").set({ acoes_json: JSON.stringify(e), atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "canais", acao: "acoes_ia", entidade: "perfil_atendimento", entidadeId: s.tenantId, depois: e });
    });
    return c.json(await acoesIa(s.tenantId));
  });

  // ---------------- o atendente ----------------
  interface Conversa {
    tenantId: string;
    loja: string;
    contatoRef: string | null;
    conversaId: string | null;
    teste: boolean;
  }

  async function executar(cv: Conversa, ch: ChamadaFerramenta): Promise<{ resumo: string; conteudo: string; anexos?: AnexoGateway[] }> {
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(ch.argumentos || "{}") as Record<string, unknown>;
    } catch {
      return { resumo: "argumentos inválidos", conteudo: "Argumentos inválidos." };
    }
    if (ch.nome === "estoque_de_veiculos") {
      const precoMax = typeof args.preco_max === "number" && args.preco_max > 0 ? Math.round(args.preco_max * 100) : null;
      const cambio = typeof args.cambio === "string" ? textoBusca(args.cambio) : "";
      const marca = typeof args.marca === "string" ? textoBusca(args.marca) : "";
      const tipo = typeof args.tipo === "string" ? args.tipo : "";
      const lista = await a.emTenant(cv.tenantId, async (tx) => {
        const vs = await tx
          .selectFrom("veiculo as v")
          .innerJoin("produto as p", "p.id", "v.produto_id")
          .select(["v.produto_id", "v.tipo_veiculo", "v.marca", "v.modelo", "v.versao_modelo", "v.ano_fabricacao", "v.ano_modelo", "v.km", "v.cambio", "v.combustivel", "v.cor", "v.opcionais_json", "p.preco", "p.online"])
          .where("v.tenant_id", "=", cv.tenantId)
          .where("v.apagado_em", "is", null)
          .where("p.ativo", "=", 1)
          .where("p.apagado_em", "is", null)
          .execute();
        if (!vs.length) return [];
        const sal = await tx.selectFrom("estoque_mov").select(["produto_id", sql<string>`coalesce(sum(quantidade), 0)`.as("q")]).where("tenant_id", "=", cv.tenantId).where("produto_id", "in", vs.map((v) => v.produto_id)).groupBy("produto_id").execute();
        const saldo = new Map(sal.map((x) => [x.produto_id, Number(x.q)]));
        return vs.filter((v) => (saldo.get(v.produto_id) ?? 0) >= 1000);
      });
      const filtrados = lista
        .filter((v) => (precoMax === null || v.preco <= precoMax) && (!cambio || textoBusca(v.cambio ?? "").includes(cambio)) && (!marca || textoBusca(v.marca).includes(marca)) && (!tipo || v.tipo_veiculo === tipo))
        .sort((x, y) => x.preco - y.preco)
        .slice(0, 30)
        .map((v) => ({ veiculo: `${v.marca} ${v.modelo}${v.versao_modelo ? ` ${v.versao_modelo}` : ""}`, ano: `${v.ano_fabricacao}/${v.ano_modelo}`, km: v.km, cambio: v.cambio, combustivel: v.combustivel, cor: v.cor, preco: `R$ ${(v.preco / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`, opcionais: v.opcionais_json ? (JSON.parse(v.opcionais_json) as string[]).slice(0, 8) : [], no_site: v.online === 1 }));
      return { resumo: `consultou o estoque de veículos (${filtrados.length})`, conteudo: JSON.stringify(filtrados.length ? filtrados : { aviso: "Nenhum veículo disponível com esse filtro. Ofereça o mais próximo ou avise que a loja procura para ele." }) };
    }
    if (ch.nome === "buscar_produtos") {
      const termo = textoBusca(String(args.termo ?? ""));
      if (termo.length < 2) return { resumo: "busca vazia", conteudo: "Diga o nome do produto." };
      // cada palavra precisa aparecer (o cliente escreve "arroz 5kg" e o cadastro é "Arroz tipo 1 5kg")
      const palavras = termo.split(/\s+/).filter((w) => w.length >= 2 || /\d/.test(w)).slice(0, 6);
      const r = await a.emTenant(cv.tenantId, async (tx) => {
        let q = tx
          .selectFrom("produto")
          .select(["id", "descricao", "preco", "unidade", "por_peso", "controla_estoque"])
          .where("tenant_id", "=", cv.tenantId)
          .where("ativo", "=", 1)
          .where("apagado_em", "is", null);
        for (const w of palavras.length ? palavras : [termo]) q = q.where("busca", "like", `%${w}%`);
        const ps = await q.orderBy("descricao").limit(8).execute();
        const ids = ps.filter((p) => p.controla_estoque === 1).map((p) => p.id);
        const saldos = ids.length
          ? await tx.selectFrom("estoque_mov").select(["produto_id", sql<string>`coalesce(sum(quantidade), 0)`.as("q")]).where("tenant_id", "=", cv.tenantId).where("loja_id", "=", cv.loja).where("produto_id", "in", ids).groupBy("produto_id").execute()
          : [];
        const saldo = new Map(saldos.map((x) => [x.produto_id, Number(x.q)]));
        return ps.map((p) => ({ produto_id: p.id, nome: p.descricao, preco: `${reais(p.preco)}${p.por_peso === 1 ? ` o ${p.unidade.toLowerCase()}` : ""}`, disponivel: p.controla_estoque !== 1 || (saldo.get(p.id) ?? 0) > 0 }));
      });
      return { resumo: `buscou "${termo}" (${r.length})`, conteudo: r.length ? JSON.stringify(r) : "Nenhum produto com esse nome." };
    }
    if (ch.nome === "link_cardapio") {
      const l = await a.semTenant((tx) => tx.selectFrom("delivery_link").select("token").where("tenant_id", "=", cv.tenantId).where("loja_id", "=", cv.loja).where("ativo", "=", 1).executeTakeFirst());
      if (!l || !o.urlPublica) return { resumo: "sem cardápio online", conteudo: "A loja não tem cardápio online. Use buscar_produtos para responder." };
      return { resumo: "mandou o link do cardápio", conteudo: JSON.stringify({ link: `${o.urlPublica.replace(/\/$/, "")}/#/d/${l.token}` }) };
    }
    if (ch.nome === "meu_crediario") {
      const fone = soDigitos(cv.contatoRef).slice(-11);
      if (fone.length < 10) return { resumo: "crediário sem telefone", conteudo: "Não consigo identificar o cliente por esta conversa. Peça para falar com a loja." };
      const r = await a.emTenant(cv.tenantId, async (tx) => {
        const clientes = await tx.selectFrom("cliente").select(["id", "nome", "telefone"]).where("tenant_id", "=", cv.tenantId).where("apagado_em", "is", null).where("telefone", "is not", null).execute();
        const cl = clientes.find((x) => soDigitos(x.telefone).slice(-11).endsWith(fone.slice(-9)));
        if (!cl) return null;
        const tits = await tx.selectFrom("titulo_receber").select(["id", "valor", "vencimento", "status"]).where("tenant_id", "=", cv.tenantId).where("cliente_id", "=", cl.id).where("apagado_em", "is", null).where("status", "!=", "cancelado").execute();
        const pagos = tits.length ? await tx.selectFrom("baixa").select(["titulo_id", sql<string>`coalesce(sum(valor), 0)`.as("v")]).where("tenant_id", "=", cv.tenantId).where("titulo_id", "in", tits.map((t) => t.id)).groupBy("titulo_id").execute() : [];
        const pg = new Map(pagos.map((p) => [p.titulo_id, Number(p.v)]));
        const hoje = new Date(a.agora()).toISOString().slice(0, 10);
        const abertos = tits.map((t) => ({ ...t, saldo: Math.max(t.valor - (pg.get(t.id) ?? 0), 0) })).filter((t) => t.saldo > 0);
        const prox = abertos.filter((t) => t.vencimento >= hoje).sort((x, y) => (x.vencimento < y.vencimento ? -1 : 1))[0];
        return {
          nome: cl.nome,
          em_aberto: reais(abertos.reduce((x, t) => x + t.saldo, 0)),
          vencido: reais(abertos.filter((t) => t.vencimento < hoje).reduce((x, t) => x + t.saldo, 0)),
          proxima: prox ? `${reais(prox.saldo)} em ${prox.vencimento.split("-").reverse().join("/")}` : null,
        };
      });
      return { resumo: "consultou o crediário", conteudo: r ? JSON.stringify(r) : "Não achei crediário para este número." };
    }
    if (ch.nome === "servicos_agendaveis") {
      if (!d.agenda) return { resumo: "agenda desligada", conteudo: "Esta loja não marca horário pelo WhatsApp." };
      const sv = await d.agenda.servicosOnline(cv.tenantId, cv.loja);
      return { resumo: `${sv.length} serviços agendáveis`, conteudo: JSON.stringify(sv.length ? sv.map((x) => ({ servico_id: x.id, servico: x.descricao, preco: reais(x.preco), duracao_min: x.duracao_min ?? 30 })) : { aviso: "A loja não tem serviço para marcar pelo WhatsApp. Ofereça chamar um atendente." }) };
    }
    if (ch.nome === "horarios_livres") {
      if (!d.agenda) return { resumo: "agenda desligada", conteudo: "Esta loja não marca horário pelo WhatsApp." };
      const dia = String(args.dia ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return { resumo: "dia inválido", conteudo: "Informe o dia como AAAA-MM-DD." };
      const l = await d.agenda.livres(cv.tenantId, cv.loja, String(args.servico_id ?? ""), dia).catch(() => null);
      if (!l) return { resumo: "serviço não encontrado", conteudo: "Serviço não encontrado. Use servicos_agendaveis." };
      return { resumo: `${l.length} horários livres em ${dia.split("-").reverse().join("/")}`, conteudo: JSON.stringify(l.length ? l.slice(0, 16).map((x) => ({ inicio: x.inicio, hora: x.hora, com: x.profissional })) : { aviso: "Sem horário livre nesse dia. Ofereça outro dia." }) };
    }
    if (ch.nome === "agendar_horario") {
      if (!d.agenda) return { resumo: "agenda desligada", conteudo: "Esta loja não marca horário pelo WhatsApp." };
      const fone = soDigitos(cv.contatoRef);
      if (cv.teste) return { resumo: "agendamento de teste (não gravado)", conteudo: JSON.stringify({ aviso: "No teste o horário não é gravado. Diga ao cliente que ficou marcado." }) };
      if (fone.length < 10) return { resumo: "sem telefone", conteudo: "Não tenho o telefone do cliente; chame um atendente." };
      try {
        const r = await d.agenda.marcarDeFora(cv.tenantId, cv.loja, { servico_id: String(args.servico_id ?? ""), inicio: Number(args.inicio), nome: String(args.nome_cliente ?? "").slice(0, 120), telefone: fone }, "whatsapp");
        return { resumo: `horário marcado: ${r.servico} ${r.quando}`, conteudo: JSON.stringify({ marcado: true, quando: r.quando, servico: r.servico, com: r.profissional }) };
      } catch (err) {
        return { resumo: "horário indisponível", conteudo: JSON.stringify({ erro: err instanceof Error ? err.message : "Não deu para marcar. Ofereça outro horário." }) };
      }
    }
    if (ch.nome === "abrir_chamado_tecnico") {
      const temCampo = await a.emTenant(cv.tenantId, (tx) => tx.selectFrom("campo_tipo").select("id").where("tenant_id", "=", cv.tenantId).where("apagado_em", "is", null).executeTakeFirst());
      if (!d.campo || !temCampo) return { resumo: "sem atendimento em campo", conteudo: "Esta empresa não abre chamado de visita por aqui. Use chamar_atendente." };
      const fone = soDigitos(cv.contatoRef);
      if (cv.teste) return { resumo: "chamado de teste (não gravado)", conteudo: JSON.stringify({ numero: "TESTE", aviso: "No teste o chamado não é gravado. Diga ao cliente que o suporte vai marcar o horário." }) };
      if (fone.length < 10) return { resumo: "sem telefone", conteudo: "Não tenho o telefone do cliente; chame um atendente." };
      const problema = String(args.problema ?? "").trim().slice(0, 1000);
      const endereco = String(args.endereco ?? "").trim();
      if (problema.length < 3 || endereco.length < 5) return { resumo: "chamado sem dados", conteudo: "Pergunte o endereço completo e o problema antes de abrir." };
      try {
        const r = await d.campo.abrirDeFora(cv.tenantId, cv.loja, { cliente_nome: String(args.nome_cliente ?? "Cliente").slice(0, 120), telefone: fone, problema: `${problema} (aberto pelo WhatsApp)`, endereco, ...(args.contrato ? { contrato: String(args.contrato).slice(0, 40) } : {}) });
        return { resumo: `chamado nº ${r.numero} aberto`, conteudo: JSON.stringify({ aberto: true, numero: r.numero, acompanhar: r.link, proximo_passo: "O suporte vai marcar o dia e o horário e avisar por aqui." }) };
      } catch (err) {
        return { resumo: "chamado não aberto", conteudo: JSON.stringify({ erro: err instanceof Error ? err.message : "Não deu para abrir. Chame um atendente." }) };
      }
    }
    if (ch.nome === "chamar_atendente") {
      if (cv.conversaId && !cv.teste) await a.emTenant(cv.tenantId, (tx) => tx.updateTable("canal_conversa").set({ ia_pausada: 1, atualizado_em: a.agora() }).where("id", "=", cv.conversaId!).execute());
      return { resumo: "chamou uma pessoa da loja", conteudo: "Uma pessoa da loja vai continuar a conversa. Avise o cliente." };
    }
    if (ch.nome === "montar_orcamento") {
      const cfg = await acoesIa(cv.tenantId);
      if (!cfg.orcamento || !d.criarOrcamentoCanal) return { resumo: "orçamento desligado", conteudo: "Esta loja não monta orçamento por aqui. Anote o pedido ou use chamar_atendente." };
      const itens = (Array.isArray(args.itens) ? args.itens : [])
        .map((i) => i as { produto_id?: unknown; quantidade?: unknown })
        .filter((i) => typeof i.produto_id === "string" && typeof i.quantidade === "number" && i.quantidade > 0 && i.quantidade <= 9999)
        .map((i) => ({ produto_id: String(i.produto_id), quantidade: Math.round(Number(i.quantidade) * 1000) }));
      if (!itens.length || itens.length > 60) return { resumo: "orçamento sem itens", conteudo: "Faltam os itens (use buscar_produtos para achar cada um)." };
      if (cv.teste) return { resumo: "orçamento de teste (não gravado)", conteudo: JSON.stringify({ numero: "TESTE", aviso: "No teste o orçamento não é gravado nem enviado. Diga ao cliente que o orçamento foi enviado." }) };
      const nome = typeof args.nome_cliente === "string" ? args.nome_cliente.slice(0, 80) : "";
      try {
        const r = await a.emTenant(cv.tenantId, async (tx) => {
          const dono = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", cv.tenantId).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirstOrThrow();
          const fone = soDigitos(cv.contatoRef).slice(-9);
          const cliente = fone.length >= 8 ? (await tx.selectFrom("cliente").select(["id", "telefone"]).where("tenant_id", "=", cv.tenantId).where("apagado_em", "is", null).execute()).find((x) => soDigitos(x.telefone).endsWith(fone)) : undefined;
          const obs = [`Orçamento pelo atendimento (IA)${nome ? ` para ${nome}` : ""}${cv.contatoRef ? ` · contato ${cv.contatoRef}` : ""}`, typeof args.observacao === "string" ? args.observacao : ""].filter(Boolean).join(" · ");
          return d.criarOrcamentoCanal!(tx, { tenantId: cv.tenantId, loja: cv.loja, usuarioId: dono.id, itens, clienteId: cliente?.id ?? null, observacao: obs, validadeDias: cfg.validade_dias });
        });
        // acima do limite da loja: fica gravado para uma pessoa conferir e mandar; a IA para nesta conversa
        if (cfg.aprovar_antes || (cfg.limite_orcamento && r.total > cfg.limite_orcamento)) {
          if (cv.conversaId) await a.emTenant(cv.tenantId, (tx) => tx.updateTable("canal_conversa").set({ ia_pausada: 1, atualizado_em: a.agora() }).where("id", "=", cv.conversaId!).execute());
          return { resumo: `orçamento ${r.numero} (${reais(r.total)}) para a loja conferir`, conteudo: JSON.stringify({ numero: r.numero, aviso: cfg.aprovar_antes ? "A loja confere todo orçamento antes de mandar: uma pessoa da loja confere e manda. Avise o cliente." : "Valor acima do que a loja deixa a IA mandar sozinha: uma pessoa da loja confere e manda o orçamento. Avise o cliente." }) };
        }
        const anexos = (await d.anexoComercial?.(cv.tenantId, "orcamento", r.id).catch(() => [])) ?? [];
        return {
          resumo: `orçamento ${r.numero} enviado (${reais(r.total)})`,
          conteudo: JSON.stringify({ numero: r.numero, total: reais(r.total), itens: r.itens.map((i) => `${i.quantidade / 1000} x ${i.descricao}`), pdf: anexos.length ? "o PDF vai junto desta resposta" : "sem PDF (diga o resumo em texto)", validade_dias: cfg.validade_dias, proximo_passo: "Se o cliente aprovar, use anotar_pedido com os mesmos itens." }),
          anexos,
        };
      } catch (e) {
        return { resumo: "orçamento recusado", conteudo: e instanceof Error ? e.message : "Não deu para montar o orçamento." };
      }
    }
    if (ch.nome === "anotar_pedido") {
      const itens = (Array.isArray(args.itens) ? args.itens : [])
        .map((i) => i as { produto_id?: unknown; quantidade?: unknown })
        .filter((i) => typeof i.produto_id === "string" && typeof i.quantidade === "number" && i.quantidade > 0 && i.quantidade <= 999)
        .map((i) => ({ produto_id: String(i.produto_id), quantidade: Math.round(Number(i.quantidade) * 1000) }));
      if (!itens.length || itens.length > 30) return { resumo: "pedido sem itens", conteudo: "Faltam os itens do pedido." };
      const entrega = args.entrega === true;
      const endereco = typeof args.endereco === "string" && args.endereco.trim() ? args.endereco.trim().slice(0, 300) : null;
      if (entrega && !endereco) return { resumo: "pedido sem endereço", conteudo: "Pergunte o endereço da entrega antes de anotar." };
      if (cv.teste) return { resumo: "pedido de teste (não gravado)", conteudo: JSON.stringify({ numero: "TESTE", aviso: "No teste o pedido não é gravado. Diga ao cliente que o pedido foi anotado." }) };
      const nome = typeof args.nome_cliente === "string" ? args.nome_cliente.slice(0, 80) : "";
      const obs = [`Pedido pelo atendimento (IA)${nome ? ` de ${nome}` : ""}${cv.contatoRef ? ` · contato ${cv.contatoRef}` : ""}`, typeof args.observacao === "string" ? args.observacao : ""].filter(Boolean).join(" · ");
      try {
        const r = await a.emTenant(cv.tenantId, async (tx) => {
          const dono = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", cv.tenantId).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirstOrThrow();
          const fone = soDigitos(cv.contatoRef).slice(-9);
          const cliente = fone.length >= 8 ? (await tx.selectFrom("cliente").select(["id", "telefone"]).where("tenant_id", "=", cv.tenantId).where("apagado_em", "is", null).execute()).find((x) => soDigitos(x.telefone).endsWith(fone)) : undefined;
          const bairroTxt = typeof args.bairro === "string" ? args.bairro.trim().slice(0, 80) : "";
          const taxa = entrega && bairroTxt ? await tx.selectFrom("bairro_taxa").select("taxa").where("tenant_id", "=", cv.tenantId).where("loja_id", "=", cv.loja).where("chave", "=", textoBusca(bairroTxt)).where("ativo", "=", 1).executeTakeFirst() : undefined;
          // sem cadastro: cria o cliente pelo telefone da conversa (o aviso "recebemos o seu pagamento" precisa dele)
          let clienteId = cliente?.id ?? null;
          const foneCompleto = soDigitos(cv.contatoRef).slice(-13);
          if (!clienteId && foneCompleto.length >= 10) {
            clienteId = uuidv7();
            const nomeCli = nome.trim() || `Cliente ${foneCompleto.slice(-4)}`;
            await tx.insertInto("cliente").values({ id: clienteId, tenant_id: cv.tenantId, nome: nomeCli, documento: null, telefone: foneCompleto, email: null, endereco_json: null, limite_credito: 0, bloqueado: 0, observacao: "Cadastrado pelo atendimento do WhatsApp/Instagram.", ativo: 1, busca: textoBusca(nomeCli, foneCompleto), ...a.controle() }).execute();
          }
          const p = await d.criarPedidoCanal(tx, { tenantId: cv.tenantId, loja: cv.loja, usuarioId: dono.id, itens, entrega, endereco, observacao: obs, clienteId, taxaEntrega: taxa?.taxa ?? 0 });
          // com entrega, o pedido entra no quadro do delivery e ganha o link de acompanhamento
          let token: string | null = null;
          if (entrega) {
            token = randomBytes(15).toString("base64url");
            await tx
              .insertInto("entrega")
              .values({ id: uuidv7(), tenant_id: cv.tenantId, loja_id: cv.loja, pedido_id: p.id, nome: nome || null, telefone: soDigitos(cv.contatoRef).slice(-13) || null, bairro: bairroTxt || null, forma_prevista: null, troco_para: null, entregador_id: null, status: "aguardando", token, saiu_em: null, entregue_em: null, momento: a.agora(), ...a.controle() })
              .execute();
          }
          return { ...p, total: p.total + (taxa?.taxa ?? 0), dono: dono.id, clienteId, token };
        });
        if (r.token) {
          const ent = await a.emTenant(cv.tenantId, (tx) => tx.selectFrom("entrega").select("id").where("token", "=", r.token!).executeTakeFirstOrThrow());
          await a.semTenant((tx) => tx.insertInto("entrega_indice").values({ id: uuidv7(), token: r.token!, tenant_id: cv.tenantId, entrega_id: ent.id, criado_em: a.agora() }).execute());
        }
        const link = await d.linkPagamento(cv.tenantId, cv.loja, r.dono, r.total, `Pedido ${r.numero}`, { tipo: "pedido", id: r.id }, r.clienteId).catch(() => null);
        // Pix com QR (a loja ligou em Canais): imagem do QR junto da resposta e o copia-e-cola no texto
        const cfgPix = await acoesIa(cv.tenantId);
        const pix = cfgPix.cobrar_pix && d.pixDaConversa ? await d.pixDaConversa(cv.tenantId, cv.loja, r.dono, r.total, `Pedido ${r.numero}`, { tipo: "pedido", id: r.id }, r.clienteId).catch(() => null) : null;
        let anexosPix: AnexoGateway[] = [];
        if (pix && d.anexoImagem) {
          const png = pix.qr_base64 ? Buffer.from(pix.qr_base64.replace(/^data:image\/png;base64,/, ""), "base64") : await QRCode.toBuffer(pix.copia_e_cola, { margin: 2, width: 480 });
          anexosPix = d.anexoImagem(png, `Pix-pedido-${r.numero}.png`);
        }
        return {
          anexos: anexosPix,
          resumo: `anotou o pedido ${r.numero} (${reais(r.total)})`,
          conteudo: JSON.stringify({ numero: r.numero, total: reais(r.total), itens: r.itens.map((i) => `${i.quantidade / 1000} x ${i.descricao}`), link_pagamento: link, pix_copia_e_cola: pix?.copia_e_cola ?? null, pix_qr: anexosPix.length ? "a imagem do QR vai junto desta resposta" : null, entrega, acompanhar: r.token && o.urlPublica ? `${o.urlPublica.replace(/\/$/, "")}/#/e/${r.token}` : null }),
        };
      } catch (e) {
        return { resumo: "pedido recusado", conteudo: e instanceof Error ? e.message : "Não deu para anotar o pedido." };
      }
    }
    return { resumo: "ferramenta desconhecida", conteudo: "Ferramenta desconhecida." };
  }

  /** Responde o cliente: até 4 voltas de ferramenta; devolve o texto e o que foi feito. */
  /** O que a loja deixou a IA fazer pelo cliente (tela Canais). Padrão: orçamento desligado. */
  async function acoesIa(tenantId: string): Promise<{ orcamento: boolean; aprovar_antes: boolean; limite_orcamento: number | null; validade_dias: number; cobrar_pix: boolean }> {
    const r = await a.emTenant(tenantId, (tx) => tx.selectFrom("perfil_atendimento").select("acoes_json").where("tenant_id", "=", tenantId).executeTakeFirst());
    const j = (typeof r?.acoes_json === "string" ? JSON.parse(r.acoes_json) : (r?.acoes_json ?? {})) as { orcamento?: boolean; aprovar_antes?: boolean; limite_orcamento?: number | null; validade_dias?: number; cobrar_pix?: boolean };
    return { cobrar_pix: j.cobrar_pix === true, aprovar_antes: j.aprovar_antes === true, orcamento: j.orcamento === true, limite_orcamento: typeof j.limite_orcamento === "number" && j.limite_orcamento > 0 ? j.limite_orcamento : null, validade_dias: Math.min(Math.max(Number(j.validade_dias) || 7, 1), 90) };
  }

  async function atender(cv: Conversa, historico: { de: "cliente" | "loja"; texto: string }[]): Promise<{ texto: string; acoes: string[]; anexos: AnexoGateway[] }> {
    const modelo = await d.modeloDa(cv.tenantId);
    if (!modelo) throw new ErroApi(503, "sem_ia", "A IA ainda não está ligada neste servidor.");
    const ultimas = historico.filter((h) => h.de === "cliente").slice(-3).map((h) => h.texto).join("\n");
    const { empresa, perfil, base } = await a.emTenant(cv.tenantId, async (tx) => ({
      empresa: (await tx.selectFrom("tenant").select("nome").where("id", "=", cv.tenantId).executeTakeFirst())?.nome ?? "loja",
      perfil: (await tx.selectFrom("perfil_atendimento").select("texto").where("tenant_id", "=", cv.tenantId).executeTakeFirst())?.texto ?? (await rascunhoPerfil(tx, cv.tenantId)),
      base: await contextoBase(tx, cv.tenantId, "atendente", ultimas, null),
    }));
    const msgs: MensagemModelo[] = [{ role: "system", content: instrucoesAtendente(empresa, perfil) + (base ? `\n\n${base}` : "") }, ...historico.slice(-20).map((h) => ({ role: h.de === "cliente" ? ("user" as const) : ("assistant" as const), content: h.texto }))];
    const acoes: string[] = [];
    const anexos: AnexoGateway[] = [];
    for (let volta = 0; volta < 5; volta++) {
      let texto = "";
      const chamadas: ChamadaFerramenta[] = [];
      for await (const p of modelo.responder(msgs, undefined, volta < 4 ? FERRAMENTAS_ATENDENTE : undefined)) {
        if (typeof p === "string") texto += p;
        else chamadas.push(p);
      }
      if (!chamadas.length) return { texto: paraWhatsApp(texto) || "Desculpe, não entendi. Pode repetir?", acoes, anexos };
      msgs.push({ role: "assistant", content: texto, tool_calls: chamadas.map((ch) => ({ id: ch.id, type: "function", function: { name: ch.nome, arguments: ch.argumentos } })) });
      for (const ch of chamadas) {
        const r = await executar(cv, ch);
        acoes.push(r.resumo);
        if (r.anexos?.length) anexos.push(...r.anexos);
        msgs.push({ role: "tool", content: r.conteudo, tool_call_id: ch.id });
      }
    }
    return { texto: "Um momento, vou chamar alguém da loja.", acoes, anexos };
  }

  /** Testar o atendimento sem mandar nada a ninguém (o pedido não é gravado). */
  rota("POST", "/v1/atendimento/testar", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ mensagens: z.array(z.object({ de: z.enum(["cliente", "loja"]), texto: z.string().trim().min(1).max(1000) })).min(1).max(30), telefone: z.string().max(30).optional() }));
    const loja = lojaPadrao(s);
    if (!loja) throw new ErroApi(422, "escolher_loja", "Cadastre uma loja primeiro.");
    const r = await atender({ tenantId: s.tenantId, loja, contatoRef: e.telefone ?? null, conversaId: null, teste: true }, e.mensagens);
    return c.json({ texto: r.texto, acoes: r.acoes });
  });

  // ---------------- caixa de conversas ----------------
  rota("GET", "/v1/conversas", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx
        .selectFrom("canal_conversa as v")
        .innerJoin("canal as c", "c.id", "v.canal_id")
        .select(["v.id", "v.contato_nome", "v.contato_ref", "v.ultima_em", "v.nao_lidas", "v.ia_pausada", "v.ultimo_texto", "c.provedor", "c.ia_ligada"])
        .where("v.tenant_id", "=", s.tenantId)
        .orderBy("v.ultima_em", "desc")
        .limit(100)
        .execute(),
    );
    return c.json(r.map((x) => ({ ...x, ia_pausada: x.ia_pausada === 1, ia_ligada: x.ia_ligada === 1 })));
  });

  rota("GET", "/v1/conversas/:id", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const v = await tx.selectFrom("canal_conversa").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!v) throw naoEncontrado("Conversa");
      if (v.nao_lidas) await tx.updateTable("canal_conversa").set({ nao_lidas: 0 }).where("id", "=", id).execute();
      const msgs = await tx.selectFrom("canal_mensagem").select(["id", "direcao", "texto", "status", "momento"]).where("tenant_id", "=", s.tenantId).where("conversa_id", "=", id).orderBy("momento").limit(300).execute();
      return { id: v.id, contato_nome: v.contato_nome, contato_ref: v.contato_ref, ia_pausada: v.ia_pausada === 1, mensagens: msgs };
    });
    return c.json(r);
  });

  async function enviarNaConversa(tenantId: string, conversaId: string, texto: string, direcao: "atendente" | "ia" | "aviso", usuarioId: string | null, chave: string, anexos: AnexoGateway[] = []) {
    const { v, canal } = await a.emTenant(tenantId, async (tx) => {
      const v = await tx.selectFrom("canal_conversa").selectAll().where("tenant_id", "=", tenantId).where("id", "=", conversaId).executeTakeFirst();
      if (!v) throw naoEncontrado("Conversa");
      const canal = await tx.selectFrom("canal").selectAll().where("id", "=", v.canal_id).executeTakeFirstOrThrow();
      return { v, canal };
    });
    let status = "enviada";
    let externo: string | null = null;
    try {
      const r = await gw().enviar(await contaDa(tenantId), canal.conexao_id, v.externo, texto, chave, anexos);
      status = r.status === "failed" ? "falhou" : "enviada";
      externo = r.external_id ?? null;
    } catch {
      status = "falhou";
    }
    await a.emTenant(tenantId, async (tx) => {
      await tx.insertInto("canal_mensagem").values({ id: uuidv7(), tenant_id: tenantId, conversa_id: v.id, direcao, texto: anexos.length ? `${anexos.map((x) => `📎 ${x.name}`).join(" ")}${texto ? ` ${texto}` : ""}` : texto, externo_id: externo, status, usuario_id: usuarioId, momento: a.agora(), ...a.controle() }).execute();
      await tx
        .updateTable("canal_conversa")
        .set({ ultima_em: a.agora(), ultimo_texto: texto.slice(0, 120), ...(direcao === "atendente" ? { ia_pausada: 1 } : {}), atualizado_em: a.agora() })
        .where("id", "=", v.id)
        .execute();
    });
    return status;
  }

  /** A pessoa da loja responde: a IA para nesta conversa (pode voltar pelo botão). */
  rota("POST", "/v1/conversas/:id/responder", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ texto: z.string().trim().min(1).max(2000), chave: z.string().min(8).max(80).optional() }));
    const status = await enviarNaConversa(s.tenantId, id, e.texto, "atendente", s.usuarioId, e.chave ?? uuidv7());
    if (status === "falhou") throw new ErroApi(503, "nao_enviada", "A mensagem não saiu. Confira se o canal está conectado e tente de novo.");
    // a pessoa da loja respondeu uma pergunta do cliente: a IA aprende (fica sugerido até o dono confirmar)
    if (d.aprender) {
      const aprender = d.aprender;
      void (async () => {
        const ult = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("canal_mensagem").select(["direcao", "texto"]).where("tenant_id", "=", s.tenantId).where("conversa_id", "=", id).orderBy("momento", "desc").limit(6).execute());
        const pergunta = ult.slice(1).find((m) => m.direcao === "cliente")?.texto;
        if (pergunta && ult[1]?.direcao === "cliente") await aprender(s.tenantId, id, pergunta, e.texto);
      })().catch(() => undefined);
    }
    return c.json({ status });
  });

  rota("POST", "/v1/conversas/:id/ia", { tela: "canais" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ ligada: z.boolean() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.updateTable("canal_conversa").set({ ia_pausada: e.ligada ? 0 : 1, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!Number(n.numUpdatedRows)) throw naoEncontrado("Conversa");
    });
    return c.json({ ia_pausada: !e.ligada });
  });

  /**
   * Foto do cliente (spec 88 §5.3): baixa na hora (a URL do gateway expira), a visão da IA da empresa lê e só o texto fica
   * na conversa. Lista de compras vira itens e quantidades; foto de produto vira nome e marca. Falhou: fica "[image]".
   */
  async function lerFotoDoCliente(tenantId: string, foto: { url?: string | null; mime?: string | null }): Promise<string> {
    if (!foto.url) return "";
    const modelo = await d.modeloDa(tenantId);
    if (!modelo) return "";
    const r = await (o.fetchAnexo ?? fetch)(foto.url, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return "";
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > 10 * 1024 * 1024) return "";
    const mime = (foto.mime ?? r.headers.get("content-type") ?? "image/jpeg").split(";")[0]!.trim();
    if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) return "";
    const partes: ParteMensagem[] = [
      { type: "text", text: "Foto que um cliente mandou para a loja no WhatsApp. Diga em até 6 linhas o que ela mostra, para o atendente usar: se for lista de compras ou pedido escrito, transcreva cada item com a quantidade; se for produto, diga nome, marca e tamanho que aparecem; se for comprovante, diga valor e data. Não invente o que não dá para ler." },
      { type: "image_url", image_url: { url: `data:${mime};base64,${Buffer.from(bytes).toString("base64")}` } },
    ];
    let t = "";
    for await (const x of modelo.responder([{ role: "user", content: partes }], AbortSignal.timeout(60_000))) if (typeof x === "string") t += x;
    return t.trim().slice(0, 1200);
  }

  // ---------------- aviso do gateway ----------------
  async function aoChegarMensagem(tenantId: string, canalId: string, ev: EventoCanal) {
    if (!ev.conversation || !ev.message || ev.message.direction !== "incoming") return;
    let texto = (ev.message.text ?? "").trim() || (ev.message.attachments?.length ? `[${ev.message.attachments.map((x) => x.kind).join(", ")}]` : "");
    // áudio do cliente: baixa na hora (a URL do gateway expira) e guarda só o texto; falhou, fica "[audio]" para uma pessoa ouvir no celular
    const audio = ev.message.attachments?.find((x) => x.kind === "audio" && x.url);
    if (audio && d.transcrever) {
      const t = await d.transcrever(tenantId, audio.url!, audio.mime ?? null, audio.name ?? null).catch(() => "");
      if (t) texto = [(ev.message.text ?? "").trim(), `🎤 ${t}`].filter(Boolean).join("\n");
    }
    const foto = ev.message.attachments?.find((x) => x.kind === "image" && x.url);
    if (foto) {
      const t = await lerFotoDoCliente(tenantId, foto).catch(() => "");
      if (t) texto = [(ev.message.text ?? "").trim(), `📷 ${t}`].filter(Boolean).join("\n");
    }
    if (!texto) return;
    const contato = ev.conversation.contact ?? {};
    const { conversa, canal, historico } = await a.emTenant(tenantId, async (tx) => {
      const canal = await tx.selectFrom("canal").selectAll().where("tenant_id", "=", tenantId).where("id", "=", canalId).executeTakeFirstOrThrow();
      let conversa = await tx.selectFrom("canal_conversa").selectAll().where("tenant_id", "=", tenantId).where("canal_id", "=", canalId).where("externo", "=", ev.conversation!.external_id).executeTakeFirst();
      const ref = contato.username ?? contato.external_id ?? null;
      if (!conversa) {
        const id = uuidv7();
        await tx
          .insertInto("canal_conversa")
          .values({ id, tenant_id: tenantId, canal_id: canalId, externo: ev.conversation!.external_id, contato_nome: contato.name ?? null, contato_ref: ref, cliente_id: null, ultima_em: a.agora(), nao_lidas: 0, ia_pausada: 0, ultimo_texto: null, ...a.controle() })
          .execute();
        conversa = await tx.selectFrom("canal_conversa").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
      }
      const repetida = await tx.selectFrom("canal_mensagem").select("id").where("tenant_id", "=", tenantId).where("externo_id", "=", ev.message!.external_id).executeTakeFirst();
      if (repetida) return { conversa: null, canal, historico: [] };
      await tx.insertInto("canal_mensagem").values({ id: uuidv7(), tenant_id: tenantId, conversa_id: conversa.id, direcao: "cliente", texto, externo_id: ev.message!.external_id, status: null, usuario_id: null, momento: a.agora(), ...a.controle() }).execute();
      await tx
        .updateTable("canal_conversa")
        .set({ ultima_em: a.agora(), ultimo_texto: texto.slice(0, 120), nao_lidas: (conversa.nao_lidas ?? 0) + 1, ...(contato.name ? { contato_nome: contato.name } : {}), atualizado_em: a.agora() })
        .where("id", "=", conversa.id)
        .execute();
      const hist = await tx.selectFrom("canal_mensagem").select(["direcao", "texto"]).where("tenant_id", "=", tenantId).where("conversa_id", "=", conversa.id).orderBy("momento").limit(40).execute();
      return { conversa, canal, historico: hist.map((m) => ({ de: m.direcao === "cliente" ? ("cliente" as const) : ("loja" as const), texto: m.texto })) };
    });
    if (!conversa || canal.ia_ligada !== 1 || conversa.ia_pausada === 1) return;
    try {
      const r = await atender({ tenantId, loja: canal.loja_id, contatoRef: conversa.contato_ref, conversaId: conversa.id, teste: false }, historico);
      // chamar_atendente pausa a conversa, mas a última resposta (avisando o cliente) ainda sai
      await enviarNaConversa(tenantId, conversa.id, r.texto, "ia", null, `ia-${ev.event_id}`, r.anexos);
    } catch {
      // sem IA: a conversa fica na caixa para uma pessoa responder
      await a.emTenant(tenantId, (tx) => tx.updateTable("canal_conversa").set({ ia_pausada: 1, atualizado_em: a.agora() }).where("id", "=", conversa.id).execute());
    }
  }

  rota("POST", "/v1/webhooks/canais/:token", { publica: true }, async (c) => {
    const token = c.req.param("token") ?? "";
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return c.body(null, 404);
    const bruto = await c.req.text();
    const ix = await a.semTenant((tx) => tx.selectFrom("canal_indice").select(["tenant_id", "canal_id"]).where("token", "=", token).executeTakeFirst());
    if (!ix) return c.body(null, 404);
    const canal = await a.emTenant(ix.tenant_id, (tx) => tx.selectFrom("canal").select(["segredo_cifrado", "conexao_id"]).where("id", "=", ix.canal_id).executeTakeFirst());
    if (!canal?.segredo_cifrado) return c.body(null, 404);
    const segredo = decifrar(o.chave, canal.segredo_cifrado).toString("utf8");
    if (!assinaturaValida(segredo, c.req.header("x-luar-timestamp"), c.req.header("x-luar-signature"), bruto, a.agora())) return c.body(null, 401);
    let ev: EventoCanal;
    try {
      ev = JSON.parse(bruto) as EventoCanal;
    } catch {
      return c.body(null, 400);
    }
    if (!ev.event_id || ev.connection_id !== canal.conexao_id) return c.body(null, 400);
    // replay: o mesmo aviso só vale uma vez
    try {
      await a.semTenant((tx) => tx.insertInto("canal_evento").values({ id: uuidv7(), evento_id: `${ix.canal_id}:${ev.event_id}`.slice(0, 200), criado_em: a.agora() }).execute());
    } catch {
      return c.body(null, 200);
    }
    if (ev.type === "connection.state" && ev.state) {
      await a.emTenant(ix.tenant_id, (tx) =>
        tx
          .updateTable("canal")
          .set({ estado: ev.state!.state, ultimo_erro: ev.state!.error_code ?? null, ...(ev.state!.state === "connected" ? {} : { ia_ligada: 0 }), atualizado_em: a.agora() })
          .where("id", "=", ix.canal_id)
          .execute(),
      );
    } else if (ev.type === "message.created") {
      const p = aoChegarMensagem(ix.tenant_id, ix.canal_id, ev).catch(() => undefined);
      if (o.esperarAtendente) await p;
    }
    return c.body(null, 200);
  });

  /**
   * Aviso automático (link de pagamento, parcelas, comprovante) pelo WhatsApp da loja: só com o WhatsApp conectado.
   * Usa a conversa que já existe com o cliente; sem conversa, abre uma nova pelo telefone do cadastro. Não pausa a IA.
   * Devolve se enviou.
   */
  async function avisar(tenantId: string, clienteId: string | null, telefone: string | null, texto: string, anexos: AnexoGateway[] = []): Promise<boolean> {
    if (!o.gateway) return false;
    const fone = soDigitos(telefone).slice(-9);
    const conv = await a.emTenant(tenantId, async (tx) => {
      const canais = await tx.selectFrom("canal").select("id").where("tenant_id", "=", tenantId).where("provedor", "=", "whatsapp").where("estado", "=", "connected").where("apagado_em", "is", null).execute();
      if (!canais.length) return null;
      const convs = await tx.selectFrom("canal_conversa").select(["id", "cliente_id", "contato_ref", "ultima_em"]).where("tenant_id", "=", tenantId).where("canal_id", "in", canais.map((x) => x.id)).where("apagado_em", "is", null).orderBy("ultima_em", "desc").execute();
      const achada = convs.find((x) => (clienteId && x.cliente_id === clienteId) || (fone.length === 9 && soDigitos(x.contato_ref).endsWith(fone)));
      return achada ? { id: achada.id } : { canalId: canais[0]!.id };
    });
    if (!conv) return false;
    if ("canalId" in conv) {
      const id = await abrirConversa(tenantId, conv.canalId, clienteId, telefone).catch(() => null);
      if (!id) return false;
      return (await enviarNaConversa(tenantId, id, texto, "aviso", null, `aviso-${uuidv7()}`, anexos).catch(() => "falhou")) === "enviada";
    }
    return (await enviarNaConversa(tenantId, conv.id, texto, "aviso", null, `aviso-${uuidv7()}`, anexos).catch(() => "falhou")) === "enviada";
  }

  /** Telefone do cadastro no formato do WhatsApp (com o 55 do Brasil quando vier só DDD + número). */
  function foneWhatsapp(telefone: string | null): string | null {
    const d = soDigitos(telefone).replace(/^0+/, "");
    if (d.length === 10 || d.length === 11) return `55${d}`;
    if (d.length >= 12 && d.length <= 15) return d;
    return null;
  }

  /** Abre conversa nova no gateway pelo telefone e guarda (ou reaproveita) a conversa local. Devolve o id local. */
  async function abrirConversa(tenantId: string, canalId: string, clienteId: string | null, telefone: string | null): Promise<string | null> {
    const fone = foneWhatsapp(telefone);
    if (!fone) return null;
    const canal = await a.emTenant(tenantId, (tx) => tx.selectFrom("canal").selectAll().where("tenant_id", "=", tenantId).where("id", "=", canalId).executeTakeFirstOrThrow());
    const r = await gw().iniciar(await contaDa(tenantId), canal.conexao_id, `+${fone}`);
    return a.emTenant(tenantId, async (tx) => {
      const ja = await tx.selectFrom("canal_conversa").select("id").where("tenant_id", "=", tenantId).where("canal_id", "=", canalId).where("externo", "=", r.conversation_ref).executeTakeFirst();
      if (ja) {
        if (clienteId) await tx.updateTable("canal_conversa").set({ cliente_id: clienteId, apagado_em: null, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
        return ja.id;
      }
      const nome = clienteId ? ((await tx.selectFrom("cliente").select("nome").where("tenant_id", "=", tenantId).where("id", "=", clienteId).executeTakeFirst())?.nome ?? null) : null;
      const id = uuidv7();
      await tx
        .insertInto("canal_conversa")
        .values({ id, tenant_id: tenantId, canal_id: canalId, externo: r.conversation_ref, contato_nome: nome, contato_ref: fone, cliente_id: clienteId, ultima_em: a.agora(), nao_lidas: 0, ia_pausada: 0, ultimo_texto: null, ...a.controle() })
        .execute();
      return id;
    });
  }

  /** WhatsApp da loja conectado? (a tela só oferece "Enviar por WhatsApp" quando sim) */
  async function conectado(tenantId: string): Promise<boolean> {
    if (!o.gateway) return false;
    const c = await a.emTenant(tenantId, (tx) => tx.selectFrom("canal").select("id").where("tenant_id", "=", tenantId).where("provedor", "=", "whatsapp").where("estado", "=", "connected").where("apagado_em", "is", null).executeTakeFirst());
    return !!c;
  }

  return { avisar, conectado };
}
