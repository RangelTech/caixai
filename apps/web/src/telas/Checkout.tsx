/**
 * Checkout transparente (pedido do Lucas 01/12): assina o plano aqui mesmo, com Pix ou cartão, pela API da Cakto.
 * O cartão vira token no navegador pelo SDK da Cakto: número e CVV nunca passam pelo Gesthor.
 */
import { Check, Cloud, CreditCard, Lock, QrCode, Server, ShieldCheck, Store } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { BASE } from "../api";
import { cn } from "../ui/base";

interface CaktoSdk {
  initAntifraud: () => void;
  createToken: (d: { holderName: string; cardNumber: string; cvv: string; expMonth: string; expYear: string }) => Promise<{ cardToken?: string; token?: string }>;
  completeAntifraudProfile: () => Promise<void>;
  getAntifraudReference: () => string;
}
declare global {
  interface Window {
    Cakto?: { CaktoSDK: new (o: { client_id: string }) => CaktoSdk };
  }
}

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const reaisCurto = (c: number) => (c % 100 === 0 ? `R$ ${(c / 100).toLocaleString("pt-BR")}` : reais(c));
const dig = (s: string) => s.replace(/\D/g, "");
const LARANJA = "bg-[#2ECF94] text-[#0A0A0C] hover:bg-[#3BE0A3]";
const ITENS_EXCLUSIVO = ["Servidor só da sua empresa, criado na hora", "Ajustes no sistema em até 7 dias*", "Acesso ao seu banco de dados e à API", "Backup todo dia"];
const ITENS = ["Todas as funções, sem módulo extra", "Nota fiscal (NFC-e, NF-e e NFS-e) sem custo por nota", "Pix direto no seu banco e Pix pela chave, sem taxa", "IA que faz por você, sem limite", "Implantação com especialista pelo WhatsApp", "Cancela quando quiser"];

function fingerprint() {
  try {
    const f = localStorage.getItem("caixai.fp");
    if (f) return f;
  } catch {
    /* sem armazenamento */
  }
  const n = (crypto.randomUUID?.() ?? `${Date.now()}${Math.random().toString(16).slice(2)}`).replace(/[^\w-]/g, "");
  try {
    localStorage.setItem("caixai.fp", n);
  } catch {
    /* tudo bem */
  }
  return n;
}

