/**
 * Totem "Pagar minha conta" (spec 94 §3): mensalidade, crediário ou OS faturada, sem fila no caixa. O totem é público:
 * CPF + 4 últimos números do celular; mostra só o primeiro nome. Paga no pinpad (TEF) ou no Pix; aprovou → baixa → confirma.
 */
import { useMutation } from "@tanstack/react-query";
import { Check, ChevronLeft, CreditCard, Delete, QrCode } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { cn } from "../ui/base";
import { reais } from "../ui/numeros";
import { CobrancaNaTela, type Cobranca } from "../ui/Pix";
import { DialogoTef, type TransacaoTef } from "../ui/Tef";

interface Conta {
  id: string;
  vencimento: string;
  parcela: number;
  parcelas: number;
  origem: string;
  valor: number;
  vencida: boolean;
}

function Teclado({ valor, max, aoMudar }: { valor: string; max: number; aoMudar: (v: string) => void }) {
  return (
    <div className="mx-auto grid w-full max-w-md grid-cols-3 gap-3">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "x"].map((t, i) =>
        t === "" ? (
          <span key={i} />
        ) : (
          <button
            key={i}
            type="button"
            aria-label={t === "x" ? "Apagar" : t}
            onClick={() => aoMudar(t === "x" ? valor.slice(0, -1) : valor.length < max ? valor + t : valor)}
            className="flex h-20 items-center justify-center rounded-3xl bg-white text-4xl font-semibold shadow-sm active:scale-95 active:bg-zinc-100"
          >
            {t === "x" ? <Delete className="size-8" aria-hidden /> : t}
          </button>
        ),
      )}
    </div>
  );
}

const cpfVisivel = (d: string) => d.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})\.(\d{3})(\d)/, "$1.$2.$3").replace(/(\d{3})\.(\d{3})\.(\d{3})(\d)/, "$1.$2.$3-$4");
const dataBr = (d: string) => d.split("-").reverse().join("/");
const nomeOrigem = (o: string) => (o === "escola" || o === "mensalidade" ? "Mensalidade" : o === "os" || o === "ordem_servico" ? "Ordem de serviço" : o === "venda" ? "Compra no crediário" : "Conta");

