import { normalizarCodigo } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Barcode, Grid3x3, ImageIcon, Plus, Tags, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Selo, Titulo, cn } from "../ui/base";
import { PainelLateral } from "../ui/painel";
import { CaixaBusca, Linha, Vazio } from "../ui/busca";
import { Exportar } from "../ui/Exportar";
import { OfertaRascunho } from "../ui/rascunho";
import { useSessao } from "../app";
import { qtd, reais, useAtrasado } from "../ui/numeros";
import { CadastroGrade } from "./Grade";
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
  marca?: string | null;
  referencia?: string | null;
  localizacao?: string | null;
  preco_atacado?: number | null;
}

export function Produtos() {
  const { eu } = useSessao();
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
  const [gerirCategorias, setGerirCategorias] = useState(false);
  const [grade, setGrade] = useState(false);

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

  /** Exporta tudo o que o filtro atual traz (todas as páginas), não só o que está na tela. */
  const exportar = async () => {
    const todos: ProdutoLista[] = [];
    for (let pagina = 0; pagina < 100; pagina++) {
      const r = await api<ProdutoLista[]>("GET", `/v1/produtos?limite=200&pagina=${pagina}&q=${encodeURIComponent(termo)}${categoria ? `&categoria=${categoria}` : ""}${inativos ? "&inativos=1" : ""}`);
      todos.push(...r);
      if (r.length < 200) break;
    }
    const filtros = [termo && `busca "${termo}"`, categoria && `categoria ${nomeCategoria.get(categoria) ?? ""}`, inativos && "com inativos"].filter(Boolean).join(", ");
    return {
      nome: "Produtos",
      subtitulo: filtros ? `Filtro: ${filtros}` : "Todos os produtos ativos",
      colunas: ["Código", "Descrição", "Tipo", "Unidade", "Categoria", "Marca", "Referência", "Preço (R$)", "Custo (R$)", "Preço atacado (R$)", "Estoque", "Estoque mínimo", "Ativo"],
      linhas: todos.map((p) => [
        p.codigo,
        p.descricao,
        p.tipo === "servico" ? "Serviço" : "Produto",
        p.unidade,
        p.categoria_id ? (nomeCategoria.get(p.categoria_id) ?? "") : "",
        p.marca ?? "",
        p.referencia ?? "",
        p.preco / 100,
        p.custo == null ? null : p.custo / 100,
        p.preco_atacado == null ? null : p.preco_atacado / 100,
        p.saldo == null ? null : p.saldo / 1000,
        p.estoque_minimo == null ? null : p.estoque_minimo / 1000,
        p.ativo ? "Sim" : "Não",
      ]),
    };
  };

  return (
    <>
      <Titulo
        titulo="Produtos"
        descricao="O que você vende: preço, custo, código de barras, foto, estoque e categoria."
        acao={
          <div className="flex gap-2">
            <Exportar dados={exportar} />
            <Botao variante="secundario" onClick={() => setGerirCategorias(true)}>
              <Tags className="size-4" aria-hidden /> Categorias
            </Botao>
            <Botao variante="secundario" onClick={() => (setAviso(null), setGrade(true))}>
              <Grid3x3 className="size-4" aria-hidden /> Em grade
            </Botao>
            <Botao onClick={() => (setAviso(null), setFicha(rascunhoNovo()))}>
              <Plus className="size-4" aria-hidden /> Novo produto
            </Botao>
          </div>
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
      <OfertaRascunho<Rascunho> escopo={`${eu.empresa.id}.${eu.usuario.id}`} tipo="produto" rotulo="cadastrando" aoContinuar={(r) => setFicha(r)} />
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
                    {p.marca ? ` · ${p.marca}` : ""}
                    {p.referencia ? ` · ref. ${p.referencia}` : ""}
                    {p.localizacao ? ` · ${p.localizacao}` : ""}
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
                <span className="w-28 text-right tabular-nums">
                  <span className="block font-semibold">{reais(p.preco)}</span>
                  {p.preco_atacado != null && <span className="block text-xs text-zinc-500">atacado {reais(p.preco_atacado)}</span>}
                </span>
              </div>
            </Linha>
          );
        })}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>{busca ? "Nenhum produto encontrado. Tecle Enter para cadastrar com esse código." : "Cadastre o primeiro produto."}</Vazio>}
      </div>

      {gerirCategorias && <GerirCategorias aoFechar={() => setGerirCategorias(false)} />}
      {grade && <CadastroGrade categorias={categorias.data ?? []} aoFechar={() => setGrade(false)} aoCriar={(n) => (setGrade(false), setAviso(`${n} ${n === 1 ? "produto cadastrado" : "produtos cadastrados"} na grade.`))} />}
      {ficha && <FichaProduto key={ficha.id ?? "novo"} inicial={ficha} aoFechar={() => setFicha(null)} />}
    </>
  );
}

