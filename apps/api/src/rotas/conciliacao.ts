/**
 * Conciliação pelo extrato do banco (spec 72 §7): importa os lançamentos da conta (API NeXT, extrato/ConsultarExtrato)
 * 3 vezes ao dia sem duplicar (Identificador do banco), casa sozinho com o que o Caixaí já recebeu (Pix pelo banco pelo
 * EndToEndId/TxId, boleto pelo nosso número) e deixa o resto em "A identificar" (confirmar como conferido ou ignorar).
 * Bancos com extrato: BB, Inter, Sicoob, Sicredi, C6, Asaas. Nos que usam certificado, o arquivo é enviado ao suporte
 * da NeXT (a API não recebe o certificado do extrato).
 */
import { centavosDoIni, dataDoIni, hojeEm, lerIni, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";
import { ErroNext, type OpcoesNext } from "../servicos/next.js";
import type { OpcoesBanco } from "./pagamentos.js";

/** Seção do INI de credenciais por banco (doc NeXT, extrato.Config). */
const SECAO: Record<string, string> = { "001": "ExtratoAPIBB", "077": "ExtratoAPIInter", "756": "ExtratoAPISicoob", "748": "ExtratoAPISicredi", "336": "ExtratoAPIC6" };

async function next<T>(o: OpcoesNext, cliente: { cnpj: string; token: string }, metodo: string, corpo: Record<string, unknown>): Promise<T> {
  const r = await (o.fetch ?? fetch)(`${(o.url ?? "https://www.apinext.com.br/ws/v1").replace(/\/$/, "")}/extrato/${metodo}`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-CnpjSh": o.cnpjSh.replace(/\D/g, ""), "X-CnpjCliente": cliente.cnpj.replace(/\D/g, ""), "X-Token": cliente.token, "X-Ambiente": String(o.ambiente) },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(60_000),
  });
  const j = (await r.json().catch(() => ({}))) as { sucesso?: boolean; mensagem?: string; dados?: T };
  if (!r.ok || j.sucesso === false) throw new ErroNext(j.mensagem || `HTTP ${r.status}`, r.status);
  return (j.dados ?? {}) as T;
}

const ler = <T,>(j: unknown): T => (typeof j === "string" ? JSON.parse(j) : (j ?? {})) as T;

