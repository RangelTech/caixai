"""Testes do gerador (spec 91 §4.5). Rodar: python -m unittest discover -s test -v (de apps/horario)."""
import json
import random
import sys
import time
import unittest
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from horario.solver import resolver  # noqa: E402


def conferir(inst, alocs):
    """Verificador SEPARADO do otimizador (o da API é o do core, em TypeScript)."""
    erros = []
    t = inst["tempos"]
    aulas = {a["id"]: a for a in inst["aulas"]}
    profs = {p["id"]: p for p in inst["professores"]}
    salas = {s["id"]: s for s in inst["salas"]}
    qt = Counter(x["aula"] for x in alocs)
    for a in inst["aulas"]:
        if qt[a["id"]] != a["quantidade"]:
            erros.append(("quantidade", a["id"]))
    prof, turma, sala = set(), set(), set()
    pd, dd = Counter(), Counter()
    dia_t = defaultdict(list)
    for x in alocs:
        a = aulas[x["aula"]]
        s = x["slot"]
        for k, conj, nome in (((a["professor"], s), prof, "professor"), ((a["turma"], s), turma, "turma")):
            if k in conj:
                erros.append((nome, k))
            conj.add(k)
        if s in set(profs[a["professor"]].get("indisponivel") or []):
            erros.append(("indisponivel", a["id"], s))
        if a.get("tipo_sala"):
            if not x["sala"] or salas[x["sala"]].get("tipo") != a["tipo_sala"]:
                erros.append(("sala_errada", a["id"]))
            if (x["sala"], s) in sala:
                erros.append(("sala", x["sala"], s))
            sala.add((x["sala"], s))
        pd[(a["professor"], s // t)] += 1
        dd[(a["turma"], a["disciplina"], s // t)] += 1
        dia_t[(a["turma"], s // t)].append(s % t)
    for (p, d), n in pd.items():
        mx = profs[p].get("max_dia")
        if mx is not None and n > mx:
            erros.append(("carga_dia", p, d))
    for (tu, disc, d), n in dd.items():
        mx = min((a.get("max_dia") or 2) for a in inst["aulas"] if a["turma"] == tu and a["disciplina"] == disc)
        if n > mx:
            erros.append(("disciplina_dia", tu, disc, d))
    for tu in inst["turmas"]:
        if tu.get("sem_janela"):
            for d in range(inst["dias"]):
                ts = sorted(dia_t.get((tu["id"], d), []))
                if ts and ts[-1] - ts[0] + 1 != len(ts):
                    erros.append(("janela", tu["id"], d))
    return erros


def escola_media(seed=1):
    """12 turmas (6º ao 9º, A/B/C), 25 professores, 5 dias × 6 tempos = 30 aulas por semana, sem aula vaga."""
    rnd = random.Random(seed)
    grade = {"por": 5, "mat": 5, "cie": 3, "his": 3, "geo": 3, "ing": 2, "art": 2, "edf": 2, "red": 2, "esp": 2, "fil": 1}
    turmas = [{"id": f"{s}{l}", "nome": f"{s}º {l}", "sem_janela": True} for s in (6, 7, 8, 9) for l in "ABC"]
    turmas = turmas[:12]
    profs, aulas = [], []
    n_prof = {"por": 4, "mat": 4, "cie": 2, "his": 2, "geo": 2, "ing": 2, "art": 2, "edf": 2, "red": 2, "esp": 2, "fil": 1}
    pid = 0
    pool = {}
    for disc, n in n_prof.items():
        pool[disc] = []
        for _ in range(n):
            pid += 1
            ind = rnd.sample(range(30), 3)  # cada professor com 3 horários indisponíveis
            profs.append({"id": f"p{pid}", "nome": f"Prof {pid} ({disc})", "indisponivel": ind, "max_dia": 6})
            pool[disc].append(f"p{pid}")
    assert len(profs) == 25
    for i, t in enumerate(turmas):
        for disc, q in grade.items():
            p = pool[disc][i % len(pool[disc])]
            aulas.append({"id": f"{disc}-{t['id']}", "turma": t["id"], "disciplina": disc, "nome": disc, "professor": p, "quantidade": q, "tipo_sala": "quadra" if disc == "edf" else None, "pesada": disc == "mat"})
    salas = [{"id": "quadra1", "nome": "Quadra", "tipo": "quadra"}, {"id": "quadra2", "nome": "Quadra coberta", "tipo": "quadra"}]
    return {"dias": 5, "tempos": 6, "turmas": turmas, "professores": profs, "salas": salas, "aulas": aulas}


class TesteGerador(unittest.TestCase):
    def test_pequeno_resposta_conhecida(self):
        inst = {
            "dias": 2, "tempos": 2,
            "turmas": [{"id": "A", "nome": "A", "sem_janela": True}, {"id": "B", "nome": "B"}],
            "professores": [{"id": "ana", "nome": "Ana", "indisponivel": [0]}, {"id": "beto", "nome": "Beto"}],
            "salas": [],
            "aulas": [
                {"id": "matA", "turma": "A", "disciplina": "mat", "professor": "ana", "quantidade": 2},
                {"id": "porA", "turma": "A", "disciplina": "por", "professor": "beto", "quantidade": 2},
                {"id": "matB", "turma": "B", "disciplina": "mat", "professor": "ana", "quantidade": 1},
            ],
        }
        r = resolver(inst, tempo_max_s=10)
        self.assertIn(r.situacao, ("otimo", "viavel"))
        self.assertEqual(conferir(inst, r.alocacoes), [])
        self.assertNotIn(0, [x["slot"] for x in r.alocacoes if x["aula"].startswith("mat")])

    def test_escola_media_em_menos_de_60s(self):
        inst = escola_media()
        t0 = time.time()
        r = resolver(inst, tempo_max_s=50)
        dt = time.time() - t0
        print(f"\nescola média: {r.situacao} em {dt:.1f}s, custo {r.custo}")
        self.assertIn(r.situacao, ("otimo", "viavel"))
        self.assertLess(dt, 60)
        self.assertEqual(conferir(inst, r.alocacoes), [])
        self.assertEqual(len(r.alocacoes), 12 * 30)

    def test_impossivel_diz_o_que_trava(self):
        inst = {
            "dias": 1, "tempos": 3,
            "turmas": [{"id": "A", "nome": "7º A"}, {"id": "B", "nome": "7º B"}],
            "professores": [{"id": "ana", "nome": "Ana", "max_dia": 2}],
            "salas": [],
            "aulas": [
                {"id": "ingA", "turma": "A", "disciplina": "ing", "nome": "Inglês", "professor": "ana", "quantidade": 2},
                {"id": "ingB", "turma": "B", "disciplina": "ing", "nome": "Inglês", "professor": "ana", "quantidade": 1},
            ],
        }
        r = resolver(inst, tempo_max_s=10)
        self.assertEqual(r.situacao, "inviavel")
        self.assertTrue(any("carga diária de Ana" in t for t in r.travas), r.travas)

    def test_travada_e_sala_especial(self):
        inst = escola_media(seed=3)
        livre = lambda aid: next(s for s in range(30) if s not in next(p for p in inst["professores"] if p["id"] == next(a for a in inst["aulas"] if a["id"] == aid)["professor"])["indisponivel"])
        s1, s2 = livre("mat-6A"), livre("edf-6B")
        if s2 == s1:
            s2 = s1 + 1
        inst["travadas"] = [{"aula": "mat-6A", "slot": s1}, {"aula": "edf-6B", "slot": s2, "sala": "quadra2"}]
        r = resolver(inst, tempo_max_s=50)
        self.assertIn(r.situacao, ("otimo", "viavel"))
        self.assertIn({"aula": "mat-6A", "slot": s1, "sala": None}, r.alocacoes)
        self.assertIn({"aula": "edf-6B", "slot": s2, "sala": "quadra2"}, r.alocacoes)
        self.assertEqual(conferir(inst, r.alocacoes), [])

    def test_invalido(self):
        self.assertEqual(resolver({"dias": 0, "tempos": 3}).situacao, "invalido")


if __name__ == "__main__":
    unittest.main()
