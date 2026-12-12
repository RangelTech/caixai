// Ponte do app (roda na tela, antes do Gesthor): as chamadas /v1 e /local vão para o MOTOR (Web Worker) dentro do
// aparelho, igual o Gesthor do Windows fala com o servidor local. O resto (imagens, sites) segue normal.
(() => {
  // tela de abertura até o motor ficar pronto (abrir o banco no aparelho leva alguns segundos)
  const abertura = document.createElement("div");
  abertura.id = "gesthor-abertura";
  abertura.innerHTML = `<style>
    #gesthor-abertura{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;background:#fafafa;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;transition:opacity .25s ease}
    #gesthor-abertura img{width:72px;height:72px;border-radius:20px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
    #gesthor-abertura p{margin:0;color:#52525b;font-size:15px}
    #gesthor-abertura small{color:#a1a1aa;font-size:13px}
    #gesthor-abertura i{display:block;width:160px;height:3px;border-radius:3px;background:#e4e4e7;overflow:hidden;position:relative}
    #gesthor-abertura i::after{content:"";position:absolute;inset:0;width:40%;background:#18181b;border-radius:3px;animation:ga 1.1s ease-in-out infinite}
    @keyframes ga{0%{transform:translateX(-100%)}100%{transform:translateX(250%)}}
  </style><img src="./icone-256.png" alt=""><p>Abrindo o Gesthor…</p><i></i><small></small>`;
  const montarAbertura = () => document.body ? document.body.appendChild(abertura) : requestAnimationFrame(montarAbertura);
  montarAbertura();
  const fecharAbertura = () => {
    abertura.style.opacity = "0";
    setTimeout(() => abertura.remove(), 260);
  };
  const avisoPrimeira = setTimeout(() => (abertura.querySelector("small").textContent = "Preparando o aparelho. Só na primeira vez demora um pouco."), 6000);
  const motor = new Worker("./motor/motor.worker.js", { type: "module" });
  const esperando = new Map();
  let seq = 0;
  motor.onmessage = (e) => {
    const m = e.data;
    if (m.tipo === "estado") {
      if (m.pronto) (clearTimeout(avisoPrimeira), fecharAbertura());
      return void window.dispatchEvent(new CustomEvent("gesthor:motor", { detail: m }));
    }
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
