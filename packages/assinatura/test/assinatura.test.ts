import forge from "node-forge";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { assinarXades, mascararDocumento, montarDocumentoFinal, proximoEvento, selarPdf, sha256, verificarCadeia, verificarPdf, verificarXml, type EventoAssinatura } from "../src/index.js";

/** Certificado de TESTE gerado na hora (nunca o certificado real). */
function certificadoDeTeste(cn: string) {
  const k = forge.pki.rsa.generateKeyPair(2048);
  const c = forge.pki.createCertificate();
  c.publicKey = k.publicKey;
  c.serialNumber = "0a1b2c3d";
  c.validity.notBefore = new Date(Date.now() - 864e5);
  c.validity.notAfter = new Date(Date.now() + 365 * 864e5);
  const dn = [{ name: "commonName", value: cn }, { name: "countryName", value: "BR" }, { name: "organizationName", value: "ICP-Brasil (teste)" }];
  c.setSubject(dn);
  c.setIssuer(dn);
  c.sign(k.privateKey, forge.md.sha256.create());
  return { chavePem: forge.pki.privateKeyToPem(k.privateKey), certPem: forge.pki.certificateToPem(c) };
}

async function pdfSimples(texto: string) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  d.addPage([595, 842]).drawText(texto, { x: 50, y: 780, size: 12, font: f });
  return d.save();
}

describe("assinatura (spec 92 §4 e §6)", () => {
  let cert: ReturnType<typeof certificadoDeTeste>;
  beforeAll(() => {
    cert = certificadoDeTeste("ESCOLA TESTE LTDA:12345678000199");
  }, 60_000);

  it("cadeia de eventos: íntegra; mexer em um evento quebra a partir dele", () => {
    const ev: EventoAssinatura[] = [];
    for (const [i, t] of ["enviado", "aberto", "codigo_conferido", "assinado"].entries()) ev.push(proximoEvento(ev.at(-1) ?? null, { tipo: t, em: 1_800_000_000_000 + i, signatario_id: "s1", dados: { ip: "10.0.0.1" } }));
    expect(verificarCadeia(ev)).toBeNull();
    const mexido = ev.map((e) => ({ ...e, dados: { ...e.dados } }));
    mexido[2]!.dados.ip = "10.0.0.2";
    expect(verificarCadeia(mexido)).toBe(2);
    expect(verificarCadeia([ev[0]!, ev[2]!, ev[3]!])).toBe(1); // tirou um
  });

  it("documento final: original intacto + página de assinaturas + página de evidências com QR", async () => {
    const orig = await pdfSimples("Contrato de prestação de serviços educacionais");
    const fim = await montarDocumentoFinal(orig, {
      titulo: "Contrato 2027 - Ana Clara",
      emissor: "Colégio Horizonte",
      codigo: "AB12-CD34",
      url_verificar: "https://caixai.rangeltech.net/#/verificar/AB12-CD34",
      hash_original: sha256(orig),
      signatarios: [{ nome: "Marta Souza", papel: "Responsável financeira", documento: mascararDocumento("529.982.247-25"), tipo: "avancada", assinado_em: Date.now(), canal: "WhatsApp + código por e-mail" }],
      eventos: [{ em: Date.now(), texto: "Envelope enviado → Marta (emoji 🙂 trocado)", hash: "a".repeat(64) }],
    });
    const d = await PDFDocument.load(fim);
    expect(d.getPageCount()).toBe(3);
    expect(mascararDocumento("52998224725")).toBe("***.982.247-**");
  });

  it("selo PAdES: confere; um byte mudado depois de selado é pego", async () => {
    const orig = await pdfSimples("Documento para selar");
    const selado = await selarPdf(orig, cert, { nome: "Colégio Horizonte", motivo: "Documento assinado pelas partes" });
    const v = verificarPdf(selado);
    expect(v.assinaturas).toHaveLength(1);
    expect(v.assinaturas[0]).toMatchObject({ valida: true, cobreTudo: true, titular: "ESCOLA TESTE LTDA:12345678000199" });
    const txt = Buffer.from(selado).toString("latin1");
    const i = txt.indexOf("Documento para selar") >= 0 ? txt.indexOf("/Type /Catalog") : 20;
    const mexido = Buffer.from(selado);
    mexido[i + 2] = mexido[i + 2] === 0x41 ? 0x42 : 0x41;
    expect(verificarPdf(mexido).assinaturas[0]!.valida).toBe(false);
  }, 30_000);

  it("XAdES: assina o elemento pelo Id, confere, e alterar o conteúdo invalida", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><Diploma xmlns="https://portal.mec.gov.br/diplomadigital/arquivos-em-xsd"><infDiploma><DadosDiploma Id="VDip12345678901234567890123456789012345678901"><Diplomado><Nome>Ana Clara Souza</Nome></Diplomado></DadosDiploma></infDiploma></Diploma>`;
    const ass = assinarXades(xml, "VDip12345678901234567890123456789012345678901", cert, { quando: new Date("2027-12-10T12:00:00Z") });
    expect(ass).toContain("xades:SignedProperties");
    expect(ass).toContain("2.16.76.1.7.1.6.2.3");
    expect(verificarXml(ass)).toEqual([{ valida: true, titular: "ESCOLA TESTE LTDA:12345678000199" }]);
    expect(verificarXml(ass.replace("Ana Clara Souza", "Ana Clara Santos"))[0]!.valida).toBe(false);
  });
});
