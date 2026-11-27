"""QA visual da IA (spec 67 §22.6 passo 1): gaveta "Pergunte à IA" com contexto da tela, resposta em fluxo e aba IA.
Usa um modelo FALSO compatível com OpenAI (127.0.0.1:8197) que responde em fluxo e guarda o que recebeu, para conferir que o
contexto da tela chega filtrado (sem segredo). Nuvem de dev em 127.0.0.1:8099 com PGlite novo."""
import base64, json, os, secrets, subprocess, sys, tempfile, threading, time, urllib.request, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
B = "http://127.0.0.1:8099"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_ia")
os.makedirs(SAIDA, exist_ok=True)
falhas = []
recebidos = []


def checar(cond, texto):
    print(("OK   " if cond else "FALHA"), texto)
    if not cond:
        falhas.append(texto)


class ModeloFalso(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        corpo = json.loads(self.rfile.read(int(self.headers["content-length"])))
        recebidos.append(corpo)
        pergunta = corpo["messages"][-1]["content"]
        resposta = f"Entendi a pergunta \"{pergunta[:60]}\". Olhei a tela que você está usando. A venda tem 2 itens e foi paga no Pix. Confirme com seu contador antes de mudar o preço."
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.end_headers()
        for palavra in resposta.split(" "):
            self.wfile.write(f"data: {json.dumps({'choices': [{'delta': {'content': palavra + ' '}}]})}\n\n".encode())
            self.wfile.flush()
            time.sleep(0.03)
        self.wfile.write(b"data: [DONE]\n\n")


def http(m, c, corpo=None, tk=None):
    r = urllib.request.Request(B + c, method=m, data=json.dumps(corpo).encode() if corpo is not None else None, headers={"content-type": "application/json", **({"authorization": "Bearer " + tk} if tk else {})})
    try:
        return json.loads(urllib.request.urlopen(r, timeout=60).read() or b"null")
    except urllib.error.HTTPError as e:
        return {"erro_http": e.code, **json.loads(e.read() or b"{}")}


falso = ThreadingHTTPServer(("127.0.0.1", 8197), ModeloFalso)
threading.Thread(target=falso.serve_forever, daemon=True).start()
env = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{int(time.time())}"), "CAIXAI_PORTA": "8099", "CAIXAI_CHAVE_FISCAL": secrets.token_hex(32), "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist"), "CAIXAI_IA_URL": "http://127.0.0.1:8197/v1", "CAIXAI_IA_CHAVE": "chave-falsa"}
nuvem = subprocess.Popen(["node", os.path.join(REPO, "apps", "api", "dist", "main.js")], cwd=os.path.join(REPO, "apps", "api"), env=env, stdout=open(os.path.join(SAIDA, "nuvem.log"), "w"), stderr=subprocess.STDOUT)
edge = None
try:
    for _ in range(80):
        try:
            urllib.request.urlopen(B + "/v1/saude"); break
        except Exception:
            time.sleep(0.5)
    tk = http("POST", "/v1/empresas", {"empresa": "Bom Preço Mercearia", "nome": "Rosa Lima", "email": "rosa@bp.com", "senha": "senha-forte-1"})["token"]
    refri = http("POST", "/v1/produtos", {"descricao": "Refrigerante lata 350ml", "preco": 550, "ncm": "22021000"}, tk)["id"]
    arroz = http("POST", "/v1/produtos", {"descricao": "Arroz tipo 1 5kg", "preco": 2990, "ncm": "10063021"}, tk)["id"]
    http("POST", "/v1/caixa/abrir", {"valor_abertura": 0}, tk)
    v = http("POST", "/v1/vendas", {"id": str(uuid.uuid4()), "itens": [{"produto_id": refri, "quantidade": 2000}, {"produto_id": arroz}], "pagamentos": [{"forma": "pix", "valor": 4090}]}, tk)
    checar("erro_http" not in v, "venda semeada")

    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9447", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(t for t in json.loads(urllib.request.urlopen("http://127.0.0.1:9447/json").read()) if t["type"] == "page"); break
        except Exception:
            time.sleep(0.2)
    ws = websocket.create_connection(pagina["webSocketDebuggerUrl"], timeout=60)
    n = [0]
    erros_console = []

    def cdp(m, **p):
        n[0] += 1
        ws.send(json.dumps({"id": n[0], "method": m, "params": p}))
        while True:
            x = json.loads(ws.recv())
            if x.get("method") == "Runtime.consoleAPICalled" and "EFEITO_RUIM" in json.dumps(x):
                print("CONSOLE", [a.get("value") for a in x["params"]["args"]])
            if x.get("method") == "Runtime.exceptionThrown":
                erros_console.append(x["params"]["exceptionDetails"].get("exception", {}).get("description", "?")[:300])
            if x.get("id") == n[0]:
                return x.get("result", x)

    def js(e):
        return cdp("Runtime.evaluate", expression=e, awaitPromise=True, returnByValue=True).get("result", {}).get("value")

    def foto(nome):
        open(os.path.join(SAIDA, f"qaia_{nome}.png"), "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", os.path.join(SAIDA, f"qaia_{nome}.png"))

    def clicar(texto):
        return js(f"(()=>{{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith({json.dumps(texto)}));if(b){{b.click();return true}}return false}})()")

    cdp("Page.enable"); cdp("Runtime.enable"); cdp("Network.enable"); cdp("Network.setCacheDisabled", cacheDisabled=True)
    cdp("Page.navigate", url=B + "/?qa=0"); time.sleep(3)
    js(f"localStorage.setItem('caixai.token', {json.dumps(tk)})")
    cdp("Page.navigate", url=B + "/?qa=1#/vendas"); time.sleep(3.5)
    js("[...document.querySelectorAll('main button')].find(b=>b.textContent.includes('Venda nº'))?.click()"); time.sleep(2)
    checar(clicar("Pergunte à IA"), "botão Pergunte à IA")
    time.sleep(2); foto("gaveta_aberta")
    checar(bool(js("document.body.innerText.includes('Venda nº 1') || document.body.innerText.includes('venda nº 1')")), "gaveta mostra o contexto da venda")
    sug = js("(()=>{const b=[...document.querySelectorAll('button')].find(b=>/Emito NFC-e ou NF-e/.test(b.textContent));if(b){b.click();return true}return false})()")
    checar(bool(sug), "clicou numa sugestão da tela")
    time.sleep(6); foto("gaveta_resposta")
    checar(bool(js("document.body.innerText.includes('Confirme com seu contador')")), "resposta em fluxo apareceu inteira")
    checar(len(recebidos) >= 1, "modelo recebeu a pergunta")
    if recebidos:
        txt = json.dumps(recebidos[-1], ensure_ascii=False)
        checar("Arroz" in txt and "Venda" in txt, "contexto da venda chegou ao modelo")
        checar("senha" not in txt.lower() and tk not in txt, "nenhum segredo/token no que foi ao modelo")
    checar(bool(js("(()=>{const a=document.querySelector('a[aria-label=\"Abrir em tela cheia\"]');if(a){a.click();return true}return false})()")), "abrir a conversa em tela cheia")
    time.sleep(3); foto("aba_ia")
    checar(bool(js("document.body.innerText.includes('Confirme com seu contador')")), "a mesma conversa na aba IA")
    cdp("Page.navigate", url=B + "/?qa=2#/notas"); time.sleep(3.5)
    cdp("Input.dispatchKeyEvent", type="keyDown", key="F1", code="F1", windowsVirtualKeyCode=112)
    cdp("Input.dispatchKeyEvent", type="keyUp", key="F1", code="F1", windowsVirtualKeyCode=112)
    time.sleep(2); foto("f1_notas")
    checar(bool(js("document.body.innerText.includes('reforma tributária')")), "F1 abre a gaveta nas Notas com sugestões da tela")
    checar(not erros_console, f"sem erro de JavaScript {erros_console[:2]}")
    ws.close()
finally:
    if edge:
        edge.kill()
    nuvem.kill()
    falso.shutdown()
print("FALHAS:", falhas if falhas else "nenhuma")
