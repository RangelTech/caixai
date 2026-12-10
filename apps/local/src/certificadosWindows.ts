/**
 * Certificado digital do computador (spec 91 §9.7, spec 92 §5): lista os certificados com chave do usuário do Windows
 * (A1 instalado ou A3 em token/cartão, que o driver expõe no mesmo repositório) e assina um texto com RSA-SHA256.
 * A chave nunca sai do Windows: no A3, o próprio driver do token pede o PIN. Usado pelo diploma digital (reitor e
 * secretário assinam com o e-CPF A3 deles).
 */
import { spawn } from "node:child_process";

export interface CertificadoLocal { thumbprint: string; titular: string; emissor: string; valido_ate: string; pem: string }
export interface CertificadosLocais {
  listar(): Promise<CertificadoLocal[]>;
  /** dados: texto em base64 (o SignedInfo canônico); devolve a assinatura PKCS#1 v1.5 SHA-256 em base64 */
  assinar(thumbprint: string, dadosBase64: string): Promise<string>;
}

function powershell(script: string, tempoMs = 120_000): Promise<string> {
  return new Promise((ok, erro) => {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { windowsHide: true });
    let out = "";
    let err = "";
    const t = setTimeout(() => {
      p.kill();
      erro(new Error("o certificado não respondeu a tempo (PIN do token?)"));
    }, tempoMs);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (codigo) => {
      clearTimeout(t);
      if (codigo === 0) ok(out.trim());
      else erro(new Error(err.trim().split("\n")[0] || `powershell saiu com ${codigo}`));
    });
  });
}

export const certificadosDoWindows: CertificadosLocais = {
  async listar() {
    const saida = await powershell(
      "$r = @(); foreach ($c in Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) }) { $r += [pscustomobject]@{ thumbprint = $c.Thumbprint; titular = $c.GetNameInfo('SimpleName', $false); emissor = $c.GetNameInfo('SimpleName', $true); valido_ate = $c.NotAfter.ToString('yyyy-MM-dd'); der = [Convert]::ToBase64String($c.RawData) } }; ConvertTo-Json -Compress -InputObject $r",
      30_000,
    );
    const lista = (saida ? JSON.parse(saida) : []) as { thumbprint: string; titular: string; emissor: string; valido_ate: string; der: string }[];
    return (Array.isArray(lista) ? lista : [lista]).map((c) => ({ thumbprint: c.thumbprint, titular: c.titular, emissor: c.emissor, valido_ate: c.valido_ate, pem: `-----BEGIN CERTIFICATE-----\n${(c.der.match(/.{1,64}/g) ?? []).join("\n")}\n-----END CERTIFICATE-----\n` }));
  },
  async assinar(thumbprint, dadosBase64) {
    if (!/^[0-9A-Fa-f]{40}$/.test(thumbprint)) throw new Error("certificado inválido");
    if (!/^[A-Za-z0-9+/=]+$/.test(dadosBase64)) throw new Error("dados inválidos");
    return powershell(
      `$c = Get-Item 'Cert:\\CurrentUser\\My\\${thumbprint}'; $k = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($c); $b = [Convert]::FromBase64String('${dadosBase64}'); [Convert]::ToBase64String($k.SignData($b, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1))`,
    );
  },
};
