/**
 * Formas de pagamento da frente de caixa (spec 73 §3.2): o dono escolhe quais aparecem no caixa, a ordem (atalhos 1..9),
 * como o Pix sai (o que está configurado na tela do Pix, ou só registrar) e como o cartão é cobrado (maquininha separada
 * ou Point integrada). Cada computador de caixa pode ter a sua.
 */
import { conferirFormasCaixa, formasLigadas, NOME_FORMA, type FormasCaixa, type Forma } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CreditCard, Monitor, QrCode } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, cn } from "../ui/base";
import { Abas } from "../ui/painel";

/** Abas de Configuração > Pagamentos (spec 81 item 49): uma coisa por aba, cada uma explicando o que é. */
export const ABAS_PAGAMENTOS = [
  { caminho: "/pagamentos/formas", nome: "Formas no caixa" },
  { caminho: "/pagamentos", nome: "Pix e link de pagamento" },
  { caminho: "/pagamentos/maquininhas", nome: "Maquininhas" },
  { caminho: "/pagamentos/banco", nome: "Banco" },
  { caminho: "/pagamentos/testar", nome: "Testar" },
];

interface Resposta {
  loja: FormasCaixa;
  terminais: { id: string; nome: string; formas: FormasCaixa | null }[];
}

const AJUDA: Partial<Record<Forma, string>> = {
  dinheiro: "Com troco e conferência da gaveta no fechamento.",
  crediario: "Fiado com limite por cliente; gera as parcelas.",
  vale_refeicao: "Ticket, VR, Sodexo, Alelo: só registra (sai na nota como vale-refeição).",
  vale_alimentacao: "Só registra (sai na nota como vale-alimentação).",
  cheque: "Só registra.",
  boleto: "Para vender a prazo no caixa com boleto.",
  outro: "Qualquer outra forma (só registra).",
};

