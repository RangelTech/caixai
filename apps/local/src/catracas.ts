/**
 * Catracas da loja (spec 75 §2.2) no servidor local do caixa instalado: funciona sem internet porque decide pela base
 * local (mensalidades e títulos sincronizados). Lista (Control iD, Topdata): manda quem pode passar a cada 5 minutos e
 * a catraca segue sozinha se o computador cair. Online (Henry, Toletus): fica conectado e responde cada identificação.
 */
import { liberadosDaLoja } from "@caixai/api";
import { uuidv7 } from "@caixai/core";
import type { Armazem } from "@caixai/db";
import { controlId, henryOnline, topdata, toletusOnline, type Passagem } from "@caixai/impressao";
import type { ConfigLocal } from "./config.js";

const hojeBr = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);

export interface DriversCatraca {
  controlId: typeof controlId;
  topdata: typeof topdata;
  henryOnline: typeof henryOnline;
  toletusOnline: typeof toletusOnline;
}

export function iniciarCatracas(a: Armazem, cfg: () => ConfigLocal | null, d: DriversCatraca = { controlId, topdata, henryOnline, toletusOnline }) {
  const online = new Map<string, { chave: string; parar: () => void }>();
  let liberados: { cliente_id: string; documento: string; nome: string }[] = [];

  async function registrar(c: { tenant_id: string; loja_id: string; id: string }, p: Passagem) {
    const doc = p.identificador.replace(/\D/g, "");
    await a.emTenant(c.tenant_id, async (tx) => {
      // quem foi barrado não está entre os liberados: acha pelo documento no cadastro
      const cli = liberados.find((l) => l.documento === doc)?.cliente_id ?? (doc ? (await tx.selectFrom("cliente").select(["id", "documento"]).where("tenant_id", "=", c.tenant_id).where("apagado_em", "is", null).execute()).find((x) => (x.documento ?? "").replace(/\D/g, "") === doc)?.id : undefined);
      await tx.insertInto("acesso_passagem").values({ id: uuidv7(), tenant_id: c.tenant_id, loja_id: c.loja_id, catraca_id: c.id, cliente_id: cli ?? null, identificador: p.identificador.slice(0, 40), momento: p.momento, liberado: p.liberado ? 1 : 0, ...a.controle() }).execute();
    });
  }

  async function rodada() {
    const conf = cfg();
    if (!conf) return { catracas: 0 };
    const t = conf.tenant_id;
    const cats = await a.emTenant(t, (tx) => tx.selectFrom("catraca").selectAll().where("tenant_id", "=", t).where("loja_id", "=", conf.loja_id).where("apagado_em", "is", null).execute());
    liberados = await a.emTenant(t, (tx) => liberadosDaLoja(tx, t, conf.loja_id, hojeBr(a.agora())));
    const decidir = async (id: string) => {
      const doc = id.replace(/\D/g, "");
      const l = liberados.find((x) => x.documento === doc || x.documento.endsWith(doc));
      return l ? { liberado: true, mensagem: `BEM-VINDO ${l.nome.split(" ")[0]!.toUpperCase()}` } : { liberado: false, mensagem: "PROCURE A RECEPCAO" };
    };
    for (const c of cats) {
      const chave = `${c.fabricante}|${c.endereco}|${c.porta}|${c.ativo}`;
      const ja = online.get(c.id);
      if (ja && (ja.chave !== chave || c.ativo !== 1)) (ja.parar(), online.delete(c.id));
      if (c.ativo !== 1) continue;
      let situacao = "";
      let enviados: string | null = c.enviados_json;
      try {
        if (c.fabricante === "controlid") {
          const drv = d.controlId({ endereco: c.porta ? `${c.endereco}:${c.porta}` : c.endereco, usuario: c.usuario ?? "admin", senha: c.senha ?? "admin" });
          const r = await drv.enviarLista(liberados);
          for (const p of await drv.lerPassagens(c.sincronizado_em ?? a.agora() - 3_600_000).catch(() => [])) await registrar(c, p);
          situacao = `lista com ${r.total} (entraram ${r.entraram}, saíram ${r.sairam})`;
        } else if (c.fabricante === "topdata") {
          const drv = d.topdata({ endereco: c.porta ? `${c.endereco}:${c.porta}` : c.endereco, usuario: c.usuario ?? "admin", senha: c.senha ?? "admin" });
          const r = await drv.enviarLista(liberados, c.enviados_json ? (JSON.parse(c.enviados_json) as string[]) : []);
          enviados = JSON.stringify(r.enviados);
          situacao = `lista com ${r.total} (entraram ${r.entraram}, saíram ${r.sairam})`;
        } else if (!online.get(c.id)) {
          const fn = c.fabricante === "henry" ? d.henryOnline : d.toletusOnline;
          const h = fn({ ip: c.endereco, ...(c.porta ? { porta: c.porta } : {}) }, decidir, (p) => void registrar(c, p).catch(() => 0));
          online.set(c.id, { chave, parar: h.parar });
          situacao = "conectada (modo online)";
        } else situacao = "conectada (modo online)";
      } catch (e) {
        situacao = `sem resposta: ${e instanceof Error ? e.message.slice(0, 120) : "erro"}`;
      }
      const ctl = a.controle();
      await a.emTenant(t, (tx) => tx.updateTable("catraca").set({ situacao, sincronizado_em: a.agora(), enviados_json: enviados, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", c.id).execute());
    }
    return { catracas: cats.length, liberados: liberados.length };
  }

  return { rodada, parar: () => online.forEach((o) => o.parar()) };
}
