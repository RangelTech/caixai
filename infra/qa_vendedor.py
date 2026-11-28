"""QA visual da força de vendas no tablet e no celular: meu mês, carteira, cliente, pedir de novo (nuvem dev :8088)."""
import base64, json, os, secrets, subprocess, sys, tempfile, time, urllib.request, uuid
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
B = "http://127.0.0.1:8088"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_vendedor")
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


env = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{int(time.time())}"), "CAIXAI_PORTA": "8088", "CAIXAI_CHAVE_FISCAL": secrets.token_hex(32), "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist")}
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
    tk = http("POST", "/v1/empresas", {"empresa": "Distribuidora Rangel", "nome": "Vera Lima", "email": "vera@dist.com", "senha": "senha-forte-1"})["token"]
    eu = http("GET", "/v1/eu", None, tk)
    arroz = http("POST", "/v1/produtos", {"descricao": "Arroz tipo 1 5kg", "preco": 2590, "controla_estoque": False}, tk)["id"]
    cafe = http("POST", "/v1/produtos", {"descricao": "Café torrado 500g", "preco": 1890, "controla_estoque": False}, tk)["id"]
    oleo = http("POST", "/v1/produtos", {"descricao": "Óleo de soja 900ml", "preco": 790, "controla_estoque": False}, tk)["id"]
    m = http("POST", "/v1/clientes", {"nome": "Mercadinho Bom Preço", "telefone": "62999990000"}, tk)["id"]
    http("POST", "/v1/clientes", {"nome": "Padaria Central"}, tk)
    http("POST", "/v1/caixa/abrir", {"valor_abertura": 0}, tk)
    for itens, valor in (([{"produto_id": arroz, "quantidade": 2000}, {"produto_id": cafe, "quantidade": 3000}], 10850), ([{"produto_id": cafe, "quantidade": 2000}, {"produto_id": oleo, "quantidade": 6000}], 8520)):
        http("POST", "/v1/vendas", {"id": str(uuid.uuid4()), "cliente_id": m, "itens": itens, "pagamentos": [{"forma": "pix", "valor": valor}]}, tk)
    http("PUT", "/v1/vendedor/metas", {"usuario_id": eu["usuario"]["id"], "valor": 5000000, "comissao_bp": 300}, tk)
    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9440", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(x for x in json.loads(urllib.request.urlopen("http://127.0.0.1:9440/json").read()) if x["type"] == "page"); break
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
    def tela(w, h, movel):
        cdp("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=movel)

    def foto(nome):
        arq = os.path.join(SAIDA, f"vend_{nome}.png")
        open(arq, "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", arq)

    def clicar(t):
        return js(f"(()=>{{const b=[...document.querySelectorAll('button,a')].filter(b=>!b.disabled).find(b=>b.textContent.includes({json.dumps(t)}));if(b){{b.click();return true}}return false}})()")

    def texto(t):
        return t in (js("document.body.innerText") or "")

    tela(1366, 1024, True)
    cdp("Page.navigate", url=B + "/?c=2#/vendedor"); time.sleep(3.5)
    checar(texto("Força de vendas") and texto("Vendido no mês") and texto("de R$ 50.000,00"), "meu mês com meta")
    checar(bool(js("[...document.querySelectorAll('nav a, aside a')].some(a=>a.textContent.includes('Força de vendas'))")), "Força de vendas no menu")
    clicar("Todos os clientes"); time.sleep(1.5)
    clicar("Mercadinho Bom Preço"); time.sleep(2.5)
    foto("1_cliente_tablet")
    checar(texto("O que ele mais compra") and texto("Café torrado 500g") and texto("2 compras"), "resumo do cliente")
    clicar("Pedir de novo"); time.sleep(2.5)
    foto("2_pedir_de_novo")
    corpo = js("[...document.querySelectorAll('[role=dialog]')].map(d=>d.innerText).join(' ')") or ""
    checar("Óleo de soja 900ml" in corpo and "Café torrado 500g" in corpo, "pedir de novo traz os itens do último pedido")
    clicar("Salvar pedido"); time.sleep(2.5)
    checar(texto("Pedido enviado"), "pedido salvo pela força de vendas")
    peds = http("GET", "/v1/pedidos", None, tk)
    checar(isinstance(peds, list) and len(peds) == 1 and peds[0]["total"] == 2 * 1890 + 6 * 790, "pedido gravado com o total certo")
    clicar("O que oferecer?"); time.sleep(2)
    checar(texto("IA ainda não está ligada"), "sem IA no ambiente de teste: mensagem clara")
    tela(390, 844, True)
    cdp("Page.navigate", url=B + "/?c=3#/vendedor"); time.sleep(3)
    clicar("Todos os clientes"); time.sleep(1.2)
    clicar("Mercadinho Bom Preço"); time.sleep(2.5)
    foto("3_cliente_celular")
    checar(js("document.documentElement.scrollWidth <= 392") and texto("Pedir de novo"), "celular sem rolagem lateral, cliente aberto")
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
