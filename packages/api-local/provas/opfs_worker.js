// Worker: API do Gesthor + PGlite no OPFS (o arranjo do app). Mede e testa fechar/reabrir.
self.onmessage = async (ev) => {
  const R = { passos: [] };
  const t = () => Math.round(performance.now());
  try {
    self.postMessage({ progresso: "importando" });
    const G = await import("./api-local.js");
    self.postMessage({ progresso: "importado; abrindo OPFS" });
    const nome = "opfs-ahp://gesthor-" + ev.data.run;
    let t0 = t();
    let pg = new G.PGlite(nome);
    await pg.waitReady;
    R.passos.push(["abrir banco OPFS", t() - t0]);
    self.postMessage({ progresso: "banco aberto" });
    t0 = t(); const ddl = G.gerarDdl("postgres");
    for (let i = 0; i < ddl.length; i += 40) { await pg.exec(ddl.slice(i, i + 40).join(";" + String.fromCharCode(10))); self.postMessage({ progresso: "ddl " + Math.min(i + 40, ddl.length) + "/" + ddl.length + " em " + (t() - t0) + " ms" }); }
    R.passos.push(["criar tabelas", t() - t0]);
    let a = G.criarArmazem("postgres", G.kyselyPglite(pg), { no: "celular" });
    let app = G.criarApp(a, { permiteCadastro: true });
    let tk = "";
    const req = async (m, c, b) => { const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(tk ? { authorization: "Bearer " + tk } : {}) }, ...(b ? { body: JSON.stringify(b) } : {}) }); const x = await r.text(); return { s: r.status, j: x ? JSON.parse(x) : null }; };
    t0 = t(); const e = await req("POST", "/v1/empresas", { empresa: "Lanche OPFS", nome: "Dono", email: "dono@opfs.com", senha: "senha-forte-1" }); tk = e.j.token; R.passos.push(["cadastrar empresa (" + e.s + ")", t() - t0]);
    t0 = t(); const p = await req("POST", "/v1/produtos", { descricao: "X-OPFS", preco: 2500, controla_estoque: true }); R.passos.push(["produto (" + p.s + ")", t() - t0]);
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    t0 = t(); const v = await req("POST", "/v1/vendas", { id: crypto.randomUUID(), itens: [{ produto_id: p.j.id, quantidade: 1000 }], pagamentos: [{ forma: "dinheiro", valor: 2500 }] }); R.passos.push(["venda (" + v.s + ")", t() - t0]);
    // fecha e reabre (como fechar o app)
    t0 = t(); await pg.close(); pg = new G.PGlite(nome); await pg.waitReady; R.passos.push(["fechar e reabrir", t() - t0]);
    a = G.criarArmazem("postgres", G.kyselyPglite(pg), { no: "celular" }); app = G.criarApp(a, { permiteCadastro: true });
    t0 = t(); const vs = await req("GET", "/v1/vendas"); R.passos.push(["vendas depois de reabrir (" + vs.s + ": " + (Array.isArray(vs.j) ? vs.j.length : JSON.stringify(vs.j).slice(0, 80)) + ")", t() - t0]);
    t0 = t(); const v2 = await req("POST", "/v1/vendas", { id: crypto.randomUUID(), itens: [{ produto_id: p.j.id, quantidade: 1000 }], pagamentos: [{ forma: "dinheiro", valor: 2500 }] }); R.passos.push(["venda depois de reabrir (" + v2.s + ")", t() - t0]);
    R.ok = true;
  } catch (err) { R.erro = String(err && err.stack || err).slice(0, 700); }
  self.postMessage(R);
};
