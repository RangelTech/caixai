import { cn } from "./base";

/** Caminho dos arquivos da marca: relativo no app (Android e Windows abrem de arquivo) e absoluto nas páginas do site
 * servidas em /solucoes/<ramo> (sem #), onde "./" apontaria para a pasta errada. */
const raiz = () => (typeof window !== "undefined" && window.location.pathname.startsWith("/solucoes/") ? "/" : "./");

/** Símbolo do Gesthor (G com o braço verde, spec 94 §4.3). */
export function MarcaSimbolo({ className }: { className?: string }) {
  return <img src={`${raiz()}icone.svg`} alt="" aria-hidden className={cn("size-9 shrink-0", className)} />;
}

/** Nome do Gesthor: o G do símbolo é a inicial. tema "escuro" = fundo escuro (letras brancas). */
export function MarcaNome({ tema = "claro", className }: { tema?: "claro" | "escuro"; className?: string }) {
  return <img src={`${raiz()}marca/${tema === "escuro" ? "gesthor-nome-branco" : "gesthor-nome"}.svg`} alt="Gesthor" className={cn("h-7 w-auto", className)} />;
}
