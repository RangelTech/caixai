/**
 * Seções da home que viraram experiência (spec 73 §7b): a IA ajudando o dono (cenários com a tela real), o financeiro
 * ligado aos bancos (vitrine de telas + logos), o suporte com a equipe e onde a empresa fica (mapa).
 */
import { BarChart3, Building2, CalendarCheck, CircleCheck, Clock, CreditCard, FileCheck2, HandCoins, Landmark, Lightbulb, ListChecks, MapPin, MessageCircle, MousePointerClick, Plug, QrCode, Receipt, Settings2, Store, TrendingUp, Truck, Wallet, Wrench, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../ui/base";
import { BotaoDemo, Tela, WHATS_DEMO } from "./Moldura";
import { RAMOS } from "./ramos";
import { ADQUIRENTES_EM_BREVE, MAQUININHAS_COMPATIVEIS } from "../ui/maquininhasCompativeis";

interface ItemVitrine {
  icone: LucideIcon;
  titulo: string;
  texto: string;
  img: string;
  /** a pergunta feita (cenários da IA) */
  fala?: string;
}

/** Abas à esquerda, tela à direita, troca sozinha a cada 7 s (para quando o mouse está em cima). */
function Vitrine({ itens, escuro }: { itens: ItemVitrine[]; escuro?: boolean }) {
  const [i, setI] = useState(0);
  const [parado, setParado] = useState(false);
  const [ciclo, setCiclo] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (parado) return;
    timer.current = setTimeout(() => setI((x) => (x + 1) % itens.length), 7000);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [i, parado, itens.length, ciclo]);
  const escolher = (k: number) => {
    setI(k);
    setCiclo((c) => c + 1);
  };
  const at = itens[i]!;
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)] lg:gap-12" onMouseEnter={() => setParado(true)} onMouseLeave={() => setParado(false)}>
      <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
        {itens.map((x, k) => (
          <button
            key={x.titulo}
            type="button"
            onClick={() => escolher(k)}
            className={cn(
              "relative min-w-[230px] shrink-0 overflow-hidden rounded-2xl p-4 text-left transition lg:min-w-0 lg:p-5",
              k === i ? (escuro ? "bg-white/[0.08] ring-1 ring-white/15" : "bg-white shadow-[0_20px_50px_-30px_rgba(4,22,30,0.45)] ring-1 ring-zinc-200") : escuro ? "hover:bg-white/[0.04]" : "hover:bg-white/70",
            )}
          >
            <span className="flex items-center gap-3">
              <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", k === i ? "bg-[#2ECF94] text-[#0A0A0C]" : escuro ? "bg-white/10 text-zinc-300" : "bg-[#111113]/10 text-[#111113]")}>
                <x.icone className="size-4" aria-hidden />
              </span>
              <span className={cn("font-bold", escuro ? "text-white" : "text-[#111113]")}>{x.titulo}</span>
            </span>
            <span className={cn("mt-2 block text-sm leading-relaxed", k === i ? "lg:block" : "hidden lg:hidden", escuro ? "text-zinc-400" : "text-zinc-600")}>{x.texto}</span>
            {k === i && !parado && <span key={`${i}-${ciclo}`} className="absolute inset-x-0 bottom-0 h-0.5 origin-left animate-[encher_7s_linear] bg-[#2ECF94]" />}
          </button>
        ))}
      </div>
      <div>
        {at.fala && (
          <div className="mb-4 flex justify-end">
            <span className="max-w-[85%] rounded-2xl rounded-br-md bg-[#2ECF94] px-4 py-2.5 text-[15px] font-medium text-[#0A0A0C] shadow-lg">“{at.fala}”</span>
          </div>
        )}
        <div key={at.img} className="animate-[surgir_.4s_ease-out]">
          <Tela src={at.img} alt={at.titulo} />
        </div>
        <p className={cn("mt-3 text-sm lg:hidden", escuro ? "text-zinc-400" : "text-zinc-600")}>{at.texto}</p>
      </div>
    </div>
  );
}

export const ANIMACOES_HOME = "@keyframes encher{from{transform:scaleX(0)}to{transform:scaleX(1)}}";

const c = (ramo: string, n: string) => `/site/c/${ramo}/${n}.webp`;

