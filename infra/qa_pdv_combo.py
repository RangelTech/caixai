"""QA do combo na frente de caixa pelo teclado: lê o código, a janela de adicionais abre, números marcam, Enter lança (nuvem dev :8090)."""
import base64, json, os, secrets, subprocess, sys, tempfile, time, urllib.request, uuid
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
B = "http://127.0.0.1:8090"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_pdv_combo")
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


env = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{int(time.time())}"), "CAIXAI_PORTA": "8090", "CAIXAI_CHAVE_FISCAL": secrets.token_hex(32), "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist")}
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
    tk = http("POST", "/v1/empresas", {"empresa": "Café da Praça", "nome": "Rui", "email": "rui@cp.com", "senha": "senha-forte-1"})["token"]
    combo = http("POST", "/v1/produtos", {"descricao": "Combo Café", "preco": 1000, "controla_estoque": False}, tk)
    http("PUT", f"/v1/produtos/{combo['id']}/adicionais", {"adicionais": [{"nome": "Pão de queijo", "preco": 0, "grupo": "Acompanha"}, {"nome": "Bolo", "preco": 200, "grupo": "Acompanha"}, {"nome": "Leite vegetal", "preco": 150}]}, tk)
    http("POST", "/v1/caixa/abrir", {"valor_abertura": 0}, tk)
    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9442", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(x for x in json.loads(urllib.request.urlopen("http://127.0.0.1:9442/json").read()) if x["type"] == "page"); break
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
    cdp("Page.navigate", url=B + "/?c=1#/"); time.sleep(2)
    js(f"localStorage.setItem('caixai.token', {json.dumps(tk)})")
    js("localStorage.removeItem('caixai.pdv.carrinho')")
    cdp("Page.navigate", url=B + "/?c=2#/pdv"); time.sleep(3)

    def tecla(k, cod, txt=""):
        base = {"key": k, "code": k, "windowsVirtualKeyCode": cod, "nativeVirtualKeyCode": cod}
        cdp("Input.dispatchKeyEvent", type="keyDown", **base, **({"text": txt} if txt else {}))
        cdp("Input.dispatchKeyEvent", type="keyUp", **base)
        time.sleep(0.5)

    cdp("Input.insertText", text=combo["codigo"]); tecla("Enter", 13, "\r"); time.sleep(1.2)
    txt = js("document.querySelector('[role=dialog]')?.innerText") or ""
    checar("Escolha Acompanha" in txt, "janela de adicionais abre pedindo o acompanhamento")
    tecla("2", 50, "2"); tecla("3", 51, "3")
    arq = os.path.join(SAIDA, "pdv_combo.png")
    open(arq, "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
    print("print", arq)
    checar("Lançar R$ 13,50" in (js("document.querySelector('[role=dialog]')?.innerText") or ""), "números marcam Bolo e Leite (R$ 13,50)")
    tecla("Enter", 13, "\r"); time.sleep(1)
    corpo = js("document.body.innerText") or ""
    checar("Combo Café + Bolo, Leite vegetal" in corpo and not js("!!document.querySelector('[role=dialog]')"), "item lançado com os adicionais no carrinho")
    checar(js("document.querySelector('aside .text-5xl')?.textContent") == "R$ 13,50", "total R$ 13,50")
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
