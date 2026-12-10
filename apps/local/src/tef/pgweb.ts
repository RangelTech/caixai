/**
 * PayGo pela DLL (PGWebLib, spec 88 §2.3): o motor conversa com a biblioteca pela interface `PgwebBinding`. No app
 * instalado a ligação real é feita com `bun:ffi` numa thread só dela (a PGWebLib é single-thread e a PW_iExecTransac pode
 * demorar dezenas de segundos); nos testes, uma DLL falsa em JS segue o mesmo contrato e os valores do roteiro.
 * Fluxo: PW_iInit → PW_iNewTransac → PW_iAddParam → PW_iExecTransac (MOREDATA: capturar e repetir) → PW_iGetResult →
 * (depois da nota) PW_iConfirmation. Pendência (FROMHOSTPENDTRN): desfaz a pendente com REV_PWR_AUT e repete.
 */
import {
  acaoCaptura,
  CAMPOS_RESULTADO_PGWEB,
  lerGetData,
  LAYOUT_GETDATA,
  MOTIVO_PWCNF,
  operacaoPgweb,
  parametrosPgweb,
  PGWEB_MAX_PARAM,
  PWCNF,
  PWINFO,
  PWRET,
  respostaPgweb,
  resultadoPgweb,
  textoPgweb,
} from "@caixai/core";
import type { FabricaMotorTef, MotorTef, ParametrosTef } from "@caixai/api";

/** As funções da PGWebLib que o Gesthor usa (assinaturas simplificadas: texto em vez de char*, número em vez de Int16*). */
export interface PgwebBinding {
  init(pastaTrabalho: string): number;
  setEnvironment?(homologacao: boolean): number;
  newTransac(operacao: number): number;
  addParam(info: number, valor: string): number;
  /** Preenche `buf` com até `max` PW_GetData e devolve o retorno e quantos vieram. */
  execTransac(buf: Uint8Array, max: number): { ret: number; n: number };
  getResult(info: number): string | null;
  confirmation(status: number, reqnum: string, locref: string, extref: string, virtmerch: string, authsyst: string): number;
  /** Chama PW_iPPxxx(indice) e depois gira PW_iPPEventLoop até terminar; `aoMostrar` recebe o texto do pinpad. */
  pinpad(funcao: string, indice: number, aoMostrar: (t: string) => void, cancelou: () => boolean): number;
  abort(): number;
}

export function criarFabricaPgweb(carregar: (p: ParametrosTef) => PgwebBinding | Promise<PgwebBinding>, app: { nome: string; versao: string; empresa: string }): FabricaMotorTef {
  let dll: PgwebBinding | null = null;
  let iniciada = false;
  return (p) => {
    const motor: MotorTef = {
      async iniciar(pedido, io) {
        dll ??= await carregar(p);
        if (!iniciada) {
          const r = dll.init(p.parametros.pasta || "C:\\ProgramData\\PayGo\\PGWebLib");
          if (r !== PWRET.OK) throw new Error(`A biblioteca da PayGo não iniciou (${r}). Confira a instalação do TEF.`);
          dll.setEnvironment?.(p.ambiente !== "producao");
          iniciada = true;
        }
        const buf = new Uint8Array(LAYOUT_GETDATA.tamanho * PGWEB_MAX_PARAM);
        for (let tentativa = 0; tentativa < 2; tentativa++) {
          dll.newTransac(operacaoPgweb(pedido.operacao));
          for (const [info, valor] of parametrosPgweb(pedido, { ...app, cnpj: p.parametros.cnpj || null })) dll.addParam(info, valor);
          if (p.parametros.ponto_captura) dll.addParam(PWINFO.POSID, p.parametros.ponto_captura);
          for (;;) {
            const { ret, n } = dll.execTransac(buf, PGWEB_MAX_PARAM);
            if (ret === PWRET.MOREDATA) {
              for (let i = 0; i < n; i++) {
                const d = lerGetData(buf, i);
                const acao = acaoCaptura(d);
                if (acao.tipo === "mostrar") io.mostrar(acao.texto);
                else if (acao.tipo === "qrcode") io.qrcode(acao.texto);
                else if (acao.tipo === "pinpad") {
                  const r = dll.pinpad(acao.funcao, i, (t) => io.mostrar(textoPgweb(t)), () => io.cancelou());
                  if (r === PWRET.CANCEL || io.cancelou()) {
                    dll.abort();
                    return { aprovada: false, mensagem: "OPERACAO CANCELADA", precisaConfirmar: false };
                  }
                } else {
                  const resp = await io.perguntar(acao.pergunta);
                  if (resp === null || io.cancelou()) {
                    dll.abort();
                    return { aprovada: false, mensagem: "OPERACAO CANCELADA", precisaConfirmar: false };
                  }
                  dll.addParam(d.wIdentificador, respostaPgweb(acao, resp));
                }
              }
              continue;
            }
            if (ret === PWRET.FROMHOSTPENDTRN) {
              // transação anterior sem confirmação (queda de energia): desfaz e tenta de novo
              io.log("pgweb: pendência encontrada, desfazendo");
              io.mostrar("Resolvendo uma transação pendente…");
              const g = (k: keyof typeof PWINFO) => dll!.getResult(PWINFO[k]) ?? "";
              dll.confirmation(PWCNF.REV_PWR_AUT, g("PNDREQNUM"), g("PNDAUTLOCREF"), g("PNDAUTEXTREF"), g("PNDVIRTMERCH"), g("PNDAUTHSYST"));
              break;
            }
            const info: Partial<Record<keyof typeof PWINFO, string>> = {};
            for (const k of CAMPOS_RESULTADO_PGWEB) {
              const v = dll.getResult(PWINFO[k]);
              if (v != null && v !== "") info[k] = v;
            }
            io.log(`pgweb: retorno ${ret}`);
            return resultadoPgweb(info, ret);
          }
        }
        return { aprovada: false, mensagem: "Não deu para resolver a transação pendente. Tente de novo.", precisaConfirmar: false };
      },
      async finalizar(conf, ok, motivo) {
        dll ??= await carregar(p);
        const r = dll.confirmation(ok ? PWCNF.CNF_AUTO : MOTIVO_PWCNF[motivo], conf?.reqnum ?? "", conf?.locref ?? "", conf?.extref ?? "", conf?.virtmerch ?? "", conf?.authsyst ?? "");
        if (r !== PWRET.OK) throw new Error(`A PayGo recusou a ${ok ? "confirmação" : "desfeita"} (${r}).`);
      },
      async pendencias() {
        return [];
      },
    };
    return motor;
  };
}
