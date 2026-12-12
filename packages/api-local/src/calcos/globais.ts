// Globais do Node que a API espera encontrar (injetado no começo do pacote do app).
import { Buffer } from "./buffer64url.js";
const g = globalThis as unknown as { Buffer?: unknown; process?: { env: Record<string, string>; platform: string; versions: Record<string, string>; nextTick: (f: () => void) => void; cwd: () => string } };
g.Buffer ??= Buffer;
g.process ??= { env: {}, platform: "android", versions: {}, nextTick: (f) => queueMicrotask(f), cwd: () => "/" };
