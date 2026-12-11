/**
 * O Sócio trabalhando, na primeira dobra da landing (spec 94 §5.7): pedidos reais do dono (planilha, nota, imposto,
 * receita, cobrança) e o que o Sócio faz com cada um. É demonstração animada com dados de exemplo, desenhada como o
 * painel do Sócio dentro do sistema.
 */
import { ArrowRight, Check, FileSpreadsheet, FileText, Mic, Sparkles } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../ui/base";
import { irPara, LARANJA } from "./Moldura";

interface Cena {
  pedido: string;
  anexo?: { icone: "planilha" | "nota" | "audio"; nome: string };
  passos: string[];
  resposta: ReactNode;
  acao: string;
}

export const CENAS: Cena[] = [
  {
    pedido: "Cadastra esse Excel de clientes.",
    anexo: { icone: "planilha", nome: "clientes-2026.xlsx" },
    passos: ["Li 312 linhas", "Achei 2 repetidos", "4 sem CPF"],
    resposta: (
      <>
        Cadastrei <b>306 clientes</b> com telefone e endereço. 4 estão sem CPF: quer que eu peça para eles pelo WhatsApp?
      </>
    ),
    acao: "Pedir os CPFs",
  },
  {
    pedido: "Lança essa nota.",
    anexo: { icone: "nota", nome: "NF-e 4.512 · Distribuidora Sul" },
    passos: ["18 itens conferidos", "Custo médio atualizado", "Boleto encontrado"],
    resposta: (
      <>
        Entrada feita: <b>18 produtos</b> no estoque e o boleto de <b>R$ 3.240,00</b> lançado no contas a pagar para 20/12.
      </>
    ),
    acao: "Ver a entrada",
  },
  {
    pedido: "De qual fornecedor eu compro o arroz para pagar menos imposto?",
    passos: ["Comparei 3 fornecedores", "Regime tributário de cada um", "Seu consumo do mês"],
    resposta: (
      <>
        Compre da <b>Atacadista Goiás</b>: o ICMS da nota vira crédito de R$ 0,96 por fardo. Nos 140 fardos do mês, você economiza{" "}
        <b>R$ 134,40</b>.
      </>
    ),
    acao: "Fazer o pedido",
  },
  {
    pedido: "Como eu aumento a receita esse mês?",
    anexo: { icone: "audio", nome: "Áudio · 0:06" },
    passos: ["Vendas dos últimos 90 dias", "Clientes que sumiram", "Dias mais fracos"],
    resposta: (
      <>
        <b>41 clientes</b> não compram há 30 dias (R$ 6.200 parados). Mando um cupom para eles? E terça vende 38% menos: um combo de terça
        resolve.
      </>
    ),
    acao: "Mandar o cupom",
  },
  {
    pedido: "Cobra quem está devendo.",
    passos: ["17 contas vencidas", "Link de Pix em cada uma", "Mensagem no WhatsApp"],
    resposta: (
      <>
        Cobrei <b>17 clientes</b> (R$ 4.380,00) com o Pix na mensagem. <b>5 já pagaram</b> e a baixa entrou sozinha.
      </>
    ),
    acao: "Ver quem pagou",
  },
];

const ICONE = { planilha: FileSpreadsheet, nota: FileText, audio: Mic };

