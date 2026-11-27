"""QA visual (volta 46): Compras recebidas + devolução parcial ao fornecedor, aba de NFS-e recebidas e NFS-e da venda mista.
Sobe a nuvem de desenvolvimento em 127.0.0.1:8099 com um PGlite novo, semeia pela API e tira prints com o Edge headless."""
import base64, json, os, secrets, subprocess, sys, tempfile, time, urllib.request
import websocket

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
B = "http://127.0.0.1:8099"
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa46")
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


dados = json.loads(subprocess.run(["node", os.path.join(S, "qa_v46_dados.mjs")], capture_output=True, text=True, check=True).stdout)
env = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{int(time.time())}"), "CAIXAI_PORTA": "8099", "CAIXAI_CHAVE_FISCAL": secrets.token_hex(32), "CAIXAI_WEB": os.path.join(REPO, "apps", "web", "dist")}
nuvem = subprocess.Popen(["node", os.path.join(REPO, "apps", "api", "dist", "main.js")], cwd=os.path.join(REPO, "apps", "api"), env=env, stdout=open(os.path.join(SAIDA, "nuvem.log"), "w"), stderr=subprocess.STDOUT)
edge = None
try:
    for _ in range(80):
        try:
            urllib.request.urlopen(B + "/v1/saude"); break
        except Exception:
            time.sleep(0.5)
    tk = http("POST", "/v1/empresas", {"empresa": "Bom Preço Mercearia", "nome": "Rosa Lima", "email": "rosa@bp.com", "senha": "senha-forte-1"})["token"]
    end = {"logradouro": "Av Rio Grande do Sul", "numero": "343", "complemento": "Sala 03", "bairro": "Setor Campinas", "cMun": "5208707", "municipio": "Goiania", "uf": "GO", "cep": "74520-070"}
    checar("erro_http" not in http("PUT", "/v1/fiscal/config", {"cnpj": "65.505.647/0001-10", "ie": "101234567", "regime": "simples", "razao_social": "Bom Preco Mercearia Ltda", "endereco": end, "csc_id": "1", "csc": "0123456789ABCDEF0123456789ABCDEF", "im": "123456", "ctribnac_padrao": "010101"}, tk), "config fiscal")
    checar("erro_http" not in http("POST", "/v1/fiscal/certificado", {"pfx_base64": dados["pfx"], "senha": "teste"}, tk), "certificado de teste")
    http("POST", "/v1/fiscal/modelos", {"nome": "Revenda (Simples)", "perfil": {"icms": "tributado", "aliq_icms_bp": 1900, "pis_cofins": "tributado"}, "padrao": True}, tk)
    refri = http("POST", "/v1/produtos", {"descricao": "Refrigerante lata 350ml", "preco": 550, "ncm": "22021000", "cest": "0300700"}, tk)["id"]
    arroz = http("POST", "/v1/produtos", {"descricao": "Arroz tipo 1 5kg", "preco": 2990, "ncm": "10063021"}, tk)["id"]
    srv = http("POST", "/v1/produtos", {"descricao": "Entrega e montagem", "preco": 3500, "tipo": "servico"}, tk)["id"]
    ent = http("POST", "/v1/entradas/xml", {"xml": dados["compra"]}, tk)
    checar("id" in ent, "entrada por XML")
    lanc = http("POST", f"/v1/entradas/{ent['id']}/lancar", {"itens": [{"n": 1, "produto_id": refri, "fator": 12000}, {"n": 2, "produto_id": arroz}], "contas": "nenhuma"}, tk)
    checar("erro_http" not in lanc, f"entrada lançada {lanc}")
    import uuid
    http("POST", "/v1/caixa/abrir", {"valor_abertura": 0}, tk)
    vid = str(uuid.uuid4())
    v = http("POST", "/v1/vendas", {"id": vid, "itens": [{"produto_id": refri, "quantidade": 2000}, {"produto_id": srv}], "pagamentos": [{"forma": "pix", "valor": 4600}]}, tk)
    checar("erro_http" not in v, f"venda mista {v if 'erro_http' in v else ''}")
    det = http("GET", f"/v1/vendas/{vid}", None, tk)
    checar(det.get("tem_servico") and det.get("tem_mercadoria"), "venda mista: tem serviço e mercadoria")

    EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    edge = subprocess.Popen([EDGE, "--headless=new", "--remote-debugging-port=9446", "--window-size=1366,900", "--hide-scrollbars", f"--user-data-dir={os.path.join(SAIDA, 'edge')}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            pagina = next(t for t in json.loads(urllib.request.urlopen("http://127.0.0.1:9446/json").read()) if t["type"] == "page"); break
        except Exception:
            time.sleep(0.2)
    ws = websocket.create_connection(pagina["webSocketDebuggerUrl"], timeout=60)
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
        open(os.path.join(SAIDA, f"qa46_{nome}.png"), "wb").write(base64.b64decode(cdp("Page.captureScreenshot", format="png")["data"]))
        print("print", os.path.join(SAIDA, f"qa46_{nome}.png"))

    def clicar(texto, escopo="document"):
        return js(f"(()=>{{const b=[...{escopo}.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith({json.dumps(texto)}));if(b){{b.click();return true}}return false}})()")

    cdp("Page.enable"); cdp("Runtime.enable")
    cdp("Page.navigate", url=B + "/?qa=0"); time.sleep(3)
    js(f"localStorage.setItem('caixai.token', {json.dumps(tk)})")
    cdp("Page.navigate", url=B + "/?qa=1#/notas/compras"); time.sleep(4); foto("compras")
    checar(bool(js("document.body.innerText.includes('Distribuidora Goiana')")), "lista de compras mostra o fornecedor")
    checar(bool(js("[...document.querySelectorAll('main button')].some(b=>b.textContent.includes('NF-e nº 4521'))")) or clicar("NF-e nº 4521", "document.querySelector('main')"), "abre a compra")
    js("[...document.querySelectorAll('main button')].find(b=>b.textContent.includes('NF-e nº 4521'))?.click()"); time.sleep(2); foto("compra_painel")
    checar(clicar("Devolver ao fornecedor"), "botão Devolver ao fornecedor")
    time.sleep(1.5)
    # devolve 2 das 5 caixas e nada do arroz
    js("""(()=>{const set=(el,v)=>{const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};
      const q=[...document.querySelectorAll('input[aria-label^="Quantidade a devolver"]')];set(q[0],'2');set(q[1],'0');})()""")
    time.sleep(1); foto("devolucao_parcial")
    checar(bool(js("document.body.innerText.includes('Devolução parcial')")), "mostra devolução parcial")
    js("""(()=>{const set=(el,v)=>{const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};
      set([...document.querySelectorAll('input[aria-label^="Quantidade a devolver"]')][0],'9')})()"""); time.sleep(1); foto("devolucao_excesso")
    checar(bool(js("document.body.innerText.includes('a nota tem só')")), "barra quantidade maior que a nota")
    cdp("Page.navigate", url=B + "/?qa=2#/notas/compras"); time.sleep(3.5)
    clicar("Serviços (NFS-e)"); time.sleep(1.5); foto("servicos_tomados")
    clicar("Buscar no Ambiente Nacional"); time.sleep(8); foto("servicos_busca")
    cdp("Page.navigate", url=B + "/?qa=3#/vendas"); time.sleep(3.5)
    js("[...document.querySelectorAll('main button')].find(b=>b.textContent.includes('Venda nº'))?.click()"); time.sleep(2.5); foto("venda_mista")
    checar(bool(js("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Emitir NFS-e'))")), "venda mista mostra Emitir NFS-e")
    checar(bool(js("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Emitir NFC-e'))")), "venda mista mostra Emitir NFC-e")
    cdp("Page.navigate", url=B + "/?qa=4#/notas"); time.sleep(3.5)
    checar(clicar("Inutilizar numeração"), "botão Inutilizar numeração")
    time.sleep(1.5)
    js("""(()=>{const set=(el,v)=>{const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};
      const c=[...document.querySelectorAll('aside input, [role=dialog] input')];set(c[1],'15');set(c[2],'17');set(c[3],'Numeracao pulada por queda de energia');})()""")
    time.sleep(1); foto("inutilizar")
    ws.close()
finally:
    if edge:
        edge.kill()
    nuvem.kill()
print("FALHAS:", falhas if falhas else "nenhuma")
