/**
 * Pagar fornecedores pelo banco (spec 72 §10, PagFor): o lojista marca como cada conta a pagar sai (boleto pela linha
 * digitável, Pix pela chave do fornecedor ou TED para a conta dele), o Gesthor gera a remessa CNAB 240 para ele subir no
 * internet banking e aprovar, e o retorno do banco dá baixa nas pagas, marca as agendadas e mostra as rejeitadas.
 * 13 bancos (pagfor/ListaBancos da NeXT). Não precisa de credencial de API do banco: só a conta e, em alguns, o convênio.
 */
import { BANCOS_PAGFOR, avisosDoRetornoPagFor, exigirTela, faltaParaPagar, hojeEm, lerLinhaDigitavel, montarIniPagFor, normalizarChavePix, seuNumeroDe, uuidv7, type FavorecidoConta, type FormaPagFor, type PagamentoPagFor } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { cifrar, decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";
import { configurarPagFor, gerarRemessaPagFor, incluirCliente, lerRetornoPagFor } from "../servicos/next.js";
import type { OpcoesBanco } from "./pagamentos.js";
import { EM_ANDAMENTO } from "./pagarDireto.js";

interface MetaPagFor {
  modo: "pagfor";
  banco_numero: string;
  banco_nome: string;
  agencia: string;
  agencia_dv?: string | undefined;
  conta: string;
  conta_dv: string;
  convenio?: string | undefined;
  remessa_seq: number;
}
interface PagarJson {
  forma: FormaPagFor;
  linha?: string | undefined;
  pix_chave?: string | undefined;
}
interface PagamentoForn {
  pix_chave?: string;
  banco?: string;
  agencia?: string;
  agencia_dv?: string;
  conta?: string;
  conta_dv?: string;
}

const ler = <T,>(j: unknown): T | null => (typeof j === "string" && j ? (JSON.parse(j) as T) : null);
/** Forma da baixa no Gesthor para cada forma do banco. */
const FORMA_BAIXA: Record<FormaPagFor, "boleto" | "pix" | "outro"> = { boleto: "boleto", pix: "pix", ted: "outro" };

export function registrarPagFor({ a, rota, corpo, idDaRota }: Contexto, bancoOp: OpcoesBanco | null) {
  const hoje = () => hojeEm("America/Sao_Paulo", a.agora());
  const exigirNext = () => {
    if (!bancoOp) throw new ErroApi(503, "sem_next", "A conexão com bancos ainda não está ligada neste servidor.");
    return bancoOp;
  };

  async function contaPagFor(tx: Tx, tenantId: string) {
    if (!bancoOp) return null;
    const ct = await tx.selectFrom("conta_pagamento").select(["id", "token_cifrado", "banco_json"]).where("tenant_id", "=", tenantId).where("provedor", "=", "pagfor").where("apagado_em", "is", null).orderBy("criado_em").executeTakeFirst();
    if (!ct) return null;
    const t = await tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", tenantId).executeTakeFirst();
    if (!t?.documento) return null;
    return { id: ct.id, meta: ler<MetaPagFor>(ct.banco_json)!, empresa: t, cliente: { cnpj: t.documento, token: decifrar(bancoOp.chave, ct.token_cifrado).toString("utf8") } };
  }

  // ---------------- configurar a conta pagadora ----------------
  rota("GET", "/v1/bancos/pagfor", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const ct = await a.emTenant(s.tenantId, (tx) => contaPagFor(tx, s.tenantId));
    return c.json({ ligado: !!bancoOp, bancos: BANCOS_PAGFOR, conta: ct ? { id: ct.id, banco: ct.meta.banco_numero, banco_nome: ct.meta.banco_nome, agencia: ct.meta.agencia, conta: `${ct.meta.conta}-${ct.meta.conta_dv}`, convenio: ct.meta.convenio ?? null } : null });
  });

  rota("POST", "/v1/bancos/pagfor", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono configura a conta de pagamentos.");
    const o = exigirNext();
    const e = await corpo(
      c,
      z.object({
        banco_numero: z.enum(BANCOS_PAGFOR.map((b) => b.numero) as [string, ...string[]]),
        agencia: z.string().trim().regex(/^\d{1,5}$/, "Agência só com números."),
        agencia_dv: z.string().trim().max(1).optional(),
        conta: z.string().trim().regex(/^\d{1,12}$/, "Conta só com números."),
        conta_dv: z.string().trim().min(1, "Dígito da conta.").max(2),
        convenio: z.string().trim().max(20).optional(),
      }),
    );
    const b = BANCOS_PAGFOR.find((x) => x.numero === e.banco_numero)!;
    const t = await a.semTenant((tx) => tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", s.tenantId).executeTakeFirstOrThrow());
    if (!t.documento) throw new ErroApi(422, "sem_documento", "Cadastre o CNPJ/CPF da empresa antes.");
    const lj = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("loja").select("endereco_json").where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).orderBy("criado_em").executeTakeFirst());
    const end = ler<{ logradouro?: string; numero?: string; complemento?: string; municipio?: string; uf?: string; cep?: string }>(lj?.endereco_json) ?? {};
    let token: string;
    try {
      token = await incluirCliente(o.next, t.documento, t.nome);
      const empresa = [
        "[Empresa]",
        `TipoInscricao=${t.documento.length === 11 ? 1 : 2}`,
        `NumeroInscricao=${t.documento}`,
        `Nome=${t.nome.slice(0, 30)}`,
        `Convenio=${e.convenio ?? ""}`,
        `AgenciaCodigo=${e.agencia}`,
        `AgenciaDV=${e.agencia_dv ?? ""}`,
        `ContaNumero=${e.conta}`,
        `ContaDV=${e.conta_dv}`,
        "TipoConta=1",
        `Logradouro=${end.logradouro ?? ""}`,
        `Numero=${end.numero ?? ""}`,
        `Complemento=${end.complemento ?? ""}`,
        `Cidade=${end.municipio ?? ""}`,
        `CEP=${(end.cep ?? "").replace(/\D/g, "")}`,
        `Estado=${end.uf ?? ""}`,
        "[PagFor]",
        "UsarDadosConfig=1",
      ].join("\n");
      await configurarPagFor(o.next, { cnpj: t.documento, token }, b.numero, empresa);
    } catch (err) {
      throw new ErroApi(422, "banco_recusou", `Não deu para configurar: ${err instanceof Error ? err.message : "erro"}.`);
    }
    const id = await a.emTenant(s.tenantId, async (tx) => {
      const atual = await contaPagFor(tx, s.tenantId);
      const meta: MetaPagFor = { modo: "pagfor", banco_numero: b.numero, banco_nome: b.nome, agencia: e.agencia, agencia_dv: e.agencia_dv, conta: e.conta, conta_dv: e.conta_dv, convenio: e.convenio, remessa_seq: atual?.meta.remessa_seq ?? 0 };
      const id = atual?.id ?? uuidv7();
      if (atual) await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify(meta), conta: b.nome, conta_id: b.numero, token_cifrado: cifrar(o.chave, token), atualizado_em: a.agora() }).where("id", "=", id).execute();
      else await tx.insertInto("conta_pagamento").values({ id, tenant_id: s.tenantId, provedor: "pagfor", conexao: "arquivo", conta: b.nome, conta_id: b.numero, token_cifrado: cifrar(o.chave, token), refresh_cifrado: null, expira_em: null, public_key: null, banco_json: JSON.stringify(meta), ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "configurar_pagfor", entidade: "conta_pagamento", entidadeId: id, depois: { banco: b.numero, agencia: e.agencia } });
      return id;
    });
    return c.json({ id, banco: b.nome });
  });

  // ---------------- como pagar cada conta ----------------
  rota("PUT", "/v1/pagar/:id/banco", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ forma: z.enum(["boleto", "pix", "ted"]).nullable(), linha: z.string().trim().max(60).optional(), pix_chave: z.string().trim().max(77).optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_pagar").select(["id", "loja_id", "status", "valor", "vencimento", "pagfor_status"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!t) throw naoEncontrado("Conta");
      exigirTela(s.acesso, "contas_pagar", t.loja_id);
      if (t.status !== "aberto") throw new ErroApi(409, "nao_aberta", "Só conta em aberto vai para o banco.");
      if (t.pagfor_status && EM_ANDAMENTO.includes(t.pagfor_status)) throw new ErroApi(409, "no_banco", "Esta conta já está no banco. Espere o retorno.");
      let aviso: string | null = null;
      if (e.forma === "boleto") {
        const l = lerLinhaDigitavel(e.linha ?? "", hoje());
        if (!l) throw new ErroApi(422, "linha_invalida", "Linha digitável inválida. Confira os números do boleto (concessionária e tributo ainda não).");
        if (l.valor && l.valor !== t.valor) aviso = `O boleto é de ${(l.valor / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} e a conta é de ${(t.valor / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}. Vai pagar o valor da conta.`;
      }
      if (e.forma === "pix" && e.pix_chave && !normalizarChavePix(e.pix_chave)) throw new ErroApi(422, "chave_invalida", "Chave Pix inválida.");
      const pj: PagarJson | null = e.forma ? { forma: e.forma, ...(e.forma === "boleto" ? { linha: e.linha!.replace(/\D/g, "") } : {}), ...(e.forma === "pix" && e.pix_chave ? { pix_chave: e.pix_chave } : {}) } : null;
      const ctl = a.controle();
      await tx.updateTable("titulo_pagar").set({ pagar_json: pj ? JSON.stringify(pj) : null, pagfor_status: null, pagfor_erro: null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      return { aviso };
    });
    return c.json(r);
  });

  /** Monta o pagamento de uma conta (o que faltar volta como motivo). */
  async function pagamentoDe(tx: Tx, tenantId: string, t: { id: string; descricao: string; valor: number; vencimento: string; fornecedor_id: string | null; pagar_json: string | null }): Promise<PagamentoPagFor | { motivo: string }> {
    const pj = ler<PagarJson>(t.pagar_json);
    if (!pj) return { motivo: "sem forma de pagamento pelo banco" };
    const f = t.fornecedor_id ? await tx.selectFrom("fornecedor").select(["nome", "documento", "banco_json"]).where("tenant_id", "=", tenantId).where("id", "=", t.fornecedor_id).executeTakeFirst() : undefined;
    const fp = ler<PagamentoForn>(f?.banco_json) ?? {};
    const h = hoje();
    const p: PagamentoPagFor = {
      seuNumero: seuNumeroDe(t.id),
      forma: pj.forma,
      valor: t.valor,
      data: t.vencimento < h ? h : t.vencimento,
      nome: f?.nome ?? t.descricao,
      documento: f?.documento ?? "",
      mensagem: t.descricao,
    };
    if (pj.forma === "boleto") {
      const l = lerLinhaDigitavel(pj.linha ?? "", h);
      Object.assign(p, { linha: pj.linha, vencimento: l?.vencimento ?? t.vencimento });
      if (!f) p.nome = "Beneficiario";
    } else if (pj.forma === "pix") p.pixChave = pj.pix_chave || fp.pix_chave || "";
    else if (fp.banco && fp.agencia && fp.conta) p.conta = { banco: fp.banco, agencia: fp.agencia, agenciaDv: fp.agencia_dv, conta: fp.conta, contaDv: fp.conta_dv ?? "" } as FavorecidoConta;
    const falta = faltaParaPagar(p);
    if (falta.length) return { motivo: `falta ${falta.join(", ")}${pj.forma !== "boleto" && !pj.pix_chave ? " (no cadastro do fornecedor)" : ""}` };
    return p;
  }

  // ---------------- remessa ----------------
  rota("GET", "/v1/pagar/remessas", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ct = await contaPagFor(tx, s.tenantId);
      const prontas = await tx
        .selectFrom("titulo_pagar")
        .select((x) => [x.fn.countAll<number>().as("n"), sql<number>`coalesce(sum(valor), 0)`.as("v")])
        .where("tenant_id", "=", s.tenantId)
        .where("status", "=", "aberto")
        .where("apagado_em", "is", null)
        .where("pagar_json", "is not", null)
        .where((w) => w.or([w("pagfor_status", "is", null), w("pagfor_status", "=", "rejeitado")]))
        .executeTakeFirst();
      const noBanco = await tx.selectFrom("titulo_pagar").select(["id", "descricao", "valor", "vencimento", "pagfor_status", "pagfor_erro"]).where("tenant_id", "=", s.tenantId).where("status", "=", "aberto").where("pagfor_status", "in", ["remessa", "agendado", "rejeitado"]).orderBy("vencimento").limit(200).execute();
      return {
        conta: ct ? { banco: ct.meta.banco_nome, agencia: ct.meta.agencia, conta: `${ct.meta.conta}-${ct.meta.conta_dv}` } : null,
        prontas: { quantidade: Number(prontas?.n ?? 0), total: Number(prontas?.v ?? 0) },
        no_banco: noBanco,
        remessas: await tx.selectFrom("pagfor_remessa").select(["id", "numero", "nome_arquivo", "quantidade", "total", "momento"]).where("tenant_id", "=", s.tenantId).orderBy("momento", "desc").limit(30).execute(),
      };
    });
    return c.json(r);
  });

  rota("POST", "/v1/pagar/remessas", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const o = exigirNext();
    const e = await corpo(c, z.object({ ids: z.array(z.uuid()).max(500).optional() }));
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const ct = await contaPagFor(tx, s.tenantId);
      if (!ct) throw new ErroApi(409, "sem_conta", "Configure a conta de onde saem os pagamentos (Contas a pagar > Pagar pelo banco).");
      let q = tx.selectFrom("titulo_pagar").select(["id", "loja_id", "descricao", "valor", "vencimento", "fornecedor_id", "pagar_json"]).where("tenant_id", "=", s.tenantId).where("status", "=", "aberto").where("apagado_em", "is", null).where("pagar_json", "is not", null).where((w) => w.or([w("pagfor_status", "is", null), w("pagfor_status", "=", "rejeitado")]));
      if (e.ids?.length) q = q.where("id", "in", e.ids);
      const tits = (await q.orderBy("vencimento").limit(500).execute()).filter((t) => s.acesso.dono || s.acesso.lojas.includes(t.loja_id));
      if (!tits.length) throw new ErroApi(422, "nada_a_pagar", "Nenhuma conta marcada para pagar pelo banco.");
      // desconta o que já foi pago à parte
      const pagos = new Map((await tx.selectFrom("pagamento_conta").select(["titulo_id", sql<string>`coalesce(sum(valor), 0)`.as("v")]).where("tenant_id", "=", s.tenantId).where("titulo_id", "in", tits.map((t) => t.id)).groupBy("titulo_id").execute()).map((x) => [x.titulo_id, Number(x.v)]));
      const itens: { id: string; p: PagamentoPagFor }[] = [];
      const falhas: { titulo_id: string; motivo: string }[] = [];
      for (const t of tits) {
        const saldo = t.valor - (pagos.get(t.id) ?? 0);
        if (saldo <= 0) continue;
        const p = await pagamentoDe(tx, s.tenantId, { ...t, valor: saldo });
        if ("motivo" in p) falhas.push({ titulo_id: t.id, motivo: `${t.descricao}: ${p.motivo}` });
        else itens.push({ id: t.id, p });
      }
      if (!itens.length) throw new ErroApi(422, "contas_incompletas", `Nenhuma conta pôde entrar: ${falhas.map((f) => f.motivo).join("; ")}`, { falhas });
      return { ct, itens, falhas };
    });
    const numero = prep.ct.meta.remessa_seq + 1;
    const ini = montarIniPagFor({ banco: prep.ct.meta.banco_numero, nomeBanco: prep.ct.meta.banco_nome, sequencia: numero, agora: a.agora(), pagador: { documento: prep.ct.empresa.documento!, nome: prep.ct.empresa.nome }, pagamentos: prep.itens.map((i) => i.p) });
    let arquivo: string;
    try {
      arquivo = (await gerarRemessaPagFor(o.next, prep.ct.cliente, ini)).arquivo;
    } catch (err) {
      throw new ErroApi(422, "remessa_recusada", `Não deu para gerar a remessa: ${err instanceof Error ? err.message : "erro"}. Confira a conta e o convênio.`);
    }
    const nome = `PG${String(numero).padStart(6, "0")}.REM`;
    const total = prep.itens.reduce((x, i) => x + i.p.valor, 0);
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.insertInto("pagfor_remessa").values({ id, tenant_id: s.tenantId, conta_id: prep.ct.id, numero, nome_arquivo: nome, arquivo: Buffer.from(arquivo, "latin1").toString("base64"), quantidade: prep.itens.length, total, titulos_json: JSON.stringify(prep.itens.map((i) => ({ id: i.id, ref: i.p.seuNumero, forma: i.p.forma, valor: i.p.valor }))), momento: a.agora() }).execute();
      for (const i of prep.itens) {
        const ctl = a.controle();
        await tx.updateTable("titulo_pagar").set({ pagfor_status: "remessa", pagfor_ref: i.p.seuNumero, pagfor_erro: null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", i.id).execute();
      }
      await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify({ ...prep.ct.meta, remessa_seq: numero }), atualizado_em: a.agora() }).where("id", "=", prep.ct.id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "contas_pagar", acao: "gerar_remessa_pagamentos", entidade: "pagfor_remessa", entidadeId: id, depois: { numero, contas: prep.itens.length, total } });
    });
    return c.json({ id, numero, nome_arquivo: nome, quantidade: prep.itens.length, total, falhas: prep.falhas }, 201);
  });

  rota("GET", "/v1/pagar/remessas/:id/arquivo", { tela: "contas_pagar" }, async (c) => {
    const s: Sessao = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("pagfor_remessa").select(["arquivo", "nome_arquivo"]).where("tenant_id", "=", s.tenantId).where("id", "=", idDaRota(c)).executeTakeFirst());
    if (!r) throw naoEncontrado("Remessa");
    return new Response(Buffer.from(r.arquivo, "base64"), { headers: { "content-type": "text/plain; charset=windows-1252", "content-disposition": `attachment; filename="${r.nome_arquivo}"` } });
  });

  // ---------------- retorno ----------------
  rota("POST", "/v1/pagar/retornos", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const o = exigirNext();
    // o arquivo chega em base64 (upload da tela); a NeXT quer o texto como veio do banco
    const e = await corpo(c, z.object({ nome: z.string().trim().max(120).optional(), arquivo: z.string().min(10).max(8_000_000) }));
    const ct = await a.emTenant(s.tenantId, (tx) => contaPagFor(tx, s.tenantId));
    if (!ct) throw new ErroApi(409, "sem_conta", "Configure a conta de onde saem os pagamentos.");
    const b64 = e.arquivo.replace(/\s/g, "");
    const texto = /^[A-Za-z0-9+/=]+$/.test(b64) ? Buffer.from(b64, "base64").toString("latin1") : e.arquivo;
    let avisos: ReturnType<typeof avisosDoRetornoPagFor>;
    try {
      avisos = avisosDoRetornoPagFor(await lerRetornoPagFor(o.next, ct.cliente, texto));
    } catch (err) {
      throw new ErroApi(422, "retorno_invalido", `O arquivo de retorno não foi lido: ${err instanceof Error ? err.message : "erro"}. Confira se é o retorno de pagamentos do mesmo banco.`);
    }
    const resumo = { lidos: avisos.length, pagos: 0, agendados: 0, rejeitados: 0, nao_encontrados: 0, rejeicoes: [] as string[] };
    await a.emTenant(s.tenantId, async (tx) => {
      const dono = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", s.tenantId).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirstOrThrow();
      for (const av of avisos) {
        const t = await tx.selectFrom("titulo_pagar").select(["id", "loja_id", "valor", "status", "descricao", "pagar_json"]).where("tenant_id", "=", s.tenantId).where("pagfor_ref", "=", av.seuNumero.toUpperCase()).where("apagado_em", "is", null).executeTakeFirst();
        if (!t) {
          resumo.nao_encontrados++;
          continue;
        }
        const ctl = a.controle();
        const marcar = (st: string, erro: string | null) => tx.updateTable("titulo_pagar").set({ pagfor_status: st, pagfor_erro: erro, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", t.id).execute();
        if (av.situacao === "pago") {
          if (t.status === "aberto") {
            const pago = Number((await tx.selectFrom("pagamento_conta").select(sql<string>`coalesce(sum(valor), 0)`.as("v")).where("tenant_id", "=", s.tenantId).where("titulo_id", "=", t.id).executeTakeFirst())?.v ?? 0);
            const saldo = t.valor - pago;
            const forma = FORMA_BAIXA[ler<PagarJson>(t.pagar_json)?.forma ?? "ted"];
            if (saldo > 0) await tx.insertInto("pagamento_conta").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: t.loja_id, titulo_id: t.id, valor: saldo, juros: 0, desconto: 0, forma, sessao_id: null, usuario_id: dono.id, momento: a.agora(), ...a.controle() }).execute();
            await tx.updateTable("titulo_pagar").set({ status: "pago", pagfor_status: "pago", pagfor_erro: null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", t.id).execute();
            resumo.pagos++;
          }
        } else if (av.situacao === "agendado") {
          if (t.status === "aberto") await marcar("agendado", null);
          resumo.agendados++;
        } else {
          if (t.status === "aberto") await marcar("rejeitado", `${av.codigo} ${av.mensagem}`.trim());
          resumo.rejeitados++;
          resumo.rejeicoes.push(`${t.descricao}: ${av.mensagem || av.codigo}`);
        }
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "contas_pagar", acao: "ler_retorno_pagamentos", entidade: "conta_pagamento", entidadeId: ct.id, depois: { arquivo: e.nome ?? null, ...resumo, rejeicoes: resumo.rejeicoes.slice(0, 20) } });
    });
    return c.json(resumo);
  });
}
