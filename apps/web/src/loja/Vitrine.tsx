/**
 * O site da loja do cliente (spec 67 §29): modelo fechado, cores e textos do tema, celular primeiro.
 * Vale no endereço próprio (<apelido>.loja.rangeltech.net) e também em /#/loja/<apelido> (link direto e testes).
 */
import { textoSobre, type TemaLoja } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  LogOut,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  Plus,
  QrCode,
  Search,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
  Truck,
  User,
  X,
} from "lucide-react";
import QRCode from "qrcode";
import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ErroApi } from "../api";
import { CardapioDelivery } from "../food/Delivery";
import { buscarCep } from "../telas/Pessoas";
import { CartaoDigitado } from "../ui/Cartao";
import { cn } from "../ui/base";
import { reais } from "../ui/numeros";
import {
  apiLoja,
  carregarFonte,
  gravarCarrinho,
  itemDoCatalogo,
  lerCarrinho,
  sessaoCliente,
  urlFoto,
  type ClienteLoja,
  type DadosVitrine,
  type EnderecoCli,
  type ItemCarrinho,
  type OpcaoFrete,
  type PedidoLoja,
  type ProdutoLoja,
} from "./dados";

let timerCarrinho: ReturnType<typeof setTimeout> | undefined;

const msgErro = (e: unknown) =>
  e instanceof ErroApi ? e.message : "Algo deu errado. Tente de novo.";
const zap = (n: string | null, texto = "") =>
  n
    ? `https://wa.me/55${n.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "")}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`
    : null;
const fmtDoc = (d: string | null) => {
  const x = (d ?? "").replace(/\D/g, "");
  return x.length === 14
    ? x.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")
    : x.length === 11
      ? x.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")
      : x;
};

// =============== entrada: acha a loja e decide o modo ===============
export function Vitrine({
  apelido,
  prefixo,
  caminho,
}: {
  apelido: string;
  prefixo: string;
  caminho: string;
}) {
  const dados = useQuery({
    queryKey: ["vitrine", apelido],
    queryFn: () => apiLoja<DadosVitrine>(apelido, "GET", "/v1/vitrine"),
    retry: false,
    staleTime: 30_000,
  });
  const rota = caminho.slice(prefixo.length) || "/";
  const irLoja = (sub: string) => {
    window.location.hash = `${prefixo}${sub}`;
    window.scrollTo({ top: 0 });
  };
  useEffect(() => {
    const e = dados.error;
    if (e instanceof ErroApi && e.codigo === "mudou_endereco") {
      const d = e.detalhe as { novo: string; apelido: string };
      if (prefixo)
        window.location.hash = `/loja/${d.apelido}${rota === "/" ? "" : rota}`;
      else window.location.href = `${d.novo}/#${rota}`;
    }
  }, [dados.error, prefixo, rota]);
  useEffect(() => {
    if (dados.data)
      document.title = dados.data.tema.textos.titulo ?? dados.data.loja.nome;
  }, [dados.data]);

  if (dados.isLoading)
    return (
      <div className="grid min-h-dvh place-items-center bg-white text-zinc-400">
        Carregando a loja…
      </div>
    );
  if (dados.error || !dados.data) {
    const e = dados.error;
    const fechada = e instanceof ErroApi && e.codigo === "loja_fechada";
    return (
      <div className="grid min-h-dvh place-items-center bg-zinc-50 px-6 text-center">
        <div className="max-w-sm">
          <Store className="mx-auto size-10 text-zinc-300" aria-hidden />
          <h1 className="mt-4 text-xl font-semibold">
            {fechada ? "Esta loja ainda não está no ar" : "Loja não encontrada"}
          </h1>
          <p className="mt-2 text-zinc-500">
            {fechada ? "Volte daqui a pouco." : "Confira o endereço digitado."}
          </p>
        </div>
      </div>
    );
  }
  if (dados.data.modo === "cardapio" && dados.data.cardapio_token)
    return <CardapioDelivery token={dados.data.cardapio_token} />;
  return <VitrineVisual d={dados.data} rota={rota} irLoja={irLoja} />;
}

// =============== o site em si (também usado na prévia do lojista) ===============
export function estiloTema(t: TemaLoja): CSSProperties {
  return {
    "--p": t.cores.primaria,
    "--pt": textoSobre(t.cores.primaria),
    "--f": t.cores.fundo,
    "--t": t.cores.texto,
    "--d": t.cores.destaque,
    "--dt": textoSobre(t.cores.destaque),
    "--r": t.cantos === "reto" ? "6px" : "18px",
    "--rb": t.cantos === "reto" ? "6px" : "9999px",
    fontFamily: `"${t.fonte}", ui-sans-serif, system-ui, sans-serif`,
    background: t.cores.fundo,
    color: t.cores.texto,
  } as CSSProperties;
}

export function VitrineVisual({
  d,
  rota,
  irLoja,
  previa = false,
}: {
  d: DadosVitrine;
  rota: string;
  irLoja: (sub: string) => void;
  previa?: boolean;
}) {
  useEffect(() => {
    carregarFonte(d.tema.fonte);
  }, [d.tema.fonte]);
  const [carrinho, setCarrinhoBruto] = useState<ItemCarrinho[]>(() =>
    previa ? [] : lerCarrinho(d.apelido),
  );
  const setCarrinho = (c: ItemCarrinho[]) => {
    setCarrinhoBruto(c);
    if (!previa) {
      gravarCarrinho(d.apelido, c);
      // cliente identificado: a loja guarda o carrinho para o aviso de "esqueceu algo?" (spec 99 §6.1)
      if (sessaoCliente.ler(d.apelido)) {
        clearTimeout(timerCarrinho);
        timerCarrinho = setTimeout(() => void apiLoja(d.apelido, "POST", "/v1/vitrine/carrinho", { itens: c }).catch(() => undefined), 1500);
      }
    }
  };
  const qtdCarrinho = carrinho.reduce((s, i) => s + i.quantidade, 0);
  const [aviso, setAviso] = useState<string | null>(null);
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 2600);
    return () => clearTimeout(t);
  }, [aviso]);
  const adicionar = (id: string, q = 1) => {
    const ja = carrinho.find((i) => i.produto_id === id);
    setCarrinho(
      ja
        ? carrinho.map((i) =>
            i.produto_id === id
              ? { ...i, quantidade: Math.min(999, i.quantidade + q) }
              : i,
          )
        : [...carrinho, { produto_id: id, quantidade: q }],
    );
    setAviso("Adicionado ao carrinho");
  };

  let corpo: ReactNode;
  if (rota.startsWith("/p/"))
    corpo = (
      <PaginaProduto
        d={d}
        id={rota.slice(3).split(/[/?]/)[0] ?? ""}
        adicionar={adicionar}
        irLoja={irLoja}
      />
    );
  else if (rota.startsWith("/carrinho"))
    corpo = (
      <PaginaCarrinho
        d={d}
        carrinho={carrinho}
        setCarrinho={setCarrinho}
        irLoja={irLoja}
        previa={previa}
      />
    );
  else if (rota.startsWith("/finalizar"))
    corpo = previa ? null : (
      <Finalizar
        d={d}
        carrinho={carrinho}
        aoConcluir={(tk) => (setCarrinho([]), irLoja(`/pedido/${tk}`))}
        irLoja={irLoja}
      />
    );
  else if (rota.startsWith("/pedido/"))
    corpo = (
      <PaginaPedido
        d={d}
        token={rota.slice(8).split(/[/?]/)[0] ?? ""}
        irLoja={irLoja}
      />
    );
  else if (rota.startsWith("/conta"))
    corpo = <PaginaConta d={d} irLoja={irLoja} />;
  else if (rota.startsWith("/politica"))
    corpo = <Texto titulo="Trocas e devoluções" texto={d.politica_troca} />;
  else if (rota.startsWith("/privacidade"))
    corpo = <Texto titulo="Privacidade" texto={textoPrivacidade(d)} />;
  else corpo = <Inicio d={d} adicionar={adicionar} irLoja={irLoja} />;

  return (
    <div style={estiloTema(d.tema)} className="min-h-dvh antialiased">
      <Cabecalho d={d} qtd={qtdCarrinho} irLoja={irLoja} />
      <main className="mx-auto w-full max-w-6xl px-4 pb-24 sm:px-6">
        {corpo}
      </main>
      <Rodape d={d} irLoja={irLoja} />
      {aviso && (
        <div
          role="status"
          className="fixed inset-x-0 bottom-6 z-50 mx-auto flex w-fit items-center gap-2 rounded-full bg-zinc-900/95 px-5 py-3 text-sm font-medium text-white shadow-lg"
        >
          <Check className="size-4" aria-hidden /> {aviso}
          <button
            type="button"
            onClick={() => irLoja("/carrinho")}
            className="ml-2 underline underline-offset-4"
          >
            Ver carrinho
          </button>
        </div>
      )}
    </div>
  );
}

const Botao = ({
  children,
  className,
  variante = "primario",
  ...p
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variante?: "primario" | "contorno" | "leve";
}) => (
  <button
    type="button"
    {...p}
    className={cn(
      "inline-flex h-12 items-center justify-center gap-2 rounded-[var(--rb)] px-6 text-[15px] font-semibold transition-all duration-200 active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50",
      variante === "primario" &&
        "bg-[var(--p)] text-[var(--pt)] shadow-sm hover:opacity-90",
      variante === "contorno" &&
        "border-2 border-[var(--p)] text-[var(--t)] hover:bg-black/[.03]",
      variante === "leve" && "text-[var(--t)] opacity-80 hover:opacity-100",
      className,
    )}
  >
    {children}
  </button>
);

