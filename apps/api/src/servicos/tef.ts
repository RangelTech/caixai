/**
 * TEF (spec 88 §2.3): todo TEF fala com o PDV pela mesma interface. O motor conversa com o fornecedor (DLL, API ou
 * arquivos) e usa o `io` para mostrar mensagens, perguntar ao operador e exibir QR Code. O PDV não sabe qual TEF está
 * por trás. Os motores de DLL e de arquivos vivem no app instalado; aqui ficam o contrato, o simulador e o ControlPay.
 */
import type { MotivoDesfazer, PedidoTef, PerguntaTef, ResultadoTef } from "@caixai/core";

export interface IoTef {
  mostrar(texto: string): void;
  /** Resposta do operador; null = ele apertou Voltar/Cancelar na pergunta. */
  perguntar(p: Omit<PerguntaTef, "id">): Promise<string | null>;
  qrcode(texto: string): void;
  /** O operador pediu para cancelar (o motor aborta no próximo passo). */
  cancelou(): boolean;
  /** Linha de log (homologação e suporte). */
  log(texto: string): void;
}

export interface MotorTef {
  iniciar(pedido: PedidoTef, io: IoTef): Promise<ResultadoTef>;
  /** Confirmar (ok) ou desfazer uma aprovada, com os dados opacos que o próprio motor devolveu. */
  finalizar(confirmacao: Record<string, string> | null, ok: boolean, motivo: MotivoDesfazer): Promise<void>;
  /** Transações que o TEF ainda tem em aberto (queda de energia, falta de confirmação). */
  pendencias(): Promise<{ confirmacao: Record<string, string>; valor: number | null; nsu: string | null }[]>;
}

export interface ParametrosTef {
  provedor: string;
  ambiente: "homologacao" | "producao";
  parametros: Record<string, string>;
  segredos: Record<string, string>;
}

/** Quem cria o motor de cada provedor (o app instalado injeta os de DLL e de arquivos). */
export type FabricaMotorTef = (p: ParametrosTef) => MotorTef;

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * TEF simulado: segue os valores do roteiro de certificação da PayGo (autorizador de demonstração), para treinar,
 * testar e homologar sem pinpad. R$ 1.000,01 negada; R$ 1.001,00 pede um dado digitado; R$ 1.002,00 abre um menu;
 * R$ 1.005,50 aprova e fica pendente (simula a queda antes de confirmar); Pix mostra o QR; cancelamento pede a senha
 * técnica (1234 no simulador).
 */