/** Categorias: criar, renomear, mudar a ordem (é a ordem do cardápio, do totem e dos filtros) e apagar. */
function GerirCategorias({ aoFechar }: { aoFechar: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["categorias"], queryFn: () => api<Categoria[]>("GET", "/v1/categorias") });
  const [nova, setNova] = useState("");
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const atualizar = () => (void qc.invalidateQueries({ queryKey: ["categorias"] }), void qc.invalidateQueries({ queryKey: ["produtos"] }), void qc.invalidateQueries({ queryKey: ["cardapio"] }));
  const falhou = (e: unknown) => setErro(e instanceof ErroApi ? e.message : "Não deu certo.");
  const criar = useMutation({ mutationFn: (nome: string) => api("POST", "/v1/categorias", { nome, ordem: (q.data?.length ?? 0) + 1 }), onSuccess: () => (setNova(""), atualizar()), onError: falhou });
  const renomear = useMutation({ mutationFn: (v: { c: Categoria; nome: string }) => api("PUT", `/v1/categorias/${v.c.id}`, { nome: v.nome, ordem: v.c.ordem ?? 0 }), onSuccess: atualizar, onError: falhou });
  const ordenar = useMutation({ mutationFn: (ids: string[]) => api("PUT", "/v1/categorias-ordem", { ids }), onSuccess: atualizar, onError: falhou });
  const apagar = useMutation({ mutationFn: (id: string) => api("DELETE", `/v1/categorias/${id}`), onSuccess: atualizar, onError: falhou });
  const lista = q.data ?? [];
  const mover = (i: number, d: -1 | 1) => {
    const ids = lista.map((c) => c.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    ordenar.mutate(ids);
  };
  const salvarNome = (c: Categoria) => {
    const n = (nomes[c.id] ?? c.nome).trim();
    if (n && n !== c.nome) renomear.mutate({ c, nome: n });
  };
  return (
    <PainelLateral aberto titulo="Categorias" aoFechar={aoFechar}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-zinc-500">A ordem daqui é a ordem do cardápio, do totem e dos filtros. Apagar uma categoria não apaga os produtos: eles ficam sem categoria.</p>
        <div className="flex gap-2">
          <input
            value={nova}
            onChange={(e) => setNova(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && nova.trim() && criar.mutate(nova.trim())}
            placeholder="Nova categoria (ex.: Sanduíches)"
            aria-label="Nova categoria"
            className="h-11 min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 text-[15px] focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
          />
          <Botao disabled={!nova.trim()} carregando={criar.isPending} onClick={() => criar.mutate(nova.trim())}>
            <Plus className="size-4" aria-hidden /> Criar
          </Botao>
        </div>
        {erro && <Aviso>{erro}</Aviso>}
        <div className="flex flex-col gap-2">
          {lista.map((c, i) => (
            <div key={c.id} className="flex items-center gap-1.5 rounded-2xl border border-zinc-200 bg-white p-2">
              <input
                aria-label={`Nome da categoria ${c.nome}`}
                value={nomes[c.id] ?? c.nome}
                onChange={(e) => setNomes({ ...nomes, [c.id]: e.target.value })}
                onBlur={() => salvarNome(c)}
                onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
                className="h-11 min-w-0 flex-1 rounded-xl px-3 text-[15px] focus:bg-zinc-50 focus:outline-none"
              />
              <button type="button" aria-label={`Subir ${c.nome}`} disabled={i === 0 || ordenar.isPending} onClick={() => mover(i, -1)} className="flex size-11 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 disabled:opacity-30">
                <ArrowUp className="size-4" />
              </button>
              <button type="button" aria-label={`Descer ${c.nome}`} disabled={i === lista.length - 1 || ordenar.isPending} onClick={() => mover(i, 1)} className="flex size-11 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 disabled:opacity-30">
                <ArrowDown className="size-4" />
              </button>
              <button type="button" aria-label={`Apagar ${c.nome}`} onClick={() => window.confirm(`Apagar a categoria "${c.nome}"? Os produtos ficam sem categoria.`) && apagar.mutate(c.id)} className="flex size-11 items-center justify-center rounded-xl text-zinc-400 hover:bg-red-50 hover:text-red-600">
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          {q.isSuccess && lista.length === 0 && <p className="py-6 text-center text-sm text-zinc-500">Nenhuma categoria ainda.</p>}
        </div>
      </div>
    </PainelLateral>
  );
}