const CampoLoja = ({
  rotulo,
  erro,
  className,
  ...p
}: React.InputHTMLAttributes<HTMLInputElement> & {
  rotulo: string;
  erro?: string | undefined;
}) => (
  <label className={cn("flex min-w-0 flex-col gap-1.5", className)}>
    <span className="text-sm font-medium opacity-80">{rotulo}</span>
    <input
      {...p}
      className="h-12 w-full min-w-0 rounded-[12px] border border-black/15 bg-white px-4 text-[16px] text-zinc-900 outline-none transition focus:border-[var(--p)] focus:ring-2 focus:ring-[var(--p)]/20"
    />
    {erro && <span className="text-sm text-red-600">{erro}</span>}
  </label>
);

const Erro = ({ children }: { children: ReactNode }) => (
  <div className="rounded-[12px] border border-red-200 bg-red-50 px-4 py-3 text-[15px] text-red-800">
    {children}
  </div>
);

function Cabecalho({
  d,
  qtd,
  irLoja,
}: {
  d: DadosVitrine;
  qtd: number;
  irLoja: (s: string) => void;
}) {
  const logo = urlFoto(d.tenant, d.tema.logo);
  return (
    <header
      className="sticky top-0 z-40 border-b border-black/5 backdrop-blur"
      style={{
        background: `color-mix(in srgb, ${d.tema.cores.fundo} 88%, transparent)`,
      }}
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
        <button
          type="button"
          onClick={() => irLoja("/")}
          className="flex min-w-0 items-center gap-3"
          aria-label="Página inicial"
        >
          {logo ? (
            <img
              src={logo}
              alt={d.loja.nome}
              className="h-10 w-auto max-w-[140px] object-contain"
            />
          ) : (
            <span className="truncate text-lg font-bold tracking-tight">
              {d.loja.nome}
            </span>
          )}
        </button>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => irLoja("/conta")}
            className="grid size-11 place-items-center rounded-full hover:bg-black/5"
            aria-label="Minha conta"
          >
            <User className="size-5" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => irLoja("/carrinho")}
            className="relative grid size-11 place-items-center rounded-full hover:bg-black/5"
            aria-label={`Carrinho, ${qtd} itens`}
          >
            <ShoppingBag className="size-5" aria-hidden />
            {qtd > 0 && (
              <span className="absolute right-0.5 top-0.5 grid min-w-5 place-items-center rounded-full bg-[var(--d)] px-1 text-[11px] font-bold text-[var(--dt)]">
                {qtd}
              </span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}

function Rodape({
  d,
  irLoja,
}: {
  d: DadosVitrine;
  irLoja: (s: string) => void;
}) {
  const w = zap(d.loja.whatsapp);
  return (
    <footer className="border-t border-black/10">
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-10 text-sm sm:grid-cols-3 sm:px-6">
        <div className="flex flex-col gap-1 opacity-80">
          <span className="font-semibold opacity-100">{d.loja.nome}</span>
          <span>{d.loja.razao_social}</span>
          {d.loja.cnpj && (
            <span>
              {d.loja.cnpj.replace(/\D/g, "").length === 14 ? "CNPJ" : "CPF"}{" "}
              {fmtDoc(d.loja.cnpj)}
            </span>
          )}
          {d.loja.endereco && <span>{d.loja.endereco}</span>}
        </div>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => irLoja("/politica")}
            className="w-fit underline-offset-4 hover:underline"
          >
            Trocas e devoluções
          </button>
          <button
            type="button"
            onClick={() => irLoja("/privacidade")}
            className="w-fit underline-offset-4 hover:underline"
          >
            Privacidade
          </button>
          {w && (
            <a
              href={w}
              target="_blank"
              rel="noreferrer"
              className="w-fit underline-offset-4 hover:underline"
            >
              Atendimento pelo WhatsApp
            </a>
          )}
        </div>
        <div className="flex flex-col gap-1 opacity-70 sm:text-right">
          {d.tema.textos.rodape && <span>{d.tema.textos.rodape}</span>}
          <span className="inline-flex items-center gap-1.5 sm:justify-end">
            <ShieldCheck className="size-4" aria-hidden /> Pagamento seguro{" "}
            {d.pagamento.online
              ? "pelo Mercado Pago"
              : "na entrega ou retirada"}
          </span>
          <span className="text-xs">Loja feita com Gesthor</span>
        </div>
      </div>
    </footer>
  );
}

