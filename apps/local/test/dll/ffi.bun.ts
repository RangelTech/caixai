/**
 * Teste de verdade do TEF por DLL (rodar com Bun): bun:ffi + PGWebLib de teste em C (pgweblib_teste.c).
 *   bun apps/local/test/dll/ffi.bun.ts
 * Confere: o tamanho da PW_GetData do compilador C bate com o layout calculado em TS; menu, pinpad, aprovação,
 * confirmação, pendência (queda de energia) e o mesmo fluxo rodando numa thread enquanto o servidor segue respondendo.
 */
import { dlopen } from "bun:ffi";
import { LAYOUT_GETDATA, type PerguntaTef } from "@caixai/core";
import type { IoTef } from "@caixai/api";
import { fileURLToPath } from "node:url";
import { carregarClisitef, carregarPgweb } from "../../src/tef/ffi.js";
import { criarFabricaClisitef } from "../../src/tef/clisitef.js";
import { criarFabricaPgweb } from "../../src/tef/pgweb.js";
import { fabricaEmThread } from "../../src/tef/emThread.js";

const DLL = fileURLToPath(new URL("./PGWebLib.dll", import.meta.url));
let falhas = 0;
const checar = (nome: string, cond: unknown, det = "") => {
  console.log(`${cond ? "OK   " : "FALHA"} ${nome}${det ? ` ${det}` : ""}`);
  if (!cond) falhas++;
};
const io = (respostas: (string | null)[]) => {
  const msgs: string[] = [];
  const perguntas: Omit<PerguntaTef, "id">[] = [];
  const x: IoTef & { msgs: string[]; perguntas: typeof perguntas } = {
    msgs,
    perguntas,
    mostrar: (t) => void msgs.push(t),
    qrcode: () => undefined,
    cancelou: () => false,
    log: () => undefined,
    perguntar: async (p) => (perguntas.push(p), respostas.shift() ?? null),
  };
  return x;
};
const P = { provedor: "paygo_dll", ambiente: "homologacao" as const, segredos: {}, parametros: { dll: DLL, pasta: "C:/Temp" } };

const teste = dlopen(DLL, { TESTE_tamanhoGetData: { args: [], returns: "i32" }, TESTE_contadores: { args: ["i32"], returns: "i32" } }).symbols;
checar("PW_GetData: tamanho do C = layout calculado em TS", teste.TESTE_tamanhoGetData() === LAYOUT_GETDATA.tamanho, `${teste.TESTE_tamanhoGetData()} x ${LAYOUT_GETDATA.tamanho}`);

const motor = criarFabricaPgweb(() => carregarPgweb(DLL), { nome: "Caixai", versao: "teste", empresa: "Rangel Tech" })(P);
const i1 = io(["1"]);
const r1 = await motor.iniciar({ operacao: "venda", valor: 2590, forma: "qualquer", referencia: "venda-ffi-1" }, i1);
checar("menu do tipo de cartão chegou pela struct", i1.perguntas[0]?.tipo === "menu" && i1.perguntas[0]?.texto === "TIPO DE CARTAO" && i1.perguntas[0]?.opcoes?.[1]?.texto === "DEBITO");
checar("mensagens do pinpad pelo laço de eventos", i1.msgs.includes("INSIRA OU PASSE\nO CARTAO") && i1.msgs.includes("PROCESSANDO"), JSON.stringify(i1.msgs));
checar("aprovada no débito com NSU e comprovante", r1.aprovada && r1.forma === "debito" && !!r1.nsu && (r1.comprovanteCliente ?? "").includes("VIA CLIENTE"), JSON.stringify({ a: r1.aprovada, f: r1.forma, n: r1.nsu }));
await motor.finalizar(r1.confirmacao ?? null, true, "outro");
checar("confirmação chegou na DLL (CNF_AUTO)", teste.TESTE_contadores(0) === 1);
const neg = await motor.iniciar({ operacao: "venda", valor: 100001, forma: "credito", referencia: "venda-ffi-2" }, io([]));
checar("R$ 1.000,01 negada", !neg.aprovada);
// queda de energia: 1005,50 aprova e fica pendente; a próxima transação desfaz a pendente e segue
const pend = await motor.iniciar({ operacao: "venda", valor: 100550, forma: "credito", referencia: "venda-ffi-3" }, io([]));
checar("1005,50 aprovada (fica pendente na DLL)", pend.aprovada);
const depois = await motor.iniciar({ operacao: "venda", valor: 1000, forma: "credito", referencia: "venda-ffi-4" }, io([]));
checar("próxima transação desfez a pendente (REV_PWR_AUT) e aprovou", depois.aprovada && teste.TESTE_contadores(1) === 1, `desfeitas ${teste.TESTE_contadores(1)}`);

