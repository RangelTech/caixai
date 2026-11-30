import { Bike, Check, ChefHat, FileCheck2, MessageCircle, QrCode, ScanBarcode, ShieldCheck, Smartphone, Sparkles, Store, WifiOff } from "lucide-react";
import { useState } from "react";
import { PLANOS as PLANOS_CORE, type PlanoId } from "@caixai/core";
import { cn } from "../ui/base";

/** Links de checkout na Cakto (oferta mensal e anual de cada plano). Preços e limites vêm de @caixai/core (spec 72 §2). */
const CHECKOUT_PLANO: Record<PlanoId, { mensal: string; anual: string }> = {
  essencial: { mensal: "https://pay.cakto.com.br/copquj9", anual: "https://pay.cakto.com.br/is27evt" },
  pro: { mensal: "https://pay.cakto.com.br/32xg2tb", anual: "https://pay.cakto.com.br/hatkgov" },
  avancado: { mensal: "https://pay.cakto.com.br/cntjwbv", anual: "https://pay.cakto.com.br/9j4j6ub" },
  empresa: { mensal: "https://pay.cakto.com.br/3d95npf", anual: "https://pay.cakto.com.br/bjnw5kg" },
};

const qtd = (n: number, um: string, varios: string) => (Number.isFinite(n) ? `${n.toLocaleString("pt-BR")} ${n === 1 ? um : varios}` : `${varios[0]!.toUpperCase()}${varios.slice(1)} ilimitados`);

/** O que cada plano mostra na landing (todos têm todas as funções; muda o porte). */
export const PLANOS = PLANOS_CORE.map((p) => ({
  ...p,
  checkout: CHECKOUT_PLANO[p.id],
  itens: [
    `${Number.isFinite(p.limites.lojas) ? qtd(p.limites.lojas, "loja", "lojas") : "Lojas ilimitadas"} e ${Number.isFinite(p.limites.caixas) ? qtd(p.limites.caixas, "caixa", "caixas") : "caixas ilimitados"}`,
    Number.isFinite(p.limites.usuarios) ? `Até ${p.limites.usuarios} usuários` : "Usuários ilimitados",
    "Todas as funções, sem módulo extra",
    "NFC-e, NF-e e NFS-e sem custo a mais",
    `Pix e boleto direto no seu banco: ${p.limites.pix_banco.toLocaleString("pt-BR")} Pix e ${p.limites.boletos.toLocaleString("pt-BR")} boletos/mês`,
    `Conciliação bancária: ${qtd(p.limites.contas_conciliadas, "conta", "contas")}`,
    "IA sem limite e WhatsApp da loja",
  ],
}));

const WHATS = "https://wa.me/5562985613482?text=" + encodeURIComponent("Olá! Quero conhecer o Caixaí.");
/** Centavos -> "R$ 129,90". */
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function Moldura({ src, alt, celular = false, className }: { src: string; alt: string; celular?: boolean; className?: string }) {
  return (
    <div className={cn("overflow-hidden border border-white/10 bg-zinc-900 shadow-2xl shadow-black/40", celular ? "rounded-[28px] p-1.5" : "rounded-2xl", className)}>
      <img src={src} alt={alt} loading="lazy" className={cn("block w-full", celular ? "rounded-[22px]" : "")} />
    </div>
  );
}

const RECURSOS = [
  { icone: ScanBarcode, titulo: "Caixa rápido", texto: "Leitor, balança e atalhos de teclado. Item em menos de 100 ms, mesmo com 50 mil produtos." },
  { icone: WifiOff, titulo: "Vende sem internet", texto: "O caixa instalado continua vendendo e imprimindo. Quando a internet volta, tudo sobe sozinho." },
  { icone: QrCode, titulo: "Pix na tela", texto: "QR do Pix aparece no caixa e a venda fecha sozinha quando o dinheiro cai na sua conta." },
  { icone: FileCheck2, titulo: "Nota fiscal sem provedor", texto: "NFC-e, NF-e e NFS-e direto na SEFAZ, com SPED e Sintegra validados nos programas oficiais." },
  { icone: ChefHat, titulo: "Restaurante completo", texto: "QR na mesa, garçom no celular, cozinha e bar recebendo o pedido, divisão de conta e totem." },
  { icone: Bike, titulo: "Delivery", texto: "Cardápio online, taxa por bairro, entregadores, rota no mapa e o cliente acompanhando o pedido." },
  { icone: MessageCircle, titulo: "WhatsApp com IA", texto: "A IA responde preço, anota pedido e manda o link de pagamento. Você assume quando quiser." },
  { icone: Smartphone, titulo: "Força de vendas", texto: "O vendedor externo monta o pedido no tablet, com a carteira de clientes e o catálogo na mão." },
] as const;

