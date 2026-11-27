/**
 * Periféricos no Windows sem módulo nativo: o PowerShell (que vem em todo Windows) fala com o spooler
 * (impressora USB instalada no Windows, em modo RAW) e com as portas COM (System.IO.Ports).
 * Os bytes vão em base64 pela entrada padrão; nada de texto do usuário vira código.
 */
import { spawn } from "node:child_process";
import {
  lerRespostaBalanca,
  type LeituraBalanca,
  type ProtocoloBalanca,
} from "./balanca.js";

export class ErroPeriferico extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ErroPeriferico";
  }
}

export type Executor = (
  script: string,
  entrada: string,
  tempoMs: number,
) => Promise<{ codigo: number; saida: string; erro: string }>;

/** Roda um script do PowerShell com a entrada dada (trocado nos testes). */
export const powershell: Executor = (script, entrada, tempoMs) =>
  new Promise((ok, erro) => {
    const p = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "-",
      ],
      { windowsHide: true },
    );
    let saida = "";
    let err = "";
    const t = setTimeout(() => {
      p.kill();
      erro(
        new ErroPeriferico(
          "O Windows demorou demais para responder ao periférico.",
        ),
      );
    }, tempoMs);
    p.stdout.on("data", (d: Buffer) => (saida += d.toString("utf8")));
    p.stderr.on("data", (d: Buffer) => (err += d.toString("utf8")));
    p.once(
      "error",
      (e) => (
        clearTimeout(t),
        erro(
          new ErroPeriferico(
            `Não deu para chamar o PowerShell (${e.message}).`,
          ),
        )
      ),
    );
    p.once(
      "close",
      (codigo) => (
        clearTimeout(t),
        ok({ codigo: codigo ?? 1, saida, erro: err })
      ),
    );
    // o script lê a primeira linha da entrada; o resto do script vem depois
    p.stdin.end(`$ENTRADA = '${entrada.replace(/'/g, "")}'\n${script}\n`);
  });

