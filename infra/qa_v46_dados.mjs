// Dados do QA v46: certificado de teste (base64) e XML de uma NF-e de compra destinada à loja, em JSON no stdout.
import { certificadoDeTeste, gerarNota } from "../packages/fiscal/dist/index.js";
const end = { logradouro: "Rua 9", numero: "1", bairro: "Centro", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74000000" };
const { xml } = gerarNota({
  ambiente: 2, modelo: 55, serie: 1, numero: 4521, cNF: 77, dhEmi: "2026-11-20T10:00:00-03:00",
  emitente: { cnpj: "33444555000172", razao: "Distribuidora Goiana de Bebidas Ltda", ie: "101112223", regime: "presumido", endereco: end },
  destinatario: { cnpj: "65505647000110", nome: "Bom Preco", indIEDest: 1, ie: "101234567", endereco: end },
  itens: [
    { codigo: "CX12", descricao: "Refrigerante lata cx c/12", unidade: "CX", entrada: { ncm: "22021000", cest: "0300700", origem: 0, quantidade: 5000, valor_unitario: 4800, perfil: { icms: "st_anterior", pis_cofins: "monofasico" } } },
    { codigo: "AR5", descricao: "Arroz tipo 1 5kg", unidade: "UN", entrada: { ncm: "10063021", origem: 0, quantidade: 10000, valor_unitario: 2290, perfil: { icms: "tributado", aliq_icms_bp: 1200, pis_cofins: "aliquota_zero" } } },
  ],
  pagamentos: [{ tPag: "15", valor: 46900 }],
});
console.log(JSON.stringify({ pfx: certificadoDeTeste().toString("base64"), compra: xml }));
