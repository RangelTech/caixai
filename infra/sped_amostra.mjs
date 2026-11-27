// Gera EFD ICMS/IPI e Sintegra de amostra (outubro/2026) para passar no PVA da Receita e no Validador Sintegra.
// Empresa do regime normal (presumido) em Goiânia, com IE de dígito válido; saídas NF-e/NFC-e (interna, interestadual, devolução),
// uma compra e uma faixa inutilizada. Uso: node infra/sped_amostra.mjs <pasta_saida>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gerarEfd, gerarNota, gerarSintegra, sortearCNF } from "../packages/fiscal/dist/index.js";

const saida = process.argv[2] ?? "sped_amostra";
mkdirSync(saida, { recursive: true });

/** IE de Goiás (9 dígitos, módulo 11, pesos 9..2; resto 1 dá 1 na faixa 10103105-10119997). */
function ieGo(base8) {
  const s = [...base8].reduce((t, d, i) => t + Number(d) * (9 - i), 0);
  const r = s % 11;
  const n = Number(base8);
  return base8 + (r === 0 ? 0 : r === 1 ? (n >= 10103105 && n <= 10119997 ? 1 : 0) : 11 - r);
}
/** CNPJ com os dois dígitos verificadores. */
function cnpj(base12) {
  const dv = (b) => {
    const p = b.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = [...b].reduce((t, d, i) => t + Number(d) * p[i], 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(base12);
  return base12 + d1 + dv(base12 + d1);
}
const CNPJ_FORN = cnpj("334445550001");
const IE_EMP = ieGo("10765432");
const IE_FORN = ieGo("10111222");
const CNPJ_EMP = "65505647000110";
const end = { logradouro: "Av Rio Grande do Sul", numero: "343", complemento: "Sala 03", bairro: "Setor Campinas", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74520070" };
const endSP = { logradouro: "Rua Augusta", numero: "100", bairro: "Consolacao", cMun: "3550308", municipio: "Sao Paulo", uf: "SP", cep: "01304000" };
const endForn = { logradouro: "Rua 9", numero: "1", bairro: "Centro", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74000000" };
const emit = { cnpj: CNPJ_EMP, razao: "RANGEL TECHNOLOGIA E INFORMACAO LTDA", fantasia: "RANGEL TECH", ie: IE_EMP, regime: "presumido", endereco: end };
const perfil = (x = {}) => ({ icms: "tributado", aliq_icms_bp: 1900, pis_cofins: "tributado", ...x });
const item = (cod, desc, ncm, q, v, p) => ({ codigo: cod, descricao: desc, unidade: "UN", entrada: { ncm, origem: 0, quantidade: q, valor_unitario: v, perfil: p } });
const REFORMA = { cbs_bp: 90, ibs_uf_bp: 10, ibs_mun_bp: 0 };
let n = 100;
function nota(d) {
  const numero = d.numero ?? n++;
  const total = d.itens.reduce((t, i) => t + Math.round((i.entrada.quantidade * i.entrada.valor_unitario) / 1000), 0);
  return gerarNota({ ambiente: 1, serie: 1, numero, cNF: sortearCNF(numero), reforma: REFORMA, pagamentos: [{ tPag: d.finNFe === 4 ? "90" : "01", valor: d.finNFe === 4 ? 0 : total }], ...d });
}
const saidas = [
  nota({ modelo: 55, dhEmi: "2026-10-05T10:00:00-03:00", emitente: emit, destinatario: { cnpj: "11222333000181", nome: "Cliente Goiano Ltda", indIEDest: 9, endereco: endForn }, itens: [item("P1", "Teclado USB", "84716052", 3000, 8900, perfil())] }),
  nota({ modelo: 55, dhEmi: "2026-10-10T10:00:00-03:00", destino: "interestadual", emitente: emit, destinatario: { cnpj: "11222333000181", nome: "Cliente Paulista Ltda", indIEDest: 9, endereco: endSP }, itens: [item("P2", "Mouse sem fio", "84716053", 5000, 4500, perfil({ aliq_icms_inter_bp: 1200 }))] }),
  nota({ modelo: 65, dhEmi: "2026-10-12T15:30:00-03:00", emitente: emit, csc: { id: "000001", token: "TESTE" }, itens: [item("P1", "Teclado USB", "84716052", 1000, 8900, perfil())] }),
];
// entrada: compra do fornecedor goiano
const compra = gerarNota({
  ambiente: 1, modelo: 55, serie: 1, numero: 4521, cNF: 77, dhEmi: "2026-10-03T09:00:00-03:00",
  emitente: { cnpj: CNPJ_FORN, razao: "Distribuidora Goiana de Informatica Ltda", ie: IE_FORN, regime: "presumido", endereco: endForn },
  destinatario: { cnpj: CNPJ_EMP, nome: "RANGEL TECHNOLOGIA E INFORMACAO LTDA", indIEDest: 1, ie: IE_EMP, endereco: end },
  itens: [item("TEC-01", "Teclado USB ABNT2", "84716052", 10000, 5000, perfil({ aliq_icms_bp: 1900 }))],
  pagamentos: [{ tPag: "15", valor: 50000 }],
});
const documentos = [
  ...saidas.map((x) => ({ xml: x.xml, tipo: "saida" })),
  { xml: compra.xml, tipo: "entrada", dataEntrada: "2026-10-04", itens: { 1: { codigo: "P1", descricao: "Teclado USB", unidade: "UN", ncm: "84716052" } } },
];
const empresa = { nome: "RANGEL TECHNOLOGIA E INFORMACAO LTDA", fantasia: "RANGEL TECH", cnpj: CNPJ_EMP, uf: "GO", ie: IE_EMP, cMun: "5208707", cep: "74520070", endereco: "Av Rio Grande do Sul", numero: "343", complemento: "Sala 03", bairro: "Setor Campinas", fone: "62984181172" };
const inutilizadas = [{ modelo: 55, serie: 1, inicio: 102, fim: 103, data: "2026-10-20" }];
const efd = gerarEfd({ empresa, contador: { nome: "Fulano de Tal Contador", cpf: "52998224725", crc: "GO012345O8", fone: "6232220000", email: "contador@exemplo.com.br", cMun: "5208707" }, de: "2026-10-01", ate: "2026-10-31", documentos, inutilizadas });
const sint = gerarSintegra({ empresa: { ...empresa, municipio: "Goiania", contato: "Fulano de Tal" }, de: "2026-10-01", ate: "2026-10-31", documentos, inutilizadas });
// o PVA lê ISO-8859-1
writeFileSync(join(saida, "EFD_amostra_2026-10.txt"), Buffer.from(efd, "latin1"));
writeFileSync(join(saida, "SINTEGRA_amostra_2026-10.txt"), Buffer.from(sint, "latin1"));
console.log(`IE empresa ${IE_EMP}, fornecedor ${IE_FORN}; EFD ${efd.split("\r\n").length - 1} linhas; Sintegra ${sint.split("\r\n").length - 1} linhas`);
