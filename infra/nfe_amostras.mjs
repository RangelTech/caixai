// Gera uma matriz de NF-e/NFC-e de amostra (regimes x comportamentos x reforma x devolução), assinadas com um
// certificado de teste, para passar no validador XSD oficial (infra/validar_xsd.py).
// Uso: node infra/nfe_amostras.mjs <pasta_saida>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assinarXml, certificadoDeTeste, gerarNota, lerPfx, sortearCNF } from "../packages/fiscal/dist/index.js";

const saida = process.argv[2] ?? "amostras_nfe";
mkdirSync(saida, { recursive: true });
const cert = lerPfx(certificadoDeTeste(), "teste");
const end = { logradouro: "Av Rio Grande do Sul", numero: "343", complemento: "Sala 03", bairro: "Setor Campinas", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74520070" };
const endSP = { logradouro: "Rua Augusta", numero: "100", bairro: "Consolacao", cMun: "3550308", municipio: "Sao Paulo", uf: "SP", cep: "01304000" };
const dhEmi = "2026-11-26T10:00:00-03:00";
const REFORMA_2026 = { cbs_bp: 90, ibs_uf_bp: 10, ibs_mun_bp: 0 };
const ICMS = ["tributado", "reducao", "st_anterior", "substituto", "isento", "nao_tributado", "imune", "suspenso"];
const PIS = ["tributado", "monofasico", "aliquota_zero", "isento"];
const REGIMES = ["mei", "simples", "simples_excesso", "presumido", "real"];

function perfil(icms, pis, extra = {}) {
  return { icms, aliq_icms_bp: 1900, reducao_bc_bp: 3333, mva_bp: 4000, aliq_icms_st_bp: 1900, credito_sn_bp: 125, pis_cofins: pis, aprox_federal_bp: 1345, aprox_estadual_bp: 1900, ...extra };
}
function item(i, p, q = 2000, v = 1550) {
  return { codigo: `P${i}`, descricao: `Produto de teste ${i}`, unidade: "UN", entrada: { ncm: "22021000", cest: "0300700", origem: 0, quantidade: q, valor_unitario: v, desconto: i === 1 ? 100 : 0, perfil: p } };
}

const casos = [];
let n = 1;
for (const regime of REGIMES) {
  for (const modelo of [65, 55]) {
    // todos os comportamentos de ICMS num item cada, PIS/COFINS girando
    const itens = ICMS.map((ic, i) => item(i + 1, perfil(ic, PIS[i % PIS.length])));
    const normal = regime === "presumido" || regime === "real";
    casos.push({ nome: `${modelo === 65 ? "nfce" : "nfe"}_${regime}`, modelo, regime, itens, reforma: normal ? REFORMA_2026 : null });
    if (normal) {
      // reforma com redução de 60% e CST de alíquota zero (4xx)
      casos.push({ nome: `${modelo === 65 ? "nfce" : "nfe"}_${regime}_reforma_classes`, modelo, regime, reforma: REFORMA_2026, itens: [item(1, perfil("tributado", "tributado", { cst_ibscbs: "200", cclass_trib: "200003", reducao_ibscbs_bp: 6000 })), item(2, perfil("isento", "isento", { cst_ibscbs: "410", cclass_trib: "410004" }))] });
    }
  }
  // interestadual e devolução só na NF-e
  casos.push({ nome: `nfe_${regime}_interestadual`, modelo: 55, regime, destino: "interestadual", dest: { cnpj: "11222333000181", nome: "Cliente SP", indIEDest: 9, endereco: endSP }, itens: [item(1, perfil("tributado", "tributado", { aliq_icms_inter_bp: 1200 }))], reforma: regime === "presumido" || regime === "real" ? REFORMA_2026 : null });
  casos.push({ nome: `nfe_${regime}_devolucao`, modelo: 55, regime, operacao: "devolucao_venda", finNFe: 4, referencias: ["52261165505647000110550010000000011000000014"], itens: [item(1, perfil("tributado", "tributado"))], reforma: regime === "presumido" || regime === "real" ? REFORMA_2026 : null });
}

// tpRegimeIBSCBS (NT 2026.005): Simples optante pelo regime regular (1) e regime normal com opção pendente (2, 3, 4)
for (const [regime, tp] of [["simples", 1], ["simples_excesso", 1], ["presumido", 2], ["real", 3], ["presumido", 4]])
  for (const modelo of [65, 55]) casos.push({ nome: `${modelo === 65 ? "nfce" : "nfe"}_${regime}_tpregime${tp}`, modelo, regime, tp, reforma: REFORMA_2026, itens: [item(1, perfil("tributado", "tributado"))] });

let ok = 0;
for (const c of casos) {
  const numero = n++;
  const gerar = (valor) => gerarNota({
      ambiente: 2, modelo: c.modelo, serie: 1, numero, cNF: sortearCNF(numero), dhEmi,
      ...(c.finNFe ? { finNFe: c.finNFe } : {}), ...(c.operacao ? { operacao: c.operacao } : {}), ...(c.destino ? { destino: c.destino } : {}), ...(c.referencias ? { referencias: c.referencias } : {}),
      emitente: { cnpj: cert.cnpj, razao: "RANGEL TECHNOLOGIA E INFORMACAO LTDA", fantasia: "RANGEL TECH", ie: "109876543", regime: c.regime, tpRegimeIBSCBS: c.tp ?? null, endereco: end },
      destinatario: c.dest ?? (c.modelo === 55 ? { cnpj: "11222333000181", nome: "Cliente GO", indIEDest: 9, endereco: end } : null),
      itens: c.itens,
      pagamentos: [{ tPag: c.finNFe === 4 ? "90" : "01", valor }],
      reforma: c.reforma,
      ...(c.modelo === 65 ? { csc: { id: "000001", token: "TESTE" } } : {}),
      respTec: { cnpj: cert.cnpj, contato: "Rangel Tech", email: "contato@rangeltech.net", fone: "62984181172" },
    });
  try {
    // pagamento igual ao total da nota: a primeira tentativa diz o total
    let nota;
    try {
      nota = gerar(0);
    } catch (e) {
      const t = /total da nota \(([\d.]+)\)/.exec(e.message);
      if (!t) throw e;
      nota = gerar(Math.round(Number(t[1]) * 100));
    }
    writeFileSync(join(saida, `${c.nome}.xml`), assinarXml(nota.xml, "infNFe", cert));
    ok++;
  } catch (e) {
    console.log(`FALHOU ao gerar ${c.nome}: ${e.message}`);
  }
}
console.log(`${ok}/${casos.length} amostras em ${saida}`);
