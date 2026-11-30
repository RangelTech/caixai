/**
 * "Como você recebe Pix" (spec 72 §9.1): a chave Pix da loja (Pix pela chave, confirmado à mão) e, para cada canal,
 * o modo principal e o de reserva. Pix pela chave fica desabilitado no autoatendimento, com o motivo.
 */
import { NOME_MODO_PIX, type CanalPix, type ModoPix } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, cn } from "../ui/base";

interface CanalApi {
  id: CanalPix;
  nome: string;
  operador: boolean;
  ajuda: string;
  permitidos: ModoPix[];
  escolha: { principal?: ModoPix | null; reserva?: ModoPix | null } | null;
  em_uso: ModoPix | null;
}
interface PixCfg {
  chave: string | null;
  chave_tipo: string | null;
  nome_recebedor: string | null;
  cidade: string | null;
  disponivel: Record<ModoPix, boolean>;
  canais: CanalApi[];
}

const NOME_TIPO: Record<string, string> = { cnpj: "CNPJ", cpf: "CPF", email: "E-mail", telefone: "Celular", aleatoria: "Chave aleatória" };

export function ComoRecebePix({ loja, dono }: { loja: string; dono: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["pix-config", loja], queryFn: () => api<PixCfg>("GET", `/v1/pix/config?loja=${loja}`) });
  const [chave, setChave] = useState("");
  const [nome, setNome] = useState("");
  const [cidade, setCidade] = useState("");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  useEffect(() => {
    if (q.data) {
      setChave(q.data.chave ?? "");
      setNome(q.data.nome_recebedor ?? "");
      setCidade(q.data.cidade ?? "");
    }
  }, [q.data]);
  const salvar = useMutation({
    mutationFn: (corpo: Record<string, unknown>) => api("PUT", "/v1/pix/config", { loja, ...corpo }),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Salvo." }), void qc.invalidateQueries({ queryKey: ["pix-config", loja] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  const d = q.data;
  if (!d) return null;
  const opcoes = (c: CanalApi) => (["banco", "mercadopago", "chave"] as const).map((m) => ({ m, ok: c.permitidos.includes(m), disp: d.disponivel[m] }));
  const mudar = (c: CanalApi, qual: "principal" | "reserva", valor: string) => {
    setMsg(null);
    salvar.mutate({ canais: { [c.id]: { ...(c.escolha ?? {}), [qual]: valor || null } } });
  };
  return (
    <Cartao className="flex flex-col gap-5 p-6">
      <div>
        <p className="font-semibold">Como você recebe Pix</p>
        <p className="text-sm text-zinc-500">Escolha, para cada lugar do sistema, por onde o Pix sai. Se o principal falhar, entra o de reserva.</p>
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-4">
        <div className="flex items-center gap-2 text-[15px] font-medium">
          <KeyRound className="size-4 text-zinc-400" aria-hidden /> Minha chave Pix
        </div>
        <p className="text-sm text-zinc-500">
          Sem taxa nenhuma: o QR sai com a sua chave e o dinheiro cai direto na sua conta. O sistema <b>não confirma sozinho</b>: o operador confere no app do banco e toca em "Recebi o Pix".
        </p>
        <div className="grid gap-3 sm:grid-cols-3 [&>*]:min-w-0">
          <Campo rotulo="Chave Pix" placeholder="CNPJ, CPF, e-mail, celular ou aleatória" value={chave} onChange={(e) => setChave(e.target.value)} disabled={!dono} />
          <Campo rotulo="Nome que aparece para o cliente" placeholder="Nome da loja" value={nome} onChange={(e) => setNome(e.target.value)} disabled={!dono} />
          <Campo rotulo="Cidade" placeholder="Goiânia" value={cidade} onChange={(e) => setCidade(e.target.value)} disabled={!dono} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {dono && (
            <Botao variante="secundario" carregando={salvar.isPending} onClick={() => (setMsg(null), salvar.mutate({ chave: chave.trim() || null, nome_recebedor: nome.trim() || null, cidade: cidade.trim() || null }))}>
              Salvar chave
            </Botao>
          )}
          {d.chave && <span className="text-sm text-zinc-500">Chave atual: {NOME_TIPO[d.chave_tipo ?? ""] ?? "chave"} {d.chave}</span>}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="text-left text-zinc-500">
              <th className="py-2 pr-3 font-medium">Onde</th>
              <th className="py-2 pr-3 font-medium">Principal</th>
              <th className="py-2 pr-3 font-medium">Se falhar</th>
              <th className="py-2 font-medium">Em uso agora</th>
            </tr>
          </thead>
          <tbody>
            {d.canais.map((c) => (
              <tr key={c.id} className="border-t border-zinc-100 align-top" data-canal={c.id}>
                <td className="py-3 pr-3">
                  <div className="font-medium">{c.nome}</div>
                  <div className="text-xs text-zinc-500">{c.ajuda}</div>
                  {!c.operador && (
                    <div className="mt-1 flex items-center gap-1 text-xs text-amber-700">
                      <ShieldAlert className="size-3.5" aria-hidden /> Autoatendimento: sem Pix pela chave (não há quem confira)
                    </div>
                  )}
                </td>
                {(["principal", "reserva"] as const).map((qual) => (
                  <td key={qual} className="py-3 pr-3">
                    <select
                      aria-label={`${c.nome}: ${qual === "principal" ? "principal" : "se falhar"}`}
                      className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-2 text-sm disabled:bg-zinc-50"
                      value={c.escolha?.[qual] ?? ""}
                      disabled={!dono || salvar.isPending}
                      onChange={(e) => mudar(c, qual, e.target.value)}
                    >
                      <option value="">Automático</option>
                      {opcoes(c).map((o) => (
                        <option key={o.m} value={o.m} disabled={!o.ok}>
                          {NOME_MODO_PIX[o.m]}
                          {!o.ok ? " (não permitido aqui)" : !o.disp ? " (não conectado)" : ""}
                        </option>
                      ))}
                    </select>
                  </td>
                ))}
                <td className={cn("py-3 text-sm", c.em_uso ? "text-zinc-900" : "text-zinc-400")}>{c.em_uso ? NOME_MODO_PIX[c.em_uso] : c.operador ? "Modo de treino" : "Sem Pix"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-zinc-500">"Meu banco" fica disponível ao conectar a conta do seu banco (em breve nesta tela).</p>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
    </Cartao>
  );
}
