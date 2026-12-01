import { ArrowRight, Banknote, Bike, Check, ChefHat, FileCheck2, Landmark, MessageCircle, Minus, QrCode, Receipt, ScanBarcode, Shirt, ShieldCheck, ShoppingBasket, Smartphone, Sparkles, Store, Truck, Wrench, WifiOff } from "lucide-react";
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
const rolar = (id: string) => (e: React.MouseEvent) => (e.preventDefault(), document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }));

function Moldura({ src, alt, celular = false, className }: { src: string; alt: string; celular?: boolean; className?: string }) {
  return (
    <div className={cn("overflow-hidden border border-white/10 bg-zinc-900 shadow-2xl shadow-black/40", celular ? "rounded-[28px] p-1.5" : "rounded-2xl", className)}>
      <img src={src} alt={alt} loading="lazy" className={cn("block w-full", celular ? "rounded-[22px]" : "")} />
    </div>
  );
}

/** Fatos do produto que dá para conferir (nada de número de cliente inventado). */
const FATOS = [
  ["< 100 ms", "por item no caixa, com 50 mil produtos"],
  ["R$ 0", "por nota fiscal emitida"],
  ["13 bancos", "para Pix, boleto e pagamentos"],
  ["Sem limite", "de perguntas à IA"],
] as const;

const SEGMENTOS = [
  {
    id: "mercado",
    nome: "Mercado e conveniência",
    icone: ShoppingBasket,
    img: "/site/balanca.webp",
    alt: "Caixa com balança pesando produto",
    titulo: "Fila andando rápido, mesmo no sábado.",
    itens: ["Leitor de código de barras e balança integrados", "Etiqueta de balança e produto por peso", "Vende e emite NFC-e sem internet", "Estoque baixa sozinho; compra pela nota do fornecedor"],
  },
  {
    id: "restaurante",
    nome: "Restaurante e lanchonete",
    icone: ChefHat,
    img: "/site/garcom.webp",
    alt: "Garçom lançando pedido no celular",
    titulo: "Da mesa à cozinha sem papel perdido.",
    itens: ["QR na mesa e garçom no celular", "Cozinha e bar recebem na tela e na impressora", "Totem de autoatendimento", "Divide a conta e cobra no Pix na mesa"],
  },
  {
    id: "delivery",
    nome: "Delivery",
    icone: Bike,
    img: "/site/delivery.webp",
    alt: "Quadro de pedidos de delivery",
    titulo: "Cardápio online e entrega sem comissão por pedido.",
    itens: ["Cardápio online com o seu link", "Pedido pago no Pix só entra depois de pago", "Taxa por bairro, rota e acerto do entregador", "Cliente acompanha o pedido pelo celular"],
  },
  {
    id: "loja",
    nome: "Loja de roupas e calçados",
    icone: Shirt,
    img: "/site/caixa-pix.webp",
    alt: "Frente de caixa com Pix",
    titulo: "Grade de tamanho e cor sem planilha.",
    itens: ["Produto com grade (tamanho e cor) e estoque por variação", "Crediário próprio com limite por cliente", "Troca e devolução no caixa", "Vendedor com comissão"],
  },
  {
    id: "distribuidora",
    nome: "Distribuidora e atacado",
    icone: Truck,
    img: "/site/inicio.webp",
    alt: "Painel inicial do sistema",
    titulo: "Pedido, nota e boleto no mesmo fluxo.",
    itens: ["Força de vendas: vendedor externo no tablet", "Faturar pedido gera NF-e e boleto de uma vez", "Boleto registrado no seu banco, com baixa automática", "Preço de atacado a partir de uma quantidade"],
  },
  {
    id: "servicos",
    nome: "Oficina e serviços",
    icone: Wrench,
    img: "/site/whatsapp.webp",
    alt: "Atendimento no WhatsApp",
    titulo: "Ordem de serviço do orçamento à nota.",
    itens: ["Ordem de serviço com peças e mão de obra", "Orçamento que vira serviço quando o cliente aprova", "NFS-e e NF-e na mesma tela", "Agenda e aviso no WhatsApp"],
  },
] as const;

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

