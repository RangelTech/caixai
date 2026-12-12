import { exigirTela, relogio, SemPermissao, uuidv7, type Tela, type UsuarioAcesso } from "@caixai/core";
import { colunasDe, type Armazem, type NomeTabela, type Tx } from "@caixai/db";
import { ORDEM_TABELAS, regraDe, type LinhaSync, type ResultadoLinha } from "./replicacao.js";

/** Leitura da descida só até este atraso: transação que ainda não fez commit não fica para trás. */
export const JANELA_MS = 5000;
export const LIMITE_PADRAO = 500;

type Bruto = Record<string, unknown>;

// O Kysely não deixa nome de tabela dinâmico com tipos; aqui o nome vem sempre da lista REPLICACAO.
const tab = (tx: Tx, t: NomeTabela) => tx as unknown as {
  selectFrom: (t: string) => any;
  insertInto: (t: string) => any;
  updateTable: (t: string) => any;
};

/** Índice sem tenant do link público: o aparelho cria o dele só no banco local; a nuvem cria o seu ao receber. */
const INDICE_PUBLICO: Partial<Record<NomeTabela, { tabela: NomeTabela; os: (d: Bruto) => unknown }>> = {
  ordem_servico: { tabela: "os_indice", os: (d) => d.id },
  os_campo: { tabela: "campo_indice", os: (d) => d.os_id },
};

function exigirAlguma(acesso: UsuarioAcesso, telas: Tela | readonly Tela[]): void {
  const lista = (Array.isArray(telas) ? telas : [telas]) as readonly Tela[];
  let erro: unknown;
  for (const t of lista) {
    try {
      return exigirTela(acesso, t);
    } catch (e) {
      erro = e;
    }
  }
  throw erro;
}

function limparPara(tabela: NomeTabela, dados: Bruto): Bruto {
  const cols = colunasDe(tabela);
  const o: Bruto = {};
  for (const k of Object.keys(cols)) if (k in dados) o[k] = dados[k];
  return o;
}

/**
 * Aplica, na nuvem, linhas enviadas por um terminal. Cada linha numa transação própria:
 * uma linha recusada não derruba as outras (spec §6.4).
 */
