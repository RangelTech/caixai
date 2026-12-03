/**
 * Gráficos leves em SVG (sem biblioteca, funcionam offline no app instalado): barras, linhas, pizza (rosca) e número.
 * Cores: uma só cor de marca nas séries únicas; paleta curta e acessível quando há várias fatias.
 */
import { useState } from "react";

export const PALETA = ["#18181b", "#0ea5e9", "#10b981", "#f59e0b", "#8b5cf6", "#ef4444", "#14b8a6", "#64748b"];
export type Ponto = { rotulo: string; valor: number };
export type Formato = (v: number) => string;

const curto = (v: number) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi` : Math.abs(v) >= 1e3 ? `${(v / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : v.toLocaleString("pt-BR", { maximumFractionDigits: 2 }));

export function GraficoBarras({ pontos, formato }: { pontos: Ponto[]; formato: Formato }) {
  const max = Math.max(1e-9, ...pontos.map((p) => Math.abs(p.valor)));
  return (
    <div className="flex flex-col gap-2" role="img" aria-label="Gráfico de barras">
      {pontos.map((p, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,200px)_1fr_auto] items-center gap-3 text-[15px]">
          <span className="truncate" title={p.rotulo}>{p.rotulo}</span>
          <div className="h-3 rounded-full bg-zinc-100">
            <div className="h-3 origin-left animate-[crescer_500ms_ease-out] rounded-full bg-zinc-900" style={{ width: `${Math.max(1.5, (Math.abs(p.valor) / max) * 100)}%`, ...(p.valor < 0 ? { background: "#dc2626" } : {}) }} />
          </div>
          <span className="w-32 text-right tabular-nums">{formato(p.valor)}</span>
        </div>
      ))}
    </div>
  );
}

