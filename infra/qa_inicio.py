"""QA visual da tela Início: resumo de hoje e primeiros passos do dono (nuvem dev :8091, Edge headless via CDP)."""
import base64, json, os, secrets, subprocess, sys, tempfile, time, urllib.request, uuid
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
B = "http://127.0.0.1:8091"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_inicio")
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


env = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{int(time.time())}"), "CAIXAI_PORTA": "8091", "CAIXAI_CHAVE_FISCAL": secrets.token_hex(32), "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist")}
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
    tk = http("POST", "/v1/empresas", {"empresa": "Empório da Lu", "nome": "Luana Prado", "email": "lu@emp.com", "senha": "senha-forte-1"})["token"]
    p = http("POST", "/v1/produtos", {"descricao": "Queijo minas", "preco": 3290}, tk)["id"]
    http("POST", "/v1/caixa/abrir", {"valor_abertura": 0}, tk)
    for q in (1000, 2000, 3000):
        http("POST", "/v1/vendas", {"id": str(uuid.uuid4()), "itens": [{"produto_id": p, "quantidade": q}], "pagamentos": [{"forma": "pix", "valor": 3290 * q // 1000}]}, tk)
    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9443", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(x for x in json.loads(urllib.request.urlopen("http://127.0.0.1:9443/json").read()) if x["type"] == "page"); break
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
    cdp("Page.navigate", url=B + "/?c=2#/"); time.sleep(3.5)
    arq = os.path.join(SAIDA, "inicio.png")
    open(arq, "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
    print("print", arq)
    txt = js("document.body.innerText") or ""
    checar("R$ 197,40" in txt and "Ticket médio" in txt, "resumo de hoje (3 vendas, R$ 197,40)")
    checar("Primeiros passos" in txt and "2 de " in txt, "primeiros passos com 2 feitos")
    checar("Instalar o Caixaí no computador do caixa" in txt, "passo de instalar o app")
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
