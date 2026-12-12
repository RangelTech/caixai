/**
 * Mandar um arquivo (cupom em PDF) para o cliente: no app Android abre o "Compartilhar" do aparelho (WhatsApp,
 * e-mail...) pelos plugins nativos; no navegador do celular usa o compartilhar da web; no computador baixa.
 */
type Cap = { isNativePlatform?: () => boolean; Plugins?: Record<string, Record<string, (o: unknown) => Promise<Record<string, unknown>>>> };

async function base64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function compartilharArquivo(nome: string, blob: Blob, titulo: string): Promise<"app" | "web" | "baixado"> {
  const cap = (window as unknown as { Capacitor?: Cap }).Capacitor;
  const fs = cap?.Plugins?.Filesystem;
  const share = cap?.Plugins?.Share;
  if (cap?.isNativePlatform?.() && fs && share) {
    const r = await fs.writeFile!({ path: nome, data: await base64(blob), directory: "CACHE" });
    await share.share!({ title: titulo, dialogTitle: titulo, files: [r.uri as string] });
    return "app";
  }
  const arquivo = new File([blob], nome, { type: blob.type });
  if (navigator.canShare?.({ files: [arquivo] })) {
    await navigator.share({ files: [arquivo], title: titulo });
    return "web";
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return "baixado";
}
