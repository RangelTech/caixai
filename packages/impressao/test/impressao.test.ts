import { describe, expect, it } from "vitest";
import { ErroImpressora, Escpos, codificar, colunas, decodificar, emuladorImpressora, enviarRede, montarCupom, montarTermoCrediario, paginaTeste, quebrar, type DadosCupom } from "../src/index.js";

const dados: DadosCupom = {
  empresa: { nome: "Padaria Pão Quente", documento: "11222333000181", endereco: "Rua das Flores, 123 - Centro" },
  venda: {
    numero: 42,
    momento: Date.UTC(2026, 10, 26, 15, 30),
    operador: "Caio",
    status: "concluida",
    subtotal: 2589,
    desconto: 89,
    total: 2500,
    troco: 2500,
    cpf_nota: "52998224725",
    cliente: null,
    itens: [
      { descricao: "Refrigerante Cola 2L", codigo: "2", unidade: "UN", quantidade: 2000, preco_unitario: 949, total: 1898 },
      { descricao: "Pão Francês", codigo: "1", unidade: "KG", quantidade: 347, preco_unitario: 1990, total: 691 },
    ],
    pagamentos: [{ forma: "dinheiro", valor: 5000 }],
    titulos: [],
  },
  rodape: "Obrigado e volte sempre!",
};

describe("ESC/POS", () => {
  it("acentos em CP850 e volta", () => {
    const b = codificar("Pão Ação ÇÃ º");
    expect(b).toContain(0xc6); // ã
    expect(b).toContain(0x87); // ç
    expect(decodificar(Uint8Array.from(b)).linhas[0]).toBe("Pão Ação ÇÃ º");
  });
  it("caractere sem equivalente perde o acento ou vira ?", () => {
    expect(decodificar(Uint8Array.from(codificar("ẽ😀"))).linhas[0]).toBe("e?");
  });
  it("corte, gaveta e negrito são reconhecidos", () => {
    const r = decodificar(new Escpos().abrirGaveta().negrito(true).linha("TOTAL").negrito(false).cortar().bytes());
    expect(r).toMatchObject({ cortes: 1, gaveta: 1, negrito: ["TOTAL"] });
  });
  it("colunas e quebra de linha", () => {
    expect(colunas("TOTAL", "R$ 25,00", 20)).toBe("TOTAL       R$ 25,00");
    expect(colunas("Um nome de produto bem comprido", "R$ 1,00", 24)).toBe("Um nome de prod… R$ 1,00");
    expect(quebrar("Refrigerante de cola dois litros", 16)).toEqual(["Refrigerante de", "cola dois litros"]);
  });
});

