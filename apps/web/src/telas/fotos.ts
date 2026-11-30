/** Reduz a imagem no aparelho (lado maior até `lado` px, JPEG) antes de enviar: site leve, abre rápido no celular. */
export async function reduzirImagem(
  f: File,
  lado = 1600,
  qualidade = 0.82,
): Promise<string> {
  const img = await createImageBitmap(f);
  const escala = Math.min(1, lado / Math.max(img.width, img.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(img.width * escala);
  cv.height = Math.round(img.height * escala);
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/jpeg", qualidade);
}
