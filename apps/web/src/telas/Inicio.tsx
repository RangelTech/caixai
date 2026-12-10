import { useQuery } from "@tanstack/react-query";
import { Check, ChevronRight } from "lucide-react";
import { api } from "../api";
import { useSessao } from "../app";
import { montarMenu } from "../menu";
import { Cartao, Titulo, cn } from "../ui/base";
import { reais } from "../ui/numeros";
import { CartaoMontar } from "./Montar";

interface Passo {
  id: string;
  titulo: string;
  ajuda: string;
  caminho: string;
  feito: boolean;
}

export function Inicio() {
  const { eu } = useSessao();
  const itens = montarMenu(eu.telas, undefined, eu.ocultas ?? []).flatMap((g) => g.itens);
  const primeiro = eu.usuario.nome.split(" ")[0];
  const dados = useQuery({ queryKey: ["inicio"], queryFn: () => api<{ hoje: { vendas: number; total: number; ticket: number } | null; passos: Passo[] }>("GET", "/v1/inicio"), refetchInterval: 60_000 });
  const passos = dados.data?.passos ?? [];
  const feitos = passos.filter((p) => p.feito).length;
  const hoje = dados.data?.hoje;
  return (
    <>
      <Titulo titulo={`Olá, ${primeiro}`} descricao={eu.empresa.nome} />
      {eu.usuario.dono !== false && <CartaoMontar />}
      {hoje && (
        <div className="mb-8 grid gap-4 sm:grid-cols-3">
          <Cartao>
            <div className="text-sm text-zinc-500">Vendido hoje</div>
            <div className="mt-1 text-[28px] font-bold tabular-nums">{reais(hoje.total)}</div>
          </Cartao>
          <Cartao>
            <div className="text-sm text-zinc-500">Vendas</div>
            <div className="mt-1 text-[28px] font-bold tabular-nums">{hoje.vendas}</div>
          </Cartao>
          <Cartao>
            <div className="text-sm text-zinc-500">Ticket médio</div>
            <div className="mt-1 text-[28px] font-bold tabular-nums">{reais(hoje.ticket)}</div>
          </Cartao>
        </div>
      )}
      {passos.length > 0 && feitos < passos.length && (
        <section className="mb-8 rounded-3xl border border-zinc-200 bg-white p-6 shadow-xs" aria-label="Primeiros passos">
          <div className="mb-4 flex items-end justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold">Primeiros passos</h2>
              <p className="text-sm text-zinc-500">O que falta para a loja rodar inteira no Gesthor.</p>
            </div>
            <span className="text-sm font-medium tabular-nums text-zinc-600">
              {feitos} de {passos.length}
            </span>
          </div>
          <div className="mb-4 h-2 overflow-hidden rounded-full bg-zinc-100">
            <div className="h-full rounded-full bg-zinc-900 transition-all" style={{ width: `${Math.round((feitos / passos.length) * 100)}%` }} />
          </div>
          <div className="flex flex-col divide-y divide-zinc-100">
            {passos.map((p) => (
              <a key={p.id} href={`#${p.caminho}`} className="group flex items-center gap-4 py-3">
                <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full border-2", p.feito ? "border-emerald-600 bg-emerald-600 text-white" : "border-zinc-300")}>{p.feito && <Check className="size-4" aria-hidden />}</span>
                <span className="min-w-0 flex-1">
                  <span className={cn("block font-medium", p.feito && "text-zinc-400 line-through")}>{p.titulo}</span>
                  {!p.feito && <span className="block text-sm text-zinc-500">{p.ajuda}</span>}
                </span>
                {!p.feito && <ChevronRight className="size-5 text-zinc-300 transition-colors group-hover:text-zinc-700" aria-hidden />}
              </a>
            ))}
          </div>
        </section>
      )}
      {itens.length === 0 ? (
        <Cartao>
          <p className="text-zinc-600">As telas do seu perfil chegam nas próximas versões. Fale com o responsável da empresa se precisar de outro acesso.</p>
        </Cartao>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {itens.map((i) => (
            <a key={i.tela} href={`#${i.caminho}`} className="group rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
              <div className="font-semibold">{i.nome}</div>
              <div className="mt-1 text-sm text-zinc-500 transition-colors group-hover:text-zinc-700">Abrir</div>
            </a>
          ))}
        </div>
      )}
    </>
  );
}
