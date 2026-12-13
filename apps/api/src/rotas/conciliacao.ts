/**
 * Conciliação pelo extrato do banco (spec 72 §7): importa os lançamentos da conta (API NeXT, extrato/ConsultarExtrato)
 * 3 vezes ao dia sem duplicar (Identificador do banco), casa sozinho com o que o Gesthor já recebeu (Pix pelo banco pelo
 * EndToEndId/TxId, boleto pelo nosso número) e deixa o resto em "A identificar" (confirmar como conferido ou ignorar).
 * Bancos com extrato: BB, Inter, Sicoob, Sicredi, C6, Asaas. Nos que usam certificado, o arquivo é enviado ao suporte
 * da NeXT (a API não recebe o certificado do extrato).
 */
import { centavosDoIni, dataDoIni, hojeEm, lerIni, lerOfx, podeAcessar, semAcento, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";
import { ErroNext, type OpcoesNext } from "../servicos/next.js";
import { baixarTitulos } from "./receber.js";
import type { OpcoesBanco } from "./pagamentos.js";
import type { OpcoesDireto } from "../servicos/bancoDireto/index.js";
import { contaDireta, PROVEDOR_DIRETO } from "../servicos/bancoDireto/contas.js";

/** Seção do INI de credenciais por banco (doc NeXT, extrato.Config). */
const SECAO: Record<string, string> = { "001": "ExtratoAPIBB", "077": "ExtratoAPIInter", "756": "ExtratoAPISicoob", "748": "ExtratoAPISicredi", "336": "ExtratoAPIC6", "461": "ExtratoAPIAsaas" };
const DIA = 86_400_000;
/** meio-dia de Brasília do dia AAAA-MM-DD (para lançar no dia do extrato) */
const meioDia = (d: string) => Date.parse(`${d}T12:00:00-03:00`);
export const CATEGORIA_TARIFA = "Tarifas bancárias";
/** Texto do extrato para comparar com as regras: sem acento, sem números e datas, espaços simples. */
const textoRegra = (t: string) => semAcento(t).replace(/[\d/.:-]+/g, " ").replace(/\s+/g, " ").trim();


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

export function registrarConciliacao({ a, rota, corpo, idDaRota }: Contexto, bancoOp: OpcoesBanco | null, bancoDireto: OpcoesDireto | null = null) {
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
    // Asaas: só a chave de API (vem no campo do Client ID)
    const ini = secao === "ExtratoAPIAsaas" ? [`[${secao}]`, `ApiKey=${e.client_id}`].join("\r\n") : [`[${secao}]`, `ClientID=${e.client_id}`, ...(e.client_secret ? [`ClientSecret=${e.client_secret}`] : []), ...(e.dev_app_key ? [`DeveloperApplicationKey=${e.dev_app_key}`] : [])].join("\r\n");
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

  /**
   * Casa um lançamento do extrato com o que o Gesthor já sabe (spec 81 item 78): Pix pelo banco (EndToEndId/TxId), boleto
   * (nosso número), conta paga (saída de mesmo valor até 3 dias) e recebimento de parcela (entrada de mesmo valor até 3
   * dias). Só casa sozinho quando há exatamente um candidato que ainda não foi casado.
   */
  async function casar(tx: Tx, tenantId: string, l: { data: string; valor: number; credito: boolean; e2e?: string | null; txid?: string | null; nossoNumero?: string | null }): Promise<{ tipo: string; id: string } | null> {
    if (l.credito && (l.e2e || l.txid)) {
      const cb = await tx.selectFrom("cobranca").select("id").where("tenant_id", "=", tenantId).where("modo", "=", "banco").where((w) => w.or([w("provedor_id", "=", l.e2e ?? "-"), w("provedor_id", "=", (l.txid ?? "-").replace(/-/g, ""))])).executeTakeFirst();
      if (cb) return { tipo: "cobranca", id: cb.id };
    }
    if (l.credito && l.nossoNumero) {
      const t = await tx.selectFrom("titulo_receber").select("id").where("tenant_id", "=", tenantId).where("boleto_ref", "=", l.nossoNumero.replace(/^0+/, "") || l.nossoNumero).executeTakeFirst();
      if (t) return { tipo: "titulo", id: t.id };
    }
    const ini = meioDia(l.data) - 3.5 * DIA;
    const fim = meioDia(l.data) + 3.5 * DIA;
    const jaCasados = async (tipo: string, ids: string[]) =>
      new Set(ids.length ? (await tx.selectFrom("extrato_lancamento").select("casado_id").where("tenant_id", "=", tenantId).where("casado_tipo", "=", tipo).where("casado_id", "in", ids).execute()).map((x) => x.casado_id) : []);
    if (!l.credito) {
      const ps = (await tx.selectFrom("pagamento_conta").select(["id", "valor", "juros", "desconto"]).where("tenant_id", "=", tenantId).where("momento", ">=", ini).where("momento", "<=", fim).execute()).filter((p) => p.valor + p.juros - p.desconto === l.valor);
      const usados = await jaCasados("pagamento", ps.map((p) => p.id));
      const livres = ps.filter((p) => !usados.has(p.id));
      if (livres.length === 1) return { tipo: "pagamento", id: livres[0]!.id };
    } else {
      const bs = (await tx.selectFrom("baixa").select(["id", "total_recebido"]).where("tenant_id", "=", tenantId).where("momento", ">=", ini).where("momento", "<=", fim).execute()).filter((b) => b.total_recebido === l.valor);
      const usados = await jaCasados("recebimento", bs.map((b) => b.id));
      const livres = bs.filter((b) => !usados.has(b.id));
      if (livres.length === 1) return { tipo: "recebimento", id: livres[0]!.id };
    }
    return null;
  }

  /** Lança a saída do extrato como conta paga (tarifa ou despesa), já casada. */
  async function lancarDespesa(tx: Tx, tenantId: string, usuarioId: string, lojaId: string, l: { id: string; data: string; valor: number; descricao: string }, categoriaId: string | null) {
    const tituloId = uuidv7();
    const pagId = uuidv7();
    await tx.insertInto("titulo_pagar").values({ id: tituloId, tenant_id: tenantId, loja_id: lojaId, fornecedor_id: null, categoria_id: categoriaId, descricao: l.descricao.slice(0, 120) || "Saída do extrato", documento: "Extrato do banco", vencimento: l.data, valor: l.valor, status: "aberto", grupo_id: null, parcela: 1, parcelas: 1, origem_tipo: "extrato", origem_id: l.id, momento: meioDia(l.data), ...a.controle() }).execute();
    await tx.insertInto("pagamento_conta").values({ id: pagId, tenant_id: tenantId, loja_id: lojaId, titulo_id: tituloId, valor: l.valor, juros: 0, desconto: 0, forma: "transferencia", sessao_id: null, usuario_id: usuarioId, momento: meioDia(l.data), ...a.controle() }).execute();
    await tx.updateTable("extrato_lancamento").set({ situacao: "conciliado", casado_tipo: "pagamento", casado_id: pagId }).where("tenant_id", "=", tenantId).where("id", "=", l.id).execute();
  }

  async function categoriaPorNome(tx: Tx, tenantId: string, nome: string): Promise<string> {
    const ja = await tx.selectFrom("categoria_financeira").select("id").where("tenant_id", "=", tenantId).where("nome", "=", nome).where("apagado_em", "is", null).executeTakeFirst();
    if (ja) return ja.id;
    const id = uuidv7();
    await tx.insertInto("categoria_financeira").values({ id, tenant_id: tenantId, nome, tipo: "despesa", ...a.controle() }).execute();
    return id;
  }

  /** Grava um lançamento (sem duplicar), casa e aplica as regras lembradas. */
  async function gravar(tx: Tx, tenantId: string, contaId: string, ident: string, l: { data: string; valor: number; credito: boolean; descricao: string; contraparte: string | null; e2e?: string | null; txid?: string | null; nossoNumero?: string | null }): Promise<{ novo: boolean; casado: boolean }> {
    const ja = await tx.selectFrom("extrato_lancamento").select("id").where("tenant_id", "=", tenantId).where("conta_id", "=", contaId).where("identificador", "=", ident).executeTakeFirst();
    if (ja) return { novo: false, casado: false };
    const casado = await casar(tx, tenantId, l);
    const id = uuidv7();
    await tx.insertInto("extrato_lancamento").values({ id, tenant_id: tenantId, conta_id: contaId, identificador: ident, data: l.data, valor: l.valor, credito: l.credito ? 1 : 0, descricao: l.descricao, contraparte: l.contraparte, casado_tipo: casado?.tipo ?? null, casado_id: casado?.id ?? null, situacao: casado ? "conciliado" : "a_identificar", momento: a.agora() }).execute();
    if (casado) return { novo: true, casado: true };
    // regra lembrada: o texto do extrato contém o texto da regra
    const regras = await tx.selectFrom("conciliacao_regra").selectAll().where("tenant_id", "=", tenantId).execute();
    const alvo = textoRegra(l.descricao);
    const r = regras.find((x) => x.texto && alvo.includes(x.texto));
    if (!r) return { novo: true, casado: false };
    if (r.acao === "ignorar") {
      await tx.updateTable("extrato_lancamento").set({ situacao: "ignorado" }).where("id", "=", id).execute();
      return { novo: true, casado: false };
    }
    if (!l.credito) {
      const dono = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", tenantId).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirst();
      const loja = await tx.selectFrom("loja").select("id").where("tenant_id", "=", tenantId).where("apagado_em", "is", null).orderBy("criado_em").executeTakeFirst();
      if (dono && loja) {
        await lancarDespesa(tx, tenantId, dono.id, loja.id, { id, data: l.data, valor: l.valor, descricao: l.descricao }, r.categoria_id ?? (r.acao === "tarifa" ? await categoriaPorNome(tx, tenantId, CATEGORIA_TARIFA) : null));
        return { novo: true, casado: true };
      }
    }
    return { novo: true, casado: false };
  }

  /** Importa o extrato de uma conta (ontem e hoje), sem duplicar, e casa com o que já foi recebido. */
  async function importar(tenantId: string, contaId: string) {
    // conta direta no banco (spec 95): o adaptador traz o extrato já no formato da conciliação
    const dir = bancoDireto ? await a.emTenant(tenantId, (tx) => contaDireta(a, bancoDireto, tx, tenantId, contaId)).catch(() => null) : null;
    if (dir) {
      if (!dir.prov.extrato || !dir.meta.extrato?.ativo) return { novos: 0, casados: 0 };
      const hojeD = hojeEm("America/Sao_Paulo", a.agora());
      const ontemD = new Date(Date.parse(`${hojeD}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      let erroD: string | null = null;
      const lancsD = await dir.prov.extrato(ontemD, hojeD).catch((err: unknown) => {
        erroD = err instanceof Error ? err.message : "erro";
        return [];
      });
      let novosD = 0;
      let casadosD = 0;
      await a.emTenant(tenantId, async (tx) => {
        for (const l of lancsD) {
          const r = await gravar(tx, tenantId, dir.id, l.ident, { data: l.data, valor: l.valor, credito: l.credito, descricao: l.descricao, contraparte: l.contraparte, e2e: l.e2e, txid: l.txid, nossoNumero: l.nossoNumero });
          if (r.novo) novosD++;
          if (r.casado) casadosD++;
        }
        await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify({ ...dir.meta, extrato: { ...dir.meta.extrato!, ultimo: a.agora(), erro: erroD } }), atualizado_em: a.agora() }).where("id", "=", dir.id).execute();
      });
      return { novos: novosD, casados: casadosD, erro: erroD };
    }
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
        const valor = centavosDoIni(l.Valor);
        const credito = l.TipoOperacao === "2" || (!l.TipoOperacao && valor > 0);
        const r = await gravar(tx, tenantId, ct.id, ident, { data: dataDoIni(l.DataLancamento) ?? dataDoIni(l.DataMovimento) ?? hoje, valor: Math.abs(valor), credito, descricao: (l.Descricao || l.TipoTransacao || "").slice(0, 200), contraparte: (l.NomeContraparte || l.CPFCNPJ || "").slice(0, 120) || null, e2e: l.EndToEndId ?? null, txid: l.TxId ?? null, nossoNumero: l.NossoNumero ?? null });
        if (r.novo) novos++;
        if (r.casado) casados++;
      }
      await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify({ ...ct.meta, extrato: { ...ct.meta.extrato!, ultimo: a.agora(), erro } }), atualizado_em: a.agora() }).where("id", "=", ct.id).execute();
    });
    return { novos, casados, erro };
  }

  // ---------- Conferir comprovante de Pix (spec 99 §1.1) ----------
  // O cliente mostra o print: confere no banco ligado (pelo E2E, o código que todo Pix tem), no extrato importado e nos
  // Pix cobrados pelo próprio Gesthor. "confirmado" = achou o E2E; "provavel" = achou o valor no dia (sem o código);
  // "ja_usado" = esse comprovante já pagou outra coisa. Aceitar grava o E2E (o mesmo print não paga duas vendas).
  const TELAS_PIX = ["pdv", "contas_receber", "vendas", "delivery", "mesas_comandas", "fluxo_caixa"] as const;
  rota("POST", "/v1/pix/conferir", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    if (!TELAS_PIX.some((t) => podeAcessar(s.acesso, t))) throw new ErroApi(403, "sem_permissao", "Sem acesso para conferir Pix.");
    const e = await corpo(
      c,
      z.object({
        e2e: z.string().trim().max(40).optional(),
        valor: z.number().int().min(1),
        data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        pagador: z.string().trim().max(120).optional(),
        aceitar: z.object({ origem_tipo: z.string().max(30), origem_id: z.uuid().optional() }).optional(),
      }),
    );
    const e2e = (e.e2e ?? "").replace(/\s+/g, "").toUpperCase();
    const e2eValido = /^E\d{8}\d{12}[A-Z0-9]{11}$/.test(e2e);
    if (e.e2e && !e2eValido) throw new ErroApi(422, "e2e_invalido", "Esse código não parece um E2E de Pix (começa com E e tem 32 letras e números).");
    // o E2E carrega a data (posições 10 a 17)
    const data = e.data ?? (e2eValido ? `${e2e.slice(9, 13)}-${e2e.slice(13, 15)}-${e2e.slice(15, 17)}` : hojeEm("America/Sao_Paulo", a.agora()));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      if (e2eValido) {
        const ja = await tx.selectFrom("comprovante_pix").select(["origem_tipo", "momento"]).where("tenant_id", "=", s.tenantId).where("e2e", "=", e2e).executeTakeFirst();
        if (ja) return { situacao: "ja_usado" as const, onde: "Gesthor", mensagem: `Esse comprovante já foi usado em ${new Date(ja.momento).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}${ja.origem_tipo ? ` (${ja.origem_tipo})` : ""}. Não aceite de novo.` };
      }
      // extrato já importado (OFX, Next ou banco direto)
      const imp = await tx.selectFrom("extrato_lancamento").select(["identificador", "valor", "contraparte", "descricao"]).where("tenant_id", "=", s.tenantId).where("credito", "=", 1).where("data", "=", data).where("valor", "=", e.valor).execute();
      const impE2e = e2eValido ? imp.find((x) => x.identificador.toUpperCase().includes(e2e)) : undefined;
      if (impE2e) return { situacao: "confirmado" as const, onde: "extrato do banco", mensagem: `Caiu: ${(e.valor / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}${impE2e.contraparte ? ` de ${impE2e.contraparte}` : ""}.` };
      // Pix cobrado pelo próprio Gesthor e pago
      const cob = await tx.selectFrom("cobranca").select(["id", "valor", "descricao", "atualizado_em"]).where("tenant_id", "=", s.tenantId).where("tipo", "=", "pix").where("status", "=", "pago").where("valor", "=", e.valor).execute();
      const cobDia = cob.filter((x) => hojeEm("America/Sao_Paulo", Number(x.atualizado_em)) === data);
      return { situacao: null, imp, cobDia };
    });
    let res: { situacao: "confirmado" | "provavel" | "nao_achado" | "ja_usado"; onde: string; mensagem: string };
    if (r.situacao) res = r as typeof res;
    else {
      // banco ligado direto: lê o extrato do dia e procura o E2E
      let achado: { e2e: boolean; contraparte: string | null } | null = null;
      if (bancoDireto) {
        const contas = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("conta_pagamento").select(["id", "banco_json"]).where("tenant_id", "=", s.tenantId).where("provedor", "=", PROVEDOR_DIRETO).where("apagado_em", "is", null).execute());
        for (const k of contas.filter((x) => ler<{ extrato?: { ativo?: boolean } }>(x.banco_json).extrato?.ativo)) {
          const dir = await a.emTenant(s.tenantId, (tx) => contaDireta(a, bancoDireto, tx, s.tenantId, k.id)).catch(() => null);
          const lancs = dir?.prov.extrato ? await dir.prov.extrato(data, data).catch(() => []) : [];
          const porE2e = e2eValido ? lancs.find((l) => l.credito && (l.e2e ?? "").toUpperCase() === e2e) : undefined;
          if (porE2e) { achado = { e2e: true, contraparte: porE2e.contraparte }; break; }
          const porValor = lancs.find((l) => l.credito && l.valor === e.valor);
          if (porValor && !achado) achado = { e2e: false, contraparte: porValor.contraparte };
        }
      }
      const reais = (e.valor / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
      if (achado?.e2e) res = { situacao: "confirmado", onde: "banco", mensagem: `Caiu: ${reais}${achado.contraparte ? ` de ${achado.contraparte}` : ""}.` };
      else if (achado || r.imp.length || r.cobDia.length) {
        const quem = achado?.contraparte ?? r.imp[0]?.contraparte ?? null;
        res = { situacao: "provavel", onde: achado ? "banco" : r.imp.length ? "extrato do banco" : "Pix do Gesthor", mensagem: `Entrou ${reais} nesse dia${quem ? ` de ${quem}` : ""}, mas sem o código do comprovante para bater 100%. Confira o nome de quem pagou.` };
      } else res = { situacao: "nao_achado", onde: "", mensagem: `Não achei ${reais} entrando em ${data.split("-").reverse().join("/")}. Não entregue a mercadoria até o dinheiro aparecer no banco.` };
    }
    // aceitar: grava o E2E para não servir de novo (só quando o dinheiro foi achado)
    if (e.aceitar && e2eValido && (res.situacao === "confirmado" || res.situacao === "provavel")) {
      const aceitar = e.aceitar;
      await a.emTenant(s.tenantId, (tx) =>
        tx.insertInto("comprovante_pix").values({ id: uuidv7(), tenant_id: s.tenantId, e2e, valor: e.valor, data, pagador: e.pagador ?? null, origem_tipo: aceitar.origem_tipo, origem_id: aceitar.origem_id ?? null, situacao: res.situacao, usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() }).execute(),
      );
    }
    return c.json({ ...res, e2e: e2eValido ? e2e : null, data, valor: e.valor, aceito: !!(e.aceitar && e2eValido && (res.situacao === "confirmado" || res.situacao === "provavel")) });
  });

  rota("POST", "/v1/conciliacao/importar", { tela: "fluxo_caixa" }, async (c) => {
    const s = c.get("sessao");
    const contas = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("conta_pagamento").select(["id", "banco_json"]).where("tenant_id", "=", s.tenantId).where("provedor", "in", ["next", PROVEDOR_DIRETO]).where("apagado_em", "is", null).execute());
    let novos = 0;
    let casados = 0;
    for (const k of contas.filter((x) => ler<{ extrato?: { ativo?: boolean } }>(x.banco_json).extrato?.ativo)) {
      const r = await importar(s.tenantId, k.id);
      novos += r.novos;
      casados += r.casados;
    }
    return c.json({ novos, casados });
  });

  /** Lista para conferir (spec 81 item 83): contas (banco e OFX) com saldo, lançamentos com filtro de conta, situação e período. */
  rota("GET", "/v1/conciliacao", { tela: "fluxo_caixa" }, async (c) => {
    const s = c.get("sessao");
    const contaId = c.req.query("conta");
    const sit = c.req.query("situacao");
    const de = c.req.query("de");
    const ate = c.req.query("ate");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const contas = (await tx.selectFrom("conta_pagamento").select(["id", "conta", "banco_json", "provedor"]).where("tenant_id", "=", s.tenantId).where("provedor", "in", ["next", "ofx", PROVEDOR_DIRETO]).where("apagado_em", "is", null).execute()).map((k) => ({
        id: k.id,
        nome: k.conta,
        ofx: k.provedor === "ofx",
        extrato: ler<{ extrato?: { ativo: boolean; ultimo?: number | null; erro?: string | null; saldo?: number; saldo_em?: string } }>(k.banco_json).extrato ?? null,
      }));
      let q = tx.selectFrom("extrato_lancamento").select(["id", "conta_id", "data", "valor", "credito", "descricao", "contraparte", "situacao", "casado_tipo"]).where("tenant_id", "=", s.tenantId);
      if (contaId) q = q.where("conta_id", "=", contaId);
      if (de && /^\d{4}-\d{2}-\d{2}$/.test(de)) q = q.where("data", ">=", de);
      if (ate && /^\d{4}-\d{2}-\d{2}$/.test(ate)) q = q.where("data", "<=", ate);
      const lanc = await q.orderBy("data", "desc").orderBy("momento", "desc").limit(1000).execute();
      const filtrados = sit ? lanc.filter((l) => l.situacao === sit) : lanc;
      const tot = { conciliados: lanc.filter((l) => l.situacao === "conciliado").length, a_identificar: lanc.filter((l) => l.situacao === "a_identificar").length, entradas: lanc.filter((l) => l.credito).reduce((x, l) => x + l.valor, 0), saidas: lanc.filter((l) => !l.credito).reduce((x, l) => x + l.valor, 0) };
      return { contas, totais: tot, lancamentos: filtrados.slice(0, 500), a_identificar: lanc.filter((l) => l.situacao === "a_identificar").slice(0, 200), conciliados: lanc.filter((l) => l.situacao !== "a_identificar").slice(0, 50) };
    });
    return c.json(r);
  });

  /**
   * Importar o extrato OFX (spec 81 item 81): para bancos sem extrato pela integração. A conta vira uma "conta OFX"
   * (agência e conta do arquivo); os lançamentos entram sem duplicar e casam como os do banco. Guarda o saldo do arquivo.
   */
  rota("POST", "/v1/conciliacao/ofx", { tela: "fluxo_caixa" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ arquivo: z.string().min(10).max(6_000_000), base64: z.boolean().default(false) }));
    let texto = e.arquivo;
    if (e.base64) texto = Buffer.from(e.arquivo, "base64").toString("latin1");
    let ofx;
    try {
      ofx = lerOfx(texto);
    } catch (err) {
      throw new ErroApi(422, "ofx_invalido", err instanceof Error ? err.message : "Arquivo inválido.");
    }
    const chave = `${ofx.banco ?? "?"}|${ofx.agencia ?? ""}|${ofx.conta ?? ""}`;
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let conta = await tx.selectFrom("conta_pagamento").select(["id", "banco_json"]).where("tenant_id", "=", s.tenantId).where("provedor", "=", "ofx").where("conta_id", "=", chave).where("apagado_em", "is", null).executeTakeFirst();
      if (!conta) {
        const id = uuidv7();
        const nome = `Banco ${ofx.banco ?? ""}${ofx.conta ? ` · conta ${ofx.conta}` : ""} (OFX)`.trim();
        await tx.insertInto("conta_pagamento").values({ id, tenant_id: s.tenantId, provedor: "ofx", conexao: "arquivo", conta: nome, conta_id: chave, token_cifrado: "", refresh_cifrado: null, expira_em: null, public_key: null, banco_json: JSON.stringify({ extrato: { ativo: true, ofx: true } }), ...a.controle() }).execute();
        conta = { id, banco_json: null };
      }
      let novos = 0;
      let casados = 0;
      for (const l of ofx.lancamentos) {
        const g = await gravar(tx, s.tenantId, conta.id, `ofx|${l.id}`.slice(0, 200), { data: l.data, valor: Math.abs(l.valor), credito: l.valor > 0, descricao: l.descricao, contraparte: null });
        if (g.novo) novos++;
        if (g.casado) casados++;
      }
      const meta = ler<{ extrato?: Record<string, unknown> }>(conta.banco_json);
      await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify({ ...meta, extrato: { ...(meta.extrato ?? {}), ativo: true, ofx: true, ultimo: a.agora(), erro: null, ...(ofx.saldo ? { saldo: ofx.saldo.valor, saldo_em: ofx.saldo.data } : {}) } }), atualizado_em: a.agora() }).where("id", "=", conta.id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "fluxo_caixa", acao: "importar_ofx", entidade: "conta_pagamento", entidadeId: conta.id, depois: { lancamentos: ofx.lancamentos.length, novos } });
      return { conta_id: conta.id, lidos: ofx.lancamentos.length, novos, casados, saldo: ofx.saldo };
    });
    return c.json(r);
  });

  /**
   * Resolver um lançamento "a identificar" (spec 81 item 79): conferido, ignorar, é tarifa do banco, lançar como despesa
   * (categoria), baixar um título (conta a pagar em aberto, para saídas; parcela a receber, para entradas). "lembrar"
   * guarda a escolha para os próximos lançamentos com o mesmo texto.
   */
  rota("POST", "/v1/conciliacao/:id", { tela: "fluxo_caixa" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(
      c,
      z.object({
        acao: z.enum(["conferido", "ignorar", "tarifa", "despesa", "baixar_titulo"]),
        nota: z.string().trim().max(200).optional(),
        categoria_id: z.uuid().optional(),
        titulo_id: z.uuid().optional(),
        lembrar: z.boolean().default(false),
      }),
    );
    await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("extrato_lancamento").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("situacao", "=", "a_identificar").executeTakeFirst();
      if (!l) throw naoEncontrado("Lançamento a identificar");
      const loja = s.acesso.lojas[0];
      if (!loja) throw new ErroApi(409, "sem_loja", "Nenhuma loja para lançar.");
      if (e.acao === "conferido" || e.acao === "ignorar") {
        await tx.updateTable("extrato_lancamento").set({ situacao: e.acao === "ignorar" ? "ignorado" : "conferido" }).where("id", "=", id).execute();
      } else if (e.acao === "tarifa" || e.acao === "despesa") {
        if (l.credito) throw new ErroApi(422, "e_entrada", "Este lançamento é uma entrada; tarifa e despesa são para saídas.");
        const cat = e.acao === "tarifa" ? await categoriaPorNome(tx, s.tenantId, CATEGORIA_TARIFA) : (e.categoria_id ?? null);
        await lancarDespesa(tx, s.tenantId, s.usuarioId, loja, { id, data: l.data, valor: l.valor, descricao: l.descricao }, cat);
      } else {
        if (!e.titulo_id) throw new ErroApi(422, "titulo", "Escolha o título.");
        if (!l.credito) {
          const t = await tx.selectFrom("titulo_pagar").select(["id", "loja_id", "valor", "status"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.titulo_id).executeTakeFirst();
          if (!t || t.status !== "aberto") throw naoEncontrado("Conta a pagar em aberto");
          const pagId = uuidv7();
          await tx.insertInto("pagamento_conta").values({ id: pagId, tenant_id: s.tenantId, loja_id: t.loja_id, titulo_id: t.id, valor: l.valor, juros: 0, desconto: 0, forma: "transferencia", sessao_id: null, usuario_id: s.usuarioId, momento: meioDia(l.data), ...a.controle() }).execute();
          await tx.updateTable("extrato_lancamento").set({ situacao: "conciliado", casado_tipo: "pagamento", casado_id: pagId }).where("id", "=", id).execute();
        } else {
          const t = await tx.selectFrom("titulo_receber").select(["id", "loja_id", "cliente_id", "origem_id", "parcela", "parcelas", "vencimento", "valor", "status", "forma", "boleto_status"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.titulo_id).executeTakeFirst();
          if (!t || t.status !== "aberto") throw naoEncontrado("Parcela a receber em aberto");
          const pago = await tx.selectFrom("baixa").select((x) => x.fn.sum<number>("valor").as("v")).where("tenant_id", "=", s.tenantId).where("titulo_id", "=", t.id).executeTakeFirst();
          const saldo = t.valor - Number(pago?.v ?? 0);
          if (saldo <= 0) throw new ErroApi(409, "ja_pago", "Esta parcela já está paga.");
          await baixarTitulos(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, clienteId: t.cliente_id, abertos: [{ ...t, pago: Number(pago?.v ?? 0), saldo }] as never, valor: l.valor, forma: "outro", cobrarEncargos: false, sessaoId: null, hoje: l.data });
          const b = await tx.selectFrom("baixa").select("id").where("tenant_id", "=", s.tenantId).where("titulo_id", "=", t.id).orderBy("momento", "desc").executeTakeFirst();
          await tx.updateTable("extrato_lancamento").set({ situacao: "conciliado", casado_tipo: "recebimento", casado_id: b?.id ?? t.id }).where("id", "=", id).execute();
        }
      }
      if (e.lembrar && (e.acao === "tarifa" || e.acao === "despesa" || e.acao === "ignorar")) {
        const texto = textoRegra(l.descricao).slice(0, 60);
        if (texto.length >= 4) await tx.insertInto("conciliacao_regra").values({ id: uuidv7(), tenant_id: s.tenantId, texto, acao: e.acao, categoria_id: e.acao === "despesa" ? (e.categoria_id ?? null) : null, criado_em: a.agora() }).execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "fluxo_caixa", acao: `conciliacao_${e.acao}`, entidade: "extrato_lancamento", entidadeId: id, depois: { nota: e.nota ?? null, titulo_id: e.titulo_id ?? null, lembrar: e.lembrar } });
    });
    return c.body(null, 204);
  });

  return {
    /** 8h, 13h e 19h: extrato de todas as contas com conciliação ativa. */
    async importarTodas() {
      if (!bancoOp && !bancoDireto) return 0;
      const ts = await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("ativo", "=", 1).execute());
      let n = 0;
      for (const t of ts) {
        const contas = await a.emTenant(t.id, (tx) => tx.selectFrom("conta_pagamento").select(["id", "banco_json"]).where("tenant_id", "=", t.id).where("provedor", "in", ["next", PROVEDOR_DIRETO]).where("apagado_em", "is", null).execute()).catch(() => []);
        for (const k of contas.filter((x) => ler<{ extrato?: { ativo?: boolean } }>(x.banco_json).extrato?.ativo)) n += (await importar(t.id, k.id).catch(() => ({ novos: 0 }))).novos;
      }
      return n;
    },
  };
}