export function TotemConta({ temTef, temPix, aoSair }: { temTef: boolean; temPix: boolean; aoSair: () => void }) {
  const [etapa, setEtapa] = useState<"cpf" | "celular" | "contas" | "pagar" | "tef" | "pix" | "feito">("cpf");
  const [cpf, setCpf] = useState("");
  const [final, setFinal] = useState("");
  const [nome, setNome] = useState("");
  const [contas, setContas] = useState<Conta[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [forma, setForma] = useState<"debito" | "credito">("debito");
  const [erro, setErro] = useState<string | null>(null);
  // pagamento aprovado e não confirmado (cliente cancelou na hora em que aprovou): ligado → confirma; solto → desfaz
  const resolverPendentes = async () => {
    const ps = await api<{ id: string; venda_id: string | null }[]>("GET", "/v1/tef/pendentes").catch(() => []);
    for (const p of ps) await api("POST", `/v1/tef/transacoes/${p.id}/${p.venda_id ? "confirmar" : "desfazer"}`, p.venda_id ? {} : { motivo: "abortada" }).catch(() => undefined);
  };
  const total = contas.filter((c) => sel.has(c.id)).reduce((x, c) => x + c.valor, 0);
  const id = { cpf, final_celular: final };

  const buscar = useMutation({
    mutationFn: () => api<{ primeiro_nome: string; contas: Conta[] }>("POST", "/v1/totem/contas", id),
    onSuccess: (r) => {
      setNome(r.primeiro_nome);
      setContas(r.contas);
      // já marca as vencidas e a próxima a vencer
      const proxima = r.contas.find((c) => !c.vencida);
      setSel(new Set(r.contas.filter((c) => c.vencida || c.id === proxima?.id).map((c) => c.id)));
      setErro(null);
      setEtapa("contas");
    },
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não deu certo. Tente de novo ou fale com o atendente."),
  });
  const pagar = useMutation({
    mutationFn: async (p: { tef: TransacaoTef } | { pix: Cobranca }) => {
      if ("tef" in p) {
        try {
          const r = await api("POST", "/v1/totem/contas/pagar", { ...id, titulos: [...sel], tef: { id: p.tef.id, forma: forma === "debito" ? "cartao_debito" : "cartao_credito" } });
          await api("POST", `/v1/tef/transacoes/${p.tef.id}/confirmar`, {}).catch(() => undefined);
          return r;
        } catch (e) {
          await api("POST", `/v1/tef/transacoes/${p.tef.id}/desfazer`, { motivo: "outro" }).catch(() => undefined);
          throw e;
        }
      }
      return api("POST", "/v1/totem/contas/pagar", { ...id, titulos: [...sel], pix: { cobranca_id: p.pix.id } });
    },
    onSuccess: () => setEtapa("feito"),
    onError: (e) => (setErro(e instanceof ErroApi ? e.message : "Não deu certo. Fale com o atendente."), setEtapa("pagar")),
  });

  const voltar = () => (setErro(null), etapa === "cpf" ? aoSair() : setEtapa(etapa === "celular" ? "cpf" : etapa === "contas" ? "celular" : etapa === "pagar" ? "contas" : "pagar"));

  if (etapa === "feito")
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-[#111113] px-8 text-center text-white" data-conta-paga>
        <span className="grid size-24 place-items-center rounded-full bg-[#2ECF94] text-[#0A0A0C]">
          <Check className="size-12" aria-hidden />
        </span>
        <div className="text-4xl font-bold">Pago, {nome}!</div>
        <div className="text-2xl text-zinc-300">{reais(total)} recebido. A baixa já está no sistema.</div>
        <button type="button" onClick={aoSair} className="mt-8 h-16 rounded-3xl bg-white px-10 text-2xl font-semibold text-zinc-900 active:scale-[.98]">
          Concluir
        </button>
      </div>
    );

  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50">
      <header className="flex items-center justify-between border-b border-zinc-200 bg-white px-8 py-4">
        <button type="button" onClick={voltar} className="flex h-14 items-center gap-2 rounded-2xl px-4 text-xl font-medium active:bg-zinc-100">
          <ChevronLeft className="size-6" aria-hidden /> Voltar
        </button>
        <div className="text-2xl font-bold tracking-tight">Pagar minha conta</div>
        <span className="w-28" />
      </header>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center gap-6 px-8 py-8 pb-32">
        {erro && <p className="w-full rounded-2xl bg-red-50 px-5 py-4 text-center text-lg text-red-800">{erro}</p>}
        {etapa === "cpf" && (
          <>
            <p className="text-3xl font-bold">Digite o seu CPF</p>
            <div className="flex h-20 w-full max-w-md items-center justify-center rounded-3xl border-2 border-zinc-300 bg-white text-4xl font-bold tabular-nums" data-cpf>
              {cpfVisivel(cpf) || <span className="text-zinc-300">000.000.000-00</span>}
            </div>
            <Teclado valor={cpf} max={11} aoMudar={setCpf} />
            <button type="button" disabled={cpf.length !== 11} onClick={() => setEtapa("celular")} className="h-20 w-full max-w-md rounded-3xl bg-[#111113] text-2xl font-bold text-white disabled:opacity-30">
              Continuar
            </button>
          </>
        )}
        {etapa === "celular" && (
          <>
            <p className="text-center text-3xl font-bold">Os 4 últimos números do seu celular</p>
            <p className="-mt-3 text-lg text-zinc-500">É para ninguém ver a conta de outra pessoa.</p>
            <div className="flex h-20 w-full max-w-xs items-center justify-center rounded-3xl border-2 border-zinc-300 bg-white text-4xl font-bold tracking-[0.4em] tabular-nums">{final.padEnd(4, "·")}</div>
            <Teclado valor={final} max={4} aoMudar={setFinal} />
            <button type="button" disabled={final.length !== 4 || buscar.isPending} onClick={() => buscar.mutate()} className="h-20 w-full max-w-md rounded-3xl bg-[#111113] text-2xl font-bold text-white disabled:opacity-30">
              {buscar.isPending ? "Procurando…" : "Ver minhas contas"}
            </button>
          </>
        )}
        {etapa === "contas" && (
          <>
            <p className="text-3xl font-bold">Olá, {nome}</p>
            {contas.length === 0 ? (
              <p className="text-2xl text-zinc-600">Você não tem contas em aberto. Tudo certo!</p>
            ) : (
              <div className="flex w-full flex-col gap-3" data-contas>
                {contas.map((c) => {
                  const on = sel.has(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={on}
                      data-conta={c.id}
                      onClick={() => setSel((s) => { const n = new Set(s); on ? n.delete(c.id) : n.add(c.id); return n; })}
                      className={cn("flex items-center gap-5 rounded-3xl border-2 bg-white p-5 text-left transition", on ? "border-[#111113]" : "border-zinc-200")}
                    >
                      <span className={cn("grid size-10 shrink-0 place-items-center rounded-full border-2", on ? "border-[#111113] bg-[#111113] text-white" : "border-zinc-300")}>{on && <Check className="size-5" aria-hidden />}</span>
                      <span className="flex-1">
                        <span className="block text-xl font-semibold">
                          {nomeOrigem(c.origem)} {c.parcelas > 1 ? `· ${c.parcela}/${c.parcelas}` : ""}
                        </span>
                        <span className={cn("block text-lg", c.vencida ? "font-semibold text-red-700" : "text-zinc-500")}>{c.vencida ? `Venceu em ${dataBr(c.vencimento)}` : `Vence em ${dataBr(c.vencimento)}`}</span>
                      </span>
                      <span className="text-2xl font-bold tabular-nums">{reais(c.valor)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
        {etapa === "pagar" && (
          <>
            <p className="text-3xl font-bold">Como vai pagar {reais(total)}?</p>
            <div className="grid w-full gap-4 sm:grid-cols-2">
              {temTef &&
                (
                  [
                    ["debito", "Débito"],
                    ["credito", "Crédito"],
                  ] as const
                ).map(([v, n]) => (
                  <button key={v} type="button" data-tef={v} onClick={() => (setErro(null), setForma(v), void resolverPendentes().then(() => setEtapa("tef")))} className="flex h-36 flex-col items-center justify-center gap-2 rounded-3xl border-2 border-zinc-200 bg-white text-3xl font-bold shadow-sm active:scale-[.98]">
                    <CreditCard className="size-10" aria-hidden /> {n}
                    <span className="text-lg font-normal text-zinc-500">No pinpad ao lado</span>
                  </button>
                ))}
              {temPix && (
                <button type="button" onClick={() => (setErro(null), setEtapa("pix"))} className="flex h-36 flex-col items-center justify-center gap-2 rounded-3xl border-2 border-zinc-200 bg-white text-3xl font-bold shadow-sm active:scale-[.98]">
                  <QrCode className="size-10" aria-hidden /> Pix
                  <span className="text-lg font-normal text-zinc-500">Leia o QR no app do banco</span>
                </button>
              )}
            </div>
            {!temTef && !temPix && <p className="text-xl text-zinc-600">Este totem ainda não recebe pagamentos. Fale com o atendente.</p>}
          </>
        )}
        {etapa === "pix" && (
          <div className="w-full max-w-md rounded-3xl bg-white p-8 shadow-sm">
            <CobrancaNaTela pedido={{ tipo: "pix", valor: total, descricao: `Totem · conta de ${nome}`.slice(0, 200), origem_tipo: "titulo", canal: "totem" }} aoVoltar={() => setEtapa("pagar")} aoPago={(c: Cobranca) => pagar.mutate({ pix: c })} />
          </div>
        )}
        {etapa === "tef" && <DialogoTef pedido={{ operacao: "venda", valor: total, forma, parcelas: 1 }} aoAprovada={(t) => pagar.mutate({ tef: t })} aoFechar={() => setEtapa("pagar")} />}
      </main>
      {etapa === "contas" && contas.length > 0 && (
        <footer className="fixed inset-x-0 bottom-0 border-t border-zinc-200 bg-white px-8 py-5">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-6">
            <div className="text-2xl">
              {sel.size} {sel.size === 1 ? "conta" : "contas"} · <span className="font-bold tabular-nums">{reais(total)}</span>
            </div>
            <button type="button" disabled={!sel.size} onClick={() => setEtapa("pagar")} className="h-20 rounded-3xl bg-[#111113] px-12 text-2xl font-bold text-white disabled:opacity-30">
              Pagar
            </button>
          </div>
        </footer>
      )}
    </div>
  );
}
