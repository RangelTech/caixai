"""QA dos periféricos no caixa instalado: balança Toledo emulada (TCP, responde ao ENQ), produto por peso no PDV
lido sozinho da balança, tela de periféricos com as impressoras REAIS deste Windows e impressora USB inexistente
dando mensagem clara. Nuvem dev :8096 (PGlite novo) + servidor local :4596; Edge headless via CDP."""
import base64, json, os, secrets, socket, subprocess, sys, tempfile, threading, time, urllib.request
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
NUVEM = "http://127.0.0.1:8096"
LOCAL = "http://127.0.0.1:4596"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_perifericos")
os.makedirs(SAIDA, exist_ok=True)
falhas = []


def checar(cond, texto):
    print(("OK   " if cond else "FALHA"), texto)
    if not cond:
        falhas.append(texto)


def http(base, m, c, corpo=None, tk=None):
    r = urllib.request.Request(base + c, method=m, data=json.dumps(corpo).encode() if corpo is not None else None, headers={"content-type": "application/json", **({"authorization": "Bearer " + tk} if tk else {})})
    try:
        return json.loads(urllib.request.urlopen(r, timeout=60).read() or b"null")
    except urllib.error.HTTPError as e:
        return {"erro_http": e.code, **json.loads(e.read() or b"{}")}


# ---- balança Toledo emulada: responde ENQ com STX + gramas + ETX ----
PESO = {"g": "01250"}
perguntas = [0]
bal = socket.socket(); bal.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); bal.bind(("127.0.0.1", 0)); bal.listen(5)
PORTA_BAL = bal.getsockname()[1]


def atender_balanca():
    while True:
        try:
            c, _ = bal.accept()
        except OSError:
            return
        try:
            c.settimeout(3)
            if b"\x05" in c.recv(16):
                perguntas[0] += 1
                c.sendall(b"\x02" + PESO["g"].encode() + b"\x03")
            time.sleep(0.2)
        except Exception:
            pass
        finally:
            c.close()


threading.Thread(target=atender_balanca, daemon=True).start()

carimbo = int(time.time())
env_n = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{carimbo}"), "CAIXAI_PORTA": "8096", "CAIXAI_CHAVE_FISCAL": secrets.token_hex(32), "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist")}
for k in ("CAIXAI_IA_URL", "CAIXAI_ROTEADOR_URL"):
    env_n.pop(k, None)
