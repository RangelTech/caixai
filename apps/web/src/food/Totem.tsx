import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronLeft, CreditCard, Delete, QrCode, ShoppingBag, Store, Utensils, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ErroApi } from "../api";
import { cn } from "../ui/base";
import { reais } from "../ui/numeros";
import { CartaoDigitado } from "../ui/Cartao";
import { CobrancaNaTela, formaParaMaquininha, type Cobranca } from "../ui/Pix";
import { ListaCardapio, RevisaoSacola } from "./Cardapio";
import { contarItens, itensParaApi, ofertasPara, somar, totalSacola, type GrupoCardapio, type Sacola } from "./sacola";
import { CobrarNaPoint } from "../ui/Maquininha";
import { DialogoTef, useTefConfig, type TransacaoTef } from "../ui/Tef";
import { TotemConta } from "./TotemConta";

const LINHAS = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"];

/** Digita no teclado da tela (totem não tem teclado físico). */
export function teclar(atual: string, tecla: string): string {
  if (tecla === "apagar") return atual.slice(0, -1);
  if (tecla === "espaco") return atual.endsWith(" ") || !atual ? atual : `${atual} `;
  const proximo = atual.length === 0 || atual.endsWith(" ") ? tecla.toUpperCase() : tecla.toLowerCase();
  return (atual + proximo).slice(0, 20);
}

