"""Baixa o Convênio ICMS 142/18 do CONFAZ (texto oficial, só existe em HTML) e gera apps/api/src/dados/cest.ts.

Cada anexo tem a tabela ITEM | CEST | NCM/SH | DESCRIÇÃO. A redação vigente de um item vem primeiro e as antigas logo
depois ("Redação original, efeitos até..."), então vale a PRIMEIRA ocorrência de cada CEST. Item "REVOGADO" sai.
Rodar quando sair convênio novo alterando o 142/18:  python infra/cest/atualizar_cest.py
"""
import html
import json
import os
import re
import urllib.request

URL = "https://www.confaz.fazenda.gov.br/legislacao/convenios/2018/CV142_18"
RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DESTINO = os.path.join(RAIZ, "apps", "api", "src", "dados", "cest.ts")


def texto(t: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", t))).strip()


def main() -> None:
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0"})
    s = urllib.request.urlopen(req, timeout=120).read().decode("utf-8", errors="replace")
    vistos = {}
    segmento = ""
    # anda pelo documento em ordem: títulos de anexo (segmento) e linhas de tabela
    for m in re.finditer(r'<p class="A6-1Subtitulo">(.*?)</p>|<tr>(.*?)</tr>', s, re.S):
        if m.group(1) is not None:
            t = texto(m.group(1))
            if t and not t.upper().startswith("ANEXO"):
                segmento = t.capitalize()
            continue
        cels = [texto(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", m.group(2), re.S)]
        if len(cels) < 4:
            continue
        cest = cels[1].strip()
        if not re.fullmatch(r"\d{2}\.\d{3}\.\d{2}", cest) or cest in vistos:
            continue
        desc = cels[3]
        if desc.upper().startswith("REVOGADO"):
            vistos[cest] = None
            continue
        ncms = [n.replace(".", "") for n in re.findall(r"\d{2,4}(?:\.\d{1,2}){0,3}", cels[2])]
        ncms = [n for n in ncms if len(n) >= 2]
        vistos[cest] = [cest.replace(".", ""), ncms, desc[:220], segmento[:60]]
    linhas = [v for v in vistos.values() if v]
    os.makedirs(os.path.dirname(DESTINO), exist_ok=True)
    with open(DESTINO, "w", encoding="utf-8", newline="\n") as f:
        f.write("// Gerado por infra/cest/atualizar_cest.py a partir do Convênio ICMS 142/18 (CONFAZ). Não editar à mão.\n")
        f.write("// [cest (7 números), começos de NCM que o item cobre, descrição, segmento]\n")
        f.write("export const CEST_TABELA: readonly (readonly [string, readonly string[], string, string])[] = JSON.parse(")
        f.write(json.dumps(json.dumps(linhas, ensure_ascii=False, separators=(",", ":")), ensure_ascii=False))
        f.write(");\n")
    print(len(linhas), "CEST vigentes;", sum(1 for v in vistos.values() if v is None), "revogados")


if __name__ == "__main__":
    main()
