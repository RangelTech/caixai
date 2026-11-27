"""QA visual da food: cardápio do QR no celular (pede, chama garçom, pede conta), garçom no tablet (mesas, lançar, entregar,
fechar conta), cozinha (avançar pedido) e folha de QR. Nuvem dev em :8099 com PGlite novo; Edge headless via CDP."""
import base64, json, os, secrets, subprocess, sys, tempfile, time, urllib.request
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
B = "http://127.0.0.1:8099"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_food")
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
    tk = http("POST", "/v1/empresas", {"empresa": "Bar do Zé", "nome": "Zé", "email": "ze@bar.com", "senha": "senha-forte-1"})["token"]
    cats = {n: http("POST", "/v1/categorias", {"nome": n}, tk)["id"] for n in ["Bebidas", "Lanches", "Porções"]}
    prods = [("Chopp 300ml", 1200, "Bebidas", "bar"), ("Caipirinha", 1800, "Bebidas", "bar"), ("Água 500ml", 500, "Bebidas", None), ("Refrigerante lata", 700, "Bebidas", None),
             ("X-Burguer", 3200, "Lanches", "cozinha"), ("X-Salada", 3400, "Lanches", "cozinha"), ("Batata frita", 2900, "Porções", "cozinha"), ("Calabresa acebolada", 3900, "Porções", "cozinha")]
    for d, p, c, s in prods:
        pid = http("POST", "/v1/produtos", {"descricao": d, "preco": p, "categoria_id": cats[c], "setor": s, "controla_estoque": False}, tk)["id"]
        if d == "Calabresa acebolada":
            http("PUT", f"/v1/produtos/{pid}/adicionais", {"adicionais": [{"nome": "Queijo derretido", "preco": 600}, {"nome": "Pão de alho", "preco": 800}]}, tk)
    checar(http("POST", "/v1/mesas", {"de": 1, "ate": 12, "area": "Salão"}, tk).get("criadas") == 12, "12 mesas criadas")
    mesas = http("GET", "/v1/mesas", None, tk)
    qr3 = mesas[2]["token_qr"]

    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9449", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(t for t in json.loads(urllib.request.urlopen("http://127.0.0.1:9449/json").read()) if t["type"] == "page"); break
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
        arq = os.path.join(SAIDA, f"food_{nome}.png")
        open(arq, "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", arq)

    def clicar(texto, contem=False):
        cond = f"b.textContent.includes({json.dumps(texto)})" if contem else f"b.textContent.trim().startsWith({json.dumps(texto)})"
        return js(f"(()=>{{const b=[...document.querySelectorAll('button,a')].find(b=>{cond});if(b){{b.click();return true}}return false}})()")

    def rotulo(label):
        return js(f"(()=>{{const b=document.querySelector('[aria-label={json.dumps(label)}]');if(b){{b.click();return true}}return false}})()")

    def tela(largura, altura, movel):
        cdp("Emulation.setDeviceMetricsOverride", width=largura, height=altura, deviceScaleFactor=1, mobile=movel)

    cdp("Page.enable"); cdp("Runtime.enable"); cdp("Network.enable"); cdp("Network.setCacheDisabled", cacheDisabled=True)

    # ---------- cliente no celular: QR da mesa 3 ----------
    tela(390, 844, True)
    cdp("Page.navigate", url=f"{B}/?c=1#/m/{qr3}"); time.sleep(4)
    foto("1_cardapio_celular")
    checar(bool(js("document.body.innerText.toLowerCase().includes('mesa') && document.body.innerText.includes('Chopp 300ml')")), "cardápio do QR abre sem login, com a mesa e os produtos")
    checar(rotulo("Adicionar Chopp 300ml") and rotulo("Mais um Chopp 300ml") and rotulo("Adicionar X-Burguer"), "adiciona 2 chopps e 1 X-Burguer com toque")
    time.sleep(0.5)
    checar(bool(js("document.body.innerText.includes('Ver pedido · 3 itens')")), "barra mostra 3 itens")
    rotulo("Adicionar Calabresa acebolada"); time.sleep(1)
    foto("2a_adicionais")
    checar(bool(js("!!document.querySelector('[role=dialog][aria-label=\"Adicionais de Calabresa acebolada\"]')")), "produto com adicionais abre a escolha")
    js("[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.includes('Queijo derretido'))?.click()"); time.sleep(0.4)
    checar(bool(js("document.body.innerText.includes('Adicionar · R$ 45,00')")), "preço com o adicional (39 + 6)")
    js("[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.startsWith('Adicionar ·'))?.click()"); time.sleep(0.6)
    clicar("Ver pedido", True); time.sleep(1)
    js("""(()=>{const i=document.querySelector('input[aria-label="Observação de X-Burguer"]');const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(i,'sem cebola');i.dispatchEvent(new Event('input',{bubbles:true}))})()""")
    time.sleep(0.4); foto("2_sacola_celular")
    clicar("Enviar pedido"); time.sleep(2.5)
    foto("3_conta_celular")
    checar(bool(js("document.body.innerText.includes('Pedido enviado')")), "pedido enviado e aparece na conta")
    checar(bool(js("document.body.innerText.includes('Calabresa acebolada + Queijo derretido')")), "item com adicional na conta do cliente")
    clicar("Chamar garçom", True); time.sleep(1.5)
    checar(bool(js("document.body.innerText.includes('Chamamos o garçom')")), "chamar garçom")

    # ---------- garçom no tablet ----------
    tela(1024, 1366, True)
    cdp("Page.navigate", url=f"{B}/?c=2#/"); time.sleep(2)
    js(f"localStorage.setItem('caixai.token', {json.dumps(tk)})")
    cdp("Page.navigate", url=f"{B}/?c=3#/mesas"); time.sleep(4)
    foto("4_garcom_mesas_tablet")
    checar(bool(js("document.body.innerText.includes('Chamando: mesa 3')")), "garçom vê a mesa 3 chamando")
    rotulo("Mesa 3"); time.sleep(2.5)
    foto("5_garcom_mesa3")
    checar(bool(js("document.body.innerText.includes('sem cebola') && document.body.innerText.includes('pelo QR')")), "garçom vê o pedido do QR com a observação")
    clicar("Chamou o garçom", True); time.sleep(2)
    checar(not js("document.body.innerText.includes('Chamou o garçom')"), "chamado some da mesa depois de atendido")
    clicar("Lançar", True); time.sleep(2)
    checar(rotulo("Adicionar Batata frita") and rotulo("Adicionar Água 500ml"), "garçom lança batata e água")
    clicar("Revisar", True); time.sleep(1)
    clicar("Mandar para a produção", True); time.sleep(2.5)
    foto("6_garcom_lancado")
    checar(bool(js("document.body.innerText.includes('Enviado para a produção') && document.body.innerText.includes('Batata frita')")), "itens do garçom entram na comanda")

    # ---------- cozinha ----------
    tela(1366, 900, False)
    cdp("Page.navigate", url=f"{B}/?c=4#/cozinha"); time.sleep(4)
    foto("7_cozinha")
    checar(bool(js("document.body.innerText.includes('X-Burguer') && document.body.innerText.includes('sem cebola') && document.body.innerText.includes('Batata frita')")), "cozinha vê os pedidos com observação")
    for _ in range(2):
        js("[...document.querySelectorAll('main button')].find(b=>b.textContent.includes('X-Burguer'))?.click()"); time.sleep(1.5)
    foto("8_cozinha_pronto")
    checar(bool(js("(()=>{const s=[...document.querySelectorAll('section')].find(x=>x.querySelector('h2')?.textContent.startsWith('Pronto'));return !!s && s.innerText.includes('X-Burguer')})()")), "X-Burguer avançou até Pronto")

    # ---------- garçom entrega e fecha ----------
    tela(1024, 1366, True)
    cdp("Page.navigate", url=f"{B}/?c=5#/mesas"); time.sleep(3.5)
    rotulo("Mesa 3"); time.sleep(2.5)
    checar(bool(js("document.body.innerText.includes('Prontos para levar')")), "garçom vê o que está pronto")
    clicar("1× X-Burguer", True); time.sleep(1.5)
    clicar("Fechar conta", True); time.sleep(1.5)
    foto("9_fechar_conta")
    js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Pix')?.click()"); time.sleep(3)
    foto("10_mesas_depois")
    checar(bool(js("document.body.innerText.includes('Toque na mesa')")) and http("GET", "/v1/mesas", None, tk)[2]["situacao"] == "livre", "conta fechada em Pix e mesa 3 livre")
    vendas = http("GET", "/v1/vendas?de=0&ate=9999999999999", None, tk)
    checar(isinstance(vendas, list) and len(vendas) == 1, f"virou 1 venda ({str(vendas)[:120]})")

    # ---------- dividir a conta em 2: metade no dinheiro, metade no Pix com QR ----------
    m5 = http("GET", "/v1/mesas", None, tk)[4]
    prods_ = {p["descricao"]: p["id"] for g in http("GET", "/v1/cardapio", None, tk) for p in g["produtos"]}
    http("POST", f"/v1/mesas/{m5['id']}/itens", {"itens": [{"produto_id": prods_["Calabresa acebolada"]}, {"produto_id": prods_["Chopp 300ml"], "quantidade": 3000}]}, tk)
    http("POST", "/v1/caixa/abrir", {"valor_abertura": 0}, tk)
    cdp("Page.navigate", url=f"{B}/?c=5b#/mesas"); time.sleep(3)
    rotulo("Mesa 5"); time.sleep(2.5)
    clicar("Fechar conta", True); time.sleep(1.5)
    rotulo("Dividir por 2"); time.sleep(0.8)
    foto("10b_dividir")
    checar(bool(js("document.body.innerText.includes('Pessoa 1 de 2') && document.body.innerText.includes('R$ 41,25')")), "conta de R$ 82,50 dividida em 2 (R$ 41,25 cada)")
    js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Dinheiro')?.click()"); time.sleep(1.5)
    checar(bool(js("document.body.innerText.includes('Pessoa 2 de 2') && document.body.innerText.includes('Já pagaram')")), "primeira pessoa pagou; vez da segunda")
    clicar("Pix com QR na tela", True); time.sleep(2.5)
    clicar("Confirmar pagamento (teste)"); time.sleep(4)
    vendas = http("GET", "/v1/vendas?de=0&ate=9999999999999", None, tk)
    det = http("GET", f"/v1/vendas/{vendas[0]['id']}", None, tk) if isinstance(vendas, list) and vendas else {}
    formas = sorted(p["forma"] for p in det.get("pagamentos", []))
    checar(det.get("total") == 8250 and formas == ["dinheiro", "pix"], f"venda dividida: R$ 82,50 em dinheiro + Pix ({formas})")
    checar(http("GET", "/v1/mesas", None, tk)[4]["situacao"] == "livre", "mesa 5 livre depois da divisão")

    # ---------- passar só um item da mesa 6 para a mesa 7 ----------
    m6 = http("GET", "/v1/mesas", None, tk)[5]
    http("POST", f"/v1/mesas/{m6['id']}/itens", {"itens": [{"produto_id": prods_["Água 500ml"]}, {"produto_id": prods_["Caipirinha"]}]}, tk)
    cdp("Page.navigate", url=f"{B}/?c=5c#/mesas"); time.sleep(3)
    rotulo("Mesa 6"); time.sleep(2.5)
    clicar("Trocar mesa", True); time.sleep(1.2)
    js("[...document.querySelectorAll('[aria-label=\"Itens para levar\"] button')].find(b=>b.textContent.includes('Caipirinha'))?.click()"); time.sleep(0.6)
    foto("10c_mover_item")
    checar(bool(js("document.body.innerText.includes('Toque na mesa que vai receber o item')")), "escolhe o item para levar")
    js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith('7') && b.textContent.includes('levar'))?.click()"); time.sleep(2.5)
    ms_ = http("GET", "/v1/mesas", None, tk)
    c6 = http("GET", f"/v1/comandas/{ms_[5]['comanda_id']}", None, tk) if ms_[5].get("comanda_id") else {}
    c7 = http("GET", f"/v1/comandas/{ms_[6]['comanda_id']}", None, tk) if ms_[6].get("comanda_id") else {}
    checar([i["descricao"] for i in c6.get("itens", [])] == ["Água 500ml"] and [i["descricao"] for i in c7.get("itens", [])] == ["Caipirinha"], "Caipirinha foi para a mesa 7 e a Água ficou na 6")

    # ---------- QR para imprimir ----------
    tela(1366, 900, False)
    cdp("Page.navigate", url=f"{B}/?c=6#/mesas"); time.sleep(3)
    clicar("QR das mesas"); time.sleep(3)
    foto("11_qr_mesas")
    checar(bool(js("document.querySelectorAll('[role=img] svg').length >= 12")), "12 QR Codes desenhados")
    # ---------- totem (tela de toque) ----------
    tela(1280, 800, True)
    cdp("Page.navigate", url=f"{B}/?c=7#/totem"); time.sleep(3.5)
    foto("12_totem_inicio")
    clicar("Toque para começar", True); time.sleep(1.5)
    checar(rotulo("Adicionar X-Salada") and rotulo("Adicionar Refrigerante lata") and rotulo("Mais um Refrigerante lata"), "totem: escolhe X-Salada e 2 refrigerantes")
    foto("13_totem_cardapio")
    clicar("Continuar"); time.sleep(1)
    clicar("Está certo"); time.sleep(1)
    for t in "BIA":
        js(f"[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==={json.dumps(t)})?.click()")
        time.sleep(0.15)
    clicar("Para viagem", True); time.sleep(0.4)
    foto("14_totem_nome")
    checar(bool(js("document.body.innerText.includes('Bia')")), "teclado da tela escreve o nome")
    clicar("Ir para o pagamento"); time.sleep(1.5)
    foto("14b_totem_pagar")
    checar(bool(js("document.body.innerText.includes('Como vai pagar?') && document.body.innerText.includes('Pagar no caixa')")), "totem pergunta como pagar")
    clicar("Pagar no caixa", True); time.sleep(2.5)
    foto("15_totem_senha")
    checar(bool(js("document.body.innerText.includes('A sua senha é') && document.body.innerText.includes('no caixa')")), "totem mostra a senha (paga no caixa)")

    # totem pago no Pix (modo teste): só vai para a produção depois de pago
    clicar("Novo pedido", True); time.sleep(1)
    clicar("Toque para começar", True); time.sleep(1.5)
    rotulo("Adicionar Batata frita"); time.sleep(0.3)
    clicar("Continuar"); time.sleep(1)
    clicar("Está certo"); time.sleep(1)
    for t in "LEO":
        js(f"[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==={json.dumps(t)})?.click()")
        time.sleep(0.15)
    clicar("Ir para o pagamento"); time.sleep(1.5)
    js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith('PixLeia'))?.click()"); time.sleep(2.5)
    foto("15b_totem_pix")
    checar(bool(js("!!document.querySelector('[aria-label=\"QR Code do Pix\"]')")), "totem mostra o QR do Pix")
    clicar("Confirmar pagamento (teste)"); time.sleep(4)
    foto("15c_totem_pago")
    checar(bool(js("document.body.innerText.includes('Pagamento recebido. Aguarde')")), "totem pago no Pix: senha sem ir ao caixa")

    # ---------- balcão no garçom: fecha a senha do totem ----------
    tela(1024, 1366, True)
    cdp("Page.navigate", url=f"{B}/?c=8#/mesas"); time.sleep(4)
    foto("16_garcom_balcao")
    checar(bool(js("document.body.innerText.includes('Balcão e totem') && document.body.innerText.includes('Bia (viagem)')")), "senha do totem aparece no balcão")
    js("document.querySelector('[aria-label^=\"Senha \"]')?.click()"); time.sleep(2.5)
    clicar("Fechar conta", True); time.sleep(1.5)
    clicar("Serviço 10%", True); time.sleep(0.5)
    js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Pix')?.click()"); time.sleep(3)
    checar(http("GET", "/v1/comandas", None, tk) == [], "senha do totem fechada no caixa (Pix, sem serviço)")

    # ---------- aparelhos e downloads ----------
    tela(1366, 900, False)
    cdp("Page.navigate", url=f"{B}/?c=9#/aparelhos"); time.sleep(3.5)
    foto("17_aparelhos")
    checar(bool(js("document.body.innerText.includes('Celular do garçom') && document.body.innerText.includes('Totem de autoatendimento') && document.querySelectorAll('[role=img] svg').length >= 3")), "central de aparelhos com QR para abrir no celular")
    # ---------- relatórios (com as vendas de verdade desta rodada) ----------
    cdp("Page.navigate", url=f"{B}/?c=10#/relatorios"); time.sleep(3.5)
    clicar("Hoje"); time.sleep(2)
    foto("18_relatorios")
    checar(bool(js("document.body.innerText.includes('Vendido') && document.body.innerText.includes('Ticket médio')")), "relatório de vendas com resumo")
    clicar("Por produto"); time.sleep(2)
    checar(bool(js("document.body.innerText.includes('X-Burguer')")), "vendas por produto")
    clicar("Mais vendidos"); time.sleep(2)
    foto("19_abc")
    checar(bool(js("document.body.innerText.includes('Classe A')")), "curva ABC")
    checar(not erros, f"sem erro de JavaScript {erros[:2]}")
    ws.close()
finally:
    if edge:
        edge.kill()
    nuvem.kill()
print("FALHAS:", falhas if falhas else "nenhuma")