describe("cupom", () => {
  it("80 mm: cabeçalho, itens, totais, troco, CPF e aviso de não fiscal", () => {
    const r = decodificar(montarCupom(dados, 48));
    const t = r.linhas.join("\n");
    expect(r.linhas.every((l) => l.length <= 48)).toBe(true);
    expect(t).toContain("PADARIA PÃO QUENTE");
    expect(t).toContain("CNPJ 11.222.333/0001-81");
    expect(t).toMatch(/Venda nº 42\s+26\/11\/2026, 12:30/);
    expect(t).toContain("001 Refrigerante Cola 2L");
    expect(t).toMatch(/2 UN x R\$ 9,49\s+R\$ 18,98/);
    expect(t).toMatch(/0,347 KG x R\$ 19,90\s+R\$ 6,91/);
    expect(t).toMatch(/Desconto\s+-R\$ 0,89/);
    expect(t).toMatch(/TOTAL\s+R\$ 25,00/);
    expect(t).toMatch(/Troco\s+R\$ 25,00/);
    expect(t).toContain("CPF/CNPJ: 529.982.247-25");
    expect(t).toContain("NÃO É DOCUMENTO FISCAL");
    expect(r.cortes).toBe(1);
    expect(r.gaveta).toBe(0);
    expect(r.negrito).toContain("TOTAL" + " ".repeat(48 - 5 - 8) + "R$ 25,00");
  });
  it("58 mm respeita 32 colunas; crediário traz parcelas e assinatura; gaveta abre", () => {
    const cred = { ...dados, venda: { ...dados.venda, troco: 0, pagamentos: [{ forma: "crediario", valor: 2500 }], cliente: { nome: "João Silva", documento: null }, titulos: [{ parcela: 1, parcelas: 2, vencimento: "2026-12-26", valor: 1250 }, { parcela: 2, parcelas: 2, vencimento: "2027-01-26", valor: 1250 }] } };
    const r = decodificar(montarCupom(cred, 32, true));
    expect(r.linhas.every((l) => l.length <= 32)).toBe(true);
    const t = r.linhas.join("\n");
    expect(t).toContain("CREDIÁRIO");
    expect(t).toMatch(/1\/2 venc\. 26\/12\/2026\s+R\$ 12,50/);
    expect(t).toContain("Cliente: João Silva");
    expect(t).toContain("COMPROVANTE DE VENDA");
    expect(r.gaveta).toBe(1);
    // a assinatura fica no termo do crediário (via da loja), que sai sempre na venda no crediário
    const termo = decodificar(montarTermoCrediario({ ...cred, venda: { ...cred.venda, cliente: { nome: "João Silva", documento: "52998224725" } } }, 32));
    expect(termo.linhas.every((l) => l.length <= 32)).toBe(true);
    const tt = termo.linhas.join("\n");
    expect(tt).toContain("TERMO DE COMPRA NO CREDIÁRIO");
    expect(tt).toContain("VIA DA LOJA");
    expect(tt).toMatch(/1\/2\s+vence 26\/12\/2026\s+R\$ 12,50/);
    expect(tt).toContain("Reconheço a compra");
    expect(tt).toContain("CPF/CNPJ 529.982.247-25");
    expect(tt).toMatch(/_{20,}\nJoão Silva/);
  });
  it("sem cliente sai como Consumidor final", () => {
    const t = decodificar(montarCupom({ ...dados, venda: { ...dados.venda, cliente: null, cpf_nota: null } })).linhas.join("\n");
    expect(t).toContain("Cliente: Consumidor final");
  });
  it("venda cancelada e segunda via vêm marcadas", () => {
    const t = decodificar(montarCupom({ ...dados, segundaVia: true, venda: { ...dados.venda, status: "cancelada" } })).linhas.join("\n");
    expect(t).toContain("SEGUNDA VIA");
    expect(t).toContain("*** VENDA CANCELADA ***");
  });
  it("página de teste", () => {
    const t = decodificar(paginaTeste("Balcão", 48)).linhas.join("\n");
    expect(t).toContain("Acentos: ÁÉÍÓÚ ãõ ç ÂÊÔ à º ª");
  });
});

describe("impressora de rede (emulador TCP)", () => {
  it("o cupom chega inteiro na impressora", async () => {
    const emu = await emuladorImpressora();
    try {
      await enviarRede(`127.0.0.1:${emu.porta}`, montarCupom(dados));
      await new Promise((r) => setTimeout(r, 50));
      expect(emu.recebidos).toHaveLength(1);
      expect(decodificar(emu.recebidos[0]!).linhas.join("\n")).toContain("PADARIA PÃO QUENTE");
    } finally {
      await emu.fechar();
    }
  });
  it("impressora desligada vira mensagem clara", async () => {
    const emu = await emuladorImpressora();
    const porta = emu.porta;
    await emu.fechar();
    await expect(enviarRede(`127.0.0.1:${porta}`, paginaTeste("x"))).rejects.toThrow(ErroImpressora);
    await expect(enviarRede("nao-e-endereco:abc", paginaTeste("x"))).rejects.toThrow(/inválido/);
  });
});
