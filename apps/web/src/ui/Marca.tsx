import { cn } from "./base";

/** Símbolo do Gesthor (G com o braço verde, spec 94 §4.3). */
export function MarcaSimbolo({ className }: { className?: string }) {
  return <img src="./icone.svg" alt="" aria-hidden className={cn("size-9 shrink-0", className)} />;
}

/** Nome do Gesthor: o G do símbolo é a inicial. tema "escuro" = fundo escuro (letras brancas). */
export function MarcaNome({ tema = "claro", className }: { tema?: "claro" | "escuro"; className?: string }) {
  return <img src={tema === "escuro" ? "./marca/gesthor-nome-branco.svg" : "./marca/gesthor-nome.svg"} alt="Gesthor" className={cn("h-7 w-auto", className)} />;
}
