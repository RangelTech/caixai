/**
 * Catraca (spec 75 §2.2), no servidor local do caixa instalado (alcança a rede da loja e funciona sem internet).
 *
 * Dois modos:
 * - lista: a lista de quem pode passar fica DENTRO da catraca (Control iD, Topdata). Se o computador cair, ela segue
 *   sozinha com a última lista. O servidor local reenvia a cada mudança e a cada 5 minutos.
 * - online: a catraca pergunta a cada identificação e o servidor local responde (Henry 7x, Toletus LiteNet2). O servidor
 *   local roda na loja, sem depender da internet.
 *
 * Bases públicas: API Control iD (.fcgi, hass_controlid), topdata-inner (MIT, firmware 6.12), catraca-henry-7x (Go),
 * manual oficial Toletus LiteNet2 (porta 7878, pacote de 20 bytes).
 */
import { connect, type Socket } from "node:net";

export interface Liberado {
  /** CPF (só dígitos) ou matrícula: o que a pessoa digita ou o que vai no cartão. */
  documento: string;
  nome: string;
  /** Número do cartão/chaveiro, se usa. */
  cartao?: string | null;
}

export interface Passagem {
  identificador: string;
  momento: number;
  liberado: boolean;
}

type Busca = typeof fetch;

// ---------------- Control iD (HTTP .fcgi) ----------------

