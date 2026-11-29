import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, cn } from "../ui/base";
import { CampoDinheiro } from "../ui/numeros";
import { TelaCheia } from "../ui/painel";
import { CampoNcm, type Categoria } from "./FichaProduto";

/** Tamanhos prontos mais comuns (roupa adulta, numeração de calça e de calçado). */
const PRONTOS: { nome: string; tamanhos: string[] }[] = [
  { nome: "Roupa", tamanhos: ["PP", "P", "M", "G", "GG", "XG"] },
  { nome: "Calça", tamanhos: ["34", "36", "38", "40", "42", "44", "46"] },
  { nome: "Calçado", tamanhos: ["33", "34", "35", "36", "37", "38", "39", "40", "41", "42", "43", "44"] },
  { nome: "Infantil", tamanhos: ["2", "4", "6", "8", "10", "12", "14", "16"] },
];

function Chips({ itens, aoTirar }: { itens: string[]; aoTirar: (x: string) => void }) {
  if (!itens.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {itens.map((x) => (
        <span key={x} className="inline-flex h-9 items-center gap-1 rounded-xl border border-zinc-200 bg-white pl-3 pr-1 text-sm font-medium">
          {x}
          <button type="button" aria-label={`Tirar ${x}`} onClick={() => aoTirar(x)} className="flex size-7 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100">
            <X className="size-3.5" aria-hidden />
          </button>
        </span>
      ))}
    </div>
  );
}

function Acrescentar({ rotulo, exemplo, aoAcrescentar }: { rotulo: string; exemplo: string; aoAcrescentar: (x: string[]) => void }) {
  const [texto, setTexto] = useState("");
  const enviar = () => {
    const partes = texto.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
    if (partes.length) aoAcrescentar(partes);
    setTexto("");
  };
  return (
    <div className="flex items-end gap-2">
      <div className="flex-1">
        <Campo rotulo={rotulo} placeholder={exemplo} value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), enviar())} />
      </div>
      <Botao variante="secundario" disabled={!texto.trim()} onClick={enviar}>
        <Plus className="size-4" aria-hidden /> Pôr
      </Botao>
    </div>
  );
}

/**
 * Cadastro em grade (roupa, calçado): um modelo vira um produto por cor e tamanho, cada um com estoque e código próprios.
 * Tela inteira, como todo cadastro do sistema.
 */
export function CadastroGrade({ categorias, aoFechar, aoCriar }: { categorias: Categoria[]; aoFechar: () => void; aoCriar: (n: number) => void }) {
  const qc = useQueryClient();
  const [descricao, setDescricao] = useState("");
  const [referencia, setReferencia] = useState("");
  const [marca, setMarca] = useState("");
  const [preco, setPreco] = useState<number | null>(null);
  const [custo, setCusto] = useState<number | null>(null);
  const [ncm, setNcm] = useState("");
  const [categoria, setCategoria] = useState<string | null>(null);
  const [tamanhos, setTamanhos] = useState<string[]>([]);
  const [cores, setCores] = useState<string[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const somar = (lista: string[], novos: string[]) => [...new Set([...lista, ...novos.map((x) => x.toUpperCase() === x ? x : x.charAt(0).toUpperCase() + x.slice(1))])];
  const combos = Math.max(cores.length, 1) * Math.max(tamanhos.length, 1);
  const exemplo = [descricao.trim() || "Modelo", cores[0], tamanhos[0]].filter(Boolean).join(" ");
  const salvar = useMutation({
    mutationFn: () =>
      api<{ criados: { id: string }[] }>("POST", "/v1/produtos/grade", {
        base: { descricao: descricao.trim(), referencia: referencia.trim() || null, marca: marca.trim() || null, preco: preco ?? 0, custo, ncm: ncm || null, categoria_id: categoria, controla_estoque: true },
        tamanhos,
        cores,
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["produtos"] });
      aoCriar(r.criados.length);
    },
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível cadastrar a grade."),
  });
  const pronto = descricao.trim().length >= 2 && preco !== null && preco > 0 && (tamanhos.length > 0 || cores.length > 0) && combos <= 100;
  return (
    <TelaCheia
      titulo="Cadastrar em grade"
      subtitulo="Um modelo vira um produto para cada cor e tamanho, com estoque e código próprios."
      aoFechar={aoFechar}
      acoes={
        <Botao disabled={!pronto} carregando={salvar.isPending} onClick={() => (setErro(null), salvar.mutate())}>
          Cadastrar {combos > 1 ? `${combos} produtos` : "produto"}
        </Botao>
      }
    >
      <div className="mx-auto grid max-w-5xl gap-8 lg:grid-cols-[1fr_1fr]">
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">O modelo</h2>
          <Campo rotulo="Nome do modelo" placeholder="Ex.: Camiseta básica algodão" value={descricao} onChange={(e) => setDescricao(e.target.value)} autoFocus />
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo rotulo="Referência" ajuda="Ganha a cor e o tamanho no fim (CAM01-AZUL-P)." value={referencia} onChange={(e) => setReferencia(e.target.value)} />
            <Campo rotulo="Marca" value={marca} onChange={(e) => setMarca(e.target.value)} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <CampoDinheiro rotulo="Preço de venda" valor={preco} aoMudar={setPreco} />
            <CampoDinheiro rotulo="Custo" valor={custo} aoMudar={setCusto} ajuda="Opcional." />
          </div>
          <CampoNcm valor={ncm} nomeProduto={descricao} aoMudar={setNcm} />
          {categorias.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-zinc-700">Categoria</span>
              <div className="flex flex-wrap gap-2">
                {categorias.map((c) => (
                  <button key={c.id} type="button" aria-pressed={categoria === c.id} onClick={() => setCategoria(categoria === c.id ? null : c.id)} className={cn("h-10 rounded-xl border px-4 text-sm font-medium transition-colors", categoria === c.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white hover:bg-zinc-50")}>
                    {c.nome}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
        <section className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Tamanhos</h2>
            <div className="flex flex-wrap gap-2">
              {PRONTOS.map((p) => (
                <Botao key={p.nome} variante="secundario" onClick={() => setTamanhos(somar(tamanhos, p.tamanhos))}>
                  {p.nome}: {p.tamanhos[0]} a {p.tamanhos[p.tamanhos.length - 1]}
                </Botao>
              ))}
            </div>
            <Chips itens={tamanhos} aoTirar={(x) => setTamanhos(tamanhos.filter((t) => t !== x))} />
            <Acrescentar rotulo="Outro tamanho" exemplo="Ex.: U, 48 (separe com vírgula)" aoAcrescentar={(x) => setTamanhos(somar(tamanhos, x))} />
          </div>
          <div className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Cores</h2>
            <Chips itens={cores} aoTirar={(x) => setCores(cores.filter((t) => t !== x))} />
            <Acrescentar rotulo="Cor" exemplo="Ex.: Azul, Preta, Off-white" aoAcrescentar={(x) => setCores(somar(cores, x))} />
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4 text-[15px]">
            <p className="font-medium">{combos > 100 ? "Passou de 100 combinações: divida em duas grades." : `${combos} ${combos === 1 ? "produto" : "produtos"}`}</p>
            <p className="text-zinc-600">Exemplo do nome: {exemplo}</p>
          </div>
          {erro && <Aviso>{erro}</Aviso>}
        </section>
      </div>
    </TelaCheia>
  );
}
