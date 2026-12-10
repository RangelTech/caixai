/**
 * Área do cliente (spec 90 §2): um "porteiro" por cima do que já tem link público. Uma área por cliente por empresa,
 * com login (WhatsApp ou e-mail) e senha. Lista os orçamentos/OS e os agendamentos do cliente (as páginas públicas de
 * sempre) e os documentos que o profissional publicou (receita, atestado, pedido de exame). Nada vai sozinho do prontuário.
 */
import { createHash, randomBytes } from "node:crypto";
import { telefoneCanonico, uuidv7 } from "@caixai/core";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { conferirSenha, hashSenha, validarSenhaNova } from "../seguranca.js";
import { auditar } from "../servicos/empresa.js";

const SESSAO_MS = 30 * 86_400_000;
const TRAVA_MS = 15 * 60_000;
const ERROS_ATE_TRAVAR = 5;
const LETRAS = "abcdefghjkmnpqrstuvwxyz23456789";
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
/** Nome legível do documento da ficha. */
const NOME_DOC: Record<string, string> = { receita: "Receita", atestado: "Atestado", exames: "Pedido de exames", pedido_exames: "Pedido de exames", evolucao: "Evolução", anotacao: "Anotação", laudo: "Laudo" };
const senhaProvisoria = () => Array.from(randomBytes(8), (b) => LETRAS[b % LETRAS.length]).join("");

/** Login canônico: WhatsApp (só dígitos, com 55) ou e-mail minúsculo. */
export function loginCanonico(x: string): string {
  const t = x.trim();
  return t.includes("@") ? t.toLowerCase() : telefoneCanonico(t);
}

