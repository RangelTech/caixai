/** Página de um ramo (spec 73 §7): o dia de cada pessoa do negócio, com prints reais, e a IA trabalhando naquele ramo. */
import { ArrowRight, Check, MessageCircle, Sparkles } from "lucide-react";
import { useEffect } from "react";
import { cn } from "../ui/base";
import { ANIMACOES, Carrossel } from "./Carrossel";
import { BotaoDemo, Cabecalho, Rodape, Tela, irPara } from "./Moldura";
import { RAMOS } from "./ramos";

export function PaginaRamo({ id }: { id: string }) {
  const r = RAMOS.find((x) => x.id === id) ?? RAMOS[0]!;
  useEffect(() => {
    window.scrollTo(0, 0);
    document.title = `Caixaí para ${r.nome.toLowerCase()}`;
  }, [r.id, r.nome]);
  const outros = RAMOS.filter((x) => x.id !== r.id);
  return (
    <div className="min-h-dvh bg-white pb-20 text-[#0B2A36] sm:pb-0">
      <style>{ANIMACOES}</style>
      <Cabecalho />

      {/* abertura com a foto do ambiente */}
      <section className="relative overflow-hidden bg-[#061A22] text-white">
        <img src={r.fotos[0]} alt="" className="absolute inset-0 size-full object-cover opacity-35" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#061A22] via-[#061A22]/85 to-[#061A22]/30" />
        <div className="relative mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <span className="flex w-fit items-center gap-2 rounded-full border border-[#FF6B1A]/40 bg-[#FF6B1A]/10 px-3.5 py-1.5 text-xs font-semibold text-[#FFB184]">
            <r.icone className="size-3.5" aria-hidden /> Caixaí para {r.nome.toLowerCase()}
          </span>
          <h1 className="mt-6 max-w-3xl text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl">{r.titulo}</h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-zinc-300">{r.chamada}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <BotaoDemo />
            <a href="#planos" onClick={irPara("planos")} className="rounded-2xl border border-white/20 px-7 py-4 text-[15px] font-semibold hover:bg-white/5">
              Ver planos
            </a>
          </div>
          <div className="mt-10 flex flex-wrap gap-2">
            {r.destaques.map((d) => (
              <span key={d} className="flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-2 text-sm">
                <Check className="size-4 text-[#FF6B1A]" aria-hidden /> {d}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* fotos do ambiente: o cliente se vê ali */}
      {r.fotos.length > 1 && (
        <section className="mx-auto max-w-7xl px-4 pt-14 sm:px-6">
          <div className={cn("grid gap-4", r.fotos.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
            {r.fotos.slice(1, 4).map((f) => (
              <img key={f} src={f} alt="" loading="lazy" className="aspect-[4/3] w-full rounded-3xl object-cover" />
            ))}
          </div>
        </section>
      )}

      {/* uma jornada por pessoa */}
      {r.pessoas.map((p, k) => (
        <section key={p.quem} className={k % 2 ? "bg-[#F3F6F7]" : "bg-white"}>
          <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:py-20">
            <div className="max-w-3xl">
              <span className="text-sm font-bold uppercase tracking-wider text-[#FF6B1A]">{p.quem}</span>
              <h2 className="mt-2 text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">{p.frase}</h2>
            </div>
            <div className="mt-10">
              <Carrossel passos={p.passos} rotulo={p.quem} />
            </div>
          </div>
        </section>
      ))}

      {/* a IA neste ramo */}
      <section className="bg-[#061A22] text-white">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-2">
          <div>
            <span className="flex w-fit items-center gap-2 rounded-full bg-[#FF6B1A]/15 px-3.5 py-1.5 text-xs font-semibold text-[#FFB184]">
              <Sparkles className="size-3.5" aria-hidden /> IA no seu {r.curto.toLowerCase()}
            </span>
            <h2 className="mt-5 text-3xl font-extrabold tracking-tight sm:text-4xl">Ela atende o seu cliente e trabalha por você.</h2>
            <p className="mt-4 text-lg leading-relaxed text-zinc-300">{r.ia.frase} Dentro do sistema, você pergunta e ela responde com os números reais da sua empresa, ou faz por você: lança conta, cadastra, marca horário, gera link de pagamento.</p>
            <p className="mt-4 flex items-center gap-2 text-sm text-zinc-400">
              <MessageCircle className="size-4" aria-hidden /> Telas reais: a conversa ao lado é a IA respondendo com o cadastro desta empresa de demonstração.
            </p>
          </div>
          <div className="grid gap-4">
            <Tela src={r.ia.atendimento} alt={`IA atendendo um cliente de ${r.nome.toLowerCase()}`} />
            {r.ia.chat && <Tela src={r.ia.chat} alt="IA respondendo ao dono com os números da empresa" className="hidden sm:block" />}
          </div>
        </div>
      </section>

      {/* chamada */}
      <section className="px-4 py-20 sm:px-6">
        <div className="relative mx-auto max-w-7xl overflow-hidden rounded-[32px] bg-[#0B2A36] px-6 py-14 text-center text-white sm:px-12">
          <div className="pointer-events-none absolute -right-20 -top-20 size-80 rounded-full bg-[#FF6B1A]/25 blur-3xl" />
          <h2 className="relative text-3xl font-extrabold tracking-tight sm:text-4xl">Quer ver isso com os seus produtos?</h2>
          <p className="relative mx-auto mt-4 max-w-xl text-lg text-zinc-300">Um especialista mostra o Caixaí funcionando no seu tipo de negócio, sem compromisso.</p>
          <BotaoDemo className="relative mt-8" />
        </div>
      </section>

      {/* outros ramos */}
      <section className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <h2 className="text-2xl font-extrabold tracking-tight">Veja também</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {outros.map((o) => (
            <a key={o.id} href={`#/solucoes/${o.id}`} className="group flex items-center gap-4 rounded-2xl border border-zinc-200 p-5 transition hover:border-[#0B2A36]/30">
              <span className="grid size-11 place-items-center rounded-xl bg-[#0B2A36]">
                <o.icone className="size-5 text-white" aria-hidden />
              </span>
              <span className="flex-1 font-semibold">{o.nome}</span>
              <ArrowRight className="size-4 text-zinc-400 transition group-hover:translate-x-1 group-hover:text-[#FF6B1A]" aria-hidden />
            </a>
          ))}
        </div>
      </section>
      <Rodape />
    </div>
  );
}
