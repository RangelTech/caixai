"""QA das telas Vendas, Contas a receber e Empresa (nuvem de dev em :8099)."""
import base64, json, os, subprocess, time, urllib.request, uuid
import websocket

S = os.path.dirname(os.path.abspath(__file__))
B = "http://127.0.0.1:8099"
TK = open(os.path.join(S, "tk.txt")).read().strip()


def api(m, c, corpo=None):
    r = urllib.request.Request(B + c, method=m, data=json.dumps(corpo).encode() if corpo is not None else None, headers={"content-type": "application/json", "authorization": "Bearer " + TK})
    try:
        return json.loads(urllib.request.urlopen(r).read() or b"null")
    except urllib.error.HTTPError as e:
        return {"erro_http": e.code, "corpo": e.read().decode()[:300]}


# vendas no crediário para ter quem dever
cli = {c["nome"]: c["id"] for c in api("GET", "/v1/clientes")}
prods = {p["descricao"]: p["id"] for p in api("GET", "/v1/produtos?limite=50")}
if not (api("GET", "/v1/caixa/atual") or {}).get("sessao"):
    api("POST", "/v1/caixa/abrir", {"valor_abertura": 10000})


def uuid7():
    ms = int(time.time() * 1000)
    h = f"{ms:012x}" + os.urandom(10).hex()
    return f"{h[:8]}-{h[8:12]}-7{h[13:16]}-{'89ab'[int(h[16], 16) % 4]}{h[17:20]}-{h[20:32]}"


for nome, cod, q, venc in [("João da Silva", "Arroz Branco 5kg", 4000, "2026-10-05"), ("Maria Aparecida Souza", "Café Torrado 500g", 3000, "2026-12-15")]:
    r = api("POST", "/v1/vendas", {"id": uuid7(), "cliente_id": cli[nome], "itens": [{"produto_id": prods[cod], "quantidade": q}], "pagamentos": [{"forma": "crediario", "valor": 0}], "crediario": {"parcelas": 2, "primeiro_vencimento": venc}})
    total = None
    if "erro_http" in r:
        # descobre o total e refaz
        preco = [p for p in api("GET", "/v1/produtos?limite=50") if p["descricao"] == cod][0]["preco"]
        total = preco * q // 1000
        r = api("POST", "/v1/vendas", {"id": uuid7(), "cliente_id": cli[nome], "itens": [{"produto_id": prods[cod], "quantidade": q}], "pagamentos": [{"forma": "crediario", "valor": total}], "crediario": {"parcelas": 2, "primeiro_vencimento": venc}})
    print("venda crediário", nome, r.get("total", r))

EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
proc = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9399", "--window-size=1366,860", "--hide-scrollbars", f"--user-data-dir={os.path.join(S, 'edge_qa3')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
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
    for rota, nome in [("/vendas", "vendas"), ("/receber", "receber"), ("/empresa", "empresa")]:
        cdp("Page.navigate", url=f"{B}/?r={nome}#{rota}"); time.sleep(2.5); foto(nome)
    cdp("Page.navigate", url=f"{B}/?r=rec2#/receber"); time.sleep(2.5)
    js("[...document.querySelectorAll('main button')].find(b => b.textContent.includes('João'))?.click()")
    time.sleep(2); foto("receber_painel")
    ws.close()
finally:
    proc.terminate()