export function controlId(o: { endereco: string; usuario: string; senha: string }, buscar: Busca = fetch) {
  const base = o.endereco.startsWith("http") ? o.endereco.replace(/\/$/, "") : `http://${o.endereco}`;
  let sessao: string | null = null;
  async function post<T>(fcgi: string, corpo: unknown, tentou = false): Promise<T> {
    if (!sessao && fcgi !== "login.fcgi") await login();
    const r = await buscar(`${base}/${fcgi}${fcgi === "login.fcgi" ? "" : `?session=${sessao}`}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });
    if ((r.status === 401 || r.status === 403) && !tentou && fcgi !== "login.fcgi") {
      sessao = null;
      return post(fcgi, corpo, true);
    }
    if (!r.ok) throw new Error(`Control iD ${fcgi}: HTTP ${r.status}`);
    const t = await r.text();
    return (t ? JSON.parse(t) : {}) as T;
  }
  async function login() {
    const r = await post<{ session?: string }>("login.fcgi", { login: o.usuario, password: o.senha });
    if (!r.session) throw new Error("Control iD recusou o login (confira usuário e senha da catraca).");
    sessao = r.session;
  }
  return {
    async testar() {
      await login();
      return "Control iD respondeu.";
    },
    /** Deixa na catraca só quem está em dia: cria quem falta, remove quem saiu (só usuários com matrícula de 11 dígitos, os nossos). */
    async enviarLista(lista: Liberado[]) {
      const r = await post<{ users?: { id: number; registration: string; name: string }[] }>("load_objects.fcgi", { object: "users" });
      const naCatraca = r.users ?? [];
      const quero = new Map(lista.map((l) => [l.documento, l]));
      const sair = naCatraca.filter((u) => /^\d{11}$/.test(u.registration) && !quero.has(u.registration));
      const entrar = lista.filter((l) => !naCatraca.some((u) => u.registration === l.documento));
      if (sair.length) await post("destroy_objects.fcgi", { object: "users", where: { users: { id: sair.map((u) => u.id) } } });
      if (entrar.length) {
        const criados = await post<{ ids?: number[] }>("create_objects.fcgi", { object: "users", values: entrar.map((l) => ({ registration: l.documento, name: l.nome.slice(0, 60), password: "" })) });
        const comCartao = entrar.map((l, i) => ({ l, id: criados.ids?.[i] })).filter((x) => x.l.cartao && x.id != null);
        if (comCartao.length) await post("create_objects.fcgi", { object: "cards", values: comCartao.map((x) => ({ value: Number(x.l.cartao), user_id: x.id })) });
      }
      return { entraram: entrar.length, sairam: sair.length, total: lista.length };
    },
    async lerPassagens(desde: number): Promise<Passagem[]> {
      const r = await post<{ access_logs?: { time: number; user_id: number; event: number }[]; users?: { id: number; registration: string }[] }>("load_objects.fcgi", { object: "access_logs", where: { access_logs: { time: { ">": Math.floor(desde / 1000) } } } });
      const us = await post<{ users?: { id: number; registration: string }[] }>("load_objects.fcgi", { object: "users" });
      // event 7 = acesso concedido; 6 = negado (API Control iD)
      return (r.access_logs ?? []).map((l) => ({ identificador: us.users?.find((u) => u.id === l.user_id)?.registration ?? String(l.user_id), momento: l.time * 1000, liberado: l.event === 7 }));
    },
    async liberar() {
      await post("execute_actions.fcgi", { actions: [{ action: "catra", parameters: "allow=clockwise" }] });
    },
  };
}

// ---------------- Topdata Inner (HTTP porta 80) ----------------

/** Cifra do /logme da Topdata (a mesma do JavaScript do equipamento). */
export function topdataCifrar(texto: string): string {
  let n = 3535;
  let s = "";
  for (const ch of Buffer.from(texto, "latin1")) {
    s += (ch ^ Math.floor(n / 256) ^ n % 256).toString(16).toUpperCase().padStart(2, "0");
    n = (19436 * n) % 43117;
  }
  return s;
}

export const topdataBearer = (usuario: string, senha: string) => Buffer.from(`${topdataCifrar(usuario)}:${topdataCifrar(senha)}`, "ascii").toString("base64");

export function topdata(o: { endereco: string; usuario: string; senha: string }, buscar: Busca = fetch) {
  const base = o.endereco.startsWith("http") ? o.endereco.replace(/\/$/, "") : `http://${o.endereco}`;
  const auth = { authorization: `Bearer ${topdataBearer(o.usuario, o.senha)}` };
  const LIBERADO = 101;
  const ident = (l: Liberado) => String(Number((l.cartao || l.documento).replace(/\D/g, "").slice(-16)));
  async function req(metodo: string, caminho: string, corpo?: unknown) {
    const r = await buscar(`${base}/${caminho}`, { method: metodo, headers: { ...auth, ...(corpo ? { "content-type": "application/json" } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
    if (r.status === 401) throw new Error("Topdata recusou o login (confira usuário e senha da catraca).");
    return r;
  }
  return {
    async testar() {
      const r = await buscar(`${base}/logme`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ usuario: topdataCifrar(o.usuario), senha: topdataCifrar(o.senha) }) });
      if (!r.ok) throw new Error(`Topdata: HTTP ${r.status}`);
      return "Topdata respondeu.";
    },
    /** A Topdata não tem "substituir": exclui o par e inclui de novo (liberado sempre = horário 101). `antes` = o que foi enviado da última vez. */
    async enviarLista(lista: Liberado[], antes: readonly string[] = []) {
      const agora = new Set(lista.map(ident));
      let sairam = 0;
      for (const id of antes.filter((x) => !agora.has(x))) {
        await req("DELETE", `listaacessoexcluiregistro?identificador=${id}`);
        sairam++;
      }
      let entraram = 0;
      for (const id of [...agora].filter((x) => !antes.includes(x))) {
        await req("DELETE", `listaacessoexcluihorario?identificador=${id}&horario=${LIBERADO}`);
        const r = await req("POST", "listaacessoincluiregistro", { identificador: id, horario: LIBERADO });
        if (r.ok) entraram++;
      }
      return { entraram, sairam, total: agora.size, enviados: [...agora] };
    },
  };
}

// ---------------- Henry 7x / Primme (TCP, modo online) ----------------

const STX = 0x02;
const ETX = 0x03;

/** Quadro Henry: STX | tamanho | 0x00 | "índice+payload" | checksum XOR | ETX. */
export function henryQuadro(indice: string, payload: string): Buffer {
  const dados = Buffer.from(`${indice}+${payload}`, "latin1");
  const inner = Buffer.concat([Buffer.from([dados.length & 0xff, 0x00]), dados]);
  let cs = 0;
  for (const b of inner) cs ^= b;
  return Buffer.concat([Buffer.from([STX]), inner, Buffer.from([cs, ETX])]);
}

/** Separa os quadros do fluxo TCP; devolve o que sobrou incompleto. */
export function henryQuadros(fluxo: Buffer): { quadros: { indice: string; comando: string; versao: string; dados: string; cartao: string }[]; resto: Buffer } {
  const quadros = [];
  let i = 0;
  for (;;) {
    const ini = fluxo.indexOf(STX, i);
    if (ini < 0) return { quadros, resto: Buffer.alloc(0) };
    const fim = fluxo.indexOf(ETX, ini + 1);
    if (fim < 0) return { quadros, resto: fluxo.subarray(ini) };
    const q = fluxo.subarray(ini, fim + 1);
    if (q.length > 7) {
      const indice = q.subarray(3, 5).toString("latin1");
      const [comando = "", versao = "", ...resto] = q.subarray(5, q.length - 2).toString("latin1").replace(/^\+/, "").split("+");
      const dados = resto.join("+");
      // REON da catraca: "0]<cartão>]<data>]..." (o 1º campo curto é o tipo); alguns firmwares mandam o cartão primeiro
      const campos = dados.split("]");
      const cartao = (campos[0] ?? "").length <= 2 && campos[1] ? campos[1] : (campos[0] ?? "");
      quadros.push({ indice, comando, versao, dados, cartao });
    }
    i = fim + 1;
  }
}

export const henryLiberar = (indice: string, msg: string) => henryQuadro(indice, `REON+00+6]5]${msg.slice(0, 32)}]2`);
export const henryNegar = (indice: string, msg: string) => henryQuadro(indice, `REON+00+30]5]${msg.slice(0, 32)}]1`);

/** Conecta na Henry e responde cada identificação (REON) com a decisão do servidor local. Reconecta sozinho. */
export function henryOnline(o: { ip: string; porta?: number }, decidir: (id: string) => Promise<{ liberado: boolean; mensagem: string }>, aoPassar?: (p: Passagem) => void) {
  let parar = false;
  let sock: Socket | null = null;
  const ciclo = () => {
    if (parar) return;
    let resto: Buffer = Buffer.alloc(0);
    sock = connect(o.porta ?? 3000, o.ip);
    sock.setKeepAlive(true, 20_000);
    sock.on("data", async (b) => {
      const r = henryQuadros(Buffer.concat([resto, b]));
      resto = r.resto;
      for (const q of r.quadros) {
        if (q.comando !== "REON" || !q.cartao) continue;
        const d = await decidir(q.cartao).catch(() => ({ liberado: false, mensagem: "ERRO" }));
        sock?.write(d.liberado ? henryLiberar(q.indice, d.mensagem) : henryNegar(q.indice, d.mensagem));
        aoPassar?.({ identificador: q.cartao, momento: Date.now(), liberado: d.liberado });
      }
    });
    sock.on("error", () => 0);
    sock.on("close", () => !parar && setTimeout(ciclo, 5000));
  };
  ciclo();
  return { parar: () => ((parar = true), sock?.destroy()) };
}

// ---------------- Toletus LiteNet2 (TCP 7878, pacote de 20 bytes) ----------------

/** Pacote Toletus: 83 | comando (2 bytes, little-endian) | 16 bytes de dados | 195. */
export function toletusPacote(comando: number, dados: string | Buffer = ""): Buffer {
  const p = Buffer.alloc(20);
  p[0] = 83;
  p.writeUInt16LE(comando, 1);
  (typeof dados === "string" ? Buffer.from(dados.slice(0, 16), "ascii") : dados.subarray(0, 16)).copy(p, 3);
  p[19] = 195;
  return p;
}

export const TOLETUS = { liberaEntrada: 0x0001, liberaSaida: 0x0002, mensagem: 0x0004, idRfid: 0x0301, idCodigoBarras: 0x0302, idTeclado: 0x0303, passagem: 0x0304 } as const;

export function toletusLer(p: Buffer): { comando: number; texto: string } | null {
  if (p.length !== 20 || p[0] !== 83 || p[19] !== 195) return null;
  return { comando: p.readUInt16LE(1), texto: p.subarray(3, 19).toString("ascii").replace(/\0+$/, "").trim() };
}

/** Conecta na Toletus e responde cada identificação (cartão, código de barras, teclado) com liberar ou a mensagem. */
export function toletusOnline(o: { ip: string; porta?: number }, decidir: (id: string) => Promise<{ liberado: boolean; mensagem: string }>, aoPassar?: (p: Passagem) => void) {
  let parar = false;
  let sock: Socket | null = null;
  const ciclo = () => {
    if (parar) return;
    let resto: Buffer = Buffer.alloc(0);
    sock = connect(o.porta ?? 7878, o.ip);
    sock.on("data", async (b) => {
      resto = Buffer.concat([resto, b]);
      while (resto.length >= 20) {
        const ini = resto.indexOf(83);
        if (ini < 0) {
          resto = Buffer.alloc(0);
          break;
        }
        if (resto.length - ini < 20) {
          resto = resto.subarray(ini);
          break;
        }
        const p = toletusLer(resto.subarray(ini, ini + 20));
        resto = resto.subarray(ini + (p ? 20 : 1));
        if (!p || ![TOLETUS.idRfid, TOLETUS.idCodigoBarras, TOLETUS.idTeclado].includes(p.comando as 0x0301)) continue;
        const d = await decidir(p.texto).catch(() => ({ liberado: false, mensagem: "ERRO" }));
        sock?.write(toletusPacote(d.liberado ? TOLETUS.liberaEntrada : TOLETUS.mensagem, d.mensagem.padEnd(16).slice(0, 16)));
        aoPassar?.({ identificador: p.texto, momento: Date.now(), liberado: d.liberado });
      }
    });
    sock.on("error", () => 0);
    sock.on("close", () => !parar && setTimeout(ciclo, 5000));
  };
  ciclo();
  return { parar: () => ((parar = true), sock?.destroy()) };
}

export const FABRICANTES_CATRACA = {
  controlid: { nome: "Control iD (iDBlock, iDFlex, iDAccess)", modo: "lista", porta: 80 },
  topdata: { nome: "Topdata Inner (FIT, Acesso)", modo: "lista", porta: 80 },
  henry: { nome: "Henry 7x / Primme", modo: "online", porta: 3000 },
  toletus: { nome: "Toletus LiteNet2", modo: "online", porta: 7878 },
} as const;
export type FabricanteCatraca = keyof typeof FABRICANTES_CATRACA;
