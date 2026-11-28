import { UNIDADES, margem, normalizarCodigo } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Barcode, Plus, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Selo, Titulo, cn } from "../ui/base";
import { Explica } from "../ui/Explica";
import { gruposDe, textoLimite, type Limite } from "../food/combo";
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
  cest: string;
  modelo_tributario_id: string;
  codigos: string[];
  ativo: boolean;
};

const novo = (): Rascunho => ({ codigo: "", descricao: "", tipo: "produto", unidade: "UN", por_peso: false, preco: null, custo: null, controla_estoque: true, estoque_minimo: "", categoria_id: "", ncm: "", cest: "", modelo_tributario_id: "", codigos: [], ativo: true });

/** Lucro desejado sobre o custo (markup): custo R$ 10 + 50% = preço R$ 15. */
export const precoPelaMargem = (custo: number, pct: number) => Math.round(custo * (1 + pct / 100));
export const margemDoPreco = (custo: number, preco: number) => (custo > 0 ? Math.round(((preco - custo) / custo) * 1000) / 10 : null);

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
  const [lucro, setLucro] = useState("");
  const modelos = useQuery({ queryKey: ["modelos-tributarios"], queryFn: () => api<{ id: string; nome: string; padrao: boolean }[]>("GET", "/v1/fiscal/modelos").catch(() => []) });

  const abrir = async (id: string) => {
    setErro(null);
    const p = await api<ProdutoLista & { ncm: string | null; cest: string | null; modelo_tributario_id: string | null; codigos: string[] }>("GET", `/v1/produtos/${id}`);
    setEdicao({
      id: p.id, codigo: p.codigo, descricao: p.descricao, tipo: p.tipo, unidade: p.unidade, por_peso: p.por_peso, preco: p.preco, custo: p.custo,
      controla_estoque: p.controla_estoque, estoque_minimo: p.estoque_minimo === null ? "" : qtd(p.estoque_minimo, p.por_peso), categoria_id: p.categoria_id ?? "",
      ncm: p.ncm ?? "", cest: p.cest ?? "", modelo_tributario_id: p.modelo_tributario_id ?? "", codigos: p.codigos, ativo: p.ativo,
    });
    setLucro(p.custo && p.preco ? String(margemDoPreco(p.custo, p.preco) ?? "") : "");
  };

  const salvar = useMutation({
    mutationFn: async (r: Rascunho) => {
      if (r.preco === null) throw new ErroApi(422, "preco", "Informe o preço de venda.");
      const minimo = r.estoque_minimo.trim() ? lerQuantidade(r.estoque_minimo) : null;
      if (r.estoque_minimo.trim() && minimo === null) throw new ErroApi(422, "minimo", "Estoque mínimo inválido.");
      const corpo = {
        ...(r.codigo.trim() ? { codigo: r.codigo.trim() } : {}),
        descricao: r.descricao, tipo: r.tipo, unidade: r.unidade, por_peso: r.por_peso, preco: r.preco, custo: r.custo,
        controla_estoque: r.controla_estoque, estoque_minimo: minimo, categoria_id: r.categoria_id || null, ncm: r.ncm.trim() || null,
        cest: r.cest.trim() || null, modelo_tributario_id: r.modelo_tributario_id || null, codigos: r.codigos, ativo: r.ativo,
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
            <div className="flex flex-col gap-4 rounded-2xl border border-zinc-200 p-4">
              <div className="text-sm font-semibold">Preço e lucro</div>
              <div className="grid grid-cols-3 gap-3">
                <CampoDinheiro
                  rotulo="Custo"
                  valor={edicao.custo}
                  explica={{ texto: "Quanto você paga por uma unidade (ou por quilo, se vende por peso), com frete e impostos da compra." }}
                  aoMudar={(v) => {
                    const pct = Number(lucro.replace(",", "."));
                    setEdicao({ ...edicao, custo: v, ...(v && lucro.trim() && !Number.isNaN(pct) ? { preco: precoPelaMargem(v, pct) } : {}) });
                  }}
                />
                <Campo
                  rotulo="Lucro (%)"
                  inputMode="decimal"
                  placeholder="Ex.: 50"
                  value={lucro}
                  explica={{ texto: "Quanto você quer ganhar em cima do custo. Custo R$ 10,00 com 50% de lucro = preço R$ 15,00. Digitou o preço direto? O lucro é calculado sozinho.", pergunta: "Qual porcentagem de lucro sobre o custo é comum para o meu tipo de produto?" }}
                  onChange={(e) => {
                    const t = e.target.value.replace(/[^\d,.]/g, "");
                    setLucro(t);
                    const pct = Number(t.replace(",", "."));
                    if (edicao.custo && t.trim() && !Number.isNaN(pct)) setEdicao({ ...edicao, preco: precoPelaMargem(edicao.custo, pct) });
                  }}
                />
                <CampoDinheiro
                  rotulo="Preço de venda"
                  valor={edicao.preco}
                  ajuda={edicao.por_peso ? `por ${edicao.unidade}` : undefined}
                  aoMudar={(v) => {
                    setEdicao({ ...edicao, preco: v });
                    if (v && edicao.custo) setLucro(String(margemDoPreco(edicao.custo, v) ?? "").replace(".", ","));
                  }}
                />
              </div>
              {edicao.preco !== null && edicao.custo !== null && edicao.custo > 0 && (
                <p className={cn("text-sm", edicao.preco < edicao.custo ? "text-red-600" : "text-zinc-500")}>
                  {edicao.preco < edicao.custo
                    ? `Atenção: vendendo abaixo do custo (prejuízo de ${reais(edicao.custo - edicao.preco)} por unidade).`
                    : `Lucro de ${reais(edicao.preco - edicao.custo)} por unidade${m ? ` · margem de ${m} sobre a venda` : ""}.`}
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Seletor rotulo="Tipo" valor={edicao.tipo} opcoes={[{ valor: "produto", nome: "Produto" }, { valor: "servico", nome: "Serviço" }]} aoMudar={(v) => setEdicao({ ...edicao, tipo: v, ...(v === "servico" ? { por_peso: false, controla_estoque: false } : {}) })} />
              <Seletor rotulo="Unidade" valor={edicao.unidade} opcoes={UNIDADES.map((u) => ({ valor: u, nome: u }))} aoMudar={(v) => setEdicao({ ...edicao, unidade: v })} />
            </div>
            {edicao.tipo === "produto" && (
              <Interruptor rotulo="Vendido por peso" ajuda="O preço é por quilo (ou litro). O caixa lê o peso da balança ou da etiqueta da balança." marcado={edicao.por_peso} aoMudar={(v) => setEdicao({ ...edicao, por_peso: v, unidade: v && edicao.unidade === "UN" ? "KG" : edicao.unidade })} />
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

            <Campo
              rotulo="Código interno"
              placeholder="automático"
              explica={{ texto: "Um código curto seu (ex.: 101). É o que a balança imprime na etiqueta e o que o caixa digita rápido. Se deixar em branco, o sistema cria." }}
              value={edicao.codigo}
              onChange={(e) => setEdicao({ ...edicao, codigo: e.target.value })}
            />

            {edicao.tipo === "produto" && (
              <div className="flex flex-col gap-4 rounded-2xl border border-zinc-200 p-4">
                <div className="text-sm font-semibold">Nota fiscal (tributação)</div>
                <div className="grid grid-cols-2 gap-3">
                  <Campo
                    rotulo="NCM"
                    inputMode="numeric"
                    placeholder="8 números"
                    explica={{
                      texto: "Código do produto na tabela da Receita (8 números). Sem ele a nota não sai. Está na nota de compra do fornecedor, no item do produto.",
                      pergunta: `Qual é o NCM de "${edicao.descricao || "este produto"}"?`,
                    }}
                    value={edicao.ncm}
                    onChange={(e) => setEdicao({ ...edicao, ncm: e.target.value.replace(/\D/g, "").slice(0, 8) })}
                  />
                  <Campo
                    rotulo="CEST"
                    inputMode="numeric"
                    placeholder="7 números (se tiver)"
                    explica={{
                      texto: "Só para produtos com substituição tributária (bebidas, cigarro, peças, remédios...). Também vem na nota do fornecedor. Se não tiver, deixe em branco.",
                      pergunta: `"${edicao.descricao || "este produto"}" tem CEST? Qual?`,
                    }}
                    value={edicao.cest}
                    onChange={(e) => setEdicao({ ...edicao, cest: e.target.value.replace(/\D/g, "").slice(0, 7) })}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <span className="flex items-center gap-1.5 text-sm font-medium text-zinc-800">
                    Modelo tributário
                    <Explica
                      texto="Diz como o imposto deste produto é calculado: ICMS, PIS/COFINS e, com a reforma, IBS e CBS (CST e classificação). Crie os modelos em Notas fiscais > Modelos tributários; o modelo padrão vale para quem não escolher."
                      pergunta={`Qual modelo tributário usar para "${edicao.descricao || "este produto"}" na minha empresa?`}
                    />
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {[{ id: "", nome: "Padrão da empresa", padrao: false }, ...(modelos.data ?? [])].map((md) => (
                      <button
                        key={md.id || "padrao"}
                        type="button"
                        aria-pressed={edicao.modelo_tributario_id === md.id}
                        onClick={() => setEdicao({ ...edicao, modelo_tributario_id: md.id })}
                        className={cn("h-11 rounded-xl border px-4 text-sm font-medium transition-colors", edicao.modelo_tributario_id === md.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300")}
                      >
                        {md.nome}
                        {md.padrao ? " (padrão)" : ""}
                      </button>
                    ))}
                  </div>
                  {(modelos.data ?? []).length === 0 && <p className="text-sm text-zinc-500">Nenhum modelo criado ainda. Para emitir nota, crie o primeiro em Notas fiscais.</p>}
                </div>
              </div>
            )}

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
                <Interruptor rotulo="Controlar estoque" ajuda="O sistema conta quanto tem: baixa na venda e soma na entrada. Desligue para o que não se conta (ex.: sacola, gelo)." marcado={edicao.controla_estoque} aoMudar={(v) => setEdicao({ ...edicao, controla_estoque: v })} />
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

/** Monte o produto no jeito do iFood: grupos de escolha (com mínimo e máximo) e extras livres; a lista inteira é salva de uma vez. */
function AdicionaisProduto({ produtoId }: { produtoId: string }) {
  const qc = useQueryClient();
  type Item = { id: string; nome: string; preco: number; grupo: string | null; grupo_min: number | null; grupo_max: number | null };
  const q = useQuery({ queryKey: ["adicionais", produtoId], queryFn: () => api<Item[]>("GET", `/v1/produtos/${produtoId}/adicionais`) });
  const [lista, setLista] = useState<{ id?: string; nome: string; preco: number | null; grupo: string }[] | null>(null);
  const [limites, setLimites] = useState<Record<string, Limite> | null>(null);
  const atual = lista ?? (q.data ?? []).map((x) => ({ id: x.id, nome: x.nome, preco: x.preco as number | null, grupo: x.grupo ?? "" }));
  const doServidor = Object.fromEntries(gruposDe(q.data ?? []).map((g) => [g.nome, g.limite]));
  const nomesGrupos = [...new Set(atual.map((x) => x.grupo.trim()).filter(Boolean))];
  const limiteDe = (g: string): Limite => limites?.[g] ?? doServidor[g] ?? { minimo: 1, maximo: 1 };
  const mudarLimite = (g: string, l: Limite) => setLimites({ ...(limites ?? doServidor), [g]: l });
  const sujo = lista !== null || limites !== null;
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const salvar = useMutation({
    mutationFn: () =>
      api("PUT", `/v1/produtos/${produtoId}/adicionais`, {
        adicionais: atual.filter((x) => x.nome.trim()).map((x) => ({ ...(x.id ? { id: x.id } : {}), nome: x.nome.trim(), preco: x.preco ?? 0, grupo: x.grupo.trim() || null })),
        grupos: nomesGrupos.map((g) => ({ nome: g, ...limiteDe(g) })),
      }),
    onSuccess: () => (setLista(null), setLimites(null), setMsg({ tipo: "ok", texto: "Salvo. Já aparece no cardápio, no garçom, no totem, no delivery e no caixa." }), void qc.invalidateQueries({ queryKey: ["adicionais", produtoId] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  const chip = (ativo: boolean, texto: string, aoClicar: () => void) => (
    <button key={texto} type="button" aria-pressed={ativo} onClick={aoClicar} className={cn("h-10 min-w-10 rounded-xl border px-3 text-sm font-medium transition-colors", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300")}>
      {texto}
    </button>
  );
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-4">
      <div>
        <div className="flex items-center gap-1.5 font-medium">
          Montar o produto (adicionais e combo)
          <Explica texto={'Como no iFood. Dê o mesmo "Grupo" às opções que o cliente escolhe juntas (ex.: Bebida: Coca, Suco; Molhos: Ketchup, Maionese). Em cada grupo você diz o mínimo e o máximo. Sem grupo = extra livre (ex.: Bacon + R$ 4,00).'} pergunta="Como montar um combo com bebida e acompanhamentos no Caixaí?" />
        </div>
        <div className="text-sm text-zinc-500">O preço de cada opção soma no preço do produto. Opção sem preço aparece como "incluso".</div>
      </div>
      {atual.map((x, i) => (
        <div key={i} className="grid grid-cols-[1fr_110px_130px_auto] items-end gap-2">
          <Campo rotulo={i === 0 ? "Opção" : ""} aria-label={`Opção ${i + 1}`} value={x.nome} onChange={(e) => setLista(atual.map((y, n) => (n === i ? { ...y, nome: e.target.value } : y)))} />
          <CampoDinheiro rotulo={i === 0 ? "Preço extra" : ""} valor={x.preco} aoMudar={(v) => setLista(atual.map((y, n) => (n === i ? { ...y, preco: v } : y)))} />
          <Campo rotulo={i === 0 ? "Grupo" : ""} aria-label={`Grupo ${i + 1}`} placeholder="extra livre" value={x.grupo} onChange={(e) => setLista(atual.map((y, n) => (n === i ? { ...y, grupo: e.target.value } : y)))} />
          <button type="button" aria-label={`Tirar ${x.nome}`} className="mb-1 flex size-11 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-red-600" onClick={() => setLista(atual.filter((_, n) => n !== i))}>
            <X className="size-5" aria-hidden />
          </button>
        </div>
      ))}
      <Botao variante="secundario" onClick={() => setLista([...atual, { nome: "", preco: null, grupo: nomesGrupos.at(-1) ?? "" }])}>
        <Plus className="size-4" aria-hidden /> Opção
      </Botao>
      {nomesGrupos.length > 0 && (
        <div className="flex flex-col gap-3 rounded-xl bg-zinc-50 p-3">
          <div className="text-sm font-semibold">Regras de cada grupo</div>
          {nomesGrupos.map((g) => {
            const l = limiteDe(g);
            return (
              <div key={g} className="flex flex-col gap-2">
                <div className="text-sm">
                  <span className="font-medium">{g}</span> <span className="text-zinc-500">· o cliente vê: {textoLimite(l)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-16 text-xs text-zinc-500">Mínimo</span>
                  {[0, 1, 2, 3].map((n) => chip(l.minimo === n, n === 0 ? "Opcional" : String(n), () => mudarLimite(g, { minimo: n, maximo: l.maximo !== 0 && l.maximo < n ? n : l.maximo })))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-16 text-xs text-zinc-500">Máximo</span>
                  {[1, 2, 3, 4, 5, 0].map((n) => chip(l.maximo === n, n === 0 ? "Sem limite" : String(n), () => mudarLimite(g, { minimo: n !== 0 && l.minimo > n ? n : l.minimo, maximo: n })))}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {sujo && (
        <Botao carregando={salvar.isPending} onClick={() => (setMsg(null), salvar.mutate())}>
          Salvar montagem
        </Botao>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
    </div>
  );
}
