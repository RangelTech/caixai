"""Valida DPS/NFS-e contra os esquemas OFICIAIS (gov.br, esquemas-xsd-v1.01-20260209.zip).
Uso: python infra/validar_xsd_nfse.py dps.xml [pasta_com_Schemas]

Defeito conhecido do esquema oficial: o padrão da série (TSSerieDPS) vem como '^0{0,4}\\d{1,5}$'. Em XSD, ^ e $ não são
âncoras (o padrão já é ancorado inteiro), então nenhum valor passaria num validador que segue a norma. O script tira
SÓ esses dois caracteres numa cópia local e avisa; o resto do esquema fica intacto.
"""
import glob
import io
import os
import re
import sys
import urllib.request
import zipfile

from lxml import etree

# Esquemas que a Sefin Nacional aplica hoje (produção restrita, com a reforma tributária). O zip de "documentação atual"
# (esquemas-xsd-v1.01-20260209.zip) está atrás do que a Sefin valida: sem finNFSe/indDest no infDPS.
URL = "https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/producao-restrita/esquemas-xsd-producao-restrita-20261124.zip"
xml = sys.argv[1]
pasta = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), ".xsd_nfse")
if not os.path.exists(os.path.join(pasta, "Schemas", "1.01", "DPS_v1.01.xsd")):
    destino = os.path.join(pasta, "Schemas", "1.01")
    os.makedirs(destino, exist_ok=True)
    z = zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(URL).read()))
    for nome in z.namelist():
        if nome.endswith(".xsd"):
            open(os.path.join(destino, os.path.basename(nome)), "wb").write(z.read(nome))

ANCORADO = re.compile(rb'value="\^([^"]*)\$"')
corrigidos = 0
for f in glob.glob(os.path.join(pasta, "Schemas", "1.01", "*.xsd")):
    t = open(f, "rb").read()
    n, qtd = ANCORADO.subn(lambda m: b'value="' + m.group(1) + b'"', t)
    if qtd:
        corrigidos += qtd
        open(f, "wb").write(n)
if corrigidos:
    print(f"aviso: {corrigidos} padrao(oes) '^...$' do esquema oficial ajustado(s) (ancora nao existe em XSD)")

raiz = etree.parse(xml).getroot().tag.split("}")[-1]
xsd = {"DPS": "DPS_v1.01.xsd", "NFSe": "NFSe_v1.01.xsd"}[raiz]
s = etree.XMLSchema(etree.parse(os.path.join(pasta, "Schemas", "1.01", xsd)))
if s.validate(etree.parse(xml)):
    print(f"XSD oficial ok ({raiz} 1.01)")
else:
    print("\n".join(str(e) for e in s.error_log))
    sys.exit(1)
