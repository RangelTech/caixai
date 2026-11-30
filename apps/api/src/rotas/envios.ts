/**
 * Envio de documentos ao cliente da loja (spec 67 §27.5): cliente com e-mail recebe por e-mail; com WhatsApp, no WhatsApp
 * da loja. Nota autorizada sai sozinha (XML + DANFE/consulta); comprovante, orçamento e pedido têm o botão de enviar.
 * Nunca trava a venda: o envio roda depois, e cada tentativa fica registrada (para quem, quando, se saiu).
 */
import { gerarDanfePdf } from "@caixai/fiscal";
import { exigirTela, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { emailValido, type Mensagem } from "../servicos/email.js";

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const soDigitos = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");

/** Endereço de consulta da NFC-e (o QR Code da nota) ou o portal da NF-e. */
export function linkConsultaNota(xml: string | null, modelo: number, chave: string | null): string | null {
  if (modelo === 65 && xml) {
    const m = /<qrCode>(?:<!\[CDATA\[)?([^<\]]+)(?:\]\]>)?<\/qrCode>/.exec(xml);
    if (m) return m[1]!.trim();
  }
  if (modelo === 55 && chave) return `https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo&nfe=${chave}`;
  return null;
}

type Canal = "email" | "whatsapp";
type Alvo = { tipo: "venda" | "nota" | "pedido" | "orcamento"; id: string };