const RAW = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class CaixaiRaw {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] static extern int StartDocPrinter(IntPtr h, int l, [In] DOCINFO d);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int w);
  public static string Enviar(string nome, byte[] dados) {
    IntPtr h; if (!OpenPrinter(nome, out h, IntPtr.Zero)) return "nao_achou";
    try {
      var d = new DOCINFO(); d.pDocName = "Caixai"; d.pDataType = "RAW";
      if (StartDocPrinter(h, 1, d) == 0) return "doc";
      StartPagePrinter(h); int w; bool ok = WritePrinter(h, dados, dados.Length, out w); EndPagePrinter(h); EndDocPrinter(h);
      return ok && w == dados.Length ? "ok" : "escrita";
    } finally { ClosePrinter(h); }
  }
}
'@
$p = $ENTRADA.Split('|')
$nome = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[0]))
[Console]::Out.Write([CaixaiRaw]::Enviar($nome, [Convert]::FromBase64String($p[1])))
`;

/** Impressora instalada no Windows (USB): manda os bytes ESC/POS em RAW pelo spooler. */
export async function enviarWindows(
  nomeImpressora: string,
  dados: Uint8Array,
  executar: Executor = powershell,
): Promise<void> {
  const entrada = `${Buffer.from(nomeImpressora, "utf8").toString("base64")}|${Buffer.from(dados).toString("base64")}`;
  const r = await executar(RAW, entrada, 20000);
  const s = r.saida.trim();
  if (s === "ok") return;
  if (s === "nao_achou")
    throw new ErroPeriferico(
      `A impressora "${nomeImpressora}" não está instalada neste Windows. Confira o nome em Configurações > Impressoras.`,
    );
  throw new ErroPeriferico(
    `O Windows não aceitou a impressão em "${nomeImpressora}"${s ? ` (${s})` : ""}. Veja se ela está ligada e com papel.`,
  );
}

/** Impressoras instaladas neste Windows (para escolher na tela sem digitar o nome). */
export async function listarImpressorasWindows(
  executar: Executor = powershell,
): Promise<{ nome: string; porta: string; driver: string }[]> {
  const r = await executar(
    "Get-Printer | Select-Object Name,PortName,DriverName | ConvertTo-Json -Compress",
    "",
    15000,
  );
  if (r.codigo !== 0 || !r.saida.trim()) return [];
  const j = JSON.parse(r.saida) as
    | { Name: string; PortName: string; DriverName: string }
    | { Name: string; PortName: string; DriverName: string }[];
  return (Array.isArray(j) ? j : [j]).map((x) => ({
    nome: x.Name,
    porta: x.PortName,
    driver: x.DriverName,
  }));
}

/** Portas COM deste Windows. */
export async function listarPortasSerie(
  executar: Executor = powershell,
): Promise<string[]> {
  const r = await executar(
    "[System.IO.Ports.SerialPort]::GetPortNames() -join ','",
    "",
    10000,
  );
  return r.saida.trim()
    ? [
        ...new Set(
          r.saida
            .trim()
            .split(",")
            .filter((p) => /^COM\d+$/i.test(p)),
        ),
      ].sort()
    : [];
}

const RE_COM = /^COM\d{1,3}$/i;

const SERIAL = `
$ErrorActionPreference = 'Stop'
$p = $ENTRADA.Split('|')
$porta = New-Object System.IO.Ports.SerialPort $p[0], ([int]$p[1]), 'None', 8, 'One'
$porta.ReadTimeout = 1500; $porta.WriteTimeout = 3000
try { $porta.Open() } catch { [Console]::Out.Write('ocupada'); exit 0 }
try {
  $bytes = [Convert]::FromBase64String($p[2])
  if ($bytes.Length -gt 0) { $porta.Write($bytes, 0, $bytes.Length) }
  if ($p[3] -eq 'ler') {
    $buf = New-Object System.Collections.Generic.List[byte]
    $fim = [DateTime]::Now.AddMilliseconds(1500)
    while ([DateTime]::Now -lt $fim) {
      while ($porta.BytesToRead -gt 0) { $buf.Add([byte]$porta.ReadByte()) }
      if ($buf.Contains(3) -or ($buf.Count -gt 0 -and $buf.Contains(10))) { break }
      Start-Sleep -Milliseconds 40
    }
    [Console]::Out.Write('ok:' + [Convert]::ToBase64String($buf.ToArray()))
  } else { [Console]::Out.Write('ok:') }
} finally { $porta.Close() }
`;

async function serial(
  porta: string,
  baud: number,
  dados: Uint8Array,
  ler: boolean,
  executar: Executor,
): Promise<Uint8Array> {
  if (!RE_COM.test(porta))
    throw new ErroPeriferico(`Porta inválida: ${porta}. Use COM1, COM3...`);
  if (![1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(baud))
    throw new ErroPeriferico(`Velocidade inválida: ${baud}.`);
  const r = await executar(
    SERIAL,
    `${porta.toUpperCase()}|${baud}|${Buffer.from(dados).toString("base64")}|${ler ? "ler" : "escrever"}`,
    15000,
  );
  const s = r.saida.trim();
  if (s === "ocupada")
    throw new ErroPeriferico(
      `A porta ${porta} não abriu: está em uso por outro programa ou não existe.`,
    );
  if (!s.startsWith("ok:"))
    throw new ErroPeriferico(
      `Falha na porta ${porta}${r.erro ? `: ${r.erro.split("\n")[0]}` : "."}`,
    );
  return new Uint8Array(Buffer.from(s.slice(3), "base64"));
}

/** Impressora serial (COM): manda os bytes ESC/POS. */
export async function enviarSerial(
  porta: string,
  baud: number,
  dados: Uint8Array,
  executar: Executor = powershell,
): Promise<void> {
  await serial(porta, baud, dados, false, executar);
}

/** Balança na porta COM: pergunta (ENQ) e lê a resposta. */
export async function lerBalancaSerial(
  porta: string,
  baud: number,
  protocolo: ProtocoloBalanca,
  executar: Executor = powershell,
): Promise<LeituraBalanca> {
  const r = await serial(
    porta,
    baud,
    protocolo === "urano" ? new Uint8Array() : new Uint8Array([0x05]),
    true,
    executar,
  );
  return lerRespostaBalanca(r);
}
