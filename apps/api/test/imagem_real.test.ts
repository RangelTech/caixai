// Spec 99 §2: foto enviada tem de ser foto de verdade (bytes de JPEG/PNG/WebP), não um arquivo qualquer renomeado.
import { describe, expect, it } from "vitest";
import { ehImagemDeVerdade } from "../src/servicos/imagemReal.js";
import { aparelhoDe } from "../src/servicos/navegador.js";

const d = (tipo: string, bytes: number[] | Buffer, resto = "conteudo-qualquer") => `data:image/${tipo};base64,${Buffer.concat([Buffer.from(bytes), Buffer.from(resto)]).toString("base64")}`;

describe("foto de verdade", () => {
  it("aceita JPEG, PNG e WebP reais", () => {
    expect(ehImagemDeVerdade(d("jpeg", [0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(ehImagemDeVerdade(d("png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    expect(ehImagemDeVerdade(d("webp", Buffer.concat([Buffer.from("RIFF"), Buffer.from([1, 2, 3, 4]), Buffer.from("WEBP")])))).toBe(true);
  });
  it("recusa executável, HTML e tipo trocado", () => {
    expect(ehImagemDeVerdade(d("jpeg", [0x4d, 0x5a, 0x90, 0x00]))).toBe(false); // MZ = .exe
    expect(ehImagemDeVerdade(`data:image/png;base64,${Buffer.from("<html><script>alert(1)</script></html>").toString("base64")}`)).toBe(false);
    expect(ehImagemDeVerdade(d("png", [0xff, 0xd8, 0xff, 0xe0]))).toBe(false); // JPEG dizendo que é PNG
    expect(ehImagemDeVerdade("data:image/gif;base64,R0lGODlhAQABAAAAACw=")).toBe(false);
  });
});

describe("nome do aparelho", () => {
  it("lê navegador e sistema; app Android pelo cabeçalho", () => {
    expect(aparelhoDe("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")).toBe("Chrome no Windows");
    expect(aparelhoDe("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari no iPhone");
    expect(aparelhoDe("Mozilla/5.0 (Linux; Android 13) Chrome/131", "android/0.1.13")).toBe("App Android");
    expect(aparelhoDe("")).toBe("Aparelho sem nome");
  });
});
