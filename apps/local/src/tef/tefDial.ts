/**
 * TEF discado (troca de arquivos, spec 88 §2.3): o caixa grava o pedido em REQ\INTPOS.001 (primeiro como .TMP e depois
 * renomeia, para o gerenciador nunca ler pela metade); o gerenciador (PayGo Windows ou outro GP) responde em
 * RESP\INTPOS.STS (recebeu) e depois RESP\INTPOS.001 (resultado). Aprovada pede CNF (confirmar) ou NCN (desfazer).
 * Quem conversa com o cliente é a janela do gerenciador; aqui só mostramos "siga a tela do TEF".
 */
import { lerTefDial, pedidoTefDial, arquivoTefDial, resultadoTefDial, TEFDIAL_CAMPO } from "@caixai/core";
import type { FabricaMotorTef, MotorTef } from "@caixai/api";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface OpcoesTefDial {
  /** Espera do INTPOS.STS: sem ele, o gerenciador não está ativo (a especificação fala em 7 s). */
  esperaStsMs?: number;
  /** Tempo máximo da transação (o cliente digitando a senha). */
  limiteMs?: number;
  /** Intervalo de leitura da pasta. */
  intervaloMs?: number;
}

const dorme = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function lerSeExiste(caminho: string): Promise<string | null> {
  try {
    return await readFile(caminho, "latin1");
  } catch {
    return null;
  }
}

export function criarFabricaTefDial(o: OpcoesTefDial = {}): FabricaMotorTef {
  const esperaSts = o.esperaStsMs ?? 7000;
  const limite = o.limiteMs ?? 5 * 60_000;
  const intervalo = o.intervaloMs ?? 250;
  return (p) => {
    const req = p.parametros.pasta_req || "C:\\PAYGO\\REQ";
    const resp = p.parametros.pasta_resp || "C:\\PAYGO\\RESP";
    let seq = Math.floor(Date.now() / 1000) % 1_000_000;

    /** Manda um arquivo e espera o STS do mesmo id; devolve false se o gerenciador não respondeu. */
    async function enviar(conteudo: string, id: string): Promise<boolean> {
      await mkdir(req, { recursive: true });
      await rm(join(resp, "INTPOS.STS"), { force: true });
      const tmp = join(req, "INTPOS.TMP");
      await writeFile(tmp, conteudo, "latin1");
      await rename(tmp, join(req, "INTPOS.001"));
      const fim = Date.now() + esperaSts;
      while (Date.now() < fim) {
        const sts = await lerSeExiste(join(resp, "INTPOS.STS"));
        if (sts && lerTefDial(sts).get(TEFDIAL_CAMPO.identificacao) === id) {
          await rm(join(resp, "INTPOS.STS"), { force: true });
          return true;
        }
        await dorme(intervalo);
      }
      // ninguém pegou: tira o pedido da pasta para não ser processado depois, fora de hora
      await rm(join(req, "INTPOS.001"), { force: true });
      return false;
    }

    const motor: MotorTef = {
      async iniciar(pedido, io) {
        const id = String(++seq);
        io.log(`tef discado: ${pedido.operacao} id ${id}`);
        if (!(await enviar(pedidoTefDial(pedido, id), id))) return { aprovada: false, mensagem: "O gerenciador do TEF não está aberto neste computador.", precisaConfirmar: false };
        io.mostrar("Siga as instruções na tela do TEF.");
        const fim = Date.now() + limite;
        let avisou = false;
        while (Date.now() < fim) {
          const r = await lerSeExiste(join(resp, "INTPOS.001"));
          if (r) {
            const m = lerTefDial(r);
            if (m.get(TEFDIAL_CAMPO.identificacao) === id) {
              await rm(join(resp, "INTPOS.001"), { force: true });
              io.log(`tef discado: resposta ${m.get(TEFDIAL_CAMPO.status) ?? "?"}`);
              return resultadoTefDial(m);
            }
          }
          if (io.cancelou() && !avisou) {
            io.mostrar("Para desistir, cancele na tela do TEF.");
            avisou = true;
          }
          await dorme(intervalo);
        }
        return { aprovada: false, mensagem: "O TEF não respondeu a tempo.", precisaConfirmar: false };
      },
      async finalizar(confirmacao, ok) {
        const id = String(++seq);
        const extra = { [TEFDIAL_CAMPO.rede]: confirmacao?.rede ?? "", [TEFDIAL_CAMPO.nsu]: confirmacao?.nsu ?? "", [TEFDIAL_CAMPO.finalizacao]: confirmacao?.finalizacao ?? "" };
        if (!(await enviar(arquivoTefDial(ok ? "CNF" : "NCN", id, extra), id))) throw new Error("O gerenciador do TEF não respondeu à confirmação. Abra o TEF e tente de novo.");
      },
      async pendencias() {
        // o próprio gerenciador guarda e avisa a pendência na próxima transação
        return [];
      },
    };
    return motor;
  };
}

/**
 * Gerenciador simulado (testes e treino): lê REQ, responde STS e o resultado. R$ 1.000,01 nega; o resto aprova.
 * Guarda as confirmações recebidas para os testes conferirem.
 */
export function gerenciadorTefDialSimulado(pastas: { req: string; resp: string }, o: { intervaloMs?: number } = {}) {
  const recebidos: { comando: string; id: string; campos: Map<string, string> }[] = [];
  let parar = false;
  let nsu = 700000;
  const ciclo = async () => {
    while (!parar) {
      const r = await lerSeExiste(join(pastas.req, "INTPOS.001"));
      if (r) {
        await rm(join(pastas.req, "INTPOS.001"), { force: true });
        const m = lerTefDial(r);
        const comando = m.get(TEFDIAL_CAMPO.comando) ?? "";
        const id = m.get(TEFDIAL_CAMPO.identificacao) ?? "";
        recebidos.push({ comando, id, campos: m });
        await mkdir(pastas.resp, { recursive: true });
        await writeFile(join(pastas.resp, "INTPOS.STS"), arquivoTefDial(comando as "CRT", id), "latin1");
        if (comando === "CRT" || comando === "CNC" || comando === "ADM") {
          await dorme(30);
          const valor = m.get(TEFDIAL_CAMPO.valor) ?? "0";
          const nega = valor === "100001";
          const n = String(++nsu);
          const linhas: Record<string, string> = nega
            ? { [TEFDIAL_CAMPO.status]: "5", [TEFDIAL_CAMPO.mensagemOperador]: "TRANSACAO NEGADA" }
            : { [TEFDIAL_CAMPO.status]: "0", [TEFDIAL_CAMPO.valor]: valor, [TEFDIAL_CAMPO.rede]: "GP SIMULADO", [TEFDIAL_CAMPO.tipoTransacao]: "10", [TEFDIAL_CAMPO.nsu]: n, [TEFDIAL_CAMPO.autorizacao]: n.slice(-6), [TEFDIAL_CAMPO.finalizacao]: `F${n}`, [TEFDIAL_CAMPO.bandeira]: "VISA", "712-001": "GP SIMULADO - VIA CLIENTE", "714-001": "GP SIMULADO - VIA LOJA", [TEFDIAL_CAMPO.mensagemOperador]: "TRANSACAO APROVADA" };
          await writeFile(join(pastas.resp, "INTPOS.001"), arquivoTefDial(comando as "CRT", id, linhas), "latin1");
        }
      }
      await dorme(o.intervaloMs ?? 20);
    }
  };
  void ciclo();
  return { recebidos, parar: () => (parar = true) };
}