export async function aplicarLinhas(a: Armazem, tenantId: string, acesso: UsuarioAcesso, linhas: readonly LinhaSync[]): Promise<ResultadoLinha[]> {
  const ordenadas = [...linhas].sort((x, y) => ORDEM_TABELAS.indexOf(x.tabela) - ORDEM_TABELAS.indexOf(y.tabela));
  const resultados: ResultadoLinha[] = [];
  for (const l of ordenadas) {
    const id = String(l.dados.id ?? "");
    const regra = regraDe(l.tabela);
    const recusa = (motivo: string) => resultados.push({ id, tabela: l.tabela, resultado: "recusado", motivo });
    if (!regra || !regra.sobe) {
      recusa("tabela_nao_sobe");
      continue;
    }
    try {
      exigirAlguma(acesso, regra.tela);
    } catch (e) {
      if (e instanceof SemPermissao) {
        recusa(`sem_tela:${[regra.tela].flat().join("|")}`);
        continue;
      }
      throw e;
    }
    if (l.dados.tenant_id !== tenantId) {
      recusa("outra_empresa");
      continue;
    }
    if (typeof l.dados.versao !== "string") {
      recusa("sem_versao");
      continue;
    }
    let hlc;
    try {
      hlc = relogio.desserializar(l.dados.versao);
    } catch {
      recusa("versao_invalida");
      continue;
    }
    try {
      // mantém o relógio da nuvem à frente do que o terminal viu
      a.relogio.receber(hlc);
    } catch {
      // relógio do computador muito adiantado: aceitar faria esta alteração vencer todas as outras
      recusa("relogio_adiantado");
      continue;
    }
    try {
      const r = await a.emTenant(tenantId, async (tx) => {
        const t = tab(tx, l.tabela);
        const atual: Bruto | undefined = await t.selectFrom(l.tabela).selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).executeTakeFirst();
        if (atual && String(atual.versao) >= String(l.dados.versao)) {
          return { id, tabela: l.tabela, resultado: "ignorado", sinc: String(atual.sinc), motivo: "versao_antiga" } as const;
        }
        if (atual && regra.imutavel) return { id, tabela: l.tabela, resultado: "recusado", motivo: "imutavel" } as const;
        const invalido = regra.validar?.(l.dados, !!atual);
        if (invalido) return { id, tabela: l.tabela, resultado: "recusado", motivo: `regra:${invalido}` } as const;
        const dados = limparPara(l.tabela, l.dados);
        for (const s of regra.segredos ?? []) if (dados[s] === null || dados[s] === undefined) delete dados[s];
        for (const [col, padrao] of Object.entries(regra.protegidas ?? {})) {
          if (atual) dados[col] = atual[col];
          else dados[col] = padrao;
        }
        // dois garçons offline na mesma mesa (spec 97 T8): cada aparelho abriu a sua comanda. A que chega depois vira
        // "unida" e os itens dela vão para a comanda aberta da mesa (os dois aparelhos recebem e ficam iguais).
        if (!atual && l.tabela === "comanda" && dados.mesa_id && ["aberta", "conta"].includes(String(dados.status))) {
          const outra = await t.selectFrom("comanda").select("id").where("tenant_id", "=", tenantId).where("mesa_id", "=", dados.mesa_id).where("status", "in", ["aberta", "conta"]).where("id", "!=", id).executeTakeFirst();
          if (outra) {
            dados.status = "unida";
            dados.versao = relogio.serializar(a.relogio.tick());
          }
        }
        if (l.tabela === "comanda_item" && dados.comanda_id) {
          const cm = await t.selectFrom("comanda").select(["status", "mesa_id"]).where("tenant_id", "=", tenantId).where("id", "=", dados.comanda_id).executeTakeFirst();
          if (cm?.status === "unida" && cm.mesa_id) {
            const alvo = await t.selectFrom("comanda").select("id").where("tenant_id", "=", tenantId).where("mesa_id", "=", cm.mesa_id).where("status", "in", ["aberta", "conta"]).executeTakeFirst();
            if (alvo) {
              dados.comanda_id = alvo.id;
              dados.versao = relogio.serializar(a.relogio.tick());
            }
          }
        }
        if (!atual && l.tabela === "ordem_servico") {
          // dois aparelhos sem internet abriram a OS com o mesmo número: a que chega depois ganha o próximo
          const igual = await t.selectFrom("ordem_servico").select("id").where("tenant_id", "=", tenantId).where("loja_id", "=", dados.loja_id).where("numero", "=", dados.numero).executeTakeFirst();
          if (igual) {
            const m = await t.selectFrom("ordem_servico").select((eb: any) => eb.fn.max("numero").as("n")).where("tenant_id", "=", tenantId).where("loja_id", "=", dados.loja_id).executeTakeFirst();
            dados.numero = Number(m?.n ?? 0) + 1;
            // versão nova para o aparelho receber o número certo na descida
            dados.versao = relogio.serializar(a.relogio.tick());
          }
        }
        const sinc = relogio.serializar(a.relogio.tick());
        dados.sinc = sinc;
        if (atual) await t.updateTable(l.tabela).set(dados).where("tenant_id", "=", tenantId).where("id", "=", id).execute();
        else await t.insertInto(l.tabela).values(dados).execute();
        return { id, tabela: l.tabela, resultado: "aceito", sinc } as const;
      });
      resultados.push(r as ResultadoLinha);
      const ind = INDICE_PUBLICO[l.tabela];
      if (ind && r.resultado === "aceito" && typeof l.dados.token === "string") {
        await a.semTenant((tx) =>
          tab(tx, ind.tabela)
            .insertInto(ind.tabela)
            .values({ id: uuidv7(), token: l.dados.token, tenant_id: tenantId, os_id: ind.os(l.dados), criado_em: a.agora() })
            .onConflict((oc: any) => oc.column("token").doNothing())
            .execute(),
        );
      }
    } catch (e) {
      recusa(`erro:${(e as Error).message.slice(0, 120)}`);
    }
  }
  return resultados;
}

function teto(agora: number): string {
  // maior carimbo possível no instante (agora - janela)
  return `${String(agora - JANELA_MS).padStart(15, "0")}-99999-~`;
}

export interface Mudancas {
  linhas: LinhaSync[];
  cursor: string;
  /** Há mais páginas: chame de novo com o cursor. */
  mais: boolean;
}

/** Tudo o que mudou na empresa desde o cursor, em ordem de `sinc`, sem segredos. */
/** Tabelas que só descem para quem pede `os` (clientes de antes da spec 97 não sabem renumerar a OS local). */
export const TABELAS_OS: readonly NomeTabela[] = ["ordem_servico", "os_item", "os_foto", "campo_tipo", "os_campo", "campo_evento"];

export async function mudancasDesde(a: Armazem, tenantId: string, cursor: string, limite = LIMITE_PADRAO, o: { os?: boolean } = { os: true }): Promise<Mudancas> {
  const ate = teto(a.agora());
  const todas = await a.emTenant(tenantId, async (tx) => {
    const lotes: LinhaSync[] = [];
    for (const tabela of ORDEM_TABELAS) {
      if (regraDe(tabela)?.desce === false || (!o.os && TABELAS_OS.includes(tabela))) continue;
      const rs: Bruto[] = await tab(tx, tabela)
        .selectFrom(tabela)
        .selectAll()
        .where("tenant_id", "=", tenantId)
        .where("sinc", ">", cursor)
        .where("sinc", "<=", ate)
        .orderBy("sinc")
        .limit(limite + 1)
        .execute();
      const regra = regraDe(tabela);
      for (const r of rs) {
        for (const s of regra?.segredos ?? []) r[s] = null;
        lotes.push({ tabela, dados: r });
      }
    }
    return lotes;
  });
  todas.sort((x, y) => (String(x.dados.sinc) < String(y.dados.sinc) ? -1 : 1));
  const mais = todas.length > limite;
  const pagina = todas.slice(0, limite);
  const ultimo = pagina.at(-1);
  return { linhas: pagina, cursor: mais && ultimo ? String(ultimo.dados.sinc) : ate, mais };
}
