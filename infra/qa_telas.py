"""QA visual do Caixaí: cadastra dados de exemplo pela API e tira prints logado (Edge headless via CDP)."""
import base64, json, os, subprocess, sys, time, urllib.request
import websocket

S = os.path.dirname(os.path.abspath(__file__))
B = "http://127.0.0.1:8099"
TK = open(os.path.join(S, "tk.txt")).read().strip()


def api(m, c, corpo=None):
    r = urllib.request.Request(B + c, method=m, data=json.dumps(corpo).encode() if corpo is not None else None,
                               headers={"content-type": "application/json", "authorization": "Bearer " + TK})
    try:
        return json.loads(urllib.request.urlopen(r).read() or b"null")
    except urllib.error.HTTPError as e:
        print("ERRO", m, c, e.code, e.read()[:200]); return None


if "--sem-dados" not in sys.argv:
    cat = {c["nome"]: c["id"] for c in api("GET", "/v1/categorias")}
    produtos = [
        ("Pão Francês", "KG", True, 1990, 800, "Padaria", [], 3000),
        ("Bolo de Fubá", "UN", False, 1800, 750, "Padaria", [], 4000),
        ("Refrigerante Cola 2L", "UN", False, 949, 540, "Bebidas", ["7894900011517"], 12000),
        ("Água Mineral 500ml", "UN", False, 300, 120, "Bebidas", ["7896004000010"], 24000),
        ("Arroz Branco 5kg", "UN", False, 2890, 2150, "Mercearia", ["7896006711117"], 6000),
        ("Feijão Carioca 1kg", "UN", False, 899, 610, "Mercearia", [], 10000),
        ("Café Torrado 500g", "UN", False, 1990, 1380, "Mercearia", [], 8000),
        ("Detergente Neutro 500ml", "UN", False, 299, 150, "Limpeza", [], 12000),
    ]
    ids = {}
    for d, u, peso, preco, custo, c, cods, minimo in produtos:
        r = api("POST", "/v1/produtos", {"descricao": d, "unidade": u, "por_peso": peso, "preco": preco, "custo": custo, "categoria_id": cat[c], "codigos": cods, "estoque_minimo": minimo})
        ids[d] = r["id"] if r else None
    entradas = {"Pão Francês": 8500, "Bolo de Fubá": 6000, "Refrigerante Cola 2L": 9000, "Água Mineral 500ml": 48000, "Arroz Branco 5kg": 15000, "Feijão Carioca 1kg": 22000, "Café Torrado 500g": 5000, "Detergente Neutro 500ml": 30000}
    api("POST", "/v1/estoque/movimentos", {"tipo": "entrada", "itens": [{"produto_id": ids[k], "quantidade": v} for k, v in entradas.items()]})
    for n, doc, tel, lim in [("João da Silva", "529.982.247-25", "11987654321", 50000), ("Maria Aparecida Souza", "", "11912345678", 30000), ("Padaria Estrela Ltda", "11.222.333/0001-81", "1134567890", 0)]:
        api("POST", "/v1/clientes", {"nome": n, "documento": doc, "telefone": tel, "limite_credito": lim})
    api("POST", "/v1/fornecedores", {"nome": "Distribuidora Sul", "documento": "11.444.777/0001-61", "telefone": "1140028922"})

EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
proc = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9399", "--window-size=1366,860", "--hide-scrollbars", f"--user-data-dir={os.path.join(S, 'edge_qa')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(50):
        try:
            alvos = json.loads(urllib.request.urlopen("http://127.0.0.1:9399/json").read())
            pagina = next(t for t in alvos if t["type"] == "page")
            break
        except Exception:
            time.sleep(0.2)
    ws = websocket.create_connection(pagina["webSocketDebuggerUrl"], timeout=30)
    n = [0]

    def cdp(metodo, **params):
        n[0] += 1
        ws.send(json.dumps({"id": n[0], "method": metodo, "params": params}))
        while True:
            m = json.loads(ws.recv())
            if m.get("id") == n[0]:
                return m.get("result", m)

    def ir(rota, espera=1.5):
        cdp("Page.navigate", url=f"{B}/#{rota}")
        time.sleep(espera)

    def foto(nome):
        img = cdp("Page.captureScreenshot", format="png")["data"]
        open(os.path.join(S, f"qa_{nome}.png"), "wb").write(base64.b64decode(img))
        print("print", nome)

    def js(expr):
        return cdp("Runtime.evaluate", expression=expr, awaitPromise=True, returnByValue=True).get("result", {}).get("value")

    cdp("Page.enable"); cdp("Runtime.enable")
    ir("/", 1)
    js(f"localStorage.setItem('caixai.token', {json.dumps(TK)})")
    for rota, nome in [("/", "inicio"), ("/produtos", "produtos"), ("/estoque", "estoque"), ("/clientes", "clientes")]:
        ir(rota, 2)
        foto(nome)
    # abre o painel de um produto e o de entrada de mercadoria
    ir("/produtos", 2)
    js("[...document.querySelectorAll('main button')].find(b => b.textContent.includes('Refrigerante')).click()")
    time.sleep(1.5); foto("produto_painel")
    ir("/estoque", 2)
    js("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Abaixo do mínimo')).click()")
    time.sleep(1.5); foto("estoque_alerta")
    erros = js("JSON.stringify(window.__erros || [])")
    ws.close()
finally:
    proc.terminate()
