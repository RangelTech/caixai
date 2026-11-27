"""Prova da IA por empresa contra o 9Router multi-tenant REAL (repos/9router-multitenant), rodando local com MT_STRICT=1.
Cadeia: Caixaí (nuvem dev :8099) -> 9Router real (:20199) -> "IA da casa" falsa (:8196, OpenAI-compatível, em fluxo).
Confere: tenant criado por empresa, chave restrita ao combo, resposta chegando ao usuário, isolamento entre empresas e uso do mês.
Uso: python infra/qa_roteador_real.py <pasta_saida> [pasta_do_9router]"""
import json, os, secrets, subprocess, sys, tempfile, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

S = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(S)
ROTEADOR = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(REPO), "9router-multitenant")
SAIDA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "caixai_qa_9r")
os.makedirs(SAIDA, exist_ok=True)
B = "http://127.0.0.1:8099"
R9 = "http://127.0.0.1:20199"
TOKEN = secrets.token_hex(24)
falhas = []
pedidos_casa = []


def checar(cond, texto):
    print(("OK   " if cond else "FALHA"), texto)
    if not cond:
        falhas.append(texto)


class Casa(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"data": [{"id": "hermes-produtos", "object": "model"}]}).encode())

    def do_POST(self):
        corpo = json.loads(self.rfile.read(int(self.headers["content-length"])))
        pedidos_casa.append({"auth": self.headers.get("authorization"), "model": corpo.get("model"), "stream": corpo.get("stream")})
        texto = "Resposta da IA da casa pelo 9Router."
        if corpo.get("stream"):
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.end_headers()
            for p in texto.split(" "):
                self.wfile.write(f"data: {json.dumps({'id': 'x', 'object': 'chat.completion.chunk', 'model': 'hermes-produtos', 'choices': [{'index': 0, 'delta': {'content': p + ' '}}]})}\n\n".encode())
            self.wfile.write(f"data: {json.dumps({'id': 'x', 'object': 'chat.completion.chunk', 'choices': [{'index': 0, 'delta': {}, 'finish_reason': 'stop'}], 'usage': {'prompt_tokens': 50, 'completion_tokens': 8, 'total_tokens': 58}})}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")
        else:
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"id": "x", "object": "chat.completion", "choices": [{"index": 0, "message": {"role": "assistant", "content": texto}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 50, "completion_tokens": 8, "total_tokens": 58}}).encode())


def http(base, m, c, corpo=None, tk=None, h=None):
    r = urllib.request.Request(base + c, method=m, data=json.dumps(corpo).encode() if corpo is not None else None, headers={"content-type": "application/json", **({"authorization": "Bearer " + tk} if tk else {}), **(h or {})})
    try:
        x = urllib.request.urlopen(r, timeout=90)
        t = x.read().decode()
        try:
            return x.status, json.loads(t or "null")
        except ValueError:
            return x.status, t
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try:
            return e.code, json.loads(t or "{}")
        except ValueError:
            return e.code, t


def esperar(url, n=120):
    for _ in range(n):
        try:
            urllib.request.urlopen(url, timeout=3)
            return True
        except urllib.error.HTTPError:
            return True
        except Exception:
            time.sleep(0.5)
    return False


