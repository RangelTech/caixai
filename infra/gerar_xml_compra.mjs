// Gera um XML de NF-e de compra (homologação) para testar a entrada por XML.
// Uso: node infra/gerar_xml_compra.mjs <numero> <cnpj_destino> > nota.xml
import { gerarNota } from "../packages/fiscal/dist/index.js";

const numero = Number(process.argv[2] ?? 1001);
const destino = process.argv[3] ?? "65505647000110";
const end = { logradouro: "Rodovia BR 153", numero: "km 5", bairro: "Distrito Industrial", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74675-090" };
const { xml } = gerarNota({
  ambiente: 2, modelo: 55, serie: 1, numero, cNF: 4321, dhEmi: new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 19) + "-03:00",
  emitente: { cnpj: "11222333000181", razao: "Cerealista Centro-Oeste Ltda", fantasia: "Cerealista CO", ie: "101112223", regime: "real", endereco: end },
  destinatario: { cnpj: destino, nome: "Distribuidora", indIEDest: 1, ie: "101234567", endereco: end },
  itens: [
    { codigo: "ARZ-T1-5", descricao: "Arroz tipo 1 5kg fardo c/6", gtin: "7891000100103", unidade: "FD", entrada: { ncm: "10063021", origem: 0, quantidade: 50000, valor_unitario: 11400, perfil: { icms: "tributado", aliq_icms_bp: 700, pis_cofins: "aliquota_zero" } } },
    { codigo: "FEIJ-1", descricao: "Feijao carioca 1kg fardo c/10", gtin: "7891000200209", unidade: "FD", entrada: { ncm: "07133319", origem: 0, quantidade: 30000, valor_unitario: 5600, perfil: { icms: "tributado", aliq_icms_bp: 700, pis_cofins: "aliquota_zero" } } },
    { codigo: "OLEO-900", descricao: "Oleo de soja 900ml cx c/20", gtin: "7891000600603", unidade: "CX", entrada: { ncm: "15079011", origem: 0, quantidade: 20000, valor_unitario: 13800, perfil: { icms: "tributado", aliq_icms_bp: 1200, pis_cofins: "tributado" } } },
  ],
  pagamentos: [{ tPag: "15", valor: 50 * 11400 + 30 * 5600 + 20 * 13800 }],
});
const total = 50 * 11400 + 30 * 5600 + 20 * 13800;
const v = (c) => (c / 100).toFixed(2);
const p1 = Math.round(total / 2);
const venc = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
process.stdout.write(xml.replace("<pag>", `<cobr><dup><nDup>001</nDup><dVenc>${venc(28)}</dVenc><vDup>${v(p1)}</vDup></dup><dup><nDup>002</nDup><dVenc>${venc(56)}</dVenc><vDup>${v(total - p1)}</vDup></dup></cobr><pag>`));