const CENARIOS_IA: ItemVitrine[] = [
  { icone: BarChart3, titulo: "O relatório em segundos", texto: "Total, ticket médio, os produtos que mais vendem e a forma de pagamento mais usada, numa tabela.", img: c("supermercado", "22_ia_relatorio"), fala: "Me faz um resumo das vendas deste mês." },
  { icone: Lightbulb, titulo: "Ideias com os seus números", texto: "Ela olha o que vende, o que está parado e os horários fracos, e sugere ações práticas para a semana.", img: c("supermercado", "23_ia_dicas"), fala: "Me dá 3 ideias para vender mais nesta semana." },
  { icone: TrendingUp, titulo: "Onde o dinheiro entra", texto: "Mesas, delivery e totem lado a lado, com a leitura do que o número quer dizer.", img: c("food", "dono_ia"), fala: "Quanto vendi em cada canal nos últimos 7 dias?" },
  { icone: HandCoins, titulo: "Quem está devendo", texto: "Boletos vencidos por cliente, com o valor, e o link de pagamento se você pedir.", img: c("distribuidora", "dono_ia"), fala: "Quem está com boleto vencido?" },
  { icone: CircleCheck, titulo: "E ela faz por você", texto: "Lança a conta, cadastra o cliente, muda o preço, marca o horário. Você só confirma.", img: c("supermercado", "24_ia_faz"), fala: "Lança a conta de energia de R$ 486,90 para o dia 10." },
];

