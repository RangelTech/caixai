// node:os dentro do app: o aparelho responde como "android".
export const platform = () => "android";
export const type = () => "Android";
export const hostname = () => "celular";
export const tmpdir = () => "/tmp";
export const homedir = () => "/";
export const networkInterfaces = () => ({});
export const cpus = () => [];
export const totalmem = () => 4 * 1024 ** 3;
export const freemem = () => 2 * 1024 ** 3;
export const arch = () => "arm64";
export const release = () => "";
export const EOL = "\n";
export default { platform, type, hostname, tmpdir, homedir, networkInterfaces, cpus, totalmem, freemem, arch, release, EOL };