export function GraficoLinhas({ pontos, formato }: { pontos: Ponto[]; formato: Formato }) {
  const [foco, setFoco] = useState<number | null>(null);
  const L = 720;
  const A = 260;
  const m = { e: 56, d: 16, t: 16, b: 36 };
  const max = Math.max(1e-9, ...pontos.map((p) => p.valor));
  const min = Math.min(0, ...pontos.map((p) => p.valor));
  const x = (i: number) => m.e + (pontos.length <= 1 ? (L - m.e - m.d) / 2 : (i * (L - m.e - m.d)) / (pontos.length - 1));
  const y = (v: number) => m.t + (1 - (v - min) / (max - min || 1)) * (A - m.t - m.b);
  const caminho = pontos.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.valor).toFixed(1)}`).join(" ");
  const area = pontos.length ? `${caminho} L${x(pontos.length - 1)},${y(min)} L${x(0)},${y(min)} Z` : "";
  const passo = Math.max(1, Math.ceil(pontos.length / 8));
  return (
    <svg viewBox={`0 0 ${L} ${A}`} className="h-auto w-full" role="img" aria-label="Gráfico de linhas" onMouseLeave={() => setFoco(null)}>
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const v = min + t * (max - min);
        return (
          <g key={t}>
            <line x1={m.e} x2={L - m.d} y1={y(v)} y2={y(v)} stroke="#e4e4e7" strokeWidth={1} />
            <text x={m.e - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill="#71717a">{curto(v)}</text>
          </g>
        );
      })}
      <path d={area} fill="#18181b" opacity={0.06} />
      <path d={caminho} fill="none" stroke="#18181b" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" className="animate-[desenhar_700ms_ease-out]" style={{ strokeDasharray: 2000, strokeDashoffset: 0 }} />
      {pontos.map((p, i) => (
        <g key={i} onMouseEnter={() => setFoco(i)}>
          <rect x={x(i) - (L / Math.max(pontos.length, 1)) / 2} y={0} width={L / Math.max(pontos.length, 1)} height={A} fill="transparent" />
          <circle cx={x(i)} cy={y(p.valor)} r={foco === i ? 5 : 3} fill="#18181b" />
          {i % passo === 0 && <text x={x(i)} y={A - 12} textAnchor="middle" fontSize={11} fill="#71717a">{p.rotulo.length > 12 ? p.rotulo.slice(0, 11) + "…" : p.rotulo}</text>}
        </g>
      ))}
      {foco !== null && pontos[foco] && (
        <g pointerEvents="none">
          <rect x={Math.min(x(foco) + 8, L - 170)} y={Math.max(4, y(pontos[foco].valor) - 44)} width={160} height={38} rx={8} fill="#18181b" />
          <text x={Math.min(x(foco) + 18, L - 160)} y={Math.max(4, y(pontos[foco].valor) - 44) + 16} fontSize={11} fill="#a1a1aa">{pontos[foco].rotulo}</text>
          <text x={Math.min(x(foco) + 18, L - 160)} y={Math.max(4, y(pontos[foco].valor) - 44) + 31} fontSize={13} fontWeight={700} fill="#fff">{formato(pontos[foco].valor)}</text>
        </g>
      )}
    </svg>
  );
}

export function GraficoPizza({ pontos, formato }: { pontos: Ponto[]; formato: Formato }) {
  // até 7 fatias; o resto vira "Outros"
  const ord = [...pontos].filter((p) => p.valor > 0).sort((a, b) => b.valor - a.valor);
  const fatias = ord.length > 7 ? [...ord.slice(0, 6), { rotulo: "Outros", valor: ord.slice(6).reduce((t, p) => t + p.valor, 0) }] : ord;
  const total = fatias.reduce((t, p) => t + p.valor, 0) || 1;
  let ang = -Math.PI / 2;
  const R = 90;
  const r = 56;
  const arco = (a0: number, a1: number) => {
    const g = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad: number, a: number) => `${100 + rad * Math.cos(a)},${100 + rad * Math.sin(a)}`;
    return `M${p(R, a0)} A${R},${R} 0 ${g} 1 ${p(R, a1)} L${p(r, a1)} A${r},${r} 0 ${g} 0 ${p(r, a0)} Z`;
  };
  return (
    <div className="flex flex-wrap items-center gap-8" role="img" aria-label="Gráfico de pizza">
      <svg viewBox="0 0 200 200" className="size-56 shrink-0 animate-[entrar_400ms_ease-out]">
        {fatias.map((f, i) => {
          const a0 = ang;
          const a1 = ang + (f.valor / total) * Math.PI * 2 - (fatias.length > 1 ? 0.015 : 0.0001);
          ang += (f.valor / total) * Math.PI * 2;
          return <path key={i} d={fatias.length === 1 ? `M100,${100 - R} A${R},${R} 0 1 1 99.99,${100 - R} L99.99,${100 - r} A${r},${r} 0 1 0 100,${100 - r} Z` : arco(a0, a1)} fill={PALETA[i % PALETA.length]} />;
        })}
        <text x={100} y={96} textAnchor="middle" fontSize={11} fill="#71717a">Total</text>
        <text x={100} y={114} textAnchor="middle" fontSize={14} fontWeight={700} fill="#18181b">{curto(total)}</text>
      </svg>
      <ul className="flex min-w-[220px] flex-1 flex-col gap-2 text-[15px]">
        {fatias.map((f, i) => (
          <li key={i} className="flex items-center gap-3">
            <span className="size-3 shrink-0 rounded-full" style={{ background: PALETA[i % PALETA.length] }} />
            <span className="min-w-0 flex-1 truncate">{f.rotulo}</span>
            <span className="tabular-nums text-zinc-500">{Math.round((f.valor / total) * 1000) / 10}%</span>
            <span className="w-28 text-right font-medium tabular-nums">{formato(f.valor)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function GraficoNumero({ rotulo, valor, formato }: { rotulo: string; valor: number | null; formato: Formato }) {
  return (
    <div className="py-6">
      <div className="text-sm text-zinc-500">{rotulo}</div>
      <div className="mt-1 text-5xl font-bold tracking-tight tabular-nums">{valor === null ? "—" : formato(valor)}</div>
    </div>
  );
}
