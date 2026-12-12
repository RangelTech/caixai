/**
 * PayGo ControlPay (TEF pela internet, spec 88 §2.3): a nuvem cria a intenção de venda; o PayGo Windows do caixa abre
 * a janela, conversa com o pinpad e aprova; a nuvem acompanha pelo GetById (a cada 2 s) e pelo callback. Quem conversa
 * com o cliente é a janela do PayGo Windows: aqui não há perguntas ao operador. Não há confirmação depois da nota
 * (o PayGo Windows confirma); desfazer = Venda/CancelarVenda com a senha técnica, no mesmo terminal e no mesmo dia.
 * Doc: paygodev.readme.io (Transacional, Exemplo mínimo, Callback), lida em 09/12/2026.
 */
import { CONTROLPAY_FORMA, statusControlPay, valorControlPay, type ResultadoTef } from "@caixai/core";
import type { FabricaMotorTef, MotorTef } from "./tef.js";

export const CONTROLPAY_SANDBOX = "https://sandbox.controlpay.com.br/webapi";
export const CONTROLPAY_PRODUCAO = "https://controlpay.com.br/webapi";

interface IntencaoVenda {
  id: number;
  referencia?: string | null;
  quantidadeParcelas?: number;
  valorFinal?: number;
  formaPagamento?: { id: number; modalidade?: string };
  intencaoVendaStatus: { id: number; nome: string };
  pagamentosExternos?: { id: number; autorizacao?: string | null; nsu?: string | null; nsuTid?: string | null; bandeira?: string | null; comprovanteAdquirente?: string | null; pagamentoExternoStatus?: { id: number; nome: string } }[];
}