/** A IA: consultora do dono + atendente do cliente. */
export function SecaoIa() {
  const [r, setR] = useState(0);
  const ramo = RAMOS[r]!;
  return (
    <section id="ia" className="relative overflow-hidden bg-[#0A0A0C] text-white">
      <div className="pointer-events-none absolute -left-40 top-20 size-[520px] rounded-full bg-[#2ECF94]/10 blur-3xl" />
      <div className="relative mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <div className="grid items-end gap-8 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <span className="flex w-fit items-center gap-2 rounded-full bg-[#2ECF94]/15 px-3.5 py-1.5 text-xs font-semibold text-[#8EEBC4]">
              <Lightbulb className="size-3.5" aria-hidden /> O Sócio
            </span>
            <h2 className="mt-5 text-4xl font-extrabold leading-[1.02] tracking-tight sm:text-6xl">
              Ele conhece o seu negócio.
              <br />
              <span className="text-[#2ECF94]">Quem melhor para te ajudar a decidir?</span>
            </h2>
          </div>
          <p className="text-lg leading-relaxed text-zinc-300">
            Ele tem todos os dados do seu sistema: cada venda, cada produto, cada conta, cada cliente. Sabe o seu momento, o que está dando certo e onde você está perdendo dinheiro. Pergunte como perguntaria a um sócio que entende de comércio.
          </p>
        </div>
        <div className="mt-14">
          <Vitrine itens={CENARIOS_IA} escuro />
        </div>

        {/* atendimento ao cliente, por ramo */}
        <div className="mt-24 grid items-center gap-12 lg:grid-cols-[1fr_1.15fr]">
          <div>
            <span className="text-sm font-bold uppercase tracking-wider text-[#8EEBC4]">E no WhatsApp e no Instagram</span>
            <h3 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">Ela atende o seu cliente como você atenderia.</h3>
            <p className="mt-4 text-lg leading-relaxed text-zinc-300">Responde preço e estoque do seu cadastro, anota pedido, calcula entrega, marca horário e manda o link de pagamento. Quando não sabe, chama alguém da equipe. Escolha o ramo e veja a conversa real:</p>
            <div className="mt-6 flex flex-wrap gap-2">
              {RAMOS.map((x, k) => (
                <button key={x.id} type="button" onClick={() => setR(k)} className={cn("flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-semibold transition", k === r ? "bg-[#2ECF94] text-[#0A0A0C]" : "bg-white/10 text-zinc-300 hover:bg-white/15")}>
                  <x.icone className="size-4" aria-hidden /> {x.curto}
                </button>
              ))}
            </div>
            <p className="mt-5 text-sm text-zinc-400">{ramo.ia.frase}</p>
          </div>
          <div key={ramo.id} className="animate-[surgir_.35s_ease-out]">
            <Tela src={ramo.ia.atendimento} alt={`IA atendendo um cliente de ${ramo.nome.toLowerCase()}`} />
          </div>
        </div>

        <div className="mt-20 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icone: CircleCheck, t: "Executa por você", d: "Faz dentro das permissões do seu usuário, sempre com a sua confirmação." },
            { icone: TrendingUp, t: "Consultora do dono", d: "Relatório, comparação e conselho com os números reais da empresa." },
            { icone: MessageCircle, t: "Atendente do cliente", d: "WhatsApp e Instagram: preço, pedido, horário e link de pagamento." },
            { icone: Plug, t: "Ou conecte a sua", d: "IA da casa inclusa, ou use o seu Claude, ChatGPT ou Gemini." },
          ].map((x) => (
            <div key={x.t} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <x.icone className="size-5 text-[#2ECF94]" aria-hidden />
              <div className="mt-3 font-bold">{x.t}</div>
              <p className="mt-1 text-sm leading-relaxed text-zinc-400">{x.d}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const TELAS_FINANCEIRO: ItemVitrine[] = [
  { icone: Landmark, titulo: "Conecte o seu banco", texto: "Diga o que você quer (Pix, boleto automático, conferir extrato, pagar contas) e a lista mostra os bancos que fazem, com a dificuldade e o tempo de cada um.", img: c("bancos", "b02_lista_bancos") },
  { icone: ListChecks, titulo: "O passo a passo do seu banco", texto: "Onde entrar no internet banking, quais permissões marcar e o que trazer de volta. As credenciais ficam cifradas.", img: c("bancos", "b04_passo_a_passo") },
  { icone: FileCheck2, titulo: "Extrato conferido", texto: "O extrato entra sozinho (ou pelo arquivo OFX). O que bateu com vendas e contas casa sozinho; o resto fica para você identificar.", img: c("bancos", "b09_conferir_extrato") },
  { icone: Plug, titulo: "Banco fora da lista? Funciona", texto: "Boleto por arquivo em 17 bancos (Caixa, Santander, Sicredi, Banrisul...), Pix pela sua chave e extrato em OFX.", img: c("bancos", "b05_nao_esta_na_lista") },
  { icone: Settings2, titulo: "Cada caixa recebe do seu jeito", texto: "Pix pelo banco, pelo Mercado Pago ou pela sua chave; cartão direto na maquininha que você já tem (Stone, Cielo, Rede, Getnet, PagBank) ou na Point. A ordem vira atalho no caixa.", img: c("supermercado", "05_formas") },
  { icone: QrCode, titulo: "Pix na tela do caixa", texto: "O operador escolhe Pix e o cliente paga no QR com o valor certo. Pela API do banco a venda fecha sozinha.", img: c("supermercado", "07_pagamento") },
  { icone: Receipt, titulo: "Boleto e contas a receber", texto: "Boletos pela API do seu banco, por cliente: a vencer, vencidos e pagos. O retorno do banco dá baixa sozinho.", img: c("distribuidora", "financeiro_receber") },
  { icone: Truck, titulo: "Contas a pagar em lote", texto: "Fornecedores e despesas por vencimento. Um arquivo para o banco paga tudo e o retorno baixa as contas.", img: c("distribuidora", "financeiro_pagar") },
  { icone: Wallet, titulo: "Crediário próprio", texto: "Parcelas por cliente, limite, atraso e lembrete pelo WhatsApp. Recebe no caixa ou pelo link.", img: c("roupas", "crediario") },
  { icone: Store, titulo: "Fechamento conferido", texto: "Cada caixa com o esperado, o contado e a diferença. O gerente confere e marca como conferido.", img: c("supermercado", "11_fechamentos") },
];

const LOGOS: [string, string][] = [
  ["bb", "Banco do Brasil"],
  ["bradesco", "Bradesco"],
  ["itau", "Itaú"],
  ["santander", "Santander"],
  ["caixa", "Caixa"],
  ["inter", "Inter"],
  ["sicoob", "Sicoob"],
  ["sicredi", "Sicredi"],
  ["banrisul", "Banrisul"],
  ["unicred", "Unicred"],
  ["mercadopago", "Mercado Pago"],
  ["pix", "Pix"],
];

/** Bancos e Pix: os três jeitos de receber, as telas do financeiro e os bancos conectados. */
export function SecaoBancos() {
  return (
    <section id="bancos" className="bg-[#F4F4F5]">
      <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <div className="grid items-end gap-8 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Financeiro ligado ao seu banco</span>
            <h2 className="mt-3 text-4xl font-extrabold leading-[1.02] tracking-tight sm:text-6xl">O dinheiro cai na sua conta. E se confere sozinho.</h2>
          </div>
          <p className="text-lg leading-relaxed text-zinc-600">Sem intermediário segurando o seu dinheiro e sem taxa nossa por transação. Pix pela sua chave é de graça; pela API do banco, a baixa é automática.</p>
        </div>

        <div className="mt-12 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[
            { icone: QrCode, t: "Pix pela sua chave", tag: "Sem taxa", d: "QR Code com o valor certo na tela do caixa, gerado com a sua chave. O operador confirma que caiu. Quantos quiser, sem limite." },
            { icone: Landmark, t: "Pix e boleto pela API do banco", tag: "Baixa automática", d: "Conectado ao seu banco: o Pix confirma sozinho, o boleto vai por WhatsApp e o retorno dá baixa." },
            { icone: Wallet, t: "Mercado Pago integrado", tag: "Pix, Point e link", d: "Pix, maquininha Point ligada ao caixa e link de pagamento enviado ao cliente em um toque." },
            { icone: Plug, t: "A maquininha que você já tem", tag: "Stone, Cielo, Rede e mais", d: "Smart POS de qualquer adquirente ligada ao caixa e ao faturamento: o valor vai sozinho e a venda fecha quando aprova. A taxa continua a do seu contrato." },
          ].map((x) => (
            <div key={x.t} className="rounded-3xl border border-zinc-200 bg-white p-7">
              <div className="flex items-center justify-between">
                <span className="grid size-12 place-items-center rounded-2xl bg-[#111113]">
                  <x.icone className="size-5 text-white" aria-hidden />
                </span>
                <span className="rounded-full bg-[#2ECF94]/10 px-3 py-1 text-xs font-bold text-[#2ECF94]">{x.tag}</span>
              </div>
              <div className="mt-5 text-xl font-bold">{x.t}</div>
              <p className="mt-2 text-[15px] leading-relaxed text-zinc-600">{x.d}</p>
            </div>
          ))}
        </div>

        <div className="mt-20">
          <h3 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Veja o financeiro por dentro.</h3>
          <p className="mt-2 text-zinc-600">Telas reais de empresas de demonstração.</p>
          <div className="mt-8">
            <Vitrine itens={TELAS_FINANCEIRO} />
          </div>
        </div>

        <div className="mt-20 rounded-[28px] bg-white p-7 ring-1 ring-zinc-200 sm:p-10">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
            <div>
              <div className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Bancos e meios de pagamento</div>
              <div className="mt-1 text-xl font-extrabold">Trabalha com o banco que você já usa.</div>
            </div>
            <span className="text-sm text-zinc-500">e também Safra, Cresol e Ailos</span>
          </div>
          <div className="mt-8 grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {LOGOS.map(([arq, nome]) => (
              <div key={arq} className="group flex h-24 flex-col items-center justify-center gap-2 rounded-2xl border border-zinc-100 bg-white px-4 transition hover:border-zinc-200 hover:shadow-sm" title={nome}>
                <img src={`/site/bancos/${arq}.svg`} alt="" loading="lazy" className="max-h-8 max-w-full object-contain opacity-70 grayscale transition group-hover:opacity-100 group-hover:grayscale-0" />
                <span className="text-[11px] font-semibold text-zinc-500">{nome}</span>
              </div>
            ))}
          </div>
          <p className="mt-6 text-sm text-zinc-500">Pix e boleto por API nos bancos com integração; pagamento de fornecedores por arquivo. Marcas pertencem aos seus donos e aparecem só para indicar compatibilidade.</p>
        </div>
      </div>
    </section>
  );
}

