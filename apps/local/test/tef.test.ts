import { escreverGetData, LAYOUT_GETDATA, PWCNF, PWDAT, PWINFO, PWRET, SITEF_CAMPO, type PerguntaTef } from "@caixai/core";
import type { IoTef } from "@caixai/api";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { criarFabricaClisitef, type PassoSitef, type SitefBinding } from "../src/tef/clisitef.js";
import { criarFabricaPgweb, type PgwebBinding } from "../src/tef/pgweb.js";
import { criarFabricaTefDial, gerenciadorTefDialSimulado } from "../src/tef/tefDial.js";

/** IO de teste: responde as perguntas pela lista e guarda as mensagens. */
function io(respostas: (string | null)[] = []) {
  const msgs: string[] = [];
  const perguntas: Omit<PerguntaTef, "id">[] = [];
  const qrs: string[] = [];
  let cancelar = false;
  const x: IoTef & { msgs: string[]; perguntas: typeof perguntas; qrs: string[]; cancelar: () => void } = {
    msgs,
    perguntas,
    qrs,
    cancelar: () => (cancelar = true),
    mostrar: (t) => void msgs.push(t),
    qrcode: (t) => void qrs.push(t),
    cancelou: () => cancelar,
    log: () => undefined,
    perguntar: async (p) => (perguntas.push(p), respostas.shift() ?? null),
  };
  return x;
}

const PARAM = { provedor: "x", ambiente: "homologacao" as const, segredos: {} };

describe("TEF discado (troca de arquivos) com gerenciador simulado", () => {
  const base = mkdtempSync(join(tmpdir(), "caixai-tefdial-"));
  const pastas = { req: join(base, "REQ"), resp: join(base, "RESP") };
  const motor = criarFabricaTefDial({ esperaStsMs: 2000, intervaloMs: 10 })({ ...PARAM, parametros: { pasta_req: pastas.req, pasta_resp: pastas.resp } });

  it("gerenciador fechado: avisa sem travar", async () => {
    const m = criarFabricaTefDial({ esperaStsMs: 150, intervaloMs: 10 })({ ...PARAM, parametros: { pasta_req: join(base, "X"), pasta_resp: join(base, "Y") } });
    const r = await m.iniciar({ operacao: "venda", valor: 1000, forma: "credito", referencia: "a1" }, io());
    expect(r).toMatchObject({ aprovada: false, mensagem: "O gerenciador do TEF não está aberto neste computador." });
  });

  it("venda aprovada com comprovantes; confirmar manda CNF com a finalização; negada não pede confirmação", async () => {
    const gp = gerenciadorTefDialSimulado(pastas);
    try {
      const i = io();
      const r = await motor.iniciar({ operacao: "venda", valor: 2590, forma: "credito", referencia: "venda-1" }, i);
      expect(r).toMatchObject({ aprovada: true, forma: "credito", bandeira: "VISA", rede: "GP SIMULADO", precisaConfirmar: true, comprovanteCliente: "GP SIMULADO - VIA CLIENTE" });
      expect(i.msgs).toContain("Siga as instruções na tela do TEF.");
      await motor.finalizar(r.confirmacao ?? null, true, "outro");
      const cnf = gp.recebidos.find((x) => x.comando === "CNF")!;
      expect(cnf.campos.get("027-000")).toBe(r.confirmacao!.finalizacao);
      expect(cnf.campos.get("012-000")).toBe(r.nsu);
      const neg = await motor.iniciar({ operacao: "venda", valor: 100001, forma: "credito", referencia: "venda-2" }, io());
      expect(neg).toMatchObject({ aprovada: false, mensagem: "TRANSACAO NEGADA", precisaConfirmar: false });
      // desfazer manda NCN
      const r3 = await motor.iniciar({ operacao: "venda", valor: 500, forma: "debito", referencia: "venda-3" }, io());
      await motor.finalizar(r3.confirmacao ?? null, false, "nota");
      expect(gp.recebidos.some((x) => x.comando === "NCN")).toBe(true);
    } finally {
      gp.parar();
    }
  });
});