export function motorSimulado(o: { passoMs?: number } = {}): MotorTef {
  const passo = o.passoMs ?? 400;
  const pendentes = new Map<string, { valor: number | null; nsu: string }>();
  let nsu = 100000;
  const aprovar = (p: PedidoTef, forma: NonNullable<ResultadoTef["forma"]>, parcelas: number | null): ResultadoTef => {
    const n = String(++nsu);
    const valor = (p.valor ?? 0) / 100;
    const linhas = (via: string) => ["SIMULADOR TEF - SEM VALOR FISCAL", via, `${forma === "credito" ? "CREDITO" : forma === "debito" ? "DEBITO" : forma === "pix" ? "PIX" : "VOUCHER"}${parcelas && parcelas > 1 ? ` ${parcelas}X` : " A VISTA"}`, `VALOR R$ ${valor.toFixed(2).replace(".", ",")}`, `NSU ${n}  AUT ${n.slice(-6)}`, "TRANSACAO APROVADA"].join("\n");
    pendentes.set(n, { valor: p.valor ?? null, nsu: n });
    return {
      aprovada: true,
      mensagem: "TRANSACAO APROVADA",
      nsu: n,
      nsuHost: `H${n}`,
      autorizacao: n.slice(-6),
      bandeira: forma === "pix" ? "PIX" : "VISA",
      rede: "SIMULADOR",
      forma,
      parcelas,
      valor: p.valor ?? null,
      comprovanteCliente: linhas("VIA CLIENTE"),
      comprovanteLoja: linhas("VIA ESTABELECIMENTO"),
      comprovanteReduzido: `SIMULADOR NSU ${n} R$ ${valor.toFixed(2).replace(".", ",")}`,
      precisaConfirmar: true,
      confirmacao: { nsu: n },
    };
  };
  const negar = (mensagem: string): ResultadoTef => ({ aprovada: false, mensagem, precisaConfirmar: false });
  return {
    async iniciar(p, io) {
      const parar = () => (io.cancelou() ? negar("OPERACAO CANCELADA") : null);
      io.log(`simulador: ${p.operacao} ${p.valor ?? ""} ${p.forma ?? ""}`);
      if (p.operacao === "administrativa" || p.operacao === "instalacao") {
        const op = await io.perguntar({ tipo: "menu", texto: "MENU ADMINISTRATIVO", opcoes: [{ valor: "reimpressao", texto: "Reimpressão" }, { valor: "teste", texto: "Teste de comunicação" }, { valor: "relatorio", texto: "Relatório do dia" }] });
        if (op === null) return negar("OPERACAO CANCELADA");
        io.mostrar(op === "teste" ? "COMUNICACAO OK" : "IMPRIMINDO...");
        await espera(passo);
        return { aprovada: true, mensagem: op === "teste" ? "COMUNICACAO OK" : "OPERACAO REALIZADA", precisaConfirmar: false, comprovanteLoja: op === "relatorio" ? "SIMULADOR TEF\nRELATORIO DO DIA\nSEM TRANSACOES REAIS" : null };
      }
      if (p.operacao === "cancelamento") {
        const senha = await io.perguntar({ tipo: "senha", texto: "SENHA TECNICA", oculto: true, min: 4, max: 8 });
        if (senha === null) return negar("OPERACAO CANCELADA");
        if (senha !== "1234") return negar("SENHA INVALIDA");
        io.mostrar("CANCELANDO...");
        await espera(passo);
        return { ...aprovar({ ...p, valor: p.original?.valor ?? p.valor ?? 0 }, "credito", null), mensagem: "CANCELAMENTO APROVADO" };
      }
      let forma = p.forma ?? "qualquer";
      if (forma === "qualquer") {
        const r = await io.perguntar({ tipo: "menu", texto: "TIPO DE CARTAO", opcoes: [{ valor: "credito", texto: "Crédito" }, { valor: "debito", texto: "Débito" }, { valor: "voucher", texto: "Voucher" }] });
        if (r === null) return negar("OPERACAO CANCELADA");
        forma = r as typeof forma;
      }
      const valor = p.valor ?? 0;
      if (valor === 100100) {
        const d = await io.perguntar({ tipo: "numero", texto: "DIGITE O CODIGO DO CARTAO", min: 4, max: 6 });
        if (d === null) return negar("OPERACAO CANCELADA");
      }
      if (valor === 100200) {
        const d = await io.perguntar({ tipo: "menu", texto: "ESCOLHA A OPCAO", opcoes: [{ valor: "1", texto: "OPCAO 1" }, { valor: "2", texto: "OPCAO 2" }, { valor: "3", texto: "OPCAO 3" }] });
        if (d === null) return negar("OPERACAO CANCELADA");
      }
      if (forma === "pix") {
        io.qrcode(`00020101021226870014br.gov.bcb.pix2565simulador.caixai/qr/${Date.now()}5204000053039865406${(valor / 100).toFixed(2)}5802BR5913SIMULADOR TEF6009SAO PAULO62070503***6304ABCD`);
        io.mostrar("MOSTRE O QR CODE AO CLIENTE");
        for (let i = 0; i < 4; i++) {
          await espera(passo);
          const c = parar();
          if (c) return c;
        }
        return aprovar(p, "pix", null);
      }
      io.mostrar("INSIRA OU PASSE O CARTAO");
      await espera(passo);
      if (parar()) return parar()!;
      io.mostrar("DIGITE A SENHA NO PINPAD");
      await espera(passo);
      if (parar()) return parar()!;
      io.mostrar("PROCESSANDO...");
      await espera(passo);
      if (valor === 100001) return negar("TRANSACAO NEGADA");
      return aprovar(p, forma as NonNullable<ResultadoTef["forma"]>, forma === "credito" ? (p.parcelas ?? 1) : null);
    },
    async finalizar(conf) {
      if (conf?.nsu) pendentes.delete(conf.nsu);
    },
    async pendencias() {
      return [...pendentes.values()].map((x) => ({ confirmacao: { nsu: x.nsu }, valor: x.valor, nsu: x.nsu }));
    },
  };
}
