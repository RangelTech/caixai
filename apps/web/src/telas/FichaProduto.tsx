import { UNIDADES, margem, normalizarCodigo } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Barcode, Camera, ImageOff, Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, ErroApi } from "../api";
import { gruposDe, textoLimite, type Limite } from "../food/combo";
import { useAreas } from "../food/areas";
import { Aviso, Botao, Campo, cn } from "../ui/base";
import { apagarRascunho, useGuardarRascunho } from "../ui/rascunho";
import { useSessao } from "../app";
import { ComposicaoProduto } from "./Composicao";
import { FarmaciaProduto } from "./Farmacia";
import { Interruptor } from "../ui/busca";
import { Explica } from "../ui/Explica";
import { CampoDinheiro, lerQuantidade, qtd, reais, useAtrasado } from "../ui/numeros";
import { TextoComVoz } from "../ui/Microfone";

export interface Categoria {
  id: string;
  nome: string;
  ordem?: number;
}

export type Rascunho = {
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
  setor: string;
  no_cardapio: boolean;
  oferta_totem: boolean;
  no_ifood: boolean;
  /** Só leitura: quanto tem na loja agora (null = não controla ou produto novo). */
  saldo: number | null;
  foto: string | null;
  fotoMudou: boolean;
  marca: string;
  referencia: string;
  localizacao: string;
  embalagem_qtd: string;
  preco_atacado: number | null;
  atacado_min: string;
  ctribnac: string;
  cnbs: string;
  /** Agenda: duração do serviço (min) e se o cliente marca pelo link. */
  duracao_min: string;
  agenda_online: boolean;
  /** Loja online (spec 67 §29): vende no site, destaque na página inicial, texto do site e peso. */
  online: boolean;
  destaque_online: boolean;
  descricao_online: string;
  peso_g: string;
};

/** Produto em branco. `base` guarda as escolhas do anterior quando cadastra vários em sequência. */
export const rascunhoNovo = (base: Partial<Rascunho> = {}): Rascunho => ({
  codigo: "", descricao: "", tipo: "produto", unidade: "UN", por_peso: false, preco: null, custo: null, controla_estoque: true, estoque_minimo: "",
  categoria_id: "", ncm: "", cest: "", modelo_tributario_id: "", codigos: [], ativo: true, setor: "", no_cardapio: true, oferta_totem: false, no_ifood: false, saldo: null, foto: null, fotoMudou: false,
  marca: "", referencia: "", localizacao: "", embalagem_qtd: "", preco_atacado: null, atacado_min: "", ctribnac: "", cnbs: "", duracao_min: "", agenda_online: false,
  online: false, destaque_online: false, descricao_online: "", peso_g: "",
  ...base,
});

export async function carregarRascunho(id: string): Promise<Rascunho> {
  const p = await api<{
    id: string; codigo: string; descricao: string; tipo: "produto" | "servico"; unidade: string; por_peso: boolean; preco: number; custo: number | null; controla_estoque: boolean;
    estoque_minimo: number | null; categoria_id: string | null; ncm: string | null; cest: string | null; modelo_tributario_id: string | null; codigos: string[]; ativo: boolean;
    setor: string | null; no_cardapio: boolean; oferta_totem?: boolean; no_ifood?: boolean; saldo: number | null; foto: string | null;
    marca: string | null; referencia: string | null; localizacao: string | null; embalagem_qtd: number | null; preco_atacado: number | null; atacado_min: number | null; ctribnac: string | null; cnbs: string | null; duracao_min?: number | null; agenda_online?: boolean;
    online?: boolean; destaque_online?: boolean; descricao_online?: string | null; peso_g?: number | null;
  }>("GET", `/v1/produtos/${id}`);
  return {
    id: p.id, codigo: p.codigo, descricao: p.descricao, tipo: p.tipo, unidade: p.unidade, por_peso: p.por_peso, preco: p.preco, custo: p.custo, controla_estoque: p.controla_estoque,
    estoque_minimo: p.estoque_minimo === null ? "" : qtd(p.estoque_minimo, p.por_peso), categoria_id: p.categoria_id ?? "", ncm: p.ncm ?? "", cest: p.cest ?? "",
    modelo_tributario_id: p.modelo_tributario_id ?? "", codigos: p.codigos, ativo: p.ativo, setor: p.setor ?? "", no_cardapio: p.no_cardapio, oferta_totem: p.oferta_totem ?? false, no_ifood: p.no_ifood ?? false, saldo: p.saldo, foto: p.foto, fotoMudou: false,
    marca: p.marca ?? "", referencia: p.referencia ?? "", localizacao: p.localizacao ?? "", embalagem_qtd: p.embalagem_qtd ? String(p.embalagem_qtd) : "",
    preco_atacado: p.preco_atacado, atacado_min: p.atacado_min ? qtd(p.atacado_min, p.por_peso) : "", ctribnac: p.ctribnac ?? "", cnbs: p.cnbs ?? "", duracao_min: p.duracao_min ? String(p.duracao_min) : "", agenda_online: !!p.agenda_online,
    online: !!p.online, destaque_online: !!p.destaque_online, descricao_online: p.descricao_online ?? "", peso_g: p.peso_g ? String(p.peso_g) : "",
  };
}

/** Lucro desejado sobre o custo (markup): custo R$ 10 + 50% = preço R$ 15. */
export const precoPelaMargem = (custo: number, pct: number) => Math.round(custo * (1 + pct / 100));
export const margemDoPreco = (custo: number, preco: number) => (custo > 0 ? Math.round(((preco - custo) / custo) * 1000) / 10 : null);

