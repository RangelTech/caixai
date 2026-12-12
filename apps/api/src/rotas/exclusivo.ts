/**
 * Servidor exclusivo (spec 74): compra na Cakto -> máquina na Contabo -> instalação -> link para o cliente.
 *   registrarCompra  (webhook da Cakto): pagamento abre o pedido; recusa/cancelamento mudam a cobrança
 *   ciclo            (a cada minuto): cria a máquina paga, acompanha a instalação, desliga quem parou de pagar e religa quem voltou
 *   rotas do servidor do cliente (chave de instalação): instalador, versão, imagem, pronto
 */
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { PLANOS, uuidv7, type PlanoId } from "@caixai/core";
import type { Contexto } from "../contexto.js";
import { enviarEmSegundoPlano } from "../servicos/email.js";
import { apontarDns, Contabo, enderecoDoIp, enderecoDoSubdominio, ErroContabo, imagemMaisNova, novoToken, PREFIXO_VM, scriptInstalador, sha256, subdominioDe, userData, type OpcoesExclusivo } from "../servicos/exclusivo.js";

const DIA = 86_400_000;
/** Folga depois do vencimento antes de desligar (a Cakto tenta cobrar de novo). */
const FOLGA_DIAS = 5;
/** Instalação que passa disso sem responder vira aviso no painel. */
const INSTALACAO_LENTA_MS = 45 * 60_000;

export interface DadosCompraExclusivo {
  evento: "pago" | "recusado" | "cancelado";
  email: string;
  nome: string | null;
  telefone: string | null;
  plano: PlanoId;
  pedido: string | null;
  proximaCobranca: number | null;
}