function TecladoTela({ valor, aoMudar }: { valor: string; aoMudar: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-2">
      {LINHAS.map((l) => (
        <div key={l} className="flex justify-center gap-2">
          {[...l].map((t) => (
            <button key={t} type="button" onClick={() => aoMudar(teclar(valor, t))} className="flex h-16 w-14 items-center justify-center rounded-2xl bg-white text-2xl font-semibold shadow-sm active:scale-95 active:bg-zinc-100">
              {t}
            </button>
          ))}
        </div>
      ))}
      <div className="flex justify-center gap-2">
        <button type="button" onClick={() => aoMudar(teclar(valor, "espaco"))} className="h-16 w-80 rounded-2xl bg-white text-lg font-medium shadow-sm active:scale-[.98]">
          espaço
        </button>
        <button type="button" aria-label="Apagar" onClick={() => aoMudar(teclar(valor, "apagar"))} className="flex h-16 w-28 items-center justify-center rounded-2xl bg-white shadow-sm active:scale-95">
          <Delete className="size-7" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/**
 * Totem de autoatendimento (spec 67 §21.4, spec 94 §3): toque para pedir, digite o nome, pague no Pix, no pinpad ao lado (TEF),
 * na maquininha ou no caixa, e receba a senha. No TEF: aprovou → grava o pedido → confirma; se gravar falhar, desfaz.
 */
export function Totem({ loja }: { loja: string }) {
  const cardapio = useQuery({ queryKey: ["cardapio"], queryFn: () => api<GrupoCardapio[]>("GET", "/v1/cardapio"), refetchInterval: 60_000 });
  const [etapa, setEtapa] = useState<"inicio" | "cardapio" | "revisar" | "oferta" | "nome" | "pagar" | "cobrando" | "cartao" | "tef" | "senha">("inicio");
  const tefCfg = useTefConfig();
  const temTef = !!tefCfg.data?.config?.ativo;
  const [formaTef, setFormaTef] = useState<"debito" | "credito" | "voucher">("debito");
  const [pagandoConta, setPagandoConta] = useState(false);
  // vale-refeição/alimentação só faz sentido onde se vende comida
  const ramo = useQuery({ queryKey: ["onboarding"], queryFn: () => api<{ ramo: string | null }>("GET", "/v1/onboarding"), staleTime: 300_000, retry: false });
  const aceitaVale = ["food", "mercado", null, undefined].includes(ramo.data?.ramo);
  const [meio, setMeio] = useState<"pix" | "cartao_debito" | "cartao_credito">("pix");
  const pagamentos = useQuery({ queryKey: ["pagamentos-status"], queryFn: () => api<{ modo: string; point: boolean; cartao: { public_key: string } | null }>("GET", "/v1/pagamentos/status"), staleTime: 60_000, retry: false });
  const [sacola, setSacola] = useState<Sacola>([]);
  const [nome, setNome] = useState("");
  const [viagem, setViagem] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [senha, setSenha] = useState<{ senha: number; total: number; pago?: boolean } | null>(null);
  // spec 94 §3: sem operador no totem, pagamento aprovado e não confirmado se resolve sozinho:
  // ligado a um pedido → confirma; solto (cliente cancelou na hora em que aprovou, queda de energia) → desfaz
  const resolverPendentes = async () => {
    if (!temTef) return;
    const ps = await api<{ id: string; venda_id: string | null }[]>("GET", "/v1/tef/pendentes").catch(() => []);
    for (const p of ps) await api("POST", `/v1/tef/transacoes/${p.id}/${p.venda_id ? "confirmar" : "desfazer"}`, p.venda_id ? {} : { motivo: "abortada" }).catch(() => undefined);
  };
  useEffect(() => {
    void resolverPendentes();
  }, [temTef]);
  const recomecar = () => (setSacola([]), setNome(""), setViagem(false), setErro(null), setSenha(null), setEtapa("inicio"));
  const enviar = useMutation({
    mutationFn: async (pago: { cobranca_id: string; forma: string } | { tef: TransacaoTef; forma: string } | null) => {
      if (pago && "tef" in pago) {
        try {
          const r = await api<{ senha: number; total: number; pago: boolean }>("POST", "/v1/totem/pedido", { itens: itensParaApi(sacola), nome: nome.trim(), viagem, tef: { id: pago.tef.id, forma: pago.forma } });
          await api("POST", `/v1/tef/transacoes/${pago.tef.id}/confirmar`, {}).catch(() => undefined); // fica pendente e o TEF resolve na próxima
          return r;
        } catch (e) {
          // pedido não gravou: desfaz no cartão para o cliente não pagar sem levar
          await api("POST", `/v1/tef/transacoes/${pago.tef.id}/desfazer`, { motivo: "outro" }).catch(() => undefined);
          throw e;
        }
      }
      return api<{ senha: number; total: number; pago: boolean }>("POST", "/v1/totem/pedido", { itens: itensParaApi(sacola), nome: nome.trim(), viagem, ...(pago ? { pagamento: pago } : {}) });
    },
    onSuccess: (r) => (setSenha(r), setEtapa("senha")),
    onError: (e) => (setErro(e instanceof ErroApi ? e.message : "Não deu certo. Tente de novo ou chame um atendente."), setEtapa((x) => (x === "tef" ? "pagar" : x))),
  });
  // a tela da senha volta sozinha ao início; abandono no meio do pedido também (2 min parado)
  useEffect(() => {
    // pagando: nunca recomeça sozinho (o dinheiro pode estar caindo)
    if (etapa === "inicio" || etapa === "cobrando" || etapa === "cartao" || etapa === "tef") return;
    const t = setTimeout(recomecar, etapa === "senha" ? 15_000 : 120_000);
    return () => clearTimeout(t);
  }, [etapa, sacola, nome]);
  // modo vitrine (spec 94 §3): leitor de código de barras no totem. O leitor "digita" rápido e termina com Enter.
  const [lido, setLido] = useState<string | null>(null);
  useEffect(() => {
    if (etapa !== "cardapio") return;
    let buf = "";
    let ultimo = 0;
    const tecla = (e: KeyboardEvent) => {
      const agora = Date.now();
      if (agora - ultimo > 80) buf = "";
      ultimo = agora;
      if (e.key === "Enter") {
        if (buf.length >= 4) {
          const p = (cardapio.data ?? []).flatMap((g) => g.produtos).find((x) => x.codigo === buf);
          setLido(p ? p.descricao : `Código ${buf} não encontrado`);
          if (p) setSacola((s) => somar(s, p));
        }
        buf = "";
      } else if (e.key.length === 1) buf += e.key;
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [etapa, cardapio.data]);
  useEffect(() => {
    if (!lido) return;
    const t = setTimeout(() => setLido(null), 2500);
    return () => clearTimeout(t);
  }, [lido]);
  const qtd = contarItens(sacola);

  if (pagandoConta) return <TotemConta temTef={temTef} temPix={pagamentos.data?.modo === "mercadopago"} aoSair={() => (setPagandoConta(false), void resolverPendentes())} />;

  if (etapa === "inicio") {
    const temCardapio = (cardapio.data ?? []).some((g) => g.produtos.length > 0);
    const servico = ["academia", "escola", "clinica", "beleza", "auto", "campo", "eletronicos"].includes(ramo.data?.ramo ?? "");
    if (!temCardapio || !servico)
      return (
        <div className="flex min-h-dvh w-full flex-col items-center justify-center gap-6 bg-[#111113] px-8 text-white">
          <Store className="size-16 text-zinc-500" aria-hidden />
          <div className="text-center text-5xl font-bold tracking-tight">{loja}</div>
          {temCardapio ? (
            <>
              <div className="text-2xl text-zinc-300">Faça o seu pedido aqui</div>
              <button type="button" onClick={() => setEtapa("cardapio")} className="mt-6 rounded-3xl bg-white px-12 py-6 text-3xl font-bold text-zinc-900 shadow-lg active:scale-[.98]">
                Toque para começar
              </button>
            </>
          ) : (
            <div className="text-2xl text-zinc-300">Pague a sua conta sem fila</div>
          )}
          <button type="button" data-pagar-conta onClick={() => setPagandoConta(true)} className={temCardapio ? "mt-2 text-xl font-medium text-zinc-300 underline underline-offset-8" : "mt-6 rounded-3xl bg-[#2ECF94] px-12 py-6 text-3xl font-bold text-[#0A0A0C] shadow-lg active:scale-[.98]"}>
            Pagar minha conta
          </button>
        </div>
      );
    return (
      <div className="flex min-h-dvh w-full flex-col items-center justify-center gap-6 bg-[#111113] px-8 text-white">
        <div className="text-center text-5xl font-bold tracking-tight">{loja}</div>
        <div className="mt-6 grid w-full max-w-3xl gap-5 sm:grid-cols-2">
          <button type="button" data-pagar-conta onClick={() => setPagandoConta(true)} className="rounded-3xl bg-[#2ECF94] px-8 py-10 text-3xl font-bold text-[#0A0A0C] active:scale-[.98]">
            Pagar minha conta
          </button>
          <button type="button" onClick={() => setEtapa("cardapio")} className="rounded-3xl bg-white px-8 py-10 text-3xl font-bold text-zinc-900 active:scale-[.98]">
            Comprar
          </button>
        </div>
      </div>
    );
  }

  if (etapa === "senha" && senha)
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-emerald-600 px-8 text-center text-white">
        <div className="text-3xl font-medium">Pedido feito, {nome.trim()}!</div>
        <div className="text-2xl text-emerald-100">A sua senha é</div>
        <div className="text-[160px] font-black leading-none tabular-nums">{senha.senha}</div>
        <div className="text-2xl">{senha.pago ? "Pagamento recebido. Aguarde chamar a sua senha." : `Pague ${reais(senha.total)} no caixa e aguarde chamar a sua senha.`}</div>
        <button type="button" onClick={recomecar} className="mt-8 h-16 rounded-3xl bg-white px-10 text-2xl font-semibold text-emerald-800 active:scale-[.98]">
          Novo pedido
        </button>
      </div>
    );

  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50">
      <header className="flex items-center justify-between gap-4 bg-white px-8 py-5 shadow-xs">
        <button type="button" disabled={etapa === "cobrando"} onClick={etapa === "cardapio" ? recomecar : () => setEtapa(etapa === "pagar" ? "nome" : etapa === "nome" ? "revisar" : etapa === "oferta" ? "revisar" : "cardapio")} className="flex h-14 items-center gap-2 rounded-2xl px-4 text-xl font-medium disabled:opacity-0 active:bg-zinc-100">
          <ChevronLeft className="size-7" aria-hidden /> {etapa === "cardapio" ? "Cancelar" : "Voltar"}
        </button>
        <div className="text-2xl font-bold tracking-tight">{etapa === "cardapio" ? "Escolha o que vai querer" : etapa === "revisar" ? "Confira o seu pedido" : etapa === "oferta" ? "Quase lá" : etapa === "nome" ? "Para quem é o pedido?" : "Como vai pagar?"}</div>
        <div className="w-32" />
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-8 py-6 pb-40">
        {erro && <div role="alert" className="mb-4 rounded-2xl bg-red-50 px-5 py-4 text-xl font-medium text-red-800">{erro}</div>}
        {etapa === "cardapio" && (
          <>
            {lido && (
              <div role="status" data-lido className="fixed left-1/2 top-24 z-50 -translate-x-1/2 rounded-2xl bg-[#111113] px-6 py-4 text-xl font-semibold text-white shadow-lg">
                {lido}
              </div>
            )}
            <ListaCardapio grupos={cardapio.data ?? []} sacola={sacola} aoMudar={setSacola} grande />
          </>
        )}
        {etapa === "revisar" && <RevisaoSacola sacola={sacola} aoMudar={setSacola} />}
        {etapa === "oferta" && (
          // "leva uma água?": o que o dono marcou para oferecer antes de pagar e ainda não está na sacola (spec 99 §4.1)
          <div className="mx-auto flex max-w-4xl flex-col items-center gap-8">
            <p className="text-3xl font-bold tracking-tight">Leva também?</p>
            <div className="grid w-full gap-4 sm:grid-cols-3">
              {ofertasPara(cardapio.data ?? [], sacola).map((p) => (
                <button key={p.id} type="button" onClick={() => setSacola(somar(sacola, p))} className="flex flex-col items-center gap-3 rounded-3xl border-2 border-zinc-200 bg-white p-6 text-center active:scale-[.98]">
                  {p.foto ? <img src={p.foto} alt="" className="size-32 rounded-2xl object-cover" /> : <div className="size-32 rounded-2xl bg-zinc-100" />}
                  <span className="text-xl font-semibold">{p.descricao}</span>
                  <span className="text-2xl font-bold tabular-nums">{reais(p.preco)}</span>
                  <span className="rounded-2xl bg-emerald-600 px-6 py-3 text-xl font-bold text-white">Adicionar</span>
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setEtapa("nome")} className="text-2xl font-medium text-zinc-500 underline underline-offset-8">
              Não, obrigado
            </button>
          </div>
        )}
        {etapa === "nome" && (
          <div className="flex flex-col items-center gap-6">
            <div className="flex h-20 w-full max-w-xl items-center justify-center rounded-3xl border-2 border-zinc-300 bg-white text-4xl font-bold">{nome || <span className="text-zinc-300">Seu nome</span>}</div>
            <TecladoTela valor={nome} aoMudar={setNome} />
            <div className="grid w-full max-w-xl grid-cols-2 gap-3">
              {(
                [
                  [false, "Comer aqui", Utensils],
                  [true, "Para viagem", ShoppingBag],
                ] as const
              ).map(([v, n, Icone]) => (
                <button key={n} type="button" onClick={() => setViagem(v)} className={cn("flex h-20 items-center justify-center gap-3 rounded-3xl border-2 text-2xl font-semibold", viagem === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}>
                  <Icone className="size-7" aria-hidden /> {n}
                </button>
              ))}
            </div>
          </div>
        )}
        {etapa === "pagar" && (
          <div className="mx-auto grid max-w-3xl gap-4 sm:grid-cols-2">
            {(
              [
                ["pix", "Pix", "Leia o QR no app do banco", QrCode, pagamentos.data?.modo === "mercadopago"],
                ["cartao_debito", "Débito", "Na maquininha ao lado", CreditCard, !!pagamentos.data?.point],
                ["cartao_credito", "Crédito", "Na maquininha ao lado", CreditCard, !!pagamentos.data?.point],
              ] as const
            )
              .filter((x) => x[4])
              .map(([v, n, d, Icone]) => (
                <button key={v} type="button" onClick={() => (setErro(null), setMeio(v), setEtapa("cobrando"))} className="flex h-36 flex-col items-center justify-center gap-2 rounded-3xl border-2 border-zinc-200 bg-white text-3xl font-bold shadow-sm active:scale-[.98]">
                  <Icone className="size-10" aria-hidden /> {n}
                  <span className="text-lg font-normal text-zinc-500">{d}</span>
                </button>
              ))}
            {temTef &&
              (
                [
                  ["debito", "Débito", "No pinpad ao lado"],
                  ["credito", "Crédito", "No pinpad ao lado"],
                  ["voucher", "Vale-refeição", "No pinpad ao lado"],
                ] as const
              ).filter(([v]) => v !== "voucher" || aceitaVale).map(([v, n, d]) => (
                <button key={v} type="button" data-tef={v} onClick={() => (setErro(null), setFormaTef(v), void resolverPendentes().then(() => setEtapa("tef")))} className="flex h-36 flex-col items-center justify-center gap-2 rounded-3xl border-2 border-zinc-200 bg-white text-3xl font-bold shadow-sm active:scale-[.98]">
                  <CreditCard className="size-10" aria-hidden /> {n}
                  <span className="text-lg font-normal text-zinc-500">{d}</span>
                </button>
              ))}
            {pagamentos.data?.cartao && (
              <button type="button" onClick={() => (setErro(null), setEtapa("cartao"))} className="flex h-36 flex-col items-center justify-center gap-2 rounded-3xl border-2 border-zinc-200 bg-white text-3xl font-bold shadow-sm active:scale-[.98]">
                <CreditCard className="size-10" aria-hidden /> Cartão
                <span className="text-lg font-normal text-zinc-500">Digite os dados na tela</span>
              </button>
            )}
            <button type="button" disabled={enviar.isPending} onClick={() => (setErro(null), enviar.mutate(null))} className="flex h-36 flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-zinc-300 bg-white text-3xl font-bold active:scale-[.98]">
              <Wallet className="size-10" aria-hidden /> Pagar no caixa
              <span className="text-lg font-normal text-zinc-500">Dinheiro ou outra forma</span>
            </button>
          </div>
        )}
        {etapa === "cartao" && pagamentos.data?.cartao && (
          <div className="mx-auto max-w-md rounded-3xl bg-white p-8 shadow-sm">
            <CartaoDigitado
              publicKey={pagamentos.data.cartao.public_key}
              pedido={{ valor: totalSacola(sacola), descricao: `Totem · ${nome.trim()}`.slice(0, 200), origem_tipo: "comanda", ...(formaParaMaquininha(meio) ? { forma_cartao: formaParaMaquininha(meio)! } : {}) }}
              aoVoltar={() => setEtapa("pagar")}
              aoPago={(f, id) => enviar.mutate({ cobranca_id: id, forma: f === "cartao_debito" ? "cartao_debito" : "cartao_credito" })}
            />
          </div>
        )}
        {etapa === "tef" && (
          <DialogoTef
            pedido={{ operacao: "venda", valor: totalSacola(sacola), forma: formaTef, parcelas: 1 }}
            aoAprovada={(t) => enviar.mutate({ tef: t, forma: formaTef === "debito" ? "cartao_debito" : formaTef === "credito" ? "cartao_credito" : "vale_alimentacao" })}
            aoFechar={() => void resolverPendentes().then(() => setEtapa("pagar"))}
          />
        )}
        {etapa === "cobrando" && (
          <div className="mx-auto max-w-md rounded-3xl bg-white p-8 shadow-sm">
            {meio === "pix" ? (
              <CobrancaNaTela
                pedido={{ tipo: "pix", valor: totalSacola(sacola), descricao: `Totem · ${nome.trim()}`.slice(0, 200), origem_tipo: "comanda", canal: "totem" }}
                aoVoltar={() => setEtapa("pagar")}
                aoPago={(c: Cobranca) => enviar.mutate({ cobranca_id: c.id, forma: meio })}
              />
            ) : (
              <CobrarNaPoint
                pedido={{ valor: totalSacola(sacola), descricao: `Totem · ${nome.trim()}`.slice(0, 200), origem_tipo: "comanda" }}
                aoVoltar={() => setEtapa("pagar")}
                aoPago={(c: Cobranca) => enviar.mutate({ cobranca_id: c.id, forma: meio })}
              />
            )}
          </div>
        )}
      </main>
      <footer className="fixed inset-x-0 bottom-0 border-t border-zinc-200 bg-white px-8 py-5">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-6">
          <div className="text-2xl">
            {qtd} {qtd === 1 ? "item" : "itens"} · <span className="font-bold tabular-nums">{reais(totalSacola(sacola))}</span>
          </div>
          {etapa === "cardapio" && (
            <button type="button" disabled={!qtd} onClick={() => setEtapa("revisar")} className="h-20 rounded-3xl bg-zinc-900 px-12 text-2xl font-bold text-white disabled:opacity-30 active:scale-[.98]">
              Continuar
            </button>
          )}
          {etapa === "revisar" && (
            <button type="button" disabled={!qtd} onClick={() => setEtapa(ofertasPara(cardapio.data ?? [], sacola).length ? "oferta" : "nome")} className="h-20 rounded-3xl bg-zinc-900 px-12 text-2xl font-bold text-white disabled:opacity-30 active:scale-[.98]">
              Está certo
            </button>
          )}
          {etapa === "oferta" && (
            <button type="button" onClick={() => setEtapa("nome")} className="h-20 rounded-3xl bg-zinc-900 px-12 text-2xl font-bold text-white active:scale-[.98]">
              Continuar
            </button>
          )}
          {etapa === "nome" && (
            <button type="button" disabled={!nome.trim()} onClick={() => (setErro(null), setEtapa("pagar"))} className="h-20 rounded-3xl bg-emerald-600 px-12 text-2xl font-bold text-white disabled:opacity-30 active:scale-[.98]">
              Ir para o pagamento
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
