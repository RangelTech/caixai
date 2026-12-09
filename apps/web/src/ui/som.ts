/**
 * Sons do sistema sem arquivo (Web Audio). A campainha do pedido do iFood e a chamada da senha usam o mesmo gerador.
 * O navegador só toca depois de um clique na página: `somLiberado` diz se já pode.
 */

let ctx: AudioContext | null = null;

export function contextoDeSom(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!C) return null;
  ctx ??= new C();
  return ctx;
}

/** Libera o som (chamar num clique). */
export async function liberarSom(): Promise<boolean> {
  const c = contextoDeSom();
  if (!c) return false;
  if (c.state === "suspended") await c.resume().catch(() => undefined);
  return c.state === "running";
}

export const somLiberado = () => contextoDeSom()?.state === "running";

/** Campainha: dois tons; `urgente` toca três vezes mais agudo (faltam menos de 2 min para o iFood cancelar). */
export function tocarCampainha(urgente = false, c: AudioContext | null = contextoDeSom()) {
  if (!c || c.state !== "running") return false;
  const agora = c.currentTime;
  const tons = urgente ? [1175, 880, 1175, 880] : [880, 660];
  for (const [i, f] of tons.entries()) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.value = f;
    o.type = "sine";
    const t = agora + i * (urgente ? 0.22 : 0.32);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + 0.55);
  }
  return true;
}
