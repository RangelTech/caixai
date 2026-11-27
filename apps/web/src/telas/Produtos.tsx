import { UNIDADES, margem, normalizarCodigo } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Barcode, Plus, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Selo, Titulo } from "../ui/base";
import { CaixaBusca, Interruptor, Linha, Seletor, Vazio } from "../ui/busca";
import { CampoDinheiro, lerQuantidade, qtd, reais, useAtrasado } from "../ui/numeros";
import { PainelLateral } from "../ui/painel";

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
}
interface Categoria {
  id: string;
  nome: string;
}

type Rascunho = {
  id?: string;
  codigo: string;
  descricao: string;
  tipo: "produto" | "servico";
  unidade: string;
  por_peso: boolean;
  preco: number | null;
  custo: number | null;
  controla_estoque: boolean;
  estoque_minimo: string;
  categoria_id: string;
  ncm: string;
  codigos: string[];
  ativo: boolean;
};

const novo = (): Rascunho => ({ codigo: "", descricao: "", tipo: "produto", unidade: "UN", por_peso: false, preco: null, custo: null, controla_estoque: true, estoque_minimo: "", categoria_id: "", ncm: "", codigos: [], ativo: true });

/** Margem em % com uma casa, para mostrar enquanto digita o preço. */
export function textoMargem(preco: number | null, custo: number | null): string | null {
  if (preco === null) return null;
  const m = margem(preco, custo);
  return m === null ? null : `${(m / 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
}

export function Produtos() {
  const qc = useQueryClient();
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
  const [edicao, setEdicao] = useState<Rascunho | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [codigoDigitado, setCodigoDigitado] = useState("");
  const [novaCategoria, setNovaCategoria] = useState("");

  const abrir = async (id: string) => {
    setErro(null);
    const p = await api<ProdutoLista & { ncm: string | null; codigos: string[] }>("GET", `/v1/produtos/${id}`);
    setEdicao({
      id: p.id, codigo: p.codigo, descricao: p.descricao, tipo: p.tipo, unidade: p.unidade, por_peso: p.por_peso, preco: p.preco, custo: p.custo,
      controla_estoque: p.controla_estoque, estoque_minimo: p.estoque_minimo === null ? "" : qtd(p.estoque_minimo, p.por_peso), categoria_id: p.categoria_id ?? "",
      ncm: p.ncm ?? "", codigos: p.codigos, ativo: p.ativo,
    });
  };

  const salvar = useMutation({
    mutationFn: async (r: Rascunho) => {
      if (r.preco === null) throw new ErroApi(422, "preco", "Informe o preço de venda.");
      const minimo = r.estoque_minimo.trim() ? lerQuantidade(r.estoque_minimo) : null;
      if (r.estoque_minimo.trim() && minimo === null) throw new ErroApi(422, "minimo", "Estoque mínimo inválido.");
      const corpo = {
        ...(r.codigo.trim() ? { codigo: r.codigo.trim() } : {}),
        descricao: r.descricao, tipo: r.tipo, unidade: r.unidade, por_peso: r.por_peso, preco: r.preco, custo: r.custo,
        controla_estoque: r.controla_estoque, estoque_minimo: minimo, categoria_id: r.categoria_id || null, ncm: r.ncm.trim() || null, codigos: r.codigos, ativo: r.ativo,
      };
      return r.id ? api("PATCH", `/v1/produtos/${r.id}`, corpo) : api("POST", "/v1/produtos", corpo);
    },
    onSuccess: () => {
      setEdicao(null);
      void qc.invalidateQueries({ queryKey: ["produtos"] });
    },
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });

  const criarCategoria = useMutation({
    mutationFn: (nome: string) => api<{ id: string }>("POST", "/v1/categorias", { nome }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["categorias"] });
      if (edicao) setEdicao({ ...edicao, categoria_id: r.id });
      setNovaCategoria("");
    },
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível criar a categoria."),
  });

  const adicionarCodigo = (e: KeyboardEvent<HTMLInputElement>) => {
    // o leitor de código de barras "digita" o código e manda Enter
    if (e.key !== "Enter" || !edicao) return;
    e.preventDefault();
    const c = normalizarCodigo(codigoDigitado);
    if (c && !edicao.codigos.includes(c)) setEdicao({ ...edicao, codigos: [...edicao.codigos, c] });
    setCodigoDigitado("");
  };

  const nomeCategoria = new Map((categorias.data ?? []).map((c) => [c.id, c.nome]));
  const m = edicao ? textoMargem(edicao.preco, edicao.custo) : null;

  return (
    <>
      <Titulo
        titulo="Produtos"
        descricao="O que você vende: preço, custo, código de barras e categoria."
        acao={
          <Botao onClick={() => (setErro(null), setEdicao(novo()))}>
            <Plus className="size-4" aria-hidden /> Novo produto
          </Botao>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <CaixaBusca valor={busca} aoMudar={setBusca} placeholder="Nome, código ou código de barras" rotulo="Buscar produto" />
        <label className="flex items-center gap-2 text-sm text-zinc-600">
          <input type="checkbox" className="size-4 accent-zinc-900" checked={inativos} onChange={(e) => setInativos(e.target.checked)} /> Mostrar inativos
        </label>
      </div>
      {(categorias.data?.length ?? 0) > 0 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {[{ id: null, nome: "Todas" }, ...(categorias.data ?? [])].map((c) => (
            <button
              key={c.id ?? "todas"}
              onClick={() => setCategoria(c.id)}
              className={`rounded-full border px-3.5 py-1.5 text-sm transition-all ${categoria === c.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"}`}
            >
              {c.nome}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-3">
        {(lista.data ?? []).map((p) => (
          <Linha key={p.id} aoClicar={() => void abrir(p.id)}>
            <div className="min-w-0">
              <div className="truncate font-medium">{p.descricao}</div>
              <div className="truncate text-sm text-zinc-500">
                Cód. {p.codigo}
                {p.categoria_id && nomeCategoria.get(p.categoria_id) ? ` · ${nomeCategoria.get(p.categoria_id)}` : ""}
                {p.por_peso ? ` · por ${p.unidade}` : ""}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {!p.ativo && <Selo tom="alerta">Inativo</Selo>}
              {p.tipo === "servico" && <Selo>Serviço</Selo>}
              {textoMargem(p.preco, p.custo) && <span className="text-sm text-zinc-500">margem {textoMargem(p.preco, p.custo)}</span>}
              <span className="w-28 text-right font-semibold tabular-nums">{reais(p.preco)}</span>
            </div>
          </Linha>
        ))}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>{busca ? "Nenhum produto encontrado." : "Cadastre o primeiro produto."}</Vazio>}
      </div>

      <PainelLateral
        aberto={!!edicao}
        titulo={edicao?.id ? "Editar produto" : "Novo produto"}
        aoFechar={() => setEdicao(null)}
        rodape={
          <>
            <Botao variante="secundario" onClick={() => setEdicao(null)}>
              Cancelar
            </Botao>
            <Botao carregando={salvar.isPending} onClick={() => edicao && (setErro(null), salvar.mutate(edicao))}>
              Salvar
            </Botao>
          </>
        }
      >
        {edicao && (
          <div className="flex flex-col gap-6">
            <Campo rotulo="Descrição" autoFocus value={edicao.descricao} onChange={(e) => setEdicao({ ...edicao, descricao: e.target.value })} />
            <div className="grid grid-cols-2 gap-4">
              <CampoDinheiro rotulo="Preço de venda" valor={edicao.preco} aoMudar={(v) => setEdicao({ ...edicao, preco: v })} ajuda={edicao.por_peso ? `por ${edicao.unidade}` : undefined} />
              <CampoDinheiro rotulo="Custo" valor={edicao.custo} aoMudar={(v) => setEdicao({ ...edicao, custo: v })} ajuda={m ? `Margem de ${m}` : "Opcional, para ver a margem."} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Seletor rotulo="Tipo" valor={edicao.tipo} opcoes={[{ valor: "produto", nome: "Produto" }, { valor: "servico", nome: "Serviço" }]} aoMudar={(v) => setEdicao({ ...edicao, tipo: v, ...(v === "servico" ? { por_peso: false, controla_estoque: false } : {}) })} />
              <Seletor rotulo="Unidade" valor={edicao.unidade} opcoes={UNIDADES.map((u) => ({ valor: u, nome: u }))} aoMudar={(v) => setEdicao({ ...edicao, unidade: v })} />
            </div>
            {edicao.tipo === "produto" && (
              <Interruptor rotulo="Vendido por peso" ajuda="O caixa lê o peso da balança ou da etiqueta." marcado={edicao.por_peso} aoMudar={(v) => setEdicao({ ...edicao, por_peso: v, unidade: v && edicao.unidade === "UN" ? "KG" : edicao.unidade })} />
            )}

            <div className="flex flex-col gap-2">
              <label htmlFor="codigos" className="text-sm font-medium text-zinc-800">
                Códigos de barras
              </label>
              <div className="flex flex-wrap gap-2">
                {edicao.codigos.map((c) => (
                  <span key={c} className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 py-1 pl-3 pr-1.5 text-sm tabular-nums">
                    {c}
                    <button type="button" aria-label={`Tirar ${c}`} onClick={() => setEdicao({ ...edicao, codigos: edicao.codigos.filter((x) => x !== c) })} className="rounded-full p-0.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900">
                      <X className="size-3.5" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="relative">
                <Barcode className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" aria-hidden />
                <input
                  id="codigos"
                  value={codigoDigitado}
                  onChange={(e) => setCodigoDigitado(e.target.value)}
                  onKeyDown={adicionarCodigo}
                  placeholder="Passe o leitor ou digite e tecle Enter"
                  className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-3.5 text-[15px] shadow-xs focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <Campo rotulo="Código interno" placeholder="automático" ajuda="Curto, usado na balança." value={edicao.codigo} onChange={(e) => setEdicao({ ...edicao, codigo: e.target.value })} />
              <Campo rotulo="NCM" inputMode="numeric" placeholder="8 números" ajuda="Para a nota fiscal." value={edicao.ncm} onChange={(e) => setEdicao({ ...edicao, ncm: e.target.value.replace(/\D/g, "").slice(0, 8) })} />
            </div>

            <div className="flex flex-col gap-2">
              <Seletor
                rotulo="Categoria"
                valor={edicao.categoria_id}
                opcoes={[{ valor: "", nome: "Sem categoria" }, ...(categorias.data ?? []).map((c) => ({ valor: c.id, nome: c.nome }))]}
                aoMudar={(v) => setEdicao({ ...edicao, categoria_id: v })}
              />
              <div className="flex gap-2">
                <input
                  value={novaCategoria}
                  onChange={(e) => setNovaCategoria(e.target.value)}
                  placeholder="Nova categoria"
                  aria-label="Nova categoria"
                  className="h-10 flex-1 rounded-xl border border-zinc-200 bg-white px-3 text-sm focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
                />
                <Botao variante="secundario" disabled={!novaCategoria.trim()} carregando={criarCategoria.isPending} onClick={() => criarCategoria.mutate(novaCategoria.trim())}>
                  Criar
                </Botao>
              </div>
            </div>

            {edicao.tipo === "produto" && (
              <>
                <Interruptor rotulo="Controlar estoque" ajuda="Desligue para itens que não se contam (ex.: sacola)." marcado={edicao.controla_estoque} aoMudar={(v) => setEdicao({ ...edicao, controla_estoque: v })} />
                {edicao.controla_estoque && (
                  <Campo rotulo="Estoque mínimo" inputMode="decimal" placeholder={edicao.por_peso ? "Ex.: 2,5" : "Ex.: 12"} ajuda="Abaixo disso o produto aparece no alerta de reposição." value={edicao.estoque_minimo} onChange={(e) => setEdicao({ ...edicao, estoque_minimo: e.target.value })} />
                )}
              </>
            )}
            {edicao.id && <AdicionaisProduto produtoId={edicao.id} />}
            {edicao.id && <Interruptor rotulo="Ativo" ajuda="Produto inativo some do caixa, mas o histórico fica." marcado={edicao.ativo} aoMudar={(v) => setEdicao({ ...edicao, ativo: v })} />}
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>
    </>
  );
}

/** Adicionais do produto no cardápio (bacon, queijo...): nome e preço extra; a lista inteira é salva de uma vez. */
function AdicionaisProduto({ produtoId }: { produtoId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["adicionais", produtoId], queryFn: () => api<{ id: string; nome: string; preco: number; grupo: string | null }[]>("GET", `/v1/produtos/${produtoId}/adicionais`) });
  const [lista, setLista] = useState<{ id?: string; nome: string; preco: number | null; grupo: string }[] | null>(null);
  const atual = lista ?? (q.data ?? []).map((x) => ({ id: x.id, nome: x.nome, preco: x.preco as number | null, grupo: x.grupo ?? "" }));
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const salvar = useMutation({
    mutationFn: () => api("PUT", `/v1/produtos/${produtoId}/adicionais`, { adicionais: atual.filter((x) => x.nome.trim()).map((x) => ({ ...(x.id ? { id: x.id } : {}), nome: x.nome.trim(), preco: x.preco ?? 0, grupo: x.grupo.trim() || null })) }),
    onSuccess: () => (setLista(null), setMsg({ tipo: "ok", texto: "Adicionais salvos. Já aparecem no cardápio, no garçom e no totem." }), void qc.invalidateQueries({ queryKey: ["adicionais", produtoId] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-4">
      <div>
        <div className="font-medium">Adicionais no cardápio</div>
        <div className="text-sm text-zinc-500">Extras que o cliente escolhe ao pedir (ex.: bacon + R$ 4,00). Para combo, dê o mesmo Grupo às opções (ex.: "Bebida"): o cliente escolhe uma.</div>
      </div>
      {atual.map((x, i) => (
        <div key={i} className="grid grid-cols-[1fr_110px_120px_auto] items-end gap-2">
          <Campo rotulo={i === 0 ? "Adicional" : ""} aria-label={`Adicional ${i + 1}`} value={x.nome} onChange={(e) => setLista(atual.map((y, n) => (n === i ? { ...y, nome: e.target.value } : y)))} />
          <CampoDinheiro rotulo={i === 0 ? "Preço" : ""} valor={x.preco} aoMudar={(v) => setLista(atual.map((y, n) => (n === i ? { ...y, preco: v } : y)))} />
          <Campo rotulo={i === 0 ? "Grupo (combo)" : ""} aria-label={`Grupo ${i + 1}`} placeholder="—" value={x.grupo} onChange={(e) => setLista(atual.map((y, n) => (n === i ? { ...y, grupo: e.target.value } : y)))} />
          <button type="button" aria-label={`Tirar ${x.nome}`} className="mb-3 text-zinc-400 hover:text-red-600" onClick={() => setLista(atual.filter((_, n) => n !== i))}>
            <X className="size-5" aria-hidden />
          </button>
        </div>
      ))}
      <div className="flex gap-2">
        <Botao variante="secundario" onClick={() => setLista([...atual, { nome: "", preco: null, grupo: "" }])}>
          <Plus className="size-4" aria-hidden /> Adicional
        </Botao>
        {lista && (
          <Botao carregando={salvar.isPending} onClick={() => (setMsg(null), salvar.mutate())}>
            Salvar adicionais
          </Botao>
        )}
      </div>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
    </div>
  );
}