const BANCO = [
  { icone: QrCode, titulo: "Pix direto no seu banco", texto: "Inter, Sicoob, Banco do Brasil, Itaú e Bradesco. Sem intermediador no meio: o dinheiro cai na conta da empresa e a venda fecha sozinha." },
  { icone: Receipt, titulo: "Boleto com baixa automática", texto: "Gere o boleto do contas a receber, mande por e-mail e WhatsApp e veja a baixa entrar quando o cliente paga. Sem API? Use o arquivo de remessa, 17 bancos." },
  { icone: Landmark, titulo: "Conciliação bancária", texto: "O extrato entra sozinho três vezes ao dia e casa com o que você recebeu. Sobra só o que precisa da sua conferência." },
  { icone: Banknote, titulo: "Pague fornecedores em lote", texto: "Boletos, Pix e TED de fornecedores num arquivo só: você aprova no banco e o retorno dá baixa nas contas pagas." },
] as const;

/** Comparativo genérico (o que costuma vir à parte), sem citar marca. */
const COMPARATIVO = [
  ["Emissor de nota fiscal", "Mensalidade à parte ou cobrança por nota", "Incluso, sem limite de notas"],
  ["Delivery e cardápio online", "Outro sistema ou comissão por pedido", "Incluso, sem comissão"],
  ["Atendimento no WhatsApp", "Chatbot pago à parte", "IA inclusa, sem limite"],
  ["Vender sem internet", "Nem sempre", "Sim, com nota em contingência"],
  ["Pix", "Pelo intermediador, com taxa", "Direto no seu banco ou na sua chave"],
  ["Boleto e conciliação", "Só nos planos mais caros", "Em todos os planos"],
] as const;

const FAQ = [
  ["Preciso instalar alguma coisa?", "Não. O Caixaí abre no navegador, no computador, tablet ou celular. Para o caixa vender sem internet e usar impressora e balança, instale o aplicativo de computador, que baixa da própria tela do sistema."],
  ["Funciona sem internet?", "Sim. O caixa instalado vende, imprime e emite a nota em contingência. Quando a internet volta, tudo sincroniza com a nuvem."],
  ["O dinheiro do Pix passa pelo Caixaí?", "Não. Você escolhe: Pix direto na API do seu banco (Inter, Sicoob, Banco do Brasil, Itaú ou Bradesco), pelo Mercado Pago da sua empresa ou pela sua chave Pix. Em todos os casos o dinheiro cai direto na sua conta."],
  ["Emite nota fiscal?", "Sim: NFC-e, NF-e e NFS-e, direto na SEFAZ e na Receita, com o certificado digital da sua empresa. Sem mensalidade de emissor à parte e sem cobrança por nota."],
  ["E boleto?", "Sim. Pelo seu banco, com registro e baixa automática, ou pelo arquivo de remessa e retorno em 17 bancos. O boleto sai do contas a receber e do faturamento do pedido."],
  ["Já uso outro sistema. Como faço a troca?", "Cadastre os produtos importando a nota do fornecedor (XML) e chame a gente no WhatsApp: ajudamos na implantação e na configuração da nota fiscal."],
  ["O que muda de um plano para o outro?", "Só o porte: quantas lojas, caixas e usuários, e quantos Pix e boletos pelo banco por mês. Todas as funções estão em todos os planos. Passou da cota? Compre um pacote extra ou mude de plano a qualquer momento."],
  ["Posso cancelar quando quiser?", "Sim. Sem fidelidade: a assinatura mensal pode ser cancelada a qualquer momento. A anual sai com 2 meses de desconto."],
  ["Meus dados ficam seguros?", "Cada empresa tem seus dados separados, com acesso por usuário e permissões por tela. Certificado, senhas e credenciais do banco ficam cifrados."],
] as const;

