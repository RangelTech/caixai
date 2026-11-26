"""Valida NF-e/NFC-e contra o XSD OFICIAL do Portal Nacional da NF-e (Pacote de Liberação vigente).
Uso: python infra/validar_xsd.py nota.xml [mais.xml ...]   (ou uma pasta: valida todos os .xml dela)
Na primeira vez baixa o pacote do portal (www.nfe.fazenda.gov.br) e confere o sha256."""
import glob, hashlib, http.cookiejar, io, os, sys, urllib.request, zipfile
from lxml import etree

PACOTE = "PL_010h_v1.03"  # NT 2026.006 v1.00, NT 2026.008 v1.01 e NT 2026.005 (portal, nov/2026)
URL = "https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=YhWikFoTxUo%3D"
SHA256 = "bcbf6b277f79a6983d69016dfe0430f09b8a191997a4706a24938acddc18dc81"
PASTA = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".xsd_nfe", PACOTE)


def baixar():
    # o portal exige cookie de sessão (AspxAutoDetectCookieSupport) e User-Agent de navegador
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    op.addheaders = [("User-Agent", "Mozilla/5.0")]
    dados = op.open(URL, timeout=60).read()
    if hashlib.sha256(dados).hexdigest() != SHA256:
        sys.exit(f"pacote baixado não confere com o sha256 esperado ({hashlib.sha256(dados).hexdigest()})")
    with zipfile.ZipFile(io.BytesIO(dados)) as z:
        for nome in z.namelist():
            if nome.startswith(f"{PACOTE}/NFe/") and nome.endswith(".xsd"):
                os.makedirs(PASTA, exist_ok=True)
                open(os.path.join(PASTA, os.path.basename(nome)), "wb").write(z.read(nome))


if not os.path.exists(os.path.join(PASTA, "nfe_v4.00.xsd")):
    baixar()
schema = etree.XMLSchema(etree.parse(os.path.join(PASTA, "nfe_v4.00.xsd")))
arqs = []
for a in sys.argv[1:]:
    arqs += sorted(glob.glob(os.path.join(a, "*.xml"))) if os.path.isdir(a) else [a]
falhas = 0
for a in arqs:
    if schema.validate(etree.parse(a)):
        print(f"OK     {os.path.basename(a)}")
    else:
        falhas += 1
        print(f"FALHOU {os.path.basename(a)}")
        for e in schema.error_log:
            print(f"   linha {e.line}: {e.message}")
print(f"{len(arqs) - falhas}/{len(arqs)} válidos no {PACOTE} oficial")
sys.exit(1 if falhas else 0)
