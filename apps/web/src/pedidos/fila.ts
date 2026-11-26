/**
 * Fila do vendedor na rua (spec 67 §21.7): sem sinal, o pedido fica guardado no aparelho
 * e sobe sozinho quando a internet volta. O id é gerado aqui, então reenviar não duplica.
 */
import { ErroApi } from "../api";

export interface ItemFila {
  id: string;
  tipo: "orcamento" | "pedido";
  corpo: Record<string, unknown>;
  criadoEm: number;
  tentativas: number;
  ultimoErro?: string;
}

const CHAVE = "caixai.fila.vendas";

export interface Armazenamento {
  ler(): string | null;
  gravar(v: string): void;
}

const padrao: Armazenamento = {
  ler: () => {
    try {
      return localStorage.getItem(CHAVE);
    } catch {
      return null;
    }
  },
  gravar: (v) => {
    try {
      localStorage.setItem(CHAVE, v);
    } catch {
      /* sem armazenamento */
    }
  },
};

export function lerFila(arm: Armazenamento = padrao): ItemFila[] {
  try {
    const v = JSON.parse(arm.ler() ?? "[]");
    return Array.isArray(v) ? (v as ItemFila[]) : [];
  } catch {
    return [];
  }
}

export function guardar(item: Omit<ItemFila, "criadoEm" | "tentativas">, arm: Armazenamento = padrao, agora = Date.now()): void {
  const fila = lerFila(arm).filter((x) => x.id !== item.id);
  fila.push({ ...item, criadoEm: agora, tentativas: 0 });
  arm.gravar(JSON.stringify(fila));
}

/**
 * Envia o que está guardado. Sem conexão: para e tenta depois. Erro de regra (ex.: produto inativo):
 * marca o motivo e mantém para o vendedor ver e corrigir.
 */
export async function enviarPendentes(enviar: (tipo: ItemFila["tipo"], corpo: Record<string, unknown>) => Promise<unknown>, arm: Armazenamento = padrao): Promise<{ enviados: number; restantes: number }> {
  let fila = lerFila(arm);
  let enviados = 0;
  for (const item of [...fila]) {
    try {
      await enviar(item.tipo, { ...item.corpo, id: item.id });
      fila = fila.filter((x) => x.id !== item.id);
      enviados++;
    } catch (e) {
      if (e instanceof ErroApi && e.codigo === "sem_conexao") break;
      fila = fila.map((x) => (x.id === item.id ? { ...x, tentativas: x.tentativas + 1, ultimoErro: e instanceof Error ? e.message : "Erro" } : x));
    }
    arm.gravar(JSON.stringify(fila));
  }
  return { enviados, restantes: fila.length };
}
