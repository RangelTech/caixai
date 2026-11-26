import type { Armazem } from "@caixai/db";
import { ErroTransporte, REPLICACAO, sincronizar, transporteHttp, type ResumoSync } from "@caixai/sync";
import type { GuardaConfig } from "./config.js";

export interface EstadoSync {
  ativado: boolean;
  online: boolean | null;
  rodando: boolean;
  pendentes: number;
  ultimaSync: number | null;
  ultimoErro: string | null;
  /** Relógio da nuvem menos o local (ms). Acima de ±2 min o app avisa para acertar a hora. */
  diferencaRelogioMs: number | null;
  ultimoResumo: ResumoSync | null;
}

export interface OpcoesSincronizador {
  fetch?: typeof fetch;
  intervaloMs?: number;
  maxEsperaMs?: number;
}

/**
 * Laço de sincronização do instalado (spec 67 §6.4): a cada 10 s com rede, logo depois de cada
 * gravação, e com espera crescente (até 5 min) quando a rede cai. Nunca roda duas vezes ao mesmo tempo.
 */
export class Sincronizador {
  readonly estado: EstadoSync = { ativado: false, online: null, rodando: false, pendentes: 0, ultimaSync: null, ultimoErro: null, diferencaRelogioMs: null, ultimoResumo: null };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private espera: number;
  private emCurso: Promise<EstadoSync> | null = null;
  private pedidoPendente = false;
  private parado = true;

  constructor(
    private readonly a: Armazem,
    private readonly config: GuardaConfig,
    private readonly o: OpcoesSincronizador = {},
  ) {
    this.espera = o.intervaloMs ?? 10_000;
  }

  async contarPendentes(): Promise<number> {
    const c = this.config.ler();
    if (!c) return 0;
    return this.a.emTenant(c.tenant_id, async (tx) => {
      let n = 0;
      for (const [tabela, regra] of Object.entries(REPLICACAO)) {
        if (!regra?.sobe) continue;
        const r = await (tx as unknown as { selectFrom: (t: string) => any })
          .selectFrom(tabela)
          .select((eb: any) => eb.fn.countAll().as("n"))
          .where("tenant_id", "=", c.tenant_id)
          .where("sinc", "is", null)
          .executeTakeFirst();
        n += Number(r?.n ?? 0);
      }
      return n;
    });
  }

  /** Uma rodada agora (se outra estiver rodando, espera por ela). */
  executar(): Promise<EstadoSync> {
    if (this.emCurso) {
      this.pedidoPendente = true;
      return this.emCurso;
    }
    this.emCurso = this.rodada().finally(() => {
      this.emCurso = null;
      if (this.pedidoPendente) {
        this.pedidoPendente = false;
        void this.executar();
      }
    });
    return this.emCurso;
  }

  private async rodada(): Promise<EstadoSync> {
    const c = this.config.ler();
    this.estado.ativado = !!c;
    if (!c) return this.estado;
    this.estado.rodando = true;
    try {
      const t = transporteHttp({
        base: c.nuvem_url,
        token: c.token_terminal,
        ...(this.o.fetch ? { fetch: this.o.fetch } : {}),
        aoMedirRelogio: (d) => (this.estado.diferencaRelogioMs = Math.round(d)),
      });
      this.estado.ultimoResumo = await sincronizar(this.a, c.tenant_id, c.terminal_id, t);
      this.estado.online = true;
      this.estado.ultimaSync = this.a.agora();
      this.estado.ultimoErro = null;
      this.espera = this.o.intervaloMs ?? 10_000;
    } catch (e) {
      const semRede = !(e instanceof ErroTransporte);
      this.estado.online = semRede ? false : true;
      this.estado.ultimoErro =
        e instanceof ErroTransporte
          ? e.status === 401
            ? "Este computador foi desconectado da empresa. Ative de novo."
            : e.message
          : "Sem internet: vendas e cadastros ficam guardados e sobem quando a conexão voltar.";
      this.espera = Math.min(this.espera * 2, this.o.maxEsperaMs ?? 5 * 60_000);
    } finally {
      this.estado.rodando = false;
      this.estado.pendentes = await this.contarPendentes().catch(() => this.estado.pendentes);
    }
    return this.estado;
  }

  /** Pedido de sincronizar logo (depois de uma gravação). Junta pedidos em sequência. */
  pedir(): void {
    if (this.parado) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.ciclo(), 500);
  }

  iniciar(): void {
    this.parado = false;
    void this.ciclo();
  }

  parar(): void {
    this.parado = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async ciclo(): Promise<void> {
    if (this.parado) return;
    await this.executar();
    if (this.parado) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.ciclo(), this.espera);
  }
}
