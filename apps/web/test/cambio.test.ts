import { describe, expect, it } from "vitest";
import { cambioDoModelo } from "../src/telas/Veiculos";

describe("câmbio pelo nome da FIPE", () => {
  it("lê Aut., CVT, automatizado e mecânico", () => {
    expect(cambioDoModelo("Corolla Cross XRE 2.0 16V Flex Aut.")).toBe("Automático");
    expect(cambioDoModelo("HR-V EXL 1.8 Flexone 16V 5p Aut.")).toBe("Automático");
    expect(cambioDoModelo("Kicks SV 1.6 16V Flex CVT")).toBe("CVT");
    expect(cambioDoModelo("Gol 1.6 Mi I-Motion")).toBe("Automatizado");
    expect(cambioDoModelo("Onix 1.0 Flex 5p Mec.")).toBe("Manual");
    expect(cambioDoModelo("Strada Volcano 1.3")).toBeNull();
  });
});
