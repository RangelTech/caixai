"""QA da frente de caixa: digita pelo teclado (CDP) como um operador."""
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


EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
proc = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9399", "--window-size=1366,860", "--hide-scrollbars", f"--user-data-dir={os.path.join(S, 'edge_qa')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(50):
        try:
            pagina = next(t for t in json.loads(urllib.request.urlopen("http://127.0.0.1:9399/json").read()) if t["type"] == "page")
            break
        except Exception:
            time.sleep(0.2)
    ws = websocket.create_connection(pagina["webSocketDebuggerUrl"], timeout=30)
    n = [0]

    def cdp(metodo, **p):
        n[0] += 1
        ws.send(json.dumps({"id": n[0], "method": metodo, "params": p}))
        while True:
            m = json.loads(ws.recv())
            if m.get("id") == n[0]:
                return m.get("result", m)

    def foto(nome):
        open(os.path.join(S, f"qa_{nome}.png"), "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", nome)

    def js(expr):
        return cdp("Runtime.evaluate", expression=expr, awaitPromise=True, returnByValue=True).get("result", {}).get("value")

    TECLAS = {"Enter": (13, "\r"), "F10": (121, ""), "F2": (113, ""), "Escape": (27, "")}

    def tecla(nome):
        cod, txt = TECLAS[nome]
        base = {"key": nome, "code": nome, "windowsVirtualKeyCode": cod, "nativeVirtualKeyCode": cod}
        cdp("Input.dispatchKeyEvent", type="keyDown", **base, **({"text": txt} if txt else {}))
        cdp("Input.dispatchKeyEvent", type="keyUp", **base)
        time.sleep(0.6)

    def digitar(t):
        cdp("Input.insertText", text=t)
        time.sleep(0.2)

    cdp("Page.enable"); cdp("Runtime.enable")
    cdp("Page.navigate", url=f"{B}/#/"); time.sleep(1)
    js(f"localStorage.setItem('caixai.token', {json.dumps(TK)}); localStorage.removeItem('caixai.pdv.carrinho')")
    # garante caixa fechado no início
    atual = api("GET", "/v1/caixa/atual")
    if atual.get("sessao"):
        api("POST", "/v1/caixa/fechar", {"declarado": {}})
    cdp("Page.navigate", url=f"{B}/#/pdv"); time.sleep(2)
    foto("pdv_fechado")
    # abre pelo teclado: digita o troco inicial e clica em Abrir
    digitar("100,00")
    js("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Abrir caixa')).click()")
    time.sleep(2)
    for cod in ["2*7894900011517", "4", "6"]:  # 2 refrigerantes, arroz, café
        digitar(cod); tecla("Enter")
    digitar("1"); tecla("Enter")  # pão por peso: pede o peso
    time.sleep(0.5)
    foto("pdv_peso")
    digitar("0,412"); tecla("Enter")
    foto("pdv_itens")
    total = js("document.querySelector('aside .text-5xl')?.textContent")
    print("total na tela:", total)
    tecla("F10")
    digitar("100,00"); tecla("Enter")
    foto("pdv_pagamento")
    tecla("Enter")
    time.sleep(1.5)
    foto("pdv_concluida")
    ultima = api("GET", "/v1/vendas")
    print("ultima venda:", ultima[0] if isinstance(ultima, list) and ultima else ultima)
    ws.close()
finally:
    proc.terminate()
