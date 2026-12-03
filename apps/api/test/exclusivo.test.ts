import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SERVIDOR_EXCLUSIVO } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { imagemMaisNova, scriptInstalador, userData } from "../src/servicos/exclusivo.js";

// Spec 74: compra do "plano + servidor exclusivo" na Cakto -> máquina na Contabo -> instalação -> e-mail com o link.
const DIA = 86_400_000;
const emails: { para: string; assunto: string; botao?: { url: string } | null }[] = [];

/** Contabo falsa: guarda as máquinas criadas e as ações; o estado de cada uma muda pelo teste. */
const maquinas = new Map<string, { displayName: string; status: string; ip: string | null; userData: string; productId: string; region: string }>();
const acoes: string[] = [];
let saudeOk = false;
const dns: { name: string; type: string; records: { content: string }[] }[] = [];
let proximoId = 900000001;
const contaboFalsa: typeof fetch = async (url, init) => {
  const u = String(url);
  const json = (j: unknown, s = 200) => new Response(JSON.stringify(j), { status: s, headers: { "content-type": "application/json" } });
  if (u.includes("auth.contabo.com")) return json({ access_token: "tok", expires_in: 300 });
  const rid = (init?.headers as Record<string, string> | undefined)?.["x-request-id"];
  if (!u.includes("auth.contabo.com") && !u.endsWith("/v1/saude") && !u.includes("hostinger") && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(rid ?? "")) return json({ statusCode: 400, message: "x-request-id header not valid" }, 400);
  if (u.endsWith("/v1/compute/instances") && init?.method === "POST") {
    const b = JSON.parse(String(init.body));
    const id = String(proximoId++);
    maquinas.set(id, { displayName: b.displayName, status: "provisioning", ip: null, userData: b.userData, productId: b.productId, region: b.region });
    return json({ data: [{ instanceId: Number(id) }] }, 201);
  }
  const acao = /\/instances\/(\d+)\/actions\/(\w+)$/.exec(u);
  if (acao) {
    acoes.push(`${acao[1]}:${acao[2]}`);
    return json({ data: [] });
  }
  const um = /\/instances\/(\d+)$/.exec(u);
  if (um) {
    const m = maquinas.get(um[1]!);
    if (!m) return json({ data: [] });
    return json({ data: [{ instanceId: Number(um[1]), displayName: m.displayName, status: m.status, ipConfig: { v4: { ip: m.ip } } }] });
  }
  if (u.includes("developers.hostinger.com")) {
    dns.push(JSON.parse(String(init?.body)).zone[0]);
    return json({ message: "Request accepted" });
  }
  if (u.endsWith("/v1/saude")) return saudeOk ? json({ ok: true }) : new Response("", { status: 502 });
  throw new Error(`chamada inesperada: ${u}`);
};