casa = ThreadingHTTPServer(("127.0.0.1", 8196), Casa)
threading.Thread(target=casa.serve_forever, daemon=True).start()
procs = []
try:
    env9 = {**os.environ, "MT_STRICT": "1", "MT_ADMIN_TOKEN": TOKEN, "MT_ALLOW_PRIVATE_URLS": "1", "DATA_DIR": os.path.join(SAIDA, f"9r_{int(time.time())}"), "INITIAL_PASSWORD": secrets.token_hex(8)}
    procs.append(subprocess.Popen(["node", "custom-server.js", "--port", "20199"], cwd=ROTEADOR, env=env9, stdout=open(os.path.join(SAIDA, "9router.log"), "w"), stderr=subprocess.STDOUT))
    checar(esperar(R9 + "/api/health"), "9Router real no ar")
    envc = {**os.environ, "CAIXAI_PGLITE": os.path.join(SAIDA, f"pg_{int(time.time())}"), "CAIXAI_PORTA": "8099", "CAIXAI_CHAVE_FISCAL": secrets.token_hex(32),
            "CAIXAI_ROTEADOR_URL": R9, "CAIXAI_ROTEADOR_TOKEN": TOKEN, "CAIXAI_IA_CASA_URL": "http://127.0.0.1:8196/v1", "CAIXAI_IA_CASA_CHAVE": "sk-casa-qa", "CAIXAI_IA_CASA_MODELO": "hermes-produtos"}
    envc.pop("CAIXAI_IA_URL", None)
    procs.append(subprocess.Popen(["node", os.path.join(REPO, "apps", "api", "dist", "main.js")], cwd=os.path.join(REPO, "apps", "api"), env=envc, stdout=open(os.path.join(SAIDA, "nuvem.log"), "w"), stderr=subprocess.STDOUT))
    checar(esperar(B + "/v1/saude"), "nuvem do Caixaí no ar")

    _, e1 = http(B, "POST", "/v1/empresas", {"empresa": "Mercadinho Bom Preço", "nome": "Rosa", "email": "rosa@bp.com", "senha": "senha-forte-1"})
    _, e2 = http(B, "POST", "/v1/empresas", {"empresa": "Padaria Pão Quente", "nome": "Beto", "email": "beto@pq.com", "senha": "senha-forte-1"})
    for nome, e in [("Mercadinho", e1), ("Padaria", e2)]:
        st, txt = http(B, "POST", "/v1/ia/perguntar", {"mensagem": "Quanto vendi hoje?"}, e["token"])
        ev = [json.loads(l[5:]) for l in str(txt).split("\n") if l.startswith("data:")]
        texto = "".join(x.get("t", "") for x in ev if x.get("tipo") == "texto")
        checar(st == 200 and "Resposta da IA da casa" in texto, f"{nome}: resposta da IA da casa pelo 9Router real ({st} {str(txt)[:160]})")
    eu1 = http(B, "GET", "/v1/eu", None, e1["token"])[1]
    t1 = eu1.get("empresa", {}).get("id") or eu1.get("tenant_id")
    adm = {"x-admin-token": TOKEN}
    st, ten = http(R9, "GET", f"/api/tenants/{t1}", None, None, {**adm, "x-tenant-id": t1})
    checar(st == 200, f"tenant da empresa existe no 9Router ({st})")
    st, keys = http(R9, "GET", "/api/keys", None, None, {**adm, "x-tenant-id": t1})
    ks = keys.get("keys", []) if isinstance(keys, dict) else []
    checar(len(ks) == 1 and ks[0].get("allowedCombos") == ["caixai"] and "***" in str(ks[0].get("key")), f"uma chave restrita ao combo caixai, mascarada na listagem ({ks})")
    st, combos = http(R9, "GET", "/api/combos", None, None, {**adm, "x-tenant-id": t1})
    checar(isinstance(combos, dict) and [c.get("name") for c in combos.get("combos", [])] == ["caixai"], f"combo caixai do tenant ({combos})")
    checar(len(pedidos_casa) >= 2 and all(p["auth"] == "Bearer sk-casa-qa" for p in pedidos_casa), f"a IA da casa recebeu as perguntas com a chave da casa ({pedidos_casa[:2]})")
    # segunda pergunta não cria outra chave
    http(B, "POST", "/v1/ia/perguntar", {"mensagem": "E ontem?"}, e1["token"])
    ks2 = http(R9, "GET", "/api/keys", None, None, {**adm, "x-tenant-id": t1})[1].get("keys", [])
    checar(len(ks2) == 1, "a segunda pergunta reaproveita a chave")
    time.sleep(2)
    st, uso = http(B, "GET", "/v1/ia/uso", None, e1["token"])
    checar(st == 200 and uso.get("fonte") == "9router" and (uso.get("perguntas") or 0) >= 2, f"uso do mês vindo do 9Router ({uso})")
    # isolamento: a chave de uma empresa não serve com o x-tenant-id de outra no gerenciamento
    eu2 = http(B, "GET", "/v1/eu", None, e2["token"])[1]
    t2 = eu2.get("empresa", {}).get("id") or eu2.get("tenant_id")
    st, _ = http(R9, "GET", f"/api/tenants/{t1}/usage", None, None, {**adm, "x-tenant-id": t2})
    checar(st == 403, f"9Router barra uso de outro tenant ({st})")
finally:
    for p in procs:
        p.kill()
    casa.shutdown()
print("FALHAS:", falhas if falhas else "nenhuma")
