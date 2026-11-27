import { describe, expect, it } from "vitest";
import { motivoAdn } from "../src/rotas/fiscal.js";

describe("motivoAdn", () => {
  it("troca o erro do OpenSSL por texto de quem usa", () => {
    expect(motivoAdn(new Error("falha de conexão com o ADN: 5C430000:error:0A000410:SSL routines:ssl3_read_bytes:ssl/tls alert handshake failure:SSL alert number 40"))).toMatch(/recusou o certificado digital/);
    expect(motivoAdn(new Error("ADN não respondeu em 20 s"))).toMatch(/não respondeu/);
    expect(motivoAdn(new Error("falha de conexão com o ADN: algo"))).toBe("algo");
  });
});