/** PGWebLib falsa: segue o fluxo da DLL (MOREDATA com menu e pinpad, pendência, confirmação). */
function dllFalsa(o: { pendenciaNaPrimeira?: boolean; negar?: boolean } = {}) {
  const chamadas: string[] = [];
  const params = new Map<number, string>();
  let passo = 0;
  let pendente = !!o.pendenciaNaPrimeira;
  const b: PgwebBinding = {
    init: (p) => (chamadas.push(`init ${p}`), PWRET.OK),
    setEnvironment: () => PWRET.OK,
    newTransac: (op) => (chamadas.push(`new ${op}`), (passo = 0), params.clear(), PWRET.OK),
    addParam: (i, v) => (params.set(i, v), PWRET.OK),
    execTransac: (buf) => {
      if (pendente) return { ret: PWRET.FROMHOSTPENDTRN, n: 0 };
      passo++;
      if (passo === 1) {
        escreverGetData(buf, 0, { wIdentificador: PWINFO.CARDTYPE, bTipoDeDado: PWDAT.MENU, szPrompt: "TIPO DE CARTAO", bNumOpcoesMenu: 2, vszTextoMenu: ["CREDITO", "DEBITO"], vszValorMenu: ["1", "2"] });
        return { ret: PWRET.MOREDATA, n: 1 };
      }
      if (passo === 2) {
        escreverGetData(buf, 0, { wIdentificador: 0, bTipoDeDado: PWDAT.CARDINF, ulTipoEntradaCartao: 2 });
        return { ret: PWRET.MOREDATA, n: 1 };
      }
      return { ret: o.negar ? -2491 : PWRET.OK, n: 0 };
    },
    getResult: (i) => {
      const r: Record<number, string> = { [PWINFO.RESULTMSG]: o.negar ? "OPERACAO CANCELADA" : "TRANSACAO APROVADA", [PWINFO.CNFREQ]: "1", [PWINFO.REQNUM]: "77", [PWINFO.AUTLOCREF]: "123456", [PWINFO.AUTEXTREF]: "999", [PWINFO.AUTHSYST]: "C6 PAY", [PWINFO.CARDTYPE]: params.get(PWINFO.CARDTYPE) ?? "1", [PWINFO.TOTAMNT]: params.get(PWINFO.TOTAMNT) ?? "0", [PWINFO.PNDREQNUM]: "66", [PWINFO.PNDAUTHSYST]: "C6 PAY" };
      return r[i] ?? null;
    },
    confirmation: (st, reqnum) => {
      chamadas.push(`cnf ${st.toString(16)} ${reqnum}`);
      if (pendente) pendente = false;
      return PWRET.OK;
    },
    pinpad: (funcao, _i, mostrar) => (chamadas.push(`pinpad ${funcao}`), mostrar("INSIRA OU PASSE\rO CARTAO"), PWRET.OK),
    abort: () => (chamadas.push("abort"), PWRET.OK),
  };
  return { b, chamadas, params };
}

describe("PayGo pela DLL (PGWebLib falsa)", () => {
  const app = { nome: "Caixai", versao: "1", empresa: "Rangel Tech" };

  it("menu do tipo de cartão, pinpad e aprovação; confirma com CNF_AUTO e os dados da transação", async () => {
    const d = dllFalsa();
    const motor = criarFabricaPgweb(() => d.b, app)({ ...PARAM, parametros: { ponto_captura: "12345", cnpj: "65505647000110" } });
    const i = io(["1"]); // DEBITO (índice 1 → valor "2")
    const r = await motor.iniciar({ operacao: "venda", valor: 2590, forma: "qualquer", referencia: "venda-1" }, i);
    expect(i.perguntas[0]).toMatchObject({ tipo: "menu", texto: "TIPO DE CARTAO" });
    expect(d.params.get(PWINFO.CARDTYPE)).toBe("2");
    expect(d.params.get(PWINFO.POSID)).toBe("12345");
    expect(d.chamadas).toContain("pinpad GetCard");
    expect(i.msgs).toContain("INSIRA OU PASSE\nO CARTAO");
    expect(r).toMatchObject({ aprovada: true, forma: "debito", precisaConfirmar: true, rede: "C6 PAY" });
    await motor.finalizar(r.confirmacao ?? null, true, "outro");
    expect(d.chamadas).toContain(`cnf ${PWCNF.CNF_AUTO.toString(16)} 77`);
    await motor.finalizar(r.confirmacao ?? null, false, "nota");
    expect(d.chamadas).toContain(`cnf ${PWCNF.REV_FISC_AUT.toString(16)} 77`);
  });

  it("transação pendente (queda de energia): desfaz com REV_PWR_AUT e segue", async () => {
    const d = dllFalsa({ pendenciaNaPrimeira: true });
    const motor = criarFabricaPgweb(() => d.b, app)({ ...PARAM, parametros: {} });
    const r = await motor.iniciar({ operacao: "venda", valor: 1000, forma: "credito", referencia: "v" }, io(["0"]));
    expect(d.chamadas).toContain(`cnf ${PWCNF.REV_PWR_AUT.toString(16)} 66`);
    expect(r.aprovada).toBe(true);
  });

  it("operador desiste na pergunta: aborta no pinpad", async () => {
    const d = dllFalsa();
    const motor = criarFabricaPgweb(() => d.b, app)({ ...PARAM, parametros: {} });
    const r = await motor.iniciar({ operacao: "venda", valor: 1000, forma: "qualquer", referencia: "v" }, io([null]));
    expect(r).toMatchObject({ aprovada: false, mensagem: "OPERACAO CANCELADA" });
    expect(d.chamadas).toContain("abort");
  });
});

