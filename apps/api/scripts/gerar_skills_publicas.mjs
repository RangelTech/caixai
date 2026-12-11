// Gera src/dados/skillsPublicas.ts a partir das skills marcadas "publica: true" em apps/agente/skills (uma fonte só para o agente e o Sócio).
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const raiz = new URL("../../agente/skills/", import.meta.url);
const lista = [];
for (const d of readdirSync(raiz).sort()) {
  const f = new URL(`${d}/SKILL.md`, raiz);
  if (!existsSync(f)) continue;
  const md = readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(md);
  if (!m || !/^publica:\s*true$/m.test(m[1])) continue;
  const campo = (k) => new RegExp(`^${k}:\s*(.*)$`, "m").exec(m[1])?.[1].trim() ?? "";
  lista.push({ nome: campo("name"), descricao: campo("description"), conteudo: m[2].trim() });
}
writeFileSync(new URL("../src/dados/skillsPublicas.ts", import.meta.url), `// GERADO por scripts/gerar_skills_publicas.mjs a partir de apps/agente/skills (publica: true). Não edite à mão.\nexport const SKILLS_PUBLICAS: { nome: string; descricao: string; conteudo: string }[] = ${JSON.stringify(lista, null, 1)};\n`);
console.log(lista.length, "skills públicas");
