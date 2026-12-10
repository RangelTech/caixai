import { Explica } from "./Explica";
import { clsx, type ClassValue } from "clsx";
import { Loader2 } from "lucide-react";
import { forwardRef, useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type HTMLAttributes } from "react";
import { twMerge } from "tailwind-merge";
import { BotaoIa } from "../ia/GavetaIa";

export const cn = (...c: ClassValue[]) => twMerge(clsx(c));

type Variante = "primario" | "secundario" | "fantasma" | "perigo";

const VARIANTES: Record<Variante, string> = {
  primario: "bg-zinc-900 text-white hover:bg-zinc-800 shadow-sm",
  secundario: "bg-white text-zinc-900 border border-zinc-200 hover:bg-zinc-50 shadow-sm",
  fantasma: "text-zinc-700 hover:bg-zinc-100",
  perigo: "bg-white text-red-700 border border-red-200 hover:bg-red-50",
};

export const Botao = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variante?: Variante; carregando?: boolean; tamanho?: "md" | "lg" }>(
  function Botao({ variante = "primario", carregando, tamanho = "md", className, children, disabled, ...p }, ref) {
    return (
      <button
        ref={ref}
        disabled={disabled || carregando}
        className={cn(
          "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-all duration-200 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50",
          tamanho === "lg" ? "h-12 px-6 text-[15px]" : "h-10 px-4 text-sm",
          VARIANTES[variante],
          className,
        )}
        {...p}
      >
        {carregando && <Loader2 className="size-4 animate-spin" aria-hidden />}
        {children}
      </button>
    );
  },
);

export const Campo = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { rotulo: string; ajuda?: string | undefined; erro?: string | undefined; explica?: { texto: string; pergunta?: string } | undefined }>(
  function Campo({ rotulo, ajuda, erro, explica, className, id, ...p }, ref) {
    const auto = useId();
    const i = id ?? auto;
    return (
      <div className="flex flex-col gap-2">
        <span className="flex items-center gap-1.5">
          <label htmlFor={i} className="text-sm font-medium text-zinc-800">
            {rotulo}
          </label>
          {explica && <Explica texto={explica.texto} {...(explica.pergunta ? { pergunta: explica.pergunta } : {})} />}
        </span>
        <input
          ref={ref}
          id={i}
          aria-invalid={!!erro}
          aria-describedby={erro || ajuda ? `${i}-ajuda` : undefined}
          className={cn(
            "h-11 rounded-xl border bg-white px-3.5 text-[15px] shadow-xs transition-colors placeholder:text-zinc-400 focus:outline-none focus:ring-4",
            erro ? "border-red-300 focus:border-red-400 focus:ring-red-100" : "border-zinc-200 hover:border-zinc-300 focus:border-zinc-400 focus:ring-zinc-100",
            className,
          )}
          {...p}
        />
        {(erro || ajuda) && (
          <p id={`${i}-ajuda`} className={cn("text-sm", erro ? "text-red-600" : "text-zinc-500")}>
            {erro ?? ajuda}
          </p>
        )}
      </div>
    );
  },
);

export function Cartao({ children, className, ...resto }: { children: ReactNode; className?: string } & Omit<HTMLAttributes<HTMLDivElement>, "className" | "children">) {
  return <div {...resto} className={cn("rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.04)]", className)}>{children}</div>;
}

export function Aviso({ tipo = "erro", children }: { tipo?: "erro" | "info" | "ok"; children: ReactNode }) {
  const cor = tipo === "erro" ? "border-red-200 bg-red-50 text-red-800" : tipo === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-zinc-200 bg-zinc-50 text-zinc-700";
  return (
    <div role={tipo === "erro" ? "alert" : "status"} className={cn("rounded-xl border px-4 py-3 text-sm", cor)}>
      {children}
    </div>
  );
}

export function Selo({ children, tom = "neutro" }: { children: ReactNode; tom?: "neutro" | "marca" | "alerta" }) {
  const cor = tom === "marca" ? "bg-marca-clara text-marca-escura" : tom === "alerta" ? "bg-amber-100 text-amber-800" : "bg-zinc-100 text-zinc-700";
  return <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium", cor)}>{children}</span>;
}

export function Titulo({ titulo, descricao, acao }: { titulo: string; descricao?: string; acao?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[28px] font-bold tracking-tight text-zinc-900">{titulo}</h1>
        {descricao && <p className="mt-1 text-[15px] text-zinc-500">{descricao}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <BotaoIa />
        {acao}
      </div>
    </div>
  );
}
