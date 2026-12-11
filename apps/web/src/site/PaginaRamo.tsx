/**
 * Página de um ramo (spec 73 §7b): de cara, a copy com a tela real ao lado e tudo o que o sistema já faz naquele negócio;
 * depois a jornada interativa pessoa por pessoa; a IA trabalhando no ramo; e a chamada para falar com um especialista.
 */
import { ArrowRight, Check, CreditCard, MessageCircle, Sparkles } from "lucide-react";
import { MAQUININHAS_COMPATIVEIS } from "../ui/maquininhasCompativeis";
import { useEffect } from "react";
import { SocioAoVivo } from "./SocioDemo";
import { Celular, BotaoDemo, Cabecalho, Rodape, Tela, irPara } from "./Moldura";
import { CONTEUDO } from "./conteudoRamo";
import { Jornada } from "./Jornada";
import { RAMOS } from "./ramos";
import { DORES_RAMO, noSeuNegocio, SEU_NEGOCIO } from "./doresRamo";

export function PaginaRamo({ id }: { id: string }) {
  const r = RAMOS.find((x) => x.id === id) ?? RAMOS[0]!;
  const ct = CONTEUDO[r.id]!;
  const dores = DORES_RAMO[r.id];
  useEffect(() => {
    window.scrollTo(0, 0);
    document.title = `Gesthor para ${r.nome.toLowerCase()}`;
  }, [r.id, r.nome]);
  const outros = RAMOS.filter((x) => x.id !== r.id);
  const total = ct.recursos.reduce((s, g) => s + g.itens.length, 0);
  return (
    <div className="min-h-dvh bg-white pb-20 text-[#111113] sm:pb-0">
      <Cabecalho />

      {/* abertura: a copy e a tela real ao lado */}
      <section className="relative overflow-hidden bg-[#0A0A0C] text-white">
        <img src={r.fotos[0]} alt="" className="absolute inset-0 size-full object-cover opacity-20" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0A0A0C] via-[#0A0A0C]/92 to-[#0A0A0C]/70" />
        <div className="pointer-events-none absolute -right-40 top-10 size-[520px] rounded-full bg-[#2ECF94]/15 blur-3xl" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:py-24">
          <div>
            <span className="flex w-fit items-center gap-2 rounded-full border border-[#2ECF94]/40 bg-[#2ECF94]/10 px-3.5 py-1.5 text-xs font-semibold text-[#8EEBC4]">
              <r.icone className="size-3.5" aria-hidden /> Gesthor para {r.nome.toLowerCase()}
            </span>
            <h1 className="mt-6 text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl xl:text-6xl">{r.titulo}</h1>
            <p className="mt-6 text-lg leading-relaxed text-zinc-300">{r.chamada}</p>
            <ul className="mt-7 grid gap-2.5 sm:grid-cols-2">
              {r.destaques.map((d) => (
                <li key={d} className="flex items-start gap-2 text-[15px] text-zinc-200">
                  <Check className="mt-0.5 size-4 shrink-0 text-[#2ECF94]" aria-hidden /> {d}
                </li>
              ))}
            </ul>
            <div className="mt-9 flex flex-wrap gap-3">
              <BotaoDemo />
              <a href="#planos" onClick={irPara("planos")} className="inline-flex items-center rounded-2xl border border-white/20 px-7 py-4 text-[15px] font-semibold text-white transition hover:bg-white/5">
                Assinar agora
              </a>
              <a href="#jornada" onClick={(e) => (e.preventDefault(), document.getElementById("jornada")?.scrollIntoView({ behavior: "smooth" }))} className="inline-flex items-center gap-2 rounded-2xl border border-white/20 px-7 py-4 text-[15px] font-semibold hover:bg-white/5">
                Ver a jornada <ArrowRight className="size-4" aria-hidden />
              </a>
            </div>
          </div>
          <figure className="relative pb-10 lg:pb-14 lg:pl-10">
            <Tela src={ct.capa.tela} alt={ct.capa.legenda} />
            {ct.capa.cel && <Celular src={ct.capa.cel} alt="" className="absolute -bottom-2 left-0 w-[30%] max-w-[190px] -rotate-2 lg:-left-4" />}
            <figcaption className="mt-5 pl-[34%] text-sm text-zinc-400 lg:pl-[30%]">{ct.capa.legenda} Telas reais.</figcaption>
          </figure>
        </div>
      </section>
      {/* O Sócio trabalhando (spec 94 §5.7) */}
      <section className="bg-[#0A0A0C] text-white">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-2 lg:py-24">
          <div>
            <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">O Sócio</span>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">Um sócio que trabalha {noSeuNegocio(r.id)}.</h2>
            <p className="mt-5 text-lg leading-relaxed text-zinc-300">{r.ia.frase} E faz o trabalho chato por você: cadastra a planilha, lança a nota, cobra quem deve e te diz se deu lucro.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <BotaoDemo />
            </div>
          </div>
          <SocioAoVivo />
        </div>
      </section>

      {/* números */}
      <section className="border-b border-zinc-200 bg-white">
        <div className="mx-auto grid max-w-7xl gap-px bg-zinc-200 sm:grid-cols-3">
          {ct.numeros.map(([n, t]) => (
            <div key={n} className="bg-white px-6 py-8 sm:px-8">
              <div className="text-3xl font-extrabold tracking-tight text-[#111113] sm:text-4xl">{n}</div>
              <div className="mt-1 text-[15px] text-zinc-600">{t}</div>
            </div>
          ))}
        </div>
      </section>

      {/* as três dores do ramo: problema → como resolve → resultado (spec 89 §4.3) */}
      {dores && (
        <section aria-label="Os problemas que o Gesthor resolve" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-24">
          <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">O que tira o seu sono</span>
          <h2 className="mt-3 max-w-3xl text-3xl font-extrabold tracking-tight sm:text-4xl">Os problemas de {r.nome.toLowerCase()}. E como o Sócio resolve.</h2>
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {dores.map((d) => (
              <article key={d.dor} className="flex flex-col rounded-3xl border border-zinc-200 bg-white p-7">
                <p className="text-xl font-extrabold leading-snug tracking-tight">{d.dor}</p>
                <p className="mt-4 flex-1 text-[15px] leading-relaxed text-zinc-600">{d.como}</p>
                <p className="mt-6 flex items-center gap-2 text-sm font-bold">
                  <Check className="size-4 text-[#2ECF94]" aria-hidden /> {d.fim}
                </p>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* tudo que já faz */}
      <section className="bg-[#F4F4F5]">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-24">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div className="max-w-3xl">
              <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Tudo incluso, em todo plano</span>
              <h2 className="mt-2 text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl">Tudo que {SEU_NEGOCIO[r.id] ?? "o seu negócio"} precisa já está aqui.</h2>
            </div>
            <p className="max-w-sm text-[15px] leading-relaxed text-zinc-600">
              <strong className="text-[#111113]">{total} recursos</strong> prontos no primeiro dia. Você não compra módulo: o plano muda só pelo tamanho da empresa e pelo suporte.
            </p>
          </div>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {ct.recursos.map((g) => (
              <div key={g.grupo} className="rounded-3xl border border-zinc-200/70 bg-white p-6 transition hover:-translate-y-0.5 hover:shadow-[0_20px_50px_-30px_rgba(4,22,30,0.4)]">
                <div className="flex items-center gap-3">
                  <span className="grid size-10 place-items-center rounded-xl bg-[#111113]">
                    <g.icone className="size-5 text-white" aria-hidden />
                  </span>
                  <span className="font-bold">{g.grupo}</span>
                </div>
                <ul className="mt-5 flex flex-col gap-2.5">
                  {g.itens.map((it) => (
                    <li key={it} className="flex items-start gap-2 text-[14.5px] leading-snug text-zinc-700">
                      <Check className="mt-0.5 size-4 shrink-0 text-[#2ECF94]" aria-hidden /> {it}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      <Jornada pessoas={r.pessoas} id={r.id} />

      <MaquininhaNoRamo id={r.id} />

      {/* a IA neste ramo */}
      <section className="bg-[#0A0A0C] text-white">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-28">
          <div>
            <span className="flex w-fit items-center gap-2 rounded-full bg-[#2ECF94]/15 px-3.5 py-1.5 text-xs font-semibold text-[#8EEBC4]">
              <Sparkles className="size-3.5" aria-hidden /> O Sócio {noSeuNegocio(r.id)}
            </span>
            <h2 className="mt-5 text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl">Ele conhece o seu negócio melhor que qualquer consultor.</h2>
            <p className="mt-5 text-lg leading-relaxed text-zinc-300">
              O Sócio tem os dados do seu sistema: vendas, estoque, clientes, contas e agenda. {r.ia.frase} Para você, ele tira o relatório, aponta o que está parado, quem está devendo, e faz o que você pedir, com a sua confirmação.
            </p>
            <ul className="mt-6 grid gap-3">
              {["Atende o seu cliente no WhatsApp e no Instagram", "Responde com os números reais da empresa", "Executa: lança conta, cadastra, marca, gera link de pagamento"].map((t) => (
                <li key={t} className="flex items-start gap-2.5 text-[15px] text-zinc-200">
                  <Check className="mt-0.5 size-4 shrink-0 text-[#2ECF94]" aria-hidden /> {t}
                </li>
              ))}
            </ul>
            <p className="mt-6 flex items-center gap-2 text-sm text-zinc-500">
              <MessageCircle className="size-4" aria-hidden /> Telas reais, numa empresa de demonstração.
            </p>
          </div>
          <div className="grid gap-4">
            <Tela src={r.ia.atendimento} alt={`IA atendendo um cliente de ${r.nome.toLowerCase()}`} />
            {r.ia.chat && <Tela src={r.ia.chat} alt="IA respondendo ao dono com os números da empresa" className="hidden sm:block lg:ml-16" />}
          </div>
        </div>
      </section>

      {/* chamada */}
      <section className="px-4 py-20 sm:px-6">
        <div className="relative mx-auto grid max-w-7xl items-center gap-10 overflow-hidden rounded-[32px] bg-[#111113] px-6 py-14 text-white sm:px-12 lg:grid-cols-[1fr_auto]">
          <div className="pointer-events-none absolute -right-20 -top-20 size-80 rounded-full bg-[#2ECF94]/25 blur-3xl" />
          <div className="relative">
            <h2 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Comece hoje. O Sócio arruma tudo com você.</h2>
            <p className="mt-4 max-w-xl text-lg text-zinc-300">3 dias grátis, sem fidelidade. Manda a planilha de produtos e clientes e ele cadastra; no primeiro dia você já está vendendo.</p>
          </div>
          <div className="relative flex flex-wrap gap-3">
            <BotaoDemo />
            <a href="#planos" onClick={irPara("planos")} className="inline-flex items-center rounded-2xl border border-white/20 px-7 py-4 text-[15px] font-semibold text-white transition hover:bg-white/5">
              Assinar agora
            </a>
          </div>
        </div>
      </section>

      {/* outros ramos */}
      <section className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <h2 className="text-2xl font-extrabold tracking-tight">Veja também</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {outros.map((o) => (
            <a key={o.id} href={`#/solucoes/${o.id}`} className="group flex items-center gap-4 rounded-2xl border border-zinc-200 p-5 transition hover:border-[#111113]/30">
              <span className="grid size-11 place-items-center rounded-xl bg-[#111113]">
                <o.icone className="size-5 text-white" aria-hidden />
              </span>
              <span className="flex-1 font-semibold">{o.nome}</span>
              <ArrowRight className="size-4 text-zinc-400 transition group-hover:translate-x-1 group-hover:text-[#2ECF94]" aria-hidden />
            </a>
          ))}
        </div>
      </section>
      <Rodape />
    </div>
  );
}

/** Onde a maquininha entra no dia a dia de cada ramo. */
const MAQUININHA_RAMO: Record<string, string> = {
  food: "Na conta da mesa, no balcão e no totem: o valor vai para a maquininha e a comanda fecha quando aprova.",
  mercado: "Cada caixa com a sua maquininha. Crédito ou débito sai do caixa direto para ela, sem a operadora digitar valor.",
  atacado: "No faturamento do pedido, o valor vai para a maquininha do balcão. Aprovou, o pedido fatura com a nota.",
  auto: "Fechou a OS ou a venda do veículo, o valor vai para a maquininha, com as parcelas que o cliente escolheu.",
  clinica: "Terminou o atendimento, a recepção cobra na maquininha e o agendamento fica pago.",
  moda: "Na venda e no crediário: o valor e as parcelas vão para a maquininha, e a troca devolve pelo mesmo caminho.",
  farmacia: "A pré-venda do balcão chega ao caixa e o cartão vai direto para a maquininha, sem redigitar.",
  academia: "Mensalidade na recepção: o valor vai para a maquininha e o aluno já fica em dia na catraca.",
  eletronicos: "Venda parcelada e OS da assistência cobradas na maquininha, com as parcelas certas.",
};

function MaquininhaNoRamo({ id }: { id: string }) {
  const frase = MAQUININHA_RAMO[id] ?? MAQUININHA_RAMO.mercado!;
  return (
    <section className="bg-[#F4F4F5]">
      <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1fr] lg:py-24">
        <div>
          <span className="inline-flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[#2ECF94]">
            <CreditCard className="size-4" aria-hidden /> Maquininha integrada
          </span>
          <h2 className="mt-3 text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl">A maquininha que você já tem, ligada ao sistema.</h2>
          <p className="mt-5 text-lg leading-relaxed text-zinc-600">{frase} A taxa do cartão continua a do seu contrato e o dinheiro cai na sua conta.</p>
          <a href="#maquininhas" onClick={irPara("maquininhas")} className="mt-7 inline-flex items-center gap-2 text-[15px] font-bold text-[#111113] hover:text-[#2ECF94]">
            Ver todos os modelos compatíveis <ArrowRight className="size-4" aria-hidden />
          </a>
        </div>
        <div className="flex flex-wrap gap-2">
          {MAQUININHAS_COMPATIVEIS.map((a) => (
            <span key={a.nome} className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-4 py-2 text-sm font-semibold text-[#111113]">
              <Check className="size-3.5 text-emerald-600" aria-hidden /> {a.nome}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
