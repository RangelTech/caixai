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
  /** Sem internet, sincronizando com os outros aparelhos pelo servidor da loja (spec 97 B3). */
  viaLoja?: boolean;
  /** A nuvem recusou esta versão do app (426): só volta a sincronizar depois de atualizar (spec 97 T18). */
  atualizarApp?: boolean;
}

export interface OpcoesSincronizador {
  fetch?: typeof fetch;
  intervaloMs?: number;
  maxEsperaMs?: number;
  /** Endereço do servidor da loja (http://IP:porta), plano B quando a nuvem não responde. */
  loja?: () => string | null;
  /** Cabeçalhos extras nas chamadas de sincronização (o app Android manda a versão). */
  cabecalhos?: Record<string, string>;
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

  private transporte(base: string, token: string) {
    return transporteHttp({
      base,
      token,
      ...(this.o.fetch ? { fetch: this.o.fetch } : {}),
      ...(this.o.cabecalhos ? { cabecalhos: this.o.cabecalhos } : {}),
      aoMedirRelogio: (d) => (this.estado.diferencaRelogioMs = Math.round(d)),
    });
  }

  /** Uma rodada pelo servidor da loja (parear: com internet ele confere este aparelho na nuvem e o guarda). */
  async pelaLoja(url: string): Promise<ResumoSync> {
    const c = this.config.ler();
    if (!c) throw new Error("nao_ativado");
    const r = await sincronizar(this.a, c.tenant_id, c.terminal_id, this.transporte(url, c.token_terminal));
    this.estado.pendentes = await this.contarPendentes().catch(() => this.estado.pendentes);
    return r;
  }

  private async rodada(): Promise<EstadoSync> {
    const c = this.config.ler();
    this.estado.ativado = !!c;
    if (!c) return this.estado;
    this.estado.rodando = true;
    try {
      this.estado.ultimoResumo = await sincronizar(this.a, c.tenant_id, c.terminal_id, this.transporte(c.nuvem_url, c.token_terminal));
      this.estado.online = true;
      this.estado.viaLoja = false;
      this.estado.ultimaSync = this.a.agora();
      this.estado.ultimoErro = null;
      this.estado.atualizarApp = false;
      this.espera = this.o.intervaloMs ?? 10_000;
    } catch (e) {
      this.estado.atualizarApp = e instanceof ErroTransporte && e.status === 426;
      const semRede = !(e instanceof ErroTransporte);
      this.estado.online = semRede ? false : true;
      this.estado.ultimoErro =
        e instanceof ErroTransporte
          ? e.status === 401
            ? "Este computador foi desconectado da empresa. Ative de novo."
            : e.message
          : "Sem internet: vendas e cadastros ficam guardados e sobem quando a conexão voltar.";
      this.espera = Math.min(this.espera * 2, this.o.maxEsperaMs ?? 5 * 60_000);
      this.estado.viaLoja = false;
      const loja = semRede ? this.o.loja?.() : null;
      if (loja) {
        // sem internet: os aparelhos se falam pelo computador da loja, que sobe tudo quando a internet voltar
        try {
          this.estado.ultimoResumo = await sincronizar(this.a, c.tenant_id, c.terminal_id, this.transporte(loja, c.token_terminal));
          this.estado.viaLoja = true;
          this.estado.ultimaSync = this.a.agora();
          this.estado.ultimoErro = "Sem internet: sincronizando pela rede da loja. Tudo sobe para a nuvem quando a internet voltar.";
          this.espera = this.o.intervaloMs ?? 10_000;
        } catch (e2) {
          if (e2 instanceof ErroTransporte && e2.status === 401) this.estado.ultimoErro = "Sem internet, e o computador da loja ainda não conhece este aparelho: pareie de novo com internet.";
        }
      }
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
