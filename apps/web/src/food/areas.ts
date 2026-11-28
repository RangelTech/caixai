import { useQuery } from "@tanstack/react-query";
import { api } from "../api";

export interface AreaProducao {
  id: string | null;
  nome: string;
  /** O que fica no produto e na impressora (minúsculas). */
  chave: string;
  ordem: number;
}

/** Áreas de produção da empresa (cozinha, bar, cozinha 1...). */
export const useAreas = () => useQuery({ queryKey: ["areas-producao"], queryFn: () => api<AreaProducao[]>("GET", "/v1/areas-producao"), staleTime: 60_000 });

export const nomeArea = (areas: AreaProducao[] | undefined, chave: string) => areas?.find((a) => a.chave === chave)?.nome ?? chave.charAt(0).toUpperCase() + chave.slice(1);