function Escolha<T extends string>({ valor, opcoes, aoMudar }: { valor: T; opcoes: { v: T; titulo: string; texto: string }[]; aoMudar: (v: T) => void }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {opcoes.map((o) => (
        <button
          key={o.v}
          type="button"
          onClick={() => aoMudar(o.v)}
          className={cn("rounded-2xl border p-4 text-left transition", valor === o.v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white hover:border-zinc-300")}
        >
          <div className="font-semibold">{o.titulo}</div>
          <div className={cn("mt-1 text-sm", valor === o.v ? "text-zinc-300" : "text-zinc-500")}>{o.texto}</div>
        </button>
      ))}
    </div>
  );
}

export function FormasCaixaTela() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["caixa-formas"], queryFn: () => api<Resposta>("GET", "/v1/caixa/formas") });
  const [alvo, setAlvo] = useState<string>("loja");
  const [rascunho, setRascunho] = useState<FormasCaixa | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const term = q.data?.terminais.find((t) => t.id === alvo) ?? null;
  const base = alvo === "loja" ? (q.data?.loja ?? null) : (term?.formas ?? q.data?.loja ?? null);
  useEffect(() => {
    setRascunho(base ? structuredClone(base) : null);
  }, [alvo, q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const salvar = useMutation({
    mutationFn: (formas: FormasCaixa | null) => api("PUT", "/v1/caixa/formas", { ...(alvo === "loja" ? {} : { terminal_id: alvo }), formas }),
    onSuccess: (_r, f) => {
      setMsg({ ok: true, t: f ? "Salvo. O caixa já usa estas formas." : "Este computador volta a seguir as formas da loja." });
      void qc.invalidateQueries({ queryKey: ["caixa-formas"] });
      void qc.invalidateQueries({ queryKey: ["caixa-atual"] });
    },
    onError: (e) => setMsg({ ok: false, t: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  if (!rascunho) return <Abas abas={ABAS_PAGAMENTOS} atual="/pagamentos/formas" />;
  const f = rascunho;
  const mover = (i: number, d: -1 | 1) => {
    const l = [...f.formas];
    const j = i + d;
    if (j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j]!, l[i]!];
    setRascunho({ ...f, formas: l });
  };
  const ligadas = formasLigadas(f);
  const problema = conferirFormasCaixa(f);
  const pixLigado = ligadas.includes("pix");
  const cartaoLigado = ligadas.includes("cartao_credito") || ligadas.includes("cartao_debito");
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Abas abas={ABAS_PAGAMENTOS} atual="/pagamentos/formas" />
      <div>
        <h1 className="text-[28px] font-bold tracking-tight">Formas de pagamento no caixa</h1>
        <p className="mt-1 text-zinc-500">O que aparece na frente de caixa, em que ordem (atalhos 1 a 9) e como o Pix e o cartão são cobrados.</p>
      </div>

      {!!q.data?.terminais.length && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Onde vale">
          {[{ id: "loja", nome: "Todos os caixas da loja" }, ...q.data.terminais.map((t) => ({ id: t.id, nome: `${t.nome}${t.formas ? " (próprio)" : ""}` }))].map((x) => (
            <button key={x.id} type="button" onClick={() => (setAlvo(x.id), setMsg(null))} className={cn("flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium", alvo === x.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}>
              {x.id !== "loja" && <Monitor className="size-4" aria-hidden />} {x.nome}
            </button>
          ))}
        </div>
      )}
      {alvo !== "loja" && !term?.formas && <Aviso tipo="info">Este computador segue as formas da loja. Mude abaixo e salve para ele ter as próprias (ex.: só ele tem a maquininha Point).</Aviso>}

      <section className="rounded-3xl border border-zinc-200 bg-white p-6">
        <h2 className="text-lg font-semibold">Formas e ordem</h2>
        <div className="mt-4 flex flex-col divide-y divide-zinc-100">
          {f.formas.map((x, i) => {
            const n = x.ligada ? ligadas.indexOf(x.forma) + 1 : null;
            return (
              <div key={x.forma} className="flex items-center gap-3 py-3">
                <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg text-sm font-bold", n ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-400")}>{n ?? "–"}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{NOME_FORMA[x.forma]}</div>
                  {AJUDA[x.forma] && <div className="text-sm text-zinc-500">{AJUDA[x.forma]}</div>}
                </div>
                <div className="flex gap-1">
                  <button type="button" aria-label={`Subir ${NOME_FORMA[x.forma]}`} onClick={() => mover(i, -1)} className="grid size-8 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100">
                    <ArrowUp className="size-4" aria-hidden />
                  </button>
                  <button type="button" aria-label={`Descer ${NOME_FORMA[x.forma]}`} onClick={() => mover(i, 1)} className="grid size-8 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100">
                    <ArrowDown className="size-4" aria-hidden />
                  </button>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={x.ligada}
                  aria-label={`${x.ligada ? "Desligar" : "Ligar"} ${NOME_FORMA[x.forma]}`}
                  onClick={() => setRascunho({ ...f, formas: f.formas.map((y) => (y.forma === x.forma ? { ...y, ligada: !y.ligada } : y)) })}
                  className={cn("relative h-7 w-12 shrink-0 rounded-full transition", x.ligada ? "bg-zinc-900" : "bg-zinc-200")}
                >
                  <span className={cn("absolute top-1 size-5 rounded-full bg-white shadow transition-all", x.ligada ? "left-6" : "left-1")} />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {pixLigado && (
        <section className="rounded-3xl border border-zinc-200 bg-white p-6">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <QrCode className="size-5" aria-hidden /> Pix no caixa
          </h2>
          <div className="mt-4">
            <Escolha
              valor={f.pix}
              aoMudar={(pix) => setRascunho({ ...f, pix })}
              opcoes={[
                { v: "configurado", titulo: "QR do Pix na tela", texto: "Sai pelo que está em Contas, Pix e banco: seu banco (baixa sozinha), Mercado Pago (baixa sozinha) ou a sua chave (o operador confirma que caiu)." },
                { v: "registrar", titulo: "Só registrar", texto: "O cliente paga no QR impresso ou na maquininha; o caixa só anota que foi Pix." },
              ]}
            />
          </div>
          {f.pix === "configurado" && (
            <a href="#/pagamentos" className="mt-3 inline-block text-sm font-medium text-zinc-900 underline-offset-4 hover:underline">
              Escolher banco, Mercado Pago ou chave do Pix
            </a>
          )}
        </section>
      )}

      {cartaoLigado && (
        <section className="rounded-3xl border border-zinc-200 bg-white p-6">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <CreditCard className="size-5" aria-hidden /> Cartão no caixa
          </h2>
          <div className="mt-4">
            <Escolha
              valor={f.cartao}
              aoMudar={(cartao) => setRascunho({ ...f, cartao })}
              opcoes={[
                { v: "maquininha", titulo: "Maquininha separada", texto: "Você passa o cartão na sua maquininha (qualquer banco) e o caixa só registra crédito ou débito." },
                { v: "point", titulo: "Maquininha integrada", texto: "Mercado Pago Point ou Smart POS (Stone, Rede, Cielo, Getnet e outras). O valor vai sozinho para a maquininha deste caixa e a venda fecha quando aprova. Sem maquininha ligada, o caixa só registra." },
              ]}
            />
          </div>
        </section>
      )}

      {(problema || msg) && <Aviso tipo={problema || !msg?.ok ? "erro" : "ok"}>{problema ?? msg?.t}</Aviso>}
      <div className="flex flex-wrap gap-2">
        <Botao tamanho="lg" disabled={!!problema} carregando={salvar.isPending} onClick={() => salvar.mutate(f)}>
          Salvar
        </Botao>
        {alvo !== "loja" && term?.formas && (
          <Botao tamanho="lg" variante="secundario" onClick={() => salvar.mutate(null)}>
            Voltar a seguir a loja
          </Botao>
        )}
      </div>
    </div>
  );
}
