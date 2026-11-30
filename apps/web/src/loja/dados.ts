/**
 * Loja online (spec 67 §29): cliente da API do site, carrinho e sessão do cliente no navegador.
 * O site fala com /v1/vitrine/... sem o login da equipe: a loja vai no cabeçalho x-loja e o cliente no x-cliente.
 */
import type { TemaLoja } from "@caixai/core";
import { BASE, ErroApi } from "../api";

export interface Variacao {
  id: string;
  cor: string | null;
  tamanho: string | null;
  preco: number;
  disponivel: boolean;
  foto: string | null;
}
export interface ProdutoLoja {
  id: string;
  nome: string;
  descricao: string | null;
  categoria_id: string | null;
  preco: number;
  preco_ate: number;
  foto: string | null;
  fotos: string[];
  destaque: boolean;
  disponivel: boolean;
  variacoes: Variacao[];
  /** Veículo (spec 67 §30): ficha técnica; não vai para o carrinho (a compra é combinada com a loja). */
  veiculo?: {
    tipo: string;
    marca: string;
    modelo: string;
    versao: string | null;
    ano: string;
    km: number | null;
    cor: string | null;
    combustivel: string | null;
    cambio: string | null;
    portas: number | null;
    final_placa: string | null;
    situacao: string;
    opcionais: string[];
    fipe: number | null;
  } | null;
}
export interface DadosVitrine {
  tenant: string;
  apelido: string;
  endereco: string;
  modo: "loja" | "cardapio";
  cardapio_token: string | null;
  tema: TemaLoja;
  loja: {
    nome: string;
    razao_social: string;
    cnpj: string | null;
    endereco: string | null;
    telefone: string | null;
    whatsapp: string | null;
  };
  sobre: string | null;
  politica_troca: string;
  frete: {
    retirada: boolean;
    retirada_info: string | null;
    entrega_propria: boolean;
    envio: boolean;
    gratis_acima: number | null;
  };
  pedido_minimo: number | null;
  pagamento: {
    online: boolean;
    pix: boolean;
    cartao: boolean;
    public_key: string | null;
    na_entrega: boolean;
  };
  categorias: { id: string; nome: string }[];
  produtos: ProdutoLoja[];
  mais_vendidos: string[];
}
export interface EnderecoCli {
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string | null;
  bairro: string;
  cidade: string;
  uf: string;
}
export interface ClienteLoja {
  nome: string;
  documento: string | null;
  telefone: string | null;
  email: string | null;
  endereco: EnderecoCli | null;
}
export interface Etapa {
  codigo:
    | "aguardando_pagamento"
    | "confirmado"
    | "separando"
    | "pronto"
    | "enviado"
    | "entregue"
    | "cancelado"
    | "desistencia";
  texto: string;
}
export interface PedidoLoja {
  numero: number;
  loja: {
    nome: string;
    apelido: string | null;
    whatsapp: string | null;
    retirada_info: string | null;
    endereco: string | null;
  };
  cliente: string;
  etapa: Etapa;
  momento: number;
  itens: {
    descricao: string;
    quantidade: number;
    preco: number;
    total: number;
  }[];
  subtotal: number;
  frete: {
    tipo: string | null;
    nome: string | null;
    valor: number;
    prazo_dias: number | null;
  };
  total: number;
  endereco: string | null;
  pagamento: {
    online: boolean;
    pago: boolean;
    forma: string | null;
    pix: {
      qr_code: string | null;
      qr_base64: string | null;
      simulado: boolean;
      vence_em: number;
    } | null;
    cartao: boolean;
    public_key: string | null;
    vence_em: number | null;
  };
  rastreio: {
    transportadora: string;
    codigo: string;
    link: string | null;
  } | null;
  enviado_em: number | null;
  entregue_em: number | null;
  pode_desistir: boolean;
  desistencia_em: number | null;
  politica_troca: string;
}
export interface OpcaoFrete {
  tipo: "retirada" | "entrega_propria" | "tabela";
  nome: string;
  valor: number;
  prazo_dias: number | null;
}

export const urlFoto = (tenant: string, id: string | null) =>
  id ? `${BASE}/v1/publico/fotos/${tenant}/${id}` : null;

// ---------------- sessão do cliente (por loja) ----------------
const chaveSessao = (apelido: string) => `caixai.loja.${apelido}.cliente`;
export const sessaoCliente = {
  ler(apelido: string): string | null {
    try {
      return localStorage.getItem(chaveSessao(apelido));
    } catch {
      return null;
    }
  },
  gravar(apelido: string, t: string | null) {
    try {
      if (t) localStorage.setItem(chaveSessao(apelido), t);
      else localStorage.removeItem(chaveSessao(apelido));
    } catch {
      /* sem armazenamento: vale só nesta aba */
    }
  },
};

