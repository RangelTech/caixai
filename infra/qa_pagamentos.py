"""QA visual dos pagamentos online (modo teste, sem conta Mercado Pago): tela de configuração, Pix de teste,
Pix com QR no caixa que conclui a venda sozinho, link de parcela que baixa o crediário e Pix na mesa do garçom.
Nuvem dev em :8098 com PGlite novo; Edge headless via CDP."""
import base64, json, os, secrets, subprocess, sys, tempfile, time, urllib.request, uuid
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
B = "http://127.0.0.1:8098"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_pagamentos")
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


def uuid7():
    ms = int(time.time() * 1000)
    b = bytearray(ms.to_bytes(6, "big") + os.urandom(10))
    b[6] = (b[6] & 0x0F) | 0x70
    b[8] = (b[8] & 0x3F) | 0x80
    return str(uuid.UUID(bytes=bytes(b)))


chave = secrets.token_hex(32)
env = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{int(time.time())}"), "CAIXAI_PORTA": "8098", "CAIXAI_CHAVE_FISCAL": chave, "CAIXAI_URL_PUBLICA": B, "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist")}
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
    tk = http("POST", "/v1/empresas", {"empresa": "Padaria do Zé", "nome": "Zé", "email": "ze@pad.com", "senha": "senha-forte-1"})["token"]
    bolo = http("POST", "/v1/produtos", {"descricao": "Bolo de cenoura", "preco": 2500, "controla_estoque": False}, tk)
    cafe = http("POST", "/v1/produtos", {"descricao": "Café coado", "preco": 600, "controla_estoque": False}, tk)
    joao = http("POST", "/v1/clientes", {"nome": "João Silva", "limite_credito": 50000, "telefone": "62999990000"}, tk)["id"]
    http("POST", "/v1/caixa/abrir", {"valor_abertura": 0}, tk)
    v = http("POST", "/v1/vendas", {"id": uuid7(), "cliente_id": joao, "itens": [{"produto_id": bolo["id"], "quantidade": 4000}], "pagamentos": [{"forma": "crediario", "valor": 10000}], "crediario": {"parcelas": 2, "primeiro_vencimento": "2026-12-10"}}, tk)
    checar("erro_http" not in v, "venda no crediário de R$ 100 em 2x para o João")
    http("POST", "/v1/caixa/fechar", {"declarado": {}}, tk)
    http("POST", "/v1/mesas", {"de": 1, "ate": 4, "area": "Salão"}, tk)
    mesa1 = http("GET", "/v1/mesas", None, tk)[0]
    r = http("POST", f"/v1/mesas/{mesa1['id']}/itens", {"itens": [{"produto_id": cafe["id"], "quantidade": 2000}, {"produto_id": bolo["id"], "quantidade": 1000}]}, tk)
    checar("erro_http" not in r, "mesa 1 com 2 cafés e 1 bolo")

    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9448", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(t for t in json.loads(urllib.request.urlopen("http://127.0.0.1:9448/json").read()) if t["type"] == "page"); break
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
        arq = os.path.join(SAIDA, f"pag_{nome}.png")
        open(arq, "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", arq)

    def clicar(texto, contem=False):
        cond = f"b.textContent.includes({json.dumps(texto)})" if contem else f"b.textContent.trim().startsWith({json.dumps(texto)})"
        return js(f"(()=>{{const b=[...document.querySelectorAll('button,a')].filter(b=>!b.disabled).find(b=>{cond});if(b){{b.click();return true}}return false}})()")

    def rotulo(label):
        return js(f"(()=>{{const b=document.querySelector('[aria-label={json.dumps(label)}]');if(b){{b.click();return true}}return false}})()")

    def texto(t):
        return bool(js(f"document.body.innerText.includes({json.dumps(t)})"))

    def tela(largura, altura, movel):
        cdp("Emulation.setDeviceMetricsOverride", width=largura, height=altura, deviceScaleFactor=1, mobile=movel)

    def tecla(nome, cod, txt=""):
        base = {"key": nome, "code": nome, "windowsVirtualKeyCode": cod, "nativeVirtualKeyCode": cod}
        cdp("Input.dispatchKeyEvent", type="keyDown", **base, **({"text": txt} if txt else {}))
        cdp("Input.dispatchKeyEvent", type="keyUp", **base)
        time.sleep(0.6)

    cdp("Page.enable"); cdp("Runtime.enable"); cdp("Network.enable"); cdp("Network.setCacheDisabled", cacheDisabled=True)
    tela(1366, 900, False)
    cdp("Page.navigate", url=f"{B}/?c=1#/"); time.sleep(2)
    js(f"localStorage.setItem('caixai.token', {json.dumps(tk)}); localStorage.removeItem('caixai.pdv.carrinho')")

    # ---------- configuração ----------
    cdp("Page.navigate", url=f"{B}/?c=2#/pagamentos"); time.sleep(3.5)
    foto("1_config")
    checar(texto("Pagamentos online") and texto("Modo teste") and texto("Ligar conta"), "tela de pagamentos abre em modo teste com o campo do token")
    checar(bool(js("[...document.querySelectorAll('nav a, aside a')].some(a=>a.textContent.includes('Pagamentos online'))")), "Pagamentos online aparece no menu")
    clicar("Gerar Pix de teste", True); time.sleep(2.5)
    foto("2_pix_teste")
    checar(bool(js("!!document.querySelector('[aria-label=\"QR Code do Pix\"] svg')")) and texto("R$ 1,00"), "Pix de teste mostra o QR de R$ 1,00")
    clicar("Confirmar pagamento (teste)"); time.sleep(4)
    foto("3_pix_teste_pago")
    checar(not js("!!document.querySelector('[role=dialog]')"), "confirmação do Pix de teste fecha a janela")

    # ---------- caixa ----------
    http("POST", "/v1/caixa/abrir", {"valor_abertura": 0}, tk)
    cdp("Page.navigate", url=f"{B}/?c=3#/pdv"); time.sleep(3)
    cdp("Input.insertText", text=cafe["codigo"]); tecla("Enter", 13, "\r")
    cdp("Input.insertText", text=bolo["codigo"]); tecla("Enter", 13, "\r")
    time.sleep(0.5)
    tecla("F10", 121)
    time.sleep(1)
    clicar("2Pix") or clicar("Pix", True)
    time.sleep(0.6)
    foto("4_pdv_pagamento_pix")
    checar(clicar("Mostrar QR do Pix na tela", True), "botão do QR aparece quando escolhe Pix")
    time.sleep(2.5)
    foto("5_pdv_qr")
    checar(texto("R$ 31,00") and texto("A tela avisa sozinha"), "QR de R$ 31,00 na tela do caixa")
    clicar("Confirmar pagamento (teste)"); time.sleep(5)
    foto("6_pdv_concluida")
    vendas = http("GET", "/v1/vendas", None, tk)
    ult = vendas[0] if isinstance(vendas, list) and vendas else {}
    print("ultima venda:", json.dumps(ult)[:300])
    checar(ult.get("total") == 3100 and ult.get("status") == "concluida", "venda de R$ 31,00 concluída sozinha quando o Pix caiu")

    # ---------- caixa: maquininha (modo teste) ----------
    cdp("Page.navigate", url=f"{B}/?c=3b#/pdv"); time.sleep(3)
    cdp("Input.insertText", text=bolo["codigo"]); tecla("Enter", 13, "\r")
    time.sleep(0.5)
    tecla("F10", 121); time.sleep(1)
    clicar("3Débito") or clicar("Débito", True)
    time.sleep(0.6)
    checar(clicar("Cobrar na maquininha", True), "botão da maquininha no cartão")
    time.sleep(2.5)
    foto("6b_point")
    checar(texto("R$ 25,00") and texto("maquininha"), "tela da maquininha com o valor")
    clicar("Confirmar pagamento (teste)"); time.sleep(5)
    v2 = http("GET", "/v1/vendas", None, tk)
    checar(isinstance(v2, list) and v2[0].get("total") == 2500 and v2[0].get("status") == "concluida", "venda no débito pela maquininha concluída sozinha")

    # ---------- contas a receber: link ----------
    cdp("Page.navigate", url=f"{B}/?c=4#/receber"); time.sleep(3)
    clicar("João Silva", True); time.sleep(2.5)
    foto("7_receber")
    checar(clicar("Mandar link de pagamento", True), "botão de link no recebimento")
    time.sleep(2.5)
    foto("8_receber_link")
    checar(texto("modo teste") or texto("Modo teste"), "link no modo teste explica que o link real vem com a conta ligada")
    clicar("Confirmar pagamento (teste)"); time.sleep(4.5)
    foto("9_receber_pago")
    tits = http("GET", f"/v1/receber/titulos?cliente_id={joao}", None, tk)
    checar(all(t["saldo"] == 0 for t in tits) and texto("pagou pelo link"), "parcelas do João baixadas pelo link pago")

    # ---------- garçom ----------
    tela(1024, 1366, True)
    cdp("Page.navigate", url=f"{B}/?c=5#/mesas"); time.sleep(3.5)
    rotulo("Mesa 1"); time.sleep(2.5)
    clicar("Fechar conta", True); time.sleep(1.5)
    clicar("Pix com QR na tela", True); time.sleep(2.5)
    foto("10_garcom_pix")
    checar(bool(js("!!document.querySelector('[aria-label=\"QR Code do Pix\"]')")), "garçom mostra o QR do Pix no tablet")
    clicar("Confirmar pagamento (teste)"); time.sleep(5)
    foto("11_garcom_fechada")
    m1 = next(m for m in http("GET", "/v1/mesas", None, tk) if m["id"] == mesa1["id"])
    checar(not m1.get("comanda_id"), "mesa 1 livre depois do Pix")
    checar(not erros, "sem erro de JavaScript: " + "; ".join(erros[:3]))
finally:
    try:
        if edge:
            edge.terminate()
    finally:
        nuvem.terminate()
print("\nFALHAS:", falhas if falhas else "nenhuma")
sys.exit(1 if falhas else 0)
