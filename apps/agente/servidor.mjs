// Executor do agente de IA do Gesthor (spec 86 §8). Recebe a tarefa do Gesthor, roda o harness (Claude Code, `claude -p`)
// e devolve o andamento em NDJSON. Sem dependências: só Node.
//
// Isolamento: cada empresa ganha um usuário Unix próprio (uid fixo por empresa, guardado em /dados/uids.json) e uma pasta
// 0700 só dela; o processo do harness roda com esse uid. Tem internet (pesquisar, instalar biblioteca), mas os dados da
// empresa só chegam pelo MCP do Gesthor (token curto da tarefa, permissão de quem pediu) e o modelo pelo 9Router. Segredos vão por variável de ambiente e
// arquivo 0600, nunca na linha de comando (que outros processos enxergam).
//
// Fila: no máximo AGENTE_MAX tarefas ao mesmo tempo e 1 por empresa; o resto espera e recebe a posição.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync, chownSync, chmodSync, copyFileSync, rmSync, cpSync } from "node:fs";
import { join } from "node:path";

const PORTA = Number(process.env.AGENTE_PORTA ?? 8095);
const TOKEN = process.env.AGENTE_TOKEN ?? "";
const MAX = Math.max(1, Number(process.env.AGENTE_MAX ?? 3));
const TEMPO_MAX = Number(process.env.AGENTE_TEMPO_MAX_S ?? 1800) * 1000;
const TURNOS = String(process.env.AGENTE_TURNOS ?? 100);
const DADOS = process.env.AGENTE_DADOS ?? "/dados";
const GUIA = process.env.AGENTE_GUIA ?? "/app/guia";
const SKILLS = process.env.AGENTE_SKILLS ?? "/app/skills";
const CLAUDE = process.env.AGENTE_CLAUDE ?? "claude";
const DIAS_GUARDA = Number(process.env.AGENTE_DIAS ?? 7);

if (TOKEN.length < 32) {
  console.error("AGENTE_TOKEN ausente ou curto (mínimo 32)");
  process.exit(1);
}
mkdirSync(join(DADOS, "t"), { recursive: true });

// ---------- usuário Unix por empresa ----------
const ARQ_UIDS = join(DADOS, "uids.json");
let uids = {};
try {
  uids = JSON.parse(readFileSync(ARQ_UIDS, "utf8"));
} catch {
  uids = {};
}
const souRoot = typeof process.getuid === "function" && process.getuid() === 0;
function uidDa(tenant) {
  if (!uids[tenant]) {
    const usados = new Set(Object.values(uids));
    let u = 20000;
    while (usados.has(u)) u++;
    uids[tenant] = u;
    writeFileSync(ARQ_UIDS, JSON.stringify(uids));
  }
  return uids[tenant];
}
function pastaDono(dir, uid) {
  mkdirSync(dir, { recursive: true });
  if (souRoot) chownSync(dir, uid, uid);
  chmodSync(dir, 0o700);
}

// ---------- fila ----------
const rodando = new Set(); // tenants
const espera = []; // { tenant, liberar, avisar }
function vagaPara(tenant) {
  return rodando.size < MAX && !rodando.has(tenant);
}
function proxima() {
  for (let i = 0; i < espera.length; i++) {
    const e = espera[i];
    if (vagaPara(e.tenant)) {
      espera.splice(i, 1);
      rodando.add(e.tenant);
      e.liberar();
      i--;
    }
  }
  espera.forEach((e, i) => e.avisar(i + 1));
}
function entrarNaFila(tenant, avisar, sinal) {
  if (vagaPara(tenant) && !espera.length) {
    rodando.add(tenant);
    return Promise.resolve();
  }
  return new Promise((ok, falha) => {
    const item = { tenant, liberar: ok, avisar };
    espera.push(item);
    avisar(espera.length);
    sinal.addEventListener("abort", () => {
      const i = espera.indexOf(item);
      if (i >= 0) espera.splice(i, 1);
      falha(new Error("cancelado"));
      proxima();
    });
  });
}
function sair(tenant) {
  rodando.delete(tenant);
  proxima();
}

