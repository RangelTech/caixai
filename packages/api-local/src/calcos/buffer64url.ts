// O pacote "buffer" do npm não conhece "base64url" (o Node conhece): acrescenta nos dois sentidos.
import { Buffer } from "buffer";
const B = Buffer as unknown as { prototype: { toString: (...a: unknown[]) => string; write: (...a: unknown[]) => number }; from: (...a: unknown[]) => unknown; byteLength: (...a: unknown[]) => number; isEncoding: (e: string) => boolean; __b64url?: boolean };
if (!B.__b64url) {
  B.__b64url = true;
  const paraB64 = (s: string) => s.replace(/-/g, "+").replace(/_/g, "/");
  const toString = B.prototype.toString;
  B.prototype.toString = function (this: unknown, enc?: unknown, ...resto: unknown[]) {
    if (enc === "base64url") return toString.call(this, "base64", ...resto).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return toString.call(this, enc, ...resto);
  };
  const from = B.from;
  B.from = function (this: unknown, v: unknown, enc?: unknown, ...resto: unknown[]) {
    if (enc === "base64url" && typeof v === "string") return from.call(this, paraB64(v), "base64");
    return from.call(this, v, enc, ...resto);
  };
  const byteLength = B.byteLength;
  B.byteLength = function (this: unknown, v: unknown, enc?: unknown) {
    if (enc === "base64url" && typeof v === "string") return byteLength.call(this, paraB64(v), "base64");
    return byteLength.call(this, v, enc);
  };
  const isEncoding = B.isEncoding;
  B.isEncoding = (e: string) => e === "base64url" || isEncoding(e);
}
export { Buffer };