export function registrarExclusivo({ a, rota, correio }: Contexto, o: OpcoesExclusivo | null) {
  const nomePlano = (p: string) => PLANOS.find((x) => x.id === p)?.nome ?? p;

  async function evento(servidorId: string, tipo: string, detalhe = "") {
    await a.semTenant((tx) => tx.insertInto("servidor_exclusivo_evento").values({ id: uuidv7(), servidor_id: servidorId, momento: a.agora(), tipo, detalhe: detalhe.slice(0, 300) || null }).execute());
  }
  async function mudar(id: string, campos: Record<string, unknown>) {
    await a.semTenant((tx) => tx.updateTable("servidor_exclusivo").set({ ...campos, atualizado_em: a.agora() } as never).where("id", "=", id).execute());
  }
  const contabo = () => (o?.contabo ? new Contabo(o.contabo, o.fetch ?? fetch) : null);

  /** O nome está livre? (outro servidor ativo ou reserva de outro e-mail o ocupa) */
  async function livre(sub: string, email: string | null) {
    const s = await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").select("id").where("subdominio", "=", sub).where("status", "!=", "cancelado").executeTakeFirst());
    if (s) return false;
    const r = await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo_reserva").select("email").where("subdominio", "=", sub).execute());
    return r.every((x) => x.email === email);
  }
  /** Primeiro nome livre a partir do nome da loja: loja, loja-2, loja-3... */
  async function subdominioLivre(nome: string, email: string | null): Promise<string | null> {
    const base = subdominioDe(nome);
    if (!base) return null;
    for (let i = 1; i < 50; i++) {
      const sub = i === 1 ? base : `${base.slice(0, 36)}-${i}`;
      if (await livre(sub, email)) return sub;
    }
    return null;
  }

  /** Aponta <loja>.caixai.rangeltech.net para o IP da máquina. Falhou: o endereço fica no sslip.io de reserva e o erro aparece. */
  async function dnsDo(id: string, sub: string | null, ip: string): Promise<string> {
    if (!sub || !o?.dnsChave) return enderecoDoIp(ip);
    try {
      await apontarDns(o.dnsChave, sub, ip, o.fetch ?? fetch);
      await evento(id, "dns", `${sub}.caixai.rangeltech.net -> ${ip}`);
      return enderecoDoSubdominio(sub);
    } catch (e) {
      await mudar(id, { ultimo_erro: `DNS: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) });
      return enderecoDoIp(ip);
    }
  }

  /** Webhook da Cakto: só pagamento abre pedido de máquina (criar custa dinheiro). */
  async function registrarCompra(d: DadosCompraExclusivo) {
    const agora = a.agora();
    const ja = await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").selectAll().where("email", "=", d.email).where("plano", "=", d.plano).where("status", "!=", "cancelado").orderBy("criado_em", "desc").executeTakeFirst());
    const validoAte = (d.proximaCobranca && d.proximaCobranca > agora ? d.proximaCobranca : agora + 31 * DIA) + FOLGA_DIAS * DIA;
    if (d.evento === "pago") {
      if (ja) {
        await mudar(ja.id, { cobranca: "ativa", valido_ate: validoAte, pedido: d.pedido ?? ja.pedido });
        if (ja.cobranca !== "ativa") await evento(ja.id, "pagamento", "voltou a pagar");
        return ja.id;
      }
      const id = uuidv7();
      // nome da loja escolhido no checkout (reserva); sem ele, o nome de quem comprou
      const reserva = await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo_reserva").select(["nome_loja", "subdominio"]).where("email", "=", d.email).orderBy("criado_em", "desc").executeTakeFirst());
      const subdominio = (reserva && (await livre(reserva.subdominio, d.email)) ? reserva.subdominio : null) ?? (await subdominioLivre(reserva?.nome_loja ?? d.nome ?? d.email.split("@")[0]!, d.email)) ?? `loja-${id.slice(-6)}`;
      await a.semTenant((tx) =>
        tx
          .insertInto("servidor_exclusivo")
          .values({ id, subdominio, email: d.email, nome: d.nome, telefone: d.telefone, plano: d.plano, pedido: d.pedido, status: "pago", cobranca: "ativa", contabo_id: null, nome_maquina: `${PREFIXO_VM}${id.slice(-12)}`, ip: null, endereco: null, token_hash: sha256(novoToken()), versao: null, ultimo_erro: null, valido_ate: validoAte, criado_em: agora, atualizado_em: agora, pronto_em: null, suspenso_em: null })
          .execute(),
      );
      await evento(id, "comprado", `pagamento confirmado na Cakto (${d.pedido ?? "sem pedido"}), plano ${nomePlano(d.plano)}, endereço ${subdominio}.caixai.rangeltech.net`);
      enviarEmSegundoPlano(correio, {
        para: d.email,
        loja: "Gesthor",
        assunto: "Estamos preparando o seu servidor exclusivo",
        titulo: "Pagamento recebido. O seu Gesthor está sendo instalado.",
        linhas: [`Olá${d.nome ? `, ${d.nome.split(" ")[0]}` : ""}!`, `Obrigado por assinar o Gesthor ${nomePlano(d.plano)} com servidor exclusivo. Estamos criando um servidor só da sua empresa e instalando o sistema nele.`, `O endereço do seu Gesthor vai ser ${enderecoDoSubdominio(subdominio).replace("https://", "")}. Leva em média 20 minutos; assim que terminar, mandamos outro e-mail com o link para criar o acesso.`],
      });
      return id;
    }
    if (!ja) return null;
    if (d.evento === "recusado") {
      await mudar(ja.id, { cobranca: "recusada" });
      await evento(ja.id, "pagamento", "cobrança recusada (a Cakto tenta de novo)");
    } else {
      await mudar(ja.id, { cobranca: "cancelada", valido_ate: agora });
      await evento(ja.id, "pagamento", "assinatura cancelada, reembolsada ou contestada");
    }
    return ja.id;
  }

  /** Ficou pronto (o próprio servidor avisa, ou a nuvem vê que responde): e-mail com o link de criar a empresa. */
  async function marcarPronto(id: string, versao: string | null, endereco: string | null = null) {
    let s = await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").selectAll().where("id", "=", id).executeTakeFirstOrThrow());
    // o servidor pode avisar antes de a nuvem ler o IP na Contabo: vale o endereço que ele informou (formato sslip do IP)
    if (!s.endereco && endereco) {
      const ip = /^https:\/\/(\d+)-(\d+)-(\d+)-(\d+)\.sslip\.io$/.exec(endereco)?.slice(1, 5).join(".") ?? null;
      const doSub = s.subdominio && endereco === enderecoDoSubdominio(s.subdominio);
      if (ip || doSub) {
        await mudar(id, { endereco, ...(ip ? { ip } : {}) });
        s = { ...s, endereco, ip: ip ?? s.ip };
      }
    }
    const primeira = !s.pronto_em;
    await mudar(id, { status: s.status === "suspenso" ? "suspenso" : "pronto", versao: versao ?? s.versao, ultimo_erro: null, ...(primeira ? { pronto_em: a.agora() } : {}) });
    if (!primeira) return;
    await evento(id, "pronto", `${s.endereco ?? "?"} respondendo${versao ? ` (${versao})` : ""}`);
    enviarEmSegundoPlano(correio, {
      para: s.email,
      loja: "Gesthor",
      assunto: "O seu Gesthor exclusivo está pronto",
      titulo: "Servidor pronto. Crie o acesso da sua empresa.",
      linhas: [
        `Olá${s.nome ? `, ${s.nome.split(" ")[0]}` : ""}!`,
        `O Gesthor da sua empresa já está no ar, num servidor só seu: ${s.endereco}`,
        "Clique no botão para criar a sua senha e cadastrar a empresa. Guarde esse endereço: é por ele que você e a sua equipe entram, e é nele que os computadores de caixa são ativados.",
        "Precisa de um ajuste no sistema? Fale com a gente pelo WhatsApp (62) 99967-1998.",
      ],
      botao: { texto: "Criar o acesso da empresa", url: `${s.endereco}/#/criar-empresa` },
    });
  }

  /** Chamado a cada minuto. Idempotente. */
  async function ciclo(): Promise<{ criados: number; prontos: number; suspensos: number; religados: number; erros: number }> {
    const feito = { criados: 0, prontos: 0, suspensos: 0, religados: 0, erros: 0 };
    const c = contabo();
    if (!o || !c) return feito;
    const agora = a.agora();
    const todos = await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").selectAll().where("status", "not in", ["cancelado"]).execute());
    for (const s of todos) {
      try {
        // 1) pago e ainda sem máquina: cria (só com a automação ligada e a cobrança em dia). Erro antes de existir
        //    máquina (nada foi cobrado na Contabo) tenta de novo a cada 10 min.
        const novaTentativa = s.status === "erro" && agora - s.atualizado_em > 10 * 60_000;
        if ((s.status === "pago" || novaTentativa) && !s.contabo_id) {
          if (!o.auto || s.cobranca !== "ativa") continue;
          const token = novoToken();
          const produto = o.produto[s.plano as PlanoId] ?? "V153";
          await mudar(s.id, { token_hash: sha256(token) });
          const inst = await c.criar({ nome: s.nome_maquina, produto, regiao: o.regiao, userData: userData(o.urlPublica, token), chaveSsh: o.chaveSsh });
          await mudar(s.id, { status: "criando", contabo_id: String(inst.instanceId), ultimo_erro: null });
          await evento(s.id, "criando", `máquina ${inst.instanceId} pedida na Contabo (${produto}, ${o.regiao})`);
          if (o.avisoDono)
            enviarEmSegundoPlano(correio, { para: o.avisoDono, loja: "Gesthor", assunto: `Servidor exclusivo criado: ${s.email}`, titulo: "Máquina nova na Contabo", linhas: [`Cliente: ${s.nome ?? ""} <${s.email}>`, `Plano: ${nomePlano(s.plano)}`, `Máquina: ${s.nome_maquina} (${inst.instanceId}), ${produto}, ${o.regiao}`] });
          feito.criados++;
          continue;
        }
        if (!s.contabo_id) continue;
        // 2) desligar quem parou de pagar / religar quem voltou
        const deveDesligar = s.cobranca === "cancelada" || (s.cobranca === "recusada" && (s.valido_ate ?? 0) < agora);
        if (deveDesligar && s.status !== "suspenso" && s.status !== "erro") {
          await c.acao(s.contabo_id, "shutdown");
          await mudar(s.id, { status: "suspenso", suspenso_em: agora });
          await evento(s.id, "suspenso", s.cobranca === "cancelada" ? "assinatura cancelada" : "pagamento não entrou depois da folga");
          feito.suspensos++;
          continue;
        }
        if (s.status === "suspenso" && s.cobranca === "ativa" && (s.valido_ate ?? 0) > agora) {
          await c.acao(s.contabo_id, "start");
          await mudar(s.id, { status: s.pronto_em ? "pronto" : "instalando", suspenso_em: null });
          await evento(s.id, "religado", "voltou a pagar");
          feito.religados++;
          continue;
        }
        // 3) acompanhar a criação e a instalação
        if (s.status === "criando" || s.status === "instalando") {
          const i = await c.obter(s.contabo_id);
          const ip = i.ipConfig?.v4?.ip ?? null;
          if (i.errorMessage || ["pending_payment", "error", "failed"].includes(String(i.status))) {
            await mudar(s.id, { ultimo_erro: `Contabo: ${i.status} - ${i.errorMessage ?? "sem detalhe"}`.slice(0, 300) });
            continue;
          }
          if (s.status === "criando" && i.status === "running" && ip) {
            await mudar(s.id, { status: "instalando", ip, endereco: s.endereco ?? (await dnsDo(s.id, s.subdominio, ip)) });
            await evento(s.id, "instalando", `ligada (${ip}); o instalador roda agora`);
            continue;
          }
          if (s.status === "instalando" && s.endereco) {
            const ok = await (o.fetch ?? fetch)(`${s.endereco}/v1/saude`, { signal: AbortSignal.timeout(8000) })
              .then((r) => r.ok)
              .catch(() => false);
            if (ok) {
              await marcarPronto(s.id, null);
              feito.prontos++;
            } else if (agora - s.criado_em > INSTALACAO_LENTA_MS && !s.ultimo_erro) {
              await mudar(s.id, { ultimo_erro: "A instalação passou de 45 min sem responder: ver /var/log/caixai-instalar.log na máquina." });
              await evento(s.id, "demorando", "instalação sem resposta em 45 min");
            }
          }
        }
      } catch (e) {
        feito.erros++;
        const msg = e instanceof Error ? e.message : String(e);
        await mudar(s.id, { ultimo_erro: msg.slice(0, 300), ...(s.status === "pago" && e instanceof ErroContabo ? { status: "erro" } : {}) });
        await evento(s.id, "erro", msg);
      }
    }
    return feito;
  }

  // ---------- rotas do servidor do cliente (chave de instalação) ----------
  const doToken = async (t: string | null | undefined) => {
    if (!t || !/^[0-9a-f]{64}$/i.test(t)) return null;
    return (await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").selectAll().where("token_hash", "=", sha256(t.toLowerCase())).executeTakeFirst())) ?? null;
  };
  const bearer = (h: string | undefined) => /^Bearer\s+([0-9a-f]{64})$/i.exec(h ?? "")?.[1];
  const recusa = () => new Response("chave de instalação inválida\n", { status: 401 });

  rota("GET", "/v1/exclusivo/instalador", { publica: true }, async (c) => {
    const t = c.req.query("t");
    const s = await doToken(t);
    if (!s || !o || s.status === "cancelado") return recusa();
    await evento(s.id, "instalador", "a máquina baixou o instalador");
    return new Response(scriptInstalador(o.urlPublica, t!.toLowerCase()), { headers: { "content-type": "text/x-shellscript; charset=utf-8", "cache-control": "no-store" } });
  });
  /** O instalador pergunta o endereço: a nuvem aponta o DNS da loja para o IP de quem chamou e devolve o nome. */
  rota("GET", "/v1/exclusivo/endereco", { publica: true }, async (c) => {
    const s = await doToken(bearer(c.req.header("authorization")));
    if (!s) return recusa();
    const ipChamada = (c.req.header("x-real-ip") ?? c.req.header("x-forwarded-for") ?? "").split(",")[0]!.trim();
    const ip = s.ip ?? (/^\d{1,3}(\.\d{1,3}){3}$/.test(ipChamada) ? ipChamada : null);
    if (!ip) return c.json({ host: null });
    const endereco = s.endereco?.includes(".caixai.rangeltech.net") ? s.endereco : await dnsDo(s.id, s.subdominio, ip);
    await mudar(s.id, { ip, endereco });
    // o app Shape (academia) roda na mesma máquina, em shape-<loja>.caixai.rangeltech.net
    let shape: string | null = null;
    if (s.subdominio && o?.dnsChave && endereco.includes(".caixai.rangeltech.net")) {
      const sub = `shape-${s.subdominio}`;
      shape = await apontarDns(o.dnsChave, sub, ip, o.fetch ?? fetch).then(() => `${sub}.caixai.rangeltech.net`).catch(() => null);
    }
    return c.json({ host: endereco.replace("https://", ""), shape });
  });
  /** Checkout: o nome da loja vira o endereço; diz se está livre (e sugere o próximo). */
  rota("GET", "/v1/exclusivo/subdominio", { publica: true }, async (c) => {
    const nome = (c.req.query("nome") ?? "").slice(0, 80);
    const base = subdominioDe(nome);
    if (!base) return c.json({ valido: false, mensagem: "Use pelo menos 3 letras ou números." });
    const sub = await subdominioLivre(nome, (c.req.query("email") ?? "").toLowerCase() || null);
    return c.json({ valido: !!sub, subdominio: sub, endereco: sub ? `${sub}.caixai.rangeltech.net` : null, ajustado: sub !== base });
  });
  // imagens que a máquina do cliente baixa da central (o agente de IA entrou na spec 97 §1.6)
  const NOMES_IMAGEM = ["caixai", "rt-gateway", "shapeai", "caixai-agente"] as const;
  rota("GET", "/v1/exclusivo/versao", { publica: true }, async (c) => {
    const s = await doToken(bearer(c.req.header("authorization")));
    if (!s) return recusa();
    const nome = NOMES_IMAGEM.find((x) => x === c.req.query("nome")) ?? "caixai";
    const img = imagemMaisNova(o?.artefatos ?? null, nome);
    if (!img) return c.json({ erro: "sem_imagem", mensagem: `A nuvem ainda não tem a imagem de ${nome} guardada.` }, 503);
    return c.json({ versao: img.versao, tamanho: statSync(img.arquivo).size });
  });
  rota("GET", "/v1/exclusivo/imagem", { publica: true }, async (c) => {
    const s = await doToken(bearer(c.req.header("authorization")));
    if (!s || s.status === "suspenso") return recusa();
    const nome = NOMES_IMAGEM.find((x) => x === c.req.query("nome")) ?? "caixai";
    const img = imagemMaisNova(o?.artefatos ?? null, nome);
    if (!img) return c.json({ erro: "sem_imagem" }, 503);
    await evento(s.id, "imagem", `baixando ${nome} ${img.versao}`);
    return new Response(Readable.toWeb(createReadStream(img.arquivo)) as ReadableStream, { headers: { "content-type": "application/gzip", "content-length": String(statSync(img.arquivo).size), "cache-control": "no-store" } });
  });
  /** Arquivos da pilha da máquina (compose, pilha.sh, templates do WhatsApp). Lista fechada: nada fora dela sai. */
  const ARQUIVOS_PILHA = ["compose.yml", "versoes.env", "pilha.sh", "atualizar.sh", "backup.sh", "synapse/homeserver.yaml.tmpl", "synapse/log.config", "registrations/gateway.yaml.tmpl", "registrations/whatsapp.yaml.tmpl", "bridges/whatsapp.yaml.tmpl", "postgres/init-db.sh"];
  rota("GET", "/v1/exclusivo/pilha", { publica: true }, async (c) => {
    const s = await doToken(bearer(c.req.header("authorization")));
    if (!s || s.status === "suspenso") return recusa();
    const arq = c.req.query("a") ?? "";
    if (!arq) return c.json({ arquivos: ARQUIVOS_PILHA });
    if (!ARQUIVOS_PILHA.includes(arq) || !o?.pilha) return c.body(null, 404);
    const f = join(o.pilha, arq);
    if (!existsSync(f)) return c.body(null, 404);
    return new Response(readFileSync(f), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  });
  /** Variáveis da central para a máquina (e-mail, IA da casa, proxy SP), no formato do .env. */
  rota("GET", "/v1/exclusivo/ambiente", { publica: true }, async (c) => {
    const s = await doToken(bearer(c.req.header("authorization")));
    if (!s || s.status === "suspenso") return recusa();
    const linhas = Object.entries(o?.ambiente ?? {})
      .filter(([k, v]) => /^[A-Z][A-Z0-9_]*$/.test(k) && v && !/[\r\n]/.test(v))
      .map(([k, v]) => `${k}=${v}`);
    return new Response(linhas.join("\n") + "\n", { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  });
  /** Backup diário da máquina (dump do banco e dos dados, .tar.gz). Guarda os 14 mais novos por máquina. */
  rota("POST", "/v1/exclusivo/backup", { publica: true }, async (c) => {
    const s = await doToken(bearer(c.req.header("authorization")));
    if (!s) return recusa();
    if (!o?.backups) return c.json({ erro: "sem_backup", mensagem: "A central não está guardando backups." }, 503);
    const pasta = join(o.backups, s.id);
    mkdirSync(pasta, { recursive: true });
    const nome = `${new Date(a.agora()).toISOString().replace(/[:.]/g, "-")}.tar.gz`;
    const corpo = c.req.raw.body;
    if (!corpo) return c.json({ erro: "vazio" }, 422);
    await pipeline(Readable.fromWeb(corpo as never), createWriteStream(join(pasta, nome)));
    const tamanho = statSync(join(pasta, nome)).size;
    const todos = readdirSync(pasta).filter((f) => f.endsWith(".tar.gz")).sort();
    for (const velho of todos.slice(0, Math.max(0, todos.length - 14))) rmSync(join(pasta, velho), { force: true });
    await evento(s.id, "backup", `${nome} (${Math.round(tamanho / 1024)} KB)`);
    return c.json({ ok: true, arquivo: nome, tamanho });
  });

  rota("POST", "/v1/exclusivo/pronto", { publica: true }, async (c) => {
    const s = await doToken(bearer(c.req.header("authorization")));
    if (!s) return recusa();
    const e = (await c.req.json().catch(() => ({}))) as { versao?: string; endereco?: string };
    const versao = typeof e.versao === "string" && /^v\d+\.\d+\.\d+$/.test(e.versao) ? e.versao : null;
    await marcarPronto(s.id, versao, typeof e.endereco === "string" ? e.endereco : null);
    return c.json({ ok: true });
  });

  return { registrarCompra, ciclo, marcarPronto, subdominioLivre };
}
