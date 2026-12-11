/** Contrato da conexão direta com o banco (spec 95): o que as rotas do Gesthor pedem, igual para todo banco. */
import type { CapacidadeDireta } from "@caixai/core";

export type Ambiente = "sandbox" | "producao";

/** Pix: 1 ativa, 2 paga, 3 removida pelo recebedor, 4 removida pelo banco (mesmos códigos da NeXT). */
export interface PixCriado { txid: string; copiaECola: string; qrBase64: string | null }
export interface PixSituacao { status: 1 | 2 | 3 | 4; e2e: string | null; valorPago: number | null; quando: string | null }

export interface Pessoa { nome: string; documento: string; email?: string | null; logradouro: string; numero: string; complemento?: string; bairro: string; cidade: string; uf: string; cep: string }
export interface BoletoPedido { seuNumero: string; valor: number; vencimento: string; pagador: Pessoa; multaPct?: number; jurosMesPct?: number; mensagens?: string[]; /** texto único deste registro: no BB, em que o nosso número é do cliente, ele sai daqui (a nova tentativa usa o mesmo) */ unico?: string }
export interface BoletoEmitido { id: string; nossoNumero: string; linhaDigitavel: string; codBarras: string; pixCopiaECola: string | null; url: string | null; pdfBase64: string | null }
export interface BoletoSituacao { status: "aberto" | "pago" | "cancelado"; valorPago: number | null; pagoEm: string | null }

/** Lançamento do extrato no formato que a conciliação grava (rotas/conciliacao.ts). */
export interface LancamentoExtrato { ident: string; data: string; valor: number; credito: boolean; descricao: string; contraparte: string | null; e2e: string | null; txid: string | null; nossoNumero: string | null }

/** Pagamento de título (boleto/guia) pela conta do lojista. */
export interface TituloConsultado { valor: number; vencimento: string | null; beneficiario: string | null; documentoBeneficiario: string | null; taxa: number | null }
export type SituacaoPagamento = "aguardando_aprovacao" | "agendado" | "processando" | "pago" | "cancelado" | "recusado";
export interface PagamentoFeito { id: string; situacao: SituacaoPagamento; mensagem: string | null }

/** Pix que sai da conta do lojista para uma chave. */
export interface PixSaida { chave: string; valor: number; data: string; descricao: string; idempotencia: string }

export interface ProvedorDireto {
  banco: string;
  capacidades: Set<CapacidadeDireta>;
  /** chamada barata que prova que as credenciais funcionam (token + uma leitura) */
  testar(): Promise<string>;
  /** saldo disponível em centavos (quem tem a consulta: Inter, Asaas, Sicoob) */
  saldo?(): Promise<number>;
  pix?: {
    criar(p: { txid: string; chave: string; valor: number; descricao: string; expiracaoSeg: number }): Promise<PixCriado>;
    consultar(txid: string): Promise<PixSituacao>;
    cancelar(txid: string): Promise<void>;
  };
  boleto?: {
    emitir(p: BoletoPedido): Promise<BoletoEmitido>;
    consultar(id: string): Promise<BoletoSituacao>;
    cancelar(id: string): Promise<void>;
  };
  extrato?(de: string, ate: string): Promise<LancamentoExtrato[]>;
  pagar?: {
    consultar(linha: string): Promise<TituloConsultado>;
    pagar(p: { linha: string; valor: number; data: string; vencimento: string | null; documentoBeneficiario: string | null; idempotencia: string; descricao: string }): Promise<PagamentoFeito>;
    situacao(id: string): Promise<PagamentoFeito>;
  };
  /** Aviso na hora (webhook): cadastra no banco o endereço que o Gesthor escuta. Devolve o que ficou cadastrado. */
  avisos?: { registrar(url: string, chavePix: string | null): Promise<string[]> };
  pagarPix?: {
    pagar(p: PixSaida): Promise<PagamentoFeito>;
    situacao(id: string): Promise<PagamentoFeito>;
  };
}
