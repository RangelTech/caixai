"""QA da força de vendas no celular (390x844): pedido com cliente e produto, salvar, faturar."""
import base64, json, os, subprocess, time, urllib.request
import websocket

S = os.path.dirname(os.path.abspath(__file__))
B = "http://127.0.0.1:8099"
TK = open(os.path.join(S, "tk.txt")).read().strip()
falhas = []


def checar(c, t):
    print(("OK   " if c else "FALHA"), t)
    if not c:
        falhas.append(t)


def api(m, c):
    return json.loads(urllib.request.urlopen(urllib.request.Request(B + c, method=m, headers={"authorization": "Bearer " + TK})).read())


antes = len(api("GET", "/v1/pedidos"))
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
proc = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9399", "--hide-scrollbars", f"--user-data-dir={os.path.join(S, 'edge_mob')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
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

    def clicar(texto, seletor="button"):
        ok = js(f"(()=>{{const b=[...document.querySelectorAll('{seletor}')].find(x=>x.textContent.includes({json.dumps(texto)}));if(b){{b.click();return true}}return false}})()")
        time.sleep(1.2)
        return ok

    def digitar_em(rotulo, texto):
        js(f"(()=>{{const i=document.querySelector('[aria-label={json.dumps(rotulo)}]');i.focus();}})()")
        cdp("Input.insertText", text=texto)
        time.sleep(1.5)

    cdp("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=2, mobile=True)
    cdp("Emulation.setTouchEmulationEnabled", enabled=True)
    cdp("Page.enable"); cdp("Runtime.enable")
    cdp("Page.navigate", url=B + "/"); time.sleep(1)
    js(f"localStorage.setItem('caixai.token', {json.dumps(TK)}); localStorage.removeItem('caixai.fila.vendas')")
    cdp("Page.navigate", url=B + "/?m=1#/pedidos"); time.sleep(2.5)
    foto("mob_pedidos")
    checar(js("document.querySelector('aside').getBoundingClientRect().right") <= 0, "menu lateral escondido no celular")
    checar(clicar("Pedido"), "abriu novo pedido")
    digitar_em("Buscar cliente", "joao")
    checar(clicar("João da Silva"), "escolheu o cliente")
    digitar_em("Buscar produto", "arroz")
    checar(clicar("Arroz Branco"), "adicionou o produto")
    js("document.querySelector('[aria-label=\"Mais\"]').click()"); time.sleep(0.8)
    foto("mob_editor")
    total = js("[...document.querySelectorAll('footer .text-xl')].map(x=>x.textContent)[0]")
    checar(total == "R$ 57,80", f"total do pedido na tela: {total}")
    clicar("Salvar pedido"); time.sleep(1.5)
    depois = api("GET", "/v1/pedidos")
    checar(len(depois) == antes + 1, "pedido gravado")
    foto("mob_lista")
    novo = depois[0]
    clicar(f"Pedido nº {novo['numero']}")
    foto("mob_detalhe")
    checar(clicar("Faturar"), "abriu faturar")
    clicar("Pix")
    checar(clicar("Faturar R$"), "faturou")
    time.sleep(1.5)
    foto("mob_faturado")
    st = api("GET", f"/v1/pedidos/{novo['id']}")
    checar(st["status"] == "faturado" and st["venda_id"], f"pedido faturado com venda ({st['status']})")
    ws.close()
finally:
    proc.terminate()
print("\nRESULTADO:", "TUDO OK" if not falhas else f"FALHAS: {falhas}")
