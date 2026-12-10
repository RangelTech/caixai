"""Serviço do gerador de horário (spec 91 §4): API interna, só a API do Gesthor chama.

POST /resolver   {"instancia": {...}, "tempo_max_s": 60}  -> resultado (ver solver.Resultado)
GET  /saude      -> {"ok": true}
Autenticação: cabeçalho `x-horario-token` igual a HORARIO_TOKEN (obrigatório se a variável existir).
No máximo HORARIO_SIMULTANEOS rodadas ao mesmo tempo (padrão 2); passou disso, 429 e a API tenta depois.
"""
from __future__ import annotations

import hmac
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .solver import resolver

TOKEN = os.environ.get("HORARIO_TOKEN", "")
VAGAS = threading.BoundedSemaphore(int(os.environ.get("HORARIO_SIMULTANEOS", "2")))
TEMPO_TETO = float(os.environ.get("HORARIO_TEMPO_MAX_S", "120"))
TRABALHADORES = int(os.environ.get("HORARIO_TRABALHADORES", "8"))
LIMITE_CORPO = 5 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    server_version = "caixai-horario"

    def _json(self, status: int, corpo: dict) -> None:
        b = json.dumps(corpo, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, fmt, *args):  # sem log de corpo (dados da escola)
        pass

    def do_GET(self):
        if self.path == "/saude":
            return self._json(200, {"ok": True})
        return self._json(404, {"erro": "nao_encontrado"})

    def do_POST(self):
        if self.path != "/resolver":
            return self._json(404, {"erro": "nao_encontrado"})
        if TOKEN and not hmac.compare_digest(self.headers.get("x-horario-token", ""), TOKEN):
            return self._json(401, {"erro": "token"})
        n = int(self.headers.get("content-length") or 0)
        if n <= 0 or n > LIMITE_CORPO:
            return self._json(413, {"erro": "tamanho"})
        try:
            corpo = json.loads(self.rfile.read(n))
            inst = corpo["instancia"]
        except Exception:
            return self._json(400, {"erro": "json"})
        if not VAGAS.acquire(blocking=False):
            return self._json(429, {"erro": "ocupado", "mensagem": "O gerador está ocupado. Tente em instantes."})
        try:
            t = min(float(corpo.get("tempo_max_s") or 60), TEMPO_TETO)
            r = resolver(inst, tempo_max_s=t, trabalhadores=TRABALHADORES)
            return self._json(200, r.json())
        except Exception as e:  # nunca derruba o serviço
            return self._json(500, {"erro": "falha", "mensagem": type(e).__name__})
        finally:
            VAGAS.release()


def main() -> None:
    porta = int(os.environ.get("HORARIO_PORTA", "8090"))
    host = os.environ.get("HORARIO_HOST", "0.0.0.0")
    srv = ThreadingHTTPServer((host, porta), Handler)
    print(f"caixai-horario em {host}:{porta}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