describe("SiTef (CliSiTef falsa)", () => {
  function sitef(passos: PassoSitef[]) {
    const respostas: { resposta: string; continua: number }[] = [];
    const fin: number[] = [];
    const b: SitefBinding = {
      configura: () => 0,
      inicia: () => 10000,
      continua: (resposta, continua) => (respostas.push({ resposta, continua }), passos.shift() ?? { ret: 0, comando: 0, tipoCampo: 0, min: 0, max: 0, buffer: "" }),
      finaliza: (c) => void fin.push(c),
    };
    return { b, respostas, fin };
  }
  const P = (comando: number, buffer = "", tipoCampo = 0): PassoSitef => ({ ret: 10000, comando, tipoCampo, min: 0, max: 0, buffer });

  it("título, menu, campos guardados e aprovação; finaliza confirmando", async () => {
    const s = sitef([P(4, "Forma de pagamento"), P(21, "1:A vista;2:Parcelado;"), P(1, "Insira o cartao"), P(0, "123456", SITEF_CAMPO.nsuSitef), P(0, "AUT99", SITEF_CAMPO.autorizacao), P(0, "0200", SITEF_CAMPO.modalidade), P(0, "VIA CLIENTE", SITEF_CAMPO.comprovanteCliente), { ret: 0, comando: 0, tipoCampo: 0, min: 0, max: 0, buffer: "" }]);
    const motor = criarFabricaClisitef(() => s.b)({ ...PARAM, parametros: { ip: "127.0.0.1", loja: "00000000", terminal: "SE000001" } });
    const i = io(["1"]);
    const r = await motor.iniciar({ operacao: "venda", valor: 1990, forma: "credito", referencia: "venda-9" }, i);
    expect(i.perguntas[0]).toMatchObject({ tipo: "menu", texto: "Forma de pagamento" });
    expect(s.respostas.some((x) => x.resposta === "1")).toBe(true);
    expect(i.msgs).toContain("Insira o cartao");
    expect(r).toMatchObject({ aprovada: true, forma: "credito", nsu: "123456", autorizacao: "AUT99", comprovanteCliente: "VIA CLIENTE", precisaConfirmar: true });
    await motor.finalizar(r.confirmacao ?? null, true, "outro");
    expect(s.fin).toEqual([1]);
  });

  it("operador cancela a pergunta: manda continua -1 e termina sem aprovar", async () => {
    const s = sitef([P(21, "1:A;2:B;"), { ret: -2, comando: 0, tipoCampo: 0, min: 0, max: 0, buffer: "" }]);
    const motor = criarFabricaClisitef(() => s.b)({ ...PARAM, parametros: {} });
    const r = await motor.iniciar({ operacao: "venda", valor: 100, forma: "debito", referencia: "v" }, io([null]));
    expect(s.respostas.at(-1)!.continua).toBe(-1);
    expect(r.aprovada).toBe(false);
  });
});
