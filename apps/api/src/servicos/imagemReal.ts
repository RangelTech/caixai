/**
 * O arquivo é mesmo a imagem que diz ser? (spec 99 §2, "upload que não é foto"). Confere os primeiros bytes (assinatura)
 * do base64 de um `data:image/...`: JPEG FF D8 FF, PNG 89 50 4E 47 0D 0A 1A 0A, WebP "RIFF"....“WEBP”. Um .exe ou um
 * HTML renomeado para foto.jpg não passa.
 */
export function ehImagemDeVerdade(dataUrl: string): boolean {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]{16,})/.exec(dataUrl);
  if (!m) return false;
  const b = Buffer.from(m[2]!.slice(0, 24), "base64");
  if (m[1] === "jpeg") return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (m[1] === "png") return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x);
  return b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";
}
export const NAO_E_FOTO = "Esse arquivo não é uma foto de verdade (JPEG, PNG ou WebP).";
