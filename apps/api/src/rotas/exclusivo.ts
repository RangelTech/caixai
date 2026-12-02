/**
 * Servidor exclusivo (spec 74): compra na Cakto -> máquina na Contabo -> instalação -> link para o cliente.
 *   registrarCompra  (webhook da Cakto): pagamento abre o pedido; recusa/cancelamento mudam a cobrança
 *   ciclo            (a cada minuto): cria a máquina paga, acompanha a instalação, desliga quem parou de pagar e religa quem voltou
 *   rotas do servidor do cliente (chave de instalação): instalador, versão, imagem, pronto
 */
import { createReadStream, statSync } from "node:fs";
import { Readable } from "node:stream";
import { PLANOS, uuidv7, type PlanoId } from "@caixai/core";
import type { Contexto } from "../contexto.js";
import { enviarEmSegundoPlano } from "../servicos/email.js";
import { Contabo, ErroContabo, enderecoDoIp, imagemMaisNova, novoToken, PREFIXO_VM, scriptInstalador, sha256, userData, type OpcoesExclusivo } from "../servicos/exclusivo.js";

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
      await a.semTenant((tx) =>
        tx
          .insertInto("servidor_exclusivo")
          .values({ id, email: d.email, nome: d.nome, telefone: d.telefone, plano: d.plano, pedido: d.pedido, status: "pago", cobranca: "ativa", contabo_id: null, nome_maquina: `${PREFIXO_VM}${id.slice(-12)}`, ip: null, endereco: null, token_hash: sha256(novoToken()), versao: null, ultimo_erro: null, valido_ate: validoAte, criado_em: agora, atualizado_em: agora, pronto_em: null, suspenso_em: null })
          .execute(),
      );
      await evento(id, "comprado", `pagamento confirmado na Cakto (${d.pedido ?? "sem pedido"}), plano ${nomePlano(d.plano)}`);
      enviarEmSegundoPlano(correio, {
        para: d.email,
        loja: "Caixaí",
        assunto: "Estamos preparando o seu servidor exclusivo",
        titulo: "Pagamento recebido. O seu Caixaí está sendo instalado.",
        linhas: [`Olá${d.nome ? `, ${d.nome.split(" ")[0]}` : ""}!`, `Obrigado por assinar o Caixaí ${nomePlano(d.plano)} com servidor exclusivo. Estamos criando um servidor só da sua empresa e instalando o sistema nele.`, "Leva em média 20 minutos. Assim que terminar, mandamos outro e-mail com o endereço do seu Caixaí e o link para criar o acesso."],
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
      if (ip) {
        await mudar(id, { endereco, ip });
        s = { ...s, endereco, ip };
      }
    }
    const primeira = !s.pronto_em;
    await mudar(id, { status: s.status === "suspenso" ? "suspenso" : "pronto", versao: versao ?? s.versao, ultimo_erro: null, ...(primeira ? { pronto_em: a.agora() } : {}) });
    if (!primeira) return;
    await evento(id, "pronto", `${s.endereco ?? "?"} respondendo${versao ? ` (${versao})` : ""}`);
    enviarEmSegundoPlano(correio, {
      para: s.email,
      loja: "Caixaí",
      assunto: "O seu Caixaí exclusivo está pronto",
      titulo: "Servidor pronto. Crie o acesso da sua empresa.",
      linhas: [
        `Olá${s.nome ? `, ${s.nome.split(" ")[0]}` : ""}!`,
        `O Caixaí da sua empresa já está no ar, num servidor só seu: ${s.endereco}`,
        "Clique no botão para criar a sua senha e cadastrar a empresa. Guarde esse endereço: é por ele que você e a sua equipe entram, e é nele que os computadores de caixa são ativados.",
        "Precisa de um ajuste no sistema? Fale com a gente pelo WhatsApp (62) 9967-1998.",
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
            enviarEmSegundoPlano(correio, { para: o.avisoDono, loja: "Caixaí", assunto: `Servidor exclusivo criado: ${s.email}`, titulo: "Máquina nova na Contabo", linhas: [`Cliente: ${s.nome ?? ""} <${s.email}>`, `Plano: ${nomePlano(s.plano)}`, `Máquina: ${s.nome_maquina} (${inst.instanceId}), ${produto}, ${o.regiao}`] });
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
            await mudar(s.id, { status: "instalando", ip, endereco: enderecoDoIp(ip) });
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
  rota("GET", "/v1/exclusivo/versao", { publica: true }, async (c) => {
    const s = await doToken(bearer(c.req.header("authorization")));
    if (!s) return recusa();
    const img = imagemMaisNova(o?.artefatos ?? null);
    if (!img) return c.json({ erro: "sem_imagem", mensagem: "A nuvem ainda não tem a imagem do Caixaí guardada." }, 503);
    return c.json({ versao: img.versao, tamanho: statSync(img.arquivo).size });
  });
  rota("GET", "/v1/exclusivo/imagem", { publica: true }, async (c) => {
    const s = await doToken(bearer(c.req.header("authorization")));
    if (!s || s.status === "suspenso") return recusa();
    const img = imagemMaisNova(o?.artefatos ?? null);
    if (!img) return c.json({ erro: "sem_imagem" }, 503);
    await evento(s.id, "imagem", `baixando ${img.versao}`);
    return new Response(Readable.toWeb(createReadStream(img.arquivo)) as ReadableStream, { headers: { "content-type": "application/gzip", "content-length": String(statSync(img.arquivo).size), "cache-control": "no-store" } });
  });
  rota("POST", "/v1/exclusivo/pronto", { publica: true }, async (c) => {
    const s = await doToken(bearer(c.req.header("authorization")));
    if (!s) return recusa();
    const e = (await c.req.json().catch(() => ({}))) as { versao?: string; endereco?: string };
    const versao = typeof e.versao === "string" && /^v\d+\.\d+\.\d+$/.test(e.versao) ? e.versao : null;
    await marcarPronto(s.id, versao, typeof e.endereco === "string" ? e.endereco : null);
    return c.json({ ok: true });
  });

  return { registrarCompra, ciclo, marcarPronto };
}
