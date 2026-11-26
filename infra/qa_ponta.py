"""QA de ponta a ponta: nuvem + caixa instalado + impressora emulada + venda pelo teclado + sincronização."""
import base64, json, os, socket, subprocess, threading, time, urllib.request
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = r"C:\Users\lucas.rangel\Desktop\new_ragente\repos\caixai"
NUVEM = "http://127.0.0.1:8099"
LOCAL = "http://127.0.0.1:4599"
falhas = []


def checar(cond, texto):
    print(("OK   " if cond else "FALHA"), texto)
    if not cond:
        falhas.append(texto)


def http(base, m, c, corpo=None, tk=None):
    r = urllib.request.Request(base + c, method=m, data=json.dumps(corpo).encode() if corpo is not None else None, headers={"content-type": "application/json", **({"authorization": "Bearer " + tk} if tk else {})})
    try:
        return json.loads(urllib.request.urlopen(r, timeout=30).read() or b"null")
    except urllib.error.HTTPError as e:
        return {"erro_http": e.code, **json.loads(e.read() or b"{}")}


# ---- impressora emulada (porta 9105): guarda cada impressão ----
impressos = []
srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); srv.bind(("127.0.0.1", 9105)); srv.listen(5)


def atender():
    while True:
        try:
            c, _ = srv.accept()
        except OSError:
            return
        dados = b""
        while True:
            p = c.recv(65536)
            if not p:
                break
            dados += p
        c.close()
        impressos.append(dados)


threading.Thread(target=atender, daemon=True).start()

