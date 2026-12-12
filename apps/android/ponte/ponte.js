// Ponte do app (roda na tela, antes do Gesthor): as chamadas /v1 e /local vão para o MOTOR (Web Worker) dentro do
// aparelho, igual o Gesthor do Windows fala com o servidor local. O resto (imagens, sites) segue normal.
(() => {
  const motor = new Worker("./motor/motor.worker.js", { type: "module" });
  const esperando = new Map();
  let seq = 0;
  motor.onmessage = (e) => {
    const m = e.data;
    if (m.tipo === "estado") return void window.dispatchEvent(new CustomEvent("gesthor:motor", { detail: m }));
    const p = esperando.get(m.id);
    (window.__gesthorLog ??= []).push(["resp", m.id, m.status ?? m.erro]);
    if (!p) return;
    esperando.delete(m.id);
    if (m.erro) p.rej(new TypeError(m.erro));
    else p.res(new Response(m.status === 204 || m.status === 304 ? null : m.corpo, { status: m.status, headers: m.cabecalhos }));
  };
  const original = window.fetch.bind(window);
  const doMotor = (u) => u.origin === location.origin && (u.pathname.startsWith("/v1/") || u.pathname.startsWith("/local/"));
  window.fetch = async (entrada, init = {}) => {
    const req = entrada instanceof Request ? entrada : null;
    const u = new URL(req ? req.url : String(entrada), location.href);
    if (!doMotor(u)) return original(entrada, init);
    const metodo = (init.method ?? req?.method ?? "GET").toUpperCase();
    const cab = {};
    new Headers(init.headers ?? req?.headers ?? {}).forEach((v, k) => (cab[k] = v));
    let corpo = init.body ?? (req && metodo !== "GET" && metodo !== "HEAD" ? await req.arrayBuffer() : null);
    if (corpo instanceof Blob) corpo = await corpo.arrayBuffer();
    if (corpo instanceof FormData || corpo instanceof URLSearchParams) corpo = await new Response(corpo).arrayBuffer().then((b) => b);
    const id = ++seq;
    (window.__gesthorLog ??= []).push(["pede", id, metodo, u.pathname]);
    return new Promise((res, rej) => {
      esperando.set(id, { res, rej });
      motor.postMessage({ id, metodo, caminho: u.pathname + u.search, cabecalhos: cab, corpo }, corpo instanceof ArrayBuffer ? [corpo] : []);
    });
  };
  // app indo para o fundo (trocou de app, bloqueou a tela): salva a cópia do banco já
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && motor.postMessage({ tipo: "fundo" }));
  window.__gesthorApp = { motor };
})();