export function registrarAreaCliente({ a, rota, corpo, idDaRota, correio, whatsapp }: Contexto, o: { urlPublica: string | null }) {
  const link = (token: string) => `${(o.urlPublica ?? "").replace(/\/$/, "")}/#/cliente/${token}`;
  const ipDe = (h: string | undefined) => (h ?? "").split(",")[0]!.trim() || null;

  // ---------------- lado da loja ----------------
  async function clienteDa(s: Sessao, id: string) {
    const cl = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("cliente").select(["id", "nome", "telefone", "email"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst());
    if (!cl) throw naoEncontrado("Cliente");
    return cl;
  }

  /** Situação da área deste cliente (para a ficha mostrar "Dar acesso" ou o link). */
  rota("GET", "/v1/area-cliente/clientes/:id", { telas: ["clientes", "ficha_clientes", "consultorio", "ordens_servico", "escola"] }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await clienteDa(s, id);
    const ar = await a.semTenant((tx) => tx.selectFrom("area_cliente").select(["token", "login", "bloqueado", "ultimo_acesso"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).executeTakeFirst());
    const itens = await a.semTenant((tx) => tx.selectFrom("area_cliente_item").select(["id", "tipo", "ref_id", "titulo", "publicado_em"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).where("despublicado_em", "is", null).orderBy("publicado_em", "desc").execute());
    return c.json({ tem_acesso: !!ar, login: ar?.login ?? null, bloqueado: ar?.bloqueado === 1, link: ar ? link(ar.token) : null, ultimo_acesso: ar?.ultimo_acesso ?? null, publicados: itens });
  });

  /** Dar acesso (ou gerar nova senha provisória): a senha aparece só nesta resposta. */
  rota("POST", "/v1/area-cliente/clientes/:id/acesso", { telas: ["clientes", "ficha_clientes", "consultorio", "ordens_servico", "escola"] }, async (c) => {
    const s = c.get("sessao");
    return c.json(await darAcesso(s, idDaRota(c)), 201);
  });

  /** Dá (ou renova) o acesso à área: um login por cliente (na escola, um por aluno). A senha só aparece nesta resposta. */
  async function darAcesso(s: Sessao, id: string) {
    const cl = await clienteDa(s, id);
    const base = cl.telefone && cl.telefone.replace(/\D/g, "").length >= 10 ? cl.telefone : cl.email;
    if (!base) throw new ErroApi(422, "sem_contato", "Cadastre o WhatsApp ou o e-mail do cliente antes de dar o acesso.");
    const login = loginCanonico(base);
    const senha = senhaProvisoria();
    const hash = await hashSenha(senha);
    const agora = a.agora();
    const r = await a.semTenant(async (tx) => {
      const ja = await tx.selectFrom("area_cliente").select(["id", "token"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).executeTakeFirst();
      if (ja) {
        await tx.updateTable("area_cliente").set({ login, senha_hash: hash, provisoria: 1, bloqueado: 0, erros: 0, travado_ate: null }).where("id", "=", ja.id).execute();
        await tx.updateTable("area_cliente_sessao").set({ revogada_em: agora }).where("area_id", "=", ja.id).where("revogada_em", "is", null).execute();
        return ja;
      }
      const novo = { id: uuidv7(), token: randomBytes(18).toString("base64url") };
      await tx.insertInto("area_cliente").values({ id: novo.id, tenant_id: s.tenantId, cliente_id: id, token: novo.token, login, senha_hash: hash, provisoria: 1, bloqueado: 0, erros: 0, travado_ate: null, ultimo_acesso: null, criado_em: agora }).execute();
      return novo;
    });
    await a.emTenant(s.tenantId, (tx) => auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "clientes", acao: "area_cliente_acesso", entidade: "cliente", entidadeId: id }));
    const url = link(r.token);
    const mensagem = `Olá, ${cl.nome.split(" ")[0]}! Sua área de cliente está pronta: ${url}\nLogin: ${login.includes("@") ? login : base}\nSenha provisória: ${senha}\nNo primeiro acesso você cria a sua senha.`;
    return { link: url, login, senha_provisoria: senha, mensagem };
  }

  rota("PATCH", "/v1/area-cliente/clientes/:id", { telas: ["clientes", "ficha_clientes", "consultorio", "ordens_servico", "escola"] }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ bloqueado: z.boolean() }));
    const n = await a.semTenant((tx) => tx.updateTable("area_cliente").set({ bloqueado: e.bloqueado ? 1 : 0 }).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).executeTakeFirst());
    if (!Number(n.numUpdatedRows)) throw naoEncontrado("Área do cliente");
    return c.json({ ok: true });
  });

  /** Publicar um documento da ficha (receita, atestado, pedido de exame) na área do cliente. */
  rota("POST", "/v1/area-cliente/itens", { telas: ["consultorio", "ficha_clientes"] }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ ref_id: z.uuid() }));
    const reg = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ficha_registro").select(["id", "cliente_id", "tipo", "titulo"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.ref_id).where("apagado_em", "is", null).executeTakeFirst());
    if (!reg) throw naoEncontrado("Documento");
    const id = await a.semTenant(async (tx) => {
      const ja = await tx.selectFrom("area_cliente_item").select("id").where("tenant_id", "=", s.tenantId).where("ref_id", "=", reg.id).where("despublicado_em", "is", null).executeTakeFirst();
      if (ja) return ja.id;
      const novo = uuidv7();
      await tx.insertInto("area_cliente_item").values({ id: novo, tenant_id: s.tenantId, cliente_id: reg.cliente_id, tipo: "ficha_registro", ref_id: reg.id, titulo: reg.titulo ?? NOME_DOC[reg.tipo] ?? "Documento", publicado_em: a.agora(), publicado_por: s.usuarioId, despublicado_em: null }).execute();
      return novo;
    });
    return c.json({ id }, 201);
  });

  rota("DELETE", "/v1/area-cliente/itens/:id", { telas: ["consultorio", "ficha_clientes"] }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.semTenant((tx) => tx.updateTable("area_cliente_item").set({ despublicado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute());
    return c.json({ ok: true });
  });

  // ---------------- lado do cliente (público, preso ao token da área) ----------------
  async function areaDoToken(token: string) {
    const ar = await a.semTenant((tx) => tx.selectFrom("area_cliente").selectAll().where("token", "=", token).executeTakeFirst());
    if (!ar) throw naoEncontrado("Área do cliente");
    return ar;
  }
  async function exigirSessao(token: string, sessao: string | undefined) {
    const ar = await areaDoToken(token);
    if (ar.bloqueado) throw new ErroApi(403, "bloqueado", "Seu acesso foi bloqueado pela loja. Fale com ela.");
    if (!sessao) throw new ErroApi(401, "entrar", "Entre com o seu login e senha.");
    const se = await a.semTenant((tx) => tx.selectFrom("area_cliente_sessao").select(["id", "expira_em"]).where("area_id", "=", ar.id).where("token_hash", "=", sha(sessao)).where("revogada_em", "is", null).executeTakeFirst());
    if (!se || se.expira_em < a.agora()) throw new ErroApi(401, "entrar", "Sua sessão acabou. Entre de novo.");
    // 30 dias sem usar: renova a cada uso
    await a.semTenant((tx) => tx.updateTable("area_cliente_sessao").set({ expira_em: a.agora() + SESSAO_MS }).where("id", "=", se.id).execute());
    return ar;
  }
  const registrar = (areaId: string, acao: string, ip: string | null, itemId: string | null = null) => a.semTenant((tx) => tx.insertInto("area_cliente_acesso").values({ id: uuidv7(), area_id: areaId, acao, item_id: itemId, ip, momento: a.agora() }).execute());

  rota("GET", "/v1/publico/area/:token", { publica: true }, async (c) => {
    const ar = await areaDoToken(c.req.param("token") ?? "");
    const emp = await a.semTenant((tx) => tx.selectFrom("tenant").select("nome").where("id", "=", ar.tenant_id).executeTakeFirst());
    return c.json({ empresa: emp?.nome ?? "", bloqueado: ar.bloqueado === 1 });
  });

  rota("POST", "/v1/publico/area/:token/entrar", { publica: true }, async (c) => {
    const ar = await areaDoToken(c.req.param("token") ?? "");
    const e = await corpo(c, z.object({ login: z.string().trim().min(5).max(120), senha: z.string().min(1).max(200) }));
    const agora = a.agora();
    if (ar.bloqueado) throw new ErroApi(403, "bloqueado", "Seu acesso foi bloqueado pela loja. Fale com ela.");
    if (ar.travado_ate && ar.travado_ate > agora) throw new ErroApi(429, "travado", `Muitas tentativas erradas. Tente de novo em ${Math.ceil((ar.travado_ate - agora) / 60_000)} min.`);
    const ok = loginCanonico(e.login) === ar.login && (await conferirSenha(e.senha, ar.senha_hash));
    if (!ok) {
      const erros = ar.erros + 1;
      await a.semTenant((tx) => tx.updateTable("area_cliente").set(erros >= ERROS_ATE_TRAVAR ? { erros: 0, travado_ate: agora + TRAVA_MS } : { erros }).where("id", "=", ar.id).execute());
      throw new ErroApi(401, "login_invalido", "Login ou senha não conferem.");
    }
    const sessao = randomBytes(24).toString("base64url");
    await a.semTenant(async (tx) => {
      await tx.insertInto("area_cliente_sessao").values({ id: uuidv7(), area_id: ar.id, token_hash: sha(sessao), expira_em: agora + SESSAO_MS, revogada_em: null, criado_em: agora }).execute();
      await tx.updateTable("area_cliente").set({ erros: 0, travado_ate: null, ultimo_acesso: agora }).where("id", "=", ar.id).execute();
    });
    await registrar(ar.id, "entrar", ipDe(c.req.header("x-forwarded-for")));
    return c.json({ sessao, trocar_senha: ar.provisoria === 1 });
  });

  rota("POST", "/v1/publico/area/:token/senha", { publica: true }, async (c) => {
    const ar = await exigirSessao(c.req.param("token") ?? "", c.req.header("x-area-sessao"));
    const e = await corpo(c, z.object({ nova: z.string().min(8, "A senha precisa ter pelo menos 8 caracteres.").max(200) }));
    const problema = validarSenhaNova(e.nova);
    if (problema) throw new ErroApi(422, "senha_fraca", problema);
    await a.semTenant(async (tx) => tx.updateTable("area_cliente").set({ senha_hash: await hashSenha(e.nova), provisoria: 0 }).where("id", "=", ar.id).execute());
    return c.json({ ok: true });
  });

  rota("POST", "/v1/publico/area/:token/esqueci", { publica: true }, async (c) => {
    const ar = await areaDoToken(c.req.param("token") ?? "");
    const e = await corpo(c, z.object({ login: z.string().trim().min(5).max(120) }));
    // resposta igual com ou sem login certo (não revela quem tem acesso)
    if (loginCanonico(e.login) === ar.login && !ar.bloqueado) {
      const codigo = String(randomBytes(4).readUInt32BE(0) % 1_000_000).padStart(6, "0");
      await a.semTenant((tx) => tx.insertInto("codigo_verificacao").values({ id: uuidv7(), destino: sha(`area:${ar.id}`), codigo_hash: sha(`codigo:${codigo}`), expira_em: a.agora() + 10 * 60_000, tentativas: 0, usado_em: null, criado_em: a.agora() }).execute());
      const cl = await a.emTenant(ar.tenant_id, (tx) => tx.selectFrom("cliente").select(["telefone", "email"]).where("tenant_id", "=", ar.tenant_id).where("id", "=", ar.cliente_id).executeTakeFirst());
      const texto = `Seu código para criar uma senha nova: ${codigo} (vale por 10 minutos).`;
      const foi = await whatsapp.avisar(ar.tenant_id, ar.cliente_id, cl?.telefone ?? null, texto).catch(() => false);
      if (!foi && correio && cl?.email) {
        const emp = await a.semTenant((tx) => tx.selectFrom("tenant").select("nome").where("id", "=", ar.tenant_id).executeTakeFirst());
        await correio.enviar({ para: cl.email, assunto: `Seu código: ${codigo}`, loja: emp?.nome ?? "Sua loja", titulo: "Código para criar uma senha nova", linhas: [`Código: ${codigo}`, "Ele vale por 10 minutos."] }).catch(() => undefined);
      }
      await registrar(ar.id, "esqueci", ipDe(c.req.header("x-forwarded-for")));
    }
    return c.json({ ok: true, mensagem: "Se o login estiver certo, o código chega no seu WhatsApp (ou e-mail)." });
  });

  rota("POST", "/v1/publico/area/:token/redefinir", { publica: true }, async (c) => {
    const ar = await areaDoToken(c.req.param("token") ?? "");
    const e = await corpo(c, z.object({ codigo: z.string().regex(/^\d{6}$/), nova: z.string().min(8).max(200) }));
    const problema = validarSenhaNova(e.nova);
    if (problema) throw new ErroApi(422, "senha_fraca", problema);
    const cod = await a.semTenant((tx) => tx.selectFrom("codigo_verificacao").selectAll().where("destino", "=", sha(`area:${ar.id}`)).where("usado_em", "is", null).orderBy("criado_em", "desc").executeTakeFirst());
    if (!cod || cod.expira_em < a.agora() || cod.tentativas >= 5) throw new ErroApi(422, "codigo_vencido", "O código venceu. Peça outro.");
    if (cod.codigo_hash !== sha(`codigo:${e.codigo}`)) {
      await a.semTenant((tx) => tx.updateTable("codigo_verificacao").set({ tentativas: cod.tentativas + 1 }).where("id", "=", cod.id).execute());
      throw new ErroApi(422, "codigo_errado", "Código errado.");
    }
    await a.semTenant(async (tx) => {
      await tx.updateTable("codigo_verificacao").set({ usado_em: a.agora() }).where("id", "=", cod.id).execute();
      await tx.updateTable("area_cliente").set({ senha_hash: await hashSenha(e.nova), provisoria: 0, erros: 0, travado_ate: null }).where("id", "=", ar.id).execute();
      await tx.updateTable("area_cliente_sessao").set({ revogada_em: a.agora() }).where("area_id", "=", ar.id).where("revogada_em", "is", null).execute();
    });
    await registrar(ar.id, "redefinir_senha", ipDe(c.req.header("x-forwarded-for")));
    return c.json({ ok: true });
  });

  rota("POST", "/v1/publico/area/:token/sair", { publica: true }, async (c) => {
    const ar = await exigirSessao(c.req.param("token") ?? "", c.req.header("x-area-sessao"));
    const e = await corpo(c, z.object({ todos: z.boolean().default(false) }));
    const sessao = c.req.header("x-area-sessao") ?? "";
    await a.semTenant((tx) => {
      const q = tx.updateTable("area_cliente_sessao").set({ revogada_em: a.agora() }).where("area_id", "=", ar.id);
      return (e.todos ? q : q.where("token_hash", "=", sha(sessao))).execute();
    });
    return c.json({ ok: true });
  });

  /** Tudo do cliente: próximos agendamentos, orçamentos/OS e documentos publicados. */
  rota("GET", "/v1/publico/area/:token/itens", { publica: true }, async (c) => {
    const ar = await exigirSessao(c.req.param("token") ?? "", c.req.header("x-area-sessao"));
    const agora = a.agora();
    const r = await a.emTenant(ar.tenant_id, async (tx) => {
      const cl = await tx.selectFrom("cliente").select(["nome"]).where("tenant_id", "=", ar.tenant_id).where("id", "=", ar.cliente_id).executeTakeFirst();
      const emp = await tx.selectFrom("tenant").select("nome").where("id", "=", ar.tenant_id).executeTakeFirst();
      const ag = await tx.selectFrom("agendamento").select(["titulo", "inicio", "status", "token"]).where("tenant_id", "=", ar.tenant_id).where("cliente_id", "=", ar.cliente_id).where("tipo", "!=", "bloqueio").where("inicio", ">=", agora - 3_600_000).where("status", "not in", ["cancelado", "faltou"]).orderBy("inicio").limit(20).execute();
      const os = await tx.selectFrom("ordem_servico").select(["numero", "status", "equipamento", "token", "momento"]).where("tenant_id", "=", ar.tenant_id).where("cliente_id", "=", ar.cliente_id).where("apagado_em", "is", null).orderBy("momento", "desc").limit(30).execute();
      return { cliente: cl?.nome ?? "", empresa: emp?.nome ?? "", proximos: ag.map((x) => ({ titulo: x.titulo, inicio: x.inicio, status: x.status, link: `/#/h/${x.token}` })), orcamentos: os.map((x) => ({ titulo: `OS ${x.numero} · ${x.equipamento}`, status: x.status, data: x.momento, link: `/#/o/${x.token}` })) };
    });
    const docs = await a.semTenant((tx) => tx.selectFrom("area_cliente_item").select(["id", "titulo", "publicado_em"]).where("tenant_id", "=", ar.tenant_id).where("cliente_id", "=", ar.cliente_id).where("despublicado_em", "is", null).orderBy("publicado_em", "desc").execute());
    return c.json({ ...r, documentos: docs.map((d) => ({ id: d.id, titulo: d.titulo, data: d.publicado_em })) });
  });

  /** Dados para imprimir/baixar um documento publicado (mesmo formato da impressão do consultório). Registra o download. */
  rota("GET", "/v1/publico/area/:token/documento/:item", { publica: true }, async (c) => {
    const ar = await exigirSessao(c.req.param("token") ?? "", c.req.header("x-area-sessao"));
    const itemId = c.req.param("item") ?? "";
    const it = await a.semTenant((tx) => tx.selectFrom("area_cliente_item").select(["id", "ref_id"]).where("id", "=", itemId).where("tenant_id", "=", ar.tenant_id).where("cliente_id", "=", ar.cliente_id).where("despublicado_em", "is", null).executeTakeFirst());
    if (!it) throw naoEncontrado("Documento");
    const r = await a.emTenant(ar.tenant_id, async (tx) => {
      const x = await tx.selectFrom("ficha_registro").select(["loja_id", "tipo", "titulo", "texto", "profissional", "autor", "momento"]).where("tenant_id", "=", ar.tenant_id).where("id", "=", it.ref_id).executeTakeFirst();
      if (!x) throw naoEncontrado("Documento");
      const cl = await tx.selectFrom("cliente").select(["nome", "documento"]).where("tenant_id", "=", ar.tenant_id).where("id", "=", ar.cliente_id).executeTakeFirstOrThrow();
      const l = await tx.selectFrom("loja").select(["nome", "telefone", "endereco_json"]).where("tenant_id", "=", ar.tenant_id).where("id", "=", x.loja_id).executeTakeFirstOrThrow();
      const emp = await tx.selectFrom("tenant").select("nome").where("id", "=", ar.tenant_id).executeTakeFirstOrThrow();
      const e = l.endereco_json ? (JSON.parse(l.endereco_json) as Record<string, string>) : {};
      return {
        clinica: { nome: emp.nome, logo: null, unidade: l.nome, telefone: l.telefone, endereco: [e.logradouro && `${e.logradouro}, ${e.numero ?? "s/n"}`, e.bairro, e.municipio ?? e.cidade, e.uf].filter(Boolean).join(" · ") },
        paciente: { nome: cl.nome, documento: cl.documento },
        profissional: x.profissional ?? x.autor,
        tipo: x.tipo,
        titulo: x.titulo,
        texto: x.texto,
        data: x.momento,
      };
    });
    await registrar(ar.id, "baixar", ipDe(c.req.header("x-forwarded-for")), it.id);
    return c.json(r);
  });

  return { exigirSessao, darAcesso, link };
}