# ---- caixa instalado (servidor local) ----
dados_local = os.path.join(S, "dados_local_qa")
subprocess.run(["powershell", "-NoProfile", "-Command", f"Remove-Item -Recurse -Force '{dados_local}' -ErrorAction SilentlyContinue"])
env = {**os.environ, "CAIXAI_DADOS": dados_local, "CAIXAI_PORTA": "4599", "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist")}
local = subprocess.Popen(["node", os.path.join(REPO, "apps", "local", "dist", "main.js")], env=env, stdout=open(os.path.join(S, "local_qa.log"), "w"), stderr=subprocess.STDOUT)
edge = None
try:
    for _ in range(40):
        try:
            urllib.request.urlopen(LOCAL + "/v1/saude"); break
        except Exception:
            time.sleep(0.5)
    r = http(LOCAL, "POST", "/local/ativar", {"nuvem_url": NUVEM, "email": "rosa@bp.com", "senha": "senha-forte-1", "nome_terminal": "Caixa 1"})
    checar(r.get("ok") is True, f"caixa ativado contra a nuvem ({r.get('empresa')}, recebeu {r.get('sincronizacao', {}).get('recebidas')} linhas)")
    tk = http(LOCAL, "POST", "/v1/sessoes", {"email": "rosa@bp.com", "senha": "senha-forte-1"})["token"]
    prods = http(LOCAL, "GET", "/v1/produtos?limite=50", tk=tk)
    checar(len(prods) >= 8, f"produtos da nuvem no caixa: {len(prods)}")
    r = http(LOCAL, "POST", "/v1/impressoras", {"nome": "Balcão", "endereco": "127.0.0.1:9105", "abre_gaveta": True, "rodape": "Obrigado e volte sempre!"}, tk)
    checar("id" in r, "impressora cadastrada no caixa")
    t = http(LOCAL, "POST", f"/v1/impressoras/{r['id']}/teste", {}, tk)
    time.sleep(0.3)
    checar(t.get("ok") and len(impressos) == 1, "página de teste chegou na impressora")

    # ---- venda pelo teclado na tela do caixa ----
    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9399", "--window-size=1366,860", "--hide-scrollbars", f"--user-data-dir={os.path.join(S, 'edge_qa2')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(x for x in json.loads(urllib.request.urlopen("http://127.0.0.1:9399/json").read()) if x["type"] == "page"); break
        except Exception:
            time.sleep(0.2)
    ws = websocket.create_connection(pagina["webSocketDebuggerUrl"], timeout=30)
    n = [0]

    def cdp(metodo, **p):
        n[0] += 1
        ws.send(json.dumps({"id": n[0], "method": metodo, "params": p}))
        while True:
            m = json.loads(ws.recv())
            if m.get("id") == n[0]:
                return m.get("result", m)

    def js(e):
        return cdp("Runtime.evaluate", expression=e, awaitPromise=True, returnByValue=True).get("result", {}).get("value")

    TECLAS = {"Enter": (13, "\r"), "F10": (121, "")}

    def tecla(k):
        cod, txt = TECLAS[k]
        b = {"key": k, "code": k, "windowsVirtualKeyCode": cod, "nativeVirtualKeyCode": cod}
        cdp("Input.dispatchKeyEvent", type="keyDown", **b, **({"text": txt} if txt else {})); cdp("Input.dispatchKeyEvent", type="keyUp", **b); time.sleep(0.6)

    def digitar(x):
        cdp("Input.insertText", text=x); time.sleep(0.2)

    def foto(nome):
        open(os.path.join(S, f"qa_{nome}.png"), "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))

    cdp("Page.enable"); cdp("Runtime.enable")
    cdp("Page.navigate", url=LOCAL + "/#/"); time.sleep(1.5)
    js(f"localStorage.setItem('caixai.token', {json.dumps(tk)}); localStorage.removeItem('caixai.pdv.carrinho')")
    cdp("Page.navigate", url=LOCAL + "/?qa=1#/pdv"); time.sleep(2.5)
    digitar("50,00")
    js("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Abrir caixa')).click()"); time.sleep(2)
    for cod in ["3*2", "5"]:  # 3 bolos de fubá? (código 2) + feijão (código 5)
        digitar(cod); tecla("Enter")
    total = js("document.querySelector('aside .text-5xl')?.textContent")
    checar(total == "R$ 62,99", f"total na tela do caixa: {total}")
    tecla("F10"); digitar("70,00"); tecla("Enter"); tecla("Enter"); time.sleep(2.5)
    foto("ponta_concluida")
    texto_modal = js("document.querySelector('[role=dialog]')?.innerText") or ""
    checar("troco" in texto_modal.lower() and "7,01" in texto_modal, "tela mostra troco R$ 7,01")
    checar("Cupom impresso em Balcão" in texto_modal, "tela avisa que o cupom saiu na impressora")
    ws.close()

    # ---- confere o cupom que a impressora recebeu ----
    time.sleep(0.5)
    checar(len(impressos) == 2, f"impressora recebeu o cupom ({len(impressos)} impressões)")
    open(os.path.join(S, "cupom_qa.bin"), "wb").write(impressos[-1])
    dec = subprocess.run(["node", "-e", "import('@caixai/impressao').then(m=>{const b=require('fs').readFileSync(process.argv[1]);const r=m.decodificar(new Uint8Array(b));console.log(JSON.stringify(r))})", os.path.join(S, "cupom_qa.bin")], cwd=os.path.join(REPO, "apps", "local"), capture_output=True, text=True, encoding="utf-8")
    cupom = json.loads(dec.stdout)
    texto = "\n".join(cupom["linhas"])
    open(os.path.join(S, "cupom_qa.txt"), "w", encoding="utf-8").write(texto)
    checar("MERCADINHO BOM PREÇO" in texto, "cupom com o nome da empresa (acento certo)")
    checar("R$ 62,99" in texto and "R$ 7,01" in texto, "cupom com total e troco")
    checar("Obrigado e volte sempre!" in texto, "cupom com a mensagem do rodapé")
    checar(cupom["gaveta"] == 1 and cupom["cortes"] == 1, "gaveta abriu e o papel foi cortado")

    # ---- a venda sobe para a nuvem ----
    nuvem_tk = open(os.path.join(S, "tk.txt")).read().strip()
    achou = False
    for _ in range(12):
        http(LOCAL, "POST", "/local/sincronizar", {})
        vendas = http(NUVEM, "GET", "/v1/vendas", tk=nuvem_tk)
        if isinstance(vendas, list) and any(v["total"] == 6299 for v in vendas):
            achou = True; break
        time.sleep(2)
    checar(achou, "venda do caixa chegou na nuvem pela sincronização")
    est = http(NUVEM, "GET", "/v1/estoque", tk=nuvem_tk)
    print("estoque na nuvem:", {p["descricao"]: p["saldo"] for p in est if p["descricao"] in ("Bolo de Fubá", "Feijão Carioca 1kg")})
finally:
    if edge:
        edge.terminate()
    local.terminate()
    srv.close()
print("\nRESULTADO:", "TUDO OK" if not falhas else f"{len(falhas)} FALHA(S): {falhas}")