/** Painel animado: o pedido chega, o Sócio trabalha (passos), responde e oferece o próximo passo. */
export function SocioAoVivo({ className }: { className?: string }) {
  const [i, setI] = useState(0);
  const [fase, setFase] = useState(0); // 0 pedido, 1..n passos, n+1 resposta
  const [parado, setParado] = useState(false);
  const cena = CENAS[i]!;
  const total = cena.passos.length + 2;
  useEffect(() => {
    const reduz = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduz) {
      setFase(total - 1);
      return;
    }
    if (parado) return;
    const t = setTimeout(
      () => {
        if (fase < total - 1) setFase(fase + 1);
        else {
          setFase(0);
          setI((x) => (x + 1) % CENAS.length);
        }
      },
      fase === 0 ? 1100 : fase < total - 1 ? 650 : 4200,
    );
    return () => clearTimeout(t);
  }, [fase, total, parado]);
  const Anexo = cena.anexo ? ICONE[cena.anexo.icone] : null;

  return (
    <div
      className={cn("relative rounded-3xl border border-white/10 bg-[#111113]/90 p-5 shadow-2xl shadow-black/40 backdrop-blur sm:p-6", className)}
      onMouseEnter={() => setParado(true)}
      onMouseLeave={() => setParado(false)}
      data-socio-ao-vivo
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-full bg-[#2ECF94]/15 text-[#2ECF94]">
            <Sparkles className="size-4" aria-hidden />
          </span>
          <div>
            <div className="text-sm font-bold text-white">O Sócio</div>
            <div className="flex items-center gap-1.5 text-xs text-zinc-400">
              <span className="size-1.5 animate-pulse rounded-full bg-[#2ECF94]" /> trabalhando na sua empresa
            </div>
          </div>
        </div>
        <div className="flex gap-1" aria-hidden>
          {CENAS.map((_, k) => (
            <span key={k} className={cn("h-1.5 rounded-full transition-all", k === i ? "w-5 bg-[#2ECF94]" : "w-1.5 bg-white/20")} />
          ))}
        </div>
      </div>

      <div className="flex min-h-[19rem] flex-col gap-3 pt-5" aria-live="polite">
        <div className="ml-auto flex max-w-[85%] flex-col items-end gap-2 animate-[entra_.35s_ease-out]" key={`p${i}`}>
          {cena.anexo && Anexo && (
            <span className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-zinc-200">
              <Anexo className="size-4 text-[#2ECF94]" aria-hidden /> {cena.anexo.nome}
            </span>
          )}
          <p className="rounded-2xl rounded-tr-md bg-white px-4 py-2.5 text-[15px] font-medium text-[#0A0A0C]">{cena.pedido}</p>
        </div>

        {fase >= 1 && (
          <ul className="flex max-w-[90%] flex-col gap-1.5" key={`s${i}`}>
            {cena.passos.slice(0, Math.min(fase, cena.passos.length)).map((p) => (
              <li key={p} className="flex items-center gap-2 text-sm text-zinc-400 animate-[entra_.3s_ease-out]">
                <Check className="size-3.5 text-[#2ECF94]" aria-hidden /> {p}
              </li>
            ))}
          </ul>
        )}

        {fase === total - 1 && (
          <div className="max-w-[92%] animate-[entra_.4s_ease-out]" key={`r${i}`}>
            <p className="rounded-2xl rounded-tl-md border border-[#2ECF94]/25 bg-[#2ECF94]/10 px-4 py-3 text-[15px] leading-relaxed text-zinc-100">
              {cena.resposta}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#2ECF94] px-3.5 py-2 text-sm font-bold text-[#0A0A0C]">
                {cena.acao} <ArrowRight className="size-3.5" aria-hidden />
              </span>
              <span className="rounded-xl border border-white/15 px-3.5 py-2 text-sm font-medium text-zinc-300">Agora não</span>
            </div>
          </div>
        )}
      </div>

      <div className="mt-2 flex items-center gap-2 rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-sm text-zinc-500">
        <span className="flex-1 truncate">Escreva, mande uma foto, uma planilha ou um áudio…</span>
        <Mic className="size-4 text-zinc-400" aria-hidden />
      </div>
    </div>
  );
}

/** Faixa de compra repetida pela página (spec 94 §5.7: comprar ou testar em todo lugar, nunca orçamento). */
export function ChamadaCompra({ escuro = false, titulo }: { escuro?: boolean; titulo?: string }) {
  return (
    <div className={cn("mx-auto flex max-w-7xl flex-col items-center gap-5 px-4 py-12 text-center sm:px-6", escuro ? "text-white" : "text-[#0A0A0C]")} data-chamada-compra>
      {titulo && <p className="max-w-2xl text-2xl font-extrabold tracking-tight sm:text-3xl">{titulo}</p>}
      <div className="flex flex-wrap items-center justify-center gap-3">
        <a href="#/comecar" className={cn("inline-flex items-center justify-center gap-2 rounded-2xl px-7 py-4 text-[15px] font-bold shadow-lg shadow-[#2ECF94]/25 transition", LARANJA)}>
          Testar 3 dias grátis <ArrowRight className="size-4" aria-hidden />
        </a>
        <a
          href="#planos"
          onClick={irPara("planos")}
          className={cn("rounded-2xl border px-7 py-4 text-[15px] font-semibold transition", escuro ? "border-white/20 text-white hover:bg-white/5" : "border-zinc-300 text-[#0A0A0C] hover:bg-zinc-100")}
        >
          Assinar agora
        </a>
      </div>
      <p className={cn("text-sm", escuro ? "text-zinc-400" : "text-zinc-500")}>3 dias grátis · sem fidelidade · o Sócio arruma tudo com você no primeiro dia</p>
    </div>
  );
}
