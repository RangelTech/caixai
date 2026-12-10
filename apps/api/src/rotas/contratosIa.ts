/**
 * Caminho B dos contratos (spec 92 §2.2 e §3): o Sócio conversa (texto ou voz), preenche a Ficha e redige; o
 * validador do core acusa os riscos; "Ajustar sozinho" corrige o que o código sabe corrigir e a IA reescreve o texto.
 * A IA nunca inventa nome, documento, valor, placa ou endereço: falta dado, pergunta. Não é aconselhamento jurídico.
 */
import { ajustarFicha, TIPOS_CONTRATO, uuidv7, validarFicha, type FichaContrato } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi } from "../erros.js";
import type { ModeloIa } from "../servicos/ia.js";

const Parte = z.object({ papel: z.string().max(60).default("Parte"), nome: z.string().max(120).default(""), documento: z.string().max(20).nullable().optional(), pj: z.boolean().optional(), representante: z.string().max(120).nullable().optional(), menor: z.boolean().optional(), casado: z.boolean().optional(), email: z.string().max(120).nullable().optional(), telefone: z.string().max(30).nullable().optional() });
const Ficha = z.object({
  tipo: z.enum(TIPOS_CONTRATO).catch("outro"),
  consumidor: z.boolean().optional(),
  partes: z.array(Parte).max(12).default([]),
  objeto: z.object({ descricao: z.string().max(2000).default(""), valor_centavos: z.number().int().nullable().optional(), placa: z.string().max(10).nullable().optional(), renavam: z.string().max(20).nullable().optional(), chassi: z.string().max(30).nullable().optional(), imovel_matricula: z.string().max(40).nullable().optional() }).default({ descricao: "" }),
  pagamento: z.object({ total_centavos: z.number().int().nullable().optional(), parcelas: z.array(z.object({ valor_centavos: z.number().int(), vencimento: z.string().max(20).nullable().optional() })).max(120).optional(), forma: z.string().max(60).nullable().optional() }).nullable().optional(),
  prazo: z.string().max(200).nullable().optional(),
  multa_pct: z.number().min(0).max(100).nullable().optional(),
  foro: z.string().max(120).nullable().optional(),
  testemunhas: z.number().int().min(0).max(10).optional(),
  pendencias: z.array(z.string().max(200)).max(20).optional(),
});

const VAZIA: FichaContrato = { tipo: "outro", partes: [], objeto: { descricao: "" }, pendencias: [] };

function jsonDe(txt: string): unknown {
  const m = /\{[\s\S]*\}/.exec(txt);
  try {
    return m ? JSON.parse(m[0]) : null;
  } catch {
    return null;
  }
}
async function perguntar(modelo: ModeloIa, sistema: string, usuario: string): Promise<string> {
  let txt = "";
  for await (const p of modelo.responder([{ role: "system", content: sistema }, { role: "user", content: usuario }])) if (typeof p === "string") txt += p;
  return txt;
}

/** Parecer de 4 a 6 linhas, montado pelo código a partir dos alertas (o que está certo, o que decidir). */
const NOME_TIPO: Record<string, string> = { prestacao_servico: "prestação de serviço", locacao_imovel: "locação de imóvel", locacao_bem: "locação de bem", compra_venda_bem: "compra e venda", compra_venda_veiculo: "compra e venda de veículo", compra_venda_imovel: "compra e venda de imóvel", confissao_divida: "confissão de dívida", servicos_educacionais: "prestação de serviços educacionais", confidencialidade: "confidencialidade", outro: "contrato" };

export function parecer(f: FichaContrato, alertas: ReturnType<typeof validarFicha>) {
  const b = alertas.filter((x) => x.nivel === "bloqueante");
  const linhas = [
    `Contrato de ${NOME_TIPO[f.tipo] ?? "contrato"} entre ${f.partes.map((p) => p.nome || p.papel).join(" e ") || "partes a definir"}.`,
    b.length ? `${b.length} ponto(s) impedem enviar: ${b.map((x) => x.mensagem).join(" ")}` : "Nada impede o envio.",
    alertas.length - b.length ? `${alertas.length - b.length} aviso(s) para decidir.` : "Sem avisos.",
    "Isto não é aconselhamento jurídico: em caso de dúvida, consulte um advogado.",
  ];
  return linhas.join(" ");
}