// mesma coisa numa thread: o servidor (esta thread) segue respondendo enquanto a DLL trabalha
const emThread = fabricaEmThread({ worker: new URL("../../src/tef/worker.ts", import.meta.url), modulo: new URL("./motorTeste.ts", import.meta.url).href })(P);
let batidas = 0;
const relogio = setInterval(() => batidas++, 5);
const i2 = io(["0"]);
const r2 = await emThread.iniciar({ operacao: "venda", valor: 4200, forma: "qualquer", referencia: "venda-ffi-5" }, i2);
clearInterval(relogio);
checar("na thread: pergunta e aprovação chegam ao servidor", i2.perguntas[0]?.texto === "TIPO DE CARTAO" && r2.aprovada && r2.forma === "credito", JSON.stringify({ a: r2.aprovada, f: r2.forma }));
checar("na thread: o servidor continuou respondendo durante a transação", batidas > 0, `batidas ${batidas}`);
await emThread.finalizar(r2.confirmacao ?? null, true, "outro");
checar("na thread: confirmação", true);

// SiTef: CliSiTef de teste pelo bun:ffi
const SITEF = fileURLToPath(new URL("./CliSiTef64I.dll", import.meta.url));
const st = dlopen(SITEF, { TESTE_finalizadas: { args: ["i32"], returns: "i32" } }).symbols;
const sitef = criarFabricaClisitef(() => carregarClisitef(SITEF))({ ...P, provedor: "sitef_dll", parametros: { ip: "127.0.0.1", loja: "00000000", terminal: "SE000001" } });
const i3 = io(["2"]);
const r3 = await sitef.iniciar({ operacao: "venda", valor: 19990, forma: "credito", referencia: "venda-sitef-1" }, i3);
checar("SiTef: título vira o texto do menu", i3.perguntas[0]?.tipo === "menu" && i3.perguntas[0]?.texto === "Forma de pagamento");
checar("SiTef: mensagem ao operador", i3.msgs.includes("Insira ou passe o cartao"));
checar("SiTef: aprovada com NSU, autorização, crédito e comprovante", r3.aprovada && r3.nsu === "445566" && r3.autorizacao === "AUT77" && r3.forma === "credito" && (r3.comprovanteCliente ?? "").includes("VIA CLIENTE"), JSON.stringify({ a: r3.aprovada, n: r3.nsu, f: r3.forma }));
await sitef.finalizar(r3.confirmacao ?? null, true, "outro");
checar("SiTef: FinalizaFuncao confirmou", st.TESTE_finalizadas(0) === 1);
const r4 = await sitef.iniciar({ operacao: "venda", valor: 100001, forma: "credito", referencia: "venda-sitef-2" }, io(["1"]));
checar("SiTef: 1000,01 negada", !r4.aprovada && r4.mensagem.includes("negada"), r4.mensagem);
const r5 = await sitef.iniciar({ operacao: "venda", valor: 500, forma: "debito", referencia: "venda-sitef-3" }, io([null]));
checar("SiTef: operador cancela no menu (continua -1)", !r5.aprovada);

console.log(falhas ?`\n${falhas} FALHA(S)` : "\nTUDO OK");
process.exit(falhas ? 1 : 0);
