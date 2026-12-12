/**
 * Central do iFood para os servidores exclusivos (spec 88 §8.4, spec 97 §1.3). O exclusivo nunca recebe a chave do app
 * iFood: pede aqui, com a chave de instalação dele, e só enxerga as lojas do iFood que reservou e os pedidos delas.
 */
import { uuidv7 } from "@caixai/core";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi } from "../erros.js";
import type { ClienteIfood } from "../servicos/ifood.js";
import { METODOS_REPASSE } from "../servicos/ifoodRepasse.js";
import { sha256 } from "../servicos/exclusivo.js";

export function registrarRepasseIfood({ a, rota }: Contexto, cliente: ClienteIfood | null) {
  // de quem é cada pedido/evento que a central já entregou (o iFood não diz a loja na ação; a 1ª consulta descobre)
  const pedidoDoServidor = new Map<string, string>();
  const eventoDoServidor = new Map<string, string>();

  const servidorDaChave = async (h: string | undefined) => {
    const t = /^Bearer\s+([0-9a-f]{64})$/i.exec(h ?? "")?.[1];
    if (!t) return null;
    return (await a.semTenant((tx) => tx.selectFrom("servidor_exclusivo").select(["id", "status"]).where("token_hash", "=", sha256(t.toLowerCase())).executeTakeFirst())) ?? null;
  };
  const donoDaLoja = async (merchant: string) => (await a.semTenant((tx) => tx.selectFrom("ifood_repasse").select("servidor_id").where("merchant_id", "=", merchant).executeTakeFirst()))?.servidor_id ?? null;
  const lojasDo = async (sid: string) => new Set((await a.semTenant((tx) => tx.selectFrom("ifood_repasse").select("merchant_id").where("servidor_id", "=", sid).execute())).map((x) => x.merchant_id));
  const outraLoja = () => new ErroApi(403, "ifood_outra_loja", "Esta loja do iFood não é deste servidor.");
  const exigirLoja = async (sid: string, merchant: unknown) => {
    if (typeof merchant !== "string" || (await donoDaLoja(merchant)) !== sid) throw outraLoja();
    return merchant;
  };
  const exigirPedido = async (cl: ClienteIfood, sid: string, orderId: unknown) => {
    if (typeof orderId !== "string" || !orderId) throw outraLoja();
    let dono = pedidoDoServidor.get(orderId);
    if (!dono) {
      const p = await cl.pedido(orderId);
      dono = p?.merchant?.id ? ((await donoDaLoja(p.merchant.id)) ?? undefined) : undefined;
      if (dono) pedidoDoServidor.set(orderId, dono);
    }
    if (dono !== sid) throw outraLoja();
    return orderId;
  };

  rota("POST", "/v1/exclusivo/ifood", { publica: true }, async (c) => {
    const srv = await servidorDaChave(c.req.header("authorization"));
    if (!srv || srv.status === "suspenso") throw new ErroApi(401, "chave_invalida", "Chave de instalação inválida.");
    if (!cliente) throw new ErroApi(503, "ifood_desligado", "A integração com o iFood não está ligada na central.");
    const cl = cliente;
    const e = z.object({ metodo: z.enum(METODOS_REPASSE), args: z.array(z.unknown()).max(6).default([]) }).safeParse(await c.req.json().catch(() => null));
    if (!e.success) throw new ErroApi(400, "pedido_invalido", "Pedido de repasse inválido.");
    const { metodo, args } = e.data;
    const sid = srv.id;
    const valor = async (): Promise<unknown> => {
      switch (metodo) {
        case "polling": {
          const minhas = await lojasDo(sid);
          const pedidas = (Array.isArray(args[0]) ? (args[0] as unknown[]) : []).filter((m): m is string => typeof m === "string" && minhas.has(m));
          if (!pedidas.length) return [];
          // filtra de novo pela loja: evento de loja de outro servidor nunca sai daqui
          const ev = (await cl.polling(pedidas)).filter((x) => minhas.has(x.merchantId));
          for (const x of ev) {
            eventoDoServidor.set(x.id, sid);
            pedidoDoServidor.set(x.orderId, sid);
          }
          return ev;
        }
        case "ack": {
          // só confirma evento entregue a este servidor (confirmar o de outro faria o outro perder o evento)
          const ids = (Array.isArray(args[0]) ? (args[0] as unknown[]) : []).filter((x): x is string => typeof x === "string" && eventoDoServidor.get(x) === sid);
          if (ids.length) await cl.ack(ids);
          for (const id of ids) eventoDoServidor.delete(id);
          return null;
        }
        case "pedido":
          return cl.pedido(await exigirPedido(cl, sid, args[0]));
        case "acao":
          return cl.acao(await exigirPedido(cl, sid, args[0]), z.enum(["confirm", "startPreparation", "readyToPickup", "dispatch"]).parse(args[1]));
        case "motivosCancelamento":
          return cl.motivosCancelamento(await exigirPedido(cl, sid, args[0]));
        case "cancelar":
          return cl.cancelar(await exigirPedido(cl, sid, args[0]), String(args[1] ?? ""), String(args[2] ?? ""));
        case "lojas": {
          // só as livres e as deste servidor (nome de loja de outro cliente não vaza)
          const usadas = new Set([
            ...(await a.semTenant((tx) => tx.selectFrom("ifood_merchant_indice").select("merchant_id").execute())).map((x) => x.merchant_id),
            ...(await a.semTenant((tx) => tx.selectFrom("ifood_repasse").select("merchant_id").where("servidor_id", "!=", sid).execute())).map((x) => x.merchant_id),
          ]);
          return (await cl.lojas()).filter((l) => !usadas.has(l.id));
        }
        case "statusLoja":
          return cl.statusLoja(await exigirLoja(sid, args[0]));
        case "catalogos":
          return cl.catalogos(await exigirLoja(sid, args[0]));
        case "categorias":
          return cl.categorias(await exigirLoja(sid, args[0]), String(args[1] ?? ""));
        case "criarCategoria":
          return cl.criarCategoria(await exigirLoja(sid, args[0]), String(args[1] ?? ""), String(args[2] ?? ""));
        case "gravarItem":
          return cl.gravarItem(await exigirLoja(sid, args[0]), args[1] as never);
        case "statusItem":
          return cl.statusItem(await exigirLoja(sid, args[0]), String(args[1] ?? ""), args[2] === true);
        case "reservar": {
          const m = z.string().trim().min(8).max(80).parse(args[0]);
          const naCentral = await a.semTenant((tx) => tx.selectFrom("ifood_merchant_indice").select("id").where("merchant_id", "=", m).executeTakeFirst());
          const dono = await donoDaLoja(m);
          if (naCentral || (dono && dono !== sid)) throw new ErroApi(409, "merchant_em_uso", "Esta loja do iFood já está ligada a outra loja do Gesthor.");
          if (!dono) await a.semTenant((tx) => tx.insertInto("ifood_repasse").values({ id: uuidv7(), merchant_id: m, servidor_id: sid, criado_em: a.agora() }).execute());
          return null;
        }
      }
    };
    return c.json({ valor: (await valor()) ?? null });
  });
}
