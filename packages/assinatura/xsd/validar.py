"""Valida um XML do diploma digital contra os XSD oficiais do MEC v1.05 (cópia em mec-v1.05/).
Uso: python validar.py <arquivo.xml> [esquema.xsd]   (padrão: documentacaoacademicaregistrodiplomadigital.xsd)
Os XSD publicados no gov.br declaram xs e ds com https://; aqui estão com http:// (o namespace real do XML Schema
e do XMLDSig), senão nenhum validador reconhece os tipos."""
import os, sys
from lxml import etree
aqui = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mec-v1.05")
esquema = etree.XMLSchema(etree.parse(os.path.join(aqui, sys.argv[2] if len(sys.argv) > 2 else "documentacaoacademicaregistrodiplomadigital.xsd")))
doc = etree.parse(sys.argv[1])
if esquema.validate(doc):
    print("VALIDO"); sys.exit(0)
for e in list(esquema.error_log)[:15]: print(f"linha {e.line}: {e.message}")
sys.exit(1)
