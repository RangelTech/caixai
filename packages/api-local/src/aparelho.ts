/**
 * Banco do aparelho (spec 97 §4): PGlite em memória (rápido) + CÓPIA compactada guardada no aparelho + DIÁRIO.
 *
 * - Toda requisição que grava (POST/PUT/PATCH/DELETE) é anotada no diário ANTES de rodar (milissegundos).
 * - Em segundo plano (alguns segundos depois da última gravação, ou quando o app vai para o fundo) a cópia é salva
 *   e o diário zera.
 * - Ao abrir: carrega a cópia e refaz o que está no diário. App fechado de repente não perde nada.
 * - A sincronização só roda depois de salvar a cópia: o que subiu para a nuvem está sempre na cópia, então refazer o
 *   diário nunca duplica nada lá.
 *
 * Medido no Chrome (11/12/2026): reabrir pela cópia 1,3 s (OPFS direto: 26 s); salvar a cópia ~1,8 s.
 */
export interface Guarda {
  lerCopia(): Promise<Blob | null>;
  gravarCopia(copia: Blob, marcador: number): Promise<void>;
  marcador(): Promise<number>;
  anotar(item: ItemDiario): Promise<void>;
  diario(): Promise<ItemDiario[]>;
  zerarDiario(ate: number): Promise<void>;
  apagarTudo(): Promise<void>;
}
export interface ItemDiario {
  seq: number;
  metodo: string;
  caminho: string;
  corpo: string | null;
  autorizacao: string | null;
}
export interface PgLike {
  waitReady: Promise<void>;
  exec(sql: string): Promise<unknown>;
  dumpDataDir(c?: "gzip" | "none"): Promise<Blob | File>;
  close(): Promise<void>;
}
export interface OpcoesAparelho<A> {
  guarda: Guarda;
  /** Abre o PGlite: vazio (null) ou a partir da cópia. */
  abrirPg(copia: Blob | null): Promise<PgLike>;
  /** DDL do Gesthor (só no banco novo), em blocos. */
  ddl: string[];
  /** Monta a API sobre o banco aberto. O armazém do aparelho TEM que ser `papel: "local"` (o padrão do Postgres é
   *  "nuvem": carimba tudo como já sincronizado e liga a segurança por linha; achado na prova 4). */
  montarApp(pg: PgLike): A & { request(caminho: string, init?: RequestInit): Response | Promise<Response> };
  /** Banco vazio já com as tabelas (vem no APK): usado na primeira abertura no lugar de criar as tabelas. */
  copiaInicial?: () => Promise<Blob | null>;
  /** Espera depois da última gravação antes de salvar a cópia (ms). */
  esperaCopiaMs?: number;
}

const GRAVA = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** O PGlite decide gzip ou tar pelo tipo do Blob; lido do disco/rede o tipo some: descobre pelos primeiros bytes. */
async function comTipo(b: Blob | null | undefined): Promise<Blob | null> {
  if (!b) return null;
  const inicio = new Uint8Array(await b.slice(0, 2).arrayBuffer());
  const gzip = inicio[0] === 0x1f && inicio[1] === 0x8b;
  return new Blob([b], { type: gzip ? "application/x-gzip" : "application/x-tar" });
}

