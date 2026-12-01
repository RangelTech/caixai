import { describe, expect, it } from "vitest";
import { gerarCsv, gerarXlsx } from "../src/planilha.js";

const dec = new TextDecoder();

describe("planilha sem dependência", () => {
  it("gera um zip válido com as partes do xlsx, número como número e texto escapado", () => {
    const b = gerarXlsx([{ aba: "Clientes", colunas: ["Nome", "Cidade", "Limite"], linhas: [["Lúcia & Cia <ME>", "São Paulo", 1500.5], ["Leandro", null, 0]] }]);
    expect(b[0]).toBe(0x50);
    expect(b[1]).toBe(0x4b);
    const txt = dec.decode(b);
    for (const p of ["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/styles.xml"]) expect(txt).toContain(p);
    expect(txt).toContain("Lúcia &amp; Cia &lt;ME&gt;");
    expect(txt).toContain("<v>1500.5</v>");
    expect(txt).toContain('<sheet name="Clientes"');
    // fim do diretório central
    const fim = b.length - 22;
    expect(new DataView(b.buffer, b.byteOffset).getUint32(fim, true)).toBe(0x06054b50);
  });

  it("csv com ponto e vírgula, vírgula decimal e aspas", () => {
    const s = gerarCsv({ aba: "x", colunas: ["Nome", "Valor"], linhas: [['Bar "do Zé"; Ltda', 10.5]] });
    expect(s.startsWith("﻿")).toBe(true);
    expect(s).toContain('"Bar ""do Zé""; Ltda";10,5');
  });
});