export function criarFabricaControlPay(o: { fetch?: typeof fetch; esperaMs?: number; limiteMs?: number } = {}): FabricaMotorTef {
  const f = o.fetch ?? fetch;
  const espera = o.esperaMs ?? 2000;
  const limite = o.limiteMs ?? 5 * 60_000;
  return (p) => {
    const base = (p.parametros.url || (p.ambiente === "producao" ? CONTROLPAY_PRODUCAO : CONTROLPAY_SANDBOX)).replace(/\/$/, "");
    const chave = p.segredos.chave ?? "";
    const terminal = p.parametros.terminal_id ?? "";
    const chamar = async (metodo: "GET" | "POST", caminho: string, corpo?: unknown, q: Record<string, string> = {}): Promise<{ intencaoVenda?: IntencaoVenda; message?: string }> => {
      const qs = new URLSearchParams({ key: chave, ...q }).toString();
      const r = await f(`${base}/${caminho}/?${qs}`, { method: metodo, headers: { "content-type": "application/json", "user-agent": "Caixai/1.0" }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      const j = t ? JSON.parse(t) : {};
      if (!r.ok) throw new Error(`ControlPay: ${(j as { message?: string }).message ?? r.status}`);
      return j;
    };
    const resultado = (iv: IntencaoVenda, aprovada: boolean, mensagem: string): ResultadoTef => {
      const pe = iv.pagamentosExternos?.[0];
      const mod = (iv.formaPagamento?.modalidade ?? "").toLowerCase();
      return {
        aprovada,
        mensagem,
        nsu: String(iv.id),
        nsuHost: pe?.nsuTid ?? pe?.nsu ?? null,
        autorizacao: pe?.autorizacao ?? null,
        bandeira: pe?.bandeira ?? null,
        rede: "PAYGO",
        forma: iv.formaPagamento?.id === 25 ? "pix" : mod.startsWith("créd") || mod.startsWith("cred") ? "credito" : mod.startsWith("déb") || mod.startsWith("deb") ? "debito" : mod.startsWith("voucher") ? "voucher" : null,
        parcelas: iv.quantidadeParcelas ?? null,
        valor: iv.valorFinal != null ? Math.round(iv.valorFinal * 100) : null,
        comprovanteCliente: pe?.comprovanteAdquirente ?? null,
        comprovanteLoja: pe?.comprovanteAdquirente ?? null,
        precisaConfirmar: false,
        confirmacao: { intencao_venda_id: String(iv.id) },
      };
    };
    const motor: MotorTef = {
      async iniciar(pedido, io) {
        if (!chave || !terminal) throw new Error("Falta a chave de integração ou o terminal do ControlPay na configuração do TEF.");
        let iv: IntencaoVenda | undefined;
        if (pedido.operacao === "cancelamento") {
          const senha = await io.perguntar({ tipo: "senha", texto: "Senha técnica do ControlPay", oculto: true, min: 4, max: 20 });
          if (senha === null) return { aprovada: false, mensagem: "OPERACAO CANCELADA", precisaConfirmar: false };
          iv = (await chamar("POST", "Venda/CancelarVenda", { intencaoVendaId: pedido.original?.nsu ?? "", terminalId: terminal, aguardarTefIniciarTransacao: true, iniciarTransacaoAutomaticamente: true, senhaTecnica: senha })).intencaoVenda;
        } else if (pedido.operacao === "administrativa" || pedido.operacao === "instalacao") {
          return { aprovada: false, mensagem: "O menu administrativo fica no PayGo Windows do caixa.", precisaConfirmar: false };
        } else {
          const parcelas = pedido.forma === "credito" ? (pedido.parcelas ?? 1) : 1;
          iv = (
            await chamar("POST", "Venda/Vender", {
              formaPagamentoId: CONTROLPAY_FORMA[pedido.forma ?? "qualquer"],
              terminalId: terminal,
              referencia: pedido.referencia,
              iniciarTransacaoAutomaticamente: true,
              aguardarTefIniciarTransacao: true,
              parcelamentoAdmin: pedido.financiamento === "emissor",
              quantidadeParcelas: parcelas,
              valorTotalVendido: valorControlPay(pedido.valor ?? 0),
            })
          ).intencaoVenda;
        }
        if (!iv) throw new Error("ControlPay não devolveu a intenção de venda.");
        io.log(`controlpay: intencao ${iv.id}`);
        io.mostrar("Siga as instruções na janela do PayGo, no computador do caixa.");
        const fim = Date.now() + limite;
        let avisouCancelar = false;
        for (;;) {
          const st = statusControlPay(iv.intencaoVendaStatus.id);
          if (st === "aprovada") return resultado(iv, true, pedido.operacao === "cancelamento" ? "CANCELAMENTO APROVADO" : "TRANSACAO APROVADA");
          if (st === "desfeita") return resultado(iv, pedido.operacao === "cancelamento", pedido.operacao === "cancelamento" ? "CANCELAMENTO APROVADO" : "VENDA CANCELADA");
          if (st === "negada" || st === "cancelada") return { ...resultado(iv, false, iv.intencaoVendaStatus.nome.toUpperCase()), confirmacao: null };
          // o operador quer desistir: só a janela do PayGo cancela (a API não aborta uma transação em andamento)
          if (io.cancelou() && !avisouCancelar) {
            io.mostrar("Para desistir, cancele na janela do PayGo, no computador do caixa.");
            avisouCancelar = true;
          }
          if (Date.now() > fim) return { aprovada: false, mensagem: "O PayGo do caixa não respondeu a tempo.", precisaConfirmar: false };
          await new Promise((r) => setTimeout(r, espera));
          iv = (await chamar("GET", "IntencaoVenda/GetById", undefined, { intencaoVendaId: String(iv.id) })).intencaoVenda ?? iv;
        }
      },
      async finalizar(confirmacao, ok) {
        if (ok) return; // o PayGo Windows já confirmou
        // desfazer (nota rejeitada): cancelamento com a senha técnica guardada na configuração
        if (!p.segredos.senha_tecnica) throw new Error("Para desfazer pelo ControlPay, salve a senha técnica na configuração do TEF.");
        await chamar("POST", "Venda/CancelarVenda", { intencaoVendaId: confirmacao?.intencao_venda_id ?? "", terminalId: terminal, aguardarTefIniciarTransacao: false, senhaTecnica: p.segredos.senha_tecnica });
      },
      async pendencias() {
        return [];
      },
    };
    return motor;
  };
}

/** ControlPay simulado (mesmos endpoints), para os testes: aprova depois de algumas consultas; 1000,01 recusa. */
export function controlPaySimulado(): { fetch: typeof fetch; chamadas: { caminho: string; corpo: unknown }[] } {
  const ivs = new Map<number, IntencaoVenda & { consultas: number; recusar: boolean }>();
  let seq = 5000;
  const chamadas: { caminho: string; corpo: unknown }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const caminho = u.pathname.replace(/^\/webapi\//, "").replace(/\/$/, "");
    const corpo = init?.body ? JSON.parse(String(init.body)) : null;
    chamadas.push({ caminho, corpo });
    if (u.searchParams.get("key") !== "chave-teste") return new Response(JSON.stringify({ message: "Chave inválida" }), { status: 401 });
    if (caminho === "Venda/Vender") {
      const id = ++seq;
      const iv = { id, referencia: corpo.referencia, quantidadeParcelas: corpo.quantidadeParcelas, valorFinal: Number(String(corpo.valorTotalVendido).replace(",", ".")), formaPagamento: { id: corpo.formaPagamentoId, modalidade: corpo.formaPagamentoId === 22 ? "Débito" : corpo.formaPagamentoId === 25 ? "Pix" : "Crédito" }, intencaoVendaStatus: { id: 6, nome: "Em Pagamento" }, pagamentosExternos: [{ id: id + 1, pagamentoExternoStatus: { id: 10, nome: "Em Operação" } }], consultas: 0, recusar: corpo.valorTotalVendido === "1000,01" };
      ivs.set(id, iv);
      return new Response(JSON.stringify({ intencaoVenda: iv }));
    }
    if (caminho === "IntencaoVenda/GetById") {
      const iv = ivs.get(Number(u.searchParams.get("intencaoVendaId")));
      if (!iv) return new Response(JSON.stringify({ message: "Não encontrada" }), { status: 404 });
      if (++iv.consultas >= 2 && iv.intencaoVendaStatus.id === 6) {
        iv.intencaoVendaStatus = iv.recusar ? { id: 25, nome: "Pagamento Recusado" } : { id: 10, nome: "Creditado" };
        if (!iv.recusar) iv.pagamentosExternos = [{ id: iv.id + 1, autorizacao: "153624", nsuTid: "998877", pagamentoExternoStatus: { id: 15, nome: "Finalizado" } }];
      }
      if (iv.intencaoVendaStatus.id === 19) iv.intencaoVendaStatus = { id: 20, nome: "Cancelado" };
      return new Response(JSON.stringify({ intencaoVenda: iv }));
    }
    if (caminho === "Venda/CancelarVenda") {
      const iv = ivs.get(Number(corpo.intencaoVendaId));
      if (!iv) return new Response(JSON.stringify({ message: "Não encontrada" }), { status: 400 });
      if (corpo.senhaTecnica !== "123456") return new Response(JSON.stringify({ message: "Senha técnica inválida" }), { status: 400 });
      iv.intencaoVendaStatus = { id: 19, nome: "Em Cancelamento" };
      return new Response(JSON.stringify({ intencaoVenda: iv }));
    }
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
  return { fetch: f, chamadas };
}
