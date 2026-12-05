import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const TOKEN = "t".repeat(40);
const PORTA = 18000 + Math.floor(Math.random() * 1000);
let srv;

before(async () => {
  const dados = mkdtempSync(join(tmpdir(), "agente-"));
  const guia = join(dados, "guia");
  mkdirSync(guia);
  for (const f of ["CLAUDE.md", "ROTAS.md", "TABELAS.md"]) writeFileSync(join(guia, f), "# guia");
  srv = spawn(process.execPath, [join(aqui, "..", "servidor.mjs")], { env: { ...process.env, AGENTE_TOKEN: TOKEN, AGENTE_PORTA: String(PORTA), AGENTE_DADOS: dados, AGENTE_GUIA: guia, AGENTE_CLAUDE: join(aqui, "falso_claude.mjs"), AGENTE_MAX: "1" }, stdio: "inherit" });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORTA}/saude`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("servidor não subiu");
});
after(() => srv?.kill());

const pedido = (o = {}) => ({ tenant: "t1", conversa: "c1", mensagem: "oi", historico: [], retomar: false, mcpToken: "m", chaveModelo: "k", modelo: "caixai", mcpUrl: "http://x/mcp", modeloUrl: "http://y", contexto: { empresa: "E", usuario: "U", hoje: "2026-12-05", dono: true }, ...o });
async function tarefa(p, token = TOKEN) {
  const r = await fetch(`http://127.0.0.1:${PORTA}/tarefa`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(p) });
  if (r.status !== 200) return { status: r.status, ev: [] };
  return { status: 200, ev: (await r.text()).trim().split("\n").map((l) => JSON.parse(l)) };
}

test("token errado: 401", async () => {
  assert.equal((await tarefa(pedido(), "Bearer errado")).status, 401);
});

test("tarefa: passos legíveis, arquivo e resposta final", async () => {
  const { ev } = await tarefa(pedido({ mensagem: "gera planilha de vendas", historico: [{ papel: "usuario", texto: "antes" }] }));
  const tipos = ev.map((e) => e.tipo);
  assert.deepEqual(tipos.filter((t) => t !== "passo"), ["inicio", "arquivo", "fim"]);
  assert.ok(ev.some((e) => e.tipo === "passo" && e.texto === "Consultando os dados da empresa"));
  assert.ok(ev.some((e) => e.tipo === "passo" && e.texto === "Gravando: produtos"));
  const fim = ev.find((e) => e.tipo === "fim");
  assert.match(fim.texto, /gera planilha de vendas/);
  assert.match(fim.texto, /continuar=false/);
  assert.match(fim.texto, /modelo=caixai/);
  assert.equal(ev.find((e) => e.tipo === "arquivo").nome, "vendas.xlsx");
});

test("retomar só continua se a conversa já tem sessão", async () => {
  const { ev } = await tarefa(pedido({ conversa: "nova", retomar: true }));
  assert.match(ev.find((e) => e.tipo === "fim").texto, /continuar=false/);
});

test("fila: com 1 vaga, a segunda tarefa recebe a posição e roda depois", async () => {
  const [a, b] = await Promise.all([tarefa(pedido({ tenant: "A", conversa: "a", mensagem: "demora" })), tarefa(pedido({ tenant: "B", conversa: "b", mensagem: "rapido" }))]);
  const filas = [...a.ev, ...b.ev].filter((e) => e.tipo === "fila");
  assert.ok(filas.length >= 1 && filas[0].posicao === 1);
  assert.ok(a.ev.some((e) => e.tipo === "fim") && b.ev.some((e) => e.tipo === "fim"));
});
