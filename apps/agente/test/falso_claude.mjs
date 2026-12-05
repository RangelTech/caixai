// Harness falso: lê o pedido do stdin e imprime o andamento no formato stream-json do Claude Code.
import { writeFileSync, mkdirSync } from "node:fs";
let pedido = "";
for await (const d of process.stdin) pedido += d;
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
out({ type: "system", subtype: "init" });
out({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__caixai__ler_banco", input: { sql: "select 1" } }] } });
out({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__caixai__chamar_api", input: { metodo: "PUT", caminho: "/v1/produtos/0190a000-0000-7000-8000-000000000001", confirmado: true } }] } });
if (/planilha/.test(pedido)) {
  mkdirSync("saida", { recursive: true });
  writeFileSync("saida/vendas.xlsx", "PK-falso");
}
if (/demora/.test(pedido)) await new Promise((r) => setTimeout(r, 1500));
out({ type: "result", subtype: "success", result: `Resposta para: ${pedido.split("Pedido agora: ").pop()} | continuar=${process.argv.includes("--continue")} | modelo=${process.env.ANTHROPIC_MODEL}`, num_turns: 3 });
