"""Gerador de horário escolar (spec 91 §4) com OR-Tools CP-SAT.

Por que CP-SAT (estudo na spec 91 §1.3): o problema é timetabling (NP-difícil). O CP-SAT junta propagação exata (garante
as regras fortes e PROVA quando não há solução) com LNS e busca local em portfólio paralelo; os vencedores das
competições (GOAL no ITC2011, MaxSAT-LNS, MIP + matheurística no ITC2019) usam essas mesmas peças.

Entrada: o mesmo JSON de `InstanciaHorario` do core (packages/core/src/escola.ts). Saída: alocações + custo + relatório.
Quando não há solução, cada grupo de regra forte entra com um literal de ativação; o CP-SAT devolve um conjunto de
grupos que, juntos, travam (o que a coordenação precisa afrouxar).
"""
from __future__ import annotations

import time
from collections import defaultdict
from dataclasses import dataclass, field

from ortools.sat.python import cp_model

DIAS = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"]

# pesos das regras fracas (mesma ordem de importância do custoHorario do core)
PESO_JANELA = 3
PESO_PREFERENCIA = 2
PESO_PESADA = 2
PESO_CONCENTRACAO = 1
PESO_DUPLA = 1


@dataclass
class Resultado:
    situacao: str  # "otimo" | "viavel" | "inviavel" | "sem_solucao_no_tempo" | "invalido"
    alocacoes: list[dict] = field(default_factory=list)
    custo: dict = field(default_factory=dict)
    travas: list[str] = field(default_factory=list)
    segundos: float = 0.0
    mensagem: str = ""

    def json(self) -> dict:
        return {"situacao": self.situacao, "alocacoes": self.alocacoes, "custo": self.custo, "travas": self.travas, "segundos": round(self.segundos, 2), "mensagem": self.mensagem}


def _validar(inst: dict) -> str | None:
    try:
        dias, tempos = int(inst["dias"]), int(inst["tempos"])
    except Exception:
        return "dias e tempos são obrigatórios"
    if not (1 <= dias <= 7 and 1 <= tempos <= 16):
        return "dias de 1 a 7 e tempos de 1 a 16"
    turmas = {t["id"] for t in inst.get("turmas", [])}
    profs = {p["id"] for p in inst.get("professores", [])}
    if len(inst.get("aulas", [])) > 5000:
        return "grade grande demais para uma rodada (divida por curso ou turno)"
    for a in inst.get("aulas", []):
        if a.get("turma") not in turmas or a.get("professor") not in profs:
            return f"aula {a.get('id')} com turma ou professor que não existe"
        if int(a.get("quantidade", 0)) < 0:
            return f"aula {a.get('id')} com quantidade negativa"
    return None


def _slots_da_turma(inst: dict, t: dict) -> list[int]:
    total = inst["dias"] * inst["tempos"]
    s = [x for x in (t.get("slots") or []) if 0 <= x < total]
    return sorted(set(s)) if s else list(range(total))


def resolver(inst: dict, tempo_max_s: float = 60.0, trabalhadores: int = 8, semente: int = 7, diagnosticar: bool = True) -> Resultado:
    inicio = time.time()
    erro = _validar(inst)
    if erro:
        return Resultado("invalido", mensagem=erro)
    dias, tempos = int(inst["dias"]), int(inst["tempos"])
    total = dias * tempos
    turmas = {t["id"]: t for t in inst.get("turmas", [])}
    profs = {p["id"]: p for p in inst.get("professores", [])}
    salas = inst.get("salas", [])
    salas_por_tipo: dict[str, list[str]] = defaultdict(list)
    for s in salas:
        if s.get("tipo"):
            salas_por_tipo[s["tipo"]].append(s["id"])
    aulas = [a for a in inst.get("aulas", []) if int(a.get("quantidade", 0)) > 0]
    travadas = inst.get("travadas") or []

    estado = _montar(inst, dias, tempos, total, turmas, profs, salas_por_tipo, aulas, travadas)
    m, x, y, grupos, janelas, prefs, conc, idx = estado

    sol = cp_model.CpSolver()
    sol.parameters.max_time_in_seconds = float(tempo_max_s)
    sol.parameters.num_workers = int(trabalhadores)
    sol.parameters.random_seed = int(semente)
    for g in grupos.values():
        m.Add(g == 1)
    st = sol.Solve(m)
    return _resultado(st, sol, inst, x, y, janelas, prefs, conc, idx, turmas, grupos, tempo_max_s, inicio, diagnosticar, estado_args=(inst, dias, tempos, total, turmas, profs, salas_por_tipo, aulas, travadas))