export function registrarEnvios({ a, rota, corpo, idDaRota, correio, whatsapp }: Contexto, d: { pdfComercial: (tenantId: string, tipo: "pedido" | "orcamento", id: string) => Promise<{ pdf: Uint8Array; numero: number; total: number; clienteId: string | null; lojaId: string } | null> }) {
  async function registrar(tenantId: string, alvo: Alvo, canal: Canal, destino: string, assunto: string, ok: boolean, erro: string | null) {
    await a.emTenant(tenantId, (tx) =>
      tx.insertInto("envio_doc").values({ id: uuidv7(), tenant_id: tenantId, alvo_tipo: alvo.tipo, alvo_id: alvo.id, canal, destino, assunto, ok: ok ? 1 : 0, erro, momento: a.agora() }).execute(),
    );
  }

  async function contato(tx: Tx, tenantId: string, clienteId: string | null) {
    if (!clienteId) return null;
    return (await tx.selectFrom("cliente").select(["id", "nome", "email", "telefone"]).where("tenant_id", "=", tenantId).where("id", "=", clienteId).executeTakeFirst()) ?? null;
  }
  async function lojaDe(tx: Tx, tenantId: string, lojaId: string) {
    const l = await tx.selectFrom("loja").select(["nome", "aviso_email", "aviso_whatsapp"]).where("tenant_id", "=", tenantId).where("id", "=", lojaId).executeTakeFirst();
    return { nome: l?.nome ?? "Sua loja", email: l?.aviso_email !== 0, whats: l?.aviso_whatsapp !== 0 };
  }

  /** Manda por um canal e registra. Devolve se saiu. */
  async function mandar(tenantId: string, alvo: Alvo, canal: Canal, para: string, clienteId: string | null, m: Mensagem, textoWhats: string): Promise<boolean> {
    let ok = false;
    let erro: string | null = null;
    try {
      if (canal === "email") {
        if (!correio) throw new Error("e-mail desligado neste servidor");
        if (!emailValido(para)) throw new Error("e-mail inválido");
        await correio.enviar({ ...m, para });
        ok = true;
      } else {
        ok = await whatsapp.avisar(tenantId, clienteId, para, textoWhats);
        if (!ok) erro = "WhatsApp da loja não conectado ou sem conversa com o cliente";
      }
    } catch (e) {
      erro = e instanceof Error ? e.message.slice(0, 200) : "falha";
    }
    await registrar(tenantId, alvo, canal, canal === "email" ? para : soDigitos(para), m.assunto, ok, erro).catch(() => null);
    return ok;
  }

  // ---------------- nota fiscal ----------------
  async function dadosNota(tenantId: string, notaId: string) {
    return a.emTenant(tenantId, async (tx) => {
      const n = await tx.selectFrom("nota_fiscal").select(["id", "modelo", "numero", "serie", "chave", "status", "xml", "total", "venda_id", "pedido_id", "loja_id"]).where("tenant_id", "=", tenantId).where("id", "=", notaId).executeTakeFirst();
      if (!n) return null;
      const v = n.venda_id ? await tx.selectFrom("venda").select(["cliente_id"]).where("id", "=", n.venda_id).executeTakeFirst() : null;
      const cli = await contato(tx, tenantId, v?.cliente_id ?? null);
      return { n, cli, loja: await lojaDe(tx, tenantId, n.loja_id) };
    });
  }
  async function enviarNota(tenantId: string, notaId: string, canais: Canal[], para?: string) {
    const x = await dadosNota(tenantId, notaId);
    if (!x || x.n.status !== "autorizada") return { email: false, whatsapp: false };
    const nome = x.n.modelo === 65 ? "cupom fiscal (NFC-e)" : x.n.modelo === 55 ? "nota fiscal (NF-e)" : "nota de serviço (NFS-e)";
    const link = linkConsultaNota(x.n.xml, x.n.modelo, x.n.chave);
    const anexos: NonNullable<Mensagem["anexos"]> = [];
    if (x.n.xml) anexos.push({ nome: `${x.n.chave ?? x.n.id}.xml`, conteudo: x.n.xml, tipo: "application/xml" });
    if (x.n.modelo === 55 && x.n.xml) anexos.push({ nome: `${x.n.chave}.pdf`, conteudo: await gerarDanfePdf(x.n.xml).catch(() => new Uint8Array()), tipo: "application/pdf" });
    const m: Mensagem = {
      para: "",
      loja: x.loja.nome,
      assunto: `Sua ${nome} nº ${x.n.numero ?? ""} - ${x.loja.nome}`,
      titulo: `Sua ${nome}`,
      linhas: [`Olá${x.cli ? `, ${x.cli.nome.split(" ")[0]}` : ""}!`, `Segue a ${nome} da sua compra de ${reais(x.n.total ?? 0)}.`, ...(x.n.chave ? [`Chave de acesso: ${x.n.chave}`] : []), "O arquivo XML vai anexado (guarde: é o documento fiscal)."],
      botao: link ? { texto: "Consultar a nota", url: link } : null,
      anexos: anexos.filter((q) => (typeof q.conteudo === "string" ? q.conteudo.length : q.conteudo.byteLength) > 0),
    };
    const texto = `${x.loja.nome}: sua ${nome} de ${reais(x.n.total ?? 0)}.${link ? `\nConsulte: ${link}` : ""}${x.n.chave ? `\nChave: ${x.n.chave}` : ""}`;
    const r = { email: false, whatsapp: false };
    const alvo: Alvo = { tipo: "nota", id: notaId };
    if (canais.includes("email")) {
      const dest = para && canais.length === 1 ? para : x.cli?.email;
      if (dest) r.email = await mandar(tenantId, alvo, "email", dest.trim(), x.cli?.id ?? null, m, texto);
    }
    if (canais.includes("whatsapp")) {
      const dest = para && canais.length === 1 ? para : x.cli?.telefone;
      if (dest) r.whatsapp = await mandar(tenantId, alvo, "whatsapp", dest, x.cli?.id ?? null, m, texto);
    }
    return r;
  }

  // ---------------- comprovante da venda ----------------
  async function enviarVenda(tenantId: string, vendaId: string, canal: Canal, para?: string) {
    const x = await a.emTenant(tenantId, async (tx) => {
      const v = await tx.selectFrom("venda").select(["id", "numero", "total", "momento", "cliente_id", "loja_id", "status"]).where("tenant_id", "=", tenantId).where("id", "=", vendaId).executeTakeFirst();
      if (!v) return null;
      const itens = await tx.selectFrom("venda_item").select(["descricao", "quantidade", "unidade", "total"]).where("tenant_id", "=", tenantId).where("venda_id", "=", vendaId).execute();
      const nota = await tx.selectFrom("nota_fiscal").select(["id"]).where("tenant_id", "=", tenantId).where("venda_id", "=", vendaId).where("status", "=", "autorizada").executeTakeFirst();
      return { v, itens, nota, cli: await contato(tx, tenantId, v.cliente_id), loja: await lojaDe(tx, tenantId, v.loja_id) };
    });
    if (!x) throw naoEncontrado("Venda");
    const dest = para?.trim() || (canal === "email" ? x.cli?.email : x.cli?.telefone);
    if (!dest) throw new ErroApi(422, "sem_contato", canal === "email" ? "O cliente desta venda não tem e-mail. Digite um e-mail." : "O cliente desta venda não tem WhatsApp. Digite um número.");
    const qtd = (q: number, u: string) => (u === "UN" ? String(q / 1000) : `${(q / 1000).toLocaleString("pt-BR")} ${u}`);
    const linhas = x.itens.map((i) => `${qtd(i.quantidade, i.unidade)}× ${i.descricao}: ${reais(i.total)}`);
    const m: Mensagem = {
      para: dest,
      loja: x.loja.nome,
      assunto: `Comprovante da sua compra - ${x.loja.nome}`,
      titulo: `Comprovante da venda nº ${x.v.numero}`,
      linhas: [`Data: ${new Date(x.v.momento).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`, ...linhas, `Total: ${reais(x.v.total)}`, "Este comprovante não é documento fiscal."],
    };
    const ok = await mandar(tenantId, { tipo: "venda", id: vendaId }, canal, dest, x.cli?.id ?? null, m, [`${x.loja.nome}: comprovante da venda nº ${x.v.numero}`, ...linhas, `Total: ${reais(x.v.total)}`].join("\n"));
    // com nota autorizada, vai junto
    if (ok && x.nota) await enviarNota(tenantId, x.nota.id, [canal], dest);
    return ok;
  }

  // ---------------- orçamento e pedido (PDF) ----------------
  async function enviarComercial(tenantId: string, tipo: "pedido" | "orcamento", id: string, canal: Canal, para?: string) {
    const p = await d.pdfComercial(tenantId, tipo, id);
    if (!p) throw naoEncontrado(tipo === "pedido" ? "Pedido" : "Orçamento");
    const x = await a.emTenant(tenantId, async (tx) => ({ cli: await contato(tx, tenantId, p.clienteId), loja: await lojaDe(tx, tenantId, p.lojaId) }));
    const dest = para?.trim() || (canal === "email" ? x.cli?.email : x.cli?.telefone);
    if (!dest) throw new ErroApi(422, "sem_contato", canal === "email" ? "O cliente não tem e-mail. Digite um e-mail." : "O cliente não tem WhatsApp. Digite um número.");
    const nome = tipo === "pedido" ? "Pedido" : "Orçamento";
    const m: Mensagem = {
      para: dest,
      loja: x.loja.nome,
      assunto: `${nome} nº ${p.numero} - ${x.loja.nome}`,
      titulo: `${nome} nº ${p.numero}`,
      linhas: [`Olá${x.cli ? `, ${x.cli.nome.split(" ")[0]}` : ""}!`, `Segue o ${nome.toLowerCase()} nº ${p.numero}, no total de ${reais(p.total)}, em PDF anexo.`, "Qualquer dúvida, é só responder para a loja."],
      anexos: [{ nome: `${nome.toLowerCase()}-${p.numero}.pdf`, conteudo: p.pdf, tipo: "application/pdf" }],
    };
    return mandar(tenantId, { tipo, id }, canal, dest, x.cli?.id ?? null, m, `${x.loja.nome}: ${nome.toLowerCase()} nº ${p.numero}, total ${reais(p.total)}. Peça o PDF por aqui se quiser.`);
  }

  // ---------------- rotas ----------------
  const Entrada = z.object({ canal: z.enum(["email", "whatsapp"]), para: z.string().trim().max(120).optional() });
  const resposta = (ok: boolean, canal: Canal) => {
    if (!ok) throw new ErroApi(422, "nao_enviado", canal === "email" ? "O e-mail não saiu. Confira o endereço e tente de novo." : "Não saiu pelo WhatsApp: confira se o WhatsApp da loja está conectado (Canais) e o número do cliente.");
    return { ok: true };
  };
  const lojaDaVenda = async (s: Sessao, tela: "vendas" | "notas" | "pedidos", tabela: "venda" | "nota_fiscal" | "pedido" | "orcamento", id: string) => {
    const r = await a.emTenant(s.tenantId, (tx) => (tx as unknown as { selectFrom: (t: string) => any }).selectFrom(tabela).select("loja_id").where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst() as Promise<{ loja_id: string } | undefined>);
    if (!r) throw naoEncontrado("Documento");
    exigirTela(s.acesso, tela, r.loja_id);
  };
  rota("POST", "/v1/vendas/:id/enviar", { tela: "vendas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, Entrada);
    await lojaDaVenda(s, "vendas", "venda", id);
    return c.json(resposta(await enviarVenda(s.tenantId, id, e.canal, e.para), e.canal));
  });
  rota("POST", "/v1/notas/:id/enviar", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, Entrada);
    await lojaDaVenda(s, "notas", "nota_fiscal", id);
    const r = await enviarNota(s.tenantId, id, [e.canal], e.para);
    return c.json(resposta(e.canal === "email" ? r.email : r.whatsapp, e.canal));
  });
  for (const tipo of ["pedido", "orcamento"] as const)
    rota("POST", `/v1/${tipo === "pedido" ? "pedidos" : "orcamentos"}/:id/enviar`, { tela: "pedidos" }, async (c) => {
      const s = c.get("sessao");
      const id = idDaRota(c);
      const e = await corpo(c, Entrada);
      await lojaDaVenda(s, "pedidos", tipo, id);
      return c.json(resposta(await enviarComercial(s.tenantId, tipo, id, e.canal, e.para), e.canal));
    });
  /** Histórico de envios de um documento. */
  rota("GET", "/v1/envios", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const tipo = z.enum(["venda", "nota", "pedido", "orcamento"]).parse(c.req.query("tipo"));
    const id = z.uuid().parse(c.req.query("id"));
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("envio_doc").select(["canal", "destino", "assunto", "ok", "erro", "momento"]).where("tenant_id", "=", s.tenantId).where("alvo_tipo", "=", tipo).where("alvo_id", "=", id).orderBy("momento", "desc").limit(50).execute());
    return c.json(r.map((x) => ({ ...x, ok: x.ok === 1 })));
  });

  return {
    /** Nota autorizada: manda sozinha para o cliente da venda, pelos canais que a loja deixou ligados. */
    notaAutorizada(tenantId: string, notaId: string) {
      void (async () => {
        const x = await dadosNota(tenantId, notaId);
        if (!x?.cli) return;
        const canais: Canal[] = [...(x.loja.email && x.cli.email ? (["email"] as const) : []), ...(x.loja.whats && x.cli.telefone ? (["whatsapp"] as const) : [])];
        if (canais.length) await enviarNota(tenantId, notaId, canais);
      })().catch((e) => console.error("envio nota:", e instanceof Error ? e.message : e));
    },
  };
}