nuvem = subprocess.Popen(["node", os.path.join(REPO, "apps", "api", "dist", "main.js")], cwd=os.path.join(REPO, "apps", "api"), env=env_n, stdout=open(os.path.join(SAIDA, "nuvem.log"), "w"), stderr=subprocess.STDOUT)
env_l = {**os.environ, "CAIXAI_DADOS": os.path.join(SAIDA, f"local_{carimbo}"), "CAIXAI_PORTA": "4596", "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist")}
local = None
edge = None
try:
    for _ in range(80):
        try:
            urllib.request.urlopen(NUVEM + "/v1/saude"); break
        except Exception:
            time.sleep(0.5)
    tkn = http(NUVEM, "POST", "/v1/empresas", {"empresa": "Hortifruti da Rosa", "nome": "Rosa", "email": "rosa@hf.com", "senha": "senha-forte-1"})["token"]
    banana = http(NUVEM, "POST", "/v1/produtos", {"descricao": "Banana prata", "preco": 699, "por_peso": True, "unidade": "KG", "controla_estoque": False}, tkn)
    checar(banana.get("codigo"), f"produto por peso na nuvem (código {banana.get('codigo')})")

    local = subprocess.Popen(["node", os.path.join(REPO, "apps", "local", "dist", "main.js")], env=env_l, stdout=open(os.path.join(SAIDA, "local.log"), "w"), stderr=subprocess.STDOUT)
    for _ in range(60):
        try:
            urllib.request.urlopen(LOCAL + "/v1/saude"); break
        except Exception:
            time.sleep(0.5)
    time.sleep(6)  # a nuvem só entrega o que tem mais de 5 s (janela da sincronização)
    r = http(LOCAL, "POST", "/local/ativar", {"nuvem_url": NUVEM, "email": "rosa@hf.com", "senha": "senha-forte-1", "nome_terminal": "Caixa 1"})
    checar(r.get("ok") is True, "caixa instalado ativado")
    print("ativacao:", json.dumps(r)[:300])
    sess = http(LOCAL, "POST", "/v1/sessoes", {"email": "rosa@hf.com", "senha": "senha-forte-1"})
    print("sessao:", json.dumps(sess)[:300])
    tk = sess["token"]
    b = http(LOCAL, "POST", "/v1/balancas", {"nome": "Toledo Prix 4", "protocolo": "toledo", "tipo": "rede", "endereco": f"127.0.0.1:{PORTA_BAL}"}, tk)
    checar("id" in b, "balança cadastrada no caixa")
    t = http(LOCAL, "POST", f"/v1/balancas/{b['id']}/teste", {}, tk)
    checar(t.get("peso") == 1250, f"teste da balança leu 1,250 kg ({t})")
    imp = http(LOCAL, "POST", "/v1/impressoras", {"nome": "Fantasma USB", "tipo": "usb", "endereco": "Impressora Que Nao Existe QA", "padrao": False}, tk)
    t = http(LOCAL, "POST", f"/v1/impressoras/{imp['id']}/teste", {}, tk)
    checar("não está instalada" in (t.get("mensagem") or ""), f"USB inexistente: {t.get('mensagem')}")
    disp = http(LOCAL, "GET", "/v1/perifericos/disponiveis", None, tk)
    checar(disp.get("instalado") is True and isinstance(disp.get("impressoras"), list), f"lista do Windows: {len(disp.get('impressoras', []))} impressora(s), portas {disp.get('portas')}")

    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9446", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(x for x in json.loads(urllib.request.urlopen("http://127.0.0.1:9446/json").read()) if x["type"] == "page"); break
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
        arq = os.path.join(SAIDA, f"per_{nome}.png")
        open(arq, "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", arq)

    def texto(t):
        return bool(js(f"document.body.innerText.includes({json.dumps(t)})"))

    def clicar(t):
        return js(f"(()=>{{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.includes({json.dumps(t)}));if(b){{b.click();return true}}return false}})()")

    def tecla(k, cod, txt=""):
        base = {"key": k, "code": k, "windowsVirtualKeyCode": cod, "nativeVirtualKeyCode": cod}
        cdp("Input.dispatchKeyEvent", type="keyDown", **base, **({"text": txt} if txt else {}))
        cdp("Input.dispatchKeyEvent", type="keyUp", **base)
        time.sleep(0.6)

    cdp("Page.enable"); cdp("Runtime.enable"); cdp("Network.enable"); cdp("Network.setCacheDisabled", cacheDisabled=True)
    cdp("Page.navigate", url=LOCAL + "/#/"); time.sleep(1.5)
    js(f"localStorage.setItem('caixai.token', {json.dumps(tk)}); localStorage.removeItem('caixai.pdv.carrinho')")

    # ---- tela de periféricos ----
    cdp("Page.navigate", url=LOCAL + "/?p=1#/perifericos"); time.sleep(3)
    foto("1_perifericos")
    checar(texto("Toledo Prix 4") and texto("Balança"), "tela lista a balança")
    clicar("Ler peso"); time.sleep(2)
    checar(texto("1,250 kg"), "botão Ler peso mostra 1,250 kg")
    clicar("Nova impressora"); time.sleep(1)
    clicar("USB"); time.sleep(1)
    foto("2_impressora_usb")
    nomes = [i["nome"] for i in disp.get("impressoras", [])]
    checar(not nomes or texto(nomes[0]), "impressoras do Windows aparecem como botões para escolher")

    # ---- PDV: banana por peso ----
    http(LOCAL, "POST", "/v1/caixa/abrir", {"valor_abertura": 0}, tk)
    cdp("Page.navigate", url=LOCAL + "/?p=2#/pdv"); time.sleep(3)
    cdp("Input.insertText", text=banana["codigo"]); tecla("Enter", 13, "\r")
    time.sleep(2.5)
    foto("3_pdv_peso_balanca")
    valor = js("document.querySelector('[role=dialog] input')?.value")
    checar(valor == "1,250", f"peso veio sozinho da balança: {valor}")
    PESO["g"] = "IIIII"
    clicar("Ler de novo na balança"); time.sleep(2)
    checar(texto("balançando"), "peso instável avisa para esperar")
    PESO["g"] = "00875"
    clicar("Ler de novo na balança"); time.sleep(2)
    checar(js("document.querySelector('[role=dialog] input')?.value") == "0,875", "lê de novo 0,875")
    tecla("Enter", 13, "\r"); time.sleep(1.5)
    foto("4_pdv_item")
    total = js("document.querySelector('aside .text-5xl')?.textContent")
    checar(total == "R$ 6,12", f"total 0,875 kg x R$ 6,99 = {total}")
    checar(perguntas[0] >= 5, f"balança foi consultada {perguntas[0]} vezes")
    checar(not erros, "sem erro de JavaScript: " + "; ".join(erros[:3]))
finally:
    for p in (edge, local, nuvem):
        try:
            if p:
                p.terminate()
        except Exception:
            pass
    bal.close()
print("\nFALHAS:", falhas if falhas else "nenhuma")
sys.exit(1 if falhas else 0)
