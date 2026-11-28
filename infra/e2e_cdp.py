"""E2E por casos de uso, no Chrome do Lucas (relay CDP em 127.0.0.1:9333), contra PRODUÇÃO com a conta demo.
Cliques e teclas de verdade (mouse/teclado do CDP), rolagem incluída. Não paga nada de verdade (cancela Pix/cartão).

Casos:
  1. Entrar (digitação real) e cair no Início.
  2. Pagamentos online: escolher "Nenhuma" (só registro) -> caixa não oferece QR; voltar para a conta.
  3. Caixa: passar produto pelo código, Pix com QR real, cancelar e fechar em dinheiro.
  4. Caixa: crédito -> "Digitar o cartão" abre o formulário seguro (secure-fields do MP), Voltar funciona (rolagem).
  5. Caixa: venda no crediário para um cliente (F4), parcelas.
  6. Contas a receber: cliente aparece; "Mandar link de pagamento" gera link real; cartão digitado abre.
  7. Régua: abrir "Escolher os dias" e alternar um dia (e voltar).
  8. Buscas: pedidos/vendas/notas aceitam busca sem erro.

Uso: python infra/e2e_cdp.py  (lê o login demo do cofre personal-skills/secrets/caixai-acesso-demo.env)
"""
import json, os, sys, time, urllib.request

BASE = "https://caixai.rangeltech.net"
COFRE = os.path.expanduser(r"~/Desktop/claude/personal-skills/secrets/caixai-acesso-demo.env")
falhas, oks = [], []


def cdp(method, params=None, sid=None):
    d = json.dumps({"method": method, "params": params or {}, **({"sessionId": sid} if sid else {})}).encode()
    r = urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:9333/", data=d, headers={"content-type": "application/json"}), timeout=130)
    j = json.loads(r.read())
    if "error" in j and "result" not in j:
        raise RuntimeError(j["error"])
    return j.get("result", j)


alvo = cdp("Target.createTarget", {"url": "about:blank"})["targetId"]
SID = cdp("Target.attachToTarget", {"targetId": alvo, "flatten": True})["sessionId"]


def ativar():
    cdp("Target.activateTarget", {"targetId": alvo})


def js(expr):
    r = cdp("Runtime.evaluate", {"expression": expr, "awaitPromise": True, "returnByValue": True}, SID)
    return None if "exceptionDetails" in r else r.get("result", {}).get("value")


def ir(caminho, espera=5):
    ativar()
    # cada passo carrega a página do zero (mesmo endereço com # não recarrega e deixaria painéis abertos)
    cdp("Page.navigate", {"url": f"{BASE}/?t={int(time.time() * 1000)}{caminho.lstrip('/')}"}, SID)
    time.sleep(espera)


def clicar(expr, espera=2.0):
    ativar()
    ok = js(f"(()=>{{const e=({expr});if(!e)return false;e.scrollIntoView({{block:'center',behavior:'instant'}});return true}})()")
    if not ok:
        return False
    time.sleep(0.5)
    pos = js(f"(()=>{{const b=({expr}).getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]}})()")
    for t in ("mouseMoved", "mousePressed", "mouseReleased"):
        cdp("Input.dispatchMouseEvent", {"type": t, "x": pos[0], "y": pos[1], "button": "left", "clickCount": 1}, SID)
    time.sleep(espera)
    return True


def digitar(expr, texto):
    clicar(expr, 0.2)
    js(f"(()=>{{const e=({expr});e.select&&e.select()}})()")
    for ch in texto:
        cdp("Input.dispatchKeyEvent", {"type": "keyDown", "text": ch}, SID)
        cdp("Input.dispatchKeyEvent", {"type": "keyUp"}, SID)


def tecla(nome, vk, texto=None, espera=1.5):
    d = {"type": "keyDown" if texto else "rawKeyDown", "key": nome, "code": nome, "windowsVirtualKeyCode": vk}
    if texto:
        d["text"] = texto
    cdp("Input.dispatchKeyEvent", d, SID)
    cdp("Input.dispatchKeyEvent", {"type": "keyUp", "key": nome, "code": nome, "windowsVirtualKeyCode": vk}, SID)
    time.sleep(espera)