export function registrarConciliacao({ a, rota, corpo, idDaRota }: Contexto, bancoOp: OpcoesBanco | null) {
  async function conta(tx: Tx, tenantId: string, id: string) {
    if (!bancoOp) return null;
    const ct = await tx.selectFrom("conta_pagamento").select(["id", "token_cifrado", "banco_json", "conta", "conta_id"]).where("tenant_id", "=", tenantId).where("id", "=", id).where("provedor", "=", "next").where("apagado_em", "is", null).executeTakeFirst();
    if (!ct) return null;
    const t = await tx.selectFrom("tenant").select("documento").where("id", "=", tenantId).executeTakeFirst();
    if (!t?.documento) return null;
    const meta = ler<{ extrato?: { agencia: string; conta: string; ativo: boolean; ultimo?: number | null; erro?: string | null } }>(ct.banco_json);
    return { id: ct.id, nome: ct.conta, numero: ct.conta_id ?? "", meta, cliente: { cnpj: t.documento, token: decifrar(bancoOp.chave, ct.token_cifrado).toString("utf8") } };
  }

  /** Ativar a conciliação da conta: credenciais do extrato (em claro só aqui, a NeXT guarda cifrado). */
  rota("POST", "/v1/bancos/:id/extrato", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono ativa a conciliação.");
    if (!bancoOp) throw new ErroApi(503, "sem_next", "A conexão com bancos ainda não está ligada neste servidor.");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ agencia: z.string().trim().max(10).default(""), conta: z.string().trim().max(20), client_id: z.string().trim().min(3).max(300), client_secret: z.string().trim().max(500).optional(), dev_app_key: z.string().trim().max(300).optional() }));
    const ct = await a.emTenant(s.tenantId, (tx) => conta(tx, s.tenantId, id));
    if (!ct) throw naoEncontrado("Conta do banco");
    const secao = SECAO[ct.numero];
    if (!secao) throw new ErroApi(422, "sem_extrato", `O ${ct.nome} não tem extrato pela integração: a baixa do Pix e do boleto continua automática, só o extrato completo fica de fora.`);
    // limite de contas conciliadas do plano
    const n = await a.emTenant(s.tenantId, async (tx) => (await tx.selectFrom("conta_pagamento").select("banco_json").where("tenant_id", "=", s.tenantId).where("provedor", "=", "next").where("apagado_em", "is", null).execute()).filter((x) => ler<{ extrato?: { ativo?: boolean } }>(x.banco_json).extrato?.ativo && true).length);
    const plano = await a.emTenant(s.tenantId, async (tx) => (await import("../servicos/uso.js")).planoDaEmpresa(tx, s.tenantId));
    if (plano && !ct.meta.extrato?.ativo && n >= plano.limites.contas_conciliadas) throw new ErroApi(403, "limite_do_plano", `O plano ${plano.nome} concilia ${plano.limites.contas_conciliadas} conta${plano.limites.contas_conciliadas === 1 ? "" : "s"}. Mude de plano para conciliar mais.`);
    const ini = [`[${secao}]`, `ClientID=${e.client_id}`, ...(e.client_secret ? [`ClientSecret=${e.client_secret}`] : []), ...(e.dev_app_key ? [`DeveloperApplicationKey=${e.dev_app_key}`] : [])].join("\r\n");
    try {
      await next(bancoOp.next, ct.cliente, "Config", { Banco: ct.numero, Ambiente: 2, ConfigIni: ini });
    } catch (err) {
      throw new ErroApi(422, "banco_recusou", `O banco não aceitou as credenciais do extrato: ${err instanceof Error ? err.message : "erro"}.`);
    }
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify({ ...ct.meta, extrato: { agencia: e.agencia, conta: e.conta, ativo: true, ultimo: null, erro: null } }), atualizado_em: a.agora() }).where("id", "=", ct.id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "ativar_conciliacao", entidade: "conta_pagamento", entidadeId: ct.id, depois: null });
    });
    return c.json({ ok: true, aviso: ct.numero === "461" ? null : "Nos bancos com certificado, mande o certificado da API ao suporte da integração para o extrato começar a vir." });
  });

  /** Importa o extrato de uma conta (ontem e hoje), sem duplicar, e casa com o que já foi recebido. */
  async function importar(tenantId: string, contaId: string) {
    if (!bancoOp) return { novos: 0, casados: 0 };
    const ct = await a.emTenant(tenantId, (tx) => conta(tx, tenantId, contaId));
    if (!ct?.meta.extrato?.ativo) return { novos: 0, casados: 0 };
    const hoje = hojeEm("America/Sao_Paulo", a.agora());
    const ontem = new Date(Date.parse(`${hoje}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    // o Sicoob não aceita período que atravessa o mês: no dia 1, uma consulta por mês
    const periodos = ct.numero === "756" && ontem.slice(0, 7) !== hoje.slice(0, 7) ? [[ontem, ontem], [hoje, hoje]] : [[ontem, hoje]];
    const lancs: Record<string, string>[] = [];
    let erro: string | null = null;
    for (const [de, ate] of periodos) {
      for (let pagina = 0; pagina < 20; pagina++) {
        const d = await next<{ ArqIniExtrato?: unknown }>(bancoOp.next, ct.cliente, "ConsultarExtrato", { Agencia: ct.meta.extrato.agencia, Conta: ct.meta.extrato.conta, DataInicio: de, DataFim: ate, Pagina: pagina, RegistrosPorPagina: 0 }).catch((err: unknown) => {
          erro = err instanceof Error ? err.message : "erro";
          return null;
        });
        if (!d) break;
        const bruto = d.ArqIniExtrato;
        const ini = typeof bruto === "object" && bruto ? lerIni(bruto as never) : lerIni(typeof bruto === "string" && /^[A-Za-z0-9+/=\r\n]+$/.test(bruto) ? Buffer.from(bruto, "base64").toString("latin1") : String(bruto ?? ""));
        lancs.push(...Object.entries(ini).filter(([k]) => /^Lancamento\d+/i.test(k)).map(([, v]) => v));
        const cab = ini.ExtratoLancamento ?? {};
        if (!cab.TotalPaginas || pagina + 1 >= Number(cab.TotalPaginas) || cab.UltimaPagina === "1" || /true|sim/i.test(cab.UltimaPagina ?? "")) break;
      }
    }
    let novos = 0;
    let casados = 0;
    await a.emTenant(tenantId, async (tx) => {
      for (const l of lancs) {
        const ident = (l.Identificador || `${l.DataLancamento}|${l.Valor}|${l.NumeroDocumento}|${l.Descricao}`).slice(0, 200);
        const ja = await tx.selectFrom("extrato_lancamento").select("id").where("tenant_id", "=", tenantId).where("conta_id", "=", ct.id).where("identificador", "=", ident).executeTakeFirst();
        if (ja) continue;
        const valor = centavosDoIni(l.Valor);
        const credito = l.TipoOperacao === "2" || (!l.TipoOperacao && valor > 0);
        // casar: Pix "Meu banco" pelo EndToEndId/TxId; boleto pelo nosso número
        let casado: { tipo: string; id: string } | null = null;
        if (credito && (l.EndToEndId || l.TxId)) {
          const cb = await tx.selectFrom("cobranca").select("id").where("tenant_id", "=", tenantId).where("modo", "=", "banco").where((w) => w.or([w("provedor_id", "=", l.EndToEndId ?? "-"), w("provedor_id", "=", (l.TxId ?? "-").replace(/-/g, ""))])).executeTakeFirst();
          if (cb) casado = { tipo: "cobranca", id: cb.id };
        }
        if (!casado && credito && l.NossoNumero) {
          const t = await tx.selectFrom("titulo_receber").select("id").where("tenant_id", "=", tenantId).where("boleto_ref", "=", l.NossoNumero.replace(/^0+/, "") || l.NossoNumero).executeTakeFirst();
          if (t) casado = { tipo: "titulo", id: t.id };
        }
        await tx
          .insertInto("extrato_lancamento")
          .values({ id: uuidv7(), tenant_id: tenantId, conta_id: ct.id, identificador: ident, data: dataDoIni(l.DataLancamento) ?? dataDoIni(l.DataMovimento) ?? hoje, valor: Math.abs(valor), credito: credito ? 1 : 0, descricao: (l.Descricao || l.TipoTransacao || "").slice(0, 200), contraparte: (l.NomeContraparte || l.CPFCNPJ || "").slice(0, 120) || null, casado_tipo: casado?.tipo ?? null, casado_id: casado?.id ?? null, situacao: casado ? "conciliado" : "a_identificar", momento: a.agora() })
          .execute();
        novos++;
        if (casado) casados++;
      }
      await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify({ ...ct.meta, extrato: { ...ct.meta.extrato!, ultimo: a.agora(), erro } }), atualizado_em: a.agora() }).where("id", "=", ct.id).execute();
    });
    return { novos, casados, erro };
  }

  rota("POST", "/v1/conciliacao/importar", { tela: "fluxo_caixa" }, async (c) => {
    const s = c.get("sessao");
    const contas = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("conta_pagamento").select(["id", "banco_json"]).where("tenant_id", "=", s.tenantId).where("provedor", "=", "next").where("apagado_em", "is", null).execute());
    let novos = 0;
    let casados = 0;
    for (const k of contas.filter((x) => ler<{ extrato?: { ativo?: boolean } }>(x.banco_json).extrato?.ativo)) {
      const r = await importar(s.tenantId, k.id);
      novos += r.novos;
      casados += r.casados;
    }
    return c.json({ novos, casados });
  });

  rota("GET", "/v1/conciliacao", { tela: "fluxo_caixa" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const contas = (await tx.selectFrom("conta_pagamento").select(["id", "conta", "banco_json"]).where("tenant_id", "=", s.tenantId).where("provedor", "=", "next").where("apagado_em", "is", null).execute()).map((k) => ({ id: k.id, nome: k.conta, extrato: ler<{ extrato?: { ativo: boolean; ultimo?: number | null; erro?: string | null } }>(k.banco_json).extrato ?? null }));
      const lanc = await tx.selectFrom("extrato_lancamento").select(["id", "conta_id", "data", "valor", "credito", "descricao", "contraparte", "situacao", "casado_tipo"]).where("tenant_id", "=", s.tenantId).orderBy("data", "desc").orderBy("momento", "desc").limit(200).execute();
      return { contas, a_identificar: lanc.filter((l) => l.situacao === "a_identificar"), conciliados: lanc.filter((l) => l.situacao !== "a_identificar").slice(0, 50) };
    });
    return c.json(r);
  });

  rota("POST", "/v1/conciliacao/:id", { tela: "fluxo_caixa" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ acao: z.enum(["conferido", "ignorar"]), nota: z.string().trim().max(200).optional() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.updateTable("extrato_lancamento").set({ situacao: e.acao === "ignorar" ? "ignorado" : "conferido" }).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("situacao", "=", "a_identificar").executeTakeFirst();
      if (!Number(n.numUpdatedRows)) throw naoEncontrado("Lançamento a identificar");
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "fluxo_caixa", acao: `conciliacao_${e.acao}`, entidade: "extrato_lancamento", entidadeId: id, depois: { nota: e.nota ?? null } });
    });
    return c.body(null, 204);
  });

  return {
    /** 8h, 13h e 19h: extrato de todas as contas com conciliação ativa. */
    async importarTodas() {
      if (!bancoOp) return 0;
      const ts = await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("ativo", "=", 1).execute());
      let n = 0;
      for (const t of ts) {
        const contas = await a.emTenant(t.id, (tx) => tx.selectFrom("conta_pagamento").select(["id", "banco_json"]).where("tenant_id", "=", t.id).where("provedor", "=", "next").where("apagado_em", "is", null).execute()).catch(() => []);
        for (const k of contas.filter((x) => ler<{ extrato?: { ativo?: boolean } }>(x.banco_json).extrato?.ativo)) n += (await importar(t.id, k.id).catch(() => ({ novos: 0 }))).novos;
      }
      return n;
    },
  };
}
