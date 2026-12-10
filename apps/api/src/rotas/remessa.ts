/**
 * Boleto por arquivo, o jeito tradicional (spec 72 §6.5): para quem não consegue a API do banco. O lojista configura o
 * convênio (qualquer banco da tabela CNAB), o Gesthor gera a REMESSA (arquivo .REM + PDF dos boletos) para ele baixar e
 * subir no internet banking, e depois ele sobe o RETORNO do banco: o Gesthor confirma a entrada, marca rejeições e dá baixa
 * nos pagos. Geração e leitura pela API NeXT (GerarRemessa, BoletoGerarPDF, LerRetorno).
 */
import { BANCOS_CNAB, faltaParaBoleto, hojeEm, lerIni, montarIniBoleto, ocorrenciasDoRetorno, uuidv7, type SacadoBoleto } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { cifrar, decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";
import { ErroNext, incluirCliente, type OpcoesNext } from "../servicos/next.js";
import { exigirCota, exigirPorte, registrarUso } from "../servicos/uso.js";
import { baixarTitulos } from "./receber.js";
import type { OpcoesBanco } from "./pagamentos.js";

interface MetaCnab {
  modo: "cnab";
  banco_numero: string;
  banco_nome: string;
  tipo_cobranca: number;
  layout: 240 | 400;
  agencia: string;
  digito_agencia?: string | undefined;
  conta: string;
  digito_conta?: string | undefined;
  convenio?: string | undefined;
  codigo_cedente?: string | undefined;
  carteira?: string | undefined;
  modalidade?: string | undefined;
  multa_pct: number;
  juros_mes_pct: number;
  instrucoes?: string | undefined;
  nosso_seq: number;
  remessa_seq: number;
}

const ler = <T,>(j: unknown): T => (typeof j === "string" ? JSON.parse(j) : (j ?? {})) as T;

/** Chamada crua à NeXT (o cliente REST de servicos/next.ts não exporta o genérico). */
async function next<T>(o: OpcoesNext, cliente: { cnpj: string; token: string }, metodo: string, corpo: Record<string, unknown>): Promise<T> {
  const r = await (o.fetch ?? fetch)(`${(o.url ?? "https://www.apinext.com.br/ws/v1").replace(/\/$/, "")}/boleto/${metodo}`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-CnpjSh": o.cnpjSh.replace(/\D/g, ""), "X-CnpjCliente": cliente.cnpj.replace(/\D/g, ""), "X-Token": cliente.token, "X-Ambiente": String(o.ambiente) },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(60_000),
  });
  const j = (await r.json().catch(() => ({}))) as { sucesso?: boolean; mensagem?: string; dados?: T & { MsgRetorno?: string } };
  if (!r.ok || j.sucesso === false) throw new ErroNext(j.mensagem || `HTTP ${r.status}`, r.status);
  return (j.dados ?? {}) as T;
}

/** Texto do arquivo: a NeXT devolve base64 (Byte[]); aceita texto puro também. */
const textoDe = (v: unknown) => {
  const s = typeof v === "string" ? v : "";
  return /^[A-Za-z0-9+/=\r\n]+$/.test(s) && !s.includes(" ") ? Buffer.from(s, "base64").toString("latin1") : s;
};

