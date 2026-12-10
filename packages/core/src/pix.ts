/**
 * Pix no Gesthor (spec 72 §4 e §5): três modos (banco via API NeXT, Mercado Pago, chave do lojista), escolhidos por canal.
 * Pix pela chave não tem confirmação automática (o operador confere e confirma), então é PROIBIDO em canal sem operador.
 * Também gera o BR Code (padrão EMV do Banco Central) do Pix pela chave, sem banco nem internet.
 */

export type ModoPix = "banco" | "mercadopago" | "chave";

export type CanalPix = "caixa" | "mesa" | "pedido" | "delivery_entrega" | "receber" | "totem" | "mesa_qr" | "loja_online" | "delivery_online" | "links";

export const CANAIS_PIX: readonly { id: CanalPix; nome: string; operador: boolean; ajuda: string }[] = [
  { id: "caixa", nome: "Frente de caixa", operador: true, ajuda: "Venda no caixa." },
  { id: "mesa", nome: "Mesas e comandas", operador: true, ajuda: "Conta fechada pelo garçom ou no caixa." },
  { id: "pedido", nome: "Pedidos e ordens de serviço", operador: true, ajuda: "Faturar pedido, orçamento ou OS." },
  { id: "delivery_entrega", nome: "Delivery pago na entrega", operador: true, ajuda: "O entregador confere na hora." },
  { id: "receber", nome: "Crediário e contas a receber", operador: true, ajuda: "Baixa feita pelo atendente." },
  { id: "totem", nome: "Totem de autoatendimento", operador: false, ajuda: "O cliente paga sozinho." },
  { id: "mesa_qr", nome: "QR da mesa", operador: false, ajuda: "O cliente pede e paga pelo celular." },
  { id: "loja_online", nome: "Loja online", operador: false, ajuda: "Compra pelo site da loja." },
  { id: "delivery_online", nome: "Delivery pago pelo celular", operador: false, ajuda: "\"Pagar agora\" no cardápio de delivery." },
  { id: "links", nome: "Links, cobrança automática e WhatsApp", operador: false, ajuda: "Link de pagamento, régua de cobrança e atendente do WhatsApp." },
];

export const NOME_MODO_PIX: Record<ModoPix, string> = { banco: "Meu banco", mercadopago: "Mercado Pago", chave: "Minha chave Pix (confirmo à mão)" };

/** Canal tem alguém para conferir o Pix? (sem operador = autoatendimento). */
export function temOperador(canal: CanalPix): boolean {
  return CANAIS_PIX.find((c) => c.id === canal)?.operador ?? false;
}

/** Modos que o canal aceita: a chave só onde há operador. */
export function modosPermitidos(canal: CanalPix): ModoPix[] {
  return temOperador(canal) ? ["banco", "mercadopago", "chave"] : ["banco", "mercadopago"];
}

/** Canal padrão de uma cobrança feita pela equipe, pela origem. */
export function canalDaOrigem(origem: string): CanalPix {
  if (origem === "comanda") return "mesa";
  if (origem === "os" || origem === "pedido") return "pedido";
  if (origem === "titulo") return "receber";
  return "caixa";
}

export interface EscolhaCanal {
  principal?: ModoPix | null;
  reserva?: ModoPix | null;
}

/**
 * Qual modo usar agora: o principal do canal (se permitido e disponível), senão o de reserva, senão a ordem padrão
 * (banco, Mercado Pago, chave onde permitido). null = nenhum disponível (o caixa cai no modo de treino; canal sem operador não oferece Pix).
 */
export function escolherModoPix(canal: CanalPix, escolha: EscolhaCanal | undefined, disponivel: Record<ModoPix, boolean>): ModoPix | null {
  const ok = (m: ModoPix | null | undefined): m is ModoPix => !!m && modosPermitidos(canal).includes(m) && disponivel[m];
  if (ok(escolha?.principal)) return escolha!.principal!;
  if (ok(escolha?.reserva)) return escolha!.reserva!;
  for (const m of ["banco", "mercadopago", "chave"] as const) if (ok(m)) return m;
  return null;
}

// ---------------- chave Pix e BR Code ----------------

export type TipoChavePix = "cpf" | "cnpj" | "email" | "telefone" | "aleatoria";

/** Tipo da chave e a forma normalizada (como vai no BR Code), ou null se não é uma chave válida. */
export function normalizarChavePix(bruta: string): { tipo: TipoChavePix; chave: string } | null {
  const t = bruta.trim();
  if (!t) return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return { tipo: "aleatoria", chave: t.toLowerCase() };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) && t.length <= 77) return { tipo: "email", chave: t.toLowerCase() };
  const dig = t.replace(/\D/g, "");
  if (t.startsWith("+") && dig.length >= 12 && dig.length <= 13) return { tipo: "telefone", chave: `+${dig}` };
  if (/^[\d.\-/\s]+$/.test(t) && dig.length === 14) return { tipo: "cnpj", chave: dig };
  if (/^[\d.\-\s]+$/.test(t) && dig.length === 11) {
    // 11 dígitos pode ser CPF ou celular (DDD + 9): celular começa com DDD válido e o 3º dígito é 9
    if (/^[1-9][1-9]9\d{8}$/.test(dig) && !cpfValido(dig)) return { tipo: "telefone", chave: `+55${dig}` };
    return cpfValido(dig) ? { tipo: "cpf", chave: dig } : null;
  }
  if ((t.startsWith("(") || /\s/.test(t)) && dig.length >= 10 && dig.length <= 11) return { tipo: "telefone", chave: `+55${dig}` };
  return null;
}

function cpfValido(d: string): boolean {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  const calc = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}

/** Texto sem acento, só ASCII imprimível e no tamanho máximo (o BR Code não aceita acento). */
function ascii(s: string, max: number): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .trim()
    .slice(0, max);
}

const campo = (id: string, valor: string) => `${id}${String(valor.length).padStart(2, "0")}${valor}`;

/** CRC16-CCITT (polinômio 0x1021, inicial 0xFFFF), em 4 hexadecimais maiúsculos: o "6304" do fim do BR Code. */
export function crc16Pix(texto: string): string {
  let crc = 0xffff;
  for (let i = 0; i < texto.length; i++) {
    crc ^= texto.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/**
 * BR Code do Pix estático com valor (Manual de Padrões para Iniciação do Pix, BCB): chave, nome, cidade, valor e
 * identificador (txid, até 25 caracteres alfanuméricos). Valor em centavos.
 */
export function brCodePix(o: { chave: string; nome: string; cidade: string; valor: number; txid?: string | null; descricao?: string | null }): string {
  const conta = campo("00", "br.gov.bcb.pix") + campo("01", o.chave) + (o.descricao ? campo("02", ascii(o.descricao, 40)) : "");
  const txid = (o.txid ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***";
  const corpo =
    campo("00", "01") +
    campo("26", conta) +
    campo("52", "0000") +
    campo("53", "986") +
    (o.valor > 0 ? campo("54", (o.valor / 100).toFixed(2)) : "") +
    campo("58", "BR") +
    campo("59", ascii(o.nome, 25) || "RECEBEDOR") +
    campo("60", ascii(o.cidade, 15) || "BRASIL") +
    campo("62", campo("05", txid)) +
    "6304";
  return corpo + crc16Pix(corpo);
}
