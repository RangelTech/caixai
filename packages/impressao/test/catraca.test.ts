import { createServer, type Server, type Socket } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { controlId, henryLiberar, henryOnline, henryQuadro, henryQuadros, topdata, topdataBearer, topdataCifrar, toletusLer, toletusOnline, toletusPacote, TOLETUS } from "../src/catraca.js";

const servidores: Server[] = [];
afterAll(() => servidores.forEach((s) => s.close()));
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DECIDIR = async (id: string) => (id === "12345678901" || id === "998877" ? { liberado: true, mensagem: "BEM-VINDO" } : { liberado: false, mensagem: "PROCURE A RECEPCAO" });

describe("Topdata Inner", () => {
  it("cifra do login igual à do equipamento (conferida com a biblioteca de referência)", () => {
    expect(topdataCifrar("admin")).toBe("A3BAD59A8C");
    expect(topdataCifrar("123456")).toBe("F3EC8BC7D74A");
    expect(topdataBearer("admin", "123456")).toBe("QTNCQUQ1OUE4QzpGM0VDOEJDN0Q3NEE=");
  });
  it("envia a lista: inclui quem entrou (horário 101 = liberado sempre) e exclui quem saiu", async () => {
    const chamadas: string[] = [];
    const f = (async (u: string | URL, i?: RequestInit) => (chamadas.push(`${i?.method} ${String(u).replace("http://10.0.0.9/", "")} ${i?.body ?? ""}`), new Response("{}", { status: 200 }))) as typeof fetch;
    const r = await topdata({ endereco: "10.0.0.9", usuario: "admin", senha: "123456" }, f).enviarLista([{ documento: "12345678901", nome: "Ana" }, { documento: "1", nome: "Bia", cartao: "998877" }], ["555"]);
    expect(r).toMatchObject({ entraram: 2, sairam: 1, total: 2 });
    expect(chamadas[0]).toBe("DELETE listaacessoexcluiregistro?identificador=555 ");
    expect(chamadas).toContain('POST listaacessoincluiregistro {"identificador":"12345678901","horario":101}');
    expect(chamadas).toContain('POST listaacessoincluiregistro {"identificador":"998877","horario":101}');
  });
});

describe("Control iD", () => {
  it("login, cria quem falta (com cartão) e remove quem saiu", async () => {
    const corpos: { fcgi: string; corpo: Record<string, unknown> }[] = [];
    const f = (async (u: string | URL, i?: RequestInit) => {
      const fcgi = String(u).split("/").pop()!.split("?")[0]!;
      const corpo = JSON.parse(String(i?.body ?? "{}"));
      corpos.push({ fcgi, corpo });
      if (fcgi === "login.fcgi") return Response.json({ session: "S1" });
      if (fcgi === "load_objects.fcgi") return Response.json({ users: [{ id: 1, registration: "11111111111", name: "Saiu" }, { id: 2, registration: "12345678901", name: "Ana" }, { id: 3, registration: "admin", name: "Gerente" }] });
      if (fcgi === "create_objects.fcgi") return Response.json({ ids: [10] });
      return Response.json({});
    }) as typeof fetch;
    const r = await controlId({ endereco: "192.168.0.50", usuario: "admin", senha: "admin" }, f).enviarLista([{ documento: "12345678901", nome: "Ana" }, { documento: "22222222222", nome: "Bia", cartao: "4455" }]);
    expect(r).toEqual({ entraram: 1, sairam: 1, total: 2 });
    expect(corpos.find((c) => c.fcgi === "destroy_objects.fcgi")!.corpo).toEqual({ object: "users", where: { users: { id: [1] } } }); // o gerente (matrícula "admin") fica
    expect(corpos.filter((c) => c.fcgi === "create_objects.fcgi").map((c) => c.corpo.object)).toEqual(["users", "cards"]);
  });
});

describe("Henry 7x (TCP)", () => {
  it("quadro com checksum e leitura do REON", () => {
    const q = henryQuadro("01", "REON+000+0]12345678901]02/12/2026 10:00:00]1]0]");
    expect(q[0]).toBe(0x02);
    expect(q.at(-1)).toBe(0x03);
    const r = henryQuadros(Buffer.concat([q, q.subarray(0, 5)]));
    expect(r.quadros[0]).toMatchObject({ indice: "01", comando: "REON", cartao: "12345678901" });
    expect(r.resto.length).toBe(5);
  });
  it("modo online: a catraca pergunta, o servidor local libera ou nega", async () => {
    const recebidos: Buffer[] = [];
    let conexao: Socket | null = null;
    const srv = createServer((s) => {
      conexao = s;
      s.on("data", (b) => recebidos.push(b));
    });
    servidores.push(srv);
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    const porta = (srv.address() as { port: number }).port;
    const passagens: string[] = [];
    const h = henryOnline({ ip: "127.0.0.1", porta }, DECIDIR, (p) => passagens.push(`${p.identificador}:${p.liberado}`));
    for (let i = 0; i < 20 && !conexao; i++) await esperar(50);
    conexao!.write(henryQuadro("01", "REON+000+0]12345678901]02/12/2026 10:00:00]1]0]"));
    conexao!.write(henryQuadro("01", "REON+000+0]00000000000]02/12/2026 10:00:01]1]0]"));
    for (let i = 0; i < 20 && recebidos.length < 2; i++) await esperar(50);
    const resp = henryQuadros(Buffer.concat(recebidos)).quadros;
    expect(resp[0]).toMatchObject({ comando: "REON", dados: "6]5]BEM-VINDO]2" });
    expect(resp[1]!.dados).toBe("30]5]PROCURE A RECEPCAO]1");
    expect(passagens).toEqual(["12345678901:true", "00000000000:false"]);
    expect(Buffer.compare(henryLiberar("01", "BEM-VINDO"), henryQuadro("01", "REON+00+6]5]BEM-VINDO]2"))).toBe(0);
    h.parar();
  });
});

describe("Toletus LiteNet2 (TCP 7878)", () => {
  it("pacote de 20 bytes com prefixo 83, comando little-endian e sufixo 195", () => {
    const p = toletusPacote(TOLETUS.liberaEntrada, "BEM-VINDO");
    expect([p.length, p[0], p[1], p[2], p[19]]).toEqual([20, 83, 1, 0, 195]);
    expect(toletusLer(p)).toEqual({ comando: 1, texto: "BEM-VINDO" });
    expect(toletusLer(Buffer.alloc(20))).toBeNull();
  });
  it("modo online: cartão no leitor -> libera entrada; desconhecido -> mensagem", async () => {
    const recebidos: Buffer[] = [];
    let conexao: Socket | null = null;
    const srv = createServer((s) => {
      conexao = s;
      s.on("data", (b) => recebidos.push(b));
    });
    servidores.push(srv);
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    const t = toletusOnline({ ip: "127.0.0.1", porta: (srv.address() as { port: number }).port }, DECIDIR);
    for (let i = 0; i < 20 && !conexao; i++) await esperar(50);
    conexao!.write(Buffer.concat([toletusPacote(TOLETUS.idRfid, "998877"), toletusPacote(TOLETUS.idTeclado, "123")]));
    for (let i = 0; i < 20 && Buffer.concat(recebidos).length < 40; i++) await esperar(50);
    const b = Buffer.concat(recebidos);
    expect(toletusLer(b.subarray(0, 20))).toEqual({ comando: TOLETUS.liberaEntrada, texto: "BEM-VINDO" });
    expect(toletusLer(b.subarray(20, 40))).toEqual({ comando: TOLETUS.mensagem, texto: "PROCURE A RECEPC" });
    t.parar();
  });
});
