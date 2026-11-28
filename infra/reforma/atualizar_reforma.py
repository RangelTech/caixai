"""Gera apps/api/src/dados/reforma.ts: tabela cClassTrib oficial + NCMs dos anexos da LC 214/2025.

Fontes oficiais:
  - LC 214/2025 (Planalto): https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm  (baixado aqui; redação riscada é ignorada)
  - Tabela cClassTrib (Portal NF-e > Documentos > Diversos > "Tabela de Classificação Tributária do IBS e CBS").
    O portal só entrega pelo navegador: baixe o .xlsx e passe o caminho.

Uso:  python infra/reforma/atualizar_reforma.py "C:/caminho/Tabela IT 2025.002 v.1.71 - cClassTrib.xlsx"
"""
import html
import json
import os
import re
import sys
import urllib.request

import openpyxl

URL_LC = "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm"
RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DESTINO = os.path.join(RAIZ, "apps", "api", "src", "dados", "reforma.ts")

# anexo da LC 214 com lista de produtos por NCM -> cClassTrib da tabela oficial (venda a consumidor)
ANEXOS = {
    "I": ("200003", "Cesta básica nacional"),
    "IV": ("200030", "Dispositivos médicos"),
    "V": ("200031", "Acessibilidade (pessoa com deficiência)"),
    "VI": ("200033", "Nutrição enteral e parenteral"),
    "VII": ("200034", "Alimentos"),
    "VIII": ("200035", "Higiene pessoal e limpeza"),
    "IX": ("200038", "Insumos agropecuários e aquícolas"),
    "XII": ("200004", "Dispositivos médicos"),
    "XIII": ("200007", "Acessibilidade (pessoa com deficiência)"),
    "XIV": ("200009", "Medicamentos"),
    "XV": ("200014", "Hortícolas, frutas e ovos"),
}
CODIGO = re.compile(r"(?<![\d.])(\d{2}\.\d{2}(?:\.\d{2}){0,2}|\d{4}\.\d{1,2}(?:\.\d{2})?)(?![\d])")


def texto(t: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", t))).strip()


def anexos_lc() -> dict:
    req = urllib.request.Request(URL_LC, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130"})
    b = urllib.request.urlopen(req, timeout=180).read()
    s = b.decode("utf-8") if b"utf-8" in b[:4000].lower() else b.decode("latin-1")
    s = re.sub(r"<strike>.*?</strike>", " ", s, flags=re.S | re.I)
    s = re.sub(r"<s>.*?</s>", " ", s, flags=re.S | re.I)
    # começo de cada anexo: o título "ANEXO X" sozinho num parágrafo
    marcas = [(m.group(1), m.start()) for m in re.finditer(r">\s*ANEXO\s+([IVXL]+)\s*<", s)]
    fim = s.find("ANEXO XVI")
    saida = {}
    for n, (nome, ini) in enumerate(marcas):
        if nome not in ANEXOS or nome in saida:
            continue
        prox = next((p for (_, p) in marcas[n + 1:] if p > ini), fim if fim > ini else len(s))
        bloco = s[ini:prox]
        itens = []
        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", bloco, re.S | re.I):
            t = texto(tr)
            cods = sorted({c.replace(".", "") for c in CODIGO.findall(t)})
            if cods and not re.match(r"^ITEM\b", t, re.I):
                # tira o número do item do começo
                itens.append([cods, re.sub(r"^\d+(\.\d+)?\s+", "", t)[:200]])
        saida[nome] = itens
    return saida


def cclass(caminho: str) -> list:
    wb = openpyxl.load_workbook(caminho, read_only=True, data_only=True)
    ws = next(w for w in wb.worksheets if w.title.lower().startswith("cclass"))
    linhas = []
    for r in list(ws.iter_rows(values_only=True))[1:]:
        if not r[2]:
            continue
        fim = r[22]
        if fim and str(fim)[:10] < "2026-11-28":
            continue
        # [cst, cClassTrib, nome, pRedIBS, pRedCBS, vale na NFC-e, vale na NF-e]
        linhas.append([str(r[0]).zfill(3), str(r[2]).zfill(6), str(r[3] or "")[:160], float(r[10] or 0), float(r[11] or 0), str(r[26]) == "1", str(r[25]) == "1"])
    return linhas


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    tab = cclass(sys.argv[1])
    anexos = anexos_lc()
    saida = []
    for nome, (cod, titulo) in ANEXOS.items():
        red = next((l[3] for l in tab if l[1] == cod), None)
        saida.append({"anexo": nome, "cclass": cod, "titulo": titulo, "reducao": red, "itens": anexos.get(nome, [])})
        print(f"Anexo {nome:5} {cod} {titulo:40} red={red} itens={len(anexos.get(nome, []))}")
    versao = os.path.basename(sys.argv[1])
    with open(DESTINO, "w", encoding="utf-8", newline="\n") as f:
        f.write("// Gerado por infra/reforma/atualizar_reforma.py (LC 214/2025 do Planalto + tabela cClassTrib do Portal NF-e). Não editar à mão.\n")
        f.write(f"export const REFORMA_FONTE = {json.dumps(versao, ensure_ascii=False)};\n")
        f.write("/** [cst, cClassTrib, nome, pRedIBS, pRedCBS, vale na NFC-e, vale na NF-e] */\n")
        f.write("export const CCLASSTRIB: readonly (readonly [string, string, string, number, number, boolean, boolean])[] = JSON.parse(")
        f.write(json.dumps(json.dumps(tab, ensure_ascii=False, separators=(",", ":")), ensure_ascii=False) + ");\n")
        f.write("export const ANEXOS_LC214: readonly { anexo: string; cclass: string; titulo: string; reducao: number; itens: readonly (readonly [readonly string[], string])[] }[] = JSON.parse(")
        f.write(json.dumps(json.dumps(saida, ensure_ascii=False, separators=(",", ":")), ensure_ascii=False) + ");\n")
    print(len(tab), "cClassTrib vigentes")


if __name__ == "__main__":
    main()