function Texto({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <section className="mx-auto max-w-2xl py-10">
      <h1 className="text-3xl font-bold tracking-tight">{titulo}</h1>
      <div className="mt-6 flex flex-col gap-4 text-[16px] leading-relaxed opacity-85">
        {texto.split(/\n+/).map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>
    </section>
  );
}

export function textoPrivacidade(d: DadosVitrine): string {
  return [
    `Esta política explica como ${d.loja.razao_social}${d.loja.cnpj ? ` (${fmtDoc(d.loja.cnpj)})` : ""} cuida dos seus dados nesta loja online.`,
    "Pedimos só o necessário para vender e entregar: nome, CPF (opcional, para a nota fiscal), WhatsApp, e-mail e endereço. Usamos esses dados para confirmar o seu pedido, emitir a nota fiscal, entregar e falar com você sobre a compra.",
    "Compartilhamos o mínimo com quem ajuda a concluir a compra: o Mercado Pago (pagamento), a transportadora ou entregador (entrega) e o sistema da loja (Gesthor, que guarda os dados em nome da loja). Os dados de cartão vão direto para o Mercado Pago; a loja não vê nem guarda o número do cartão.",
    "Guardamos os dados enquanto você for cliente e pelo prazo que a lei fiscal exige (5 anos para as notas). Você pode pedir para ver, corrigir ou apagar os seus dados (Lei 13.709/2018, LGPD) pelo WhatsApp ou e-mail da loja.",
    "Algumas respostas pelo WhatsApp e pelo chat da loja podem ser automáticas, dadas pelo assistente virtual da loja. Ele só usa os dados do seu pedido para responder, e você pode pedir para falar com uma pessoa a qualquer momento.",
    "Não vendemos os seus dados e não mandamos propaganda sem você pedir.",
  ].join("\n");
}

// =============== página inicial ===============
function CartaoProduto({
  d,
  p,
  adicionar,
  irLoja,
}: {
  d: DadosVitrine;
  p: ProdutoLoja;
  adicionar: (id: string) => void;
  irLoja: (s: string) => void;
}) {
  const foto = urlFoto(d.tenant, p.foto);
  return (
    <article className="group flex flex-col">
      <button
        type="button"
        onClick={() => irLoja(`/p/${p.id}`)}
        className="relative aspect-square overflow-hidden rounded-[var(--r)] bg-black/[.04]"
        aria-label={p.nome}
      >
        {foto ? (
          <img
            src={foto}
            alt=""
            loading="lazy"
            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <Package
            className="absolute inset-0 m-auto size-10 opacity-25"
            aria-hidden
          />
        )}
        {!p.disponivel && (
          <span className="absolute left-2 top-2 rounded-full bg-white/95 px-2.5 py-1 text-xs font-semibold text-zinc-700">
            Esgotado
          </span>
        )}
        {p.destaque && p.disponivel && (
          <span className="absolute left-2 top-2 rounded-full bg-[var(--d)] px-2.5 py-1 text-xs font-semibold text-[var(--dt)]">
            Destaque
          </span>
        )}
      </button>
      <div className="mt-3 flex flex-1 flex-col gap-1">
        <button
          type="button"
          onClick={() => irLoja(`/p/${p.id}`)}
          className="line-clamp-2 text-left text-[15px] font-medium leading-snug"
        >
          {p.nome}
        </button>
        <span className="text-[15px] font-semibold tabular-nums">
          {p.preco_ate > p.preco && (
            <span className="mr-1 text-xs font-normal opacity-70">
              a partir de
            </span>
          )}
          {reais(p.preco)}
        </span>
        {p.veiculo && (
          <span className="text-sm opacity-70">
            {[p.veiculo.ano, p.veiculo.km !== null ? `${p.veiculo.km.toLocaleString("pt-BR")} km` : null, p.veiculo.cambio].filter(Boolean).join(" · ")}
          </span>
        )}
        {!p.variacoes.length && !p.veiculo && p.disponivel && (
          <button
            type="button"
            onClick={() => adicionar(p.id)}
            className="mt-2 inline-flex h-10 w-fit items-center gap-1.5 rounded-[var(--rb)] border border-black/15 px-4 text-sm font-medium transition hover:border-[var(--p)]"
          >
            <Plus className="size-4" aria-hidden /> Adicionar
          </button>
        )}
      </div>
    </article>
  );
}

function Inicio({
  d,
  adicionar,
  irLoja,
}: {
  d: DadosVitrine;
  adicionar: (id: string) => void;
  irLoja: (s: string) => void;
}) {
  const [cat, setCat] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const norm = (t: string) =>
    t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const filtrados = useMemo(
    () =>
      d.produtos.filter(
        (p) =>
          (!cat || p.categoria_id === cat) &&
          (!q.trim() ||
            norm(`${p.nome} ${p.descricao ?? ""}`).includes(norm(q.trim()))),
      ),
    [d.produtos, cat, q],
  );
  const destaques = d.produtos
    .filter((p) => p.destaque && p.disponivel)
    .slice(0, 8);
  const mais = d.mais_vendidos
    .map((id) => d.produtos.find((p) => p.id === id))
    .filter((p): p is ProdutoLoja => !!p);
  const grade = (ps: ProdutoLoja[]) => (
    <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
      {ps.map((p) => (
        <CartaoProduto
          key={p.id}
          d={d}
          p={p}
          adicionar={adicionar}
          irLoja={irLoja}
        />
      ))}
    </div>
  );
  const w = zap(
    d.loja.whatsapp,
    `Olá! Vim pela loja online da ${d.loja.nome}.`,
  );
  const secoes = d.tema.secoes.filter((s) => s.visivel);
  const buscando = !!q.trim() || !!cat;
  return (
    <>
      <section className="pt-8 sm:pt-12">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          {d.tema.textos.titulo ?? d.loja.nome}
        </h1>
        {d.tema.textos.subtitulo && (
          <p className="mt-2 max-w-2xl text-lg opacity-75">
            {d.tema.textos.subtitulo}
          </p>
        )}
        <label className="mt-6 flex h-12 items-center gap-2 rounded-[var(--rb)] border border-black/15 bg-white px-4 text-zinc-900 focus-within:border-[var(--p)]">
          <Search className="size-5 text-zinc-400" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar na loja"
            className="h-full flex-1 bg-transparent text-[16px] outline-none"
            aria-label="Buscar na loja"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ("")}
              aria-label="Limpar busca"
            >
              <X className="size-4 text-zinc-400" />
            </button>
          )}
        </label>
      </section>
      {buscando ? (
        <section className="mt-8">
          {d.categorias.length > 0 && <Chips d={d} cat={cat} setCat={setCat} />}
          <p className="mb-4 text-sm opacity-70">
            {filtrados.length} produto(s)
          </p>
          {filtrados.length ? (
            grade(filtrados)
          ) : (
            <p className="py-16 text-center opacity-60">Nada encontrado.</p>
          )}
        </section>
      ) : (
        secoes.map((s) => {
          if (s.tipo === "banners" && d.tema.banners.length)
            return (
              <section
                key={s.tipo}
                className="mt-8 flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2"
              >
                {d.tema.banners.map((b, i) => {
                  const img = urlFoto(d.tenant, b.imagem);
                  return (
                    <div
                      key={i}
                      className="relative flex min-h-[220px] w-full shrink-0 snap-center flex-col justify-end overflow-hidden rounded-[var(--r)] bg-[var(--p)] p-6 text-[var(--pt)] sm:min-h-[300px] sm:p-10"
                    >
                      {img && (
                        <img
                          src={img}
                          alt=""
                          className="absolute inset-0 size-full object-cover"
                        />
                      )}
                      {img && (
                        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/20 to-transparent" />
                      )}
                      <div
                        className={cn("relative max-w-lg", img && "text-white")}
                      >
                        <h2 className="text-2xl font-bold tracking-tight sm:text-4xl">
                          {b.titulo}
                        </h2>
                        {b.texto && (
                          <p className="mt-2 text-[15px] opacity-90 sm:text-lg">
                            {b.texto}
                          </p>
                        )}
                        {b.botao && (
                          <button
                            type="button"
                            onClick={() =>
                              b.destino &&
                              d.categorias.some((c) => c.id === b.destino)
                                ? setCat(b.destino)
                                : b.destino
                                  ? irLoja(`/p/${b.destino}`)
                                  : document
                                      .getElementById("produtos")
                                      ?.scrollIntoView({ behavior: "smooth" })
                            }
                            className="mt-5 inline-flex h-11 items-center gap-1 rounded-[var(--rb)] bg-white px-5 text-sm font-semibold text-zinc-900"
                          >
                            {b.botao}{" "}
                            <ChevronRight className="size-4" aria-hidden />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </section>
            );
          if (s.tipo === "destaques" && destaques.length)
            return (
              <section key={s.tipo} className="mt-12">
                <h2 className="mb-5 text-xl font-bold tracking-tight">
                  Destaques
                </h2>
                {grade(destaques)}
              </section>
            );
          if (s.tipo === "categorias")
            return (
              <section key={s.tipo} id="produtos" className="mt-12">
                <h2 className="mb-5 text-xl font-bold tracking-tight">
                  Produtos
                </h2>
                {d.categorias.length > 0 && (
                  <Chips d={d} cat={cat} setCat={setCat} />
                )}
                {d.produtos.length ? (
                  grade(d.produtos)
                ) : (
                  <p className="py-16 text-center opacity-60">
                    Em breve, produtos novos por aqui.
                  </p>
                )}
              </section>
            );
          if (s.tipo === "mais_vendidos" && mais.length)
            return (
              <section key={s.tipo} className="mt-12">
                <h2 className="mb-5 text-xl font-bold tracking-tight">
                  Mais vendidos
                </h2>
                {grade(mais)}
              </section>
            );
          if (s.tipo === "sobre" && d.sobre)
            return (
              <section
                key={s.tipo}
                className="mt-14 rounded-[var(--r)] bg-black/[.03] p-6 sm:p-10"
              >
                <h2 className="text-xl font-bold tracking-tight">
                  Sobre a loja
                </h2>
                <p className="mt-3 max-w-3xl whitespace-pre-line text-[16px] leading-relaxed opacity-85">
                  {d.sobre}
                </p>
              </section>
            );
          if (s.tipo === "contato")
            return (
              <section key={s.tipo} className="mt-12 grid gap-4 sm:grid-cols-3">
                {w && (
                  <a
                    href={w}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-3 rounded-[var(--r)] border border-black/10 p-5 transition hover:border-[var(--p)]"
                  >
                    <MessageCircle className="size-6" aria-hidden />
                    <span>
                      <span className="block font-semibold">
                        Fale com a loja
                      </span>
                      <span className="text-sm opacity-70">WhatsApp</span>
                    </span>
                  </a>
                )}
                {d.frete.retirada && (
                  <div className="flex items-center gap-3 rounded-[var(--r)] border border-black/10 p-5">
                    <Store className="size-6" aria-hidden />
                    <span>
                      <span className="block font-semibold">
                        Retire na loja
                      </span>
                      <span className="text-sm opacity-70">
                        {d.frete.retirada_info ??
                          d.loja.endereco ??
                          "Sem custo"}
                      </span>
                    </span>
                  </div>
                )}
                {(d.frete.envio || d.frete.entrega_propria) && (
                  <div className="flex items-center gap-3 rounded-[var(--r)] border border-black/10 p-5">
                    <Truck className="size-6" aria-hidden />
                    <span>
                      <span className="block font-semibold">Entregamos</span>
                      <span className="text-sm opacity-70">
                        {d.frete.gratis_acima
                          ? `Frete grátis acima de ${reais(d.frete.gratis_acima)}`
                          : "Veja o frete no carrinho"}
                      </span>
                    </span>
                  </div>
                )}
              </section>
            );
          return null;
        })
      )}
    </>
  );
}

function Chips({
  d,
  cat,
  setCat,
}: {
  d: DadosVitrine;
  cat: string | null;
  setCat: (c: string | null) => void;
}) {
  return (
    <div className="mb-6 flex gap-2 overflow-x-auto pb-1">
      {[{ id: null, nome: "Tudo" }, ...d.categorias].map((c) => (
        <button
          key={c.id ?? "tudo"}
          type="button"
          onClick={() => setCat(c.id)}
          className={cn(
            "h-10 shrink-0 rounded-[var(--rb)] border px-4 text-sm font-medium transition",
            cat === c.id
              ? "border-[var(--p)] bg-[var(--p)] text-[var(--pt)]"
              : "border-black/15",
          )}
        >
          {c.nome}
        </button>
      ))}
    </div>
  );
}

// =============== produto ===============
function PaginaProduto({
  d,
  id,
  adicionar,
  irLoja,
}: {
  d: DadosVitrine;
  id: string;
  adicionar: (id: string, q?: number) => void;
  irLoja: (s: string) => void;
}) {
  const p = d.produtos.find((x) => x.id === id);
  const cores = [
    ...new Set(
      (p?.variacoes ?? []).map((v) => v.cor).filter((x): x is string => !!x),
    ),
  ];
  const tamanhos = [
    ...new Set(
      (p?.variacoes ?? [])
        .map((v) => v.tamanho)
        .filter((x): x is string => !!x),
    ),
  ];
  const [cor, setCor] = useState<string | null>(
    cores.length === 1 ? cores[0]! : null,
  );
  const [tam, setTam] = useState<string | null>(
    tamanhos.length === 1 ? tamanhos[0]! : null,
  );
  const [q, setQ] = useState(1);
  const [foto, setFoto] = useState(0);
  if (!p)
    return (
      <div className="py-20 text-center">
        <p className="opacity-70">Este produto não está mais na loja.</p>
        <Botao className="mt-6" onClick={() => irLoja("/")}>
          Ver a loja
        </Botao>
      </div>
    );
  const variacao = p.variacoes.length
    ? (p.variacoes.find(
        (v) =>
          (cores.length ? v.cor === cor : true) &&
          (tamanhos.length ? v.tamanho === tam : true),
      ) ?? null)
    : null;
  const precisaEscolher = p.variacoes.length > 0 && !variacao;
  const disponivel = p.variacoes.length ? !!variacao?.disponivel : p.disponivel;
  const preco = variacao?.preco ?? p.preco;
  // a foto da cor escolhida vem primeiro (mesmo antes de escolher o tamanho)
  const fotoDaCor = cor
    ? (p.variacoes.find((v) => v.cor === cor && v.foto)?.foto ?? null)
    : null;
  if (p.veiculo) return <PaginaVeiculo d={d} p={p} irLoja={irLoja} />;
  const fotos = [
    ...new Set(
      [variacao?.foto, fotoDaCor, ...p.fotos].filter(
        (x): x is string => !!x,
      ),
    ),
  ];
  const atual = urlFoto(d.tenant, fotos[foto] ?? fotos[0] ?? null);
  const temTam = (t: string) =>
    p.variacoes.some(
      (v) => v.tamanho === t && (!cor || v.cor === cor) && v.disponivel,
    );
  const temCor = (c: string) =>
    p.variacoes.some((v) => v.cor === c && v.disponivel);
  return (
    <div className="grid gap-8 py-6 sm:py-10 md:grid-cols-2 [&>*]:min-w-0">
      <div>
        <button
          type="button"
          onClick={() => irLoja("/")}
          className="mb-4 inline-flex items-center gap-1 text-sm opacity-70 hover:opacity-100"
        >
          <ArrowLeft className="size-4" aria-hidden /> Voltar
        </button>
        <div className="aspect-square overflow-hidden rounded-[var(--r)] bg-black/[.04]">
          {atual ? (
            <img src={atual} alt={p.nome} className="size-full object-cover" />
          ) : (
            <Package
              className="m-auto mt-[40%] size-14 opacity-20"
              aria-hidden
            />
          )}
        </div>
        {fotos.length > 1 && (
          <div className="mt-3 flex gap-2 overflow-x-auto">
            {fotos.map((f, i) => (
              <button
                key={f}
                type="button"
                onClick={() => setFoto(i)}
                className={cn(
                  "size-16 shrink-0 overflow-hidden rounded-[10px] border-2",
                  i === foto ? "border-[var(--p)]" : "border-transparent",
                )}
              >
                <img
                  src={urlFoto(d.tenant, f)!}
                  alt=""
                  className="size-full object-cover"
                />
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex flex-col gap-6 md:pt-10">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            {p.nome}
          </h1>
          <p className="mt-2 text-2xl font-semibold tabular-nums">
            {reais(preco)}
          </p>
        </div>
        {cores.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium opacity-80">
              Cor{cor ? `: ${cor}` : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              {cores.map((c) => (
                <button
                  key={c}
                  type="button"
                  disabled={!temCor(c)}
                  onClick={() => (setCor(c), setFoto(0))}
                  className={cn(
                    "h-11 rounded-[var(--rb)] border-2 px-4 text-sm font-medium transition disabled:line-through disabled:opacity-40",
                    cor === c ? "border-[var(--p)]" : "border-black/15",
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        )}
        {tamanhos.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium opacity-80">
              Tamanho{tam ? `: ${tam}` : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              {tamanhos.map((t) => (
                <button
                  key={t}
                  type="button"
                  disabled={!temTam(t)}
                  onClick={() => setTam(t)}
                  className={cn(
                    "h-11 min-w-12 rounded-[var(--rb)] border-2 px-4 text-sm font-semibold transition disabled:line-through disabled:opacity-40",
                    tam === t ? "border-[var(--p)]" : "border-black/15",
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="flex items-center gap-3">
          <Contador valor={q} aoMudar={setQ} />
          <Botao
            className="flex-1"
            disabled={precisaEscolher || !disponivel}
            onClick={() => adicionar(variacao?.id ?? p.id, q)}
          >
            <ShoppingBag className="size-4" aria-hidden />{" "}
            {precisaEscolher
              ? "Escolha as opções"
              : disponivel
                ? "Adicionar ao carrinho"
                : "Esgotado"}
          </Botao>
        </div>
        {p.descricao && (
          <p className="whitespace-pre-line text-[16px] leading-relaxed opacity-85">
            {p.descricao}
          </p>
        )}
        <ul className="flex flex-col gap-2 text-sm opacity-75">
          {d.frete.retirada && (
            <li className="flex items-center gap-2">
              <Store className="size-4" aria-hidden /> Retire na loja sem custo
            </li>
          )}
          {d.frete.gratis_acima && (
            <li className="flex items-center gap-2">
              <Truck className="size-4" aria-hidden /> Frete grátis acima de{" "}
              {reais(d.frete.gratis_acima)}
            </li>
          )}
          <li className="flex items-center gap-2">
            <ShieldCheck className="size-4" aria-hidden /> 7 dias para desistir
            depois de receber
          </li>
        </ul>
      </div>
    </div>
  );
}

function Contador({
  valor,
  aoMudar,
  max = 999,
}: {
  valor: number;
  aoMudar: (n: number) => void;
  max?: number;
}) {
  return (
    <div className="flex h-12 items-center rounded-[var(--rb)] border border-black/15">
      <button
        type="button"
        onClick={() => aoMudar(Math.max(1, valor - 1))}
        className="grid h-full w-11 place-items-center"
        aria-label="Menos um"
      >
        <Minus className="size-4" aria-hidden />
      </button>
      <span
        className="w-8 text-center font-semibold tabular-nums"
        aria-live="polite"
      >
        {valor}
      </span>
      <button
        type="button"
        onClick={() => aoMudar(Math.min(max, valor + 1))}
        className="grid h-full w-11 place-items-center"
        aria-label="Mais um"
      >
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}

// =============== carrinho ===============
function PaginaCarrinho({
  d,
  carrinho,
  setCarrinho,
  irLoja,
  previa,
}: {
  d: DadosVitrine;
  carrinho: ItemCarrinho[];
  setCarrinho: (c: ItemCarrinho[]) => void;
  irLoja: (s: string) => void;
  previa: boolean;
}) {
  const linhas = carrinho.map((i) => ({
    ...i,
    info: itemDoCatalogo(d, i.produto_id),
  }));
  const subtotal = linhas.reduce(
    (s, l) =>
      s + (l.info && l.info.disponivel ? l.info.preco * l.quantidade : 0),
    0,
  );
  const problemas = linhas.filter((l) => !l.info || !l.info.disponivel);
  const minimo =
    d.pedido_minimo && subtotal < d.pedido_minimo ? d.pedido_minimo : null;
  if (!carrinho.length)
    return (
      <div className="py-24 text-center">
        <ShoppingBag className="mx-auto size-10 opacity-30" aria-hidden />
        <p className="mt-4 text-lg font-semibold">Seu carrinho está vazio</p>
        <Botao className="mt-6" onClick={() => irLoja("/")}>
          Ver produtos
        </Botao>
      </div>
    );
  return (
    <div className="mx-auto max-w-2xl py-8">
      <h1 className="text-2xl font-bold tracking-tight">Carrinho</h1>
      <ul className="mt-6 flex flex-col divide-y divide-black/10">
        {linhas.map((l) => (
          <li key={l.produto_id} className="flex items-center gap-4 py-4">
            <div className="size-20 shrink-0 overflow-hidden rounded-[12px] bg-black/[.04]">
              {l.info?.foto && (
                <img
                  src={urlFoto(d.tenant, l.info.foto)!}
                  alt=""
                  className="size-full object-cover"
                />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 font-medium">
                {l.info?.nome ?? "Produto que saiu da loja"}
              </p>
              {l.info && !l.info.disponivel && (
                <p className="text-sm text-red-600">
                  Esgotou. Tire do carrinho para continuar.
                </p>
              )}
              {l.info?.disponivel && (
                <p className="text-sm tabular-nums opacity-70">
                  {reais(l.info.preco)} cada
                </p>
              )}
              <div className="mt-2 flex items-center gap-3">
                <Contador
                  valor={l.quantidade}
                  aoMudar={(n) =>
                    setCarrinho(
                      carrinho.map((x) =>
                        x.produto_id === l.produto_id
                          ? { ...x, quantidade: n }
                          : x,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  onClick={() =>
                    setCarrinho(
                      carrinho.filter((x) => x.produto_id !== l.produto_id),
                    )
                  }
                  className="grid size-11 place-items-center rounded-full hover:bg-black/5"
                  aria-label="Tirar do carrinho"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </div>
            </div>
            <span className="shrink-0 font-semibold tabular-nums">
              {l.info?.disponivel ? reais(l.info.preco * l.quantidade) : "—"}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex items-center justify-between border-t border-black/10 pt-4 text-lg">
        <span>Subtotal</span>
        <span className="font-bold tabular-nums">{reais(subtotal)}</span>
      </div>
      <p className="mt-1 text-sm opacity-70">
        O frete aparece no próximo passo.
      </p>
      {minimo && (
        <p className="mt-3 text-sm text-red-600">
          O pedido mínimo é de {reais(minimo)}.
        </p>
      )}
      <Botao
        className="mt-6 w-full"
        disabled={previa || problemas.length > 0 || !!minimo}
        onClick={() => irLoja("/finalizar")}
      >
        {previa ? "Prévia: o cliente finaliza aqui" : "Finalizar compra"}
      </Botao>
      <Botao
        variante="leve"
        className="mt-2 w-full"
        onClick={() => irLoja("/")}
      >
        Continuar comprando
      </Botao>
    </div>
  );
}

// =============== finalizar: entrar, cadastro, entrega, pagamento ===============
function Entrar({ d, aoEntrar }: { d: DadosVitrine; aoEntrar: () => void }) {
  const [contato, setContato] = useState("");
  const [codigo, setCodigo] = useState("");
  const [etapa, setEtapa] = useState<"contato" | "codigo">("contato");
  const [teste, setTeste] = useState<string | null>(null);
  const pedir = useMutation({
    mutationFn: () =>
      apiLoja<{ canal: string; enviado: boolean; codigo_teste?: string }>(
        d.apelido,
        "POST",
        "/v1/vitrine/acesso",
        { contato },
      ),
    onSuccess: (r) => (setEtapa("codigo"), setTeste(r.codigo_teste ?? null)),
  });
  const confirmar = useMutation({
    mutationFn: () =>
      apiLoja<{ token: string }>(
        d.apelido,
        "POST",
        "/v1/vitrine/acesso/confirmar",
        { contato, codigo },
      ),
    onSuccess: (r) => (sessaoCliente.gravar(d.apelido, r.token), aoEntrar()),
  });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Entrar</h2>
        <p className="mt-1 text-[15px] opacity-75">
          Sem senha: mandamos um código de 6 números para o seu e-mail ou
          WhatsApp.
        </p>
      </div>
      {etapa === "contato" ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => (e.preventDefault(), pedir.mutate())}
        >
          <CampoLoja
            rotulo="E-mail ou WhatsApp com DDD"
            autoComplete="email"
            inputMode="email"
            value={contato}
            onChange={(e) => setContato(e.target.value)}
            autoFocus
          />
          {pedir.error && <Erro>{msgErro(pedir.error)}</Erro>}
          <Botao
            type="submit"
            disabled={contato.trim().length < 5 || pedir.isPending}
          >
            {pedir.isPending ? "Enviando…" : "Receber código"}
          </Botao>
        </form>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => (e.preventDefault(), confirmar.mutate())}
        >
          <p className="text-[15px]">
            Enviamos para <strong>{contato}</strong>.{" "}
            <button
              type="button"
              className="underline underline-offset-4"
              onClick={() => (setEtapa("contato"), setCodigo(""))}
            >
              Trocar
            </button>
          </p>
          {teste && (
            <p className="rounded-[12px] bg-amber-50 px-4 py-3 text-sm text-amber-900">
              Ambiente de teste: o código é {teste}.
            </p>
          )}
          <CampoLoja
            rotulo="Código"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))}
            autoFocus
          />
          {confirmar.error && <Erro>{msgErro(confirmar.error)}</Erro>}
          <Botao
            type="submit"
            disabled={codigo.length !== 6 || confirmar.isPending}
          >
            {confirmar.isPending ? "Conferindo…" : "Entrar"}
          </Botao>
          <button
            type="button"
            className="text-sm underline underline-offset-4 opacity-75"
            onClick={() => pedir.mutate()}
            disabled={pedir.isPending}
          >
            Mandar outro código
          </button>
        </form>
      )}
    </div>
  );
}

const vazioEnd: EnderecoCli = {
  cep: "",
  logradouro: "",
  numero: "",
  complemento: null,
  bairro: "",
  cidade: "",
  uf: "",
};

function Cadastro({
  d,
  eu,
  aoSalvar,
}: {
  d: DadosVitrine;
  eu: { contato: string; cliente: ClienteLoja | null };
  aoSalvar: () => void;
}) {
  const porEmail = eu.contato.includes("@");
  const c = eu.cliente;
  const [nome, setNome] = useState(c?.nome ?? "");
  const [doc, setDoc] = useState(c?.documento ?? "");
  const [tel, setTel] = useState(c?.telefone ?? (porEmail ? "" : eu.contato));
  const [email, setEmail] = useState(c?.email ?? (porEmail ? eu.contato : ""));
  const [end, setEnd] = useState<EnderecoCli>(c?.endereco ?? vazioEnd);
  const [aceite, setAceite] = useState(false);
  const salvar = useMutation({
    mutationFn: () =>
      apiLoja<{ token: string }>(d.apelido, "PUT", "/v1/vitrine/eu", {
        nome,
        documento: doc || null,
        telefone: tel || null,
        email: email || null,
        endereco: end.cep && end.logradouro ? end : null,
        aceite_privacidade: aceite,
      }),
    onSuccess: (r) => (sessaoCliente.gravar(d.apelido, r.token), aoSalvar()),
  });
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => (e.preventDefault(), salvar.mutate())}
    >
      <div>
        <h2 className="text-xl font-bold tracking-tight">Seus dados</h2>
        <p className="mt-1 text-[15px] opacity-75">
          Para a loja separar, entregar e emitir a nota.
        </p>
      </div>
      <CampoLoja
        rotulo="Nome completo"
        autoComplete="name"
        value={nome}
        onChange={(e) => setNome(e.target.value)}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <CampoLoja
          rotulo="WhatsApp com DDD"
          inputMode="tel"
          autoComplete="tel"
          value={tel}
          disabled={!porEmail}
          onChange={(e) => setTel(e.target.value)}
        />
        <CampoLoja
          rotulo="E-mail (opcional)"
          inputMode="email"
          autoComplete="email"
          value={email}
          disabled={porEmail}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <CampoLoja
        rotulo="CPF (opcional, para a nota)"
        inputMode="numeric"
        value={doc}
        onChange={(e) => setDoc(e.target.value)}
      />
      <EditorEndereco valor={end} aoMudar={setEnd} />
      <label className="flex items-start gap-3 text-[15px]">
        <input
          type="checkbox"
          checked={aceite}
          onChange={(e) => setAceite(e.target.checked)}
          className="mt-1 size-5 accent-[var(--p)]"
        />
        <span>
          Li e aceito a{" "}
          <a
            href={`#${window.location.hash.replace(/^#/, "").replace(/\/finalizar.*$/, "")}/privacidade`}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            política de privacidade
          </a>{" "}
          da {d.loja.nome}.
        </span>
      </label>
      {salvar.error && <Erro>{msgErro(salvar.error)}</Erro>}
      <Botao
        type="submit"
        disabled={!aceite || nome.trim().length < 3 || salvar.isPending}
      >
        {salvar.isPending ? "Salvando…" : "Continuar"}
      </Botao>
    </form>
  );
}

function EditorEndereco({
  valor,
  aoMudar,
}: {
  valor: EnderecoCli;
  aoMudar: (e: EnderecoCli) => void;
}) {
  const [buscando, setBuscando] = useState(false);
  const mudar =
    (k: keyof EnderecoCli) => (e: React.ChangeEvent<HTMLInputElement>) =>
      aoMudar({ ...valor, [k]: e.target.value });
  const cep = async (v: string) => {
    aoMudar({ ...valor, cep: v });
    if (v.replace(/\D/g, "").length !== 8) return;
    setBuscando(true);
    const r = await buscarCep(v);
    setBuscando(false);
    if (r)
      aoMudar({
        ...valor,
        cep: r.cep ?? v,
        logradouro: r.logradouro || valor.logradouro,
        bairro: r.bairro || valor.bairro,
        cidade: r.municipio || valor.cidade,
        uf: r.uf || valor.uf,
      });
  };
  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="mb-1 text-sm font-semibold">Endereço</legend>
      <div className="grid grid-cols-[1fr_2fr] gap-4">
        <CampoLoja
          rotulo={buscando ? "CEP (buscando…)" : "CEP"}
          inputMode="numeric"
          autoComplete="postal-code"
          value={valor.cep}
          onChange={(e) => void cep(e.target.value)}
        />
        <CampoLoja
          rotulo="Rua"
          autoComplete="address-line1"
          value={valor.logradouro}
          onChange={mudar("logradouro")}
        />
      </div>
      <div className="grid grid-cols-[1fr_2fr] gap-4">
        <CampoLoja
          rotulo="Número"
          value={valor.numero}
          onChange={mudar("numero")}
        />
        <CampoLoja
          rotulo="Complemento"
          value={valor.complemento ?? ""}
          onChange={(e) =>
            aoMudar({ ...valor, complemento: e.target.value || null })
          }
        />
      </div>
      <div className="grid grid-cols-[2fr_2fr_1fr] gap-4">
        <CampoLoja
          rotulo="Bairro"
          value={valor.bairro}
          onChange={mudar("bairro")}
        />
        <CampoLoja
          rotulo="Cidade"
          value={valor.cidade}
          onChange={mudar("cidade")}
        />
        <CampoLoja
          rotulo="UF"
          maxLength={2}
          value={valor.uf}
          onChange={(e) =>
            aoMudar({ ...valor, uf: e.target.value.toUpperCase() })
          }
        />
      </div>
    </fieldset>
  );
}

function Finalizar({
  d,
  carrinho,
  aoConcluir,
  irLoja,
}: {
  d: DadosVitrine;
  carrinho: ItemCarrinho[];
  aoConcluir: (token: string) => void;
  irLoja: (s: string) => void;
}) {
  const qc = useQueryClient();
  const [tem, setTem] = useState(() => !!sessaoCliente.ler(d.apelido));
  const eu = useQuery({
    queryKey: ["vitrine-eu", d.apelido, tem],
    queryFn: () =>
      apiLoja<{ contato: string; cliente: ClienteLoja | null }>(
        d.apelido,
        "GET",
        "/v1/vitrine/eu",
      ),
    enabled: tem,
    retry: false,
  });
  const [editando, setEditando] = useState(false);
  const [freteTipo, setFreteTipo] = useState<OpcaoFrete["tipo"] | null>(null);
  const [obs, setObs] = useState("");
  const itens = carrinho.map((i) => ({
    produto_id: i.produto_id,
    quantidade: i.quantidade,
  }));
  const end = eu.data?.cliente?.endereco ?? null;
  const frete = useQuery({
    queryKey: [
      "vitrine-frete",
      d.apelido,
      JSON.stringify(itens),
      JSON.stringify(end),
    ],
    queryFn: () =>
      apiLoja<{ subtotal: number; opcoes: OpcaoFrete[] }>(
        d.apelido,
        "POST",
        "/v1/vitrine/frete",
        { itens, endereco: end },
      ),
    enabled: !!eu.data?.cliente && itens.length > 0,
  });
  useEffect(() => {
    const ops = frete.data?.opcoes ?? [];
    if (ops.length && (!freteTipo || !ops.some((o) => o.tipo === freteTipo)))
      setFreteTipo(
        ops.find((o) => o.tipo !== "retirada")?.tipo ?? ops[0]!.tipo,
      );
  }, [frete.data, freteTipo]);
  const pagamento = d.pagamento.online ? "online" : "na_entrega";
  const fazer = useMutation({
    mutationFn: () =>
      apiLoja<{ numero: number; total: number; token: string }>(
        d.apelido,
        "POST",
        "/v1/vitrine/pedidos",
        {
          itens,
          frete: freteTipo,
          endereco: freteTipo === "retirada" ? null : end,
          pagamento,
          ...(obs.trim() ? { observacao: obs.trim() } : {}),
        },
      ),
    onSuccess: (r) => (
      void qc.invalidateQueries({ queryKey: ["vitrine", d.apelido] }),
      aoConcluir(r.token)
    ),
  });
  if (!carrinho.length) {
    irLoja("/carrinho");
    return null;
  }
  const passo = (
    n: number,
    titulo: string,
    feito: boolean,
    conteudo: ReactNode,
  ) => (
    <section className="rounded-[var(--r)] border border-black/10 bg-white/60 p-5 text-zinc-900 sm:p-6">
      <div className="mb-4 flex items-center gap-3">
        <span
          className={cn(
            "grid size-7 place-items-center rounded-full text-sm font-bold",
            feito ? "bg-emerald-600 text-white" : "bg-zinc-900 text-white",
          )}
        >
          {feito ? <Check className="size-4" /> : n}
        </span>
        <h2 className="text-lg font-semibold">{titulo}</h2>
      </div>
      {conteudo}
    </section>
  );
  const op = frete.data?.opcoes.find((o) => o.tipo === freteTipo) ?? null;
  // antes do frete chegar, o subtotal sai do catálogo (o servidor confere de novo no pedido)
  const subtotal =
    frete.data?.subtotal ??
    carrinho.reduce((s, i) => s + (itemDoCatalogo(d, i.produto_id)?.preco ?? 0) * i.quantidade, 0);
  const prontoCadastro = !!eu.data?.cliente && !editando;
  return (
    <div className="mx-auto grid max-w-5xl gap-6 py-8 lg:grid-cols-[1fr_340px] [&>*]:min-w-0">
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-bold tracking-tight">Finalizar compra</h1>
        {!tem || eu.isError ? (
          passo(
            1,
            "Entrar",
            false,
            <Entrar d={d} aoEntrar={() => (setTem(true), void eu.refetch())} />,
          )
        ) : !eu.data ? (
          <p className="opacity-60">Carregando…</p>
        ) : !prontoCadastro ? (
          passo(
            1,
            "Seus dados",
            false,
            <Cadastro
              d={d}
              eu={eu.data}
              aoSalvar={() => (setEditando(false), void eu.refetch())}
            />,
          )
        ) : (
          <>
            {passo(
              1,
              "Seus dados",
              true,
              <div className="flex items-start justify-between gap-4 text-[15px]">
                <div>
                  <p className="font-medium">{eu.data.cliente!.nome}</p>
                  <p className="opacity-70">
                    {[eu.data.cliente!.telefone, eu.data.cliente!.email]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {end && (
                    <p className="opacity-70">{`${end.logradouro}, ${end.numero}${end.complemento ? ` ${end.complemento}` : ""} - ${end.bairro}, ${end.cidade}/${end.uf}`}</p>
                  )}
                </div>
                <button
                  type="button"
                  className="shrink-0 text-sm underline underline-offset-4"
                  onClick={() => setEditando(true)}
                >
                  Alterar
                </button>
              </div>,
            )}
            {passo(
              2,
              "Entrega",
              !!op,
              <div className="flex flex-col gap-2">
                {frete.isLoading && (
                  <p className="opacity-60">Calculando o frete…</p>
                )}
                {frete.error && <Erro>{msgErro(frete.error)}</Erro>}
                {frete.data && !frete.data.opcoes.length && (
                  <Erro>
                    Não entregamos nesse endereço e esta loja não tem retirada.
                    Confira o CEP em "Alterar".
                  </Erro>
                )}
                {frete.data &&
                  !end &&
                  (d.frete.envio || d.frete.entrega_propria) && (
                    <p className="text-sm opacity-70">
                      Para ver o frete de entrega, informe o endereço em
                      "Alterar".
                    </p>
                  )}
                {frete.data?.opcoes.map((o) => (
                  <label
                    key={o.tipo}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-[12px] border-2 p-4 transition",
                      freteTipo === o.tipo
                        ? "border-zinc-900"
                        : "border-black/10",
                    )}
                  >
                    <input
                      type="radio"
                      name="frete"
                      className="size-5 accent-zinc-900"
                      checked={freteTipo === o.tipo}
                      onChange={() => setFreteTipo(o.tipo)}
                    />
                    {o.tipo === "retirada" ? (
                      <Store className="size-5" aria-hidden />
                    ) : (
                      <Truck className="size-5" aria-hidden />
                    )}
                    <span className="flex-1">
                      <span className="block font-medium">{o.nome}</span>
                      <span className="text-sm opacity-70">
                        {o.tipo === "retirada"
                          ? (d.frete.retirada_info ?? d.loja.endereco ?? "")
                          : o.prazo_dias
                            ? `Até ${o.prazo_dias} dia(s) útil(eis) depois de enviado`
                            : "A loja combina o horário"}
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums">
                      {o.valor ? reais(o.valor) : "Grátis"}
                    </span>
                  </label>
                ))}
              </div>,
            )}
            {passo(
              3,
              "Pagamento",
              false,
              <div className="flex flex-col gap-3 text-[15px]">
                {d.pagamento.online ? (
                  <p className="flex items-center gap-2">
                    <QrCode className="size-5" aria-hidden /> Pix
                    {d.pagamento.cartao ? " ou cartão" : ""} na próxima tela,
                    pelo Mercado Pago.
                  </p>
                ) : (
                  <p className="flex items-center gap-2">
                    <MapPin className="size-5" aria-hidden /> Você paga na
                    entrega ou na retirada.
                  </p>
                )}
                <label className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium opacity-80">
                    Observação (opcional)
                  </span>
                  <textarea
                    value={obs}
                    onChange={(e) => setObs(e.target.value)}
                    maxLength={300}
                    rows={2}
                    className="rounded-[12px] border border-black/15 bg-white px-4 py-3 text-[16px] outline-none focus:border-zinc-900"
                  />
                </label>
              </div>,
            )}
          </>
        )}
      </div>
      <aside className="h-fit rounded-[var(--r)] border border-black/10 bg-white/60 p-5 text-zinc-900 lg:sticky lg:top-24">
        <h2 className="text-lg font-semibold">Resumo</h2>
        <ul className="mt-3 flex flex-col gap-2 text-[15px]">
          {carrinho.map((i) => {
            const x = itemDoCatalogo(d, i.produto_id);
            return (
              <li key={i.produto_id} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">
                  {i.quantidade}× {x?.nome ?? "Produto"}
                </span>
                <span className="shrink-0 tabular-nums">
                  {x ? reais(x.preco * i.quantidade) : "—"}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="mt-4 flex flex-col gap-1 border-t border-black/10 pt-3 text-[15px]">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span className="tabular-nums">{reais(subtotal)}</span>
          </div>
          <div className="flex justify-between">
            <span>Frete</span>
            <span className="tabular-nums">
              {op ? (op.valor ? reais(op.valor) : "Grátis") : "—"}
            </span>
          </div>
          <div className="mt-1 flex justify-between text-lg font-bold">
            <span>Total</span>
            <span className="tabular-nums">
              {reais(subtotal + (op?.valor ?? 0))}
            </span>
          </div>
        </div>
        {fazer.error && (
          <div className="mt-3">
            <Erro>{msgErro(fazer.error)}</Erro>
          </div>
        )}
        <button
          type="button"
          disabled={!prontoCadastro || !op || fazer.isPending}
          onClick={() => fazer.mutate()}
          className="mt-4 h-12 w-full rounded-[var(--rb)] bg-[var(--p)] text-[15px] font-semibold text-[var(--pt)] transition active:scale-[.98] disabled:opacity-40"
        >
          {fazer.isPending
            ? "Enviando…"
            : d.pagamento.online
              ? "Fazer pedido e pagar"
              : "Fazer pedido"}
        </button>
        <p className="mt-3 text-center text-xs opacity-60">
          Ao fazer o pedido você concorda com as trocas e devoluções da loja.
        </p>
      </aside>
    </div>
  );
}

// =============== página do pedido ===============
const PASSOS: { codigo: string; nome: string }[] = [
  { codigo: "confirmado", nome: "Confirmado" },
  { codigo: "separando", nome: "Separando" },
  { codigo: "pronto", nome: "Pronto" },
  { codigo: "enviado", nome: "A caminho" },
  { codigo: "entregue", nome: "Entregue" },
];

function QrPix({
  texto,
  base64,
}: {
  texto: string | null;
  base64: string | null;
}) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    if (base64 || !texto) return;
    void QRCode.toString(texto, { type: "svg", margin: 1, width: 220 })
      .then(setSvg)
      .catch(() => setSvg(null));
  }, [texto, base64]);
  if (base64)
    return (
      <img
        src={`data:image/png;base64,${base64}`}
        alt="QR Code do Pix"
        width={220}
        height={220}
        className="rounded-xl bg-white p-2"
      />
    );
  if (svg)
    return (
      <div
        className="rounded-xl bg-white p-2"
        style={{ width: 220, height: 220 }}
        dangerouslySetInnerHTML={{ __html: svg }}
        aria-label="QR Code do Pix"
        role="img"
      />
    );
  return null;
}

function Contagem({ ate }: { ate: number }) {
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((ate - agora) / 1000));
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums">
      <Clock className="size-4" aria-hidden />{" "}
      {String(Math.floor(s / 60)).padStart(2, "0")}:
      {String(s % 60).padStart(2, "0")}
    </span>
  );
}

function PaginaPedido({
  d,
  token,
  irLoja,
}: {
  d: DadosVitrine;
  token: string;
  irLoja: (s: string) => void;
}) {
  const qc = useQueryClient();
  const ped = useQuery({
    queryKey: ["vitrine-pedido", token],
    queryFn: () =>
      apiLoja<PedidoLoja>(d.apelido, "GET", `/v1/vitrine/pedidos/${token}`),
    refetchInterval: (q) =>
      q.state.data?.etapa.codigo === "aguardando_pagamento" ? 4000 : 30_000,
    retry: false,
  });
  const [modo, setModo] = useState<null | "pix" | "cartao">(null);
  const [copiado, setCopiado] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [desistir, setDesistir] = useState(false);
  const pix = useMutation({
    mutationFn: () =>
      apiLoja<{
        qr_code: string | null;
        qr_base64: string | null;
        simulado: boolean;
        vence_em: number;
      }>(d.apelido, "POST", `/v1/vitrine/pedidos/${token}/pix`, {}),
  });
  const simular = useMutation({
    mutationFn: () =>
      apiLoja(
        d.apelido,
        "POST",
        `/v1/vitrine/pedidos/${token}/simular-pago`,
        {},
      ),
    onSuccess: () => void ped.refetch(),
  });
  const desiste = useMutation({
    mutationFn: () =>
      apiLoja(d.apelido, "POST", `/v1/vitrine/pedidos/${token}/desistir`, {
        motivo,
      }),
    onSuccess: () => (setDesistir(false), void ped.refetch()),
  });
  const p = ped.data;
  if (ped.isLoading)
    return <p className="py-20 text-center opacity-60">Carregando o pedido…</p>;
  if (!p) return <p className="py-20 text-center">{msgErro(ped.error)}</p>;
  const pixDados =
    pix.data ?? (p.pagamento.pix ? { ...p.pagamento.pix } : null);
  const aguardando = p.etapa.codigo === "aguardando_pagamento";
  const atual = PASSOS.findIndex((x) => x.codigo === p.etapa.codigo);
  const w = zap(p.loja.whatsapp, `Olá! Sobre o meu pedido nº ${p.numero}.`);
  return (
    <div className="mx-auto max-w-2xl py-8">
      <p className="text-sm opacity-70">Pedido nº {p.numero}</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">
        {p.etapa.texto}
      </h1>
      {p.etapa.codigo === "cancelado" && (
        <p className="mt-2 opacity-75">
          Se você já tinha pago, a loja devolve o valor.
        </p>
      )}
      {!aguardando &&
        p.etapa.codigo !== "cancelado" &&
        p.etapa.codigo !== "desistencia" && (
          <ol className="mt-6 grid grid-cols-5 gap-1" aria-label="Andamento">
            {PASSOS.map((x, i) => (
              <li key={x.codigo} className="flex flex-col gap-2">
                <span
                  className={cn(
                    "h-1.5 rounded-full",
                    i <= atual ? "bg-[var(--p)]" : "bg-black/10",
                  )}
                />
                <span
                  className={cn(
                    "text-xs",
                    i === atual ? "font-semibold" : "opacity-60",
                  )}
                >
                  {x.codigo === "pronto" && p.frete.tipo === "retirada"
                    ? "Pronto p/ retirar"
                    : x.nome}
                </span>
              </li>
            ))}
          </ol>
        )}

      {aguardando && (
        <section className="mt-6 rounded-[var(--r)] border-2 border-[var(--p)] bg-white p-5 text-zinc-900 sm:p-6">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-lg font-semibold">Pague para confirmar</p>
            <p className="text-2xl font-bold tabular-nums">{reais(p.total)}</p>
          </div>
          {p.pagamento.vence_em && (
            <p className="mt-1 text-sm text-zinc-600">
              O pedido fica reservado por mais{" "}
              <Contagem ate={p.pagamento.vence_em} />
            </p>
          )}
          {modo === null && !pixDados && (
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => (setModo("pix"), pix.mutate())}
                className="flex h-14 items-center justify-center gap-2 rounded-[var(--rb)] bg-zinc-900 text-[16px] font-semibold text-white active:scale-[.98]"
              >
                <QrCode className="size-5" aria-hidden /> Pagar com Pix
              </button>
              {p.pagamento.cartao && p.pagamento.public_key && (
                <button
                  type="button"
                  onClick={() => setModo("cartao")}
                  className="flex h-14 items-center justify-center gap-2 rounded-[var(--rb)] border-2 border-zinc-900 text-[16px] font-semibold active:scale-[.98]"
                >
                  <CreditCard className="size-5" aria-hidden /> Cartão
                </button>
              )}
            </div>
          )}
          {(modo === "pix" || (pixDados && modo !== "cartao")) && (
            <div className="mt-5 flex flex-col items-center gap-3">
              {pix.isPending && (
                <p className="py-8 text-zinc-500">Gerando o Pix…</p>
              )}
              {pix.error && <Erro>{msgErro(pix.error)}</Erro>}
              {pixDados && (
                <QrPix texto={pixDados.qr_code} base64={pixDados.qr_base64} />
              )}
              {pixDados?.qr_code && (
                <button
                  type="button"
                  onClick={() =>
                    void navigator.clipboard
                      ?.writeText(pixDados.qr_code!)
                      .then(() => setCopiado(true))
                  }
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-[var(--rb)] border border-zinc-300 font-semibold"
                >
                  <Copy className="size-4" aria-hidden />{" "}
                  {copiado
                    ? "Copiado! Cole no app do banco"
                    : "Copiar Pix copia e cola"}
                </button>
              )}
              {pixDados && (
                <p className="text-center text-sm text-zinc-500">
                  Pague no app do seu banco. Esta tela confirma sozinha.
                </p>
              )}
              {pixDados?.simulado && (
                <button
                  type="button"
                  onClick={() => simular.mutate()}
                  className="text-sm text-amber-800 underline underline-offset-4"
                >
                  Ambiente de teste: simular o pagamento
                </button>
              )}
            </div>
          )}
          {modo === "cartao" && p.pagamento.public_key && (
            <div className="mt-5">
              <CartaoDigitado
                publicKey={p.pagamento.public_key}
                url={`/v1/vitrine/pedidos/${token}/cartao`}
                pedido={{ valor: p.total, descricao: `Pedido ${p.numero}` }}
                aoVoltar={() => setModo(null)}
                aoPago={() => (
                  setModo(null),
                  void qc.invalidateQueries({
                    queryKey: ["vitrine-pedido", token],
                  })
                )}
              />
            </div>
          )}
        </section>
      )}

      {p.rastreio && (
        <section className="mt-6 flex items-center gap-3 rounded-[var(--r)] border border-black/10 p-5">
          <Truck className="size-6 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{p.rastreio.transportadora}</p>
            <p className="truncate text-sm tabular-nums opacity-75">
              Código {p.rastreio.codigo}
            </p>
          </div>
          {p.rastreio.link && (
            <a
              href={p.rastreio.link}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-11 items-center rounded-[var(--rb)] bg-[var(--p)] px-4 text-sm font-semibold text-[var(--pt)]"
            >
              Rastrear
            </a>
          )}
        </section>
      )}
      {p.frete.tipo === "retirada" && p.etapa.codigo === "pronto" && (
        <section className="mt-6 flex items-start gap-3 rounded-[var(--r)] border border-emerald-200 bg-emerald-50 p-5 text-emerald-950">
          <Store className="mt-0.5 size-6 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">Pode vir buscar</p>
            <p className="text-sm">
              {[p.loja.endereco, p.loja.retirada_info]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        </section>
      )}

      <section className="mt-6 rounded-[var(--r)] border border-black/10 p-5">
        <ul className="flex flex-col gap-2 text-[15px]">
          {p.itens.map((i, n) => (
            <li key={n} className="flex justify-between gap-3">
              <span className="min-w-0">
                {i.quantidade}× {i.descricao}
              </span>
              <span className="shrink-0 tabular-nums">{reais(i.total)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-col gap-1 border-t border-black/10 pt-3 text-[15px]">
          <div className="flex justify-between">
            <span>{p.frete.nome ?? "Frete"}</span>
            <span className="tabular-nums">
              {p.frete.valor ? reais(p.frete.valor) : "Grátis"}
            </span>
          </div>
          <div className="flex justify-between text-lg font-bold">
            <span>Total</span>
            <span className="tabular-nums">{reais(p.total)}</span>
          </div>
          <p className="text-sm opacity-70">
            {p.pagamento.online
              ? p.pagamento.pago
                ? "Pago pelo site"
                : "Aguardando pagamento"
              : "Pagamento na entrega ou retirada"}
          </p>
          {p.endereco && (
            <p className="text-sm opacity-70">Entrega em: {p.endereco}</p>
          )}
        </div>
      </section>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        {w && (
          <a
            href={w}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-[var(--rb)] border-2 border-[var(--p)] font-semibold"
          >
            <MessageCircle className="size-5" aria-hidden /> Falar com a loja
          </a>
        )}
        <Botao variante="leve" className="flex-1" onClick={() => irLoja("/")}>
          Voltar à loja
        </Botao>
      </div>

      {p.pode_desistir && !desistir && (
        <button
          type="button"
          className="mt-8 text-sm underline underline-offset-4 opacity-75"
          onClick={() => setDesistir(true)}
        >
          Desistir da compra (até 7 dias depois de receber)
        </button>
      )}
      {desistir && (
        <section className="mt-6 flex flex-col gap-3 rounded-[var(--r)] border border-black/10 p-5">
          <p className="font-semibold">Desistir da compra</p>
          <p className="text-sm opacity-75">
            A loja recebe o pedido, combina a devolução do produto com você e
            devolve o valor pago.
          </p>
          <CampoLoja
            rotulo="Motivo"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
          />
          {desiste.error && <Erro>{msgErro(desiste.error)}</Erro>}
          <div className="flex gap-2">
            <Botao variante="leve" onClick={() => setDesistir(false)}>
              Voltar
            </Botao>
            <Botao
              disabled={motivo.trim().length < 3 || desiste.isPending}
              onClick={() => desiste.mutate()}
            >
              Enviar pedido de desistência
            </Botao>
          </div>
        </section>
      )}
      {p.desistencia_em && (
        <p className="mt-6 rounded-[12px] bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Desistência recebida. A loja vai falar com você para combinar a
          devolução.
        </p>
      )}
    </div>
  );
}

// =============== conta do cliente ===============
function PaginaConta({
  d,
  irLoja,
}: {
  d: DadosVitrine;
  irLoja: (s: string) => void;
}) {
  const [tem, setTem] = useState(() => !!sessaoCliente.ler(d.apelido));
  const eu = useQuery({
    queryKey: ["vitrine-eu-conta", d.apelido, tem],
    queryFn: () =>
      apiLoja<{
        contato: string;
        cliente: ClienteLoja | null;
        pedidos: {
          numero: number;
          total: number;
          momento: number;
          token: string;
          etapa: { codigo: string; texto: string };
        }[];
      }>(d.apelido, "GET", "/v1/vitrine/eu"),
    enabled: tem,
    retry: false,
  });
  if (!tem || eu.isError)
    return (
      <div className="mx-auto max-w-md py-10">
        <Entrar d={d} aoEntrar={() => setTem(true)} />
      </div>
    );
  return (
    <div className="mx-auto max-w-2xl py-8">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Minha conta</h1>
          <p className="opacity-70">
            {eu.data?.cliente?.nome ?? eu.data?.contato}
          </p>
        </div>
        <Botao
          variante="leve"
          onClick={() => (sessaoCliente.gravar(d.apelido, null), setTem(false))}
        >
          <LogOut className="size-4" aria-hidden /> Sair
        </Botao>
      </div>
      <h2 className="mt-8 text-lg font-semibold">Meus pedidos</h2>
      <ul className="mt-3 flex flex-col gap-2">
        {(eu.data?.pedidos ?? []).map((x) => (
          <li key={x.token}>
            <button
              type="button"
              onClick={() => irLoja(`/pedido/${x.token}`)}
              className="flex w-full items-center justify-between gap-3 rounded-[12px] border border-black/10 p-4 text-left transition hover:border-[var(--p)]"
            >
              <span>
                <span className="block font-medium">Pedido nº {x.numero}</span>
                <span className="text-sm opacity-70">
                  {new Date(x.momento).toLocaleDateString("pt-BR")} ·{" "}
                  {x.etapa.texto}
                </span>
              </span>
              <span className="font-semibold tabular-nums">
                {reais(x.total)}
              </span>
            </button>
          </li>
        ))}
        {eu.data && !eu.data.pedidos.length && (
          <p className="py-6 opacity-60">Você ainda não fez pedidos.</p>
        )}
      </ul>
    </div>
  );
}

// =============== página do veículo (concessionária / revenda) ===============
function PaginaVeiculo({ d, p, irLoja }: { d: DadosVitrine; p: ProdutoLoja; irLoja: (s: string) => void }) {
  const v = p.veiculo!;
  const [foto, setFoto] = useState(0);
  const fotos = p.fotos.length ? p.fotos : p.foto ? [p.foto] : [];
  const atual = urlFoto(d.tenant, fotos[foto] ?? null);
  const texto = `Olá! Tenho interesse no ${p.nome} (${reais(p.preco)}) que vi na loja online.`;
  const w = zap(d.loja.whatsapp, texto);
  const ficha: [string, string | null][] = [
    ["Ano", v.ano],
    ["Quilometragem", v.km !== null ? `${v.km.toLocaleString("pt-BR")} km` : null],
    ["Câmbio", v.cambio],
    ["Combustível", v.combustivel],
    ["Cor", v.cor],
    ["Portas", v.portas ? String(v.portas) : null],
    ["Final da placa", v.final_placa],
    ["Condição", v.situacao === "novo" ? "0 km" : v.situacao === "consignado" ? "Seminovo (consignado)" : "Seminovo"],
  ];
  return (
    <div className="grid gap-8 py-6 sm:py-10 md:grid-cols-[3fr_2fr] [&>*]:min-w-0">
      <div>
        <button type="button" onClick={() => irLoja("/")} className="mb-4 inline-flex items-center gap-1 text-sm opacity-70 hover:opacity-100">
          <ArrowLeft className="size-4" aria-hidden /> Voltar
        </button>
        <div className="aspect-[4/3] overflow-hidden rounded-[var(--r)] bg-black/[.04]">
          {atual ? <img src={atual} alt={p.nome} className="size-full object-cover" /> : <Package className="m-auto mt-[30%] size-14 opacity-20" aria-hidden />}
        </div>
        {fotos.length > 1 && (
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {fotos.map((f, i) => (
              <button key={f} type="button" onClick={() => setFoto(i)} className={cn("h-16 w-20 shrink-0 overflow-hidden rounded-[10px] border-2", i === foto ? "border-[var(--p)]" : "border-transparent")} aria-label={`Foto ${i + 1}`}>
                <img src={urlFoto(d.tenant, f)!} alt="" className="size-full object-cover" />
              </button>
            ))}
          </div>
        )}
        {p.descricao && <p className="mt-6 whitespace-pre-line text-[16px] leading-relaxed opacity-85">{p.descricao}</p>}
        {v.opcionais.length > 0 && (
          <div className="mt-6">
            <h2 className="mb-3 font-semibold">Opcionais</h2>
            <ul className="grid grid-cols-1 gap-2 text-[15px] sm:grid-cols-2">
              {v.opcionais.map((o) => (
                <li key={o} className="flex items-center gap-2">
                  <Check className="size-4 shrink-0 text-[var(--p)]" aria-hidden /> {o}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-5 md:pt-10">
        <div>
          <p className="text-sm uppercase tracking-wide opacity-60">{v.marca}</p>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{[v.modelo, v.versao].filter(Boolean).join(" ")}</h1>
          <p className="mt-3 text-3xl font-bold tabular-nums">{reais(p.preco)}</p>
          {v.fipe && <p className="mt-1 text-sm opacity-70">Tabela FIPE: {reais(v.fipe)}</p>}
        </div>
        <dl className="grid grid-cols-2 gap-3 rounded-[var(--r)] border border-black/10 p-4 text-[15px]">
          {ficha
            .filter(([, x]) => x)
            .map(([k, x]) => (
              <div key={k}>
                <dt className="text-xs uppercase tracking-wide opacity-60">{k}</dt>
                <dd className="font-medium">{x}</dd>
              </div>
            ))}
        </dl>
        {p.disponivel ? (
          w ? (
            <a href={w} target="_blank" rel="noreferrer" className="inline-flex h-14 items-center justify-center gap-2 rounded-[var(--rb)] bg-[var(--p)] text-[16px] font-semibold text-[var(--pt)] shadow-sm">
              <MessageCircle className="size-5" aria-hidden /> Tenho interesse
            </a>
          ) : (
            <p className="text-sm opacity-70">Fale com a loja: {d.loja.telefone ?? d.loja.endereco}</p>
          )
        ) : (
          <p className="rounded-[12px] bg-black/[.05] px-4 py-3 font-medium">Vendido</p>
        )}
        <p className="text-sm opacity-70">Proposta, troca e financiamento combinados direto com a loja.</p>
      </div>
    </div>
  );
}
