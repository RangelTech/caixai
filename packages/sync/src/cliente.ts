import { relogio, uuidv7 } from "@caixai/core";
import { colunasDe, type Armazem, type NomeTabela, type Tx } from "@caixai/db";
import { ORDEM_TABELAS, regraDe, type LinhaSync, type ResultadoLinha } from "./replicacao.js";
import type { Mudancas } from "./servidor.js";

/** Como o instalado fala com a nuvem (HTTP no app; função direta nos testes). */
export interface Transporte {
  enviar(linhas: LinhaSync[]): Promise<ResultadoLinha[]>;
  buscar(cursor: string): Promise<Mudancas>;
}

type Bruto = Record<string, unknown>;
const tab = (tx: Tx) => tx as unknown as { selectFrom: (t: string) => any; insertInto: (t: string) => any; updateTable: (t: string) => any };

export interface ResumoSync {
  enviadas: number;
  aceitas: number;
  recusadas: { tabela: string; id: string; motivo: string }[];
  recebidas: number;
}

const CURSOR_INICIAL = "0";

/**
 * Uma rodada de sincronização do instalado: primeiro sobe o que é local (sinc nulo),
 * depois desce tudo o que mudou na nuvem desde o cursor.
 */
export async function sincronizar(a: Armazem, tenantId: string, terminalId: string, t: Transporte, loteMax = 500): Promise<ResumoSync> {
  const resumo: ResumoSync = { enviadas: 0, aceitas: 0, recusadas: [], recebidas: 0 };

  // ---- sobe ----
  for (;;) {
    const pendentes = await a.emTenant(tenantId, async (tx) => {
      const out: LinhaSync[] = [];
      for (const tabela of ORDEM_TABELAS) {
        if (!regraDe(tabela)?.sobe || out.length >= loteMax) continue;
        const rs: Bruto[] = await tab(tx).selectFrom(tabela).selectAll().where("tenant_id", "=", tenantId).where("sinc", "is", null).orderBy("versao").limit(loteMax - out.length).execute();
        for (const r of rs) out.push({ tabela, dados: r });
      }
      return out;
    });
    if (pendentes.length === 0) break;
    const res = await t.enviar(pendentes);
    resumo.enviadas += pendentes.length;
    let marcadas = 0;
    await a.emTenant(tenantId, async (tx) => {
      for (const r of res) {
        if (r.resultado === "recusado") {
          resumo.recusadas.push({ tabela: r.tabela, id: r.id, motivo: r.motivo });
          // marca para não reenviar em loop; a pendência fica registrada para o painel
          await tab(tx).updateTable(r.tabela).set({ sinc: `recusado:${r.motivo}`.slice(0, 200) }).where("tenant_id", "=", tenantId).where("id", "=", r.id).execute();
          await tx
            .insertInto("evento_sync")
            .values({ id: uuidv7(), tenant_id: tenantId, terminal_id: terminalId, seq: a.agora(), tipo: `recusa:${r.tabela}`, payload: JSON.stringify({ id: r.id }), hlc: relogio.serializar(a.relogio.tick()), criado_em: a.agora(), recebido_em: null, resultado: "recusado", motivo: r.motivo })
            .execute();
        } else {
          if (r.resultado === "aceito") resumo.aceitas++;
          await tab(tx).updateTable(r.tabela).set({ sinc: r.sinc }).where("tenant_id", "=", tenantId).where("id", "=", r.id).execute();
        }
        marcadas++;
      }
    });
    if (marcadas === 0) break; // nuvem não respondeu nada: evita laço
  }

  // ---- desce ----
  let cursor = await a.emTenant(tenantId, async (tx) => {
    const c = await tx.selectFrom("cursor_sync").select("cursor").where("tenant_id", "=", tenantId).where("terminal_id", "=", terminalId).executeTakeFirst();
    return c?.cursor ?? CURSOR_INICIAL;
  });
  for (;;) {
    const m = await t.buscar(cursor);
    await a.emTenant(tenantId, async (tx) => {
      for (const l of m.linhas) {
        await aplicarLocal(a, tx, tenantId, l);
        resumo.recebidas++;
      }
      cursor = m.cursor;
      const existe = await tx.selectFrom("cursor_sync").select("id").where("tenant_id", "=", tenantId).where("terminal_id", "=", terminalId).executeTakeFirst();
      if (existe) await tx.updateTable("cursor_sync").set({ cursor, atualizado_em: a.agora() }).where("id", "=", existe.id).execute();
      else await tx.insertInto("cursor_sync").values({ id: uuidv7(), tenant_id: tenantId, terminal_id: terminalId, cursor, atualizado_em: a.agora() }).execute();
    });
    if (!m.mais) break;
  }
  return resumo;
}

/** Aplica no instalado uma linha que desceu: último a gravar vence; segredo local não é apagado. */
export async function aplicarLocal(a: Armazem, tx: Tx, tenantId: string, l: LinhaSync): Promise<void> {
  const regra = regraDe(l.tabela);
  const cols = colunasDe(l.tabela as NomeTabela);
  const dados: Bruto = {};
  for (const k of Object.keys(cols)) if (k in l.dados) dados[k] = l.dados[k];
  if (typeof dados.versao === "string") a.relogio.receber(relogio.desserializar(dados.versao));
  const atual: Bruto | undefined = await tab(tx).selectFrom(l.tabela).selectAll().where("tenant_id", "=", tenantId).where("id", "=", dados.id).executeTakeFirst();
  if (atual) {
    // alteração local ainda não enviada e mais nova: fica a local (sobe na próxima rodada)
    if (atual.sinc === null && String(atual.versao) > String(dados.versao)) return;
    for (const s of regra?.segredos ?? []) if (dados[s] === null) delete dados[s];
    await tab(tx).updateTable(l.tabela).set(dados).where("tenant_id", "=", tenantId).where("id", "=", dados.id).execute();
  } else {
    if (l.tabela === "ordem_servico") {
      // OS aberta aqui sem internet com o mesmo número de outra: a daqui anda para o fim (a nuvem manda o número final)
      const igual = await tab(tx).selectFrom("ordem_servico").select("id").where("tenant_id", "=", tenantId).where("loja_id", "=", dados.loja_id).where("numero", "=", dados.numero).executeTakeFirst();
      if (igual) {
        const m = await tab(tx).selectFrom("ordem_servico").select((eb: any) => eb.fn.max("numero").as("n")).where("tenant_id", "=", tenantId).where("loja_id", "=", dados.loja_id).executeTakeFirst();
        await tab(tx).updateTable("ordem_servico").set({ numero: Number(m?.n ?? 0) + 1 }).where("tenant_id", "=", tenantId).where("id", "=", igual.id).execute();
      }
    }
    await tab(tx).insertInto(l.tabela).values(dados).execute();
  }
}