export function registrarContratosIa(
  { a, rota, corpo, idDaRota }: Contexto,
  o: {
    modeloDa?: (tenantId: string) => Promise<ModeloIa | null>;
    salvarTexto: (tx: Tx, s: Pick<Sessao, "tenantId" | "usuarioId">, e: { contrato_id: string | null; titulo: string; texto: string; ficha?: unknown }) => Promise<{ id: string; codigo: string }>;
    nomeDaEmpresa: (tx: Tx, tenantId: string) => Promise<string>;
  },
) {
  const TELA = { tela: "contratos" } as const;
  async function modelo(tenantId: string) {
    const m = o.modeloDa ? await o.modeloDa(tenantId) : null;
    if (!m) throw new ErroApi(503, "sem_ia", "O Sócio ainda não está ligado neste servidor.");
    return m;
  }
  async function estado(tx: Tx, tenantId: string, id: string) {
    const ct = await tx.selectFrom("ctr_contrato").select(["id", "titulo", "estado", "ficha", "texto", "fonte"]).where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!ct) throw new ErroApi(404, "contrato", "Contrato não encontrado.");
    if (ct.estado !== "rascunho") throw new ErroApi(409, "ja_enviado", "Contrato enviado não muda: cancele e faça uma nova versão.");
    return { ...ct, ficha: ct.ficha ? ((Ficha.safeParse(JSON.parse(ct.ficha)).data as FichaContrato | undefined) ?? VAZIA) : VAZIA };
  }

  /** Uma volta da conversa: o Sócio atualiza a Ficha e faz UMA pergunta do que falta. */
  rota("POST", "/v1/contratos/ia/conversa", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ contrato_id: z.uuid().nullable().default(null), mensagem: z.string().trim().min(2).max(4000) }));
    const m = await modelo(s.tenantId);
    // sem contrato ainda: abre um rascunho (o PDF de verdade só sai no "Gerar")
    const atual = await a.emTenant(s.tenantId, async (tx) => {
      if (e.contrato_id) return estado(tx, s.tenantId, e.contrato_id);
      const novo = await o.salvarTexto(tx, s, { contrato_id: null, titulo: "Contrato em montagem", texto: "Contrato em montagem com o Sócio. Ainda não é a versão para assinar.", ficha: VAZIA });
      return estado(tx, s.tenantId, novo.id);
    });
    const historico = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ctr_mensagem").select(["papel", "conteudo"]).where("contrato_id", "=", atual.id).where("apagado_em", "is", null).orderBy("criado_em").limit(30).execute());
    const sistema = [
      "Você é o Sócio, assistente do Gesthor, montando um contrato junto com o dono da empresa. Responda SÓ com um objeto JSON.",
      'Formato: {"ficha":<FICHA>,"pergunta":"<UMA pergunta curta do que ainda falta, ou null se está completo>","resumo":"<uma frase do que você entendeu>"}',
      `FICHA (valores em centavos; tipo um de ${TIPOS_CONTRATO.join(", ")}): {"tipo","consumidor","partes":[{"papel","nome","documento","pj","representante","menor","casado","email","telefone"}],"objeto":{"descricao","valor_centavos","placa","renavam","chassi","imovel_matricula"},"pagamento":{"total_centavos","parcelas":[{"valor_centavos","vencimento"}],"forma"},"prazo","multa_pct","foro","testemunhas","pendencias":[]}`,
      "REGRAS: nunca invente nome, CPF, CNPJ, valor, placa, endereço ou data. O que não foi dito fica vazio e entra em pendencias. Mantenha o que já está na ficha atual, só acrescente ou corrija o que a pessoa disse agora. Pergunte uma coisa por vez, em português simples.",
      `FICHA ATUAL: ${JSON.stringify(atual.ficha)}`,
      historico.length ? `CONVERSA ATÉ AGORA:\n${historico.map((h) => `${h.papel}: ${h.conteudo}`).join("\n")}` : "",
    ].join("\n");
    const bruto = jsonDe(await perguntar(m, sistema, e.mensagem)) as { ficha?: unknown; pergunta?: unknown; resumo?: unknown } | null;
    const lida = Ficha.safeParse(bruto?.ficha ?? atual.ficha);
    const ficha: FichaContrato = lida.success ? (lida.data as FichaContrato) : atual.ficha;
    const pergunta = typeof bruto?.pergunta === "string" && bruto.pergunta.trim() ? bruto.pergunta.trim().slice(0, 400) : null;
    const resumo = typeof bruto?.resumo === "string" ? bruto.resumo.slice(0, 400) : "";
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("ctr_contrato").set({ ficha: JSON.stringify(ficha), atualizado_em: a.agora() }).where("id", "=", atual.id).execute();
      await tx.insertInto("ctr_mensagem").values({ id: uuidv7(), tenant_id: s.tenantId, contrato_id: atual.id, papel: "usuario", conteudo: e.mensagem, ...a.controle() }).execute();
      await tx.insertInto("ctr_mensagem").values({ id: uuidv7(), tenant_id: s.tenantId, contrato_id: atual.id, papel: "socio", conteudo: [resumo, pergunta].filter(Boolean).join(" "), ...a.controle() }).execute();
    });
    const alertas = validarFicha(ficha);
    return c.json({ contrato_id: atual.id, ficha, pergunta, resumo, alertas, entendeu: !!bruto });
  });

  /** Redige o contrato a partir da Ficha e gera o PDF (rascunho, nova versão a cada vez). */
  rota("POST", "/v1/contratos/ia/:id/gerar", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const atual = await a.emTenant(s.tenantId, (tx) => estado(tx, s.tenantId, id));
    const alertas = validarFicha(atual.ficha);
    const r = await redigir(s, id, atual.ficha, null);
    return c.json({ ...r, alertas, parecer: parecer(atual.ficha, alertas) });
  });

  /** "Ajustar sozinho": o código corrige a Ficha; a IA reescreve o texto com a mudança. Devolve antes e depois. */
  rota("POST", "/v1/contratos/ia/:id/ajustar", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ codigo: z.string().min(2).max(80) }));
    const { atual, cidade } = await a.emTenant(s.tenantId, async (tx) => {
      const atual = await estado(tx, s.tenantId, id);
      const loja = await tx.selectFrom("loja").select("endereco_json").where("tenant_id", "=", s.tenantId).executeTakeFirst();
      const end = loja?.endereco_json ? (JSON.parse(String(loja.endereco_json)) as { cidade?: string; uf?: string }) : {};
      return { atual, cidade: end.cidade ? `${end.cidade}${end.uf ? `/${end.uf}` : ""}` : null };
    });
    const aj = ajustarFicha(atual.ficha, e.codigo, { cidadeEmpresa: cidade });
    if (!aj) throw new ErroApi(422, "nao_ajustavel", "Este ponto você decide: ajuste o dado na conversa ou edite o texto.");
    const r = await redigir(s, id, aj.ficha, { antes: atual.texto ?? "", mudou: aj.mudou });
    const alertas = validarFicha(aj.ficha);
    return c.json({ ...r, mudou: aj.mudou, antes: atual.texto ?? "", alertas, parecer: parecer(aj.ficha, alertas) });
  });

  /** Edição manual do texto (o "Eu ajusto"): nova versão do rascunho. */
  rota("PUT", "/v1/contratos/ia/:id/texto", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ titulo: z.string().trim().min(3).max(160), texto: z.string().trim().min(20).max(200_000) }));
    const atual = await a.emTenant(s.tenantId, (tx) => estado(tx, s.tenantId, id));
    await a.emTenant(s.tenantId, (tx) => o.salvarTexto(tx, s, { contrato_id: id, titulo: e.titulo, texto: e.texto, ficha: atual.ficha }));
    return c.json({ ok: true });
  });

  async function redigir(s: Sessao, id: string, ficha: FichaContrato, mudanca: { antes: string; mudou: string } | null) {
    const m = await modelo(s.tenantId);
    const emissor = await a.emTenant(s.tenantId, (tx) => o.nomeDaEmpresa(tx, s.tenantId));
    const sistema = [
      "Você redige contratos em português jurídico claro para pequenas empresas brasileiras. Responda SÓ com um objeto JSON: {\"titulo\":\"...\",\"texto\":\"...\"}.",
      "No texto: uma linha por parágrafo; títulos de cláusula começam com \"CLÁUSULA N -\". Use SÓ os dados da ficha; o que faltar escreva [a preencher]. Não invente nome, documento, valor, data ou endereço.",
      "Inclua: qualificação das partes, objeto, preço e pagamento, prazo, obrigações, rescisão, multa (se houver), foro e a cláusula de aceite da assinatura eletrônica (MP 2.200-2/2001, art. 10, §2º).",
      mudanca ? `Reescreva o texto anterior aplicando SÓ esta mudança: ${mudanca.mudou}\nTEXTO ANTERIOR:\n${mudanca.antes}` : "",
      `Empresa que emite: ${emissor}`,
    ].join("\n");
    const bruto = jsonDe(await perguntar(m, sistema, `FICHA: ${JSON.stringify(ficha)}`)) as { titulo?: unknown; texto?: unknown } | null;
    const texto = typeof bruto?.texto === "string" ? bruto.texto.trim() : "";
    if (texto.length < 40) throw new ErroApi(503, "ia_falhou", "O Sócio não conseguiu redigir agora. Tente de novo em instantes.");
    const titulo = typeof bruto?.titulo === "string" && bruto.titulo.trim().length >= 3 ? bruto.titulo.trim().slice(0, 160) : "Contrato";
    await a.emTenant(s.tenantId, (tx) => o.salvarTexto(tx, s, { contrato_id: id, titulo, texto, ficha }));
    return { contrato_id: id, titulo, texto, ficha };
  }
}