export function registrarRemessa({ a, rota, corpo, idDaRota }: Contexto, bancoOp: OpcoesBanco | null) {
  const hoje = () => hojeEm("America/Sao_Paulo", a.agora());
  const exigirNext = () => {
    if (!bancoOp) throw new ErroApi(503, "sem_next", "A conexão com bancos ainda não está ligada neste servidor.");
    return bancoOp;
  };

  async function contaCnab(tx: Tx, tenantId: string, id?: string) {
    if (!bancoOp) return null;
    let q = tx.selectFrom("conta_pagamento").select(["id", "token_cifrado", "banco_json"]).where("tenant_id", "=", tenantId).where("provedor", "=", "cnab").where("apagado_em", "is", null);
    if (id) q = q.where("id", "=", id);
    const ct = await q.orderBy("criado_em").executeTakeFirst();
    if (!ct) return null;
    const t = await tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", tenantId).executeTakeFirst();
    if (!t?.documento) return null;
    return { id: ct.id, meta: ler<MetaCnab>(ct.banco_json), empresa: t, cliente: { cnpj: t.documento, token: decifrar(bancoOp.chave, ct.token_cifrado).toString("utf8") } };
  }

  // ---------------- configurar o boleto por arquivo ----------------
  rota("POST", "/v1/bancos/cnab", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono configura o boleto.");
    const o = exigirNext();
    const e = await corpo(
      c,
      z.object({
        banco_numero: z.enum(BANCOS_CNAB.map((b) => b.numero) as [string, ...string[]]),
        layout: z.union([z.literal(240), z.literal(400)]).optional(),
        agencia: z.string().trim().regex(/^\d{1,6}$/, "Agência só com números."),
        digito_agencia: z.string().trim().max(2).optional(),
        conta: z.string().trim().regex(/^\d{1,15}$/, "Conta só com números."),
        digito_conta: z.string().trim().max(2).optional(),
        convenio: z.string().trim().max(20).optional(),
        codigo_cedente: z.string().trim().max(20).optional(),
        carteira: z.string().trim().max(5).optional(),
        modalidade: z.string().trim().max(10).optional(),
        multa_pct: z.number().min(0).max(2).default(2),
        juros_mes_pct: z.number().min(0).max(10).default(1),
        instrucoes: z.string().trim().max(160).optional(),
        nosso_numero_inicial: z.number().int().min(1).max(9_999_999_999).default(1),
      }),
    );
    const b = BANCOS_CNAB.find((x) => x.numero === e.banco_numero)!;
    const t = await a.semTenant((tx) => tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", s.tenantId).executeTakeFirstOrThrow());
    if (!t.documento) throw new ErroApi(422, "sem_documento", "Cadastre o CNPJ/CPF da empresa antes.");
    let token: string;
    try {
      token = await incluirCliente(o.next, t.documento, t.nome);
    } catch (err) {
      throw new ErroApi(422, "banco_recusou", `Não deu para preparar a integração: ${err instanceof Error ? err.message : "erro"}.`);
    }
    const atual = await a.emTenant(s.tenantId, (tx) => contaCnab(tx, s.tenantId));
    const meta: MetaCnab = { modo: "cnab", banco_numero: b.numero, banco_nome: b.nome, tipo_cobranca: b.tipoCobranca, layout: e.layout ?? b.layout, agencia: e.agencia, digito_agencia: e.digito_agencia, conta: e.conta, digito_conta: e.digito_conta, convenio: e.convenio, codigo_cedente: e.codigo_cedente, carteira: e.carteira, modalidade: e.modalidade, multa_pct: e.multa_pct, juros_mes_pct: e.juros_mes_pct, instrucoes: e.instrucoes, nosso_seq: Math.max(e.nosso_numero_inicial, atual?.meta.nosso_seq ?? 0), remessa_seq: atual?.meta.remessa_seq ?? 0 };
    const id = atual?.id ?? uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      if (atual) await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify(meta), conta: b.nome, conta_id: b.numero, token_cifrado: cifrar(o.chave, token), atualizado_em: a.agora() }).where("id", "=", id).execute();
      else {
        await exigirPorte(tx, s.tenantId, "contas_banco");
        await tx.insertInto("conta_pagamento").values({ id, tenant_id: s.tenantId, provedor: "cnab", conexao: "arquivo", conta: b.nome, conta_id: b.numero, token_cifrado: cifrar(o.chave, token), refresh_cifrado: null, expira_em: null, public_key: null, banco_json: JSON.stringify(meta), ...a.controle() }).execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "configurar_boleto_arquivo", entidade: "conta_pagamento", entidadeId: id, depois: { banco: b.numero, layout: meta.layout } });
    });
    return c.json({ id, banco: b.nome, layout: meta.layout }, atual ? 200 : 201);
  });

  // ---------------- remessa ----------------
  rota("GET", "/v1/receber/remessas", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => ({
      conta: await contaCnab(tx, s.tenantId).then((x) => (x ? { id: x.id, banco: x.meta.banco_nome, layout: x.meta.layout, agencia: x.meta.agencia, conta: x.meta.conta } : null)),
      remessas: await tx.selectFrom("boleto_remessa").select(["id", "numero", "layout", "quantidade", "total", "momento", "nome_arquivo"]).where("tenant_id", "=", s.tenantId).orderBy("momento", "desc").limit(30).execute(),
      a_emitir: await tx.selectFrom("titulo_receber").select((x) => x.fn.countAll<number>().as("n")).where("tenant_id", "=", s.tenantId).where("forma", "=", "boleto").where("boleto_status", "in", ["a_emitir", "erro"]).where("status", "=", "aberto").executeTakeFirst().then((x) => Number(x?.n ?? 0)),
    }));
    return c.json(r);
  });

  rota("POST", "/v1/receber/remessas", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const o = exigirNext();
    const e = await corpo(c, z.object({ ids: z.array(z.uuid()).max(500).optional() }));
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const ct = await contaCnab(tx, s.tenantId);
      if (!ct) throw new ErroApi(409, "sem_arquivo", "Configure o boleto por arquivo em Pagamentos > Meu banco.");
      let q = tx.selectFrom("titulo_receber").selectAll().where("tenant_id", "=", s.tenantId).where("forma", "=", "boleto").where("status", "=", "aberto").where("boleto_status", "in", ["a_emitir", "erro"]);
      if (e.ids?.length) q = q.where("id", "in", e.ids);
      const tits = await q.orderBy("vencimento").limit(500).execute();
      if (!tits.length) throw new ErroApi(422, "nada_a_emitir", "Não há boletos a emitir.");
      const permitidos = s.acesso.dono ? tits : tits.filter((t) => s.acesso.lojas.includes(t.loja_id));
      await exigirCota(a, tx, s.tenantId, "boletos", permitidos.length);
      const lj = await tx.selectFrom("loja").select(["nome", "endereco_json"]).where("id", "=", permitidos[0]!.loja_id).executeTakeFirst();
      const end = ler<{ logradouro?: string; numero?: string; bairro?: string; municipio?: string; uf?: string; cep?: string }>(lj?.endereco_json);
      const falhas: { titulo_id: string; motivo: string }[] = [];
      const itens: { t: (typeof tits)[number]; sacado: SacadoBoleto; nosso: string }[] = [];
      let seq = ct.meta.nosso_seq;
      for (const t of permitidos) {
        const cl = await tx.selectFrom("cliente").select(["nome", "documento", "email", "endereco_json"]).where("id", "=", t.cliente_id).executeTakeFirst();
        const ce = ler<{ logradouro?: string; numero?: string; bairro?: string; municipio?: string; uf?: string; cep?: string; complemento?: string }>(cl?.endereco_json);
        const sacado: SacadoBoleto = { nome: cl?.nome ?? "", documento: cl?.documento ?? "", logradouro: ce.logradouro ?? "", numero: ce.numero ?? "", bairro: ce.bairro ?? "", cidade: ce.municipio ?? "", uf: ce.uf ?? "", cep: ce.cep ?? "", complemento: ce.complemento ?? "", email: cl?.email ?? null };
        const falta = faltaParaBoleto(sacado);
        if (falta.length) {
          falhas.push({ titulo_id: t.id, motivo: `${cl?.nome ?? "Cliente"}: falta ${falta.join(", ")}` });
          continue;
        }
        itens.push({ t, sacado, nosso: String(t.boleto_ref && t.conta_pagamento_id === ct.id ? t.boleto_ref : seq++) });
      }
      if (!itens.length) throw new ErroApi(422, "clientes_incompletos", `Nenhum boleto pôde entrar: ${falhas.map((f) => f.motivo).join("; ")}`, { falhas });
      const m = ct.meta;
      const ini = montarIniBoleto({
        cedente: { nome: ct.empresa.nome, documento: ct.empresa.documento!, logradouro: end.logradouro ?? "", numero: end.numero ?? "", bairro: end.bairro ?? "", cidade: end.municipio ?? "", uf: end.uf ?? "", cep: end.cep ?? "", convenio: m.convenio ?? "", codigoCedente: m.codigo_cedente ?? "", carteira: m.carteira ?? "", modalidade: m.modalidade ?? "" },
        conta: { agencia: m.agencia, digitoAgencia: m.digito_agencia ?? "", conta: m.conta, digitoConta: m.digito_conta ?? "" },
        banco: { numero: m.banco_numero, tipoCobranca: m.tipo_cobranca, cnab: m.layout },
        titulos: itens.map(({ t, sacado, nosso }) => ({ numeroDocumento: `${t.parcela}/${t.parcelas}-${t.id.replace(/-/g, "").slice(-6)}`, seuNumero: t.id.replace(/-/g, "").slice(-15), nossoNumero: nosso, valor: t.valor, vencimento: t.vencimento, emissao: hoje(), multaPct: m.multa_pct, jurosMesPct: m.juros_mes_pct, parcela: t.parcela, totalParcelas: t.parcelas, mensagens: [m.instrucoes ?? "", `Parcela ${t.parcela} de ${t.parcelas}`].filter(Boolean), sacado })),
      });
      return { ct, itens, falhas, ini, seq };
    });
    let arquivo: string;
    let pdf: string | null = null;
    try {
      const r = await next<{ ArqRemessa?: string }>(o.next, prep.ct.cliente, "GerarRemessa", { ArquivoIni: prep.ini });
      arquivo = textoDe(r.ArqRemessa);
      if (!arquivo.trim()) throw new ErroNext("A remessa veio vazia.");
      pdf = (await next<{ PDF?: string }>(o.next, prep.ct.cliente, "BoletoGerarPDF", { ArquivoIni: prep.ini }).catch(() => ({ PDF: undefined }))).PDF ?? null;
    } catch (err) {
      throw new ErroApi(422, "remessa_recusada", `Não deu para gerar a remessa: ${err instanceof Error ? err.message : "erro"}. Confira o convênio, a carteira e a conta.`);
    }
    const numero = prep.ct.meta.remessa_seq + 1;
    const nome = `CX${String(numero).padStart(6, "0")}.REM`;
    const total = prep.itens.reduce((x, i) => x + i.t.valor, 0);
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.insertInto("boleto_remessa").values({ id, tenant_id: s.tenantId, conta_id: prep.ct.id, numero, layout: prep.ct.meta.layout, nome_arquivo: nome, arquivo: Buffer.from(arquivo, "latin1").toString("base64"), pdf, quantidade: prep.itens.length, total, titulos_json: JSON.stringify(prep.itens.map((i) => ({ id: i.t.id, nosso: i.nosso }))), momento: a.agora() }).execute();
      for (const i of prep.itens) {
        const ctl = a.controle();
        await tx.updateTable("titulo_receber").set({ boleto_status: "remessa", boleto_ref: i.nosso, conta_pagamento_id: prep.ct.id, boleto_emitido_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", i.t.id).execute();
      }
      await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify({ ...prep.ct.meta, nosso_seq: prep.seq, remessa_seq: numero }), atualizado_em: a.agora() }).where("id", "=", prep.ct.id).execute();
      await registrarUso(a, tx, s.tenantId, "boletos", prep.itens.length);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "contas_receber", acao: "gerar_remessa", entidade: "boleto_remessa", entidadeId: id, depois: { numero, boletos: prep.itens.length, total } });
    });
    return c.json({ id, numero, nome_arquivo: nome, quantidade: prep.itens.length, total, pdf: !!pdf, falhas: prep.falhas }, 201);
  });

  const remessaDe = async (s: Sessao, id: string) => {
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("boleto_remessa").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst());
    if (!r) throw naoEncontrado("Remessa");
    return r;
  };
  rota("GET", "/v1/receber/remessas/:id/arquivo", { tela: "contas_receber" }, async (c) => {
    const r = await remessaDe(c.get("sessao"), idDaRota(c));
    return new Response(Buffer.from(r.arquivo, "base64"), { headers: { "content-type": "text/plain; charset=windows-1252", "content-disposition": `attachment; filename="${r.nome_arquivo}"` } });
  });
  rota("GET", "/v1/receber/remessas/:id/pdf", { tela: "contas_receber" }, async (c) => {
    const r = await remessaDe(c.get("sessao"), idDaRota(c));
    if (!r.pdf) throw naoEncontrado("PDF dos boletos");
    return new Response(Buffer.from(r.pdf, "base64"), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="boletos-${r.numero}.pdf"` } });
  });

  // ---------------- retorno ----------------
  rota("POST", "/v1/receber/retornos", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const o = exigirNext();
    const e = await corpo(c, z.object({ nome: z.string().trim().max(120).optional(), arquivo: z.string().min(10).max(8_000_000) }));
    const ct = await a.emTenant(s.tenantId, (tx) => contaCnab(tx, s.tenantId));
    if (!ct) throw new ErroApi(409, "sem_arquivo", "Configure o boleto por arquivo em Pagamentos > Meu banco.");
    let ini: Record<string, Record<string, string>>;
    try {
      const r = await next<{ ArqIniRetorno?: unknown }>(o.next, ct.cliente, "LerRetorno", { ArquivoRetorno: e.arquivo.replace(/\s/g, "") });
      const bruto = r.ArqIniRetorno;
      ini = typeof bruto === "object" && bruto ? lerIni(bruto as never) : lerIni(textoDe(bruto));
    } catch (err) {
      throw new ErroApi(422, "retorno_invalido", `O arquivo de retorno não foi lido: ${err instanceof Error ? err.message : "erro"}. Confira se é o retorno do mesmo banco.`);
    }
    const ocorr = ocorrenciasDoRetorno(ini);
    const resumo = { lidos: ocorr.length, pagos: 0, confirmados: 0, rejeitados: 0, nao_encontrados: 0, rejeicoes: [] as string[] };
    await a.emTenant(s.tenantId, async (tx) => {
      const dono = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", s.tenantId).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirstOrThrow();
      for (const oc of ocorr) {
        const t = await tx.selectFrom("titulo_receber").select(["id", "cliente_id", "loja_id", "status", "boleto_status", "valor"]).where("tenant_id", "=", s.tenantId).where("conta_pagamento_id", "=", ct.id).where("boleto_ref", "=", oc.nossoNumero.replace(/^0+/, "") || oc.nossoNumero).executeTakeFirst()
          ?? (await tx.selectFrom("titulo_receber").select(["id", "cliente_id", "loja_id", "status", "boleto_status", "valor"]).where("tenant_id", "=", s.tenantId).where("conta_pagamento_id", "=", ct.id).where("boleto_ref", "=", oc.nossoNumero).executeTakeFirst());
        if (!t) {
          resumo.nao_encontrados++;
          continue;
        }
        if (oc.tipo === "pago") {
          if (t.status !== "pago") {
            const saldo = await tx.selectFrom("titulo_receber").select(["id", "loja_id", "cliente_id", "origem_id", "parcela", "parcelas", "vencimento", "valor", "status", "forma", "boleto_status"]).where("id", "=", t.id).executeTakeFirstOrThrow();
            const pagoAntes = await tx.selectFrom("baixa").select((x) => x.fn.sum<number>("valor").as("v")).where("tenant_id", "=", s.tenantId).where("titulo_id", "=", t.id).executeTakeFirst();
            const restante = saldo.valor - Number(pagoAntes?.v ?? 0);
            if (restante > 0) await baixarTitulos(a, tx, { tenantId: s.tenantId, usuarioId: dono.id, clienteId: t.cliente_id, abertos: [{ ...saldo, saldo: restante }] as never, valor: oc.valorPago, forma: "boleto", cobrarEncargos: false, sessaoId: null, hoje: hoje() });
            await tx.updateTable("titulo_receber").set({ boleto_status: "pago", atualizado_em: a.agora() }).where("id", "=", t.id).execute();
            resumo.pagos++;
          }
        } else if (oc.tipo === "confirmado") {
          if (t.boleto_status === "remessa") await tx.updateTable("titulo_receber").set({ boleto_status: "emitido", atualizado_em: a.agora() }).where("id", "=", t.id).execute();
          resumo.confirmados++;
        } else if (oc.tipo === "rejeitado") {
          await tx.updateTable("titulo_receber").set({ boleto_status: "erro", atualizado_em: a.agora() }).where("id", "=", t.id).execute();
          resumo.rejeitados++;
          resumo.rejeicoes.push(`${oc.nossoNumero}: ${oc.ocorrencia}`);
        } else if (oc.tipo === "baixado" && t.status !== "pago") {
          await tx.updateTable("titulo_receber").set({ boleto_status: "cancelado", atualizado_em: a.agora() }).where("id", "=", t.id).execute();
        }
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "contas_receber", acao: "ler_retorno", entidade: "conta_pagamento", entidadeId: ct.id, depois: { arquivo: e.nome ?? null, ...resumo, rejeicoes: resumo.rejeicoes.slice(0, 20) } });
    });
    return c.json(resumo);
  });
}