def checar(cond, texto):
    (oks if cond else falhas).append(texto)
    print(("OK   " if cond else "FALHA"), texto, flush=True)


BOTAO = "[...document.querySelectorAll('{sel}')].find(b=>{cond})"
def botao(texto_exato=None, contem=None, sel="button"):
    cond = f"b.innerText.replace(/\\n/g,' ').trim()==={json.dumps(texto_exato)}" if texto_exato else f"b.innerText.includes({json.dumps(contem)})"
    return BOTAO.format(sel=sel, cond=cond)


def dialogo():
    return js("[...document.querySelectorAll('[role=dialog]')].map(x=>x.innerText).join(' || ')") or ""


def passar_produto(codigo="1"):
    digitar("document.querySelector('input[aria-label=\"Código do produto\"]')", codigo)
    tecla("Enter", 13, "\r")


def concluir_em_dinheiro():
    clicar(botao("1 Dinheiro", sel="[role=dialog] button"), 1)
    clicar(botao(contem="Lançar", sel="[role=dialog] button"), 1.5)
    clicar(botao(contem="Concluir", sel="[role=dialog] button"), 3)


env = dict(l.strip().split("=", 1) for l in open(COFRE, encoding="utf-8") if "=" in l and not l.startswith("#"))
try:
    # 1. entrar
    ir("/#/entrar", 5)
    if js("!!document.querySelector('input[type=password]')"):
        digitar("document.querySelector('input[type=email]')", env["CAIXAI_DEMO_EMAIL"])
        digitar("document.querySelector('input[type=password]')", env["CAIXAI_DEMO_SENHA"])
        clicar(botao("Entrar"), 5)
    checar("Pagamentos online" in (js("document.body.innerText") or ""), "1. entrou e vê o menu")

    # 2. conta de pagamento: nenhuma -> caixa sem QR; volta para a conta
    ir("/#/pagamentos", 5)
    radios = js("[...document.querySelectorAll('[role=radio]')].map(r=>r.innerText.split('\\n')[0])") or []
    checar(any("Nenhuma" in r for r in radios) and len(radios) >= 2, f"2a. lista de contas com Nenhuma ({len(radios)} opções)")
    clicar("[...document.querySelectorAll('[role=radio]')].find(r=>/Nenhuma/.test(r.innerText))", 3)
    checar(js("[...document.querySelectorAll('[role=radio]')].find(r=>/Nenhuma/.test(r.innerText)).getAttribute('aria-checked')") == "true", "2b. Nenhuma marcada")
    ir("/#/pdv", 5)
    if "Abrir caixa" in (js("document.body.innerText") or ""):
        digitar("[...document.querySelectorAll('input')].find(i=>i.offsetParent)", "0")
        clicar(botao("Abrir caixa"), 4)
    passar_produto()
    tecla("F12", 123, espera=3)
    checar("Mostrar QR do Pix" not in dialogo() and "Lançar" in dialogo(), "2c. sem conta: Pix só registra (sem QR)")
    concluir_em_dinheiro()
    ir("/#/pagamentos", 5)
    clicar("[...document.querySelectorAll('[role=radio]')].find(r=>/Mercado Pago/.test(r.innerText))", 3)
    checar(js("[...document.querySelectorAll('[role=radio]')].find(r=>/Mercado Pago/.test(r.innerText)).getAttribute('aria-checked')") == "true", "2d. conta Mercado Pago marcada de volta")

    # 3. Pix real no caixa
    ir("/#/pdv", 5)
    passar_produto()
    tecla("F12", 123, espera=3)
    clicar(botao(contem="Mostrar QR do Pix", sel="[role=dialog] button"), 7)
    d = dialogo()
    checar("br.gov.bcb.pix" in d and js("[...document.querySelectorAll('[role=dialog] img, [role=dialog] svg')].length") > 0, "3a. Pix com QR real na tela")
    clicar(botao(contem="Cancelar e escolher outra forma"), 2)
    concluir_em_dinheiro()
    checar("Nenhum item" in (js("document.body.innerText") or ""), "3b. venda fechada em dinheiro")

    # 4. cartão digitado
    passar_produto()
    tecla("F10", 121, espera=2)
    clicar(botao("4 Crédito", sel="[role=dialog] button"), 1.5)
    clicar(botao("Digitar o cartão", sel="[role=dialog] button"), 10)
    hosts = js("[...document.querySelectorAll('[role=dialog] iframe')].map(f=>{try{return new URL(f.src).host}catch(e){return ''}})") or []
    checar("secure-fields.mercadopago.com" in hosts, "4a. formulário seguro do cartão abriu")
    checar(clicar(botao(contem="Voltar e escolher outra forma"), 2) and "Dinheiro" in dialogo(), "4b. Voltar do cartão funciona (rolagem)")
    concluir_em_dinheiro()

    # 5. crediário
    passar_produto("2*1")
    tecla("F4", 115, espera=2)
    digitar("document.querySelector('[role=dialog] input')", "Cliente Teste")
    time.sleep(2)
    clicar("[...document.querySelectorAll('[role=dialog] button')].find(b=>/Cliente Teste/.test(b.innerText))", 2)
    tecla("F10", 121, espera=2)
    clicar(botao("5 Crediário", sel="[role=dialog] button"), 1.5)
    clicar(botao(contem="Lançar", sel="[role=dialog] button"), 1.5)
    checar("Parcelas" in dialogo(), "5a. crediário pede parcelas e vencimento")
    clicar(botao(contem="Concluir", sel="[role=dialog] button"), 4)
    checar("Nenhum item" in (js("document.body.innerText") or ""), "5b. venda no crediário fechada")

    # 6. contas a receber
    ir("/#/receber", 6)
    checar(clicar("[...document.querySelectorAll('main button')].find(b=>/Cliente Teste/.test(b.innerText))", 3), "6a. cliente do crediário na lista")
    clicar(botao("Mandar link de pagamento"), 8)
    checar("mercadopago.com" in dialogo() or "mercadopago.com" in (js("document.body.innerText") or ""), "6b. link de pagamento real")
    clicar(botao(contem="Cancelar e escolher outra forma"), 2)
    clicar("[...document.querySelectorAll('[role=radio]')].find(b=>b.innerText.trim()==='Cartão de crédito')", 1)
    clicar(botao("Digitar o cartão"), 10)
    hosts = js("[...document.querySelectorAll('iframe')].map(f=>{try{return new URL(f.src).host}catch(e){return ''}})") or []
    checar("secure-fields.mercadopago.com" in hosts, "6c. cartão digitado nas contas a receber")
    clicar(botao(contem="Voltar e escolher outra forma"), 2)

    # 7. régua
    ir("/#/receber", 5)
    clicar(botao("Escolher os dias"), 1)
    antes = js("[...document.querySelectorAll('button[aria-pressed=true]')].length")
    clicar("[...document.querySelectorAll('button[aria-pressed]')].find(b=>b.innerText.trim()==='30 dias')", 2)
    depois = js("[...document.querySelectorAll('button[aria-pressed=true]')].length")
    clicar("[...document.querySelectorAll('button[aria-pressed]')].find(b=>b.innerText.trim()==='30 dias')", 2)
    checar(depois == antes + 1, "7. régua: marcar e desmarcar um dia")

    # 8. buscas
    for tela in ("pedidos", "vendas", "notas"):
        ir(f"/#/{tela}", 4)
        ok = js("!!document.querySelector('input[aria-label=\"Buscar na lista\"]')")
        if ok:
            digitar("document.querySelector('input[aria-label=\"Buscar na lista\"]')", "pao")
            time.sleep(2)
        checar(ok and "Algo deu errado" not in (js("document.body.innerText") or ""), f"8. busca em {tela}")
finally:
    cdp("Target.closeTarget", {"targetId": alvo})

print(f"\n{len(oks)} ok, {len(falhas)} falhas")
for f in falhas:
    print("  -", f)
sys.exit(1 if falhas else 0)
