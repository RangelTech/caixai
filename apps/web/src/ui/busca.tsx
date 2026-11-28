import { Search } from "lucide-react";
import { useEffect, useState } from "react";

/** Texto da busca + versão "assentada" (espera a pessoa parar de digitar) e o pedaço `q=` da URL. */
export function useBusca(atraso = 300) {
  const [texto, setTexto] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQ(texto.trim()), atraso);
    return () => clearTimeout(t);
  }, [texto, atraso]);
  return { texto, setTexto, q, param: q ? `q=${encodeURIComponent(q)}` : "" };
}

/** Caixa de busca padrão das listas: produto (nome ou código), cliente ou número. */
export function BuscaDaLista({ busca, placeholder = "Buscar por produto, código, cliente ou número" }: { busca: ReturnType<typeof useBusca>; placeholder?: string }) {
  return (
    <div className="mb-4">
      <CaixaBusca valor={busca.texto} aoMudar={busca.setTexto} placeholder={placeholder} rotulo="Buscar na lista" />
    </div>
  );
}

export function CaixaBusca({ valor, aoMudar, placeholder, rotulo }: { valor: string; aoMudar: (v: string) => void; placeholder: string; rotulo: string }) {
  return (
    <div className="relative w-full max-w-xl">
      <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" aria-hidden />
      <input
        type="search"
        value={valor}
        onChange={(e) => aoMudar(e.target.value)}
        placeholder={placeholder}
        aria-label={rotulo}
        className="h-12 w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-3.5 text-[15px] shadow-xs focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
      />
    </div>
  );
}

export function Linha({ children, aoClicar }: { children: React.ReactNode; aoClicar?: () => void }) {
  const cls = "flex w-full items-center justify-between gap-4 rounded-2xl border border-zinc-200/80 bg-white px-6 py-4 text-left shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all duration-200";
  return aoClicar ? (
    <button onClick={aoClicar} className={`${cls} hover:shadow-md`}>
      {children}
    </button>
  ) : (
    <div className={cls}>{children}</div>
  );
}

export function Vazio({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-zinc-300 px-6 py-12 text-center text-zinc-500">{children}</div>;
}

/** Escolha entre opções: sempre botões à mostra (regra do produto: nada de lista suspensa). */
export function Seletor<T extends string | number>({ rotulo, valor, opcoes, aoMudar }: { rotulo: string; valor: T; opcoes: readonly { valor: T; nome: string }[]; aoMudar: (v: T) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium text-zinc-800">{rotulo}</legend>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={rotulo}>
        {opcoes.map((o) => (
          <button
            key={String(o.valor)}
            type="button"
            role="radio"
            aria-checked={valor === o.valor}
            onClick={() => aoMudar(o.valor)}
            className={`h-11 rounded-xl border px-4 text-[15px] font-medium transition-all duration-150 ${valor === o.valor ? "border-zinc-900 bg-zinc-900 text-white shadow-sm" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"}`}
          >
            {o.nome}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function Interruptor({ rotulo, ajuda, marcado, aoMudar }: { rotulo: string; ajuda?: string; marcado: boolean; aoMudar: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4">
      <span>
        <span className="block text-[15px] text-zinc-900">{rotulo}</span>
        {ajuda && <span className="block text-sm text-zinc-500">{ajuda}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={marcado}
        onClick={() => aoMudar(!marcado)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ${marcado ? "bg-zinc-900" : "bg-zinc-200"}`}
      >
        <span className={`absolute left-0 top-0.5 size-5 rounded-full bg-white shadow transition-transform duration-200 ${marcado ? "translate-x-5" : "translate-x-0.5"}`} />
      </button>
    </label>
  );
}
