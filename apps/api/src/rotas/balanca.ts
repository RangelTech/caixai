/**
 * Balança de checkout (spec 67 §6.3). O cadastro vale para a loja ou para um computador; a LEITURA só acontece no
 * Caixaí instalado (é ele que está ligado no cabo). No PDV, item vendido por peso pergunta à balança deste caixa.
 */
import { exigirTela, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";

const EntradaBalanca = z.object({
  loja_id: z.uuid().optional(),
  nome: z.string().trim().min(2).max(60),
  protocolo: z.enum(["toledo", "filizola", "urano"]).default("toledo"),
  tipo: z.enum(["serial", "rede"]).default("serial"),
  endereco: z.string().trim().min(1).max(120),
  baud: z
    .union([
      z.literal(2400),
      z.literal(4800),
      z.literal(9600),
      z.literal(19200),
    ])
    .default(9600),
  so_este_computador: z.boolean().default(true),
});

const RE_REDE = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;
const RE_COM = /^COM\d{1,3}$/i;

const SITUACAO: Record<string, string> = {
  instavel: "Peso ainda balançando. Espere parar.",
  sobrecarga: "Peso acima do limite da balança.",
  negativo: "Balança com peso negativo: tire tudo do prato e zere.",
  sem_resposta:
    "A balança não respondeu. Confira o cabo, a porta e o protocolo.",
};

function lojaDe(
  s: Sessao,
  pedida: string | undefined,
  tela: "perifericos" | "pdv",
): string {
  const l =
    pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, tela, l);
  return l;
}