def _montar(inst, dias, tempos, total, turmas, profs, salas_por_tipo, aulas, travadas):
    m = cp_model.CpModel()
    grupos: dict[str, cp_model.IntVar] = {}  # literal de ativação por grupo de regra forte (para dizer o que trava)

    def grupo(nome: str) -> cp_model.IntVar:
        if nome not in grupos:
            grupos[nome] = m.NewBoolVar(nome)
        return grupos[nome]

    x: dict[tuple[str, int], cp_model.IntVar] = {}
    y: dict[tuple[str, int, str], cp_model.IntVar] = {}
    nome_aula = {a["id"]: f"{a.get('nome') or a['disciplina']} ({turmas[a['turma']]['nome']})" for a in aulas}
    for a in aulas:
        p = profs[a["professor"]]
        indisp = set(p.get("indisponivel") or [])
        for s in _slots_da_turma(inst, turmas[a["turma"]]):
            v = m.NewBoolVar(f"x_{a['id']}_{s}")
            x[(a["id"], s)] = v
            if s in indisp:
                # disponibilidade do professor: regra forte com nome, para o diagnóstico
                m.Add(v == 0).OnlyEnforceIf(grupo(f"disponibilidade de {p['nome']}"))
            if a.get("tipo_sala"):
                opcoes = salas_por_tipo.get(a["tipo_sala"], [])
                vs = []
                for r in opcoes:
                    w = m.NewBoolVar(f"y_{a['id']}_{s}_{r}")
                    y[(a["id"], s, r)] = w
                    vs.append(w)
                if vs:
                    m.Add(sum(vs) == v)
                else:
                    m.Add(v == 0).OnlyEnforceIf(grupo(f"sala do tipo {a['tipo_sala']}"))

    # 1) quantidade semanal de cada aula
    for a in aulas:
        vs = [v for (aid, _), v in x.items() if aid == a["id"]]
        m.Add(sum(vs) == int(a["quantidade"])).OnlyEnforceIf(grupo(f"aulas por semana de {nome_aula[a['id']]}"))

    por_slot_turma: dict[tuple[str, int], list] = defaultdict(list)
    por_slot_prof: dict[tuple[str, int], list] = defaultdict(list)
    por_dia_prof: dict[tuple[str, int], list] = defaultdict(list)
    por_prof: dict[str, list] = defaultdict(list)
    por_dia_disc: dict[tuple[str, str, int], list] = defaultdict(list)
    max_disc: dict[tuple[str, str], int] = {}
    idx = {a["id"]: a for a in aulas}
    for (aid, s), v in x.items():
        a = idx[aid]
        d = s // tempos
        por_slot_turma[(a["turma"], s)].append(v)
        por_slot_prof[(a["professor"], s)].append(v)
        por_dia_prof[(a["professor"], d)].append(v)
        por_prof[a["professor"]].append(v)
        por_dia_disc[(a["turma"], a["disciplina"], d)].append(v)
        md = a.get("max_dia")
        k = (a["turma"], a["disciplina"])
        max_disc[k] = min(max_disc.get(k, 99), int(md) if md is not None else 2)

    # 2) turma e professor em uma aula por vez (base do problema: sem grupo, sempre valem)
    for vs in por_slot_turma.values():
        if len(vs) > 1:
            m.AddAtMostOne(vs)
    for vs in por_slot_prof.values():
        if len(vs) > 1:
            m.AddAtMostOne(vs)
    # 3) sala especial com uma turma por vez
    por_slot_sala: dict[tuple[str, int], list] = defaultdict(list)
    for (aid, s, r), w in y.items():
        por_slot_sala[(r, s)].append(w)
    for vs in por_slot_sala.values():
        if len(vs) > 1:
            m.AddAtMostOne(vs)
    # sala fixa da turma: duas turmas com a mesma sala não têm aula comum (sem sala especial) ao mesmo tempo
    turmas_por_sala: dict[str, list[str]] = defaultdict(list)
    for t in turmas.values():
        if t.get("sala"):
            turmas_por_sala[t["sala"]].append(t["id"])
    for sala, ts in turmas_por_sala.items():
        if len(ts) < 2:
            continue
        for s in range(total):
            vs = [v for (aid, ss), v in x.items() if ss == s and idx[aid]["turma"] in ts and not idx[aid].get("tipo_sala")]
            if len(vs) > 1:
                m.AddAtMostOne(vs)
    # 4) carga do professor
    for pid, p in profs.items():
        if p.get("max_semana") is not None and por_prof.get(pid):
            m.Add(sum(por_prof[pid]) <= int(p["max_semana"])).OnlyEnforceIf(grupo(f"carga semanal de {p['nome']}"))
        if p.get("max_dia") is not None:
            for d in range(dias):
                if por_dia_prof.get((pid, d)):
                    m.Add(sum(por_dia_prof[(pid, d)]) <= int(p["max_dia"])).OnlyEnforceIf(grupo(f"carga diária de {p['nome']}"))
    # 5) disciplina no mesmo dia
    for (tid, disc, d), vs in por_dia_disc.items():
        m.Add(sum(vs) <= max_disc[(tid, disc)]).OnlyEnforceIf(grupo(f"máximo de {disc} por dia em {turmas[tid]['nome']}"))
    # 6) turma sem janela: aulas do dia contíguas
    ocup: dict[tuple[str, int], cp_model.IntVar] = {}
    for tid, t in turmas.items():
        for s in range(total):
            vs = por_slot_turma.get((tid, s), [])
            o = m.NewBoolVar(f"o_{tid}_{s}")
            if vs:
                m.Add(o == sum(vs))
            else:
                m.Add(o == 0)
            ocup[(tid, s)] = o
        if t.get("sem_janela"):
            g = grupo(f"sem aula vaga em {t['nome']}")
            for d in range(dias):
                os_ = [ocup[(tid, d * tempos + k)] for k in range(tempos)]
                for i in range(tempos):
                    for j in range(i + 2, tempos):
                        for k in range(i + 1, j):
                            m.Add(os_[i] + os_[j] - 1 <= os_[k]).OnlyEnforceIf(g)
    # 7) aulas travadas pela coordenação
    for tr in travadas:
        v = x.get((tr["aula"], int(tr["slot"])))
        g = grupo(f"aula travada de {nome_aula.get(tr['aula'], tr['aula'])}")
        if v is None:
            m.AddBoolOr([g.Not()])
            continue
        m.Add(v == 1).OnlyEnforceIf(g)
        if tr.get("sala") and (tr["aula"], int(tr["slot"]), tr["sala"]) in y:
            m.Add(y[(tr["aula"], int(tr["slot"]), tr["sala"])] == 1).OnlyEnforceIf(g)

    # ---------------- regras fracas ----------------
    custo_termos = []
    janelas = []
    busy: dict[tuple[str, int], cp_model.IntVar] = {}
    for pid in profs:
        for s in range(total):
            vs = por_slot_prof.get((pid, s), [])
            b = m.NewBoolVar(f"b_{pid}_{s}")
            if vs:
                m.Add(b == sum(vs))
            else:
                m.Add(b == 0)
            busy[(pid, s)] = b
        for d in range(dias):
            bs = [busy[(pid, d * tempos + k)] for k in range(tempos)]
            if not any(por_slot_prof.get((pid, d * tempos + k)) for k in range(tempos)):
                continue
            antes = []
            acc = None
            for k in range(tempos):
                if k == 0:
                    acc = m.NewConstant(0)
                else:
                    n = m.NewBoolVar(f"a_{pid}_{d}_{k}")
                    m.AddMaxEquality(n, [acc, bs[k - 1]])
                    acc = n
                antes.append(acc)
            depois = [None] * tempos
            acc = m.NewConstant(0)
            for k in range(tempos - 1, -1, -1):
                depois[k] = acc
                n = m.NewBoolVar(f"d_{pid}_{d}_{k}")
                m.AddMaxEquality(n, [acc, bs[k]])
                acc = n
            for k in range(1, tempos - 1):
                gap = m.NewBoolVar(f"g_{pid}_{d}_{k}")
                m.Add(gap >= antes[k] + depois[k] - 1 - bs[k])
                janelas.append(gap)
    custo_termos += [PESO_JANELA * g for g in janelas]
    prefs = []
    for (aid, s), v in x.items():
        a = idx[aid]
        if s in set(profs[a["professor"]].get("evitar") or []):
            prefs.append(v)
        if a.get("pesada") and s % tempos == tempos - 1:
            custo_termos.append(PESO_PESADA * v)
    custo_termos += [PESO_PREFERENCIA * v for v in prefs]
    conc = []
    for a in aulas:
        usados = []
        for d in range(dias):
            vs = [x[(a["id"], d * tempos + k)] for k in range(tempos) if (a["id"], d * tempos + k) in x]
            if not vs:
                continue
            u = m.NewBoolVar(f"u_{a['id']}_{d}")
            m.Add(u <= sum(vs))
            usados.append(u)
        ideal = min(int(a["quantidade"]), len(usados))
        falta = m.NewIntVar(0, ideal, f"c_{a['id']}")
        m.Add(falta >= ideal - sum(usados))
        conc.append(falta)
        if a.get("dupla"):
            for d in range(dias):
                for k in range(tempos - 1):
                    s1, s2 = d * tempos + k, d * tempos + k + 1
                    if (a["id"], s1) in x and (a["id"], s2) in x:
                        z = m.NewBoolVar(f"z_{a['id']}_{s1}")
                        m.AddImplication(z, x[(a["id"], s1)])
                        m.AddImplication(z, x[(a["id"], s2)])
                        custo_termos.append(-PESO_DUPLA * z)
    custo_termos += [PESO_CONCENTRACAO * c for c in conc]
    m.Minimize(sum(custo_termos) if custo_termos else 0)

    # dica: alocação gulosa (acelera achar a 1ª solução nas grades grandes)
    _dica_gulosa(m, inst, aulas, x, profs, turmas, tempos, total)
    return m, x, y, grupos, janelas, prefs, conc, idx


