import { describe, expect, it } from "vitest";
import { brCodePix, canalDaOrigem, crc16Pix, escolherModoPix, modosPermitidos, normalizarChavePix, temOperador } from "../src/pix.js";

describe("Pix pela chave e por canal (spec 72 §4-§5)", () => {
  it("BR Code igual ao exemplo do manual do Banco Central (CRC 1D3D)", () => {
    expect(brCodePix({ chave: "123e4567-e12b-12d1-a456-426655440000", nome: "Fulano de Tal", cidade: "BRASILIA", valor: 0 })).toBe(
      "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D",
    );
  });
  it("BR Code com valor, txid e acento removido; CRC confere", () => {
    const c = brCodePix({ chave: "65505647000110", nome: "Padaria São João", cidade: "Goiânia", valor: 1990, txid: "CX-123" });
    expect(c).toContain("540519.90");
    expect(c).toContain("5916Padaria Sao Joao");
    expect(c).toContain("6007Goiania");
    expect(c).toContain("62090505CX123");
    expect(crc16Pix(c.slice(0, -4))).toBe(c.slice(-4));
  });
  it("normaliza a chave e reconhece o tipo", () => {
    expect(normalizarChavePix("65.505.647/0001-10")).toEqual({ tipo: "cnpj", chave: "65505647000110" });
    expect(normalizarChavePix("Loja@Exemplo.com")).toEqual({ tipo: "email", chave: "loja@exemplo.com" });
    expect(normalizarChavePix("(62) 98561-3482")).toEqual({ tipo: "telefone", chave: "+5562985613482" });
    expect(normalizarChavePix("+55 62 98561-3482")).toEqual({ tipo: "telefone", chave: "+5562985613482" });
    expect(normalizarChavePix("529.982.247-25")).toEqual({ tipo: "cpf", chave: "52998224725" });
    expect(normalizarChavePix("123e4567-e12b-12d1-a456-426655440000")?.tipo).toBe("aleatoria");
    expect(normalizarChavePix("123")).toBeNull();
  });
  it("trava do autoatendimento: chave só onde há operador", () => {
    expect(modosPermitidos("caixa")).toContain("chave");
    for (const c of ["totem", "mesa_qr", "loja_online", "delivery_online", "links"] as const) {
      expect(temOperador(c)).toBe(false);
      expect(modosPermitidos(c)).not.toContain("chave");
    }
    const tudo = { banco: false, mercadopago: false, chave: true };
    expect(escolherModoPix("caixa", undefined, tudo)).toBe("chave");
    expect(escolherModoPix("totem", { principal: "chave" }, tudo)).toBeNull();
  });
  it("principal, reserva e ordem padrão", () => {
    const disp = { banco: true, mercadopago: true, chave: true };
    expect(escolherModoPix("caixa", undefined, disp)).toBe("banco");
    expect(escolherModoPix("caixa", { principal: "chave", reserva: "mercadopago" }, disp)).toBe("chave");
    expect(escolherModoPix("caixa", { principal: "banco", reserva: "chave" }, { ...disp, banco: false })).toBe("chave");
    expect(escolherModoPix("loja_online", { principal: "chave", reserva: "chave" }, { banco: false, mercadopago: true, chave: true })).toBe("mercadopago");
    expect(canalDaOrigem("titulo")).toBe("receber");
    expect(canalDaOrigem("comanda")).toBe("mesa");
  });
});
