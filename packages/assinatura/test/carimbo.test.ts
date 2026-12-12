// Carimbo do tempo RFC 3161 no PAdES (B-T): só o hash sai para a TSA; o token fica como atributo não assinado.
import forge from "node-forge";
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { carimbadorHttp, gerarCertificadoDeTeste, lerCarimbo, selarPdf, verificarPdf } from "../src/index.js";

const { asn1 } = forge;
const seq = (v: forge.asn1.Asn1[]) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, v);
const set = (v: forge.asn1.Asn1[]) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, v);
const oid = (o: string) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(o).getBytes());
const int = (n: number) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, asn1.integerToDer(n).getBytes());
const octet = (b: string) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, b);
const der = (a: forge.asn1.Asn1) => asn1.toDer(a).getBytes();

/** TSA falsa: lê o hash do pedido e devolve um TimeStampResp com o TSTInfo (genTime fixo). */
const pedidos: Buffer[] = [];
const tsaFalsa = (async (_url: string, init?: RequestInit) => {
  const req = asn1.fromDer(Buffer.from(init!.body as Uint8Array).toString("binary"));
  const hash = ((req.value[1] as forge.asn1.Asn1).value as forge.asn1.Asn1[])[1]!.value as string;
  pedidos.push(Buffer.from(hash, "binary"));
  const tst = seq([int(1), oid("1.2.3.4.1"), seq([seq([oid("2.16.840.1.101.3.4.2.1")]), octet(hash)]), int(77), asn1.create(asn1.Class.UNIVERSAL, asn1.Type.GENERALIZEDTIME, false, "20261212180000Z")]);
  const sd = seq([int(3), set([seq([oid("2.16.840.1.101.3.4.2.1")])]), seq([oid("1.2.840.113549.1.9.16.1.4"), asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [octet(der(tst))])]), set([])]);
  const token = seq([oid("1.2.840.113549.1.7.2"), asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [sd])]);
  const resp = seq([seq([int(0)]), token]);
  return new Response(new Uint8Array(Buffer.from(der(resp), "binary")), { headers: { "content-type": "application/timestamp-reply" } });
}) as unknown as typeof fetch;

describe("carimbo do tempo (RFC 3161)", () => {
  it("selo com carimbo: a TSA recebe só o hash da assinatura; a verificação acha a hora e confere o hash", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    const pdf = await doc.save();
    const cert = gerarCertificadoDeTeste("Loja Teste");
    const selado = await selarPdf(pdf, cert, { nome: "Loja Teste", motivo: "teste", carimbador: carimbadorHttp("https://tsa.test", tsaFalsa) });
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.length).toBe(32);
    const v = verificarPdf(selado).assinaturas[0]!;
    expect(v).toMatchObject({ valida: true, cobreTudo: true });
    expect(v.carimbo).toEqual({ quando: new Date(Date.UTC(2026, 11, 12, 18, 0, 0)), confere: true });
    // sem carimbador, igual a antes
    const semCarimbo = verificarPdf(await selarPdf(pdf, cert, { nome: "Loja", motivo: "teste" })).assinaturas[0]!;
    expect(semCarimbo).toMatchObject({ valida: true, carimbo: null });
  });

  it("TSA que carimba outro hash é recusada", async () => {
    const errada = (async (u: string, i?: RequestInit) => {
      const r = await tsaFalsa(u, i);
      const b = Buffer.from(await r.arrayBuffer());
      const h = pedidos.at(-1)!;
      const idx = b.indexOf(h);
      b[idx] = b[idx]! ^ 0xff;
      return new Response(new Uint8Array(b));
    }) as unknown as typeof fetch;
    await expect(carimbadorHttp("https://tsa.test", errada)(createHash("sha256").update("x").digest())).rejects.toThrow(/outro hash/);
    expect(lerCarimbo).toBeTypeOf("function");
  });
});