def _resultado(st, sol, inst, x, y, janelas, prefs, conc, idx, turmas, grupos, tempo_max_s, inicio, diagnosticar, estado_args):
    if st in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        alocs = []
        for (aid, s), v in x.items():
            if sol.Value(v):
                sala = None
                if idx[aid].get("tipo_sala"):
                    sala = next((r for (a2, s2, r), w in y.items() if a2 == aid and s2 == s and sol.Value(w)), None)
                else:
                    sala = turmas[idx[aid]["turma"]].get("sala")
                alocs.append({"aula": aid, "slot": s, "sala": sala})
        custo = {
            "janelas": sum(sol.Value(g) for g in janelas),
            "preferencias": sum(sol.Value(v) for v in prefs),
            "concentracao": sum(sol.Value(c) for c in conc),
            "objetivo": sol.ObjectiveValue(),
        }
        return Resultado("otimo" if st == cp_model.OPTIMAL else "viavel", alocs, custo, [], time.time() - inicio)

    if st == cp_model.INFEASIBLE:
        travas = _o_que_trava(estado_args, tempo_max_s) if diagnosticar else []
        return Resultado("inviavel", travas=travas, segundos=time.time() - inicio, mensagem="Não existe horário que cumpra todas as regras fortes.")
    return Resultado("sem_solucao_no_tempo", segundos=time.time() - inicio, mensagem="Não achou um horário no tempo limite. Tente de novo com mais tempo ou afrouxe uma regra.")