export async function abrirAparelho<A>(o: OpcoesAparelho<A>) {
  const copia = await comTipo(await o.guarda.lerCopia());
  const inicial = copia ? null : await comTipo(await o.copiaInicial?.().catch(() => null));
  let pg = await o.abrirPg(copia ?? inicial ?? null);
  await pg.waitReady;
  if (!copia && !inicial) for (let i = 0; i < o.ddl.length; i += 40) await pg.exec(o.ddl.slice(i, i + 40).join(";\n"));
  let app = o.montarApp(pg);
  let seq = await o.guarda.marcador();
  let sujo = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let salvando: Promise<void> | null = null;
  let fila: Promise<unknown> = Promise.resolve();

  // refaz o que ficou no diário depois da última cópia
  const pendentes = (await o.guarda.diario()).filter((i) => i.seq > seq).sort((a, b) => a.seq - b.seq);
  for (const i of pendentes) {
    await app.request(i.caminho, { method: i.metodo, headers: { "content-type": "application/json", ...(i.autorizacao ? { authorization: i.autorizacao } : {}) }, ...(i.corpo ? { body: i.corpo } : {}) });
    seq = i.seq;
    sujo = true;
  }

  async function salvarAgora(): Promise<void> {
    if (salvando) return salvando;
    if (!sujo) return;
    salvando = (async () => {
      // roda entre requisições (fila): a cópia é sempre de um estado completo
      await fila;
      const ate = seq;
      sujo = false;
      // compactada: no OPFS gravar 70 MB sem compactar custa mais (11 s) que compactar (2 s); medido 12/12
      const blob = await pg.dumpDataDir("gzip");
      await o.guarda.gravarCopia(blob, ate);
      await o.guarda.zerarDiario(ate);
    })().finally(() => (salvando = null));
    return salvando;
  }
  const agendar = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void salvarAgora(), o.esperaCopiaMs ?? 3000);
  };
  // banco recém-criado aqui (sem o vazio do APK): salva a cópia já, senão toda abertura recria tudo (achado no BlueStacks).
  // Veio intacto do APK: não precisa salvar (abrir de novo pelo vazio do APK custa o mesmo).
  if (!copia && !inicial) sujo = true;
  if (sujo) await salvarAgora();

  return {
    /** Mesma interface do app.request: anota no diário o que grava, depois executa. Requisições em fila. */
    async request(caminho: string, init: RequestInit = {}): Promise<Response> {
      const metodo = (init.method ?? "GET").toUpperCase();
      const exec = async () => {
        if (GRAVA.has(metodo)) {
          const h = new Headers(init.headers);
          seq += 1;
          await o.guarda.anotar({ seq, metodo, caminho, corpo: typeof init.body === "string" ? init.body : null, autorizacao: h.get("authorization") });
          sujo = true;
          agendar();
        }
        return app.request(caminho, init);
      };
      const r = fila.then(exec, exec);
      fila = r.catch(() => undefined);
      // login e ativação geram token aleatório: refazer pelo diário daria outro token e o app (com o primeiro) cairia
      // na tela de Entrar. Achado no BlueStacks (12/12): só responde depois de salvar a cópia.
      // (troca de garçom pelo PIN também: /v1/sessoes/pin ficava de fora e o app caía no Entrar; T4, 13/12)
      if (metodo === "POST" && /^\/(v1\/sessoes(\/pin)?|local\/ativar)(\?|$)/.test(caminho)) {
        const resp = await r;
        if (resp.ok) await salvarAgora().catch(() => undefined);
        return resp;
      }
      return r;
    },
    /** Salva a cópia já (antes de sincronizar e quando o app vai para o fundo). */
    salvarAgora,
    /**
     * O banco mudou por fora das requisições (a sincronização gravou o que veio da nuvem): a próxima cópia tem que
     * levar isso, senão ao reabrir o aparelho volta para dados velhos (achado no BlueStacks, 12/12).
     */
    sujar() {
      sujo = true;
    },
    /** Fecha (salva antes). */
    async fechar() {
      if (timer) clearTimeout(timer);
      await salvarAgora();
      await pg.close();
    },
    /** Apagar remotamente / sair: some banco, cópia e diário. */
    async apagar() {
      if (timer) clearTimeout(timer);
      await pg.close().catch(() => undefined);
      await o.guarda.apagarTudo();
    },
    get app() {
      return app;
    },
    get pg() {
      return pg;
    },
  };
}

/** Guarda no OPFS do navegador/WebView: copia.tar.gz + marcador + diário (um arquivo JSON por item). */
export async function guardaOpfs(pasta: string): Promise<Guarda> {
  const raiz = await navigator.storage.getDirectory();
  const dir = await raiz.getDirectoryHandle(pasta, { create: true });
  const diarioDir = await dir.getDirectoryHandle("diario", { create: true });
  const escrever = async (d: FileSystemDirectoryHandle, nome: string, dado: Blob | string) => {
    const fh = await d.getFileHandle(nome, { create: true });
    const w = await fh.createWritable();
    await w.write(dado);
    await w.close();
  };
  const ler = async (d: FileSystemDirectoryHandle, nome: string) => {
    try {
      return await (await d.getFileHandle(nome)).getFile();
    } catch {
      return null;
    }
  };
  return {
    lerCopia: () => ler(dir, "copia.tar.gz"),
    async gravarCopia(copia, marcador) {
      // grava ao lado e troca: cópia nunca fica pela metade. Renomear (move) evita gravar duas vezes.
      await escrever(dir, "copia.novo", copia);
      const novo = (await dir.getFileHandle("copia.novo")) as FileSystemFileHandle & { move?: (nome: string) => Promise<void> };
      if (novo.move) {
        await dir.removeEntry("copia.tar.gz").catch(() => undefined);
        await novo.move("copia.tar.gz");
      } else {
        await escrever(dir, "copia.tar.gz", await novo.getFile());
        await dir.removeEntry("copia.novo").catch(() => undefined);
      }
      await escrever(dir, "marcador", String(marcador));
    },
    async marcador() {
      const f = await ler(dir, "marcador");
      return f ? Number(await f.text()) || 0 : 0;
    },
    anotar: (i) => escrever(diarioDir, String(i.seq).padStart(12, "0") + ".json", JSON.stringify(i)),
    async diario() {
      const itens: ItemDiario[] = [];
      for await (const [nome, h] of (diarioDir as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }).entries()) {
        if (nome.endsWith(".json")) itens.push(JSON.parse(await (await h.getFile()).text()) as ItemDiario);
      }
      return itens;
    },
    async zerarDiario(ate) {
      for await (const [nome] of (diarioDir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (Number(nome.replace(".json", "")) <= ate) await diarioDir.removeEntry(nome).catch(() => undefined);
      }
    },
    async apagarTudo() {
      await raiz.removeEntry(pasta, { recursive: true });
    },
  };
}
