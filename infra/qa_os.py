"""QA visual das ordens de serviço: abrir pela tela, orçar, cliente aprovar pelo link no celular, executar, assinar e entregar."""
import base64, json, os, secrets, subprocess, sys, tempfile, time, urllib.request
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
B = "http://127.0.0.1:8099"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_os")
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


env = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{int(time.time())}"), "CAIXAI_PORTA": "8099", "CAIXAI_CHAVE_FISCAL": secrets.token_hex(32), "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist")}
nuvem = subprocess.Popen(["node", os.path.join(REPO, "apps", "api", "dist", "main.js")], cwd=os.path.join(REPO, "apps", "api"), env=env, stdout=open(os.path.join(SAIDA, "nuvem.log"), "w"), stderr=subprocess.STDOUT)
edge = None
try:
    for _ in range(80):
        try:
            urllib.request.urlopen(B + "/v1/saude"); break
        except Exception:
            time.sleep(0.5)
    tk = http("POST", "/v1/empresas", {"empresa": "Assistência do Zé", "nome": "Zé", "email": "ze@at.com", "senha": "senha-forte-1"})["token"]
    http("POST", "/v1/produtos", {"descricao": "Troca de tela", "preco": 15000, "tipo": "servico"}, tk)
    http("POST", "/v1/produtos", {"descricao": "Tela iPhone 11", "preco": 32000, "controla_estoque": False}, tk)

    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9450", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(t for t in json.loads(urllib.request.urlopen("http://127.0.0.1:9450/json").read()) if t["type"] == "page"); break
        except Exception:
            time.sleep(0.2)
    ws = websocket.create_connection(pagina["webSocketDebuggerUrl"], timeout=60)
    n = [0]
    erros = []

    def cdp(m, **p):
        n[0] += 1
        ws.send(json.dumps({"id": n[0], "method": m, "params": p}))
        while True:
            x = json.loads(ws.recv())
            if x.get("method") == "Runtime.exceptionThrown":
                erros.append(x["params"]["exceptionDetails"].get("exception", {}).get("description", "?")[:200])
            if x.get("id") == n[0]:
                return x.get("result", x)

    def js(e):
        return cdp("Runtime.evaluate", expression=e, awaitPromise=True, returnByValue=True).get("result", {}).get("value")

    def foto(nome):
        arq = os.path.join(SAIDA, f"os_{nome}.png")
        open(arq, "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", arq)

    def clicar(texto):
        return js(f"(()=>{{const b=[...document.querySelectorAll('button,a')].find(b=>b.textContent.includes({json.dumps(texto)}));if(b){{b.click();return true}}return false}})()")

    def digitar(rotulo, valor, tag="input"):
        proto = "HTMLTextAreaElement" if tag == "textarea" else "HTMLInputElement"
        return js(
            "(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim().startsWith(" + json.dumps(rotulo) + "));"
            "const el=l&&(document.getElementById(l.htmlFor)||l.parentElement.querySelector('" + tag + "'));if(!el)return false;"
            "const s=Object.getOwnPropertyDescriptor(" + proto + ".prototype,'value').set;s.call(el," + json.dumps(valor) + ");"
            "el.dispatchEvent(new Event('input',{bubbles:true}));return true})()"
        )

    cdp("Page.enable"); cdp("Runtime.enable"); cdp("Network.enable"); cdp("Network.setCacheDisabled", cacheDisabled=True)
    cdp("Page.navigate", url=f"{B}/?o=0#/"); time.sleep(2)
    js(f"localStorage.setItem('caixai.token', {json.dumps(tk)})")
    cdp("Page.navigate", url=f"{B}/?o=1#/os"); time.sleep(3.5)
    clicar("Nova OS"); time.sleep(1)
    checar(all([digitar("Cliente", "Maria Souza"), digitar("WhatsApp", "62999990000"), digitar("Equipamento", "iPhone 11"), digitar("Defeito", "Tela quebrada, touch não responde", "textarea")]), "preenche a nova OS")
    foto("1_nova")
    clicar("Abrir OS"); time.sleep(2.5)
    checar(bool(js("document.body.innerText.includes('OS 1 · iPhone 11')")), "OS 1 aberta e painel mostrado")
    for termo, nome in [("troca", "Troca de tela"), ("tela iph", "Tela iPhone 11")]:
        digitar("Adicionar serviço ou peça", termo); time.sleep(1.5)
        clicar(nome); time.sleep(1.5)
    checar(bool(js("document.body.innerText.includes('R$ 470,00')")), "orçamento soma serviço e peça (R$ 470,00)")
    clicar("Mandar orçamento"); time.sleep(2)
    foto("2_orcamento")
    checar(bool(js("document.body.innerText.includes('Enviar no WhatsApp')")), "botão de WhatsApp com o link")
    link = js("[...document.querySelectorAll('a')].find(a=>a.textContent.includes('Enviar no WhatsApp')).href")
    checar("wa.me/5562999990000" in (link or "") and "%2F%23%2Fo%2F" in (link or ""), "mensagem do WhatsApp leva o link do orçamento")
    token = http("GET", "/v1/os?status=abertas", None, tk)[0]["id"]
    tok = http("GET", f"/v1/os/{token}", None, tk)["token"]

    # cliente no celular
    cdp("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=1, mobile=True)
    cdp("Page.navigate", url=f"{B}/?o=2#/o/{tok}"); time.sleep(3.5)
    js("""(()=>{const i=document.querySelector('input[aria-label="Seu nome"]');const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(i,'Maria');i.dispatchEvent(new Event('input',{bubbles:true}))})()""")
    foto("3_cliente_orcamento")
    clicar("Aprovar o orçamento"); time.sleep(2)
    foto("4_cliente_aprovou")
    checar(bool(js("document.body.innerText.includes('Orçamento aprovado')")), "cliente aprova pelo celular")

    # loja executa e entrega
    cdp("Emulation.setDeviceMetricsOverride", width=1024, height=1366, deviceScaleFactor=1, mobile=True)
    cdp("Page.navigate", url=f"{B}/?o=3#/os"); time.sleep(3.5)
    js("[...document.querySelectorAll('main button')].find(b=>b.textContent.includes('OS 1'))?.click()"); time.sleep(2.5)
    checar(bool(js("document.body.innerText.includes('Aprovado por Maria')")), "loja vê quem aprovou")
    clicar("Começar o serviço"); time.sleep(1.5)
    clicar("Serviço pronto"); time.sleep(1.5)
    clicar("Entregar ao cliente"); time.sleep(1)
    r = js("(()=>{const c=document.querySelector('canvas[aria-label=\"Assinatura do cliente\"]');c.scrollIntoView();const b=c.getBoundingClientRect();return [b.left,b.top,b.width,b.height]})()")
    x0, y0, w, h = r
    cdp("Input.dispatchMouseEvent", type="mousePressed", x=x0 + 30, y=y0 + h / 2, button="left", clickCount=1)
    for k in range(1, 20):
        cdp("Input.dispatchMouseEvent", type="mouseMoved", x=x0 + 30 + k * 15, y=y0 + h / 2 + (12 if k % 2 else -12), button="left", buttons=1)
    cdp("Input.dispatchMouseEvent", type="mouseReleased", x=x0 + 320, y=y0 + h / 2, button="left", clickCount=1)
    time.sleep(0.6)
    foto("5_assinatura")
    clicar("Pix"); time.sleep(3)
    foto("6_entregue")
    d = http("GET", f"/v1/os/{token}", None, tk)
    checar(d.get("status") == "entregue" and d.get("venda_id") and (d.get("assinatura") or "").startswith("data:image/png"), "OS entregue com assinatura e venda")
    checar(not erros, f"sem erro de JavaScript {erros[:2]}")
    ws.close()
finally:
    if edge:
        edge.kill()
    nuvem.kill()
print("FALHAS:", falhas if falhas else "nenhuma")
