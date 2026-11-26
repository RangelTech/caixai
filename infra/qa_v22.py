"""QA visual das telas fiscais (Notas, Configuração, Modelos) e do botão Emitir NFC-e (nuvem de dev :8099)."""
import base64, json, os, subprocess, time, urllib.request
import websocket

S = os.path.dirname(os.path.abspath(__file__))
B = "http://127.0.0.1:8099"
TK = open(os.path.join(S, "tk.txt")).read().strip()


def api(m, c, corpo=None):
    r = urllib.request.Request(B + c, method=m, data=json.dumps(corpo).encode() if corpo is not None else None, headers={"content-type": "application/json", "authorization": "Bearer " + TK})
    try:
        return json.loads(urllib.request.urlopen(r).read() or b"null")
    except urllib.error.HTTPError as e:
        return {"erro_http": e.code, "corpo": e.read().decode()[:200]}


end = {"logradouro": "Av Rio Grande do Sul", "numero": "343", "complemento": "Sala 03", "bairro": "Setor Campinas", "cMun": "5208707", "municipio": "Goiania", "uf": "GO", "cep": "74520-070"}
print(api("PUT", "/v1/fiscal/config", {"cnpj": "65.505.647/0001-10", "ie": "", "regime": "simples", "razao_social": "Bom Preco Mercearia Ltda", "endereco": end, "csc_id": "1", "csc": "0123456789ABCDEF0123456789ABCDEF"}))
print(api("POST", "/v1/fiscal/certificado", {"pfx_base64": open(os.path.join(S, "teste.pfx.b64")).read(), "senha": "teste"}))
if not api("GET", "/v1/fiscal/modelos"):
    print(api("POST", "/v1/fiscal/modelos", {"nome": "Revenda (Simples)", "perfil": {"icms": "tributado", "aliq_icms_bp": 1900, "pis_cofins": "tributado", "aprox_federal_bp": 1345, "aprox_estadual_bp": 1900}, "padrao": True}))
    print(api("POST", "/v1/fiscal/modelos", {"nome": "Bebidas com ST", "perfil": {"icms": "st_anterior", "pis_cofins": "monofasico"}}))
vendas = api("GET", "/v1/vendas?de=0&ate=9999999999999")
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
proc = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9399", "--window-size=1366,860", "--hide-scrollbars", f"--user-data-dir={os.path.join(S, 'edge_qa4')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(50):
        try:
            pagina = next(t for t in json.loads(urllib.request.urlopen("http://127.0.0.1:9399/json").read()) if t["type"] == "page"); break
        except Exception:
            time.sleep(0.2)
    ws = websocket.create_connection(pagina["webSocketDebuggerUrl"], timeout=30)
    n = [0]

    def cdp(m, **p):
        n[0] += 1
        ws.send(json.dumps({"id": n[0], "method": m, "params": p}))
        while True:
            x = json.loads(ws.recv())
            if x.get("id") == n[0]:
                return x.get("result", x)

    def js(e):
        return cdp("Runtime.evaluate", expression=e, awaitPromise=True, returnByValue=True).get("result", {}).get("value")

    def foto(nome):
        open(os.path.join(S, f"qa_{nome}.png"), "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", nome)

    cdp("Page.enable"); cdp("Runtime.enable")
    cdp("Page.navigate", url=B + "/"); time.sleep(1)
    js(f"localStorage.setItem('caixai.token', {json.dumps(TK)})")
    for rota in ["notas", "notas/config", "notas/modelos"]:
        cdp("Page.navigate", url=f"{B}/?r={rota.replace('/', '_')}#/{rota}"); time.sleep(2.5); foto(rota.replace("/", "_"))
    js("[...document.querySelectorAll('main button')].find(b=>b.textContent.includes('Bebidas com ST'))?.click()"); time.sleep(1.5); foto("modelo_painel")
    cdp("Page.navigate", url=f"{B}/?r=v2#/vendas"); time.sleep(2.5)
    js("[...document.querySelectorAll('button')].find(b=>b.textContent==='30 dias')?.click()"); time.sleep(1.5)
    js("[...document.querySelectorAll('main button')].find(b=>b.textContent.includes('Venda nº'))?.click()"); time.sleep(1.5); foto("venda_emitir")
    ws.close()
finally:
    proc.terminate()