/** Maquininha integrada (Smart POS pela ConnectTEF): o valor vai do caixa para a maquininha que o cliente já tem. */
export function SecaoMaquininhas() {
  const passos = [
    { n: "1", t: "O caixa escolhe cartão", d: "No caixa, no faturamento do pedido ou no contas a receber. Escolhe a maquininha, crédito ou débito e as parcelas." },
    { n: "2", t: "O valor aparece na maquininha", d: "Ninguém digita nada. O cliente só aproxima ou insere o cartão." },
    { n: "3", t: "Aprovou, a venda fecha", d: "O Gesthor recebe a resposta e conclui a venda, emite a nota e dá baixa. Recusou, o motivo aparece na tela." },
  ];
  return (
    <section id="maquininhas" className="bg-[#0A0A0C] text-white">
      <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.1fr]">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-[#2ECF94]/30 bg-[#2ECF94]/10 px-3 py-1 text-xs font-bold text-[#3BE0A3]">
              <CreditCard className="size-3.5" aria-hidden /> Maquininha integrada
            </span>
            <h2 className="mt-4 text-4xl font-extrabold leading-[1.02] tracking-tight sm:text-6xl">
              Fique com a sua maquininha. <span className="text-[#2ECF94]">O Gesthor conversa com ela.</span>
            </h2>
            <p className="mt-5 text-lg leading-relaxed text-zinc-300">Smart POS da Stone, Cielo, Rede, Getnet, PagBank, Mercado Pago e mais 14 adquirentes ligada direto ao sistema. Sem trocar de contrato: a taxa do cartão continua a que você já negociou e o dinheiro cai na sua conta, como hoje.</p>
            <ol className="mt-8 flex flex-col gap-5">
              {passos.map((p) => (
                <li key={p.n} className="flex gap-4">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#2ECF94] text-sm font-extrabold">{p.n}</span>
                  <span>
                    <span className="block font-bold">{p.t}</span>
                    <span className="mt-1 block text-[15px] leading-relaxed text-zinc-400">{p.d}</span>
                  </span>
                </li>
              ))}
            </ol>
            <BotaoDemo className="mt-9">Ver funcionando com a minha maquininha</BotaoDemo>
          </div>
          <Tela src="/site/c/supermercado/smartpos_pdv_credito.webp" alt="Caixa do supermercado mandando o valor para a maquininha" />
        </div>

        <div className="mt-20 rounded-[28px] border border-white/10 bg-white/[0.03] p-7 sm:p-10">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
            <div>
              <div className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Maquininhas compatíveis</div>
              <div className="mt-1 text-xl font-extrabold">Confira o modelo na etiqueta atrás da sua.</div>
            </div>
            <span className="text-sm text-zinc-400">Em breve: {ADQUIRENTES_EM_BREVE.join(", ")}</span>
          </div>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {MAQUININHAS_COMPATIVEIS.map((a) => (
              <div key={a.nome} className="rounded-2xl border border-white/10 bg-[#111113]/60 p-4">
                <div className="flex items-center gap-2 font-bold">
                  <CircleCheck className="size-4 text-emerald-400" aria-hidden /> {a.nome}
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {a.modelos.map((m) => (
                    <span key={m} className="rounded-lg bg-white/5 px-2 py-0.5 text-xs text-zinc-300">
                      {m}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-6 text-sm text-zinc-500">Precisa ser maquininha smart (com tela e loja de aplicativos). A liberação do aplicativo é pedida por nós à adquirente; o prazo depende dela. Marcas pertencem aos seus donos e aparecem só para indicar compatibilidade.</p>
        </div>
      </div>
    </section>
  );
}

/** Suporte: os quatro jeitos de atender e fotos discretas da equipe. */
export function SecaoSuporte() {
  return (
    <section id="suporte" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
      <div className="grid gap-12 lg:grid-cols-[1.05fr_1fr] lg:items-center">
        <div>
          <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Gente de verdade do seu lado</span>
          <h2 className="mt-3 text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl">Suporte do tamanho da sua empresa.</h2>
          <p className="mt-4 text-lg text-zinc-600">Uma loja de bairro e uma rede de lojas não precisam do mesmo atendimento. O plano acompanha o seu porte, e a equipe que implanta é a mesma que desenvolve.</p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {[
              { icone: MessageCircle, t: "Chat e WhatsApp", d: "Gente que conhece o sistema respondendo, em todos os planos." },
              { icone: MousePointerClick, t: "Acesso remoto", d: "O especialista conecta no seu computador e resolve com você vendo." },
              { icone: Wrench, t: "Implantação e treinamento", d: "Cadastro, impressora, balança e equipe treinada, com data marcada." },
              { icone: Building2, t: "Suporte presencial", d: "Para empresas grandes, a nossa equipe vai até você." },
            ].map((x) => (
              <div key={x.t} className="rounded-3xl bg-[#F4F4F5] p-6">
                <span className="grid size-11 place-items-center rounded-2xl bg-[#111113]">
                  <x.icone className="size-5 text-white" aria-hidden />
                </span>
                <div className="mt-4 text-lg font-bold">{x.t}</div>
                <p className="mt-1.5 text-[15px] leading-relaxed text-zinc-600">{x.d}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <figure className="col-span-2 overflow-hidden rounded-3xl">
            <img src="/site/amb/suporte_treino.webp" alt="Treinamento da equipe do cliente em sala" loading="lazy" className="aspect-[16/9] w-full object-cover" />
          </figure>
          <figure className="overflow-hidden rounded-3xl">
            <img src="/site/amb/suporte_remoto.webp" alt="Especialista atendendo pelo computador" loading="lazy" className="aspect-[4/3] w-full object-cover" />
          </figure>
          <figure className="overflow-hidden rounded-3xl">
            <img src="/site/amb/suporte_implantacao.webp" alt="Técnico implantando o caixa numa loja" loading="lazy" className="aspect-[4/3] w-full object-cover" />
          </figure>
          <p className="col-span-2 text-sm text-zinc-500">Treinamento em sala, implantação no local e atendimento remoto. Em dias úteis, começamos a tratar o seu pedido em até 24 horas úteis; o que para a venda vem primeiro.</p>
        </div>
      </div>
    </section>
  );
}

/** Onde a Rangel Tech fica: endereço, horário e mapa. */
export function SecaoSobre() {
  return (
    <section id="sobre" className="bg-[#F4F4F5]">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.3fr] lg:items-center lg:py-24">
        <div>
          <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Onde estamos</span>
          <h2 className="mt-3 text-4xl font-extrabold tracking-tight sm:text-5xl">Uma empresa de verdade, com endereço.</h2>
          <p className="mt-4 text-lg text-zinc-600">O Gesthor é feito pela Rangel Tech, em Goiânia. Atendemos o Brasil todo pelo WhatsApp e pelo acesso remoto, e vamos até você quando o plano inclui.</p>
          <ul className="mt-8 grid gap-4 text-[15px]">
            <li className="flex gap-3">
              <MapPin className="mt-0.5 size-5 shrink-0 text-[#2ECF94]" aria-hidden />
              <span>
                <strong>Rangel Tech</strong>
                <br />
                Av. Rio Grande do Sul, 343, sala 03, Setor Campinas
                <br />
                Goiânia, GO · CEP 74520-070
              </span>
            </li>
            <li className="flex gap-3">
              <Clock className="mt-0.5 size-5 shrink-0 text-[#2ECF94]" aria-hidden /> Segunda a sexta, das 8h às 18h · sábado, das 8h às 12h
            </li>
            <li className="flex gap-3">
              <CalendarCheck className="mt-0.5 size-5 shrink-0 text-[#2ECF94]" aria-hidden /> Visita e demonstração com hora marcada
            </li>
          </ul>
          <div className="mt-8 flex flex-wrap gap-3">
            <BotaoDemo>Agendar uma conversa</BotaoDemo>
            <a href="https://www.openstreetmap.org/?mlat=-16.66757&mlon=-49.29071#map=17/-16.66757/-49.29071" target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-2xl border border-zinc-300 px-6 py-4 text-[15px] font-semibold hover:bg-white">
              <MapPin className="size-4" aria-hidden /> Abrir no mapa
            </a>
          </div>
        </div>
        <div className="overflow-hidden rounded-[28px] ring-1 ring-zinc-200">
          <iframe
            title="Mapa: Rangel Tech, Setor Campinas, Goiânia"
            src="https://www.openstreetmap.org/export/embed.html?bbox=-49.2987%2C-16.6725%2C-49.2827%2C-16.6627&layer=mapnik&marker=-16.66757%2C-49.29071"
            className="block h-[380px] w-full border-0 lg:h-[460px]"
            loading="lazy"
          />
        </div>
      </div>
    </section>
  );
}

export { WHATS_DEMO };