export function registrarBalanca({
  a,
  rota,
  corpo,
  idDaRota,
  terminalLocal,
  perifericos,
}: Contexto) {
  const exigirLocal = () => {
    if (!perifericos)
      throw new ErroApi(
        409,
        "so_no_app",
        "A balança é lida pelo Caixaí instalado no computador do caixa.",
      );
    return perifericos;
  };
  const ler = async (b: {
    protocolo: string;
    tipo: string;
    endereco: string;
    baud: number;
  }) => {
    try {
      const r = await exigirLocal().lerBalanca(b);
      return {
        peso: r.peso,
        situacao: r.situacao,
        mensagem:
          r.situacao === "estavel"
            ? null
            : (SITUACAO[r.situacao] ?? "Leitura inválida."),
      };
    } catch (e) {
      if (e instanceof ErroApi) throw e;
      throw new ErroApi(
        422,
        "balanca",
        e instanceof Error ? e.message : "Falha ao ler a balança.",
      );
    }
  };
  /** Balança que vale para este caixa: a deste computador, senão a da loja. */
  const balancaDoCaixa = async (tx: Tx, tenantId: string, loja: string) => {
    const t = terminalLocal();
    const todas = await tx
      .selectFrom("balanca")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("loja_id", "=", loja)
      .where("ativa", "=", 1)
      .where("apagado_em", "is", null)
      .execute();
    return (
      todas.find((b) => t && b.terminal_id === t) ??
      todas.find((b) => !b.terminal_id) ??
      null
    );
  };

  rota("GET", "/v1/balancas", { tela: "perifericos" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"), "perifericos");
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx
        .selectFrom("balanca")
        .select([
          "id",
          "nome",
          "protocolo",
          "tipo",
          "endereco",
          "baud",
          "terminal_id",
        ])
        .where("tenant_id", "=", s.tenantId)
        .where("loja_id", "=", l)
        .where("apagado_em", "is", null)
        .orderBy("nome")
        .execute(),
    );
    const t = terminalLocal();
    return c.json(
      r.map((b) => ({ ...b, deste_computador: !!t && b.terminal_id === t })),
    );
  });

  async function gravar(
    s: Sessao,
    e: z.infer<typeof EntradaBalanca>,
    id: string | null,
  ) {
    const l = lojaDe(s, e.loja_id, "perifericos");
    if (e.tipo === "rede" && !RE_REDE.test(e.endereco))
      throw new ErroApi(
        422,
        "endereco",
        "Endereço de rede: IP com porta (ex.: 192.168.0.60:4001).",
      );
    if (e.tipo === "serial" && !RE_COM.test(e.endereco))
      throw new ErroApi(422, "endereco", "Porta serial: COM1, COM3...");
    const terminal = e.so_este_computador ? terminalLocal() : null;
    const novoId = id ?? uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const valores = {
        loja_id: l,
        terminal_id: terminal,
        nome: e.nome,
        protocolo: e.protocolo,
        tipo: e.tipo,
        endereco: e.tipo === "serial" ? e.endereco.toUpperCase() : e.endereco,
        baud: e.baud,
        ativa: 1,
      };
      if (id) {
        const ctl = a.controle();
        const r = await tx
          .updateTable("balanca")
          .set({
            ...valores,
            atualizado_em: ctl.atualizado_em,
            versao: ctl.versao,
            origem: ctl.origem,
            sinc: ctl.sinc,
          })
          .where("tenant_id", "=", s.tenantId)
          .where("id", "=", id)
          .where("apagado_em", "is", null)
          .executeTakeFirst();
        if (!Number(r.numUpdatedRows)) throw naoEncontrado("Balança");
      } else
        await tx
          .insertInto("balanca")
          .values({
            id: novoId,
            tenant_id: s.tenantId,
            ...valores,
            ...a.controle(),
          })
          .execute();
      await auditar(a, tx, {
        tenantId: s.tenantId,
        usuarioId: s.usuarioId,
        lojaId: l,
        tela: "perifericos",
        acao: id ? "alterar" : "criar",
        entidade: "balanca",
        entidadeId: novoId,
        depois: e,
      });
    });
    return novoId;
  }

  rota("POST", "/v1/balancas", { tela: "perifericos" }, async (c) =>
    c.json(
      {
        id: await gravar(c.get("sessao"), await corpo(c, EntradaBalanca), null),
      },
      201,
    ),
  );
  rota("PUT", "/v1/balancas/:id", { tela: "perifericos" }, async (c) =>
    c.json({
      id: await gravar(
        c.get("sessao"),
        await corpo(c, EntradaBalanca),
        idDaRota(c),
      ),
    }),
  );
  rota("DELETE", "/v1/balancas/:id", { tela: "perifericos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      const r = await tx
        .updateTable("balanca")
        .set({
          apagado_em: a.agora(),
          ativa: 0,
          atualizado_em: ctl.atualizado_em,
          versao: ctl.versao,
          origem: ctl.origem,
          sinc: ctl.sinc,
        })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", id)
        .where("apagado_em", "is", null)
        .executeTakeFirst();
      if (!Number(r.numUpdatedRows)) throw naoEncontrado("Balança");
    });
    return c.body(null, 204);
  });

  rota("POST", "/v1/balancas/:id/teste", { tela: "perifericos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const b = await a.emTenant(s.tenantId, (tx) =>
      tx
        .selectFrom("balanca")
        .selectAll()
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", id)
        .where("apagado_em", "is", null)
        .executeTakeFirst(),
    );
    if (!b) throw naoEncontrado("Balança");
    return c.json(await ler(b));
  });

  /** PDV: peso agora na balança deste caixa. */
  rota("GET", "/v1/balanca/peso", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"), "pdv");
    const b = await a.emTenant(s.tenantId, (tx) =>
      balancaDoCaixa(tx, s.tenantId, l),
    );
    if (!b)
      throw new ErroApi(
        404,
        "sem_balanca",
        "Nenhuma balança configurada para este caixa.",
      );
    return c.json({ balanca: b.nome, ...(await ler(b)) });
  });

  /** O PDV pergunta se há balança antes de mostrar o botão "Ler balança". */
  rota("GET", "/v1/balanca", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"), "pdv");
    const b = await a.emTenant(s.tenantId, (tx) =>
      balancaDoCaixa(tx, s.tenantId, l),
    );
    return c.json({
      balanca: b ? b.nome : null,
      pode_ler: !!perifericos && !!b,
    });
  });

  /** Impressoras e portas COM deste Windows, para escolher sem digitar. */
  rota(
    "GET",
    "/v1/perifericos/disponiveis",
    { tela: "perifericos" },
    async (c) => {
      if (!perifericos)
        return c.json({ impressoras: [], portas: [], instalado: false });
      const r = await perifericos
        .listar()
        .catch(() => ({ impressoras: [], portas: [] }));
      return c.json({ ...r, instalado: true });
    },
  );
}
