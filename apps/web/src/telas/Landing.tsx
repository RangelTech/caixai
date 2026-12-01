import {
  ArrowRight,
  Bike,
  Bot,
  Car,
  Check,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  FileCheck2,
  Globe,
  Landmark,
  MessageCircle,
  Minus,
  MonitorSmartphone,
  Plug,
  QrCode,
  Receipt,
  ScanBarcode,
  Shirt,
  ShieldCheck,
  ShoppingBasket,
  Sparkles,
  Stethoscope,
  Store,
  TrendingUp,
  Truck,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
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

// Paleta da marca: azul petróleo bem escuro, branco e laranja para quebrar.
const LARANJA = "bg-[#FF6B1A] text-white hover:bg-[#FF8240]";

function Tela({ src, alt, className }: { src: string; alt: string; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-2xl border border-[#0B2A36]/10 bg-white shadow-[0_30px_80px_-20px_rgba(4,22,30,0.45)]", className)}>
      <div className="flex items-center gap-1.5 border-b border-zinc-100 bg-zinc-50 px-3 py-2">
        <span className="size-2.5 rounded-full bg-zinc-300" />
        <span className="size-2.5 rounded-full bg-zinc-300" />
        <span className="size-2.5 rounded-full bg-zinc-300" />
      </div>
      <img src={src} alt={alt} loading="lazy" className="block w-full" />
    </div>
  );
}

function Celular({ src, alt, className }: { src: string; alt: string; className?: string }) {
  return (
    <div className={cn("rounded-[34px] bg-[#04161E] p-2 shadow-[0_30px_80px_-20px_rgba(4,22,30,0.55)] ring-1 ring-white/10", className)}>
      <div className="relative overflow-hidden rounded-[26px] bg-white">
        <img src={src} alt={alt} loading="lazy" className="block w-full" />
      </div>
    </div>
  );
}

/** Números que dá para conferir no produto (nada de cliente inventado). */
const FATOS = [
  ["< 100 ms", "por item no caixa, com 50 mil produtos"],
  ["R$ 0", "por nota fiscal emitida"],
  ["13 bancos", "para Pix, boleto e pagamentos"],
  ["Sem limite", "de uso da IA, em todos os planos"],
] as const;

interface Passo {
  titulo: string;
  texto: string;
  img: string;
  cel?: boolean;
}
interface Ramo {
  id: string;
  nome: string;
  icone: typeof Store;
  chamada: string;
  passos: Passo[];
}

const j = (n: string) => `/site/j/${n}.webp`;

/** Jornada de cada ramo: prints reais do sistema, em ordem de uso. */
const RAMOS: Ramo[] = [
  {
    id: "food",
    nome: "Restaurante e delivery",
    icone: ChefHat,
    chamada: "Do pedido na mesa à entrega na porta, sem papel e sem comissão por pedido.",
    passos: [
      { titulo: "O cliente pede sozinho no totem", texto: "Cardápio com foto, adicionais e pagamento no Pix ou cartão. Pago, sai com senha e já cai na cozinha.", img: j("food_totem") },
      { titulo: "Ou pelo QR Code da mesa", texto: "Sem baixar aplicativo. Ele pede, chama o garçom e acompanha a conta pelo celular.", img: j("food_qr"), cel: true },
      { titulo: "O garçom lança no celular", texto: "Mapa de mesas na mão, chamado piscando na tela e comanda sem papel.", img: j("food_garcom"), cel: true },
      { titulo: "A cozinha vê tudo na tela", texto: "Chapa, bar e fritadeira recebem só o que é deles, com a observação em destaque. Sem grito, sem papel perdido.", img: j("food_cozinha") },
      { titulo: "Mesas e conta na mão", texto: "Quanto cada mesa consumiu e há quanto tempo. Divide a conta, cobra os 10% e recebe no Pix na própria mesa.", img: j("food_mesas") },
      { titulo: "Delivery no seu link, sem comissão", texto: "Cardápio online com a sua marca. Pedido pago no Pix só entra depois que o dinheiro cai.", img: j("food_pedir"), cel: true },
      { titulo: "Quadro do delivery e motoboys", texto: "Do preparo à saída: rota dos prontos no mapa, saída em lote por entregador e acerto do dia fechado.", img: j("food_delivery") },
      { titulo: "O cliente acompanha a entrega", texto: "Recebido, preparando, saiu para entrega. Ele vê tudo sem precisar ligar para a loja.", img: j("food_acompanhar"), cel: true },
    ],
  },
  {
    id: "mercado",
    nome: "Mercado e conveniência",
    icone: ShoppingBasket,
    chamada: "Fila andando no sábado, estoque batendo e nota certa na regra nova.",
    passos: [
      { titulo: "Caixa que não segura a fila", texto: "Leitor, balança e atalhos de teclado. O item aparece em menos de 100 ms e o caixa vende até sem internet.", img: j("mercado_pdv") },
      { titulo: "Estoque que se mantém sozinho", texto: "Entrada pelo XML do fornecedor, inventário, pedido de compra e aviso do que precisa repor.", img: j("mercado_estoque") },
      { titulo: "Tributação pronta para a reforma", texto: "Escolha o NCM e o sistema sugere o CEST e a tributação nova (IBS, CBS e cClassTrib). Um toque e está aplicado.", img: j("fiscal_ficha") },
      { titulo: "Contas sob controle", texto: "O que vence hoje, na semana e o que já foi pago. Pague fornecedores pelo banco, em lote, sem digitar boleto.", img: j("mercado_pagar") },
    ],
  },
  {
    id: "atacado",
    nome: "Distribuidora e atacado",
    icone: Truck,
    chamada: "Força de vendas na rua, pedido virando nota e boleto sem retrabalho.",
    passos: [
      { titulo: "Rota do vendedor no celular", texto: "Visitas do dia com mapa, carteira de clientes e a IA sugerindo o que oferecer a cada um.", img: j("atacado_vendedor"), cel: true },
      { titulo: "Pedido vira NF-e e boleto", texto: "Orçamento, separação e faturamento no mesmo quadro. Preço de atacado por quantidade e boleto registrado no seu banco.", img: j("atacado_pedidos") },
      { titulo: "Compra pela nota do fornecedor", texto: "Importe o XML: o sistema casa os itens, converte fardo em unidade, atualiza o custo e lança as duplicatas.", img: j("mercado_estoque") },
      { titulo: "Lucro real, presumido ou Simples", texto: "Modelo tributário por produto, ST, monofásico, cesta básica, SPED e Sintegra validados nos programas oficiais.", img: j("fiscal_ficha") },
    ],
  },
  {
    id: "auto",
    nome: "Oficina e revenda de veículos",
    icone: Car,
    chamada: "Ordem de serviço com foto do carro, orçamento aprovado pelo celular e estoque com FIPE.",
    passos: [
      { titulo: "Todas as OS num quadro só", texto: "Aberta, aguardando o cliente, aprovada, em execução, pronta para retirar. Ninguém pergunta \"e o meu carro?\".", img: j("oficina_os") },
      { titulo: "Foto, peças e mão de obra", texto: "Laudo técnico, fotos do veículo e orçamento somado na hora, com peças do estoque.", img: j("oficina_detalhe") },
      { titulo: "O cliente aprova pelo celular", texto: "Recebe o link no WhatsApp, vê peça por peça e aprova. Sem ligação e sem papel assinado.", img: j("oficina_orcamento"), cel: true },
      { titulo: "Revenda com tabela FIPE", texto: "Ficha completa, fotos, preço mínimo e quanto cada carro está abaixo da FIPE. Anúncio direto na sua loja online.", img: j("veiculos") },
    ],
  },
  {
    id: "clinica",
    nome: "Clínica, salão e serviços",
    icone: Stethoscope,
    chamada: "Agenda em tempo real e uma IA que marca horário pelo WhatsApp.",
    passos: [
      { titulo: "Agenda de toda a equipe", texto: "Cada profissional com sua cor e jornada. Encaixe, bloqueio e a situação de cada horário na mesma tela.", img: j("clinica_agenda") },
      { titulo: "O cliente marca sozinho", texto: "Pelo seu link ou conversando com a IA no WhatsApp, que só oferece horário livre de verdade e confirma na hora.", img: j("clinica_link"), cel: true },
    ],
  },
  {
    id: "moda",
    nome: "Loja, moda e calçados",
    icone: Shirt,
    chamada: "Loja física e loja online com o mesmo estoque.",
    passos: [
      { titulo: "Loja online pronta", texto: "Os produtos, as fotos e o estoque já aparecem no site. Frete por região e retirada na loja.", img: j("loja_vitrine") },
      { titulo: "Vende pelo celular do cliente", texto: "Site rápido no celular, com pagamento no Pix ou cartão pelo Mercado Pago.", img: j("loja_vitrine_cel"), cel: true },
      { titulo: "Caixa com grade e crediário", texto: "Tamanho e cor por variação, crediário próprio com limite, troca no caixa e comissão do vendedor.", img: j("mercado_pdv") },
    ],
  },
];

function Jornada() {
  const [ramo, setRamo] = useState(RAMOS[0]!.id);
  const [i, setI] = useState(0);
  const [pausa, setPausa] = useState(false);
  const r = RAMOS.find((x) => x.id === ramo)!;
  const p = r.passos[i]!;
  const ir = (n: number) => setI((n + r.passos.length) % r.passos.length);
  useEffect(() => {
    if (pausa) return;
    const t = setTimeout(() => setI((x) => (x + 1) % r.passos.length), 6500);
    return () => clearTimeout(t);
  }, [i, pausa, r.passos.length]);
  return (
    <div onMouseEnter={() => setPausa(true)} onMouseLeave={() => setPausa(false)}>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:justify-center sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Tipo de negócio">
        {RAMOS.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={ramo === x.id}
            onClick={() => (setRamo(x.id), setI(0))}
            className={cn("flex shrink-0 items-center gap-2 rounded-full border px-4 py-2.5 text-sm font-semibold transition", ramo === x.id ? "border-[#0B2A36] bg-[#0B2A36] text-white" : "border-zinc-200 bg-white text-[#0B2A36] hover:border-zinc-300")}
          >
            <x.icone className="size-4" aria-hidden /> {x.nome}
          </button>
        ))}
      </div>
      <p className="mt-6 text-center text-lg text-zinc-600">{r.chamada}</p>
      <div className="mt-10 grid items-center gap-10 lg:grid-cols-[360px_1fr]" role="tabpanel">
        <ol className="hidden flex-col gap-1 lg:flex">
          {r.passos.map((x, k) => (
            <li key={x.titulo}>
              <button type="button" onClick={() => setI(k)} className={cn("relative w-full rounded-2xl py-3.5 pl-14 pr-4 text-left transition", k === i ? "bg-white shadow-[0_10px_30px_-12px_rgba(4,22,30,0.25)]" : "hover:bg-white/60")}>
                <span className={cn("absolute left-4 top-3.5 grid size-7 place-items-center rounded-full text-xs font-bold", k === i ? "bg-[#FF6B1A] text-white" : "bg-zinc-200 text-zinc-600")}>{k + 1}</span>
                <span className={cn("block font-semibold", k === i ? "text-[#0B2A36]" : "text-zinc-600")}>{x.titulo}</span>
                {k === i && <span className="mt-1 block text-sm leading-relaxed text-zinc-600">{x.texto}</span>}
                {k === i && !pausa && <span key={`${ramo}-${k}`} className="absolute bottom-0 left-4 right-4 h-0.5 origin-left animate-[barra_6.5s_linear] rounded bg-[#FF6B1A]" />}
              </button>
            </li>
          ))}
        </ol>
        <div>
          <div className="relative grid min-h-[320px] place-items-center overflow-hidden rounded-3xl bg-gradient-to-br from-[#0B2A36] via-[#0E3A47] to-[#071C25] p-5 sm:min-h-[520px] sm:p-10">
            <div className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full bg-[#FF6B1A]/25 blur-3xl" />
            <div key={`${ramo}-${i}`} className="relative w-full animate-[surgir_.35s_ease-out]">
              {p.cel ? <Celular src={p.img} alt={p.titulo} className="mx-auto w-[230px] sm:w-[270px]" /> : <Tela src={p.img} alt={p.titulo} />}
            </div>
          </div>
          <div className="mt-5 flex items-start gap-4 lg:hidden">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold uppercase tracking-wider text-[#FF6B1A]">
                Passo {i + 1} de {r.passos.length}
              </div>
              <div className="mt-1 text-lg font-bold text-[#0B2A36]">{p.titulo}</div>
              <p className="mt-1 text-[15px] leading-relaxed text-zinc-600">{p.texto}</p>
            </div>
          </div>
          <div className="mt-5 flex items-center justify-between gap-4">
            <div className="flex gap-1.5">
              {r.passos.map((x, k) => (
                <button key={x.titulo} type="button" aria-label={`Passo ${k + 1}`} onClick={() => setI(k)} className={cn("h-2 rounded-full transition-all", k === i ? "w-8 bg-[#FF6B1A]" : "w-2 bg-zinc-300 hover:bg-zinc-400")} />
              ))}
            </div>
            <div className="flex gap-2">
              <button type="button" aria-label="Anterior" onClick={() => ir(i - 1)} className="grid size-11 place-items-center rounded-full border border-zinc-200 bg-white text-[#0B2A36] hover:border-zinc-300">
                <ChevronLeft className="size-5" aria-hidden />
              </button>
              <button type="button" aria-label="Próximo" onClick={() => ir(i + 1)} className="grid size-11 place-items-center rounded-full bg-[#0B2A36] text-white hover:bg-[#123947]">
                <ChevronRight className="size-5" aria-hidden />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Conversa de exemplo com a IA executando (ferramentas de ação do sistema). */
function ChatIa() {
  const msgs: { de: "eu" | "ia"; texto: string; feitos?: string[] }[] = [
    { de: "eu", texto: "Lança a conta de luz de R$ 1.840 para dia 4 e confere se o arroz está com a tributação certa da reforma." },
    {
      de: "ia",
      texto: "Pronto, resolvi as duas:",
      feitos: ["Conta a pagar lançada: Energia elétrica, R$ 1.840,00, vence 04/12", "Arroz tipo 1 5kg: apliquei alíquota zero da cesta básica nacional (cClassTrib 200003)"],
    },
    { de: "eu", texto: "Marca uma limpeza para a Helena amanhã às 15h com a Dra. Patrícia." },
    { de: "ia", texto: "Marcado. A Helena recebe a confirmação no WhatsApp.", feitos: ["Agenda: Limpeza e profilaxia, 02/12 às 15:00, Dra. Patrícia Nunes"] },
  ];
  return (
    <div className="rounded-3xl border border-white/10 bg-[#0A222C] p-4 shadow-2xl shadow-black/40 sm:p-6">
      <div className="flex items-center gap-3 border-b border-white/10 pb-4">
        <span className="grid size-9 place-items-center rounded-xl bg-[#FF6B1A]">
          <Sparkles className="size-4 text-white" aria-hidden />
        </span>
        <div>
          <div className="text-sm font-semibold">IA do Caixaí</div>
          <div className="text-xs text-emerald-300">online · faz por você</div>
        </div>
      </div>
      <div className="mt-4 flex flex-col gap-3">
        {msgs.map((m, k) => (
          <div key={k} className={cn("max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed", m.de === "eu" ? "self-end rounded-br-md bg-white text-[#0B2A36]" : "self-start rounded-bl-md bg-white/[0.06] text-zinc-100")}>
            {m.texto}
            {m.feitos && (
              <ul className="mt-2 flex flex-col gap-1.5">
                {m.feitos.map((f) => (
                  <li key={f} className="flex items-start gap-2 rounded-xl bg-emerald-400/10 px-3 py-2 text-[13px] text-emerald-200">
                    <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> {f}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const SEM_COM = [
  ["O sábado acaba e ninguém sabe quanto sobrou.", "O caixa fecha em minutos e você vê o lucro do dia antes de ir embora."],
  ["Comanda de papel some e o prato sai errado.", "O pedido vai da mesa para a tela da cozinha, com a observação em destaque."],
  ["Boleto digitado um por um no site do banco.", "Boleto e Pix saem pela API do seu banco e a baixa entra sozinha."],
  ["Nota fiscal com medo de multa e de reforma tributária.", "NCM, CEST e IBS/CBS sugeridos pelo próprio sistema, sem planilha."],
  ["Cliente esperando resposta no WhatsApp.", "A IA responde, anota o pedido e manda o link de pagamento na hora."],
] as const;

const HISTORIAS = [
  {
    nome: "Rafael, hamburgueria",
    antes: "Perdia pedido na correria de sexta e pagava comissão em cada entrega.",
    depois: "Hoje o totem e o QR da mesa mandam tudo direto para a chapa, e o delivery roda no link próprio dele. A comissão virou margem.",
  },
  {
    nome: "Cláudia, supermercado",
    antes: "Descobria que faltava arroz quando o cliente reclamava na gôndola.",
    depois: "A nota do fornecedor entra pelo XML, o estoque baixa a cada venda e a IA avisa o que repor antes de faltar.",
  },
  {
    nome: "Marcos, distribuidora",
    antes: "Passava a tarde de segunda digitando pedido do vendedor e boleto no banco.",
    depois: "O vendedor lança o pedido na rua, o escritório fatura com um clique e NF-e e boleto vão juntos para o cliente.",
  },
] as const;

const FISCAL = [
  ["Cupom fiscal (NFC-e)", "Direto na SEFAZ, inclusive em contingência quando a internet cai."],
  ["NF-e de produto", "Faturamento de pedido, devolução, carta de correção e cancelamento."],
  ["NFS-e de serviço", "Para oficina, clínica, salão e prestador de serviço."],
  ["Reforma tributária", "IBS, CBS e cClassTrib sugeridos pelo NCM, já na tabela oficial."],
  ["Todos os regimes", "MEI, Simples Nacional, Lucro Presumido e Lucro Real."],
  ["Entrada de notas", "Importa o XML do fornecedor, casa os itens e lança estoque, custo e contas."],
] as const;

const FINANCEIRO = [
  { icone: QrCode, titulo: "Pix direto no seu banco", texto: "Inter, Sicoob, Banco do Brasil, Itaú, Bradesco e outros. O dinheiro cai na conta da empresa e a venda fecha sozinha." },
  { icone: Receipt, titulo: "Boleto por API, enviado ao cliente", texto: "Gere o boleto sem entrar no banco e mande por WhatsApp e e-mail. Quando o cliente paga, a baixa entra sozinha." },
  { icone: Landmark, titulo: "Conciliação automática", texto: "O extrato entra três vezes ao dia e casa com o que você recebeu. Sobra só o que precisa do seu olho." },
  { icone: Wallet, titulo: "Mercado Pago nativo", texto: "Pix, maquininha Point integrada ao caixa e link de pagamento enviado ao cliente em um toque." },
  { icone: Truck, titulo: "Pague fornecedores em lote", texto: "Boletos, Pix e TED num arquivo só. Você aprova no banco e o retorno dá baixa nas contas." },
  { icone: TrendingUp, titulo: "Fluxo de caixa e relatórios", texto: "O que entra, o que sai e o que vence, por dia. Pergunte à IA e ela responde com o número." },
] as const;

const CANAIS = [
  { icone: ScanBarcode, titulo: "Frente de caixa", texto: "Leitor, balança, gaveta e impressora. Vende sem internet." },
  { icone: MonitorSmartphone, titulo: "Totem de autoatendimento", texto: "O cliente escolhe, paga e retira com senha." },
  { icone: QrCode, titulo: "Cardápio no QR da mesa", texto: "Pede sem app e chama o garçom pelo celular." },
  { icone: Bike, titulo: "Delivery próprio", texto: "Seu link, taxa por bairro e motoboy na rota." },
  { icone: Globe, titulo: "Loja online pronta", texto: "Seu site de vendas com estoque e frete." },
  { icone: MessageCircle, titulo: "WhatsApp e Instagram", texto: "A IA atende, vende e cobra em todos os canais." },
] as const;

/** Comparativo genérico (o que costuma vir à parte), sem citar marca. */
const COMPARATIVO = [
  ["Emissor de nota fiscal", "Mensalidade à parte ou cobrança por nota", "Incluso, sem limite de notas"],
  ["Delivery e cardápio online", "Outro sistema ou comissão por pedido", "Incluso, sem comissão"],
  ["Atendimento no WhatsApp", "Chatbot pago à parte", "IA inclusa, sem limite"],
  ["IA que executa tarefas", "Não existe ou só tira dúvida", "Lança, cadastra, marca e confere por você"],
  ["Vender sem internet", "Nem sempre", "Sim, com nota em contingência"],
  ["Pix e boleto", "Pelo intermediador, com taxa", "Direto no seu banco"],
] as const;

const FAQ = [
  ["Preciso instalar alguma coisa?", "Não. O Caixaí abre no navegador, no computador, tablet ou celular. Para o caixa vender sem internet e usar impressora e balança, instale o aplicativo de computador, que baixa da própria tela do sistema."],
  ["A IA faz mesmo as coisas por mim?", "Faz. Peça em português: lançar uma conta, cadastrar um cliente ou produto, marcar um horário, gerar um link de pagamento ou acertar a tributação de um produto. Ela mostra o que vai fazer, você confirma e está feito. E ela só mexe no que o seu usuário pode mexer."],
  ["Posso usar a minha própria IA?", "Pode. A IA da casa vem inclusa e sem limite. Se preferir, conecte a sua conta do Claude, ChatGPT, Gemini ou OpenRouter na tela de IA."],
  ["Está pronto para a reforma tributária?", "Sim. Pelo NCM do produto o sistema sugere a tributação nova (IBS, CBS e cClassTrib) com base na LC 214/2025 e na tabela oficial, além do CEST. Vale para MEI, Simples, Presumido e Real."],
  ["Funciona sem internet?", "Sim. O caixa instalado vende, imprime e emite a nota em contingência. Quando a internet volta, tudo sincroniza com a nuvem."],
  ["O dinheiro do Pix passa pelo Caixaí?", "Não. Você escolhe: Pix direto na API do seu banco, pelo Mercado Pago da sua empresa ou pela sua chave Pix. Em todos os casos o dinheiro cai direto na sua conta."],
  ["E boleto?", "Pelo seu banco, com registro, envio ao cliente por WhatsApp e e-mail e baixa automática. Sem API, use o arquivo de remessa e retorno em 17 bancos."],
  ["Já uso outro sistema. Como faço a troca?", "Cadastre os produtos importando a nota do fornecedor (XML) e chame a gente no WhatsApp: ajudamos na implantação e na configuração da nota fiscal."],
  ["O que muda de um plano para o outro?", "Só o porte: quantas lojas, caixas e usuários, e quantos Pix e boletos pelo banco por mês. Todas as funções estão em todos os planos."],
  ["Posso cancelar quando quiser?", "Sim. Sem fidelidade: a assinatura mensal pode ser cancelada a qualquer momento. A anual sai com 2 meses de desconto."],
] as const;

/** Página de venda do Caixaí (quem não está logado cai aqui). */
export function Landing() {
  const [anual, setAnual] = useState(false);
  return (
    <div className="min-h-dvh bg-white pb-20 text-[#0B2A36] sm:pb-0">
      <style>{`@keyframes barra{from{transform:scaleX(0)}to{transform:scaleX(1)}}@keyframes surgir{from{opacity:0;transform:translateY(12px) scale(.985)}to{opacity:1;transform:none}}`}</style>

      <header className="sticky top-0 z-30 border-b border-white/5 bg-[#061A22]/90 text-white backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <a href="#/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <span className="flex size-8 items-center justify-center rounded-lg bg-[#FF6B1A] text-white">
              <Store className="size-4" aria-hidden />
            </span>
            Caixaí
          </a>
          <nav className="hidden items-center gap-7 text-sm text-zinc-300 lg:flex">
            {[
              ["jornadas", "Para o seu negócio"],
              ["ia", "IA"],
              ["fiscal", "Fiscal"],
              ["financeiro", "Financeiro"],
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
            <a href="#planos" onClick={rolar("planos")} className={cn("hidden rounded-xl px-4 py-2 text-sm font-semibold sm:block", LARANJA)}>
              Assinar agora
            </a>
          </div>
        </div>
      </header>

      {/* HERO */}
      <section className="relative overflow-hidden bg-[#061A22] text-white">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_60%_at_70%_0%,rgba(20,90,110,0.55),transparent_70%)]" />
        <div className="pointer-events-none absolute -left-40 top-40 size-[480px] rounded-full bg-[#FF6B1A]/10 blur-3xl" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-14 px-4 pb-20 pt-14 sm:px-6 lg:grid-cols-[1fr_1.1fr] lg:pb-28 lg:pt-20">
          <div className="flex flex-col gap-7">
            <span className="flex w-fit items-center gap-2 rounded-full border border-[#FF6B1A]/40 bg-[#FF6B1A]/10 px-3.5 py-1.5 text-xs font-semibold text-[#FFB184]">
              <Sparkles className="size-3.5" aria-hidden /> Gestão completa com uma IA que trabalha por você
            </span>
            <h1 className="text-[40px] font-extrabold leading-[1.02] tracking-tight sm:text-6xl lg:text-[68px]">
              Com gestão,
              <br />
              você vai <span className="text-[#FF6B1A]">mais longe.</span>
            </h1>
            <p className="max-w-xl text-lg leading-relaxed text-zinc-300">
              Caixa, nota fiscal, estoque, financeiro, delivery, loja online e atendimento no WhatsApp num sistema só. E uma IA que não fica só explicando: ela faz o trabalho chato por você.
            </p>
            <div className="flex flex-wrap gap-3">
              <a href="#planos" onClick={rolar("planos")} className={cn("flex items-center gap-2 rounded-2xl px-7 py-4 text-[15px] font-bold shadow-lg shadow-[#FF6B1A]/25 transition", LARANJA)}>
                Ver planos <ArrowRight className="size-4" aria-hidden />
              </a>
              <a href="#jornadas" onClick={rolar("jornadas")} className="rounded-2xl border border-white/20 px-7 py-4 text-[15px] font-semibold text-white transition hover:bg-white/5">
                Ver o sistema por dentro
              </a>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-zinc-400">
              {["Sem fidelidade", "Sem taxa de instalação", "Do MEI ao Lucro Real"].map((t) => (
                <span key={t} className="flex items-center gap-1.5">
                  <Check className="size-4 text-[#FF6B1A]" aria-hidden /> {t}
                </span>
              ))}
            </div>
          </div>
          <div className="relative">
            <Tela src={j("food_mesas")} alt="Mapa de mesas do restaurante no Caixaí" />
            <Celular src={j("food_qr")} alt="Cardápio no celular pelo QR da mesa" className="absolute -bottom-12 -left-4 hidden w-[150px] sm:block lg:-left-10 lg:w-[170px]" />
            <div className="absolute -right-2 -top-6 hidden items-center gap-3 rounded-2xl bg-white px-4 py-3 text-[#0B2A36] shadow-xl sm:flex">
              <span className="grid size-9 place-items-center rounded-full bg-emerald-100 text-emerald-700">
                <QrCode className="size-4" aria-hidden />
              </span>
              <div>
                <div className="text-xs text-zinc-500">Pix recebido no seu banco</div>
                <div className="text-sm font-bold">R$ 119,18 · mesa 10</div>
              </div>
            </div>
            <div className="absolute -bottom-8 right-4 hidden items-center gap-3 rounded-2xl bg-[#0B2A36] px-4 py-3 text-white shadow-xl ring-1 ring-white/10 sm:flex">
              <span className="grid size-9 place-items-center rounded-full bg-[#FF6B1A]">
                <Sparkles className="size-4" aria-hidden />
              </span>
              <div>
                <div className="text-xs text-zinc-400">IA do Caixaí</div>
                <div className="text-sm font-semibold">Conta lançada e tributação corrigida.</div>
              </div>
            </div>
          </div>
        </div>
        <div className="relative border-t border-white/10">
          <dl className="mx-auto grid max-w-7xl grid-cols-2 px-4 sm:px-6 lg:grid-cols-4">
            {FATOS.map(([n, t], k) => (
              <div key={n} className={cn("py-7", k > 0 && "lg:border-l lg:border-white/10 lg:pl-8", k % 2 === 1 && "border-l border-white/10 pl-5 lg:pl-8")}>
                <dt className="text-3xl font-extrabold tracking-tight text-white">{n}</dt>
                <dd className="mt-1 text-sm text-zinc-400">{t}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* SEM GESTÃO x COM GESTÃO */}
      <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-3xl text-center">
          <span className="text-sm font-bold uppercase tracking-wider text-[#FF6B1A]">Sem gestão, você não sai do lugar</span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">O mesmo negócio. Outro dono.</h2>
          <p className="mt-4 text-lg text-zinc-600">A diferença entre a loja que cresce e a que só sobrevive quase nunca é o produto. É saber o que está acontecendo, na hora.</p>
        </div>
        <div className="mt-14 overflow-hidden rounded-3xl border border-zinc-200">
          <div className="grid grid-cols-2 bg-zinc-50 text-sm font-bold">
            <div className="flex items-center gap-2 px-5 py-4 text-zinc-500 sm:px-8">
              <X className="size-4" aria-hidden /> Sem gestão
            </div>
            <div className="flex items-center gap-2 border-l border-zinc-200 bg-[#0B2A36] px-5 py-4 text-white sm:px-8">
              <Check className="size-4 text-[#FF6B1A]" aria-hidden /> Com o Caixaí
            </div>
          </div>
          {SEM_COM.map(([sem, com]) => (
            <div key={sem} className="grid grid-cols-2 border-t border-zinc-200 text-[15px]">
              <div className="px-5 py-5 text-zinc-500 sm:px-8">{sem}</div>
              <div className="border-l border-zinc-200 px-5 py-5 font-medium sm:px-8">{com}</div>
            </div>
          ))}
        </div>
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {HISTORIAS.map((h) => (
            <div key={h.nome} className="flex flex-col rounded-3xl bg-[#F3F6F7] p-7">
              <div className="text-sm font-bold text-[#FF6B1A]">{h.nome}</div>
              <p className="mt-3 text-zinc-500 line-through decoration-zinc-300">{h.antes}</p>
              <p className="mt-3 text-[15px] font-medium leading-relaxed">{h.depois}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-center text-xs text-zinc-400">Histórias ilustrativas, montadas com as funções reais do sistema.</p>
      </section>

      {/* JORNADAS POR RAMO */}
      <section id="jornadas" className="bg-[#F3F6F7]">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-3xl text-center">
            <span className="text-sm font-bold uppercase tracking-wider text-[#FF6B1A]">Telas reais do sistema</span>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">Veja a jornada do seu negócio.</h2>
            <p className="mt-4 text-lg text-zinc-600">Escolha o seu ramo e acompanhe, passo a passo, como o dia funciona com o Caixaí.</p>
          </div>
          <div className="mt-12">
            <Jornada />
          </div>
        </div>
      </section>

      {/* IA */}
      <section id="ia" className="relative overflow-hidden bg-[#061A22] text-white">
        <div className="pointer-events-none absolute -right-40 top-0 size-[520px] rounded-full bg-[#FF6B1A]/10 blur-3xl" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-14 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-28">
          <div>
            <span className="flex w-fit items-center gap-2 rounded-full bg-[#FF6B1A]/15 px-3.5 py-1.5 text-xs font-semibold text-[#FFB184]">
              <Bot className="size-3.5" aria-hidden /> Inteligência artificial em todo o sistema
            </span>
            <h2 className="mt-5 text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">
              Uma IA que não só responde.
              <br />
              <span className="text-[#FF6B1A]">Ela faz.</span>
            </h2>
            <p className="mt-5 text-lg leading-relaxed text-zinc-300">
              Não sabe onde fica a tela? Ficou com dúvida em algum imposto? Peça em português. Ela lança a conta, cadastra o cliente, marca o horário, gera o link de pagamento e acerta a tributação do produto. Você só confirma.
            </p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              {[
                { icone: CircleCheck, t: "Executa por você", d: "Não mostra o caminho: faz, dentro das permissões do seu usuário." },
                { icone: TrendingUp, t: "Guia o seu negócio", d: "Quanto vendeu, o que está parado, quem está devendo e o que repor." },
                { icone: MessageCircle, t: "Atende os seus clientes", d: "WhatsApp e Instagram: preço, pedido, agendamento e link de pagamento." },
                { icone: Plug, t: "Ou conecte a sua", d: "IA da casa inclusa e sem limite, ou use seu Claude, ChatGPT ou Gemini." },
              ].map((x) => (
                <div key={x.t} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                  <x.icone className="size-5 text-[#FF6B1A]" aria-hidden />
                  <div className="mt-3 font-bold">{x.t}</div>
                  <p className="mt-1 text-sm leading-relaxed text-zinc-400">{x.d}</p>
                </div>
              ))}
            </div>
          </div>
          <ChatIa />
        </div>
      </section>

      {/* FISCAL */}
      <section id="fiscal" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <div className="grid items-center gap-14 lg:grid-cols-[1fr_1.15fr]">
          <div>
            <span className="flex w-fit items-center gap-2 rounded-full bg-[#0B2A36] px-3.5 py-1.5 text-xs font-semibold text-white">
              <FileCheck2 className="size-3.5 text-[#FF6B1A]" aria-hidden /> 100% preparado para a nova legislação
            </span>
            <h2 className="mt-5 text-3xl font-extrabold tracking-tight sm:text-5xl">Reforma tributária? Já está aqui dentro.</h2>
            <p className="mt-4 text-lg text-zinc-600">Nota fiscal de produto, de serviço e cupom fiscal direto na SEFAZ, sem pagar emissor à parte e sem cobrança por nota.</p>
            <div className="mt-8 grid gap-x-8 gap-y-6 sm:grid-cols-2">
              {FISCAL.map(([t, d]) => (
                <div key={t} className="flex gap-3">
                  <CircleCheck className="mt-0.5 size-5 shrink-0 text-[#FF6B1A]" aria-hidden />
                  <div>
                    <div className="font-bold">{t}</div>
                    <p className="mt-0.5 text-sm leading-relaxed text-zinc-600">{d}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="relative">
            <div className="absolute -inset-4 rounded-[32px] bg-gradient-to-br from-[#0B2A36] to-[#0E3A47] sm:-inset-8" />
            <Tela src={j("fiscal_reforma")} alt="Ficha do produto com a tributação da reforma sugerida pelo NCM" className="relative" />
          </div>
        </div>
      </section>

      {/* FINANCEIRO */}
      <section id="financeiro" className="bg-[#0B2A36] text-white">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <div className="max-w-3xl">
            <span className="text-sm font-bold uppercase tracking-wider text-[#FF6B1A]">Financeiro ligado ao banco</span>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">Seu dinheiro vai direto para a sua conta. E se confere sozinho.</h2>
            <p className="mt-4 text-lg text-zinc-300">Entrada de notas, contas, conciliação e cobrança, tudo automático. Pare de entrar no internet banking para gerar boleto ou conferir extrato.</p>
          </div>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FINANCEIRO.map((r) => (
              <div key={r.titulo} className="rounded-3xl border border-white/10 bg-white/[0.04] p-7 transition hover:border-[#FF6B1A]/40">
                <div className="grid size-11 place-items-center rounded-xl bg-[#FF6B1A]/15">
                  <r.icone className="size-5 text-[#FF6B1A]" aria-hidden />
                </div>
                <div className="mt-5 text-lg font-bold">{r.titulo}</div>
                <p className="mt-2 text-[15px] leading-relaxed text-zinc-400">{r.texto}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CANAIS */}
      <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-3xl text-center">
          <span className="text-sm font-bold uppercase tracking-wider text-[#FF6B1A]">Venda onde o cliente estiver</span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">Um estoque. Todos os canais.</h2>
          <p className="mt-4 text-lg text-zinc-600">O que vende no balcão, na mesa, no totem, no delivery, na loja online ou no WhatsApp cai no mesmo caixa e baixa o mesmo estoque.</p>
        </div>
        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CANAIS.map((c) => (
            <div key={c.titulo} className="flex gap-4 rounded-3xl border border-zinc-200 p-6 transition hover:border-[#0B2A36]/30 hover:shadow-[0_20px_40px_-24px_rgba(4,22,30,0.35)]">
              <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[#0B2A36]">
                <c.icone className="size-5 text-white" aria-hidden />
              </div>
              <div>
                <div className="font-bold">{c.titulo}</div>
                <p className="mt-1 text-sm leading-relaxed text-zinc-600">{c.texto}</p>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-10 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-sm font-semibold text-zinc-400">
          <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">Conecta com</span>
          {["Mercado Pago", "Inter", "Itaú", "Bradesco", "Banco do Brasil", "Sicoob", "SEFAZ", "WhatsApp", "Instagram", "Claude", "ChatGPT", "Gemini"].map((n) => (
            <span key={n}>{n}</span>
          ))}
        </div>
      </section>

      {/* COMPARATIVO */}
      <section className="bg-[#F3F6F7]">
        <div className="mx-auto max-w-5xl px-4 py-20 sm:px-6 lg:py-24">
          <h2 className="text-center text-3xl font-extrabold tracking-tight sm:text-4xl">O que costuma vir à parte, aqui já vem junto.</h2>
          <p className="mx-auto mt-3 max-w-2xl text-center text-zinc-600">Some emissor de nota, delivery, chatbot e taxa do Pix: a conta de vários sistemas passa fácil da mensalidade de um só.</p>
          <div className="mt-10 overflow-hidden rounded-3xl border border-zinc-200 bg-white">
            <div className="grid grid-cols-[1.1fr_1fr_1fr] bg-zinc-50 px-4 py-3 text-xs font-bold uppercase tracking-wide text-zinc-500 sm:px-6">
              <span />
              <span>Sistema comum</span>
              <span className="text-[#FF6B1A]">Caixaí</span>
            </div>
            {COMPARATIVO.map(([item, comum, nos]) => (
              <div key={item} className="grid grid-cols-[1.1fr_1fr_1fr] items-start gap-3 border-t border-zinc-100 px-4 py-4 text-sm sm:px-6 [&>*]:min-w-0">
                <span className="font-semibold">{item}</span>
                <span className="flex items-start gap-1.5 text-zinc-500">
                  <Minus className="mt-0.5 size-4 shrink-0" aria-hidden /> {comum}
                </span>
                <span className="flex items-start gap-1.5 font-medium">
                  <Check className="mt-0.5 size-4 shrink-0 text-[#FF6B1A]" aria-hidden /> {nos}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* PLANOS */}
      <section id="planos" className="bg-[#061A22] text-white">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <div className="flex flex-col items-center gap-4 text-center">
            <h2 className="text-3xl font-extrabold tracking-tight sm:text-5xl">Escolha o plano da sua empresa</h2>
            <p className="max-w-2xl text-lg text-zinc-300">Todo plano tem todas as funções, inclusive nota fiscal e IA sem limite. Você escolhe pelo porte. Sem taxa de instalação; no anual, 2 meses grátis.</p>
            <div className="flex rounded-2xl border border-white/10 bg-white/5 p-1" role="group" aria-label="Período">
              {[false, true].map((a) => (
                <button key={String(a)} type="button" onClick={() => setAnual(a)} className={cn("rounded-xl px-5 py-2 text-sm font-semibold transition", anual === a ? "bg-white text-[#0B2A36]" : "text-zinc-400 hover:text-white")}>
                  {a ? "Anual · 2 meses grátis" : "Mensal"}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-12 grid gap-6 sm:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
            {PLANOS.map((p) => (
              <div key={p.id} className={cn("flex flex-col rounded-3xl border p-8", p.destaque ? "border-[#FF6B1A] bg-[#FF6B1A]/[0.07] shadow-xl shadow-[#FF6B1A]/10" : "border-white/10 bg-white/[0.03]")}>
                {p.destaque && <span className="mb-4 w-fit rounded-full bg-[#FF6B1A] px-3 py-1 text-xs font-bold text-white">Mais escolhido</span>}
                <div className="text-xl font-bold">{p.nome}</div>
                <div className="text-sm text-zinc-400">{p.para}</div>
                <div className="mt-6 flex items-baseline gap-1">
                  <span className="text-4xl font-extrabold tracking-tight">{reais(anual ? Math.round(p.anual / 12) : p.mensal)}</span>
                  <span className="text-zinc-400">/mês</span>
                </div>
                <div className="mt-1 h-5 text-sm text-zinc-500">{anual ? `${reais(p.anual)} por ano` : ""}</div>
                <a
                  href={anual ? p.checkout.anual : p.checkout.mensal}
                  target="_blank"
                  rel="noreferrer"
                  className={cn("mt-6 rounded-2xl px-5 py-3.5 text-center text-[15px] font-bold transition", p.destaque ? LARANJA : "bg-white text-[#0B2A36] hover:bg-zinc-200")}
                >
                  {`Assinar o ${p.nome}`}
                </a>
                <ul className="mt-8 flex flex-col gap-3 text-[15px] text-zinc-300">
                  {p.itens.map((i) => (
                    <li key={i} className="flex items-start gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-[#FF6B1A]" aria-hidden /> {i}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-8 flex flex-wrap items-center justify-center gap-2 text-sm text-zinc-400">
            <ShieldCheck className="size-4" aria-hidden /> Pagamento seguro pela Cakto. Dúvida sobre o plano?{" "}
            <a href={WHATS} target="_blank" rel="noreferrer" className="font-medium text-white underline-offset-4 hover:underline">
              Fale com a gente
            </a>
          </p>
          {/* letra miúda: cobrança automática e recorrente (sem teste grátis) */}
          <p className="mx-auto mt-3 max-w-3xl text-center text-xs leading-relaxed text-zinc-500">
            A assinatura é cobrada no cartão no momento da compra e depois todo mês (ou todo ano, no anual), até o cancelamento. Se a cobrança não for aprovada, o sistema avisa e segue funcionando por até 5 dias; depois, o acesso
            fica suspenso até o pagamento. Depois de assinar, crie sua conta com o mesmo e-mail usado no pagamento. Pix e boletos além da cota do plano: pacotes extra pré-pagos.
          </p>
        </div>
      </section>

      {/* DÚVIDAS */}
      <section id="duvidas" className="mx-auto max-w-3xl px-4 py-20 sm:px-6 lg:py-28">
        <h2 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Dúvidas</h2>
        <div className="mt-8 flex flex-col divide-y divide-zinc-200">
          {FAQ.map(([p, r]) => (
            <details key={p} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-semibold marker:hidden">
                {p}
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#F3F6F7] text-lg text-[#0B2A36] transition group-open:rotate-45 group-open:bg-[#FF6B1A] group-open:text-white" aria-hidden>
                  +
                </span>
              </summary>
              <p className="mt-3 leading-relaxed text-zinc-600">{r}</p>
            </details>
          ))}
        </div>
      </section>

      {/* CTA FINAL */}
      <section className="px-4 pb-20 sm:px-6">
        <div className="relative mx-auto max-w-7xl overflow-hidden rounded-[32px] bg-[#0B2A36] px-6 py-16 text-center text-white sm:px-12 sm:py-20">
          <div className="pointer-events-none absolute -right-20 -top-20 size-80 rounded-full bg-[#FF6B1A]/25 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 -left-10 size-72 rounded-full bg-[#1D6A80]/40 blur-3xl" />
          <h2 className="relative text-3xl font-extrabold tracking-tight sm:text-5xl">
            Sem gestão, você não vai.
            <br />
            <span className="text-[#FF6B1A]">Com gestão, você vai mais longe.</span>
          </h2>
          <p className="relative mx-auto mt-5 max-w-xl text-lg text-zinc-300">Assine, importe seus produtos pela nota do fornecedor e abra o caixa. A gente ajuda na implantação pelo WhatsApp.</p>
          <div className="relative mt-8 flex flex-wrap justify-center gap-3">
            <a href="#planos" onClick={rolar("planos")} className={cn("rounded-2xl px-7 py-4 font-bold", LARANJA)}>
              Escolher meu plano
            </a>
            <a href={WHATS} target="_blank" rel="noreferrer" className="rounded-2xl border border-white/20 px-7 py-4 font-semibold hover:bg-white/5">
              Falar com um especialista
            </a>
          </div>
        </div>
      </section>

      <footer className="border-t border-zinc-200">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-8 text-sm text-zinc-500 sm:flex-row sm:px-6">
          <span>Caixaí · um produto Rangel Tech</span>
          <div className="flex gap-5">
            <a href="#/termos" className="hover:text-[#0B2A36]">
              Termos
            </a>
            <a href="#/privacidade" className="hover:text-[#0B2A36]">
              Privacidade
            </a>
            <a href="#/entrar" className="hover:text-[#0B2A36]">
              Já sou cliente: entrar
            </a>
          </div>
        </div>
      </footer>

      {/* celular: chamada fixa no rodapé */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-white/10 bg-[#061A22]/95 p-3 backdrop-blur sm:hidden">
        <a href="#planos" onClick={rolar("planos")} className={cn("flex-1 rounded-xl py-3 text-center text-[15px] font-bold", LARANJA)}>
          Ver planos
        </a>
        <a href={WHATS} target="_blank" rel="noreferrer" aria-label="Falar no WhatsApp" className="grid w-12 place-items-center rounded-xl border border-white/15 text-white">
          <MessageCircle className="size-5" aria-hidden />
        </a>
      </div>
    </div>
  );
}
