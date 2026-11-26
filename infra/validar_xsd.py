"""Valida um XML de NF-e/NFC-e contra o XSD oficial (PL_010). Uso: python infra/validar_xsd.py nota.xml [pasta_xsd]
Baixa os XSD (espelho do nfephp-org) na primeira vez."""
import os, sys, urllib.request
from lxml import etree

ARQS = ["nfe_v4.00.xsd", "leiauteNFe_v4.00.xsd", "tiposBasico_v4.00.xsd", "xmldsig-core-schema_v1.01.xsd", "DFeTiposBasicos_v1.00.xsd"]
xml, pasta = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), ".xsd_nfe"))
os.makedirs(pasta, exist_ok=True)
for a in ARQS:
    if not os.path.exists(os.path.join(pasta, a)):
        urllib.request.urlretrieve(f"https://raw.githubusercontent.com/nfephp-org/sped-nfe/master/schemes/PL_010_V1.30/{a}", os.path.join(pasta, a))
s = etree.XMLSchema(etree.parse(os.path.join(pasta, "nfe_v4.00.xsd")))
if s.validate(etree.parse(xml)):
    print("XSD ok")
else:
    print("\n".join(str(e) for e in s.error_log)); sys.exit(1)
