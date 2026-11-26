"""QA visual de Contas a pagar e Fluxo de caixa (nuvem de dev :8099)."""
import base64, json, os, subprocess, time, urllib.request
import websocket

S = os.path.dirname(os.path.abspath(__file__))
B = "http://127.0.0.1:8099"
TK = open(os.path.join(S, "tk.txt")).read().strip()


def api(m, c, corpo=None):
    r = urllib.request.Request(B + c, method=m, data=json.dumps(corpo).encode() if corpo is not None else None, headers={"content-type": "application/json", "authorization": "Bearer " + TK})
    try:
        return json.loads(urllib.request.urlopen(r).read() or b"null")
    except urllib.error.HTTPError as e:
        return {"erro_http": e.code, "corpo": e.read().decode()[:200]}


forn = api("GET", "/v1/fornecedores")[0]["id"]
cat = api("POST", "/v1/financeiro/categorias", {"nome": "Fornecedores"})
cat = cat.get("id") or [c for c in api("GET", "/v1/financeiro/categorias") if c["nome"] == "Fornecedores"][0]["id"]
if not api("GET", "/v1/pagar")["contas"]:
    print(api("POST", "/v1/pagar", {"descricao": "Compra de bebidas", "fornecedor_id": forn, "categoria_id": cat, "valor": 184000, "vencimento": "2026-11-20", "parcelas": 3, "documento": "NF 8812"}))
    print(api("POST", "/v1/pagar", {"descricao": "Aluguel da loja", "valor": 320000, "vencimento": "2026-12-05", "repetir_meses": 6}))
    print(api("POST", "/v1/pagar", {"descricao": "Conta de luz", "valor": 41270, "vencimento": "2026-11-28"}))

EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
proc = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9399", "--window-size=1366,860", "--hide-scrollbars", f"--user-data-dir={os.path.join(S, 'edge_qa4')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(50):
        try:
            pagina = next(t for t in json.loads(urllib.request.urlopen("http://127.0.0.1:9399/json").read()) if t["type"] == "page"); break
        except Exception:
            time.sleep(0.2)
    ws = websocket.create_connection(pagina["webSocketDebuggerUrl"], timeout=30)
    n = [0]

    def cdp(m, **p):
        n[0] += 1
        ws.send(json.dumps({"id": n[0], "method": m, "params": p}))
        while True:
            x = json.loads(ws.recv())
            if x.get("id") == n[0]:
                return x.get("result", x)

    def js(e):
        return cdp("Runtime.evaluate", expression=e, awaitPromise=True, returnByValue=True).get("result", {}).get("value")

    def foto(nome):
        open(os.path.join(S, f"qa_{nome}.png"), "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", nome)

    cdp("Page.enable"); cdp("Runtime.enable")
    cdp("Page.navigate", url=B + "/"); time.sleep(1)
    js(f"localStorage.setItem('caixai.token', {json.dumps(TK)})")
    for rota in ["pagar", "fluxo"]:
        cdp("Page.navigate", url=f"{B}/?r={rota}#/{rota}"); time.sleep(2.5); foto(rota)
    cdp("Page.navigate", url=f"{B}/?r=p2#/pagar"); time.sleep(2.5)
    js("[...document.querySelectorAll('main button')].find(b=>b.textContent.includes('Compra de bebidas'))?.click()"); time.sleep(1.5); foto("pagar_painel")
    ws.close()
finally:
    proc.terminate()
