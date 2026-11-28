"""Baixa a tabela oficial de NCM (Siscomex, pública) e gera apps/api/src/dados/ncm.ts.

Cada NCM de 8 números ganha uma descrição legível: a posição (4 números) + os níveis abaixo, sem os tracinhos.
Rodar quando a Receita publicar resolução nova (o arquivo diz a vigência):  python infra/ncm/atualizar_ncm.py
"""
import json
import os
import re
import urllib.request

URL = "https://portalunico.siscomex.gov.br/classif/api/publico/nomenclatura/download/json?perfil=PUBLICO"
RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DESTINO = os.path.join(RAIZ, "apps", "api", "src", "dados", "ncm.ts")


def limpar(t: str) -> str:
    t = re.sub(r"<[^>]+>", "", t)
    t = re.sub(r"^[\s\-–]+", "", t).strip()
    return t.rstrip(":").rstrip(".").strip()


def main() -> None:
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0"})
    dados = json.load(urllib.request.urlopen(req, timeout=120))
    por_digitos = {}
    for n in dados["Nomenclaturas"]:
        d = n["Codigo"].replace(".", "")
        if n.get("Data_Fim", "31/12/9999").endswith("9999"):
            por_digitos[d] = limpar(n["Descricao"])
    linhas = []
    for d in sorted(k for k in por_digitos if len(k) == 8):
        partes = []
        for tam in (4, 5, 6, 7, 8):
            p = por_digitos.get(d[:tam])
            if p and p.lower() not in ("outros", "outras") and (not partes or p != partes[-1]):
                # níveis longos (a posição costuma ter 300+ letras) são cortados para a lista ficar legível
                partes.append(p if len(p) <= 140 else p[:137].rsplit(" ", 1)[0] + "…")
        if not partes:
            partes = [por_digitos[d]]
        # "Outros"/"Outras" no último nível vira "(outros)" para não perder a informação
        if por_digitos[d].lower() in ("outros", "outras"):
            partes.append("outros")
        linhas.append([d, " › ".join(partes)])
    vig = dados.get("Data_Ultima_Atualizacao_NCM", "")
    ato = dados.get("Ato", "")
    os.makedirs(os.path.dirname(DESTINO), exist_ok=True)
    with open(DESTINO, "w", encoding="utf-8", newline="\n") as f:
        f.write("// Gerado por infra/ncm/atualizar_ncm.py a partir da tabela oficial do Siscomex. Não editar à mão.\n")
        f.write(f"export const NCM_VIGENCIA = {json.dumps(vig + ' · ' + ato, ensure_ascii=False)};\n")
        f.write("export const NCM_TABELA: readonly (readonly [string, string])[] = JSON.parse(")
        f.write(json.dumps(json.dumps(linhas, ensure_ascii=False, separators=(",", ":")), ensure_ascii=False))
        f.write(");\n")
    print(len(linhas), "NCMs", vig, ato)


if __name__ == "__main__":
    main()
