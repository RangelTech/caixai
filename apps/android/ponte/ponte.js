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
    #gesthor-abertura small{color:#a1a1aa;font-size:13px;padding:0 24px;text-align:center}
    #gesthor-abertura i{display:block;width:160px;height:3px;border-radius:3px;background:#e4e4e7;overflow:hidden;position:relative}
    #gesthor-abertura i::after{content:"";position:absolute;inset:0;width:40%;background:#18181b;border-radius:3px;animation:ga 1.1s ease-in-out infinite}
    @keyframes ga{0%{transform:translateX(-100%)}100%{transform:translateX(250%)}}
  </style><img src="./icone-256.png" alt=""><p>Abrindo o Gesthor…</p><i></i><small></small>`;
  const montarAbertura = () => document.body ? document.body.appendChild(abertura) : requestAnimationFrame(montarAbertura);
  montarAbertura();
  const fecharAbertura = () => {
    abertura.style.opacity = "0";
    setTimeout(() => abertura.remove(), 260);
    avisarMemoria();
  };
  // T2 (spec 97 §4): o mínimo é 4 GB de memória. Abaixo disso o app funciona, mas avisa uma vez que pode ficar lento.
  function avisarMemoria() {
    const gb = navigator.deviceMemory;
    if (!gb || gb >= 4 || localStorage.getItem("gesthor-aviso-memoria")) return;
    localStorage.setItem("gesthor-aviso-memoria", "1");
    const a = document.createElement("div");
    a.setAttribute("role", "status");
    a.style.cssText = "position:fixed;left:16px;right:16px;bottom:max(env(safe-area-inset-bottom),16px);z-index:2147483646;display:flex;gap:12px;align-items:flex-start;padding:14px 16px;border-radius:16px;background:#fffbeb;border:1px solid #fde68a;color:#78350f;font:15px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.08)";
    a.innerHTML = '<span style="flex:1">Este aparelho tem ' + gb + ' GB de memória. O Gesthor pede no mínimo 4 GB: pode ficar lento, principalmente sem internet.</span><button type="button" style="border:0;background:none;color:#78350f;font:600 14px system-ui;padding:2px 4px">Entendi</button>';
    a.querySelector("button").onclick = () => a.remove();
    document.body.appendChild(a);
  }
  const avisoPrimeira = setTimeout(() => (abertura.querySelector("small").textContent = "Preparando o aparelho. Só na primeira vez demora um pouco."), 6000);
  const motor = new Worker("./motor/motor.worker.js", { type: "module" });
  const esperando = new Map();
  let avisouVelha = false;
  let seq = 0;
  motor.onmessage = (e) => {
    const m = e.data;
    if (m.tipo === "licenca") return void window.dispatchEvent(new CustomEvent("gesthor:licenca", { detail: m.resultado }));
    if (m.tipo === "estado") {
      if (m.pronto) (clearTimeout(avisoPrimeira), fecharAbertura());
      // aparelho desativado pelo dono: tudo apagado; volta para a ativação
      // (volta para o início: sem isso ficava na rota em que estava, ex. o cardápio da mesa, com "QR não vale")
      if (m.apagado) (localStorage.clear(), sessionStorage.clear(), location.replace(location.pathname));
      // a nuvem recusou esta versão (T18): avisa uma vez e já procura a atualização
      if (m.atualizarApp && !avisouVelha) {
        avisouVelha = true;
        window.dispatchEvent(new CustomEvent("gesthor:atualizacao", { detail: { tipo: "obrigatoria", versao: "" } }));
        setTimeout(() => void conferirAtualizacao(), 0);
      }
      if (m.atualizarApp === false) avisouVelha = false;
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

  // ---------------- atualização (OTA, spec 97 §4.7) ----------------
  // Telas e regras: pacote novo baixado e conferido (sha256), trocado só na PRÓXIMA abertura (nunca no meio de uma
  // venda); se a versão nova não abrir, o atualizador volta sozinho para a anterior (notifyAppReady não chega).
  // Casca nativa: o app avisa e abre o download do APK novo (o Android pede o toque em "Atualizar").
  const P = window.Capacitor?.Plugins ?? {};
  const NUVEM = location.hostname === "localhost" ? "https://gesthor.rangeltech.net" : location.origin;
  P.CapacitorUpdater?.notifyAppReady?.().catch(() => undefined);
  // Pacote agendado e o app foi fechado à força (ou o Android o matou) sem passar pelo segundo plano: o plugin só
  // troca no segundo plano, então a troca nunca acontecia. Aplica aqui, ainda na abertura (antes de qualquer venda).
  (async () => {
    try {
      const prox = await P.CapacitorUpdater?.getNextBundle?.();
      const cur = await P.CapacitorUpdater?.current?.();
      if (prox?.id && prox.id !== "builtin" && prox.id !== cur?.bundle?.id && prox.status !== "error") await P.CapacitorUpdater.set({ id: prox.id });
    } catch {}
  })();
  const maior = (a, b) => {
    const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return false;
  };
  async function conferirAtualizacao() {
    try {
      const novo = await (await original(`${NUVEM}/v1/app/android`)).json();
      const nativa = (await P.App?.getInfo?.())?.version ?? "0.0.0";
      const cur = await P.CapacitorUpdater?.current?.();
      const web = cur?.bundle?.version && cur.bundle.version !== "builtin" ? cur.bundle.version : nativa;
      if (novo.web && P.CapacitorUpdater && maior(novo.web.versao, web)) {
        const b = await P.CapacitorUpdater.download({ url: novo.web.url, version: novo.web.versao, ...(novo.web.sha256 ? { checksum: novo.web.sha256 } : {}) });
        await P.CapacitorUpdater.next({ id: b.id });
        window.dispatchEvent(new CustomEvent("gesthor:atualizacao", { detail: { tipo: "telas", versao: novo.web.versao } }));
      }
      if (novo.apk && maior(novo.apk.versao, nativa)) window.dispatchEvent(new CustomEvent("gesthor:atualizacao", { detail: { tipo: "apk", versao: novo.apk.versao, url: novo.apk.url } }));
    } catch {}
  }
  window.__gesthorApp.abrirApk = (url) => (P.Browser?.open ? P.Browser.open({ url }) : window.open(url, "_blank"));
  setTimeout(conferirAtualizacao, 20_000);
  setInterval(conferirAtualizacao, 6 * 3600_000);
})();
