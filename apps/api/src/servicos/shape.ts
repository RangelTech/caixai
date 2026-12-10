/**
 * App Shape para os alunos da academia (spec 76 §3). O Gesthor é parceiro do Shape: cria a conta do aluno pelo e-mail
 * (ou pelo WhatsApp, quando não há e-mail), libera o plano da academia até a data paga e recebe um link de entrada.
 * Mensalidade em dia renova; atrasou além da tolerância da catraca, o acesso vence sozinho; cancelou, revoga na hora.
 */
export interface OpcoesShape {
  url: string;
  token: string;
  fetch?: typeof fetch;
}

export interface RespostaShape {
  usuario: number;
  email: string;
  plano: string;
  link: string;
  ativo?: boolean;
  propria?: boolean;
}

export function clienteShape(o: OpcoesShape) {
  const f = o.fetch ?? fetch;
  return {
    /** `ate` em segundos (epoch). No passado = revoga. */
    async liberar(p: { academia: string; email: string | null; whatsapp: string | null; plano: string; ate: number }): Promise<RespostaShape> {
      const r = await f(`${o.url.replace(/\/$/, "")}/api/parceiros/alunos`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${o.token}` },
        body: JSON.stringify({ academia: p.academia, email: p.email ?? undefined, whatsapp: p.whatsapp ?? undefined, plano: p.plano, ate: p.ate }),
        signal: AbortSignal.timeout(15_000),
      });
      const j = (await r.json().catch(() => null)) as (RespostaShape & { detail?: string }) | null;
      if (!r.ok || !j) throw new Error(`Shape respondeu ${r.status}${j?.detail ? `: ${j.detail}` : ""}`);
      return j;
    },
  };
}

/** Tolerância da catraca (core.situacaoRecorrente): o Shape acompanha a catraca. */
export const SHAPE_TOLERANCIA_DIAS = 5;

/** Fim do dia (horário de Brasília) de `data` + `dias`, em segundos. */
export function fimDoDia(data: string, dias = 0): number {
  return Math.floor((Date.parse(`${data}T23:59:59-03:00`) + dias * 86_400_000) / 1000);
}
