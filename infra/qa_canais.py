"""QA visual dos canais: gateway de canais FALSO (contrato do rt-canais, :8194) + modelo de IA FALSO com ferramentas (:8195).
Conecta o WhatsApp pelo QR, revisa o perfil, testa o atendimento, liga a IA, recebe mensagem assinada (HMAC) que vira
pedido de verdade, e a pessoa da loja assume a conversa. Nuvem dev :8093 (PGlite novo); Edge headless via CDP."""
import base64, hashlib, hmac, json, os, secrets, subprocess, sys, tempfile, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
B = "http://127.0.0.1:8093"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_canais")
os.makedirs(SAIDA, exist_ok=True)
falhas = []
GW = {"state": "pending_auth", "label": None, "entrega": None, "enviados": []}


def checar(cond, texto):
    print(("OK   " if cond else "FALHA"), texto)
    if not cond:
        falhas.append(texto)


class Gateway(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def responder(self, st, j):
        b = json.dumps(j).encode()
        self.send_response(st); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def cx(self):
        return {"id": "cx-qa", "account_id": 8000001, "provider": "whatsapp", "state": GW["state"], "external_label": GW["label"], "last_error_code": None}

    def passo(self):
        return None if GW["state"] == "connected" else {"step_id": "s1", "kind": "qr", "qr": {"data": f"2@QA{int(time.time() // 20)}", "expires_at": "x", "refresh_after_s": 20}}

    def do_GET(self):
        if self.headers.get("authorization") != "Bearer tk-gw":
            return self.responder(401, {"error": "unauthorized"})
        if self.path == "/internal/channels/connections/cx-qa":
            return self.responder(200, {"connection": self.cx(), "step": self.passo()})
        self.responder(404, {"error": "not_found"})

    def do_POST(self):
        corpo = json.loads(self.rfile.read(int(self.headers.get("content-length") or 0)) or b"{}")
        if self.headers.get("authorization") != "Bearer tk-gw":
            return self.responder(401, {"error": "unauthorized"})
        if self.path == "/internal/channels/connections":
            return self.responder(201, {"connection": self.cx(), "step": self.passo()})
        if self.path == "/internal/channels/connections/cx-qa/send":
            GW["enviados"].append(corpo)
            return self.responder(200, {"outbox_id": "o", "status": "sent", "external_id": f"out{len(GW['enviados'])}"})
        if self.path.endswith("/disconnect"):
            GW["state"] = "disconnected"
            return self.responder(200, {})
        self.responder(404, {"error": "not_found"})

    def do_PUT(self):
        corpo = json.loads(self.rfile.read(int(self.headers.get("content-length") or 0)) or b"{}")
        if self.path == "/internal/channels/connections/cx-qa/delivery":
            GW["entrega"] = corpo
            return self.responder(200, {})
        self.responder(404, {"error": "not_found"})


class Modelo(BaseHTTPRequestHandler):
    """Modelo falso que usa as ferramentas do atendente como um modelo de verdade."""

    def log_message(self, *a):
        pass

    def do_POST(self):
        corpo = json.loads(self.rfile.read(int(self.headers["content-length"])))
        msgs = corpo["messages"]
        ult = msgs[-1]
        cliente = next(m["content"] for m in reversed(msgs) if m["role"] == "user").lower()
        self.send_response(200); self.send_header("content-type", "text/event-stream"); self.end_headers()

        def ferramenta(nome, args):
            d = {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": f"c{len(msgs)}", "function": {"name": nome, "arguments": json.dumps(args)}}]}}]}
            self.wfile.write(f"data: {json.dumps(d)}\n\ndata: [DONE]\n\n".encode())

        def texto(t):
            for p in t.split(" "):
                self.wfile.write(f"data: {json.dumps({'choices': [{'delta': {'content': p + ' '}}]})}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")

        if ult["role"] == "user":
            if "banana" in cliente:
                return ferramenta("buscar_produtos", {"termo": "banana"})
            if "devo" in cliente:
                return ferramenta("meu_crediario", {})
            return texto("Olá! Sou o atendente da loja. Como posso ajudar?")
        anterior = msgs[-2].get("tool_calls", [{}])[0].get("function", {}).get("name")
        dados = ult["content"]
        if anterior == "buscar_produtos" and "quero" in cliente:
            p = json.loads(dados)[0]
            return ferramenta("anotar_pedido", {"itens": [{"produto_id": p["produto_id"], "quantidade": 2}], "entrega": True, "endereco": "Rua das Flores, 10", "nome_cliente": "Maria"})
        if anterior == "buscar_produtos":
            p = json.loads(dados)[0]
            return texto(f"A {p['nome']} está {p['preco']}. Quer que eu separe?")
        if anterior == "anotar_pedido":
            r = json.loads(dados)
            return texto(f"Pedido {r['numero']} anotado! Total {r['total']}. Entregamos na Rua das Flores, 10.")
        texto("Certo!")


def http(m, c, corpo=None, tk=None):
    r = urllib.request.Request(B + c, method=m, data=json.dumps(corpo).encode() if corpo is not None else None, headers={"content-type": "application/json", **({"authorization": "Bearer " + tk} if tk else {})})
    try:
        return json.loads(urllib.request.urlopen(r, timeout=60).read() or b"null")
    except urllib.error.HTTPError as e:
        return {"erro_http": e.code, **json.loads(e.read() or b"{}")}


seq = [0]


def aviso(texto, de="5562999990000@s.whatsapp.net", nome="Maria Souza"):
    seq[0] += 1
    corpo = json.dumps({"event_id": f"qa-{seq[0]}-{time.time()}", "type": "message.created", "connection_id": "cx-qa", "channel": "whatsapp",
                        "conversation": {"external_id": f"conv-{de}", "contact": {"external_id": de, "name": nome}},
                        "message": {"external_id": f"m-{seq[0]}-{time.time()}", "direction": "incoming", "text": texto}})
    ts = int(time.time())
    sig = "sha256=" + hmac.new(GW["entrega"]["webhook_secret"].encode(), f"{ts}.{corpo}".encode(), hashlib.sha256).hexdigest()
    url = GW["entrega"]["webhook_url"]
    r = urllib.request.Request(url, method="POST", data=corpo.encode(), headers={"content-type": "application/json", "x-luar-timestamp": str(ts), "x-luar-signature": sig})
    return urllib.request.urlopen(r, timeout=30).status


for porta, cls in ((8194, Gateway), (8195, Modelo)):
    srv = ThreadingHTTPServer(("127.0.0.1", porta), cls)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

env = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{int(time.time())}"), "CAIXAI_PORTA": "8093", "CAIXAI_CHAVE_FISCAL": secrets.token_hex(32), "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist"),
       "CAIXAI_URL_PUBLICA": B, "CAIXAI_CANAIS_URL": "http://127.0.0.1:8194", "CAIXAI_CANAIS_TOKEN": "tk-gw", "CAIXAI_IA_URL": "http://127.0.0.1:8195/v1", "CAIXAI_IA_CHAVE": "falsa"}
env.pop("CAIXAI_ROTEADOR_URL", None)
nuvem = subprocess.Popen(["node", os.path.join(REPO, "apps", "api", "dist", "main.js")], cwd=os.path.join(REPO, "apps", "api"), env=env, stdout=open(os.path.join(SAIDA, "nuvem.log"), "w"), stderr=subprocess.STDOUT)
edge = None
try:
    for _ in range(80):
        try:
            urllib.request.urlopen(B + "/v1/saude"); break
        except Exception:
            time.sleep(0.5)
    tk = http("POST", "/v1/empresas", {"empresa": "Hortifruti da Maria", "nome": "Maria", "email": "maria@hf.com", "senha": "senha-forte-1"})["token"]
    for d, p, peso in (("Banana prata", 699, True), ("Pão francês", 1890, True), ("Ovos brancos dúzia", 1250, False)):
        http("POST", "/v1/produtos", {"descricao": d, "preco": p, "por_peso": peso, "unidade": "KG" if peso else "UN", "controla_estoque": False}, tk)

    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9445", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(x for x in json.loads(urllib.request.urlopen("http://127.0.0.1:9445/json").read()) if x["type"] == "page"); break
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
        arq = os.path.join(SAIDA, f"can_{nome}.png")
        open(arq, "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png", captureBeyondViewport=False)["data"]))
        print("print", arq)

    def texto(t):
        return bool(js(f"document.body.innerText.includes({json.dumps(t)})"))

    def clicar(t):
        return js(f"(()=>{{const b=[...document.querySelectorAll('button,a')].filter(b=>!b.disabled).find(b=>b.textContent.includes({json.dumps(t)}));if(b){{b.click();return true}}return false}})()")

    def digitar_em(seletor, valor):
        js(f"""(()=>{{const i=document.querySelector({json.dumps(seletor)});const s=Object.getOwnPropertyDescriptor(i.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set;s.call(i,{json.dumps(valor)});i.dispatchEvent(new Event('input',{{bubbles:true}}))}})()""")

    def tela(w, h, movel):
        cdp("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=movel)

    cdp("Page.enable"); cdp("Runtime.enable"); cdp("Network.enable"); cdp("Network.setCacheDisabled", cacheDisabled=True)
    tela(1366, 900, False)
    cdp("Page.navigate", url=B + "/?c=1#/"); time.sleep(2)
    js(f"localStorage.setItem('caixai.token', {json.dumps(tk)})")
    cdp("Page.navigate", url=B + "/?c=2#/canais"); time.sleep(3.5)
    foto("1_canais")
    checar(texto("Conectar WhatsApp") and texto("Perfil de atendimento") and texto("Testar o atendimento"), "tela de canais com conectar, perfil e teste")
    checar(bool(js("[...document.querySelectorAll('nav a, aside a')].some(a=>a.textContent.includes('Canais'))")), "Canais no menu")

    # conectar o WhatsApp pelo QR
    clicar("Conectar WhatsApp"); time.sleep(1)
    clicar("Aceito e quero conectar"); time.sleep(2)
    foto("2_qr")
    checar(bool(js("!!document.querySelector('[aria-label=\"QR Code para conectar\"] svg')")) and texto("Aparelhos conectados"), "QR do WhatsApp com instruções")
    GW["state"] = "connected"; GW["label"] = "+55 62 98888-7777"
    time.sleep(4.5)
    foto("3_conectado")
    checar(texto("Conectado: +55 62 98888-7777"), "tela percebe sozinha que conectou")
    checar(GW["entrega"] and GW["entrega"]["webhook_url"].startswith(B + "/v1/webhooks/canais/"), "aviso registrado no gateway")
    clicar("Pronto"); time.sleep(1.5)

    # perfil e teste
    checar(texto("Rascunho") and bool(js("document.querySelector('textarea').value.includes('Hortifruti da Maria')")), "perfil nasce como rascunho com os dados da loja")
    clicar("Revisei, salvar perfil"); time.sleep(2)
    checar(texto("Perfil salvo"), "perfil salvo")
    digitar_em("input[aria-label='Mensagem do cliente']", "Quanto está a banana?")
    clicar_env = js("(()=>{const b=document.querySelector('button[aria-label=\"Enviar\"]');b.click();return true})()")
    time.sleep(3)
    foto("4_teste")
    checar(texto("A Banana prata está R$ 6,99 o kg.") and texto('buscou "banana"'), "teste: IA consulta o preço real")

    # liga a IA
    js("(()=>{const s=[...document.querySelectorAll('[role=switch]')][0];s.click()})()"); time.sleep(2)
    checar(bool(js("document.querySelector('[role=switch]').getAttribute('aria-checked')==='true'")), "IA ligada no WhatsApp")

    # cliente manda mensagem: vira pedido
    checar(aviso("Oi, quero 2 kg de banana para entregar") == 200, "aviso assinado aceito")
    time.sleep(3)
    ultimo = GW["enviados"][-1]["text"] if GW["enviados"] else ""
    checar("Pedido 1 anotado" in ultimo and "R$ 13,98" in ultimo, f"IA respondeu no WhatsApp: {ultimo}")
    peds = http("GET", "/v1/pedidos", None, tk)
    checar(isinstance(peds, list) and len(peds) == 1 and peds[0]["total"] == 1398, "pedido gravado de verdade (R$ 13,98)")

    # caixa de conversas
    cdp("Page.navigate", url=B + "/?c=3#/canais/conversas"); time.sleep(3)
    clicar("Maria Souza"); time.sleep(2.5)
    foto("5_conversa")
    checar(texto("quero 2 kg de banana") and texto("Pedido 1 anotado"), "conversa mostra cliente e resposta da IA")
    digitar_em("input[aria-label='Responder']", "Maria, sai em 30 minutos!")
    js("document.querySelector('button[aria-label=\"Enviar resposta\"]').click()"); time.sleep(2.5)
    checar(GW["enviados"][-1]["text"] == "Maria, sai em 30 minutos!", "pessoa da loja responde pelo Caixaí")
    checar(texto("Devolver para a IA"), "IA pausa quando a pessoa assume")
    foto("6_assumiu")
    n_antes = len(GW["enviados"])
    aviso("obrigada!"); time.sleep(2)
    checar(len(GW["enviados"]) == n_antes, "IA não responde mais nesta conversa")

    # celular
    tela(390, 844, True)
    cdp("Page.navigate", url=B + "/?c=4#/canais/conversas"); time.sleep(3)
    foto("7_conversas_celular")
    checar(texto("Maria Souza"), "lista de conversas no celular")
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