const FAQ = [
  ["Preciso instalar alguma coisa?", "Não. O Caixaí abre no navegador, no computador, tablet ou celular. Para o caixa vender sem internet e usar impressora e balança, instale o aplicativo de computador, que baixa da própria tela do sistema."],
  ["Funciona sem internet?", "Sim. O caixa instalado vende, imprime e emite a nota em contingência. Quando a internet volta, tudo sincroniza com a nuvem."],
  ["O dinheiro do Pix passa pelo Caixaí?", "Não. O Pix e a maquininha usam a conta Mercado Pago da sua empresa. O dinheiro cai direto para você."],
  ["Emite nota fiscal?", "Sim: NFC-e, NF-e e NFS-e, direto na SEFAZ e na Receita, com o certificado digital da sua empresa. Sem mensalidade de emissor à parte."],
  ["Posso cancelar quando quiser?", "Sim. A assinatura mensal pode ser cancelada a qualquer momento. A anual sai com 2 meses de desconto."],
  ["Meus dados ficam seguros?", "Cada empresa tem seus dados separados, com acesso por usuário e permissões por tela. Certificado e senhas ficam cifrados."],
] as const;

/** Página de venda do Caixaí (quem não está logado cai aqui). */
export function Landing() {
  const [anual, setAnual] = useState(false);
  return (
    <div className="min-h-dvh bg-zinc-950 text-white">
      <header className="sticky top-0 z-30 border-b border-white/5 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4">
          <a href="#/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <span className="flex size-8 items-center justify-center rounded-lg bg-white text-zinc-950">
              <Store className="size-4" aria-hidden />
            </span>
            Caixaí
          </a>
          <nav className="hidden items-center gap-8 text-sm text-zinc-400 md:flex">
            <a href="#recursos" onClick={(e) => (e.preventDefault(), document.getElementById("recursos")?.scrollIntoView({ behavior: "smooth" }))} className="hover:text-white">
              Recursos
            </a>
            <a href="#planos" onClick={(e) => (e.preventDefault(), document.getElementById("planos")?.scrollIntoView({ behavior: "smooth" }))} className="hover:text-white">
              Planos
            </a>
            <a href="#duvidas" onClick={(e) => (e.preventDefault(), document.getElementById("duvidas")?.scrollIntoView({ behavior: "smooth" }))} className="hover:text-white">
              Dúvidas
            </a>
          </nav>
          <div className="flex items-center gap-2">
            <a href="#/entrar" className="rounded-xl px-4 py-2 text-sm font-medium text-zinc-300 hover:text-white">
              Entrar
            </a>
            <a href="#planos" onClick={(e) => (e.preventDefault(), document.getElementById("planos")?.scrollIntoView({ behavior: "smooth" }))} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-zinc-200">
              Assinar
            </a>
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.18),transparent_60%)]" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-6 pb-20 pt-16 lg:grid-cols-[1.05fr_1fr] lg:pt-24">
          <div className="flex flex-col gap-6">
            <span className="w-fit rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-xs font-medium text-emerald-300">Caixa, nota fiscal, Pix, delivery e WhatsApp num lugar só</span>
            <h1 className="text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">O sistema da sua loja, do caixa ao WhatsApp.</h1>
            <p className="max-w-xl text-lg leading-relaxed text-zinc-400">
              Frente de caixa que vende sem internet, nota fiscal direto na SEFAZ, Pix que fecha a venda sozinho, mesas, delivery e uma IA que atende seus clientes no WhatsApp. Simples de usar, pensado para o
              comércio brasileiro.
            </p>
            <div className="flex flex-wrap gap-3">
              <a href="#planos" onClick={(e) => (e.preventDefault(), document.getElementById("planos")?.scrollIntoView({ behavior: "smooth" }))} className="rounded-2xl bg-emerald-500 px-6 py-3.5 text-[15px] font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400">
                Ver planos
              </a>
              <a href={WHATS} target="_blank" rel="noreferrer" className="rounded-2xl border border-white/15 px-6 py-3.5 text-[15px] font-semibold text-white transition hover:bg-white/5">
                Falar no WhatsApp
              </a>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-zinc-500">
              <span className="flex items-center gap-1.5"><Check className="size-4 text-emerald-400" aria-hidden /> Sem fidelidade</span>
              <span className="flex items-center gap-1.5"><Check className="size-4 text-emerald-400" aria-hidden /> Dinheiro do Pix direto na sua conta</span>
              <span className="flex items-center gap-1.5"><Check className="size-4 text-emerald-400" aria-hidden /> Computador, tablet e celular</span>
            </div>
          </div>
          <div className="relative">
            <Moldura src="/site/caixa-pix.webp" alt="Frente de caixa com Pix na tela" />
            <Moldura src="/site/cardapio-qr.webp" alt="Cardápio no celular pelo QR da mesa" celular className="absolute -bottom-10 -left-6 hidden w-40 sm:block" />
          </div>
        </div>
      </section>

      <section id="recursos" className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="max-w-2xl text-3xl font-bold tracking-tight sm:text-4xl">Tudo o que a loja precisa, sem colar cinco sistemas.</h2>
        <p className="mt-3 max-w-2xl text-zinc-400">Um cadastro de produtos, um estoque, uma conta. O que vende no caixa, na mesa, no delivery ou no WhatsApp cai no mesmo lugar.</p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {RECURSOS.map((r) => (
            <div key={r.titulo} className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
              <r.icone className="size-6 text-emerald-400" aria-hidden />
              <div className="mt-4 font-semibold">{r.titulo}</div>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{r.texto}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-y border-white/5 bg-white/[0.02]">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-20 lg:grid-cols-2">
          <div>
            <h2 className="text-3xl font-bold tracking-tight">Restaurante e delivery no mesmo sistema do caixa.</h2>
            <p className="mt-3 text-zinc-400">O cliente pede pelo QR da mesa ou pelo cardápio online, o garçom lança no celular, a cozinha recebe na tela e na impressora. Divide a conta, cobra no Pix e o entregador sai com a rota pronta.</p>
            <ul className="mt-6 flex flex-col gap-2 text-[15px] text-zinc-300">
              {["Adicionais e combos com escolha da bebida", "Comanda impressa por setor (cozinha e bar)", "Taxa por bairro e acerto do entregador", "Cliente acompanha o pedido pelo celular"].map((t) => (
                <li key={t} className="flex items-center gap-2"><Check className="size-4 text-emerald-400" aria-hidden /> {t}</li>
              ))}
            </ul>
          </div>
          <div className="grid grid-cols-[1fr_auto] items-end gap-4">
            <Moldura src="/site/delivery.webp" alt="Quadro de delivery no tablet" />
            <Moldura src="/site/acompanhar.webp" alt="Cliente acompanhando o pedido" celular className="w-40" />
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-20 lg:grid-cols-2">
        <Moldura src="/site/whatsapp.webp" alt="Conversas do WhatsApp com a IA atendendo" />
        <div>
          <span className="flex w-fit items-center gap-1.5 rounded-full bg-violet-500/10 px-3 py-1 text-xs font-medium text-violet-300"><Sparkles className="size-3.5" aria-hidden /> IA em todo o sistema</span>
          <h2 className="mt-4 text-3xl font-bold tracking-tight">Uma IA que atende, consulta e ajuda você a decidir.</h2>
          <p className="mt-3 text-zinc-400">No WhatsApp e no Instagram ela responde preço e disponibilidade direto do seu cadastro, anota o pedido, manda o link de pagamento e consulta o crediário. Dentro do sistema, pergunte quanto vendeu, o que está parado no estoque ou quem está devendo.</p>
        </div>
      </section>

      <section id="planos" className="border-t border-white/5 bg-gradient-to-b from-zinc-950 to-zinc-900">
        <div className="mx-auto max-w-6xl px-6 py-20">
          <div className="flex flex-col items-center gap-4 text-center">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Escolha o plano da sua loja</h2>
            <p className="text-zinc-400">Todo plano tem todas as funções, inclusive nota fiscal completa. Você escolhe pelo tamanho da empresa. Sem taxa de instalação; no anual, 2 meses grátis.</p>
            <div className="flex rounded-2xl border border-white/10 bg-white/5 p-1" role="group" aria-label="Período">
              {[false, true].map((a) => (
                <button key={String(a)} type="button" onClick={() => setAnual(a)} className={cn("rounded-xl px-5 py-2 text-sm font-semibold transition", anual === a ? "bg-white text-zinc-950" : "text-zinc-400 hover:text-white")}>
                  {a ? "Anual · 2 meses grátis" : "Mensal"}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-12 grid gap-6 sm:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
            {PLANOS.map((p) => (
              <div key={p.id} className={cn("flex flex-col rounded-3xl border p-8", p.destaque ? "border-emerald-400/50 bg-emerald-400/[0.06] shadow-xl shadow-emerald-500/10" : "border-white/10 bg-white/[0.03]")}>
                {p.destaque && <span className="mb-4 w-fit rounded-full bg-emerald-400 px-3 py-1 text-xs font-bold text-zinc-950">Mais escolhido</span>}
                <div className="text-xl font-bold">{p.nome}</div>
                <div className="text-sm text-zinc-400">{p.para}</div>
                <div className="mt-6 flex items-baseline gap-1">
                  <span className="text-4xl font-bold tracking-tight">{reais(anual ? Math.round(p.anual / 12) : p.mensal)}</span>
                  <span className="text-zinc-400">/mês</span>
                </div>
                <div className="mt-1 h-5 text-sm text-zinc-500">{anual ? `${reais(p.anual)} por ano` : ""}</div>
                <a
                  href={anual ? p.checkout.anual : p.checkout.mensal}
                  target="_blank"
                  rel="noreferrer"
                  className={cn("mt-6 rounded-2xl px-5 py-3.5 text-center text-[15px] font-semibold transition", p.destaque ? "bg-emerald-500 text-zinc-950 hover:bg-emerald-400" : "bg-white text-zinc-950 hover:bg-zinc-200")}
                >
                  {`Assinar o ${p.nome}`}
                </a>
                <ul className="mt-8 flex flex-col gap-3 text-[15px] text-zinc-300">
                  {p.itens.map((i) => (
                    <li key={i} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-hidden /> {i}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-8 flex items-center justify-center gap-2 text-sm text-zinc-500"><ShieldCheck className="size-4" aria-hidden /> Pagamento seguro pela Cakto.</p>
          {/* letra miúda: cobrança automática e recorrente (sem teste grátis) */}
          <p className="mx-auto mt-3 max-w-3xl text-center text-xs leading-relaxed text-zinc-600">
            A assinatura é cobrada no cartão no momento da compra e depois todo mês (ou todo ano, no anual), até o cancelamento. Se a cobrança não for aprovada, o sistema
            avisa e segue funcionando por até 5 dias; depois, o acesso fica suspenso até o pagamento. Depois de assinar, crie sua conta com o mesmo e-mail usado no pagamento.
          </p>
        </div>
      </section>

      <section id="duvidas" className="mx-auto max-w-3xl px-6 py-20">
        <h2 className="text-3xl font-bold tracking-tight">Dúvidas</h2>
        <div className="mt-8 flex flex-col divide-y divide-white/10">
          {FAQ.map(([p, r]) => (
            <details key={p} className="group py-5">
              <summary className="cursor-pointer list-none text-[17px] font-medium marker:hidden">{p}</summary>
              <p className="mt-3 leading-relaxed text-zinc-400">{r}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-20">
        <div className="flex flex-col items-center gap-5 rounded-3xl border border-white/10 bg-gradient-to-br from-emerald-500/15 to-transparent px-8 py-14 text-center">
          <h2 className="text-3xl font-bold tracking-tight">Comece hoje. A loja já vende amanhã.</h2>
          <p className="max-w-xl text-zinc-400">Assine, cadastre seus produtos (ou importe pela nota do fornecedor) e abra o caixa. A gente ajuda na implantação pelo WhatsApp.</p>
          <div className="flex flex-wrap justify-center gap-3">
            <a href="#planos" onClick={(e) => (e.preventDefault(), document.getElementById("planos")?.scrollIntoView({ behavior: "smooth" }))} className="rounded-2xl bg-emerald-500 px-6 py-3.5 font-semibold text-zinc-950 hover:bg-emerald-400">
              Escolher plano
            </a>
            <a href={WHATS} target="_blank" rel="noreferrer" className="rounded-2xl border border-white/15 px-6 py-3.5 font-semibold hover:bg-white/5">
              Tirar dúvidas no WhatsApp
            </a>
          </div>
        </div>
      </section>

      <footer className="border-t border-white/5">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-6 py-8 text-sm text-zinc-500 sm:flex-row">
          <span>Caixaí · um produto Rangel Tech</span>
          <a href="#/entrar" className="hover:text-white">Já sou cliente: entrar</a>
        </div>
      </footer>
    </div>
  );
}
