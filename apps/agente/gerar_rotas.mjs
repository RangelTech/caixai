// Gera guia/ROTAS.md a partir do código da API: método, caminho, tela exigida, a descrição (comentário acima da rota) e os
// CAMPOS do corpo (o z.object passado a corpo(c, ...)). É o "mapa" que o agente usa para chamar a API sem adivinhar formato.
// Uso: node apps/agente/gerar_rotas.mjs   (rodar ao mudar rotas; o resultado é versionado)
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const pastaRotas = join(aqui, "..", "api", "src", "rotas");
const arquivos = [...readdirSync(pastaRotas).filter((f) => f.endsWith(".ts")).map((f) => join(pastaRotas, f)), join(aqui, "..", "api", "src", "app.ts")];

/** Pega o texto balanceado a partir de um "(" ou "{". */
function balanceado(t, i) {
  const abre = t[i], fecha = abre === "(" ? ")" : abre === "{" ? "}" : "]";
  let n = 0;
  for (let j = i; j < t.length; j++) {
    if (t[j] === abre) n++;
    else if (t[j] === fecha && --n === 0) return t.slice(i, j + 1);
  }
  return t.slice(i, i + 400);
}

/** z.object({...}) → "campo: tipo, campo?: tipo" (compacto, legível para o modelo). */
function campos(obj) {
  const corpo = obj.replace(/\/\*\*?[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const m = corpo.indexOf("{");
  if (m < 0) return corpo.replace(/\s+/g, " ").slice(0, 300);
  const dentro = balanceado(corpo, m).slice(1, -1);
  const partes = [];
  let nivel = 0, atual = "";
  for (const ch of dentro) {
    if ("({[".includes(ch)) nivel++;
    if (")}]".includes(ch)) nivel--;
    if (ch === "," && nivel === 0) (partes.push(atual), (atual = ""));
    else atual += ch;
  }
  partes.push(atual);
  return partes
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((p) => {
      const k = /^(\w+)\s*:\s*([\s\S]*)$/.exec(p);
      if (!k) return p.slice(0, 80);
      let tipo = k[2];
      const opcional = /\.optional\(\)|\.default\(|\.nullable\(\)\.optional/.test(tipo);
      tipo = tipo
        .replace(/z\.enum\(\[([^\]]*)\]\)/g, (_, v) => v.replace(/"/g, "").split(",").map((x) => x.trim()).join("|"))
        .replace(/z\.array\(/g, "lista(")
        .replace(/z\.object\(/g, "objeto(")
        .replace(/z\.(\w+)\(\)/g, "$1")
        .replace(/z\./g, "")
        .replace(/\.(trim|toLowerCase|toUpperCase)\(\)/g, "")
        .replace(/\.(min|max|int|regex|positive|nonnegative)\([^)]*\)/g, "")
        .replace(/\.optional\(\)|\.nullable\(\)/g, "")
        .replace(/\.default\(([^)]*)\)/g, " (padrão $1)")
        .replace(/\s+/g, " ")
        .slice(0, 140);
      return `${k[1]}${opcional ? "?" : ""}: ${tipo}`;
    })
    .join("; ");
}

const linhas = [];
for (const f of arquivos) {
  const t = readFileSync(f, "utf8");
  const re = /rota\("(GET|POST|PUT|PATCH|DELETE)",\s*"([^"]+)",\s*(\{[^}]*\})/g;
  const achados = [...t.matchAll(re)];
  achados.forEach((m, i) => {
    const [, metodo, caminho, guarda] = m;
    if (/^\/v1\/(ia\/|sessoes|painel|exclusivo|assinatura|cobranca)/.test(caminho)) return;
    const fim = achados[i + 1]?.index ?? t.length;
    const trecho = t.slice(m.index, fim);
    // descrição: comentário logo acima
    const antes = t.slice(Math.max(0, m.index - 600), m.index);
    const com = /\/\*\*([\s\S]*?)\*\/\s*$/.exec(antes)?.[1] ?? /((?:\s*\/\/[^\n]*\n)+)\s*$/.exec(antes)?.[1] ?? "";
    const desc = com.replace(/^\s*\*\s?|\/\/\s?/gm, "").replace(/\s+/g, " ").trim().slice(0, 220);
    const tela = /tela:\s*"(\w+)"/.exec(guarda)?.[1] ?? (/publica/.test(guarda) ? "pública" : "logado");
    // corpo: corpo(c, z.object(...)) ou corpo(c, NomeDoEsquema)
    let corpoTxt = "";
    const mc = /corpo\(\s*c\s*,/.exec(trecho);
    if (mc) {
      const ini = mc.index + "corpo".length;
      const arg = balanceado(trecho, ini).slice(1, -1).replace(/^\s*c\s*,/, "").trim();
      if (arg.startsWith("z.object")) corpoTxt = campos(arg);
      else {
        const nome = /^(\w+)/.exec(arg)?.[1];
        const def = nome ? new RegExp(`const ${nome}\\s*=\\s*z\\.object\\(`).exec(t) : null;
        if (def) corpoTxt = campos(balanceado(t, def.index + def[0].length - 1));
        else corpoTxt = arg.replace(/\s+/g, " ").slice(0, 200);
      }
    }
    const qs = [...new Set([...trecho.matchAll(/c\.req\.query\("(\w+)"\)/g)].map((x) => x[1]))];
    linhas.push(`- ${metodo} ${caminho} [${tela}]${desc ? `: ${desc}` : ""}${qs.length ? `\n  - query: ${qs.join(", ")}` : ""}${corpoTxt ? `\n  - corpo: ${corpoTxt}` : ""}`);
  });
}
const cab = `# Rotas da API do Gesthor (gerado de apps/api/src: não edite à mão)
Dinheiro em centavos (inteiro). Quantidade em milésimos. Datas AAAA-MM-DD. Campo com ? é opcional. [tela] = permissão exigida.
`;
writeFileSync(join(aqui, "guia", "ROTAS.md"), cab + "\n" + linhas.join("\n") + "\n");
console.log(`ok: ${linhas.length} rotas, ${linhas.filter((l) => l.includes("corpo:")).length} com corpo`);