async function chamar<T>(m: string, p: string, corpo?: unknown): Promise<T> {
  const r = await fetch(`${BASE}${p}`, { method: m, headers: { "content-type": "application/json" }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
  const j = (await r.json().catch(() => ({}))) as T & { mensagem?: string; campos?: { mensagem: string }[] };
  if (!r.ok) throw new Error(j.campos?.[0]?.mensagem ?? j.mensagem ?? "Não deu para concluir. Tente de novo.");
  return j;
}

function Campo({ rotulo, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { rotulo: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-[#111113]">{rotulo}</span>
      <input {...p} className="h-12 w-full rounded-xl border border-zinc-200 bg-white px-4 text-[16px] text-[#111113] outline-none transition focus:border-[#111113] focus:ring-2 focus:ring-[#111113]/10" />
    </label>
  );
}

type Periodo = "mensal" | "anual";

/** Duas escolhas independentes: o período da assinatura (abre no anual) e onde o Gesthor roda (nuvem ou servidor exclusivo). */
export function Checkout({ plano, periodoInicial, servidorInicial }: { plano: string; periodoInicial: string | null; servidorInicial: boolean }) {
  const [dados, setDados] = useState<{ plano: { id: string; nome: string; para: string; mensal: number; anual: number; exclusivo: number; exclusivo_anual: number; servidor: number; horas_ajuste: number }; sdk_client_id: string | null; ativo: boolean } | null>(null);
  const [periodo, setPeriodo] = useState<Periodo>(periodoInicial === "mensal" ? "mensal" : "anual");
  const [exclusivo, setExclusivo] = useState(servidorInicial || periodoInicial === "exclusivo");
  const anual = periodo === "anual";
  const [metodo, setMetodo] = useState<"pix" | "credit_card">("pix");
  const [f, setF] = useState({ nome: "", email: "", whatsapp: "", documento: "", cnum: "", cnome: "", cval: "", ccvv: "", loja: "" });
  // servidor exclusivo: o nome da loja vira o endereço (<loja>.caixai.rangeltech.net); confere se está livre
  const [endereco, setEndereco] = useState<{ endereco: string | null; ajustado?: boolean; mensagem?: string } | null>(null);
  useEffect(() => {
    if (!exclusivo || f.loja.trim().length < 3) return setEndereco(null);
    const t = setTimeout(() => {
      chamar<{ valido: boolean; endereco: string | null; ajustado?: boolean; mensagem?: string }>("GET", `/v1/exclusivo/subdominio?nome=${encodeURIComponent(f.loja.trim())}&email=${encodeURIComponent(f.email.trim())}`)
        .then((r) => setEndereco({ endereco: r.endereco, ...(r.ajustado !== undefined ? { ajustado: r.ajustado } : {}), ...(r.mensagem ? { mensagem: r.mensagem } : {}) }))
        .catch(() => setEndereco(null));
    }, 400);
    return () => clearTimeout(t);
  }, [exclusivo, f.loja, f.email]);
  const [parcelas, setParcelas] = useState(1);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [pix, setPix] = useState<{ id: string; copia: string; svg: string } | null>(null);
  const [pago, setPago] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const sdk = useRef<CaktoSdk | null>(null);

  useEffect(() => {
    chamar<NonNullable<typeof dados>>("GET", `/v1/checkout/${plano}`)
      .then((d) => {
        setDados(d);
        if (!d.sdk_client_id) return;
        const s = document.createElement("script");
        s.src = "https://cakto-sdk.pages.dev/cakto-sdk.min.js";
        s.onload = () => {
          try {
            sdk.current = new window.Cakto!.CaktoSDK({ client_id: d.sdk_client_id! });
            sdk.current.initAntifraud();
          } catch {
            sdk.current = null;
          }
        };
        document.head.appendChild(s);
      })
      .catch(() => (window.location.hash = "/"));
  }, [plano]);

  // Pix: pergunta a cada 5 s se caiu
  useEffect(() => {
    if (!pix || pago) return;
    const t = setInterval(async () => {
      try {
        const s = await chamar<{ pago: boolean; recusado: boolean }>("GET", `/v1/checkout/status/${pix.id}`);
        if (s.pago) setPago(true);
        if (s.recusado) (setPix(null), setErro("O pagamento não foi aprovado. Tente de novo."));
      } catch {
        /* tenta de novo */
      }
    }, 5000);
    return () => clearInterval(t);
  }, [pix, pago]);

  const mudar = (k: keyof typeof f, mascara?: (d: string) => string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: mascara ? mascara(dig(e.target.value)) : e.target.value });
  const mDoc = (d: string) => (d.length <= 11 ? d.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2") : d.slice(0, 14).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{0,2})/, "$1.$2.$3/$4-$5"));
  const mTel = (d: string) => d.slice(0, 11).replace(/(\d{2})(\d)/, "($1) $2").replace(/(\d{5})(\d{1,4})$/, "$1-$2");

  async function pagar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    if (f.nome.trim().split(/\s+/).length < 2) return setErro("Escreva o nome completo.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return setErro("Confira o e-mail.");
    if (dig(f.whatsapp).length < 10) return setErro("Confira o WhatsApp com DDD.");
    if (![11, 14].includes(dig(f.documento).length)) return setErro("Confira o CPF ou CNPJ.");
    if (exclusivo && !endereco?.endereco) return setErro("Escreva o nome da loja: ele vira o endereço do seu Gesthor.");
    setEnviando(true);
    try {
      const corpo: Record<string, unknown> = { periodo, servidor: exclusivo, ...(exclusivo ? { loja: f.loja.trim() } : {}), metodo, cliente: { nome: f.nome.trim(), email: f.email.trim(), whatsapp: f.whatsapp, documento: f.documento }, fingerprint: fingerprint(), parcelas };
      if (metodo === "credit_card") {
        if (!sdk.current) throw new Error("O pagamento com cartão não carregou. Recarregue a página ou pague com Pix.");
        const [mm, aa] = f.cval.split("/");
        if (dig(f.cnum).length < 13 || !mm || !aa || dig(f.ccvv).length < 3) throw new Error("Confira os dados do cartão.");
        const tk = await sdk.current.createToken({ holderName: f.cnome.trim() || f.nome.trim(), cardNumber: dig(f.cnum), cvv: dig(f.ccvv), expMonth: mm.padStart(2, "0"), expYear: aa });
        await sdk.current.completeAntifraudProfile();
        corpo.card_token = tk.cardToken ?? tk.token ?? "";
        corpo.antifraude = sdk.current.getAntifraudReference();
      }
      const r = await chamar<{ id: string; pago: boolean; recusado: boolean; status: string; pix: { copia_e_cola: string } | null }>("POST", `/v1/checkout/${plano}/pagar`, corpo);
      if (r.pago) return setPago(true);
      if (r.pix) {
        const svg = await QRCode.toString(r.pix.copia_e_cola, { type: "svg", margin: 1, width: 220, color: { dark: "#111113", light: "#ffffff" } });
        return setPix({ id: r.id, copia: r.pix.copia_e_cola, svg });
      }
      if (r.recusado) throw new Error("O banco não aprovou esse cartão. Confira os dados, tente outro cartão ou pague com Pix.");
      setErro("Pagamento em análise. Avisamos por e-mail assim que aprovar.");
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não deu para concluir o pagamento.");
    } finally {
      setEnviando(false);
    }
  }

  const p = dados?.plano;
  const valor = p ? (exclusivo ? (anual ? p.exclusivo_anual : p.exclusivo) : anual ? p.anual : p.mensal) : 0;
  /** O que aparece grande: sempre o valor por mês (no anual, o total dividido por 12). */
  const porMes = anual ? Math.round(valor / 12) : valor;
  return (
    <div className="min-h-dvh bg-[#F4F4F5] text-[#111113]">
      <header className="bg-[#0A0A0C] text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
          <a href="#/" className="flex items-center gap-2 text-lg font-bold">
            <span className="grid size-8 place-items-center rounded-lg bg-[#2ECF94]">
              <Store className="size-4" aria-hidden />
            </span>
            Gesthor
          </a>
          <span className="flex items-center gap-1.5 text-sm text-zinc-300">
            <Lock className="size-4" aria-hidden /> Pagamento seguro
          </span>
        </div>
      </header>
      <main className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[1fr_480px]">
        <section className="order-2 lg:order-1">
          <div className="rounded-3xl bg-[#111113] p-8 text-white">
            <div className="text-sm font-semibold text-[#8EEBC4]">Você está assinando</div>
            <h1 className="mt-1 text-4xl font-extrabold tracking-tight">Gesthor {p?.nome ?? ""}</h1>
            <p className="mt-1 text-zinc-300">{p?.para}</p>
            <div className="mt-6 grid grid-cols-2 gap-1 rounded-2xl bg-white/10 p-1 sm:w-fit" role="group" aria-label="Período da assinatura">
              {(["anual", "mensal"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={periodo === v} onClick={() => (setPeriodo(v), setParcelas(1))} className={cn("rounded-xl px-5 py-2 text-sm font-semibold transition", periodo === v ? "bg-white text-[#111113]" : "text-zinc-300 hover:text-white")}>
                  {v === "anual" ? "Anual · 2 meses grátis" : "Mensal"}
                </button>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="Onde o Gesthor roda">
              {([false, true] as const).map((v) => (
                <button key={String(v)} type="button" aria-pressed={exclusivo === v} onClick={() => setExclusivo(v)} className={cn("rounded-2xl border p-3 text-left transition", exclusivo === v ? "border-[#2ECF94] bg-[#2ECF94]/10" : "border-white/15 hover:border-white/30")}>
                  <span className="flex items-center gap-2 text-sm font-bold">
                    {v ? <Server className="size-4 text-[#3BE0A3]" aria-hidden /> : <Cloud className="size-4 text-[#3BE0A3]" aria-hidden />}
                    {v ? "Servidor exclusivo" : "Nuvem Gesthor"}
                  </span>
                  <span className="mt-1 block text-xs leading-snug text-zinc-300">
                    {v ? <>Instalação só sua, ajustes no sistema · <b className="whitespace-nowrap text-white">+ {p ? reaisCurto(anual ? Math.round((p.exclusivo_anual - p.anual) / 12) : p.servidor) : "…"}/mês</b></> : "Incluso no plano"}
                  </span>
                </button>
              ))}
            </div>
            {/* o número grande é sempre o menor: valor por mês; o total cobrado aparece embaixo e no botão de pagar */}
            <div className="mt-6 flex items-baseline gap-2">
              <span className="text-5xl font-extrabold tracking-tight">{p ? reais(porMes) : "…"}</span>
              <span className="text-zinc-300">por mês</span>
            </div>
            {p && (
              <div className="mt-2 w-fit rounded-full bg-[#2ECF94]/15 px-3 py-1 text-sm font-semibold text-[#8EEBC4]">
                menos de {reais(Math.floor((anual ? valor / 365 : (valor * 12) / 365) / 10) * 10 + 10)} por dia
              </div>
            )}
            {p && (
              <div className="mt-2 text-sm text-zinc-300">
                {anual ? `${reais(valor)} por ano, em até 12x de ${reais(Math.round(valor / 12))} no cartão` : "cobrado todo mês, cancela quando quiser"}
                {exclusivo && ` · servidor só da sua empresa com até ${p.horas_ajuste} h de ajustes no sistema por mês`}
              </div>
            )}
            <ul className="mt-8 flex flex-col gap-3">
              {(exclusivo ? [...ITENS_EXCLUSIVO, ...ITENS] : ITENS).map((t) => (
                <li key={t} className="flex items-start gap-2 text-[15px]">
                  <Check className="mt-0.5 size-4 shrink-0 text-[#2ECF94]" aria-hidden /> {t}
                </li>
              ))}
            </ul>
          </div>
          <p className="mt-4 flex items-start gap-2 text-sm text-zinc-600">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />{" "}
            {exclusivo
              ? "Pago, criamos o seu servidor na hora: em cerca de 20 minutos chega no seu e-mail o endereço do seu Gesthor e o link para criar a conta. A assinatura renova sozinha até você cancelar."
              : "Pago, você recebe o e-mail para criar a conta (use o mesmo e-mail daqui). A assinatura renova sozinha até você cancelar."}
          </p>
        </section>

        <section className="order-1 rounded-3xl bg-white p-6 shadow-[0_20px_60px_-30px_rgba(4,22,30,0.4)] sm:p-8 lg:order-2">
          {pago ? (
            <div className="py-6 text-center">
              <div className="mx-auto grid size-16 place-items-center rounded-full bg-emerald-100 text-emerald-700">
                <Check className="size-8" aria-hidden />
              </div>
              <h2 className="mt-4 text-2xl font-bold">Pagamento aprovado!</h2>
              {exclusivo ? (
                <p className="mt-2 text-zinc-600">
                  Estamos criando o servidor só da sua empresa e instalando o Gesthor nele. Em cerca de 20 minutos chega no e-mail <b>{f.email.trim()}</b> o endereço do seu Gesthor e o link para criar a conta.
                </p>
              ) : (
                <>
                  <p className="mt-2 text-zinc-600">Agora crie a sua conta com o e-mail <b>{f.email.trim()}</b>. Mandamos o link também por e-mail.</p>
                  <a href="#/criar-empresa" className={cn("mt-6 inline-block rounded-2xl px-7 py-4 font-bold", LARANJA)}>
                    Criar minha conta
                  </a>
                </>
              )}
            </div>
          ) : pix ? (
            <div className="text-center">
              <h2 className="text-2xl font-bold">Pague com Pix</h2>
              <p className="mt-1 text-zinc-600">Abra o app do banco, escolha Pix e aponte para o código, ou copie e cole.</p>
              <div className="mx-auto mt-5 w-fit rounded-2xl border border-zinc-200 p-3" role="img" aria-label="QR Code do Pix" dangerouslySetInnerHTML={{ __html: pix.svg }} />
              <div className="mt-4 flex gap-2">
                <input readOnly value={pix.copia} aria-label="Pix copia e cola" className="h-12 min-w-0 flex-1 rounded-xl border border-zinc-200 px-3 text-xs" />
                <button type="button" className="rounded-xl bg-[#111113] px-4 text-sm font-semibold text-white" onClick={async () => (await navigator.clipboard.writeText(pix.copia).catch(() => null), setCopiado(true))}>
                  {copiado ? "Copiado" : "Copiar"}
                </button>
              </div>
              <div className="mt-5 flex items-center justify-center gap-2 text-sm font-semibold text-zinc-600">
                <span className="size-2.5 animate-pulse rounded-full bg-[#2ECF94]" /> Esperando o pagamento…
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void pagar(e)} noValidate className="flex flex-col gap-4">
              <h2 className="text-2xl font-bold">Seus dados</h2>
              <Campo rotulo="Nome completo" autoComplete="name" value={f.nome} onChange={mudar("nome")} />
              <Campo rotulo="E-mail (a conta é criada com ele)" type="email" autoComplete="email" value={f.email} onChange={mudar("email")} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo rotulo="WhatsApp" inputMode="tel" placeholder="(62) 99999-9999" value={f.whatsapp} onChange={mudar("whatsapp", mTel)} />
                <Campo rotulo="CPF ou CNPJ" inputMode="numeric" value={f.documento} onChange={mudar("documento", mDoc)} />
              </div>
              {exclusivo && (
                <div>
                  <Campo rotulo="Nome da loja (vira o endereço do seu Gesthor)" placeholder="Ex.: Mercado Bom Preço" value={f.loja} onChange={mudar("loja")} />
                  <p className="mt-1.5 text-sm text-zinc-500">
                    {endereco?.endereco ? (
                      <>
                        Seu endereço: <b className="text-[#111113]">{endereco.endereco}</b>
                        {endereco.ajustado ? " (esse nome já estava em uso)" : ""}
                      </>
                    ) : (
                      endereco?.mensagem ?? "Ex.: mercado-bom-preco.caixai.rangeltech.net"
                    )}
                  </p>
                </div>
              )}
              <div className="mt-2 grid grid-cols-2 gap-2 rounded-2xl bg-[#F4F4F5] p-1" role="group" aria-label="Forma de pagamento">
                {(
                  [
                    ["pix", "Pix", QrCode],
                    ["credit_card", "Cartão", CreditCard],
                  ] as const
                ).map(([m, n, I]) => (
                  <button key={m} type="button" aria-pressed={metodo === m} onClick={() => (setMetodo(m), setErro(null))} className={cn("flex h-12 items-center justify-center gap-2 rounded-xl text-sm font-bold transition", metodo === m ? "bg-[#111113] text-white" : "text-zinc-600")}>
                    <I className="size-4" aria-hidden /> {n}
                  </button>
                ))}
              </div>
              {metodo === "credit_card" && (
                <>
                  <Campo rotulo="Número do cartão" inputMode="numeric" autoComplete="cc-number" placeholder="0000 0000 0000 0000" value={f.cnum} onChange={mudar("cnum", (d) => d.slice(0, 19).replace(/(\d{4})(?=\d)/g, "$1 "))} />
                  <Campo rotulo="Nome impresso no cartão" autoComplete="cc-name" value={f.cnome} onChange={mudar("cnome")} />
                  <div className="grid grid-cols-2 gap-4">
                    <Campo rotulo="Validade" inputMode="numeric" autoComplete="cc-exp" placeholder="MM/AA" value={f.cval} onChange={mudar("cval", (d) => d.slice(0, 4).replace(/(\d{2})(\d)/, "$1/$2"))} />
                    <Campo rotulo="CVV" inputMode="numeric" autoComplete="cc-csc" placeholder="123" value={f.ccvv} onChange={mudar("ccvv", (d) => d.slice(0, 4))} />
                  </div>
                  {anual && (
                    <label className="block">
                      <span className="mb-1.5 block text-sm font-semibold">Parcelas</span>
                      <select value={parcelas} onChange={(e) => setParcelas(Number(e.target.value))} className="h-12 w-full rounded-xl border border-zinc-200 bg-white px-4">
                        {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                          <option key={n} value={n}>
                            {n}x de {reais(Math.round(valor / n))}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </>
              )}
              {erro && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                  {erro}
                </div>
              )}
              {dados && !dados.ativo && <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">O pagamento está indisponível agora. Fale com a gente no WhatsApp.</div>}
              <button type="submit" disabled={enviando || !dados?.ativo} className={cn("mt-2 h-14 rounded-2xl text-[16px] font-bold transition disabled:opacity-60", LARANJA)}>
                {enviando ? "Processando…" : `Pagar ${p ? reais(valor) : ""}`}
              </button>
              <p className="text-center text-sm font-medium text-emerald-700">Garantia de 7 dias: se não gostar, devolvemos o valor pago.</p>
              <p className="flex items-center justify-center gap-1.5 text-center text-xs text-zinc-500">
                <Lock className="size-3.5" aria-hidden /> Os dados do cartão vão direto para a processadora (Cakto). O Gesthor não guarda o número do cartão.
              </p>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