def _o_que_trava(estado_args, tempo_max_s: float) -> list[str]:
    """Remonta com os grupos de regra como HIPÓTESES: o CP-SAT devolve um conjunto de grupos que juntos não cabem."""
    m, *_, grupos = _montar(*estado_args)[:4]
    m.AddAssumptions(list(grupos.values()))
    s = cp_model.CpSolver()
    s.parameters.max_time_in_seconds = max(10.0, tempo_max_s / 2)
    s.parameters.num_workers = 1  # o núcleo de hipóteses sai com 1 trabalhador
    st = s.Solve(m)
    if st != cp_model.INFEASIBLE:
        return []
    idx = {v.Index(): nome for nome, v in grupos.items()}
    return sorted({idx[i] for i in s.SufficientAssumptionsForInfeasibility() if i in idx})


def _dica_gulosa(m, inst, aulas, x, profs, turmas, tempos, total):
    """Coloca as aulas mais difíceis primeiro no primeiro horário livre para turma e professor."""
    ocup_t, ocup_p = set(), set()
    ordem = sorted(aulas, key=lambda a: (-int(a["quantidade"]), len(profs[a["professor"]].get("indisponivel") or [])), reverse=False)
    for a in ordem:
        indisp = set(profs[a["professor"]].get("indisponivel") or [])
        postos = 0
        dias_usados = set()
        for passada in range(2):
            for s in range(total):
                if postos >= int(a["quantidade"]):
                    break
                if (a["id"], s) not in x or s in indisp or (a["turma"], s) in ocup_t or (a["professor"], s) in ocup_p:
                    continue
                if passada == 0 and (s // tempos) in dias_usados:
                    continue
                m.AddHint(x[(a["id"], s)], 1)
                ocup_t.add((a["turma"], s))
                ocup_p.add((a["professor"], s))
                dias_usados.add(s // tempos)
                postos += 1
