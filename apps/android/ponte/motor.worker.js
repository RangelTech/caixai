// Motor do app (Web Worker): o servidor local do Gesthor (mesmo do Windows) sobre o banco do aparelho
// (PGlite em memória + cópia compactada + diário no OPFS). Sincroniza com a nuvem a cada 10 s, sempre depois de
// salvar a cópia (refazer o diário nunca duplica nada na nuvem).
import * as G from "./api-local.js";

// escuta desde o primeiro instante: pedido que chega enquanto o banco abre espera, não se perde
let tratar = null;
const fila = [];
self.onmessage = (e) => (tratar ? tratar(e) : fila.push(e));

// no APK a tela é https://localhost: nuvem oficial; servido por um Gesthor (teste no navegador), a nuvem é ele mesmo
const NUVEM_PADRAO = self.location.hostname === "localhost" ? "https://gesthor.rangeltech.net" : self.location.origin;
const raiz = await navigator.storage.getDirectory();
const pasta = await raiz.getDirectoryHandle("gesthor", { create: true });

/** Guarda em JSON no OPFS com leitura síncrona (cache em memória) e gravação em segundo plano. */
async function guardaJson(nome) {
  let valor = null;
  try {
    valor = JSON.parse(await (await (await pasta.getFileHandle(nome)).getFile()).text());
  } catch {}
  let gravando = Promise.resolve();
  const gravarArquivo = (v) =>
    (gravando = gravando.then(async () => {
      if (v === null) return pasta.removeEntry(nome).catch(() => undefined);
      const w = await (await pasta.getFileHandle(nome, { create: true })).createWritable();
      await w.write(JSON.stringify(v));
      await w.close();
    }));
  return {
    ler: () => valor,
    gravar: (v) => void gravarArquivo((valor = v ?? null)),
    apagar: () => void gravarArquivo((valor = null)),
    pronto: () => gravando,
  };
}

const config = await guardaJson("config.json");
const kit = await guardaJson("kit.json");
const bloqueio = await guardaJson("bloqueio.json");
const aparelhos = await guardaJson("aparelhos.json");
const aparelhosGuarda = { ler: () => aparelhos.ler() ?? {}, gravar: (v) => aparelhos.gravar(v) };
// servidor da loja que este aparelho usa sem internet (lido do QR no computador da loja)
const redeLojaArq = await guardaJson("rede-loja.json");
const redeLoja = { ler: () => redeLojaArq.ler() ?? { url: null }, gravar: (v) => redeLojaArq.gravar(v) };
const ddl = G.gerarDdl("postgres");
let srv = null;
const estado = (extra = {}) => postMessage({ tipo: "estado", ...(srv ? srv.sincronizador.estado : {}), ...extra });

const aparelho = await G.abrirAparelho({
  guarda: await G.guardaOpfs("gesthor-banco"),
  ddl,
  // banco vazio já com as tabelas, dentro do APK: a primeira abertura só carrega
  copiaInicial: () => fetch("./banco-vazio.bin").then((r) => (r.ok ? r.blob() : null)),
  abrirPg: async (copia) => (copia ? new G.PGlite({ loadDataDir: copia }) : new G.PGlite()),
  montarApp: (pg) => {
    const no = config.ler()?.terminal_id?.replace(/-/g, "") ?? "pre" + crypto.getRandomValues(new Uint32Array(2)).join("");
    const armazem = G.criarArmazem("postgres", G.kyselyPglite(pg), { no, papel: "local" });
    srv = G.criarServidorLocal({ armazem, config, kit, bloqueio, aparelhos: aparelhosGuarda, redeLoja, versaoApp: self.GESTHOR_VERSAO ?? "app", appAndroid: true, tempoLoginNuvemMs: 6000 });
    return srv.app;
  },
});

// sincronização: salva a cópia, depois sobe/desce
async function sincronizar() {
  if (!config.ler()) return;
  await aparelho.salvarAgora();
  await srv.sincronizador.executar().catch(() => undefined);
  // o que veio da nuvem (e o "sinc" marcado no que subiu) também entra na cópia
  const r = srv.sincronizador.estado.ultimoResumo;
  if (r && (r.recebidas > 0 || r.enviadas > 0)) aparelho.sujar();
  await aparelho.salvarAgora();
  estado();
}
setInterval(() => void sincronizar(), 10_000);

// NFC-e emitida em contingência (sem internet): sobe para a nuvem transmitir à SEFAZ (prazo de 24 h), como no Windows
async function transmitirContingencias() {
  if (!srv || !config.ler()) return;
  const n = await srv.transmitirContingencias().catch(() => 0);
  if (n > 0) (aparelho.sujar(), await aparelho.salvarAgora());
}
setInterval(() => void transmitirContingencias(), 120_000);

// apagar remoto (spec 97 §3 item 5): o dono desativa o aparelho na tela Terminais; a nuvem responde "desconhecido" e
// aqui some tudo (banco, cópia, diário, configuração e certificado). Confere a cada 10 min e quando a tela pede.
async function apagarTudo() {
  await aparelho.apagar();
  for (const g of [config, kit, bloqueio, aparelhos, redeLojaArq]) g.apagar();
  await Promise.all([config, kit, bloqueio, aparelhos, redeLojaArq].map((g) => g.pronto()));
  postMessage({ tipo: "estado", apagado: true });
}
async function conferirLicenca() {
  if (!config.ler()) return "nao_ativado";
  const r = await srv.verificarLicenca().catch(() => "sem_rede");
  if (r === "fraude") await apagarTudo();
  return r;
}
setInterval(() => void conferirLicenca(), 10 * 60_000);

tratar = async (e) => {
  const m = e.data;
  if (m.tipo === "fundo") return void aparelho.salvarAgora();
  if (m.tipo === "apagar") return void apagarTudo();
  if (m.tipo === "conferir-licenca") return postMessage({ tipo: "licenca", resultado: await conferirLicenca() });
  try {
    // ativação sem endereço: a nuvem oficial
    let corpo = m.corpo;
    if (m.caminho === "/local/ativar" && typeof corpo === "string") {
      const j = JSON.parse(corpo);
      // no APK vale o que a tela mandar (ou a oficial); no teste pelo navegador, sempre o Gesthor que serviu a página
      j.nuvem_url = self.location.hostname === "localhost" ? (j.nuvem_url ?? NUVEM_PADRAO) : NUVEM_PADRAO;
      corpo = JSON.stringify(j);
    }
    const r = await aparelho.request(m.caminho, { method: m.metodo, headers: m.cabecalhos, ...(corpo != null ? { body: corpo } : {}) });
    const cab = {};
    r.headers.forEach((v, k) => (cab[k] = v));
    const buf = await r.arrayBuffer();
    postMessage({ id: m.id, status: r.status, cabecalhos: cab, corpo: buf }, [buf]);
    if (m.caminho === "/local/ativar" && r.status < 300) void sincronizar();
  } catch (err) {
    postMessage({ id: m.id, erro: String(err && err.message || err) });
  }
};
for (const e of fila.splice(0)) void tratar(e);
estado({ pronto: true });
setTimeout(() => void conferirLicenca(), 15_000);