describe("servidor exclusivo: da compra ao link", () => {
  let a: Armazem;
  let app: AppCaixai;
  let agora = Date.UTC(2026, 11, 2, 12, 0);
  const artefatos = mkdtempSync(join(tmpdir(), "caixai-art-"));
  const backups = mkdtempSync(join(tmpdir(), "caixai-bkp-"));
  const PRO = SERVIDOR_EXCLUSIVO.pro.produtoCakto;
  const aviso = (event: string, email: string, o: { valor?: number; proxima?: number; produto?: string } = {}) =>
    app.request("/v1/webhooks/cakto", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: "seg", event, data: { id: "ped-ex", amount: o.valor ?? 599.9, product: { id: o.produto ?? PRO }, offer: { name: "Caixaí Pro + Servidor exclusivo - Mensal" }, customer: { email, name: "Maria Silva", phone: "62999990000" }, subscription: { paid_payments_quantity: 1, next_payment_date: new Date(o.proxima ?? agora + 30 * DIA).toISOString() } } }),
    });
  const servidor = (email: string) => a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").selectAll().where("email", "=", email).executeTakeFirstOrThrow());

  beforeAll(async () => {
    writeFileSync(join(artefatos, "caixai-v0.1.9.tar.gz"), "velha");
    writeFileSync(join(artefatos, "caixai-v0.1.92.tar.gz"), "imagem-nova");
    writeFileSync(join(artefatos, "luar-v9.9.9.tar.gz"), "de outro produto");
    writeFileSync(join(artefatos, "rt-gateway-v0.1.5.tar.gz"), "gateway");
    writeFileSync(join(artefatos, "rt-gateway-0.1.4.tar.gz"), "gateway velho");
    writeFileSync(join(artefatos, "shapeai-v0.2.16.tar.gz"), "shape");
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, {
      permiteCadastro: true,
      caktoSegredo: "seg",
      correio: { enviar: async (m) => void emails.push(m) },
      exclusivo: { contabo: { client_id: "c", client_secret: "s", api_user: "u", api_password: "p" }, auto: true, produto: { pro: "V154" }, regiao: "US-east", chaveSsh: 535368, urlPublica: "https://caixai.test", artefatos, avisoDono: "dono@rangeltech.test", dnsChave: "chave-dns", fetch: contaboFalsa, pilha: fileURLToPath(new URL("../exclusivo-pilha", import.meta.url)), ambiente: { CAIXAI_SMTP_HOST: "smtp.test", SP_PROXY_URL: "http://u:p@203.0.113.7:31280" }, backups },
    });
  });
  afterAll(async () => a.fechar());

  it("a imagem servida é a versão mais nova do Caixaí (número, não texto) e nunca a de outro produto", () => {
    expect(imagemMaisNova(artefatos)?.versao).toBe("v0.1.92");
    expect(imagemMaisNova(join(artefatos, "nao-existe"))).toBeNull();
  });

  it("compra paga abre o pedido, cria a máquina e manda o e-mail de 'preparando'", async () => {
    expect((await aviso("purchase_approved", "maria@loja.test")).status).toBe(200);
    let s = await servidor("maria@loja.test");
    expect(s).toMatchObject({ plano: "pro", status: "pago", cobranca: "ativa" });
    expect(emails.at(-1)).toMatchObject({ para: "maria@loja.test", assunto: "Estamos preparando o seu servidor exclusivo" });
    // a mesma compra repetida (Cakto reenvia) não abre outro pedido
    await aviso("purchase_approved", "maria@loja.test");
    expect(await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").select("id").where("email", "=", "maria@loja.test").execute())).toHaveLength(1);

    const r = await app.exclusivo.ciclo();
    expect(r.criados).toBe(1);
    s = await servidor("maria@loja.test");
    expect(s.status).toBe("criando");
    const m = maquinas.get(s.contabo_id!)!;
    expect(m).toMatchObject({ productId: "V154", region: "US-east" });
    expect(m.displayName.startsWith("cx-vm-")).toBe(true);
    expect(m.userData).toContain("https://caixai.test/v1/exclusivo/instalador?t=");
    expect(emails.some((e) => e.para === "dono@rangeltech.test")).toBe(true);
    // ciclo de novo não cria outra máquina
    expect((await app.exclusivo.ciclo()).criados).toBe(0);
  });

  it("a máquina baixa o instalador, a versão e a imagem com a chave; chave errada é recusada", async () => {
    const s = await servidor("maria@loja.test");
    const token = /t=([0-9a-f]{64})/.exec(maquinas.get(s.contabo_id!)!.userData)![1]!;
    expect((await app.request("/v1/exclusivo/instalador?t=" + "0".repeat(64))).status).toBe(401);
    const inst = await app.request(`/v1/exclusivo/instalador?t=${token}`);
    expect(inst.status).toBe(200);
    const script = await inst.text();
    expect(script).toContain("CENTRAL='https://caixai.test'");
    expect(script).toContain(`TOKEN='${token}'`);
    const auth = { authorization: `Bearer ${token}` };
    expect(await (await app.request("/v1/exclusivo/versao", { headers: auth })).json()).toMatchObject({ versao: "v0.1.92" });
    expect(await (await app.request("/v1/exclusivo/imagem", { headers: auth })).text()).toBe("imagem-nova");
    expect((await app.request("/v1/exclusivo/imagem", { headers: { authorization: `Bearer ${"f".repeat(64)}` } })).status).toBe(401);
  });

  it("a Contabo liga a máquina: endereço pelo IP; quando o Caixaí responde, e-mail com o link de criar a empresa", async () => {
    const s0 = await servidor("maria@loja.test");
    Object.assign(maquinas.get(s0.contabo_id!)!, { status: "running", ip: "203.0.113.7" });
    await app.exclusivo.ciclo();
    // o nome da loja vira o endereço: DNS só do registro A da loja, apontando para o IP da máquina
    expect(await servidor("maria@loja.test")).toMatchObject({ status: "instalando", ip: "203.0.113.7", subdominio: "maria-silva", endereco: "https://maria-silva.caixai.rangeltech.net" });
    expect(dns.at(-1)).toEqual({ name: "maria-silva.caixai", type: "A", ttl: 300, records: [{ content: "203.0.113.7" }] });
    saudeOk = true;
    expect((await app.exclusivo.ciclo()).prontos).toBe(1);
    expect(await servidor("maria@loja.test")).toMatchObject({ status: "pronto" });
    const pronto = emails.find((e) => e.assunto === "O seu Caixaí exclusivo está pronto");
    expect(pronto?.botao?.url).toBe("https://maria-silva.caixai.rangeltech.net/#/criar-empresa");
    // o aviso do próprio servidor (com a versão) não manda o e-mail de novo
    const token = /t=([0-9a-f]{64})/.exec(maquinas.get(s0.contabo_id!)!.userData)![1]!;
    const n = emails.length;
    expect((await app.request("/v1/exclusivo/pronto", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ versao: "v0.1.92" }) })).status).toBe(200);
    expect(emails.length).toBe(n);
    expect((await servidor("maria@loja.test")).versao).toBe("v0.1.92");
  });

  it("parou de pagar: desliga depois da folga; voltou a pagar: religa", async () => {
    const s = await servidor("maria@loja.test");
    await aviso("subscription_renewal_refused", "maria@loja.test");
    expect((await app.exclusivo.ciclo()).suspensos).toBe(0); // ainda dentro do período pago + folga
    agora += 40 * DIA;
    expect((await app.exclusivo.ciclo()).suspensos).toBe(1);
    expect(acoes).toContain(`${s.contabo_id}:shutdown`);
    expect((await servidor("maria@loja.test")).status).toBe("suspenso");
    await aviso("subscription_renewed", "maria@loja.test", { proxima: agora + 30 * DIA });
    expect((await app.exclusivo.ciclo()).religados).toBe(1);
    expect(acoes).toContain(`${s.contabo_id}:start`);
    expect((await servidor("maria@loja.test")).status).toBe("pronto");
    // cancelou: desliga na hora
    await aviso("subscription_canceled", "maria@loja.test");
    expect((await app.exclusivo.ciclo()).suspensos).toBe(1);
  });

  it("nome da loja do checkout vira o endereço; nome já em uso ganha -2; a máquina pergunta o endereço e o DNS aponta para ela", async () => {
    expect(await (await app.request("/v1/exclusivo/subdominio?nome=Maria%20Silva")).json()).toMatchObject({ valido: true, endereco: "maria-silva-2.caixai.rangeltech.net", ajustado: true });
    expect(await (await app.request("/v1/exclusivo/subdominio?nome=ab")).json()).toMatchObject({ valido: false });
    await a.semTenant((tx) => tx.insertInto("servidor_exclusivo_reserva").values({ id: "01a00000-0000-7000-8000-000000000001", email: "joana@loja.test", nome_loja: "Mercado Bom Preço", subdominio: "mercado-bom-preco", criado_em: agora }).execute());
    await aviso("purchase_approved", "joana@loja.test");
    expect((await servidor("joana@loja.test")).subdominio).toBe("mercado-bom-preco");
    await app.exclusivo.ciclo();
    const s = await servidor("joana@loja.test");
    const token = /t=([0-9a-f]{64})/.exec(maquinas.get(s.contabo_id!)!.userData)![1]!;
    const r = await app.request("/v1/exclusivo/endereco", { headers: { authorization: `Bearer ${token}`, "x-real-ip": "198.51.100.9" } });
    expect(await r.json()).toEqual({ host: "mercado-bom-preco.caixai.rangeltech.net", shape: "shape-mercado-bom-preco.caixai.rangeltech.net" });
    expect(dns.at(-2)).toMatchObject({ name: "mercado-bom-preco.caixai", records: [{ content: "198.51.100.9" }] });
    expect(dns.at(-1)).toMatchObject({ name: "shape-mercado-bom-preco.caixai", records: [{ content: "198.51.100.9" }] });
  });

  it("pilha completa (spec 80): arquivos da lista, ambiente da central, imagens do WhatsApp e do Shape e o backup", async () => {
    const s = await servidor("joana@loja.test");
    const token = /t=([0-9a-f]{64})/.exec(maquinas.get(s.contabo_id!)!.userData)![1]!;
    const auth = { authorization: `Bearer ${token}` };
    const lista = (await (await app.request("/v1/exclusivo/pilha", { headers: auth })).json()).arquivos as string[];
    expect(lista).toEqual(expect.arrayContaining(["compose.yml", "pilha.sh", "atualizar.sh", "backup.sh", "bridges/whatsapp.yaml.tmpl"]));
    expect(await (await app.request("/v1/exclusivo/pilha?a=compose.yml", { headers: auth })).text()).toContain("mautrix-whatsapp");
    expect((await app.request("/v1/exclusivo/pilha?a=../../package.json", { headers: auth })).status).toBe(404);
    expect((await app.request("/v1/exclusivo/pilha?a=compose.yml")).status).toBe(401);
    const amb = await (await app.request("/v1/exclusivo/ambiente", { headers: auth })).text();
    expect(amb.split("\n")).toEqual(["CAIXAI_SMTP_HOST=smtp.test", "SP_PROXY_URL=http://u:p@203.0.113.7:31280", ""]);
    expect(await (await app.request("/v1/exclusivo/versao?nome=rt-gateway", { headers: auth })).json()).toMatchObject({ versao: "v0.1.5" });
    expect(await (await app.request("/v1/exclusivo/imagem?nome=shapeai", { headers: auth })).text()).toBe("shape");
    const b = await app.request("/v1/exclusivo/backup", { method: "POST", headers: { ...auth, "content-type": "application/gzip" }, body: "conteudo-do-backup" });
    expect(b.status).toBe(200);
    const nome = (await b.json()).arquivo as string;
    expect(readFileSync(join(backups, s.id, nome), "utf8")).toBe("conteudo-do-backup");
    const ler = (f: string) => readFileSync(fileURLToPath(new URL(`../exclusivo-pilha/${f}`, import.meta.url)), "utf8");
    // os timers rodam as cópias em /usr/local/bin: o atualizador precisa renová-las, senão correção nunca chega no cliente
    expect(ler("atualizar.sh")).toContain('mv -f "/usr/local/bin/caixai-$s.novo" "/usr/local/bin/caixai-$s"');
    expect(ler("backup.sh")).toContain("--env-file pilha.env --env-file pilha/versoes.env");
    expect(ler("pilha.sh")).toContain("chown 10001:999 shape");
    for (const f of ["pilha.sh", "atualizar.sh", "backup.sh"]) {
      const r = spawnSync("bash", ["-n", fileURLToPath(new URL(`../exclusivo-pilha/${f}`, import.meta.url))], { encoding: "utf8" });
      if (r.error) continue;
      expect(r.status, r.stderr).toBe(0);
    }
  });

  it("assinatura criada sem pagamento não cria máquina; plano comum não abre servidor", async () => {
    await aviso("subscription_created", "joao@loja.test", { valor: 0 });
    await aviso("purchase_approved", "ana@loja.test", { produto: "80a4af66-d213-41e9-89c8-abe58fa59fb1", valor: 129.9 });
    expect(await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").select("email").where("email", "in", ["joao@loja.test", "ana@loja.test"]).execute())).toHaveLength(0);
  });

  it("o instalador e o cloud-init são bash válido", () => {
    const tok = "a".repeat(64);
    const dir = mkdtempSync(join(tmpdir(), "caixai-sh-"));
    writeFileSync(join(dir, "i.sh"), scriptInstalador("https://caixai.test", tok));
    const r = spawnSync("bash", ["-n", join(dir, "i.sh")], { encoding: "utf8" });
    if (r.error) return; // sem bash nesta máquina
    expect(r.status, r.stderr).toBe(0);
    expect(userData("https://caixai.test", tok)).toMatch(/^#cloud-config\nruncmd:\n {2}- \[ bash, -c, "curl/);
  });
});
