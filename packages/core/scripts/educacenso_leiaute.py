"""Converte o leiaute OFICIAL do Educacenso (planilha do Inep) no descritor que o sistema usa.

Fonte (1ª etapa, Matrícula Inicial), página "Migração" do Censo Escolar no portal do Inep:
  https://download.inep.gov.br/educacao_basica/educacenso/migracao/<ANO>/layout_de_importacao_e_exportacao_<ANO>.xlsx
  https://download.inep.gov.br/educacao_basica/educacenso/migracao/<ANO>/tabelas_auxiliares_<ANO>.rar
O leiaute muda todo ano: baixe os arquivos do ano, extraia o .rar numa pasta e rode
  python -I educacenso_leiaute.py <ANO> <layout.xlsx> <pasta_das_tabelas_auxiliares>
Saída: packages/core/src/educacenso/leiaute<ANO>.ts (dado, não código: o gerador e a conferência leem dele).
"""
import json
import re
import sys
from pathlib import Path

import openpyxl

ANO, PLANILHA, AUX = int(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
SAIDA = Path(__file__).resolve().parents[1] / "src" / "educacenso" / f"leiaute{ANO}.ts"
DESCRICAO = {"00": "Identificação da escola", "10": "Caracterização e infraestrutura da escola", "20": "Turma", "30": "Pessoa física",
             "40": "Gestor escolar", "50": "Profissional escolar em sala de aula", "60": "Aluno(a)"}


def txt(v):
    return "" if v is None else str(v).strip()


def dominio(permitidos):
    """'0-Não\\n1-Sim' -> {'0': 'Não', '1': 'Sim'}; None quando o campo usa tabela auxiliar ou texto livre."""
    itens = [l.strip() for l in permitidos.split("\n") if l.strip()]
    d = {}
    for l in itens:
        m = re.match(r"^(\d+)\s*-\s*(.+)$", l)
        if not m or not re.search(r"[A-Za-zÀ-ú]", m.group(2)):
            return None
        d[m.group(1)] = m.group(2).strip()
    return d or None


def tabela(permitidos):
    m = re.search(r"Tabela d[eo]s? ([A-ZÁÉÍÓÚÂÊÔÃÕÇa-záéíóúâêôãõç /\-]+)", permitidos)
    return m.group(1).strip() if m else None


def registros(wb):
    out = []
    for tipo in ["00", "10", "20", "30", "40", "50", "60"]:
        ws = wb[tipo]
        campos, grupos, atual = [], [], None
        for row in list(ws.iter_rows(values_only=True))[1:]:
            n, nome, obg, tm, fixo, tp, perm, _, regra = (list(row) + [None] * 9)[:9]
            n, regra = txt(n), txt(regra)
            if n.isdigit():
                perm = txt(perm)
                atual = {"n": int(n), "nome": re.sub(r"\s+", " ", txt(nome)), "obg": txt(obg), "tm": int(tm or 0), "tipo": txt(tp) or "alfa", "regras": []}
                d = dominio(perm) if atual["tipo"] == "selec" or re.match(r"^\d+\s*-", perm) else None
                if d:
                    atual["dominio"] = d
                elif tabela(perm):
                    atual["tabela"] = tabela(perm)
                campos.append(atual)
            elif n:  # regra de grupo ("22 a 25")
                grupos.append({"campos": n, "nome": txt(nome), "regra": regra.replace("\n", " ").strip()})
                atual = None
                continue
            if regra and atual is not None:
                atual["regras"].append(re.sub(r"\s*\n\s*", " ", regra).strip(" /"))
        nums = [c["n"] for c in campos]
        assert nums == list(range(1, len(nums) + 1)), f"registro {tipo}: campos fora de ordem"
        out.append({"tipo": tipo, "descricao": DESCRICAO[tipo], "campos": campos, "grupos": grupos})
    return out


def regras_gerais(wb):
    ws = wb["regras gerais"]
    out = []
    for row in ws.iter_rows(min_row=2, values_only=True):
        if txt(row[0]).isdigit():
            out.append(re.sub(r"\s*\n\s*", " ", txt(row[1])).strip(" /"))
    return out


def tabela_aux(nome, col_cod=0, col_nome=1):
    f = next(AUX.glob(f"{nome}*.xlsx"))
    ws = openpyxl.load_workbook(f, data_only=True).worksheets[0]
    d = {}
    for row in ws.iter_rows(values_only=True):
        c = txt(row[col_cod] if len(row) > col_cod else None)
        if c.isdigit() and len(row) > col_nome and txt(row[col_nome]):
            d[c] = re.sub(r"\s+", " ", txt(row[col_nome]))
    return d


def etapas():
    """Tabela de Etapas: as colunas da direita (código, nome) listam todas as etapas de ensino."""
    f = next(AUX.glob("Tabela de Etapas*.xlsx"))
    ws = openpyxl.load_workbook(f, data_only=True).worksheets[0]
    d = {}
    for row in ws.iter_rows(values_only=True):
        cel = [txt(c) for c in row]
        for i in range(len(cel) - 1):
            if cel[i].isdigit() and int(cel[i]) < 300 and cel[i + 1] and not cel[i + 1].isdigit():
                d.setdefault(cel[i], re.sub(r"\s+", " ", cel[i + 1]))
    return dict(sorted(d.items(), key=lambda kv: int(kv[0])))


def main():
    wb = openpyxl.load_workbook(PLANILHA, data_only=True)
    regs = registros(wb)
    gerais = regras_gerais(wb)
    # confere com a própria regra geral do Inep ("O registro 00 deve ter 53 campos")
    for r in regs:
        m = next(g for g in gerais if g.startswith(f"O registro {r['tipo']} deve ter"))
        assert int(re.search(r"(\d+) campos", m).group(1)) == len(r["campos"]), m
    descritor = {
        "ano": ANO,
        "versao": f"oficial Inep {ANO} ({PLANILHA.name})",
        "situacao": "oficial",
        "delimitador": "|",
        "registros": regs,
        "regrasGerais": gerais,
        "tabelas": {"etapas": etapas(), "paises": tabela_aux("Tabela de Países"), "areas": tabela_aux("Tabela de Áreas do conhecimento")},
    }
    SAIDA.parent.mkdir(parents=True, exist_ok=True)
    corpo = json.dumps(descritor, ensure_ascii=False, indent=1)
    SAIDA.write_text(
        f"// GERADO por packages/core/scripts/educacenso_leiaute.py a partir do leiaute oficial do Inep ({PLANILHA.name}). Não editar à mão.\n"
        f'import type {{ Leiaute }} from "./leiaute.js";\n\nexport const LEIAUTE_{ANO}: Leiaute = {corpo};\n',
        encoding="utf-8",
    )
    print(SAIDA, {r["tipo"]: len(r["campos"]) for r in regs}, {k: len(v) for k, v in descritor["tabelas"].items()})


if __name__ == "__main__":
    main()
