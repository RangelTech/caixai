"""QA visual da página de venda (landing) no computador e no celular (nuvem dev :8089)."""
import base64, json, os, secrets, subprocess, sys, tempfile, time, urllib.request, uuid
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
B = "http://127.0.0.1:8089"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_landing")
os.makedirs(SAIDA, exist_ok=True)
falhas = []


def checar(cond, texto):
    print(("OK   " if cond else "FALHA"), texto)
    if not cond:
        falhas.append(texto)


def http(m, c, corpo=None, tk=None):
    r = urllib.request.Request(B + c, method=m, data=json.dumps(corpo).encode() if corpo is not None else None, headers={"content-type": "application/json", **({"authorization": "Bearer " + tk} if tk else {})})
    try:
        return json.loads(urllib.request.urlopen(r, timeout=60).read() or b"null")
    except urllib.error.HTTPError as e:
        return {"erro_http": e.code, **json.loads(e.read() or b"{}")}


env = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{int(time.time())}"), "CAIXAI_PORTA": "8089", "CAIXAI_CHAVE_FISCAL": secrets.token_hex(32), "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist")}
for k in ("CAIXAI_IA_URL", "CAIXAI_ROTEADOR_URL"):
    env.pop(k, None)
nuvem = subprocess.Popen(["node", os.path.join(REPO, "apps", "api", "dist", "main.js")], cwd=os.path.join(REPO, "apps", "api"), env=env, stdout=open(os.path.join(SAIDA, "nuvem.log"), "w"), stderr=subprocess.STDOUT)
edge = None
try:
    for _ in range(80):
        try:
            urllib.request.urlopen(B + "/v1/saude"); break
        except Exception:
            time.sleep(0.5)
    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9441", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(x for x in json.loads(urllib.request.urlopen("http://127.0.0.1:9441/json").read()) if x["type"] == "page"); break
        except Exception:
            time.sleep(0.2)
    ws = websocket.create_connection(pagina["webSocketDebuggerUrl"], timeout=60)
    n = [0]
    erros = []

    def cdp(m, **pp):
        n[0] += 1
        ws.send(json.dumps({"id": n[0], "method": m, "params": pp}))
        while True:
            x = json.loads(ws.recv())
            if x.get("method") == "Runtime.exceptionThrown":
                erros.append(x["params"]["exceptionDetails"].get("exception", {}).get("description", "?")[:200])
            if x.get("id") == n[0]:
                return x.get("result", x)

    def js(e):
        return cdp("Runtime.evaluate", expression=e, awaitPromise=True, returnByValue=True).get("result", {}).get("value")

    cdp("Page.enable"); cdp("Runtime.enable"); cdp("Network.enable"); cdp("Network.setCacheDisabled", cacheDisabled=True)
    def foto(nome, w, h, movel):
        cdp("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=movel)
        cdp("Page.navigate", url=B + f"/?c={nome}#/"); time.sleep(3.5)
        alt = js("document.documentElement.scrollHeight")
        cdp("Emulation.setDeviceMetricsOverride", width=w, height=min(alt, 9000), deviceScaleFactor=1, mobile=movel)
        time.sleep(1)
        arq = os.path.join(SAIDA, f"landing_{nome}.png")
        open(arq, "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", arq)
    foto("pc", 1440, 900, False)
    txt = js("document.body.innerText") or ""
    checar("O sistema da sua loja" in txt and "Assinar o Negócio" in txt, "landing com planos")
    checar(js("[...document.images].every(i=>i.complete && i.naturalWidth>0)"), "imagens carregaram")
    checar("pay.cakto.com.br/32xg2tb" in (js("[...document.links].map(a=>a.href).join(' ')") or ""), "checkout mensal do Negócio")
    js("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Anual'))?.click()"); time.sleep(0.5)
    checar("pay.cakto.com.br/hatkgov" in (js("[...document.links].map(a=>a.href).join(' ')") or ""), "checkout anual do Negócio")
    foto("cel", 390, 844, True)
    checar(js("document.documentElement.scrollWidth <= 392"), "sem rolagem lateral no celular")
    checar(not erros, "sem erro de JavaScript: " + "; ".join(erros[:3]))
finally:
    for pr in (edge, nuvem):
        try:
            if pr:
                pr.terminate()
        except Exception:
            pass
print("\nFALHAS:", falhas if falhas else "nenhuma")
sys.exit(1 if falhas else 0)
