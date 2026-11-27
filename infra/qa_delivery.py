"""QA visual do delivery: tablet monta o pedido por toque (bairro com taxa, itens), quadro por etapa (preparo, pronto, saiu com
o entregador, entregue com a forma), cliente acompanha no celular pelo link, acerto do dia. Nuvem dev :8092; Edge headless via CDP."""
import base64, json, os, secrets, subprocess, sys, tempfile, time, urllib.request
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
B = "http://127.0.0.1:8092"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_delivery")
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


env = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{int(time.time())}"), "CAIXAI_PORTA": "8092", "CAIXAI_CHAVE_FISCAL": secrets.token_hex(32), "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist")}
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
    tk = http("POST", "/v1/empresas", {"empresa": "Burguer do Zé", "nome": "Zé", "email": "ze@bz.com", "senha": "senha-forte-1"})["token"]
    cat = http("POST", "/v1/categorias", {"nome": "Lanches"}, tk)["id"]
    beb = http("POST", "/v1/categorias", {"nome": "Bebidas"}, tk)["id"]
    for d, p, c in (("X-Burguer", 2500, cat), ("X-Salada", 2800, cat), ("Batata frita", 1900, cat), ("Refrigerante lata", 700, beb)):
        http("POST", "/v1/produtos", {"descricao": d, "preco": p, "categoria_id": c, "controla_estoque": False}, tk)
    combo = http("POST", "/v1/produtos", {"descricao": "Combo Burguer", "preco": 3900, "categoria_id": cat, "controla_estoque": False}, tk)["id"]
    http("PUT", f"/v1/produtos/{combo}/adicionais", {"adicionais": [{"nome": "Coca lata", "preco": 0, "grupo": "Bebida"}, {"nome": "Suco de laranja", "preco": 300, "grupo": "Bebida"}, {"nome": "Bacon", "preco": 400}]}, tk)
    http("PUT", "/v1/delivery/bairros", {"bairros": [{"bairro": "Setor Bueno", "taxa": 800}, {"bairro": "Centro", "taxa": 500}]}, tk)
    http("POST", "/v1/caixa/abrir", {"valor_abertura": 0}, tk)

    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9444", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(x for x in json.loads(urllib.request.urlopen("http://127.0.0.1:9444/json").read()) if x["type"] == "page"); break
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
        arq = os.path.join(SAIDA, f"del_{nome}.png")
        open(arq, "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", arq)

    def texto(t):
        return bool(js(f"document.body.innerText.includes({json.dumps(t)})"))

    def clicar(t, escopo="document"):
        return js(f"(()=>{{const b=[...{escopo}.querySelectorAll('button,a,[role=tab]')].filter(b=>!b.disabled).find(b=>b.textContent.includes({json.dumps(t)}));if(b){{b.click();return true}}return false}})()")

    def rotulo(label):
        return js(f"(()=>{{const b=document.querySelector('[aria-label={json.dumps(label)}]');if(b){{b.click();return true}}return false}})()")

    def preencher(rot, valor):
        js(f"""(()=>{{const l=[...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith({json.dumps(rot)}));const i=l?(l.querySelector('input')||document.getElementById(l.htmlFor)):document.querySelector('input[aria-label={json.dumps(rot)}]');const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(i,{json.dumps(valor)});i.dispatchEvent(new Event('input',{{bubbles:true}}))}})()""")

    def tela(w, h, movel):
        cdp("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=movel)

    def card(num):
        return f"document.querySelector('[aria-label=\"Pedido {num}\"]')"

    cdp("Page.enable"); cdp("Runtime.enable"); cdp("Network.enable"); cdp("Network.setCacheDisabled", cacheDisabled=True)
    tela(1024, 1366, True)
    cdp("Page.navigate", url=B + "/?c=1#/"); time.sleep(2)
    js(f"localStorage.setItem('caixai.token', {json.dumps(tk)})")

    # ---- entregador pela tela ----
    cdp("Page.navigate", url=B + "/?c=2#/delivery"); time.sleep(3)
    checar(bool(js("[...document.querySelectorAll('nav a, aside a')].some(a=>a.textContent.includes('Delivery'))")), "Delivery no menu")
    clicar("Entregadores e bairros"); time.sleep(1.5)
    preencher("Nome do entregador", "Carlos Moto")
    clicar("Adicionar entregador"); time.sleep(2)
    foto("1_configurar")
    checar(texto("Carlos Moto") and texto("R$ 5,00 por entrega"), "entregador cadastrado pela tela")
    checar(bool(js("[...document.querySelectorAll('input')].some(i=>i.value==='Setor Bueno')")), "bairros com taxa aparecem")

    # ---- novo delivery por toque ----
    clicar("Quadro"); time.sleep(1)
    clicar("Novo delivery"); time.sleep(2)
    preencher("Cliente", "Ana Paula")
    preencher("Telefone", "62999990000")
    preencher("Endereço", "Rua 10, 200, ap 3")
    clicar("Setor Bueno · R$ 8,00"); time.sleep(0.5)
    checar(rotulo("Adicionar X-Burguer") and rotulo("Mais um X-Burguer") and rotulo("Adicionar Refrigerante lata"), "itens por toque")
    time.sleep(0.5)
    foto("2_novo")
    checar(texto("R$ 65,00"), "total com a taxa do bairro (2 x 25 + 7 + 8)")
    clicar("Criar pedido"); time.sleep(2.5)
    checar(texto("Pedido 1 criado"), "pedido criado")
    ent = http("GET", "/v1/delivery", None, tk)
    token = ent[0]["token"] if isinstance(ent, list) and ent else ""
    foto("3_quadro_novo")

    # ---- cliente no celular ----
    def ver_cliente(nome):
        tela(390, 844, True)
        cdp("Page.navigate", url=B + f"/?c={time.time()}#/e/{token}"); time.sleep(2.5)
        foto(nome)
        tela(1024, 1366, True)

    ver_cliente("4_cliente_recebido")
    tela(390, 844, True); cdp("Page.navigate", url=B + f"/?c=x#/e/{token}"); time.sleep(2.5)
    checar(texto("Pedido 1") and texto("Olá, Ana!") and texto("Pedido recebido") and texto("R$ 65,00"), "cliente acompanha sem login")
    tela(1024, 1366, True)

    # ---- etapas no quadro ----
    cdp("Page.navigate", url=B + "/?c=3#/delivery"); time.sleep(3)
    js(f"[...{card(1)}.querySelectorAll('button')].find(b=>b.textContent.includes('Começar preparo')).click()"); time.sleep(2)
    js(f"[...{card(1)}.querySelectorAll('button')].find(b=>b.textContent.includes('Pronto')).click()"); time.sleep(2)
    checar(bool(js("document.querySelector('[aria-label=\"Prontos\"]').innerText.includes('#1')")), "card foi para Prontos")
    checar(texto("Rota dos prontos (Setor Bueno)"), "rota dos prontos com o bairro")
    foto("5_pronto")
    js(f"[...{card(1)}.querySelectorAll('button')].find(b=>b.textContent.includes('Carlos')).click()"); time.sleep(2)
    checar(bool(js("document.querySelector('[aria-label=\"Em rota\"]').innerText.includes('#1')")), "saiu com o Carlos (Em rota)")
    ver_cliente("6_cliente_a_caminho")
    tela(390, 844, True); cdp("Page.navigate", url=B + f"/?c=y#/e/{token}"); time.sleep(2.5)
    checar(texto("Carlos está a caminho"), "cliente vê que saiu com o Carlos")
    tela(1024, 1366, True)
    cdp("Page.navigate", url=B + "/?c=4#/delivery"); time.sleep(3)
    js(f"[...{card(1)}.querySelectorAll('button')].find(b=>b.textContent.trim()==='Dinheiro').click()"); time.sleep(2.5)
    foto("7_entregue")
    checar(texto("1 entregue hoje · R$ 65,00"), "entregue e faturado (R$ 65,00)")
    vendas = http("GET", "/v1/vendas", None, tk)
    checar(isinstance(vendas, list) and vendas and vendas[0]["total"] == 6500, "venda de R$ 65,00 com a taxa de entrega")

    clicar("Acerto do dia"); time.sleep(2)
    foto("8_acerto")
    checar(texto("Carlos Moto") and texto("Comissão a pagar") and texto("R$ 5,00"), "acerto do dia com a comissão")
    tela(390, 844, True); cdp("Page.navigate", url=B + f"/?c=z#/e/{token}"); time.sleep(2.5)
    checar(texto("Entregue"), "cliente vê entregue")

    # ---- cliente pede de casa pelo link do cardápio de delivery ----
    tok = http("POST", "/v1/delivery/link", {"ligado": True}, tk)["token"]
    cdp("Page.navigate", url=B + f"/?c=dl#/d/{tok}"); time.sleep(3)
    foto("9_cardapio_delivery")
    checar(texto("Burguer do Zé") and texto("X-Salada"), "cardápio de delivery abre sem login")
    rotulo("Adicionar X-Salada"); rotulo("Adicionar Batata frita"); time.sleep(0.5)
    rotulo("Adicionar Combo Burguer"); time.sleep(0.8)
    checar(texto("Bebida") and texto("Escolha Bebida"), "combo pede a bebida (botão travado até escolher)")
    js("[...document.querySelectorAll('[role=radio]')].find(b=>b.textContent.includes('Suco de laranja'))?.click()"); time.sleep(0.4)
    foto("9b_combo")
    checar(texto("Adicionar · R$ 42,00"), "combo com suco: R$ 42,00")
    js("[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.startsWith('Adicionar ·'))?.click()"); time.sleep(0.6)
    clicar("Ver pedido"); time.sleep(1)
    clicar("Continuar para a entrega"); time.sleep(1)
    preencher("Seu nome", "Marcos Lima")
    preencher("Telefone (WhatsApp)", "62 99777-1234")
    preencher("Endereço", "Rua 20, 45")
    clicar("Centro · R$ 5,00"); time.sleep(0.4)
    foto("10_delivery_dados")
    checar(texto("R$ 94,00"), "total com a entrega do Centro (28 + 19 + 42 + 5)")
    clicar("Fazer pedido"); time.sleep(3)
    foto("11_delivery_acompanhar")
    checar(texto("Olá, Marcos!") and texto("Pedido recebido"), "depois de pedir, o cliente cai no acompanhamento")
    novos = [x for x in http("GET", "/v1/delivery", None, tk) if x.get("coluna") == "novo"]
    checar(any(x["nome"] == "Marcos Lima" and "Pedido pelo site" in (x.get("observacao") or "") for x in novos), "pedido do site aparece em Novos no quadro")
    checar(any(any(i["descricao"] == "Combo Burguer + Suco de laranja" for i in x["itens"]) for x in novos), "combo chega com a bebida escolhida no nome")
    checar(not erros, "sem erro de JavaScript: " + "; ".join(erros[:3]))
finally:
    for p in (edge, nuvem):
        try:
            if p:
                p.terminate()
        except Exception:
            pass
print("\nFALHAS:", falhas if falhas else "nenhuma")
sys.exit(1 if falhas else 0)