/** Página de venda do Caixaí (quem não está logado cai aqui). */
export function Landing() {
  const [anual, setAnual] = useState(false);
  const [seg, setSeg] = useState<(typeof SEGMENTOS)[number]["id"]>("mercado");
  const s = SEGMENTOS.find((x) => x.id === seg)!;
  return (
    <div className="min-h-dvh bg-zinc-950 pb-20 text-white sm:pb-0">
      <header className="sticky top-0 z-30 border-b border-white/5 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4">
          <a href="#/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <span className="flex size-8 items-center justify-center rounded-lg bg-white text-zinc-950">
              <Store className="size-4" aria-hidden />
            </span>
            Caixaí
          </a>
          <nav className="hidden items-center gap-8 text-sm text-zinc-400 md:flex">
            {[
              ["segmentos", "Para quem é"],
              ["recursos", "Recursos"],
              ["banco", "Banco e financeiro"],
              ["planos", "Planos"],
              ["duvidas", "Dúvidas"],
            ].map(([id, nome]) => (
              <a key={id} href={`#${id}`} onClick={rolar(id!)} className="hover:text-white">
                {nome}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <a href="#/entrar" className="rounded-xl px-4 py-2 text-sm font-medium text-zinc-300 hover:text-white">
              Entrar
            </a>
            <a href="#planos" onClick={rolar("planos")} className="hidden rounded-xl bg-white px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-zinc-200 sm:block">
              Assinar
            </a>
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.18),transparent_60%)]" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-6 pb-16 pt-16 lg:grid-cols-[1.05fr_1fr] lg:pt-24">
          <div className="flex flex-col gap-6">
            <span className="w-fit rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-xs font-medium text-emerald-300">Caixa, nota fiscal, Pix no seu banco, delivery e WhatsApp num lugar só</span>
            <h1 className="text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">Um sistema só para vender, emitir nota e receber.</h1>
            <p className="max-w-xl text-lg leading-relaxed text-zinc-400">
              Frente de caixa que vende sem internet, nota fiscal sem custo por nota, Pix e boleto direto no seu banco, mesas, delivery e uma IA que atende no WhatsApp. Tudo no mesmo cadastro, por um preço fechado.
            </p>
            <div className="flex flex-wrap gap-3">
              <a href="#planos" onClick={rolar("planos")} className="flex items-center gap-2 rounded-2xl bg-emerald-500 px-6 py-3.5 text-[15px] font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400">
                Ver planos <ArrowRight className="size-4" aria-hidden />
              </a>
              <a href={WHATS} target="_blank" rel="noreferrer" className="rounded-2xl border border-white/15 px-6 py-3.5 text-[15px] font-semibold text-white transition hover:bg-white/5">
                Falar no WhatsApp
              </a>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-zinc-500">
              {["Sem fidelidade", "Sem taxa de instalação", "Dinheiro direto na sua conta"].map((t) => (
                <span key={t} className="flex items-center gap-1.5">
                  <Check className="size-4 text-emerald-400" aria-hidden /> {t}
                </span>
              ))}
            </div>
          </div>
          <div className="relative">
            <Moldura src="/site/caixa-pix.webp" alt="Frente de caixa com Pix na tela" />
            <Moldura src="/site/cardapio-qr.webp" alt="Cardápio no celular pelo QR da mesa" celular className="absolute -bottom-10 -left-6 hidden w-40 sm:block" />
          </div>
        </div>
        <div className="relative mx-auto max-w-6xl px-6 pb-16">
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 lg:grid-cols-4">
            {FATOS.map(([n, t]) => (
              <div key={n} className="bg-zinc-950 px-6 py-5">
                <dt className="text-2xl font-bold tracking-tight">{n}</dt>
                <dd className="mt-1 text-sm text-zinc-400">{t}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section id="segmentos" className="border-y border-white/5 bg-white/[0.02]">
        <div className="mx-auto max-w-6xl px-6 py-20">
          <h2 className="max-w-2xl text-3xl font-bold tracking-tight sm:text-4xl">Feito para o seu tipo de negócio.</h2>
          <p className="mt-3 max-w-2xl text-zinc-400">O mesmo sistema se ajusta ao que você vende. Escolha o seu ramo:</p>
          <div className="-mx-6 mt-8 flex gap-2 overflow-x-auto px-6 pb-2 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Tipo de negócio">
            {SEGMENTOS.map((x) => (
              <button
                key={x.id}
                type="button"
                role="tab"
                aria-selected={seg === x.id}
                onClick={() => setSeg(x.id)}
                className={cn("flex shrink-0 items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition", seg === x.id ? "border-white bg-white text-zinc-950" : "border-white/10 text-zinc-300 hover:bg-white/5")}
              >
                <x.icone className="size-4" aria-hidden /> {x.nome}
              </button>
            ))}
          </div>
          <div className="mt-8 grid items-center gap-10 lg:grid-cols-2" role="tabpanel">
            <div>
              <h3 className="text-2xl font-bold tracking-tight">{s.titulo}</h3>
              <ul className="mt-6 flex flex-col gap-3 text-[15px] text-zinc-300">
                {s.itens.map((t) => (
                  <li key={t} className="flex items-start gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-hidden /> {t}
                  </li>
                ))}
              </ul>
              <a href="#planos" onClick={rolar("planos")} className="mt-8 inline-flex items-center gap-2 text-sm font-semibold text-emerald-300 hover:text-emerald-200">
                Ver o plano certo para mim <ArrowRight className="size-4" aria-hidden />
              </a>
            </div>
            <Moldura key={s.id} src={s.img} alt={s.alt} />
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

      <section id="banco" className="border-y border-white/5 bg-gradient-to-b from-emerald-500/[0.06] to-transparent">
        <div className="mx-auto max-w-6xl px-6 py-20">
          <span className="flex w-fit items-center gap-1.5 rounded-full bg-emerald-400/10 px-3 py-1 text-xs font-medium text-emerald-300">
            <Landmark className="size-3.5" aria-hidden /> Novo: financeiro ligado ao seu banco
          </span>
          <h2 className="mt-4 max-w-2xl text-3xl font-bold tracking-tight sm:text-4xl">Seu dinheiro vai direto para o seu banco.</h2>
          <p className="mt-3 max-w-2xl text-zinc-400">Receba no Pix e no boleto da sua conta, confira o extrato sem planilha e pague fornecedores em lote. Sem intermediário segurando o seu dinheiro.</p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {BANCO.map((r) => (
              <div key={r.titulo} className="flex gap-4 rounded-2xl border border-white/10 bg-zinc-950/60 p-6">
                <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-emerald-400/10">
                  <r.icone className="size-5 text-emerald-300" aria-hidden />
                </div>
                <div>
                  <div className="font-semibold">{r.titulo}</div>
                  <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{r.texto}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-20 lg:grid-cols-2">
        <Moldura src="/site/whatsapp.webp" alt="Conversas do WhatsApp com a IA atendendo" />
        <div>
          <span className="flex w-fit items-center gap-1.5 rounded-full bg-violet-500/10 px-3 py-1 text-xs font-medium text-violet-300">
            <Sparkles className="size-3.5" aria-hidden /> IA em todo o sistema
          </span>
          <h2 className="mt-4 text-3xl font-bold tracking-tight">Uma IA que atende, consulta e ajuda você a decidir.</h2>
          <p className="mt-3 text-zinc-400">No WhatsApp e no Instagram ela responde preço e disponibilidade direto do seu cadastro, anota o pedido, manda o link de pagamento e consulta o crediário. Dentro do sistema, pergunte quanto vendeu, o que está parado no estoque ou quem está devendo. Sem limite de perguntas.</p>
        </div>
      </section>

      <section className="border-y border-white/5 bg-white/[0.02]">
        <div className="mx-auto max-w-5xl px-6 py-20">
          <h2 className="text-center text-3xl font-bold tracking-tight sm:text-4xl">O que costuma vir à parte, aqui já vem junto.</h2>
          <p className="mx-auto mt-3 max-w-2xl text-center text-zinc-400">Somando emissor de nota, delivery, chatbot e taxa do Pix, a conta de vários sistemas passa fácil da mensalidade de um só.</p>
          <div className="mt-10 overflow-hidden rounded-2xl border border-white/10">
            <div className="grid grid-cols-[1.2fr_1fr_1fr] bg-white/[0.04] px-4 py-3 text-xs font-semibold uppercase tracking-wide text-zinc-400 sm:px-6">
              <span />
              <span>Sistema comum</span>
              <span className="text-emerald-300">Caixaí</span>
            </div>
            {COMPARATIVO.map(([item, comum, nos]) => (
              <div key={item} className="grid grid-cols-[1.2fr_1fr_1fr] items-start gap-3 border-t border-white/5 px-4 py-4 text-sm sm:px-6 [&>*]:min-w-0">
                <span className="font-medium">{item}</span>
                <span className="flex items-start gap-1.5 text-zinc-500">
                  <Minus className="mt-0.5 size-4 shrink-0" aria-hidden /> {comum}
                </span>
                <span className="flex items-start gap-1.5 text-zinc-200">
                  <Check className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-hidden /> {nos}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="planos" className="bg-gradient-to-b from-zinc-950 to-zinc-900">
        <div className="mx-auto max-w-6xl px-6 py-20">
          <div className="flex flex-col items-center gap-4 text-center">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Escolha o plano da sua loja</h2>
            <p className="max-w-2xl text-zinc-400">Todo plano tem todas as funções, inclusive nota fiscal completa. Você escolhe pelo tamanho da empresa. Sem taxa de instalação; no anual, 2 meses grátis.</p>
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
                    <li key={i} className="flex items-start gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-hidden /> {i}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-8 flex items-center justify-center gap-2 text-sm text-zinc-500">
            <ShieldCheck className="size-4" aria-hidden /> Pagamento seguro pela Cakto. Dúvida sobre o plano?{" "}
            <a href={WHATS} target="_blank" rel="noreferrer" className="font-medium text-zinc-300 underline-offset-4 hover:underline">
              Fale com a gente
            </a>
            .
          </p>
          {/* letra miúda: cobrança automática e recorrente (sem teste grátis) */}
          <p className="mx-auto mt-3 max-w-3xl text-center text-xs leading-relaxed text-zinc-600">
            A assinatura é cobrada no cartão no momento da compra e depois todo mês (ou todo ano, no anual), até o cancelamento. Se a cobrança não for aprovada, o sistema avisa e segue funcionando por até 5 dias; depois, o acesso
            fica suspenso até o pagamento. Depois de assinar, crie sua conta com o mesmo e-mail usado no pagamento. Pix e boletos além da cota do plano: pacotes extra pré-pagos.
          </p>
        </div>
      </section>

      <section id="duvidas" className="mx-auto max-w-3xl px-6 py-20">
        <h2 className="text-3xl font-bold tracking-tight">Dúvidas</h2>
        <div className="mt-8 flex flex-col divide-y divide-white/10">
          {FAQ.map(([p, r]) => (
            <details key={p} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-medium marker:hidden">
                {p}
                <span className="text-xl text-zinc-500 transition group-open:rotate-45" aria-hidden>
                  +
                </span>
              </summary>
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
            <a href="#planos" onClick={rolar("planos")} className="rounded-2xl bg-emerald-500 px-6 py-3.5 font-semibold text-zinc-950 hover:bg-emerald-400">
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
          <a href="#/entrar" className="hover:text-white">
            Já sou cliente: entrar
          </a>
        </div>
      </footer>

      {/* celular: chamada fixa no rodapé */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-white/10 bg-zinc-950/95 p-3 backdrop-blur sm:hidden">
        <a href="#planos" onClick={rolar("planos")} className="flex-1 rounded-xl bg-emerald-500 py-3 text-center text-[15px] font-semibold text-zinc-950">
          Ver planos
        </a>
        <a href={WHATS} target="_blank" rel="noreferrer" aria-label="Falar no WhatsApp" className="grid w-12 place-items-center rounded-xl border border-white/15">
          <MessageCircle className="size-5" aria-hidden />
        </a>
      </div>
    </div>
  );
}
