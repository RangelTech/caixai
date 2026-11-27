# Instala os validadores OFICIAIS usados para provar os arquivos fiscais do Caixaí:
#   - PVA da EFD ICMS/IPI (Receita Federal, assinado SERPRO)      -> C:\sped\EFD-ICMS-IPI
#   - Validador Sintegra 2017 (SEFAZ-RS, assinado Moser Informática) -> C:\sintegra\Validador
# Os dois instaladores exigem administrador: rode este script e aprove o UAC (uma janela por programa).
# Uso: powershell -ExecutionPolicy Bypass -File infra\instalar_validadores.ps1
$ErrorActionPreference = "Stop"
$pasta = Join-Path $env:TEMP "caixai_validadores"
New-Item -ItemType Directory -Force $pasta | Out-Null

$itens = @(
  @{ nome = "PVA EFD ICMS/IPI 6.2.0"; url = "https://servicos.receita.fazenda.gov.br/publico/programas/Sped/SpedFiscal/SpedEFD_w64-6.2.0.exe";
     arq = "SpedEFD_w64-6.2.0.exe"; sha = "97c0d5261dc3b08b1926ae061e2255b25d96e67a3d0c7923e9cc91c76f57e1c9"; args = @("-q", "-dir", "C:\sped\EFD-ICMS-IPI") },
  @{ nome = "Validador Sintegra 2017 5.4.0"; url = "https://atendimento.receita.rs.gov.br/upload/arquivos/202608/27124942-instalavalidadorsintegra2017-5-4-0.zip";
     arq = "validador_sintegra.zip"; sha = "5af339c77f25fa44747ea4670fbc7e8d988f2dfb2ac07dc01e22faa75c86b2e5"; args = @("/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/DIR=C:\sintegra\Validador") }
)
foreach ($i in $itens) {
  $dest = Join-Path $pasta $i.arq
  if (-not (Test-Path $dest)) { Invoke-WebRequest -Uri $i.url -OutFile $dest -UserAgent "Mozilla/5.0" }
  $h = (Get-FileHash $dest -Algorithm SHA256).Hash.ToLower()
  if ($h -ne $i.sha) { throw "$($i.nome): sha256 não confere ($h)" }
  $exe = $dest
  if ($dest.EndsWith(".zip")) {
    Expand-Archive $dest -DestinationPath (Join-Path $pasta "sintegra") -Force
    $exe = (Get-ChildItem (Join-Path $pasta "sintegra") -Filter *.exe | Select-Object -First 1).FullName
  }
  $sig = Get-AuthenticodeSignature $exe
  if ($sig.Status -ne "Valid") { throw "$($i.nome): assinatura digital inválida" }
  Write-Host "Instalando $($i.nome) (assinado por $($sig.SignerCertificate.GetNameInfo('SimpleName', $false)))..."
  $p = Start-Process -FilePath $exe -ArgumentList $i.args -Verb RunAs -Wait -PassThru
  Write-Host "  saída $($p.ExitCode)"
}
