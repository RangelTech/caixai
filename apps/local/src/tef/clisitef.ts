/**
 * SiTef (CliSiTef, spec 88 §2.3): ConfiguraIntSiTefInterativoEx → IniciaFuncaoSiTefInterativo → laço do
 * ContinuaFuncaoSiTefInterativo (comandos: guardar campo, mostrar, perguntar, QR) → FinalizaFuncaoSiTefInterativo(1|0)
 * depois da nota. A ligação real (`bun:ffi`, CliSiTef64I.dll; a de 32 bits roda num processo auxiliar) segue a interface
 * `SitefBinding`; nos testes, uma CliSiTef falsa em JS.
 */
import { acaoSitef, funcaoSitef, resultadoSitef, respostaSitef, SITEF_RET, valorSitef } from "@caixai/core";
import type { FabricaMotorTef, MotorTef, ParametrosTef } from "@caixai/api";

export interface PassoSitef {
  ret: number;
  comando: number;
  tipoCampo: number;
  min: number;
  max: number;
  buffer: string;
}

export interface SitefBinding {
  configura(ip: string, loja: string, terminal: string, parametros: string): number;
  inicia(funcao: number, valor: string, cupom: string, data: string, hora: string, operador: string, parametros: string): number;
  /** Uma volta do ContinuaFuncaoSiTefInterativo: manda a resposta da pergunta anterior e o "continua" (0 segue, -1 aborta). */
  continua(resposta: string, continua: 0 | 1 | -1): PassoSitef;
  finaliza(confirma: 0 | 1, cupom: string, data: string, hora: string, parametros: string): void;
}

const doisDigitos = (n: number) => String(n).padStart(2, "0");

export function criarFabricaClisitef(carregar: (p: ParametrosTef) => SitefBinding | Promise<SitefBinding>): FabricaMotorTef {
  let dll: SitefBinding | null = null;
  let configurada = "";
  return (p) => {
    const motor: MotorTef = {
      async iniciar(pedido, io) {
        dll ??= await carregar(p);
        const chave = `${p.parametros.ip}|${p.parametros.loja}|${p.parametros.terminal}`;
        if (configurada !== chave) {
          const cnpj = (p.parametros.cnpj ?? "").replace(/\D/g, "");
          const r = dll.configura(p.parametros.ip || "127.0.0.1", p.parametros.loja || "00000000", p.parametros.terminal || "SE000001", cnpj ? `[ParmsClient=1=${cnpj};2=65505647000110]` : "");
          if (r !== 0) throw new Error(`O SiTef não aceitou a configuração (${r}). Confira o endereço, a loja e o terminal.`);
          configurada = chave;
        }
        const agora = new Date();
        const data = `${agora.getFullYear()}${doisDigitos(agora.getMonth() + 1)}${doisDigitos(agora.getDate())}`;
        const hora = `${doisDigitos(agora.getHours())}${doisDigitos(agora.getMinutes())}${doisDigitos(agora.getSeconds())}`;
        const cupom = pedido.referencia.replace(/[^0-9A-Za-z]/g, "").slice(-20);
        const r0 = dll.inicia(funcaoSitef(pedido), pedido.valor != null ? valorSitef(pedido.valor) : "", cupom, data, hora, "CAIXA", "{TipoTratamento=4}");
        if (r0 !== SITEF_RET.CONTINUA) return { aprovada: false, mensagem: `O SiTef não iniciou a transação (${r0}).`, precisaConfirmar: false };
        const campos = new Map<number, string[]>();
        let titulo = "";
        let resposta = "";
        let continua: 0 | 1 | -1 = 0;
        for (;;) {
          const passo = dll.continua(resposta, continua);
          resposta = "";
          continua = 0;
          if (passo.ret !== SITEF_RET.CONTINUA) {
            io.log(`clisitef: retorno ${passo.ret}`);
            return { ...resultadoSitef(campos, passo.ret), confirmacao: { cupom, data, hora } };
          }
          const a = acaoSitef(passo.comando, passo.tipoCampo, passo.min, passo.max, passo.buffer, titulo);
          switch (a.tipo) {
            case "guardar":
              campos.set(a.campo, [...(campos.get(a.campo) ?? []), passo.buffer]);
              break;
            case "mensagem":
            case "aguardar_tecla":
              io.mostrar(a.texto);
              break;
            case "titulo":
              titulo = a.texto;
              break;
            case "qrcode":
              io.qrcode(a.texto);
              break;
            case "checar_cancelamento":
              if (io.cancelou()) continua = -1;
              break;
            case "perguntar": {
              const r = await io.perguntar(a.pergunta);
              if (r === null || io.cancelou()) continua = -1;
              else resposta = respostaSitef(a.pergunta, r);
              break;
            }
            default:
              break;
          }
        }
      },
      async finalizar(conf, ok) {
        dll ??= await carregar(p);
        dll.finaliza(ok ? 1 : 0, conf?.cupom ?? "", conf?.data ?? "", conf?.hora ?? "", "");
      },
      async pendencias() {
        return [];
      },
    };
    return motor;
  };
}
