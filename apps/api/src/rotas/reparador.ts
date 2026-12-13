/**
 * Assistente do reparador (spec 90 §3): ajuda o mecânico na MANUTENÇÃO do veículo. O mecânico diz o carro (placa ou
 * modelo), o sintoma, manda fotos; o Sócio responde com causas prováveis, como testar, passo a passo, peças (conferidas no
 * estoque) e tempo. Não grava nada sozinho: "Pôr no laudo" e "Adicionar peças" usam as rotas da OS.
 *
 * A base de mecânica entra por `buscarManutencao`: hoje vazia (o Lucas ainda não tem os arquivos); depois PDF/planilha
 * na "Ensinar a IA" e, mais tarde, o serviço da base vetorizada de ~80 GB, sem mexer nesta rota nem na tela.
 */
import { palavrasDe } from "../servicos/busca.js";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import type { ModeloIa, ParteMensagem } from "../servicos/ia.js";
import { ehImagemDeVerdade, NAO_E_FOTO } from "../servicos/imagemReal.js";

export interface Veiculo {
  placa?: string | null;
  modelo?: string | null;
  ano?: string | null;
  motor?: string | null;
}

export interface TrechoManutencao {
  texto: string;
  fonte: string;
}

/** Ponto único de busca na base de mecânica (spec 90 §3.3). Sem base ainda: devolve vazio e a resposta avisa. */
export type BuscarManutencao = (v: Veiculo, pergunta: string) => Promise<TrechoManutencao[]>;
export const semBaseDeManutencao: BuscarManutencao = async () => [];

export interface RespostaReparador {
  causas: { causa: string; chance: string }[];
  testes: string[];
  passos: string[];
  pecas: { nome: string; quantidade: number }[];
  tempo: string | null;
  cuidados: string[];
  fonte: "base" | "geral";
}

/** Lê o JSON que o modelo devolveu (tolerante a texto em volta). Sem JSON válido: nada. */
export function lerResposta(texto: string): RespostaReparador | null {
  const i = texto.indexOf("{");
  const f = texto.lastIndexOf("}");
  if (i < 0 || f <= i) return null;
  try {
    const j = JSON.parse(texto.slice(i, f + 1)) as Partial<RespostaReparador>;
    const lista = (x: unknown) => (Array.isArray(x) ? x.map(String).filter(Boolean).slice(0, 12) : []);
    return {
      causas: Array.isArray(j.causas) ? j.causas.slice(0, 6).map((c) => ({ causa: String((c as { causa?: string }).causa ?? c), chance: String((c as { chance?: string }).chance ?? "") })) : [],
      testes: lista(j.testes),
      passos: lista(j.passos),
      pecas: Array.isArray(j.pecas) ? j.pecas.slice(0, 15).map((p) => ({ nome: String((p as { nome?: string }).nome ?? p), quantidade: Math.max(1, Number((p as { quantidade?: number }).quantidade) || 1) })) : [],
      tempo: j.tempo ? String(j.tempo) : null,
      cuidados: lista(j.cuidados),
      fonte: j.fonte === "base" ? "base" : "geral",
    };
  } catch {
    return null;
  }
}

const SISTEMA = [
  "Você é o Sócio no papel de assistente do reparador: ajuda um mecânico na manutenção de veículos, em português do Brasil.",
  "Foco: o que está errado no carro e como consertar. Não fale de outros assuntos.",
  "Use os trechos da base de manutenção quando houver; se não houver trecho para este carro, responda com conhecimento geral e marque fonte 'geral'.",
  "Nunca invente valor de torque, especificação ou código de peça: quando não souber, diga para conferir no manual do fabricante.",
  "Responda SÓ com um JSON neste formato (sem texto fora dele):",
  '{"causas":[{"causa":"...","chance":"alta|média|baixa"}],"testes":["como confirmar..."],"passos":["passo a passo do conserto..."],"pecas":[{"nome":"...","quantidade":1}],"tempo":"ex.: 1 h 30","cuidados":["..."],"fonte":"base|geral"}',
].join("\n");

