import { normalizarCodigo } from "@caixai/core";
import { useQuery } from "@tanstack/react-query";
import { Barcode, ImageIcon, Plus } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { Botao, Selo, Titulo, cn } from "../ui/base";
import { CaixaBusca, Linha, Vazio } from "../ui/busca";
import { qtd, reais, useAtrasado } from "../ui/numeros";
import { carregarRascunho, FichaProduto, rascunhoNovo, textoMargem, type Categoria, type Rascunho } from "./FichaProduto";

export { margemDoPreco, precoPelaMargem, textoMargem } from "./FichaProduto";

export interface ProdutoLista {
  id: string;
  codigo: string;
  descricao: string;
  tipo: "produto" | "servico";
  unidade: string;
  por_peso: boolean;
  preco: number;
  custo: number | null;
  controla_estoque: boolean;
  estoque_minimo: number | null;
  categoria_id: string | null;
  ativo: boolean;
  saldo?: number | null;
  tem_foto?: boolean;
}

export function Produtos() {
  const [busca, setBusca] = useState("");
  const [categoria, setCategoria] = useState<string | null>(null);
  const [inativos, setInativos] = useState(false);
  const termo = useAtrasado(busca);
  const lista = useQuery({
    queryKey: ["produtos", termo, categoria, inativos],
    queryFn: () => api<ProdutoLista[]>("GET", `/v1/produtos?limite=200&q=${encodeURIComponent(termo)}${categoria ? `&categoria=${categoria}` : ""}${inativos ? "&inativos=1" : ""}`),
    placeholderData: (anterior) => anterior,
  });
  const categorias = useQuery({ queryKey: ["categorias"], queryFn: () => api<Categoria[]>("GET", "/v1/categorias") });
  const [ficha, setFicha] = useState<Rascunho | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const abrir = async (id: string) => setFicha(await carregarRascunho(id));

  /** Bipou ou digitou e deu Enter: código conhecido abre o produto; código novo já abre o cadastro com ele. */
  const aoEnter = async () => {
    const t = busca.trim();
    if (!t) return;
    const r = await api<ProdutoLista[]>("GET", `/v1/produtos?limite=5&inativos=1&q=${encodeURIComponent(t)}`);
    const cod = normalizarCodigo(t);
    const exato = r.find((p) => p.codigo === cod) ?? (r.length === 1 ? r[0] : undefined);
    if (exato) return void (setBusca(""), abrir(exato.id));
    if (/^\d{6,14}$/.test(cod)) {
      setBusca("");
      setAviso(`Código ${cod} não cadastrado: já abri um produto novo com ele.`);
      setFicha(rascunhoNovo({ codigos: [cod] }));
    }
  };

  const nomeCategoria = new Map((categorias.data ?? []).map((c) => [c.id, c.nome]));

  return (
    <>
      <Titulo
        titulo="Produtos"
        descricao="O que você vende: preço, custo, código de barras, foto, estoque e categoria."
        acao={
          <Botao onClick={() => (setAviso(null), setFicha(rascunhoNovo()))}>
            <Plus className="size-4" aria-hidden /> Novo produto
          </Botao>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), void aoEnter())}>
          <CaixaBusca valor={busca} aoMudar={setBusca} placeholder="Nome, código ou bipe o código de barras" rotulo="Buscar produto" />
        </div>
        <label className="flex items-center gap-2 text-sm text-zinc-600">
          <input type="checkbox" className="size-4 accent-zinc-900" checked={inativos} onChange={(e) => setInativos(e.target.checked)} /> Mostrar inativos
        </label>
      </div>
      <p className="-mt-3 mb-5 flex items-center gap-1.5 text-sm text-zinc-500">
        <Barcode className="size-4" aria-hidden /> Bipe um produto aqui para abrir a ficha dele. Código que não existe abre o cadastro já preenchido.
      </p>
      {aviso && <p className="mb-4 rounded-xl bg-zinc-100 px-4 py-2.5 text-sm text-zinc-700">{aviso}</p>}
      {(categorias.data?.length ?? 0) > 0 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {[{ id: null, nome: "Todas" }, ...(categorias.data ?? [])].map((c) => (
            <button
              key={c.id ?? "todas"}
              onClick={() => setCategoria(c.id)}
              className={`h-10 rounded-full border px-4 text-sm transition-all ${categoria === c.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"}`}
            >
              {c.nome}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-3">
        {(lista.data ?? []).map((p) => {
          const baixo = p.saldo !== null && p.saldo !== undefined && p.estoque_minimo !== null && p.saldo < p.estoque_minimo;
          return (
            <Linha key={p.id} aoClicar={() => void abrir(p.id)}>
              <div className="flex min-w-0 items-center gap-4">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-400">
                  {p.tem_foto ? <ImageIcon className="size-5 text-zinc-600" aria-label="Tem foto" /> : <span className="text-sm font-semibold uppercase">{p.descricao.slice(0, 2)}</span>}
                </div>
                <div className="min-w-0">
                  <div className="truncate font-medium">{p.descricao}</div>
                  <div className="truncate text-sm text-zinc-500">
                    Cód. {p.codigo}
                    {p.categoria_id && nomeCategoria.get(p.categoria_id) ? ` · ${nomeCategoria.get(p.categoria_id)}` : ""}
                    {p.por_peso ? ` · por ${p.unidade}` : ""}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {!p.ativo && <Selo tom="alerta">Inativo</Selo>}
                {p.tipo === "servico" && <Selo>Serviço</Selo>}
                {p.saldo !== null && p.saldo !== undefined && (
                  <span className={cn("hidden text-sm tabular-nums sm:inline", p.saldo <= 0 ? "text-red-600" : baixo ? "text-amber-700" : "text-zinc-500")}>
                    {qtd(p.saldo, p.por_peso)} {p.unidade.toLowerCase()} em estoque
                  </span>
                )}
                {textoMargem(p.preco, p.custo) && <span className="hidden text-sm text-zinc-500 md:inline">margem {textoMargem(p.preco, p.custo)}</span>}
                <span className="w-28 text-right font-semibold tabular-nums">{reais(p.preco)}</span>
              </div>
            </Linha>
          );
        })}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>{busca ? "Nenhum produto encontrado. Tecle Enter para cadastrar com esse código." : "Cadastre o primeiro produto."}</Vazio>}
      </div>

      {ficha && <FichaProduto key={ficha.id ?? "novo"} inicial={ficha} aoFechar={() => setFicha(null)} />}
    </>
  );
}