/** Margem em % com uma casa, para mostrar enquanto digita o preço. */
export function textoMargem(preco: number | null, custo: number | null): string | null {
  if (preco === null) return null;
  const m = margem(preco, custo);
  return m === null ? null : `${(m / 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
}

/** Unidades que quase todo mundo usa ficam à mostra; o resto aparece no "Outras". */
const UNIDADES_COMUNS = ["UN", "KG", "L", "CX", "PCT"] as const;
const NOME_UNIDADE: Record<string, string> = { UN: "Unidade", KG: "Quilo", G: "Grama", L: "Litro", ML: "Mililitro", M: "Metro", M2: "Metro²", M3: "Metro³", CX: "Caixa", PCT: "Pacote", DZ: "Dúzia", PAR: "Par", H: "Hora" };

/** Reduz a foto no aparelho (lado maior 800 px, JPEG) antes de enviar: cardápio leve, abre rápido no celular. */
export async function reduzirFotoProduto(f: File): Promise<string> {
  const img = await createImageBitmap(f);
  const escala = Math.min(1, 800 / Math.max(img.width, img.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(img.width * escala);
  cv.height = Math.round(img.height * escala);
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/jpeg", 0.8);
}

function Bloco({ titulo, explica, children, className }: { titulo: string; explica?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-4 rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.04)]", className)}>
      <h3 className="flex items-center gap-1.5 text-[15px] font-semibold text-zinc-900">
        {titulo}
        {explica}
      </h3>
      {children}
    </section>
  );
}

function Chip({ ativo, aoClicar, children, rotulo }: { ativo: boolean; aoClicar: () => void; children: ReactNode; rotulo?: string }) {
  return (
    <button
      type="button"
      aria-pressed={ativo}
      aria-label={rotulo}
      onClick={aoClicar}
      className={cn("h-11 rounded-xl border px-4 text-[15px] font-medium transition-colors", ativo ? "border-zinc-900 bg-zinc-900 text-white shadow-sm" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300")}
    >
      {children}
    </button>
  );
}

/**
 * Ficha do produto em tela cheia. Pensada para cadastrar vários em sequência (bipa, digita nome e preço, Ctrl+Enter)
 * e para editar rápido: o que importa à esquerda, foto/estoque/categoria/cardápio à direita.
 */
export function FichaProduto({ inicial, aoFechar }: { inicial: Rascunho; aoFechar: () => void }) {
  const qc = useQueryClient();
  const [edicao, setEdicao] = useState<Rascunho>(inicial);
  const [original, setOriginal] = useState(JSON.stringify(inicial));
  const [erro, setErro] = useState<string | null>(null);
  const [salvos, setSalvos] = useState<string[]>([]);
  const [codigoDigitado, setCodigoDigitado] = useState("");
  const [novaCategoria, setNovaCategoria] = useState("");
  const [novoSetor, setNovoSetor] = useState<string | null>(null);
  const areas = useAreas();
  const criarArea = useMutation({
    mutationFn: (nome: string) => api<{ chave: string }>("POST", "/v1/areas-producao", { nome }),
    onSuccess: (r) => (void qc.invalidateQueries({ queryKey: ["areas-producao"] }), mudar({ setor: r.chave }), setNovoSetor(null)),
    onError: (x) => setErro(x instanceof ErroApi ? x.message : "Não deu para criar a área."),
  });
  const [todasUnidades, setTodasUnidades] = useState(!UNIDADES_COMUNS.includes(inicial.unidade as never));
  const [lucro, setLucro] = useState(inicial.custo && inicial.preco ? String(margemDoPreco(inicial.custo, inicial.preco) ?? "").replace(".", ",") : "");
  const descricaoRef = useRef<HTMLInputElement>(null);
  const fotoRef = useRef<HTMLInputElement>(null);
  const categorias = useQuery({ queryKey: ["categorias"], queryFn: () => api<Categoria[]>("GET", "/v1/categorias") });
  const modelos = useQuery({ queryKey: ["modelos-tributarios"], queryFn: () => api<{ id: string; nome: string; padrao: boolean; perfil?: { cclass_trib?: string } }[]>("GET", "/v1/fiscal/modelos").catch(() => []) });
  const sujo = JSON.stringify(edicao) !== original;
  // rascunho que não se perde (spec 73 §9.4): a foto fica de fora (pesada); o resto volta se o navegador cair
  const { eu } = useSessao();
  const escopo = `${eu.empresa.id}.${eu.usuario.id}`;
  useGuardarRascunho(escopo, "produto", { ...edicao, foto: null, fotoMudou: false }, edicao.descricao.trim(), sujo);
  const novo = !edicao.id;
  const e = edicao;
  const mudar = (p: Partial<Rascunho>) => setEdicao((x) => ({ ...x, ...p }));

  const salvar = useMutation({
    mutationFn: async ({ r }: { r: Rascunho; continuar: boolean }) => {
      if (!r.descricao.trim()) throw new ErroApi(422, "descricao", "Escreva o nome do produto.");
      if (r.preco === null) throw new ErroApi(422, "preco", "Informe o preço de venda.");
      const minimo = r.estoque_minimo.trim() ? lerQuantidade(r.estoque_minimo) : null;
      if (r.estoque_minimo.trim() && minimo === null) throw new ErroApi(422, "minimo", "Estoque mínimo inválido.");
      const atacadoMin = r.atacado_min.trim() ? lerQuantidade(r.atacado_min) : null;
      if (r.atacado_min.trim() && !atacadoMin) throw new ErroApi(422, "atacado", "Quantidade do atacado inválida.");
      const emb = r.embalagem_qtd.trim() ? Number(r.embalagem_qtd.replace(/\D/g, "")) : null;
      const corpo = {
        ...(r.codigo.trim() ? { codigo: r.codigo.trim() } : {}),
        descricao: r.descricao.trim(), tipo: r.tipo, unidade: r.unidade, por_peso: r.por_peso, preco: r.preco, custo: r.custo,
        controla_estoque: r.controla_estoque, estoque_minimo: minimo, categoria_id: r.categoria_id || null, ncm: r.ncm.trim() || null,
        cest: r.cest.trim() || null, modelo_tributario_id: r.modelo_tributario_id || null, codigos: r.codigos, ativo: r.ativo,
        setor: r.setor.trim() || null, no_cardapio: r.no_cardapio, oferta_totem: r.oferta_totem, no_ifood: r.no_ifood,
        marca: r.marca.trim() || null, referencia: r.referencia.trim() || null, localizacao: r.localizacao.trim() || null,
        embalagem_qtd: emb && emb >= 2 ? emb : null, preco_atacado: r.preco_atacado, atacado_min: atacadoMin,
        ctribnac: r.tipo === "servico" && r.ctribnac.length === 6 ? r.ctribnac : null, cnbs: r.tipo === "servico" && r.cnbs.length === 9 ? r.cnbs : null,
        duracao_min: r.tipo === "servico" && Number(r.duracao_min) >= 5 ? Math.min(1440, Math.round(Number(r.duracao_min))) : null, agenda_online: r.tipo === "servico" && r.agenda_online,
        online: r.tipo === "produto" && !r.por_peso && r.online, destaque_online: r.destaque_online, descricao_online: r.descricao_online.trim() || null,
        peso_g: Number(r.peso_g) >= 1 ? Math.round(Number(r.peso_g)) : null,
      };
      const id = r.id ? (await api("PATCH", `/v1/produtos/${r.id}`, corpo), r.id) : (await api<{ id: string }>("POST", "/v1/produtos", corpo)).id;
      if (r.fotoMudou) await (r.foto ? api("PUT", `/v1/produtos/${id}/foto`, { imagem: r.foto }) : api("DELETE", `/v1/produtos/${id}/foto`));
      return id;
    },
    onSuccess: (_id, { r, continuar }) => {
      void qc.invalidateQueries({ queryKey: ["produtos"] });
      void qc.invalidateQueries({ queryKey: ["cardapio"] });
      apagarRascunho(escopo, "produto");
      if (!continuar) return aoFechar();
      // próximo produto já com as escolhas do anterior (categoria, unidade, tributação, setor)
      const prox = rascunhoNovo({ tipo: r.tipo, unidade: r.unidade, por_peso: r.por_peso, categoria_id: r.categoria_id, modelo_tributario_id: r.modelo_tributario_id, ncm: "", setor: r.setor, controla_estoque: r.controla_estoque, no_cardapio: r.no_cardapio, no_ifood: r.no_ifood, marca: r.marca, localizacao: r.localizacao });
      setSalvos((s) => [r.descricao.trim(), ...s].slice(0, 5));
      setEdicao(prox);
      setOriginal(JSON.stringify(prox));
      setLucro(lucro);
      setErro(null);
      setTimeout(() => descricaoRef.current?.focus(), 30);
    },
    onError: (x) => setErro(x instanceof ErroApi ? x.message : "Não foi possível salvar."),
  });
  const enviar = (continuar: boolean) => (setErro(null), salvar.mutate({ r: edicao, continuar }));

  const criarCategoria = useMutation({
    mutationFn: (nome: string) => api<{ id: string }>("POST", "/v1/categorias", { nome }),
    onSuccess: (r) => (void qc.invalidateQueries({ queryKey: ["categorias"] }), mudar({ categoria_id: r.id }), setNovaCategoria("")),
    onError: (x) => setErro(x instanceof ErroApi ? x.message : "Não foi possível criar a categoria."),
  });

  const fechar = () => {
    if (sujo && !window.confirm("Sair sem salvar o que mudou?")) return;
    apagarRascunho(escopo, "produto");
    aoFechar();
  };

  // atalhos: Ctrl+Enter salva (e continua no novo), Ctrl+S salva, Esc fecha
  useEffect(() => {
    const f = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === "Escape") return void fechar();
      if ((ev.ctrlKey || ev.metaKey) && (ev.key === "Enter" || ev.key.toLowerCase() === "s")) {
        ev.preventDefault();
        if (!salvar.isPending) enviar(ev.key === "Enter" && novo);
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  });

  const adicionarCodigo = (ev: KeyboardEvent<HTMLInputElement>) => {
    // o leitor de código de barras "digita" o código e manda Enter
    if (ev.key !== "Enter") return;
    ev.preventDefault();
    const c = normalizarCodigo(codigoDigitado);
    if (c && !e.codigos.includes(c)) mudar({ codigos: [...e.codigos, c] });
    setCodigoDigitado("");
    if (c && !e.descricao) descricaoRef.current?.focus();
  };

  const escolherFoto = async (f: File | undefined) => {
    if (!f) return;
    try {
      mudar({ foto: await reduzirFotoProduto(f), fotoMudou: true });
    } catch {
      setErro("Não deu para ler essa imagem. Tente uma foto JPG ou PNG.");
    }
  };

  const m = textoMargem(e.preco, e.custo);
  const unidades = todasUnidades ? UNIDADES : UNIDADES_COMUNS;
  const abaixo = e.saldo !== null && e.estoque_minimo.trim() && lerQuantidade(e.estoque_minimo) !== null && e.saldo < lerQuantidade(e.estoque_minimo)!;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={novo ? "Novo produto" : "Editar produto"} className="fixed inset-0 z-40 flex flex-col bg-zinc-50">
      <header className="flex shrink-0 items-center gap-3 border-b border-zinc-200/80 bg-white px-4 py-3 sm:px-8">
        <button type="button" onClick={fechar} aria-label="Voltar para a lista" className="rounded-xl p-2.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900">
          <ArrowLeft className="size-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold">{novo ? (e.descricao.trim() || "Novo produto") : e.descricao || "Editar produto"}</h2>
          <p className="truncate text-sm text-zinc-500">
            {novo ? "Ctrl+Enter salva e já abre o próximo" : `Cód. ${e.codigo}${sujo ? " · alterações não salvas" : ""}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Botao variante="secundario" className="hidden sm:inline-flex" onClick={fechar}>
            Cancelar
          </Botao>
          {novo && (
            <Botao variante="secundario" carregando={salvar.isPending && salvar.variables?.continuar} onClick={() => enviar(true)}>
              Salvar e cadastrar outro
            </Botao>
          )}
          <Botao carregando={salvar.isPending && !salvar.variables?.continuar} onClick={() => enviar(false)}>
            Salvar
          </Botao>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex min-w-0 flex-col gap-6">
            {salvos.length > 0 && (
              <Aviso tipo="ok">
                Salvo: {salvos[0]}
                {salvos.length > 1 ? ` (e mais ${salvos.length - 1} nesta sequência)` : ""}. Pode cadastrar o próximo.
              </Aviso>
            )}
            {erro && <Aviso>{erro}</Aviso>}

            <Bloco titulo="O que você vende">
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tipo">
                <Chip ativo={e.tipo === "produto"} aoClicar={() => mudar({ tipo: "produto", controla_estoque: e.id ? e.controla_estoque : true })}>
                  Produto
                </Chip>
                <Chip ativo={e.tipo === "servico"} aoClicar={() => mudar({ tipo: "servico", por_peso: false, controla_estoque: false, unidade: e.unidade === "KG" ? "UN" : e.unidade })}>
                  Serviço
                </Chip>
              </div>
              <Campo ref={descricaoRef} rotulo={e.tipo === "servico" ? "Nome do serviço" : "Nome do produto"} autoFocus={!novo || !!e.codigos.length} placeholder={e.tipo === "servico" ? "Ex.: Troca de tela" : "Ex.: Coca-Cola lata 350 ml"} value={e.descricao} onChange={(x) => mudar({ descricao: x.target.value })} />
              {e.tipo === "produto" && (
                <div className="flex flex-col gap-2">
                  <label htmlFor="codigos" className="text-sm font-medium text-zinc-800">
                    Código de barras
                  </label>
                  {e.codigos.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {e.codigos.map((c) => (
                        <span key={c} className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 py-1 pl-3 pr-1.5 text-sm tabular-nums">
                          {c}
                          <button type="button" aria-label={`Tirar ${c}`} onClick={() => mudar({ codigos: e.codigos.filter((x) => x !== c) })} className="rounded-full p-0.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900">
                            <X className="size-3.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="relative">
                    <Barcode className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" aria-hidden />
                    <input
                      id="codigos"
                      autoFocus={novo && !e.codigos.length}
                      value={codigoDigitado}
                      onChange={(x) => setCodigoDigitado(x.target.value)}
                      onKeyDown={adicionarCodigo}
                      placeholder="Passe o leitor ou digite e tecle Enter (pode ter mais de um)"
                      className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-3.5 text-[15px] shadow-xs focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
                    />
                  </div>
                </div>
              )}
              {e.tipo === "produto" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Campo rotulo="Marca" placeholder="Ex.: Bosch, Nestlé" value={e.marca} onChange={(x) => mudar({ marca: x.target.value })} />
                  <Campo
                    rotulo="Referência do fabricante"
                    placeholder="Ex.: 0986BB0578"
                    explica={{ texto: "O código da peça/produto no catálogo do fabricante ou do fornecedor. O caixa e a busca acham o produto por ela (útil em autopeças, material e distribuidora)." }}
                    value={e.referencia}
                    onChange={(x) => mudar({ referencia: x.target.value })}
                  />
                </div>
              )}
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium text-zinc-800">{e.tipo === "servico" ? "Cobrado por" : "Vendido por"}</span>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Unidade">
                  {unidades.map((u) => (
                    <Chip key={u} ativo={e.unidade === u} aoClicar={() => mudar({ unidade: u, por_peso: e.tipo === "produto" && ["KG", "G", "L", "ML", "M", "M2", "M3"].includes(u) ? e.por_peso : false })}>
                      {NOME_UNIDADE[u] ?? u}
                    </Chip>
                  ))}
                  {!todasUnidades && (
                    <button type="button" onClick={() => setTodasUnidades(true)} className="h-11 rounded-xl px-3 text-[15px] font-medium text-zinc-500 underline-offset-4 hover:text-zinc-900 hover:underline">
                      Outras
                    </button>
                  )}
                </div>
              </div>
              {e.tipo === "produto" && ["KG", "G", "L", "ML", "M", "M2", "M3"].includes(e.unidade) && (
                <Interruptor rotulo="Vendido na balança (por peso/medida)" ajuda="O preço é por quilo (ou litro, metro). O caixa lê o peso da balança ou a etiqueta da balança." marcado={e.por_peso} aoMudar={(v) => mudar({ por_peso: v })} />
              )}
              <Campo
                rotulo="Código interno"
                placeholder="automático"
                explica={{ texto: "Um código curto seu (ex.: 101). É o que a balança imprime na etiqueta e o que o caixa digita rápido. Se deixar em branco, o sistema cria." }}
                value={e.codigo}
                onChange={(x) => mudar({ codigo: x.target.value })}
              />
            </Bloco>

            <Bloco titulo="Preço e lucro">
              <div className="grid gap-3 sm:grid-cols-3">
                <CampoDinheiro
                  rotulo="Custo"
                  valor={e.custo}
                  explica={{ texto: "Quanto você paga por uma unidade (ou por quilo, se vende por peso), com frete e impostos da compra." }}
                  aoMudar={(v) => {
                    const pct = Number(lucro.replace(",", "."));
                    mudar({ custo: v, ...(v && lucro.trim() && !Number.isNaN(pct) ? { preco: precoPelaMargem(v, pct) } : {}) });
                  }}
                />
                <Campo
                  rotulo="Lucro (%)"
                  inputMode="decimal"
                  placeholder="Ex.: 50"
                  value={lucro}
                  explica={{ texto: "Quanto você quer ganhar em cima do custo. Custo R$ 10,00 com 50% de lucro = preço R$ 15,00. Digitou o preço direto? O lucro é calculado sozinho.", pergunta: "Qual porcentagem de lucro sobre o custo é comum para o meu tipo de produto?" }}
                  onChange={(x) => {
                    const t = x.target.value.replace(/[^\d,.]/g, "");
                    setLucro(t);
                    const pct = Number(t.replace(",", "."));
                    if (e.custo && t.trim() && !Number.isNaN(pct)) mudar({ preco: precoPelaMargem(e.custo, pct) });
                  }}
                />
                <CampoDinheiro
                  rotulo="Preço de venda"
                  valor={e.preco}
                  ajuda={e.por_peso ? `por ${NOME_UNIDADE[e.unidade]?.toLowerCase() ?? e.unidade}` : undefined}
                  aoMudar={(v) => {
                    mudar({ preco: v });
                    if (v && e.custo) setLucro(String(margemDoPreco(e.custo, v) ?? "").replace(".", ","));
                  }}
                />
              </div>
              {e.tipo === "produto" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <CampoDinheiro
                    rotulo="Preço de atacado"
                    valor={e.preco_atacado}
                    explica={{ texto: "Preço menor para quem leva mais. Vale no caixa, no pedido e no orçamento: a partir da quantidade ao lado, cada unidade sai por este preço." }}
                    aoMudar={(v) => mudar({ preco_atacado: v })}
                  />
                  <Campo rotulo="A partir de (quantidade)" inputMode="decimal" placeholder={e.embalagem_qtd ? `Ex.: ${e.embalagem_qtd}` : "Ex.: 12"} value={e.atacado_min} onChange={(x) => mudar({ atacado_min: x.target.value.replace(/[^\d,.]/g, "") })} />
                </div>
              )}
              {e.preco !== null && e.custo !== null && e.custo > 0 && (
                <p className={cn("text-sm", e.preco < e.custo ? "text-red-600" : "text-zinc-500")}>
                  {e.preco < e.custo
                    ? `Atenção: vendendo abaixo do custo (prejuízo de ${reais(e.custo - e.preco)} por unidade).`
                    : `Lucro de ${reais(e.preco - e.custo)} por unidade${m ? ` · margem de ${m} sobre a venda` : ""}.`}
                </p>
              )}
            </Bloco>

            <Bloco
              titulo={e.tipo === "produto" ? "Nota fiscal (tributação)" : "Nota de serviço"}
              explica={
                <Explica
                  texto={
                    e.tipo === "produto"
                      ? "Com NCM e o modelo tributário o produto já sai certo na NFC-e, na NF-e, no pedido e no orçamento. Com a reforma, o IBS e a CBS vêm do modelo (CST e classificação)."
                      : "O serviço sai na NFS-e com o código de serviço e o ISS da configuração da nota de serviço (Notas fiscais > Configurar). O modelo tributário define IBS e CBS."
                  }
                  pergunta={`Como configurar a tributação de "${e.descricao || "este item"}" na minha empresa?`}
                />
              }
            >
              {e.tipo === "produto" && (
                <div className="grid gap-3">
                  <CampoNcm valor={e.ncm} nomeProduto={e.descricao} aoMudar={(ncm) => mudar({ ncm })} />
                  <CampoCest valor={e.cest} ncm={e.ncm} nomeProduto={e.descricao} aoMudar={(cest) => mudar({ cest })} />
                  <ReformaPeloNcm
                    ncm={e.ncm}
                    cclassAtual={(modelos.data ?? []).find((m) => (e.modelo_tributario_id ? m.id === e.modelo_tributario_id : m.padrao))?.perfil?.cclass_trib ?? null}
                    aoUsar={(id) => (void qc.invalidateQueries({ queryKey: ["modelos-tributarios"] }), mudar({ modelo_tributario_id: id }))}
                  />
                </div>
              )}
              {e.tipo === "servico" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Campo
                    rotulo="Código de tributação nacional"
                    inputMode="numeric"
                    placeholder="6 números (vazio = padrão da loja)"
                    explica={{ texto: "O código do serviço na NFS-e nacional (cTribNac, 6 números, ex.: 140101 para manutenção e conserto). Cada serviço pode ter o seu; em branco, a nota usa o código padrão da loja.", pergunta: `Qual código de tributação nacional (cTribNac) da NFS-e para "${e.descricao || "este serviço"}"?` }}
                    value={e.ctribnac}
                    onChange={(x) => mudar({ ctribnac: x.target.value.replace(/\D/g, "").slice(0, 6) })}
                  />
                  <Campo
                    rotulo="NBS"
                    inputMode="numeric"
                    placeholder="9 números (opcional)"
                    explica={{ texto: "Nomenclatura Brasileira de Serviços: usada pela reforma (IBS/CBS) no serviço. Em branco, vale a da loja." }}
                    value={e.cnbs}
                    onChange={(x) => mudar({ cnbs: x.target.value.replace(/\D/g, "").slice(0, 9) })}
                  />
                  <Campo
                    rotulo="Duração na agenda (min)"
                    inputMode="numeric"
                    placeholder="Ex.: 30"
                    explica={{ texto: "Quanto tempo o serviço ocupa na agenda (consulta, corte, revisão). A agenda usa para achar os horários livres." }}
                    value={e.duracao_min}
                    onChange={(x) => mudar({ duracao_min: x.target.value.replace(/\D/g, "").slice(0, 4) })}
                  />
                  <label className="flex items-center gap-3 self-end rounded-xl border border-zinc-200 px-4 py-3 text-[15px]">
                    <input type="checkbox" checked={e.agenda_online} onChange={(x) => mudar({ agenda_online: x.target.checked })} className="size-4" />
                    O cliente marca pelo link de agendamento
                  </label>
                </div>
              )}
              <div className="flex flex-col gap-2">
                <span className="flex items-center gap-1.5 text-sm font-medium text-zinc-800">
                  Modelo tributário
                  <Explica texto="Diz como o imposto é calculado: ICMS, PIS/COFINS e, com a reforma, IBS e CBS. Crie os modelos em Notas fiscais > Modelos tributários; o padrão vale para quem não escolher." pergunta={`Qual modelo tributário usar para "${e.descricao || "este item"}"?`} />
                </span>
                <div className="flex flex-wrap gap-2">
                  {[{ id: "", nome: "Padrão da empresa", padrao: false }, ...(modelos.data ?? [])].map((md) => (
                    <Chip key={md.id || "padrao"} ativo={e.modelo_tributario_id === md.id} aoClicar={() => mudar({ modelo_tributario_id: md.id })}>
                      {md.nome}
                      {md.padrao ? " (padrão)" : ""}
                    </Chip>
                  ))}
                </div>
                {(modelos.data ?? []).length === 0 && <p className="text-sm text-zinc-500">Nenhum modelo criado ainda. Para emitir nota, crie o primeiro em Notas fiscais.</p>}
              </div>
            </Bloco>

            {e.id && <FarmaciaProduto produtoId={e.id} ncm={e.ncm ?? ""} preco={e.preco ?? 0} />}
            {e.id && <ComposicaoProduto produtoId={e.id} preco={e.preco ?? 0} />}
            {e.id ? (
              <AdicionaisProduto produtoId={e.id} />
            ) : (
              <p className="rounded-2xl border border-dashed border-zinc-300 px-6 py-5 text-sm text-zinc-500">Adicionais e combo (ex.: escolha a bebida, molhos extras) ficam disponíveis depois de salvar o produto.</p>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-6">
            <Bloco titulo="Foto" explica={<Explica texto="Aparece no cardápio do QR da mesa, no totem, no garçom e no delivery. Tire com o celular: o sistema reduz a foto sozinho." />}>
              <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-zinc-100">
                {e.foto ? (
                  <img src={e.foto} alt={`Foto de ${e.descricao || "produto"}`} className="size-full object-cover" />
                ) : (
                  <button type="button" onClick={() => fotoRef.current?.click()} className="flex size-full flex-col items-center justify-center gap-2 text-zinc-400 transition-colors hover:text-zinc-600">
                    <ImageOff className="size-8" aria-hidden />
                    <span className="text-sm">Sem foto</span>
                  </button>
                )}
              </div>
              <input ref={fotoRef} type="file" accept="image/*" className="hidden" aria-label="Escolher foto" onChange={(x) => (void escolherFoto(x.target.files?.[0]), (x.target.value = ""))} />
              <div className="flex gap-2">
                <Botao variante="secundario" className="flex-1" onClick={() => fotoRef.current?.click()}>
                  <Camera className="size-4" aria-hidden /> {e.foto ? "Trocar foto" : "Escolher foto"}
                </Botao>
                {e.foto && (
                  <Botao variante="secundario" onClick={() => mudar({ foto: null, fotoMudou: true })}>
                    Tirar
                  </Botao>
                )}
              </div>
            </Bloco>

            {e.tipo === "produto" && (
              <Bloco titulo="Estoque">
                {e.id && e.controla_estoque && e.saldo !== null && (
                  <div className={cn("rounded-xl px-4 py-3", abaixo ? "bg-amber-50" : "bg-zinc-50")}>
                    <div className="text-sm text-zinc-500">Em estoque agora</div>
                    <div className={cn("text-2xl font-semibold tabular-nums", e.saldo < 0 ? "text-red-600" : abaixo ? "text-amber-700" : "text-zinc-900")}>
                      {qtd(e.saldo, e.por_peso)} <span className="text-base font-normal text-zinc-500">{NOME_UNIDADE[e.unidade]?.toLowerCase() ?? e.unidade}</span>
                    </div>
                    {abaixo && <div className="text-sm text-amber-700">Abaixo do mínimo: hora de repor.</div>}
                    <a href="#/estoque" className="mt-1 inline-block text-sm font-medium text-zinc-700 underline-offset-4 hover:underline">
                      Dar entrada, ajustar ou ver o histórico
                    </a>
                  </div>
                )}
                <Interruptor rotulo="Controlar estoque" ajuda="O sistema conta quanto tem: baixa na venda e soma na entrada. Desligue para o que não se conta (ex.: sacola, gelo)." marcado={e.controla_estoque} aoMudar={(v) => mudar({ controla_estoque: v })} />
                {e.controla_estoque && (
                  <Campo rotulo="Estoque mínimo" inputMode="decimal" placeholder={e.por_peso ? "Ex.: 2,5" : "Ex.: 12"} ajuda="Abaixo disso o produto aparece no alerta de reposição." value={e.estoque_minimo} onChange={(x) => mudar({ estoque_minimo: x.target.value })} />
                )}
                <div className="grid grid-cols-2 gap-3">
                  <Campo rotulo="Onde fica" placeholder="Ex.: Corredor 3, prat. B" value={e.localizacao} onChange={(x) => mudar({ localizacao: x.target.value })} />
                  <Campo rotulo="Caixa / fardo com" inputMode="numeric" placeholder="Ex.: 12" ajuda="unidades" value={e.embalagem_qtd} onChange={(x) => mudar({ embalagem_qtd: x.target.value.replace(/\D/g, "") })} />
                </div>
                {novo && e.controla_estoque && <p className="text-sm text-zinc-500">A quantidade inicial entra em Estoque &gt; Entrada (ou pela nota do fornecedor).</p>}
              </Bloco>
            )}

            <Bloco titulo="Categoria" explica={<Explica texto="Agrupa os produtos na lista, nos relatórios e no cardápio (ex.: Sanduíches, Bebidas, Sobremesas). A ordem do cardápio se muda em Produtos > Categorias." />}>
              <div className="flex flex-wrap gap-2">
                {[{ id: "", nome: "Sem categoria" }, ...(categorias.data ?? [])].map((c) => (
                  <Chip key={c.id || "sem"} ativo={e.categoria_id === c.id} aoClicar={() => mudar({ categoria_id: c.id })}>
                    {c.nome}
                  </Chip>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  value={novaCategoria}
                  onChange={(x) => setNovaCategoria(x.target.value)}
                  onKeyDown={(x) => x.key === "Enter" && novaCategoria.trim() && (x.preventDefault(), criarCategoria.mutate(novaCategoria.trim()))}
                  placeholder="Nova categoria"
                  aria-label="Nova categoria"
                  className="h-11 min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 text-[15px] focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
                />
                <Botao variante="secundario" disabled={!novaCategoria.trim()} carregando={criarCategoria.isPending} onClick={() => criarCategoria.mutate(novaCategoria.trim())}>
                  <Plus className="size-4" aria-hidden /> Criar
                </Botao>
              </div>
            </Bloco>

            {e.tipo === "produto" && !e.por_peso && (
              <Bloco titulo="Loja online" explica={<Explica texto="O site de venda da loja (Pedidos e food > Loja online). Marque para o produto aparecer lá com a foto, o preço e o estoque daqui." />}>
                <Interruptor rotulo="Vender na loja online" ajuda="Aparece no site da loja com a foto e o preço. Sem estoque, aparece como esgotado." marcado={e.online} aoMudar={(v) => mudar({ online: v })} />
                {e.online && (
                  <>
                    <Interruptor rotulo="Destaque na página inicial" marcado={e.destaque_online} aoMudar={(v) => mudar({ destaque_online: v })} />
                    <label className="flex flex-col gap-1.5">
                      <span className="text-sm font-medium text-zinc-800">Descrição no site</span>
                      <TextoComVoz
                        valor={e.descricao_online}
                        aoMudar={(v) => mudar({ descricao_online: v.slice(0, 2000) })}
                        rows={3}
                        maxLength={2000}
                        placeholder="Material, medidas, como usar. O cliente lê antes de comprar."
                        className="rounded-xl border border-zinc-200 bg-white px-3.5 py-3 text-[15px] focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
                      />
                    </label>
                    <Campo rotulo="Peso (gramas)" inputMode="numeric" placeholder="Opcional, para o frete" value={e.peso_g} onChange={(x) => mudar({ peso_g: x.target.value.replace(/\D/g, "").slice(0, 7) })} />
                  </>
                )}
              </Bloco>
            )}

            <Bloco titulo="Cardápio e preparo" explica={<Explica texto="Para restaurante, lanchonete, bar e delivery. Quem não usa cardápio pode deixar como está." />}>
              <Interruptor rotulo="Aparece no cardápio" ajuda="QR da mesa, totem, garçom e delivery. Desligue o que só vende no balcão (ex.: sacola)." marcado={e.no_cardapio} aoMudar={(v) => mudar({ no_cardapio: v })} />
              {e.no_cardapio && <Interruptor rotulo="Oferecer no totem antes de pagar" ajuda={"\"Leva também?\" depois que o cliente confere o pedido (água, sobremesa, adicional). Até 3 produtos."} marcado={e.oferta_totem} aoMudar={(v) => mudar({ oferta_totem: v })} />}
              <Interruptor rotulo="Disponível no iFood" ajuda="Vai no cardápio da loja no iFood. O pedido que chega do iFood acha este produto pelo código." marcado={e.no_ifood} aoMudar={(v) => mudar({ no_ifood: v })} />
              <div className="flex flex-col gap-2">
                <span className="flex items-center gap-1.5 text-sm font-medium text-zinc-800">
                  Quem prepara
                  <Explica texto='O pedido aparece na tela da produção dessa área e sai na impressora dela (ex.: o hambúrguer vai para a Cozinha). "Sai pronto" não passa pela produção (ex.: refrigerante em lata). A impressora de cada área se escolhe em Periféricos.' />
                </span>
                <div className="flex flex-wrap gap-2">
                  <Chip ativo={!e.setor} aoClicar={() => mudar({ setor: "" })}>
                    Sai pronto
                  </Chip>
                  {(areas.data ?? []).map((ar) => (
                    <Chip key={ar.chave} ativo={e.setor === ar.chave} aoClicar={() => mudar({ setor: ar.chave })}>
                      {ar.nome}
                    </Chip>
                  ))}
                  {e.setor && !(areas.data ?? []).some((ar) => ar.chave === e.setor) && (
                    <Chip ativo aoClicar={() => undefined}>
                      <span className="capitalize">{e.setor}</span>
                    </Chip>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    value={novoSetor ?? ""}
                    onChange={(x) => setNovoSetor(x.target.value)}
                    onKeyDown={(x) => x.key === "Enter" && (novoSetor ?? "").trim().length >= 2 && (x.preventDefault(), criarArea.mutate((novoSetor ?? "").trim()))}
                    placeholder="Nova área (ex.: Cozinha 2, Confeitaria)"
                    aria-label="Nova área de produção"
                    className="h-11 min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 text-[15px] focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
                  />
                  <Botao variante="secundario" disabled={(novoSetor ?? "").trim().length < 2} carregando={criarArea.isPending} onClick={() => criarArea.mutate((novoSetor ?? "").trim())}>
                    <Plus className="size-4" aria-hidden /> Criar
                  </Botao>
                </div>
              </div>
            </Bloco>

            {e.id && (
              <Bloco titulo="Situação">
                <Interruptor rotulo="Ativo" ajuda="Produto inativo some do caixa e do cardápio, mas o histórico fica." marcado={e.ativo} aoMudar={(v) => mudar({ ativo: v })} />
              </Bloco>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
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
          <Explica texto={'Como no iFood. Dê o mesmo "Grupo" às opções que o cliente escolhe juntas (ex.: Bebida: Coca, Suco; Molhos: Ketchup, Maionese). Em cada grupo você diz o mínimo e o máximo. Sem grupo = extra livre (ex.: Bacon + R$ 4,00).'} pergunta="Como montar um combo com bebida e acompanhamentos no Gesthor?" />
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

type ItemNcm = { codigo: string; nome: string; descricao: string };
const fmtNcm = (c: string) => (c.length === 8 ? `${c.slice(0, 4)}.${c.slice(4, 6)}.${c.slice(6)}` : c);

/**
 * NCM pela tabela oficial da Receita: digite o nome do produto (ou o começo do código) e toque na sugestão.
 * Com o código completo, mostra a descrição oficial (ou avisa que não existe).
 */
export function CampoNcm({ valor, nomeProduto, aoMudar }: { valor: string; nomeProduto: string; aoMudar: (ncm: string) => void }) {
  const [texto, setTexto] = useState("");
  const [aberto, setAberto] = useState(false);
  const termo = useAtrasado(texto, 250);
  const sugestoes = useQuery({
    queryKey: ["ncm", termo],
    queryFn: () => api<{ vigencia: string; itens: ItemNcm[] }>("GET", `/v1/fiscal/ncm?q=${encodeURIComponent(termo)}`),
    enabled: aberto && termo.trim().length >= 2,
    staleTime: 3_600_000,
  });
  const atual = useQuery({
    queryKey: ["ncm-codigo", valor],
    queryFn: () => api<ItemNcm>("GET", `/v1/fiscal/ncm/${valor}`).catch((x) => (x instanceof ErroApi && x.status === 404 ? null : Promise.reject(x))),
    enabled: valor.length === 8,
    staleTime: 3_600_000,
  });
  const procurar = (t: string) => (setTexto(t), setAberto(true));
  return (
    <div className="flex flex-col gap-2">
      <span className="flex items-center gap-1.5 text-sm font-medium text-zinc-800">
        NCM
        <Explica texto="Código do produto na tabela da Receita (8 números). Sem ele a nota não sai. Digite o nome do produto que o sistema procura na tabela oficial, ou copie da nota de compra do fornecedor." pergunta={`Qual é o NCM de "${nomeProduto || "este produto"}"?`} />
      </span>
      {valor.length === 8 && !aberto ? (
        <div className={cn("flex items-start justify-between gap-3 rounded-xl border px-4 py-3", atual.data === null ? "border-red-200 bg-red-50" : "border-zinc-200 bg-zinc-50")}>
          <div className="min-w-0">
            <div className="font-semibold tabular-nums">{fmtNcm(valor)}</div>
            <div className={cn("text-sm", atual.data === null ? "text-red-700" : "text-zinc-600")}>
              {atual.data === null ? "Esse NCM não existe na tabela vigente da Receita. A nota será recusada." : (atual.data?.nome ?? "Conferindo na tabela…")}
            </div>
            {atual.data && atual.data.descricao !== atual.data.nome && <div className="mt-0.5 line-clamp-2 text-xs text-zinc-500">{atual.data.descricao}</div>}
          </div>
          <Botao variante="secundario" onClick={() => procurar(nomeProduto)}>
            Trocar
          </Botao>
        </div>
      ) : (
        <>
          <div className="flex gap-2">
            <input
              aria-label="Procurar NCM"
              value={aberto ? texto : valor}
              autoFocus={aberto}
              onFocus={() => !aberto && procurar(valor || nomeProduto)}
              onChange={(x) => procurar(x.target.value)}
              onKeyDown={(x) => {
                const d = texto.replace(/\D/g, "");
                if (x.key === "Enter" && d.length === 8) (x.preventDefault(), aoMudar(d), setAberto(false));
              }}
              placeholder="Nome do produto ou código (ex.: biscoito, 1905)"
              className="h-11 min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 text-[15px] shadow-xs focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
            />
            {aberto && (
              <Botao variante="secundario" onClick={() => setAberto(false)}>
                Fechar
              </Botao>
            )}
          </div>
          {aberto && termo.trim().length >= 2 && (
            <div className="flex max-h-80 flex-col gap-1.5 overflow-y-auto overscroll-contain rounded-xl border border-zinc-200 bg-white p-1.5">
              {(sugestoes.data?.itens ?? []).map((n) => (
                <button
                  key={n.codigo}
                  type="button"
                  onClick={() => (aoMudar(n.codigo), setAberto(false))}
                  className={cn("flex flex-col items-start rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-zinc-100", n.codigo === valor && "bg-zinc-100")}
                >
                  <span className="text-[15px]">
                    <span className="font-semibold tabular-nums">{fmtNcm(n.codigo)}</span> · {n.nome}
                  </span>
                  {n.descricao !== n.nome && <span className="line-clamp-1 text-xs text-zinc-500">{n.descricao}</span>}
                </button>
              ))}
              {sugestoes.isSuccess && sugestoes.data.itens.length === 0 && <p className="px-3 py-2.5 text-sm text-zinc-500">Nada na tabela com esse nome. Tente uma palavra mais geral (ex.: "biscoito" em vez da marca).</p>}
              {sugestoes.isFetching && !sugestoes.data && <p className="px-3 py-2.5 text-sm text-zinc-500">Procurando na tabela da Receita…</p>}
              {sugestoes.data && <p className="px-3 pb-1 pt-2 text-xs text-zinc-400">Tabela oficial: {sugestoes.data.vigencia}</p>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * CEST pelo NCM (Convênio ICMS 142/18): com o NCM escolhido, mostra os CEST que o convênio prevê para ele.
 * Nenhum = produto fora da substituição tributária (deixa em branco).
 */
function CampoCest({ valor, ncm, nomeProduto, aoMudar }: { valor: string; ncm: string; nomeProduto: string; aoMudar: (cest: string) => void }) {
  const q = useQuery({ queryKey: ["cest", ncm], queryFn: () => api<{ cest: string; descricao: string; segmento: string }[]>("GET", `/v1/fiscal/cest?ncm=${ncm}`), enabled: ncm.length === 8, staleTime: 3_600_000 });
  const fmt = (c: string) => (c.length === 7 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5)}` : c);
  const lista = q.data ?? [];
  return (
    <div className="flex flex-col gap-2">
      <Campo
        rotulo="CEST"
        inputMode="numeric"
        placeholder="7 números (se tiver)"
        explica={{ texto: "Só para produtos com substituição tributária de ICMS (bebidas, autopeças, material de construção, remédios...). Com o NCM preenchido, o sistema mostra o CEST que a lei prevê. Se não aparecer nenhum, deixe em branco.", pergunta: `"${nomeProduto || "este produto"}" tem CEST? Qual?` }}
        value={valor}
        onChange={(x) => aoMudar(x.target.value.replace(/\D/g, "").slice(0, 7))}
      />
      {ncm.length === 8 && q.isSuccess && (
        lista.length === 0 ? (
          <p className="text-sm text-zinc-500">Pelo Convênio ICMS 142/18, este NCM não tem CEST (sem substituição tributária). {valor ? "Confira se o CEST preenchido está certo." : "Deixe em branco."}</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-zinc-500">CEST previsto para este NCM (toque para usar)</span>
            {lista.slice(0, 8).map((c) => (
              <button
                key={c.cest}
                type="button"
                onClick={() => aoMudar(valor === c.cest ? "" : c.cest)}
                className={cn("flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-colors", valor === c.cest ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white hover:border-zinc-300")}
              >
                <span className="text-sm">
                  <span className="font-semibold tabular-nums">{fmt(c.cest)}</span> · {c.descricao}
                </span>
                <span className={cn("text-xs", valor === c.cest ? "text-zinc-300" : "text-zinc-500")}>{c.segmento}</span>
              </button>
            ))}
          </div>
        )
      )}
    </div>
  );
}

type Sugestao = { anexo: string; titulo: string; cst: string; cclass_trib: string; reducao_pct: number; itens: string[] };

/**
 * Reforma tributária pelo NCM: se o NCM está num anexo da LC 214/2025 (redução de 60% ou alíquota zero do IBS/CBS),
 * mostra o anexo, o texto do item para conferir e um botão que já escolhe (ou cria) o modelo tributário certo.
 */
function ReformaPeloNcm({ ncm, cclassAtual, aoUsar }: { ncm: string; cclassAtual: string | null; aoUsar: (modeloId: string) => void }) {
  const q = useQuery({ queryKey: ["reforma", ncm], queryFn: () => api<{ fonte: string; sugestoes: Sugestao[] }>("GET", `/v1/fiscal/reforma?ncm=${ncm}`), enabled: ncm.length === 8, staleTime: 3_600_000 });
  const usar = useMutation({ mutationFn: (sg: Sugestao) => api<{ id: string; nome: string }>("POST", "/v1/fiscal/modelos/reforma", { cclass_trib: sg.cclass_trib, titulo: sg.titulo }), onSuccess: (r) => aoUsar(r.id) });
  if (ncm.length !== 8 || !q.data) return null;
  const lista = q.data.sugestoes;
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-4">
      <span className="flex items-center gap-1.5 text-sm font-semibold text-zinc-800">
        Reforma tributária (IBS e CBS) para este NCM
        <Explica texto="A LC 214/2025 dá redução de 60% ou alíquota zero do IBS e da CBS para produtos listados nos anexos dela (cesta básica, alimentos, higiene, medicamentos...). O sistema procura o NCM nos anexos e no código oficial (cClassTrib). Confira o texto do item: alguns têm condição." pergunta="Meu produto tem direito à redução do IBS e da CBS da reforma? Como confirmo?" />
      </span>
      {lista.length === 0 ? (
        <p className="text-sm text-zinc-600">Não aparece em nenhum anexo de redução: tributação integral (CST 000, cClassTrib 000001), que é o modelo padrão.</p>
      ) : (
        lista.map((sg) => {
          const emUso = cclassAtual === sg.cclass_trib;
          return (
            <div key={sg.anexo} className="flex flex-col gap-2 rounded-xl bg-white p-3">
              <div className="text-[15px]">
                <span className="font-semibold">{sg.reducao_pct >= 100 ? "Alíquota zero" : `Redução de ${sg.reducao_pct}%`}</span> · Anexo {sg.anexo} ({sg.titulo}) · cClassTrib {sg.cclass_trib}
              </div>
              {sg.itens.map((t, i) => (
                <p key={i} className="line-clamp-2 text-xs text-zinc-500">
                  “{t}”
                </p>
              ))}
              {emUso ? (
                <span className="text-sm font-medium text-emerald-700">Em uso neste produto.</span>
              ) : (
                <Botao variante="secundario" carregando={usar.isPending && usar.variables?.anexo === sg.anexo} onClick={() => usar.mutate(sg)}>
                  Usar essa tributação
                </Botao>
              )}
            </div>
          );
        })
      )}
      {usar.isError && <Aviso>{usar.error instanceof ErroApi ? usar.error.message : "Não deu para aplicar."}</Aviso>}
      <p className="text-xs text-zinc-400">Fonte: LC 214/2025 e tabela oficial {q.data.fonte.replace(/\.xlsx$/, "")}.</p>
    </div>
  );
}