export function registrarReparador({ a, rota, corpo }: Contexto, o: { modeloDa: (tenantId: string) => Promise<ModeloIa | null>; buscarManutencao?: BuscarManutencao }) {
  const buscar = o.buscarManutencao ?? semBaseDeManutencao;

  /** Histórico do carro na oficina, pela placa. */
  rota("GET", "/v1/reparador/historico", { telas: ["reparador", "ordens_servico"] }, async (c) => {
    const s = c.get("sessao");
    const placa = (c.req.query("placa") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (placa.length < 6) throw new ErroApi(422, "placa", "Informe a placa.");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const os = await tx.selectFrom("ordem_servico").select(["id", "numero", "momento", "status", "equipamento", "marca_modelo", "veiculo_ano", "veiculo_motor", "km", "defeito", "laudo", "cliente_nome"]).where("tenant_id", "=", s.tenantId).where("placa", "=", placa).where("apagado_em", "is", null).orderBy("momento", "desc").limit(20).execute();
      return os;
    });
    const ult = r[0];
    return c.json({ placa, veiculo: ult ? { modelo: ult.marca_modelo ?? ult.equipamento, ano: ult.veiculo_ano, motor: ult.veiculo_motor, cliente: ult.cliente_nome } : null, servicos: r });
  });

  rota("POST", "/v1/reparador/perguntar", { telas: ["reparador", "ordens_servico"] }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        os_id: z.uuid().optional(),
        placa: z.string().trim().max(10).optional(),
        veiculo: z.object({ modelo: z.string().trim().max(80).optional(), ano: z.string().trim().max(9).optional(), motor: z.string().trim().max(40).optional() }).optional(),
        pergunta: z.string().trim().min(3, "Diga o sintoma ou o que precisa fazer.").max(2000),
        fotos: z.array(z.string().regex(/^data:image\/(jpeg|png|webp);base64,/, "Foto inválida.").max(2_000_000, "Foto grande demais.").refine(ehImagemDeVerdade, NAO_E_FOTO)).max(3).default([]),
      }),
    );
    const modelo = await o.modeloDa(s.tenantId);
    if (!modelo) throw new ErroApi(503, "ia_desligada", "O Sócio não está ligado neste servidor.");
    const placa = (e.placa ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const ctx = await a.emTenant(s.tenantId, async (tx) => {
      const os = e.os_id ? await tx.selectFrom("ordem_servico").select(["id", "numero", "equipamento", "marca_modelo", "placa", "veiculo_ano", "veiculo_motor", "veiculo_combustivel", "km", "defeito", "laudo"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.os_id).where("apagado_em", "is", null).executeTakeFirst() : null;
      if (e.os_id && !os) throw naoEncontrado("OS");
      const p = os?.placa ?? placa;
      const hist = p ? await tx.selectFrom("ordem_servico").select(["numero", "momento", "defeito", "laudo", "km"]).where("tenant_id", "=", s.tenantId).where("placa", "=", p).where("apagado_em", "is", null).orderBy("momento", "desc").limit(5).execute() : [];
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "reparador", acao: "perguntar", entidade: "ordem_servico", entidadeId: os?.id ?? s.sessaoId, depois: { placa: p || null, fotos: e.fotos.length } });
      return { os, hist, placa: p };
    });
    const v: Veiculo = { placa: ctx.placa || null, modelo: e.veiculo?.modelo ?? ctx.os?.marca_modelo ?? ctx.os?.equipamento ?? null, ano: e.veiculo?.ano ?? ctx.os?.veiculo_ano ?? null, motor: e.veiculo?.motor ?? ctx.os?.veiculo_motor ?? null };
    const trechos = await buscar(v, e.pergunta).catch(() => []);
    const data = (ms: number) => new Date(ms).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
    const contexto = [
      `Veículo: ${[v.modelo, v.ano, v.motor, ctx.os?.veiculo_combustivel, ctx.os?.km ? `${ctx.os.km} km` : null].filter(Boolean).join(" · ") || "não informado"}${v.placa ? ` (placa ${v.placa})` : ""}.`,
      ctx.os ? `OS ${ctx.os.numero}: defeito relatado: ${ctx.os.defeito}${ctx.os.laudo ? `\nLaudo até agora: ${ctx.os.laudo}` : ""}` : "",
      ctx.hist.length ? `Serviços anteriores neste carro:\n${ctx.hist.map((h) => `- OS ${h.numero} (${data(h.momento)}${h.km ? `, ${h.km} km` : ""}): ${h.defeito}${h.laudo ? ` → ${h.laudo}` : ""}`).join("\n")}` : "",
      trechos.length ? `Trechos da base de manutenção:\n${trechos.map((t) => `[${t.fonte}] ${t.texto}`).join("\n---\n")}` : "Base de manutenção: nada encontrado para este carro.",
    ]
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 40_000);
    const conteudo: ParteMensagem[] = [{ type: "text", text: `${contexto}\n\nPergunta do mecânico: ${e.pergunta}` }, ...e.fotos.map((url) => ({ type: "image_url" as const, image_url: { url } }))];
    let texto = "";
    for await (const p of modelo.responder([
      { role: "system", content: SISTEMA },
      { role: "user", content: e.fotos.length ? conteudo : (conteudo[0] as { text: string }).text },
    ]))
      if (typeof p === "string") texto += p;
    const r = lerResposta(texto);
    if (!r) return c.json({ resposta: null, texto: texto.trim(), sem_base: trechos.length === 0 });
    // peças: confere no estoque da oficina (nome parecido, saldo)
    const pecas = await a.emTenant(s.tenantId, async (tx) =>
      Promise.all(
        r.pecas.map(async (pc) => {
          const palavras = palavrasDe(pc.nome).slice(0, 4);
          let q = tx.selectFrom("produto").select(["id", "descricao", "preco"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).where("ativo", "=", 1);
          for (const w of palavras) q = q.where("busca", "like", `%${w.replace(/[%_\\]/g, "")}%`);
          const achou = palavras.length ? await q.orderBy("descricao").limit(1).executeTakeFirst() : undefined;
          return { ...pc, produto: achou ? { id: achou.id, descricao: achou.descricao, preco: achou.preco } : null };
        }),
      ),
    );
    return c.json({ resposta: { ...r, pecas, fonte: trechos.length ? r.fonte : "geral" }, sem_base: trechos.length === 0 });
  });
}
