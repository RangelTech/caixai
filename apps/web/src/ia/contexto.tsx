import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TELAS, type Tela } from "@caixai/core";
import { useCaminho } from "../app";
import { telaDoCaminho } from "../menu";
import { GavetaIa } from "./GavetaIa";

/** O que a tela conta para a IA (spec 67 §22.2). Nunca ponha segredo aqui: a API filtra de novo, mas a regra começa na tela. */
export interface ContextoIa {
  tela: string;
  titulo: string;
  dados?: unknown;
  /** Até 3 perguntas prontas desta tela. */
  sugestoes?: string[];
}

interface Estado {
  aberto: boolean;
  /** Pergunta já preenchida (botão "?" dos campos, "Corrigir com o Sócio"...). */
  pergunta: { texto: string; enviar: boolean; n: number } | null;
  contexto: ContextoIa | null;
  abrir: (pergunta?: string, enviar?: boolean) => void;
  fechar: () => void;
  registrar: (c: ContextoIa | null) => void;
}

const Ctx = createContext<Estado | null>(null);
export const useIa = () => useContext(Ctx);

/** Contexto padrão: a tela do caminho atual, sem dados. */
export function contextoPadrao(caminho: string): ContextoIa | null {
  if (caminho.startsWith("/ia")) return null;
  const t = telaDoCaminho(caminho);
  if (t) return { tela: t, titulo: TELAS[t as Tela].nome };
  return { tela: "inicio", titulo: "Início" };
}

export function ProvedorIa({ children }: { children: ReactNode }) {
  const caminho = useCaminho();
  const [aberto, setAberto] = useState(false);
  const [pergunta, setPergunta] = useState<Estado["pergunta"]>(null);
  const [registrado, setRegistrado] = useState<ContextoIa | null>(null);
  const n = useRef(0);
  const abrir = useCallback((texto?: string, enviar = false) => {
    if (texto) setPergunta({ texto, enviar, n: ++n.current });
    setAberto(true);
  }, []);
  const fechar = useCallback(() => setAberto(false), []);
  // o "?" dos campos (ui/Explica) pede para a IA explicar
  useEffect(() => {
    const f = (e: Event) => abrir(String((e as CustomEvent).detail ?? ""), true);
    window.addEventListener("caixai:perguntar", f);
    return () => window.removeEventListener("caixai:perguntar", f);
  }, [abrir]);
  // F1 abre a IA em qualquer tela (inclusive no caixa); Esc fecha a gaveta
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key === "F1") {
        e.preventDefault();
        setAberto((x) => !x);
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);
  const contexto = registrado ?? contextoPadrao(caminho);
  const valor = useMemo<Estado>(() => ({ aberto, pergunta, contexto, abrir, fechar, registrar: setRegistrado }), [aberto, pergunta, contexto, abrir, fechar]);
  return (
    <Ctx.Provider value={valor}>
      {children}
      {!caminho.startsWith("/ia") && <GavetaIa />}
    </Ctx.Provider>
  );
}

/** A tela conta o que está mostrando. Atualiza quando os dados mudam; some quando a tela sai. */
export function useContextoIa(c: ContextoIa | null) {
  const ia = useIa();
  const chave = JSON.stringify(c);
  const registrar = ia?.registrar;
  useEffect(() => {
    if (!registrar) return;
    registrar(c);
    return () => registrar(null);
    // a chave em JSON evita registrar de novo a cada render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave, registrar]);
}