/** Chamada ao site da loja (sem o login da equipe: nunca derruba a sessão do lojista que estiver no mesmo navegador). */
export async function apiLoja<T = unknown>(
  apelido: string,
  metodo: "GET" | "POST" | "PUT",
  caminho: string,
  corpo?: unknown,
): Promise<T> {
  const cli = sessaoCliente.ler(apelido);
  let r: Response;
  try {
    r = await fetch(`${BASE}${caminho}`, {
      method: metodo,
      headers: {
        "content-type": "application/json",
        "x-loja": apelido,
        ...(cli ? { "x-cliente": cli } : {}),
      },
      ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
    });
  } catch {
    throw new ErroApi(
      0,
      "sem_conexao",
      "Sem conexão. Confira a internet e tente de novo.",
    );
  }
  if (r.status === 204) return undefined as T;
  const json = (await r.json().catch(() => ({}))) as {
    erro?: string;
    mensagem?: string;
    detalhe?: unknown;
    campos?: { campo: string; mensagem: string }[];
  };
  if (!r.ok) {
    if (r.status === 401) sessaoCliente.gravar(apelido, null);
    throw new ErroApi(
      r.status,
      json.erro ?? "erro",
      json.mensagem ?? "Algo deu errado.",
      json.detalhe,
      json.campos,
    );
  }
  return json as T;
}

// ---------------- carrinho (por loja, no navegador) ----------------
export interface ItemCarrinho {
  produto_id: string;
  quantidade: number;
}
const chaveCarrinho = (apelido: string) => `caixai.loja.${apelido}.carrinho`;
export function lerCarrinho(apelido: string): ItemCarrinho[] {
  try {
    const x = JSON.parse(
      localStorage.getItem(chaveCarrinho(apelido)) ?? "[]",
    ) as ItemCarrinho[];
    return Array.isArray(x)
      ? x.filter(
          (i) =>
            typeof i.produto_id === "string" &&
            Number.isInteger(i.quantidade) &&
            i.quantidade > 0,
        )
      : [];
  } catch {
    return [];
  }
}
export function gravarCarrinho(apelido: string, itens: ItemCarrinho[]) {
  try {
    localStorage.setItem(chaveCarrinho(apelido), JSON.stringify(itens));
  } catch {
    /* sem armazenamento */
  }
}

/** O que cada id do carrinho é hoje no catálogo (produto simples ou uma variação da grade). */
export function itemDoCatalogo(
  d: DadosVitrine,
  id: string,
): {
  produto: ProdutoLoja;
  variacao: Variacao | null;
  nome: string;
  preco: number;
  disponivel: boolean;
  foto: string | null;
} | null {
  for (const p of d.produtos) {
    if (!p.variacoes.length && p.id === id)
      return {
        produto: p,
        variacao: null,
        nome: p.nome,
        preco: p.preco,
        disponivel: p.disponivel,
        foto: p.foto,
      };
    const v = p.variacoes.find((x) => x.id === id);
    if (v) {
      const extra = [v.cor, v.tamanho].filter(Boolean).join(" · ");
      return {
        produto: p,
        variacao: v,
        nome: extra ? `${p.nome} (${extra})` : p.nome,
        preco: v.preco,
        disponivel: v.disponivel,
        foto: v.foto ?? p.foto,
      };
    }
  }
  return null;
}

/** Endereço da loja pelo endereço do navegador: <apelido>.loja.rangeltech.net (ou a base configurada no build). */
export const BASE_LOJA = (
  (import.meta.env.VITE_LOJA_BASE as string | undefined) ??
  "loja.rangeltech.net"
).toLowerCase();
export function apelidoDoHost(host: string): string | null {
  const h = host.toLowerCase();
  if (!h.endsWith(`.${BASE_LOJA}`)) return null;
  const a = h.slice(0, -(BASE_LOJA.length + 1));
  return /^[a-z0-9-]{3,40}$/.test(a) ? a : null;
}

/** Fonte do tema (Google Fonts), carregada uma vez. */
export function carregarFonte(nome: string) {
  if (nome === "Inter" || typeof document === "undefined") return;
  const id = `fonte-${nome.replace(/\s+/g, "-")}`;
  if (document.getElementById(id)) return;
  const l = document.createElement("link");
  l.id = id;
  l.rel = "stylesheet";
  l.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(nome).replace(/%20/g, "+")}:wght@400;500;600;700&display=swap`;
  document.head.appendChild(l);
}