// ---------- tradução do andamento do harness em passos legíveis ----------
function passoDe(uso) {
  const n = uso.name ?? "";
  const i = uso.input ?? {};
  if (n.endsWith("ler_banco")) return "Consultando os dados da empresa";
  if (n.endsWith("chamar_api")) {
    const m = String(i.metodo ?? "GET").toUpperCase();
    const recurso = String(i.caminho ?? "").replace(/^\/v1\//, "").split("?")[0].split("/").filter((p) => !/^[0-9a-f-]{20,}$/i.test(p)).join(" › ");
    if (m === "GET") return `Lendo ${recurso || "o sistema"}`;
    return i.confirmado ? `Gravando: ${recurso}` : `Preparando: ${recurso} (ainda não gravado)`;
  }
  if (n === "Bash") {
    const c = String(i.command ?? "");
    if (/pip install/i.test(c)) return "Instalando uma ferramenta que faltava";
    if (/entrada\//.test(c)) return "Lendo o arquivo que você mandou";
    if (/xlsx|pdf|png|reportlab|openpyxl/i.test(c)) return "Montando o arquivo";
    return "Fazendo as contas";
  }
  if (n === "Write" || n === "Edit") return "Escrevendo o arquivo";
  if (n === "Read" || n === "Grep" || n === "Glob") return "Lendo o guia do sistema";
  if (n === "TodoWrite") return "Planejando as etapas";
  if (n === "Skill") return `Seguindo o passo a passo: ${String(i.skill ?? i.name ?? "").replace(/-/g, " ")}`.trim();
  if (n === "WebSearch") return "Pesquisando na internet";
  if (n === "WebFetch") return "Lendo uma página da internet";
  return null;
}

// ---------- uma tarefa ----------
async function rodar(p, envia, sinal) {
  const uid = uidDa(p.tenant);
  const raiz = join(DADOS, "t", String(uid));
  pastaDono(raiz, uid);
  const conv = join(raiz, String(p.conversa).replace(/[^\w-]/g, ""));
  const home = join(conv, "home");
  const trab = join(conv, "trabalho");
  const saida = join(trab, "saida");
  const retomar = !!p.retomar && existsSync(join(home, ".claude"));
  for (const d of [conv, home, trab, saida, join(home, "tmp")]) pastaDono(d, uid);
  for (const f of ["CLAUDE.md", "ROTAS.md", "TABELAS.md"]) {
    copyFileSync(join(GUIA, f), join(trab, f));
    if (souRoot) chownSync(join(trab, f), uid, uid);
  }
  // skills do agente (uma por tarefa): o harness só carrega a que a tarefa pede
  if (existsSync(SKILLS)) {
    const destino = join(trab, ".claude", "skills");
    rmSync(destino, { recursive: true, force: true });
    mkdirSync(destino, { recursive: true });
    cpSync(SKILLS, destino, { recursive: true });
    if (souRoot) for (const d of [join(trab, ".claude"), destino, ...readdirSync(destino).flatMap((x) => [join(destino, x), join(destino, x, "SKILL.md")])]) chownSync(d, uid, uid);
  }
  // arquivos que a pessoa mandou no chat
  const entrada = join(trab, "entrada");
  const recebidos = [];
  if (Array.isArray(p.arquivos) && p.arquivos.length) {
    pastaDono(entrada, uid);
    for (const a of p.arquivos.slice(0, 5)) {
      const nome = String(a.nome ?? "arquivo").replace(/[^\w.\- ]+/g, "_").slice(0, 100) || "arquivo";
      const f = join(entrada, nome);
      writeFileSync(f, Buffer.from(String(a.base64 ?? ""), "base64"), { mode: 0o600 });
      if (souRoot) chownSync(f, uid, uid);
      recebidos.push(`entrada/${nome}`);
    }
  }
  // habilidades, conhecimento e memórias da empresa (o mesmo que a resposta rápida usa)
  const empresaMd = join(trab, "EMPRESA.md");
  writeFileSync(empresaMd, `# Como esta empresa trabalha (ensinado pelo dono e pela equipe)

${String(p.contextoEmpresa ?? "").slice(0, 60_000) || "(nada ensinado ainda)"}
`);
  if (souRoot) chownSync(empresaMd, uid, uid);
  const mcp = join(home, "mcp.json");
  writeFileSync(mcp, JSON.stringify({ mcpServers: { caixai: { type: "http", url: p.mcpUrl, headers: { Authorization: `Bearer ${p.mcpToken}` } } } }), { mode: 0o600 });
  if (souRoot) chownSync(mcp, uid, uid);

  const ctx = p.contexto ?? {};
  const sistema = [
    `Empresa: ${ctx.empresa ?? ""}. Quem pede: ${ctx.usuario ?? ""}${ctx.dono ? " (dono)" : ""}. Hoje: ${ctx.hoje ?? ""} (America/Sao_Paulo).`,
    "Siga o CLAUDE.md desta pasta. Responda em português do Brasil, para quem não é técnico.",
  ].join("\n");
  let prompt = String(p.mensagem ?? "") + (recebidos.length ? `

Arquivos que a pessoa mandou agora: ${recebidos.join(", ")}` : "");
  if (!retomar && Array.isArray(p.historico) && p.historico.length) {
    const h = p.historico.map((m) => `${m.papel === "usuario" ? "Pessoa" : "IA"}: ${String(m.texto).slice(0, 1500)}`).join("\n");
    prompt = `Conversa até aqui (para contexto):\n${h}\n\nPedido agora: ${prompt}`;
  }

  const args = ["-p", "--output-format", "stream-json", "--verbose", "--model", p.modelo, "--max-turns", TURNOS, "--mcp-config", mcp, "--strict-mcp-config", "--dangerously-skip-permissions", "--append-system-prompt", sistema];
  if (retomar) args.push("--continue");
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    TMPDIR: join(home, "tmp"),
    LANG: "C.UTF-8",
    ANTHROPIC_BASE_URL: p.modeloUrl,
    ANTHROPIC_API_KEY: p.chaveModelo,
    ANTHROPIC_MODEL: p.modelo,
    ANTHROPIC_SMALL_FAST_MODEL: p.modelo,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: p.modelo,
    ANTHROPIC_DEFAULT_SONNET_MODEL: p.modelo,
    ANTHROPIC_DEFAULT_OPUS_MODEL: p.modelo,
    API_TIMEOUT_MS: "600000",
    DISABLE_TELEMETRY: "1",
    DISABLE_AUTOUPDATER: "1",
    DISABLE_ERROR_REPORTING: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    MAX_MCP_OUTPUT_TOKENS: "40000",
    // se faltar biblioteca, ele instala na pasta da conversa (pip install --user)
    PIP_BREAK_SYSTEM_PACKAGES: "1",
    PIP_DISABLE_PIP_VERSION_CHECK: "1",
    PYTHONUSERBASE: join(home, ".local"),
    MPLCONFIGDIR: join(home, "tmp"),
  };
  const inicio = Date.now();
  // nos testes o "harness" é um script .mjs falso
  const [cmd, argv] = CLAUDE.endsWith(".mjs") ? [process.execPath, [CLAUDE, ...args]] : [CLAUDE, args];
  const filho = spawn(cmd, argv, { cwd: trab, env, ...(souRoot ? { uid, gid: uid } : {}), stdio: ["pipe", "pipe", "pipe"] });
  filho.stdin.end(prompt);
  const matar = () => {
    try {
      filho.kill("SIGTERM");
      setTimeout(() => filho.kill("SIGKILL"), 3000).unref();
    } catch {}
  };
  sinal.addEventListener("abort", matar);
  const limite = setTimeout(matar, TEMPO_MAX);
  envia({ tipo: "inicio" });

  let resto = "";
  let final = null;
  let errTxt = "";
  filho.stderr.on("data", (d) => (errTxt = (errTxt + d).slice(-2000)));
  filho.stdout.on("data", (d) => {
    resto += d;
    const linhas = resto.split("\n");
    resto = linhas.pop() ?? "";
    for (const l of linhas) {
      let j;
      try {
        j = JSON.parse(l);
      } catch {
        continue;
      }
      if (j.type === "assistant") {
        for (const c of j.message?.content ?? []) {
          if (c.type === "tool_use") {
            const t = passoDe(c);
            if (t) envia({ tipo: "passo", texto: t });
          }
        }
      } else if (j.type === "result") final = j;
    }
  });
  const codigo = await new Promise((ok) => filho.on("close", ok));
  clearTimeout(limite);
  if (sinal.aborted) return;

  // arquivos gerados nesta tarefa
  for (const nome of existsSync(saida) ? readdirSync(saida) : []) {
    const f = join(saida, nome);
    try {
      const st = statSync(f);
      if (!st.isFile() || st.mtimeMs < inicio - 1000 || st.size > 15e6) continue;
      envia({ tipo: "arquivo", nome, base64: readFileSync(f).toString("base64") });
    } catch {}
  }
  const segundos = Math.round((Date.now() - inicio) / 1000);
  if (final && typeof final.result === "string" && final.result.trim()) {
    envia({ tipo: "fim", texto: final.result, turnos: final.num_turns, segundos });
  } else if (Date.now() - inicio >= TEMPO_MAX - 1000) {
    envia({ tipo: "erro", mensagem: "A tarefa passou do tempo máximo." });
  } else {
    console.error(`tarefa ${p.conversa}: código ${codigo}; ${errTxt.replace(/sk-[\w-]+/g, "sk-***").slice(-400)}`);
    envia({ tipo: "erro", mensagem: final?.subtype === "error_max_turns" ? "A tarefa precisou de etapas demais." : "O agente não conseguiu terminar." });
  }
}

// ---------- limpeza das conversas antigas ----------
function limpar() {
  const corte = Date.now() - DIAS_GUARDA * 86_400_000;
  for (const u of existsSync(join(DADOS, "t")) ? readdirSync(join(DADOS, "t")) : []) {
    for (const c of readdirSync(join(DADOS, "t", u))) {
      const d = join(DADOS, "t", u, c);
      try {
        if (statSync(d).mtimeMs < corte) rmSync(d, { recursive: true, force: true });
      } catch {}
    }
  }
}
setInterval(limpar, 6 * 3600_000).unref();

// ---------- HTTP ----------
const igual = (a, b) => {
  const x = createHash("sha256").update(a).digest();
  const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
};

createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/saude") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, rodando: rodando.size, fila: espera.length, max: MAX }));
  }
  if (req.method !== "POST" || req.url !== "/tarefa") {
    res.writeHead(404);
    return res.end();
  }
  if (!igual(String(req.headers.authorization ?? ""), `Bearer ${TOKEN}`)) {
    res.writeHead(401);
    return res.end();
  }
  let corpo = "";
  for await (const d of req) {
    corpo += d;
    if (corpo.length > 2e6) {
      res.writeHead(413);
      return res.end();
    }
  }
  let p;
  try {
    p = JSON.parse(corpo);
  } catch {
    res.writeHead(400);
    return res.end();
  }
  if (!p.tenant || !p.conversa || !p.mensagem || !p.mcpToken || !p.chaveModelo || !p.modelo || !p.mcpUrl || !p.modeloUrl) {
    res.writeHead(422);
    return res.end();
  }
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
  const ctl = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) ctl.abort();
  });
  const envia = (o) => {
    if (!res.writableEnded) res.write(JSON.stringify(o) + "\n");
  };
  try {
    await entrarNaFila(p.tenant, (posicao) => envia({ tipo: "fila", posicao }), ctl.signal);
  } catch {
    return res.end();
  }
  try {
    await rodar(p, envia, ctl.signal);
  } catch (e) {
    console.error("tarefa:", e?.message ?? e);
    envia({ tipo: "erro", mensagem: "O agente não conseguiu começar." });
  } finally {
    sair(p.tenant);
    res.end();
  }
}).listen(PORTA, () => console.log(`agente do Gesthor na porta ${PORTA} (máx. ${MAX} ao mesmo tempo, root=${souRoot})`));
