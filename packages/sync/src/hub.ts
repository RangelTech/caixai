/**
 * Servidor da loja (spec 97 B3): o Gesthor instalado na rede da loja serve de intermediário entre os aparelhos
 * (celulares do app, outros computadores) e a nuvem.
 *
 * - Loja COM internet: o que o aparelho envia vai para a nuvem na hora e fica gravado aqui também (a cozinha imprime
 *   sem esperar a próxima rodada). A descida é a da nuvem, com o cursor do próprio aparelho.
 * - Loja SEM internet: o que o aparelho envia fica gravado aqui como pendente (`sinc` nulo); a sincronização deste
 *   computador sobe depois. O aparelho recebe "aceito" com `sinc = "loja"` e não reenvia.
 * - Na descida o aparelho recebe também tudo o que está pendente aqui (poucas linhas: só o período sem internet),
 *   para um garçom ver o que o outro lançou na mesma mesa mesmo sem internet.
 */
import type { Armazem, Tx } from "@caixai/db";
import { aplicarLocal, type Transporte } from "./cliente.js";
import { ORDEM_TABELAS, regraDe, type LinhaSync, type ResultadoLinha } from "./replicacao.js";
import type { Mudancas } from "./servidor.js";

export const SINC_LOJA = "loja";
type Bruto = Record<string, unknown>;
const tab = (tx: Tx) => tx as unknown as { selectFrom: (t: string) => any; updateTable: (t: string) => any };

export interface OpcoesHub {
  a: Armazem;
  tenantId: string;
  /** Transporte até a nuvem com a credencial do aparelho que chamou; null = sem internet agora. */
  nuvem: Transporte | null;
  /** Limite de linhas pendentes devolvidas na descida (proteção). */
  limitePendentes?: number;
}

/** Erro de rede (nuvem fora): cai para o modo "guardar na loja". Erro de regra/permissão da nuvem continua erro. */
function semRede(e: unknown): boolean {
  const st = (e as { status?: number }).status;
  return st === undefined || st === 0 || st >= 500;
}

export function criarHubLoja(o: OpcoesHub): Transporte & { pendentes(): Promise<LinhaSync[]> } {
  const { a, tenantId } = o;

  async function guardar(linhas: LinhaSync[], sincDe: (id: string) => string | null): Promise<void> {
    await a.emTenant(tenantId, async (tx) => {
      for (const l of linhas) {
        if (!regraDe(l.tabela)?.sobe) continue;
        const id = String(l.dados.id);
        const sinc = sincDe(id);
        // grava como linha que "desceu" (último a gravar vence) e acerta o sinc: nulo = pendente de subir daqui
        await aplicarLocal(a, tx, tenantId, { tabela: l.tabela, dados: { ...l.dados, sinc } });
        const atual: Bruto | undefined = await tab(tx).selectFrom(l.tabela).select(["versao", "sinc"]).where("tenant_id", "=", tenantId).where("id", "=", id).executeTakeFirst();
        if (atual && String(atual.versao) === String(l.dados.versao) && atual.sinc !== sinc) await tab(tx).updateTable(l.tabela).set({ sinc }).where("tenant_id", "=", tenantId).where("id", "=", id).execute();
      }
    });
  }

  async function pendentes(): Promise<LinhaSync[]> {
    const limite = o.limitePendentes ?? 2000;
    return a.emTenant(tenantId, async (tx) => {
      const out: LinhaSync[] = [];
      for (const tabela of ORDEM_TABELAS) {
        if (out.length >= limite) break;
        const regra = regraDe(tabela);
        if (!regra) continue;
        const rs: Bruto[] = await tab(tx).selectFrom(tabela).selectAll().where("tenant_id", "=", tenantId).where("sinc", "is", null).orderBy("versao").limit(limite - out.length).execute();
        for (const r of rs) {
          const d = { ...r };
          for (const s of regra.segredos ?? []) d[s] = null; // segredo nunca sai da loja
          out.push({ tabela, dados: { ...d, sinc: SINC_LOJA } });
        }
      }
      return out;
    });
  }

  return {
    async enviar(linhas: LinhaSync[]): Promise<ResultadoLinha[]> {
      if (o.nuvem) {
        try {
          const res = await o.nuvem.enviar(linhas);
          const porId = new Map(res.map((r) => [`${r.tabela}:${r.id}`, r]));
          await guardar(
            linhas.filter((l) => porId.get(`${l.tabela}:${String(l.dados.id)}`)?.resultado === "aceito"),
            (id) => {
              const r = res.find((x) => x.id === id);
              return r && r.resultado === "aceito" ? r.sinc : null;
            },
          );
          return res;
        } catch (e) {
          if (!semRede(e)) throw e;
        }
      }
      // sem internet: guarda aqui como pendente; este computador sobe quando a rede voltar
      const aceitas = linhas.filter((l) => regraDe(l.tabela)?.sobe);
      await guardar(aceitas, () => null);
      return linhas.map((l) =>
        regraDe(l.tabela)?.sobe
          ? ({ id: String(l.dados.id), tabela: l.tabela, resultado: "aceito", sinc: SINC_LOJA } as ResultadoLinha)
          : ({ id: String(l.dados.id), tabela: l.tabela, resultado: "recusado", motivo: "nao_sobe" } as ResultadoLinha),
      );
    },
    async buscar(cursor: string): Promise<Mudancas> {
      let m: Mudancas = { linhas: [], cursor, mais: false };
      if (o.nuvem) {
        try {
          m = await o.nuvem.buscar(cursor);
        } catch (e) {
          if (!semRede(e)) throw e;
        }
      }
      if (m.mais) return m; // as pendentes vão junto da última página
      return { ...m, linhas: [...m.linhas, ...(await pendentes())] };
    },
    pendentes,
  };
}
