// node:path (POSIX) dentro do app.
export const sep = "/";
export const delimiter = ":";
const norm = (p: string) => {
  const abs = p.startsWith("/");
  const out: string[] = [];
  for (const s of p.split("/")) {
    if (!s || s === ".") continue;
    if (s === "..") out.pop();
    else out.push(s);
  }
  return (abs ? "/" : "") + out.join("/") || (abs ? "/" : ".");
};
export const normalize = norm;
export const join = (...p: string[]) => norm(p.filter(Boolean).join("/"));
export const resolve = (...p: string[]) => norm(p.reduce((acc, x) => (x.startsWith("/") ? x : `${acc}/${x}`), "/"));
export const dirname = (p: string) => { const n = norm(p); const i = n.lastIndexOf("/"); return i <= 0 ? (n.startsWith("/") ? "/" : ".") : n.slice(0, i); };
export const basename = (p: string, ext?: string) => { const b = norm(p).split("/").pop() ?? ""; return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b; };
export const extname = (p: string) => { const b = basename(p); const i = b.lastIndexOf("."); return i > 0 ? b.slice(i) : ""; };
export const isAbsolute = (p: string) => p.startsWith("/");
export const relative = (a: string, b: string) => { const x = norm(a).split("/"), y = norm(b).split("/"); while (x.length && y.length && x[0] === y[0]) { x.shift(); y.shift(); } return [...x.map(() => ".."), ...y].join("/"); };
export const posix = { sep, delimiter, normalize, join, resolve, dirname, basename, extname, isAbsolute, relative };
export const win32 = posix;
export default posix;
