/**
 * Loja online (spec 67 §29): o painel do lojista. Endereço e QR, colocar no ar, aparência (rascunho com prévia, IA que
 * só mexe no modelo fechado, histórico), produtos à venda, frete (retirada, entrega da loja, tabela por região) e textos.
 */
import {
  FONTES_LOJA,
  SECOES_LOJA,
  type RegiaoFrete,
  type TemaLoja,
} from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  Globe,
  History,
  ImagePlus,
  Plus,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { useContextoIa } from "../ia/contexto";
import { VitrineVisual } from "../loja/Vitrine";
import { urlFoto, type DadosVitrine } from "../loja/dados";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Interruptor } from "../ui/busca";
import { CampoDinheiro, reais } from "../ui/numeros";
import { reduzirImagem } from "./fotos";

interface Painel {
  apelido: string;
  endereco: string;
  base: string;
  ativa: boolean;
  modo: "loja" | "cardapio";
  tema: TemaLoja;
  rascunho: TemaLoja;
  rascunho_pendente: boolean;
  sobre: string | null;
  politica_troca: string | null;
  whatsapp: string | null;
  retirada: boolean;
  retirada_info: string | null;
  entrega_propria: boolean;
  frete_tabela: RegiaoFrete[];
  frete_gratis_acima: number | null;
  pedido_minimo: number | null;
  publicada_em: number | null;
  bloqueia: string[];
  avisos: string[];
  produtos_online: number;
  pagamento: { online: boolean; cartao: boolean };
}

type Aba = "inicio" | "aparencia" | "produtos" | "entrega" | "textos";
const ABAS: [Aba, string][] = [
  ["inicio", "Visão geral"],
  ["aparencia", "Aparência"],
  ["produtos", "Produtos"],
  ["entrega", "Entrega"],
  ["textos", "Textos"],
];
const msgErro = (e: unknown) =>
  e instanceof ErroApi
    ? e.campos?.map((c) => c.mensagem).join(" ") || e.message
    : "Não deu certo. Tente de novo.";

export function LojaOnline() {
  const [aba, setAba] = useState<Aba>("inicio");
  const p = useQuery({
    queryKey: ["loja-online"],
    queryFn: () => api<Painel>("GET", "/v1/loja-online"),
  });
  useContextoIa({
    tela: "loja_online",
    titulo: "Loja online",
    sugestoes: [
      "Como coloco a loja no ar?",
      "Como cobro o frete por região?",
      "Como recebo pelo Pix no site?",
    ],
  });
  return (
    <>
      <Titulo
        titulo="Loja online"
        descricao="O site de venda da sua loja, pronto: produtos, carrinho, frete e pagamento pelo Mercado Pago."
        acao={
          p.data && (
            <a
              href={p.data.ativa ? p.data.endereco : `#/loja/${p.data.apelido}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium hover:bg-zinc-50"
            >
              <ExternalLink className="size-4" aria-hidden /> Abrir o site
            </a>
          )
        }
      />
      <div
        className="mb-6 flex gap-1 overflow-x-auto rounded-xl bg-zinc-100 p-1 sm:w-fit"
        role="tablist"
      >
        {ABAS.map(([a, nome]) => (
          <button
            key={a}
            role="tab"
            aria-selected={aba === a}
            onClick={() => setAba(a)}
            className={cn(
              "shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition-all",
              aba === a ? "bg-white shadow-sm" : "text-zinc-600",
            )}
          >
            {nome}
          </button>
        ))}
      </div>
      {p.isLoading && <p className="text-zinc-500">Carregando…</p>}
      {p.error && <Aviso>{msgErro(p.error)}</Aviso>}
      {p.data && aba === "inicio" && <VisaoGeral p={p.data} irPara={setAba} />}
      {p.data && aba === "aparencia" && <Aparencia p={p.data} />}
      {p.data && aba === "produtos" && <ProdutosOnline />}
      {p.data && aba === "entrega" && <Entrega p={p.data} />}
      {p.data && aba === "textos" && <Textos p={p.data} />}
    </>
  );
}

function useSalvar() {
  const qc = useQueryClient();
  return (r: Painel) => qc.setQueryData(["loja-online"], r);
}

// ---------------- visão geral ----------------
function VisaoGeral({ p, irPara }: { p: Painel; irPara: (a: Aba) => void }) {
  const salvar = useSalvar();
  const qc = useQueryClient();
  const [qr, setQr] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [apelido, setApelido] = useState(p.apelido);
  useEffect(() => {
    setApelido(p.apelido);
  }, [p.apelido]);
  useEffect(() => {
    void QRCode.toString(p.endereco, {
      type: "svg",
      margin: 1,
      width: 168,
    }).then(setQr);
  }, [p.endereco]);
  const ativar = useMutation({
    mutationFn: (ativa: boolean) =>
      api<Painel>("POST", "/v1/loja-online/ativar", { ativa }),
    onSuccess: salvar,
  });
  const trocar = useMutation({
    mutationFn: () =>
      api<Painel>("PUT", "/v1/loja-online/apelido", { apelido }),
    onSuccess: salvar,
  });
  const modo = useMutation({
    mutationFn: (m: "loja" | "cardapio") =>
      api<Painel>("PUT", "/v1/loja-online", { modo: m }),
    onSuccess: (r) => (
      salvar(r),
      void qc.invalidateQueries({ queryKey: ["loja-previa"] })
    ),
  });
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex flex-col gap-6">
        <Cartao className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-3">
            <Globe className="size-6 text-zinc-500" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-zinc-500">Endereço da sua loja</p>
              <p className="truncate text-lg font-semibold">
                {p.endereco.replace(/^https:\/\//, "")}
              </p>
            </div>
            <Selo tom={p.ativa ? "marca" : "alerta"}>
              {p.ativa ? "No ar" : "Fora do ar"}
            </Selo>
          </div>
          <div className="flex flex-wrap gap-2">
            <Botao
              variante="secundario"
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(p.endereco)
                  .then(() => setCopiado(true))
              }
            >
              {copiado ? (
                <Check className="size-4" aria-hidden />
              ) : (
                <Copy className="size-4" aria-hidden />
              )}{" "}
              {copiado ? "Copiado" : "Copiar link"}
            </Botao>
            {p.ativa ? (
              <Botao
                variante="secundario"
                carregando={ativar.isPending}
                onClick={() => ativar.mutate(false)}
              >
                Tirar do ar
              </Botao>
            ) : (
              <Botao
                carregando={ativar.isPending}
                disabled={p.bloqueia.length > 0}
                onClick={() => ativar.mutate(true)}
              >
                Colocar no ar
              </Botao>
            )}
          </div>
          {ativar.error && <Aviso>{msgErro(ativar.error)}</Aviso>}
          {p.bloqueia.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-[15px] text-amber-950">
              <p className="font-semibold">Antes de colocar no ar</p>
              <ul className="mt-2 list-disc pl-5">
                {p.bloqueia.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          )}
          {p.avisos.map((a) => (
            <Aviso key={a} tipo="info">
              {a}
            </Aviso>
          ))}
        </Cartao>
        <Cartao className="flex flex-col gap-4">
          <p className="font-semibold">Trocar o endereço</p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[220px] flex-1">
              <Campo
                rotulo="Nome no endereço"
                value={apelido}
                onChange={(e) =>
                  setApelido(
                    e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""),
                  )
                }
                ajuda={`${apelido || "sualoja"}.${p.base} · o endereço antigo continua levando para o novo`}
              />
            </div>
            <Botao
              variante="secundario"
              disabled={apelido === p.apelido || apelido.length < 3}
              carregando={trocar.isPending}
              onClick={() => trocar.mutate()}
            >
              Salvar endereço
            </Botao>
          </div>
          {trocar.error && <Aviso>{msgErro(trocar.error)}</Aviso>}
        </Cartao>
        <Cartao className="flex flex-col gap-3">
          <p className="font-semibold">Tipo de loja</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                [
                  "loja",
                  "Loja",
                  "Produtos com foto, cor e tamanho, carrinho e frete. Para varejo, moda, casa, distribuidora.",
                ],
                [
                  "cardapio",
                  "Cardápio",
                  "O cardápio de delivery (adicionais e combos). Para restaurante, lanchonete e pizzaria.",
                ],
              ] as const
            ).map(([m, nome, desc]) => (
              <button
                key={m}
                type="button"
                onClick={() => modo.mutate(m)}
                className={cn(
                  "rounded-2xl border-2 p-4 text-left transition",
                  p.modo === m
                    ? "border-zinc-900"
                    : "border-zinc-200 hover:border-zinc-300",
                )}
              >
                <span className="font-semibold">{nome}</span>
                <span className="mt-1 block text-sm text-zinc-500">{desc}</span>
              </button>
            ))}
          </div>
        </Cartao>
      </div>
      <div className="flex flex-col gap-4">
        <ReguasLoja />
        <Cartao className="flex flex-col items-center gap-3 text-center">
          {qr && (
            <div
              aria-label="QR Code do endereço da loja"
              role="img"
              dangerouslySetInnerHTML={{ __html: qr }}
            />
          )}
          <p className="text-sm text-zinc-500">
            QR para o balcão, a sacola e o Instagram.
          </p>
        </Cartao>
        <Cartao className="flex flex-col gap-2 text-[15px]">
          <Resumo
            nome="Produtos à venda"
            valor={String(p.produtos_online)}
            aoClicar={() => irPara("produtos")}
          />
          <Resumo
            nome="Pagamento pelo site"
            valor={
              p.pagamento.online
                ? p.pagamento.cartao
                  ? "Pix e cartão"
                  : "Pix"
                : "Na entrega"
            }
            aoClicar={() => (window.location.hash = "/pagamentos")}
          />
          <Resumo
            nome="Entrega"
            valor={
              [
                p.retirada && "Retirada",
                p.entrega_propria && "Entrega da loja",
                p.frete_tabela.length > 0 &&
                  `${p.frete_tabela.length} região(ões)`,
              ]
                .filter(Boolean)
                .join(", ") || "Nenhuma"
            }
            aoClicar={() => irPara("entrega")}
          />
        </Cartao>
      </div>
    </div>
  );
}

function Resumo({
  nome,
  valor,
  aoClicar,
}: {
  nome: string;
  valor: string;
  aoClicar: () => void;
}) {
  return (
    <button
      type="button"
      onClick={aoClicar}
      className="flex items-center justify-between gap-3 rounded-xl px-2 py-2 text-left hover:bg-zinc-50"
    >
      <span className="text-zinc-500">{nome}</span>
      <span className="font-medium">{valor}</span>
    </button>
  );
}

// ---------------- aparência ----------------
const NOME_SECAO: Record<string, string> = {
  banners: "Banners",
  destaques: "Destaques",
  categorias: "Produtos por categoria",
  mais_vendidos: "Mais vendidos",
  promocoes: "Promoções",
  sobre: "Sobre a loja",
  contato: "Contato e entrega",
};
const NOME_COR: Record<keyof TemaLoja["cores"], string> = {
  primaria: "Botões e destaques",
  fundo: "Fundo",
  texto: "Texto",
  destaque: "Etiquetas",
};

function Aparencia({ p }: { p: Painel }) {
  const qc = useQueryClient();
  const salvarPainel = useSalvar();
  const [t, setT] = useState<TemaLoja>(p.rascunho);
  const [sujo, setSujo] = useState(false);
  const [pedido, setPedido] = useState("");
  const [resposta, setResposta] = useState<string | null>(null);
  const [ajustes, setAjustes] = useState<string[]>([]);
  const [hist, setHist] = useState(false);
  const previa = useQuery({
    queryKey: ["loja-previa"],
    queryFn: () => api<DadosVitrine>("GET", "/v1/loja-online/previa"),
  });
  const fotos = useQuery({
    queryKey: ["loja-online-produtos"],
    queryFn: () =>
      api<
        {
          id: string;
          descricao: string;
          foto: string | null;
          online: boolean;
        }[]
      >("GET", "/v1/loja-online/produtos"),
  });
  useEffect(() => {
    if (!sujo) setT(p.rascunho);
  }, [p.rascunho, sujo]);
  // cada mudança conta uma edição: a resposta de um salvamento antigo não pode apagar o que foi digitado depois
  const edicao = useRef(0);
  const mudar = (x: Partial<TemaLoja>) => (
    (edicao.current += 1), setT({ ...t, ...x }), setSujo(true)
  );
  const gravar = useMutation({
    mutationFn: (x: { tema: TemaLoja; edicao: number }) =>
      api<{ tema: TemaLoja; ajustes: string[] }>(
        "PUT",
        "/v1/loja-online/tema",
        x.tema,
      ),
    onSuccess: (r, x) => {
      setAjustes(r.ajustes);
      if (x.edicao === edicao.current) {
        setT(r.tema);
        setSujo(false);
      }
      void qc.invalidateQueries({ queryKey: ["loja-online"] });
      void qc.invalidateQueries({ queryKey: ["loja-previa"] });
    },
  });
  // salva o rascunho meio segundo depois da última mudança (a prévia acompanha)
  useEffect(() => {
    if (!sujo) return;
    const h = setTimeout(
      () => gravar.mutate({ tema: t, edicao: edicao.current }),
      600,
    );
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, sujo]);
  const ia = useMutation({
    mutationFn: () =>
      api<{ tema: TemaLoja; ajustes: string[]; resposta: string }>(
        "POST",
        "/v1/loja-online/tema/ia",
        { pedido },
      ),
    onSuccess: (r) => (
      setT(r.tema),
      setAjustes(r.ajustes),
      setResposta(r.resposta),
      setPedido(""),
      setSujo(false),
      void qc.invalidateQueries({ queryKey: ["loja-online"] }),
      void qc.invalidateQueries({ queryKey: ["loja-previa"] })
    ),
  });
  const publicar = useMutation({
    mutationFn: () => api<Painel>("POST", "/v1/loja-online/tema/publicar", {}),
    onSuccess: (r) => (salvarPainel(r), setResposta(null), setAjustes([])),
  });
  const descartar = useMutation({
    mutationFn: () => api<Painel>("POST", "/v1/loja-online/tema/descartar", {}),
    onSuccess: (r) => (
      salvarPainel(r),
      setT(r.rascunho),
      setSujo(false),
      void qc.invalidateQueries({ queryKey: ["loja-previa"] })
    ),
  });
  const enviar = useMutation({
    mutationFn: async (arq: File) =>
      api<{ id: string }>("POST", "/v1/loja-online/imagens", {
        imagem: await reduzirImagem(arq, 1600),
      }),
  });
  const imagens = (fotos.data ?? []).filter((f) => f.foto);
  const pendente = p.rascunho_pendente || sujo;
  const dadosPrevia = previa.data ? { ...previa.data, tema: t } : null;
  const [rota, setRota] = useState("/");
  return (
    <div className="grid gap-6 xl:grid-cols-[420px_minmax(0,1fr)]">
      <div className="flex flex-col gap-5">
        <Cartao className="flex flex-col gap-3">
          <p className="flex items-center gap-2 font-semibold">
            <Sparkles className="size-4" aria-hidden /> Pedir para a IA
          </p>
          <textarea
            value={pedido}
            onChange={(e) => setPedido(e.target.value)}
            rows={3}
            placeholder='Ex.: "cara de loja de praia, azul e areia, banner da coleção de verão destacando os biquínis"'
            className="rounded-xl border border-zinc-200 bg-white px-3.5 py-3 text-[15px] focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
          />
          <Botao
            carregando={ia.isPending}
            disabled={pedido.trim().length < 3}
            onClick={() => ia.mutate()}
          >
            <Sparkles className="size-4" aria-hidden /> Mudar a prévia
          </Botao>
          {ia.error && <Aviso>{msgErro(ia.error)}</Aviso>}
          {resposta && <Aviso tipo="ok">{resposta}</Aviso>}
          {ajustes.map((a) => (
            <Aviso key={a} tipo="info">
              {a}
            </Aviso>
          ))}
        </Cartao>

        <Cartao className="flex flex-col gap-4">
          <p className="font-semibold">Cores e fonte</p>
          <div className="grid grid-cols-2 gap-3">
            {(Object.keys(NOME_COR) as (keyof TemaLoja["cores"])[]).map((k) => (
              <label
                key={k}
                className="flex items-center gap-3 rounded-xl border border-zinc-200 p-2.5"
              >
                <input
                  type="color"
                  value={t.cores[k]}
                  onChange={(e) =>
                    mudar({ cores: { ...t.cores, [k]: e.target.value } })
                  }
                  className="size-9 cursor-pointer rounded-lg border-0 bg-transparent"
                  aria-label={NOME_COR[k]}
                />
                <span className="text-sm">{NOME_COR[k]}</span>
              </label>
            ))}
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-zinc-800">Fonte</span>
            <select
              value={t.fonte}
              onChange={(e) =>
                mudar({ fonte: e.target.value as TemaLoja["fonte"] })
              }
              className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]"
            >
              {FONTES_LOJA.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <Interruptor
            rotulo="Cantos retos"
            ajuda="Desligado: cantos arredondados."
            marcado={t.cantos === "reto"}
            aoMudar={(v) => mudar({ cantos: v ? "reto" : "arredondado" })}
          />
        </Cartao>

        <Cartao className="flex flex-col gap-4">
          <p className="font-semibold">Textos da página</p>
          <Campo
            rotulo="Título"
            value={t.textos.titulo ?? ""}
            placeholder="Nome da loja"
            onChange={(e) =>
              mudar({ textos: { ...t.textos, titulo: e.target.value || null } })
            }
          />
          <Campo
            rotulo="Subtítulo"
            value={t.textos.subtitulo ?? ""}
            placeholder="Ex.: Moda feminina com entrega em Goiânia"
            onChange={(e) =>
              mudar({
                textos: { ...t.textos, subtitulo: e.target.value || null },
              })
            }
          />
          <Campo
            rotulo="Rodapé"
            value={t.textos.rodape ?? ""}
            placeholder="Ex.: Atendimento de seg. a sáb., 9h às 18h"
            onChange={(e) =>
              mudar({ textos: { ...t.textos, rodape: e.target.value || null } })
            }
          />
        </Cartao>

        <Cartao className="flex flex-col gap-4">
          <p className="font-semibold">Logo</p>
          <div className="flex items-center gap-3">
            {t.logo && previa.data ? (
              <img
                src={urlFoto(previa.data.tenant, t.logo)!}
                alt="Logo"
                className="h-12 w-auto rounded-lg border border-zinc-200 object-contain"
              />
            ) : (
              <span className="text-sm text-zinc-500">
                Sem logo: aparece o nome da loja.
              </span>
            )}
            <label className="ml-auto inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium hover:bg-zinc-50">
              <ImagePlus className="size-4" aria-hidden /> Enviar
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) =>
                  e.target.files?.[0] &&
                  enviar.mutate(e.target.files[0], {
                    onSuccess: (r) => mudar({ logo: r.id }),
                  })
                }
              />
            </label>
            {t.logo && (
              <Botao variante="fantasma" onClick={() => mudar({ logo: null })}>
                Tirar
              </Botao>
            )}
          </div>
        </Cartao>

        <Cartao className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <p className="font-semibold">Banners</p>
            <Botao
              variante="secundario"
              disabled={t.banners.length >= 3}
              onClick={() =>
                mudar({
                  banners: [
                    ...t.banners,
                    {
                      titulo: "Novidades",
                      texto: null,
                      imagem: null,
                      botao: "Ver produtos",
                      destino: null,
                    },
                  ],
                })
              }
            >
              <Plus className="size-4" aria-hidden /> Banner
            </Botao>
          </div>
          {t.banners.length === 0 && (
            <p className="text-sm text-zinc-500">
              Sem banner. Até 3, com foto de produto ou imagem sua.
            </p>
          )}
          {t.banners.map((b, i) => {
            const setB = (x: Partial<typeof b>) =>
              mudar({
                banners: t.banners.map((y, j) =>
                  j === i ? { ...y, ...x } : y,
                ),
              });
            return (
              <div
                key={i}
                className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-zinc-500">
                    Banner {i + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      mudar({ banners: t.banners.filter((_, j) => j !== i) })
                    }
                    className="grid size-9 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100"
                    aria-label={`Tirar banner ${i + 1}`}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </div>
                <Campo
                  rotulo="Título"
                  value={b.titulo}
                  onChange={(e) => setB({ titulo: e.target.value })}
                />
                <Campo
                  rotulo="Texto"
                  value={b.texto ?? ""}
                  onChange={(e) => setB({ texto: e.target.value || null })}
                />
                <Campo
                  rotulo="Botão"
                  value={b.botao ?? ""}
                  placeholder="Sem botão"
                  onChange={(e) => setB({ botao: e.target.value || null })}
                />
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium text-zinc-800">
                    Imagem
                  </span>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setB({ imagem: null })}
                      className={cn(
                        "grid size-16 shrink-0 place-items-center rounded-xl border-2 text-xs text-zinc-500",
                        !b.imagem ? "border-zinc-900" : "border-zinc-200",
                      )}
                    >
                      Sem
                    </button>
                    {imagens.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        title={f.descricao}
                        onClick={() => setB({ imagem: f.foto })}
                        className={cn(
                          "size-16 shrink-0 overflow-hidden rounded-xl border-2",
                          b.imagem === f.foto
                            ? "border-zinc-900"
                            : "border-transparent",
                        )}
                      >
                        {previa.data && (
                          <img
                            src={urlFoto(previa.data.tenant, f.foto)!}
                            alt={f.descricao}
                            className="size-full object-cover"
                          />
                        )}
                      </button>
                    ))}
                    <label
                      className="grid size-16 shrink-0 cursor-pointer place-items-center rounded-xl border-2 border-dashed border-zinc-300 text-zinc-500"
                      title="Enviar imagem"
                    >
                      <ImagePlus className="size-5" aria-hidden />
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) =>
                          e.target.files?.[0] &&
                          enviar.mutate(e.target.files[0], {
                            onSuccess: (r) => setB({ imagem: r.id }),
                          })
                        }
                      />
                    </label>
                  </div>
                </div>
              </div>
            );
          })}
          {enviar.error && <Aviso>{msgErro(enviar.error)}</Aviso>}
        </Cartao>

        <Cartao className="flex flex-col gap-3">
          <p className="font-semibold">Seções da página inicial</p>
          {t.secoes.map((s, i) => (
            <div key={s.tipo} className="flex items-center gap-2">
              <div className="flex-1">
                <Interruptor
                  rotulo={NOME_SECAO[s.tipo] ?? s.tipo}
                  marcado={s.visivel}
                  aoMudar={(v) =>
                    mudar({
                      secoes: t.secoes.map((x) =>
                        x.tipo === s.tipo ? { ...x, visivel: v } : x,
                      ),
                    })
                  }
                />
              </div>
              <button
                type="button"
                disabled={i === 0}
                onClick={() => mudar({ secoes: trocar(t.secoes, i, i - 1) })}
                className="grid size-9 place-items-center rounded-lg hover:bg-zinc-100 disabled:opacity-30"
                aria-label={`Subir ${NOME_SECAO[s.tipo]}`}
              >
                <ArrowUp className="size-4" aria-hidden />
              </button>
              <button
                type="button"
                disabled={i === t.secoes.length - 1}
                onClick={() => mudar({ secoes: trocar(t.secoes, i, i + 1) })}
                className="grid size-9 place-items-center rounded-lg hover:bg-zinc-100 disabled:opacity-30"
                aria-label={`Descer ${NOME_SECAO[s.tipo]}`}
              >
                <ArrowDown className="size-4" aria-hidden />
              </button>
            </div>
          ))}
          {SECOES_LOJA.length !== t.secoes.length && (
            <p className="text-xs text-zinc-400">
              Seções novas aparecem no fim.
            </p>
          )}
        </Cartao>
      </div>

      <div className="flex min-w-0 flex-col gap-3 xl:sticky xl:top-4 xl:h-fit">
        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-auto font-semibold">
            Prévia{" "}
            {gravar.isPending ? (
              <span className="text-sm font-normal text-zinc-500">
                · salvando…
              </span>
            ) : pendente ? (
              <span className="text-sm font-normal text-amber-700">
                · não publicada
              </span>
            ) : (
              <span className="text-sm font-normal text-emerald-700">
                · igual ao site
              </span>
            )}
          </p>
          <Botao variante="fantasma" onClick={() => setHist(!hist)}>
            <History className="size-4" aria-hidden /> Versões
          </Botao>
          <Botao
            variante="secundario"
            disabled={!pendente}
            carregando={descartar.isPending}
            onClick={() => descartar.mutate()}
          >
            <Undo2 className="size-4" aria-hidden /> Descartar
          </Botao>
          <Botao
            disabled={!pendente || gravar.isPending}
            carregando={publicar.isPending}
            onClick={() => publicar.mutate()}
          >
            Publicar
          </Botao>
        </div>
        {hist && (
          <Historico
            aoVoltar={(r) => (
              salvarPainel(r),
              setT(r.rascunho),
              setSujo(false),
              setHist(false),
              void qc.invalidateQueries({ queryKey: ["loja-previa"] })
            )}
          />
        )}
        {publicar.isSuccess && !pendente && (
          <Aviso tipo="ok">
            Publicado: o site já está com a aparência nova.
          </Aviso>
        )}
        <div className="overflow-hidden rounded-[28px] border-8 border-zinc-900 bg-white shadow-xl">
          <div className="h-[720px] overflow-y-auto" data-previa-loja>
            {dadosPrevia ? (
              <VitrineVisual
                d={dadosPrevia}
                rota={rota}
                irLoja={setRota}
                previa
              />
            ) : (
              <p className="p-8 text-zinc-500">Carregando a prévia…</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function trocar<T>(l: T[], a: number, b: number): T[] {
  const x = [...l];
  [x[a], x[b]] = [x[b]!, x[a]!];
  return x;
}

function Historico({ aoVoltar }: { aoVoltar: (p: Painel) => void }) {
  const h = useQuery({
    queryKey: ["loja-tema-hist"],
    queryFn: () =>
      api<
        {
          id: string;
          momento: number;
          usuario: string | null;
          tema: TemaLoja;
        }[]
      >("GET", "/v1/loja-online/tema/historico"),
  });
  const voltar = useMutation({
    mutationFn: (id: string) =>
      api<Painel>("POST", `/v1/loja-online/tema/historico/${id}/voltar`, {}),
    onSuccess: aoVoltar,
  });
  return (
    <Cartao className="flex flex-col gap-2">
      <p className="font-semibold">Versões publicadas</p>
      {(h.data ?? []).length === 0 && (
        <p className="text-sm text-zinc-500">Nenhuma publicação ainda.</p>
      )}
      {(h.data ?? []).map((v) => (
        <div key={v.id} className="flex items-center gap-3 text-sm">
          <span className="flex gap-1">
            {Object.values(v.tema.cores).map((c, i) => (
              <span
                key={i}
                className="size-4 rounded-full ring-1 ring-black/10"
                style={{ background: c }}
              />
            ))}
          </span>
          <span className="flex-1 text-zinc-600">
            {new Date(v.momento).toLocaleString("pt-BR", {
              day: "2-digit",
              month: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
            })}
            {v.usuario ? ` · ${v.usuario}` : ""} · {v.tema.fonte}
          </span>
          <Botao
            variante="secundario"
            carregando={voltar.isPending && voltar.variables === v.id}
            onClick={() => voltar.mutate(v.id)}
          >
            Voltar para esta
          </Botao>
        </div>
      ))}
    </Cartao>
  );
}

// ---------------- produtos ----------------
function ProdutosOnline() {
  const qc = useQueryClient();
  const lista = useQuery({
    queryKey: ["loja-online-produtos"],
    queryFn: () =>
      api<
        {
          id: string;
          descricao: string;
          preco: number;
          online: boolean;
          destaque_online: boolean;
          categoria: string | null;
          foto: string | null;
          saldo: number | null;
          grupo_grade: string | null;
        }[]
      >("GET", "/v1/loja-online/produtos"),
  });
  const [q, setQ] = useState("");
  const [so, setSo] = useState<"todos" | "online" | "fora">("todos");
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const norm = (t: string) =>
    t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const vis = useMemo(
    () =>
      (lista.data ?? []).filter(
        (p) =>
          (so === "todos" || (so === "online" ? p.online : !p.online)) &&
          (!q.trim() ||
            norm(`${p.descricao} ${p.categoria ?? ""}`).includes(
              norm(q.trim()),
            )),
      ),
    [lista.data, q, so],
  );
  const mudar = useMutation({
    mutationFn: (x: { ids: string[]; online: boolean; destaque?: boolean }) =>
      api<{ alterados: number }>("POST", "/v1/loja-online/produtos", x),
    onSuccess: () => (
      setMarcados(new Set()),
      void qc.invalidateQueries({ queryKey: ["loja-online-produtos"] }),
      void qc.invalidateQueries({ queryKey: ["loja-online"] }),
      void qc.invalidateQueries({ queryKey: ["loja-previa"] })
    ),
  });
  const todos = vis.length > 0 && vis.every((p) => marcados.has(p.id));
  const tenant = useQuery({
    queryKey: ["loja-previa"],
    queryFn: () => api<DadosVitrine>("GET", "/v1/loja-online/previa"),
  }).data?.tenant;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar produto ou categoria"
          aria-label="Buscar produto"
          className="h-11 min-w-[240px] flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 text-[15px] focus:border-zinc-400 focus:outline-none"
        />
        {(["todos", "online", "fora"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSo(s)}
            className={cn(
              "h-11 rounded-full border px-4 text-sm font-medium",
              so === s
                ? "border-zinc-900 bg-zinc-900 text-white"
                : "border-zinc-200 bg-white text-zinc-700",
            )}
          >
            {s === "todos"
              ? "Todos"
              : s === "online"
                ? "No site"
                : "Fora do site"}
          </button>
        ))}
      </div>
      {marcados.size > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-2xl bg-zinc-900 px-4 py-3 text-white shadow-lg">
          <span className="mr-auto text-sm">{marcados.size} marcado(s)</span>
          <Botao
            variante="secundario"
            carregando={mudar.isPending}
            onClick={() => mudar.mutate({ ids: [...marcados], online: true })}
          >
            Vender online
          </Botao>
          <Botao
            variante="secundario"
            onClick={() =>
              mudar.mutate({ ids: [...marcados], online: true, destaque: true })
            }
          >
            Destacar
          </Botao>
          <Botao
            variante="secundario"
            onClick={() => mudar.mutate({ ids: [...marcados], online: false })}
          >
            Tirar do site
          </Botao>
        </div>
      )}
      {mudar.error && <Aviso>{msgErro(mudar.error)}</Aviso>}
      <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
        <label className="flex items-center gap-3 border-b border-zinc-100 px-4 py-3 text-sm text-zinc-500">
          <input
            type="checkbox"
            checked={todos}
            onChange={(e) =>
              setMarcados(
                e.target.checked ? new Set(vis.map((p) => p.id)) : new Set(),
              )
            }
            className="size-4"
          />{" "}
          Marcar todos ({vis.length})
        </label>
        {vis.map((p) => (
          <label
            key={p.id}
            className="flex cursor-pointer items-center gap-3 border-b border-zinc-100 px-4 py-3 last:border-0 hover:bg-zinc-50"
          >
            <input
              type="checkbox"
              checked={marcados.has(p.id)}
              onChange={(e) => {
                const n = new Set(marcados);
                if (e.target.checked) n.add(p.id);
                else n.delete(p.id);
                setMarcados(n);
              }}
              className="size-4"
            />
            <div className="size-11 shrink-0 overflow-hidden rounded-lg bg-zinc-100">
              {p.foto && tenant && (
                <img
                  src={urlFoto(tenant, p.foto)!}
                  alt=""
                  className="size-full object-cover"
                />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{p.descricao}</p>
              <p className="truncate text-sm text-zinc-500">
                {[
                  p.categoria,
                  reais(p.preco),
                  p.saldo !== null
                    ? `estoque ${Math.floor(p.saldo / 1000)}`
                    : null,
                  !p.foto ? "sem foto" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            {p.destaque_online && p.online && <Selo>Destaque</Selo>}
            {p.online ? (
              <Selo tom="marca">No site</Selo>
            ) : (
              <span className="text-sm text-zinc-400">Fora</span>
            )}
          </label>
        ))}
        {vis.length === 0 && (
          <p className="p-8 text-center text-zinc-500">Nenhum produto.</p>
        )}
      </div>
      <p className="text-sm text-zinc-500">
        Produto de grade (cor e tamanho): marcar um marca todos da grade.
        Serviços e produtos por peso não vão para o site.
      </p>
    </div>
  );
}

// ---------------- entrega ----------------
const UFS = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
];

function Entrega({ p }: { p: Painel }) {
  const salvarPainel = useSalvar();
  const [retirada, setRetirada] = useState(p.retirada);
  const [info, setInfo] = useState(p.retirada_info ?? "");
  const [propria, setPropria] = useState(p.entrega_propria);
  const [tabela, setTabela] = useState<RegiaoFrete[]>(p.frete_tabela);
  const [gratis, setGratis] = useState<number | null>(p.frete_gratis_acima);
  const [minimo, setMinimo] = useState<number | null>(p.pedido_minimo);
  const [ok, setOk] = useState(false);
  const salvar = useMutation({
    mutationFn: () =>
      api<Painel>("PUT", "/v1/loja-online", {
        retirada,
        retirada_info: info || null,
        entrega_propria: propria,
        // campo vazio não vai (faixa de CEP só com os dois lados; sem estado = lista vazia)
        frete_tabela: tabela.map((r) => ({
          nome: r.nome,
          valor: r.valor,
          prazo_dias: r.prazo_dias,
          ...(r.ufs?.length ? { ufs: r.ufs } : {}),
          ...(r.cep_de?.trim() && r.cep_ate?.trim()
            ? { cep_de: r.cep_de.trim(), cep_ate: r.cep_ate.trim() }
            : {}),
        })),
        frete_gratis_acima: gratis,
        pedido_minimo: minimo,
      }),
    onSuccess: (r) => (salvarPainel(r), setOk(true)),
  });
  const setR = (i: number, x: Partial<RegiaoFrete>) => (
    setTabela(tabela.map((r, j) => (j === i ? { ...r, ...x } : r))),
    setOk(false)
  );
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <Cartao className="flex flex-col gap-4">
        <Interruptor
          rotulo="Retirada na loja"
          ajuda="O cliente compra no site e busca no balcão, sem frete."
          marcado={retirada}
          aoMudar={(v) => (setRetirada(v), setOk(false))}
        />
        {retirada && (
          <Campo
            rotulo="Horário e instruções da retirada"
            placeholder="Ex.: Seg a sex, 9h às 18h. Traga o número do pedido."
            value={info}
            onChange={(e) => (setInfo(e.target.value), setOk(false))}
          />
        )}
        <Interruptor
          rotulo="Entrega da loja"
          ajuda="O seu entregador leva. Usa a taxa por bairro ou por distância do Delivery."
          marcado={propria}
          aoMudar={(v) => (setPropria(v), setOk(false))}
        />
        {propria && (
          <a
            href="#/delivery"
            className="w-fit text-sm text-zinc-600 underline underline-offset-4"
          >
            Configurar bairros e taxas no Delivery
          </a>
        )}
      </Cartao>
      <Cartao className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="font-semibold">Envio por região (tabela própria)</p>
            <p className="text-sm text-zinc-500">
              Você posta como quiser (Correios, transportadora) e coloca o
              código de rastreio no pedido. Faixa de CEP vale antes do estado.
            </p>
          </div>
          <Botao
            variante="secundario"
            onClick={() => (
              setTabela([
                ...tabela,
                { nome: "", ufs: [], valor: 0, prazo_dias: 5 },
              ]),
              setOk(false)
            )}
          >
            <Plus className="size-4" aria-hidden /> Região
          </Botao>
        </div>
        {tabela.map((r, i) => (
          <div
            key={i}
            className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-4"
          >
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
              <Campo
                rotulo="Nome"
                placeholder="Ex.: Goiânia e região"
                value={r.nome}
                onChange={(e) => setR(i, { nome: e.target.value })}
              />
              <CampoDinheiro
                rotulo="Valor"
                valor={r.valor}
                aoMudar={(v) => setR(i, { valor: v ?? 0 })}
              />
              <Campo
                rotulo="Prazo (dias úteis)"
                inputMode="numeric"
                value={String(r.prazo_dias)}
                onChange={(e) =>
                  setR(i, {
                    prazo_dias: Number(e.target.value.replace(/\D/g, "") || 0),
                  })
                }
              />
              <button
                type="button"
                onClick={() => (
                  setTabela(tabela.filter((_, j) => j !== i)),
                  setOk(false)
                )}
                className="grid size-11 place-items-center rounded-xl text-zinc-500 hover:bg-zinc-100"
                aria-label="Tirar região"
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo
                rotulo="CEP de"
                placeholder="74000-000"
                value={r.cep_de ?? ""}
                onChange={(e) => setR(i, { cep_de: e.target.value })}
              />
              <Campo
                rotulo="CEP até"
                placeholder="74999-999"
                value={r.cep_ate ?? ""}
                onChange={(e) => setR(i, { cep_ate: e.target.value })}
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {UFS.map((uf) => {
                const tem = (r.ufs ?? []).includes(uf);
                return (
                  <button
                    key={uf}
                    type="button"
                    onClick={() =>
                      setR(i, {
                        ufs: tem
                          ? (r.ufs ?? []).filter((x) => x !== uf)
                          : [...(r.ufs ?? []), uf],
                      })
                    }
                    className={cn(
                      "h-9 w-11 rounded-lg border text-xs font-semibold",
                      tem
                        ? "border-zinc-900 bg-zinc-900 text-white"
                        : "border-zinc-200 text-zinc-600",
                    )}
                  >
                    {uf}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </Cartao>
      <Cartao className="grid gap-4 sm:grid-cols-2">
        <CampoDinheiro
          rotulo="Frete grátis acima de"
          valor={gratis}
          aoMudar={(v) => (setGratis(v), setOk(false))}
          ajuda="Vazio = sem frete grátis."
        />
        <CampoDinheiro
          rotulo="Pedido mínimo"
          valor={minimo}
          aoMudar={(v) => (setMinimo(v), setOk(false))}
          ajuda="Vazio = sem mínimo."
        />
      </Cartao>
      {salvar.error && <Aviso>{msgErro(salvar.error)}</Aviso>}
      {ok && <Aviso tipo="ok">Entrega salva.</Aviso>}
      <Botao
        className="w-fit"
        carregando={salvar.isPending}
        onClick={() => salvar.mutate()}
      >
        Salvar entrega
      </Botao>
    </div>
  );
}

// ---------------- textos ----------------
function Textos({ p }: { p: Painel }) {
  const salvarPainel = useSalvar();
  const [sobre, setSobre] = useState(p.sobre ?? "");
  const [politica, setPolitica] = useState(p.politica_troca ?? "");
  const [whats, setWhats] = useState(p.whatsapp ?? "");
  const [ok, setOk] = useState(false);
  const salvar = useMutation({
    mutationFn: () =>
      api<Painel>("PUT", "/v1/loja-online", {
        sobre: sobre || null,
        politica_troca: politica || null,
        whatsapp: whats || null,
      }),
    onSuccess: (r) => (salvarPainel(r), setOk(true)),
  });
  const area = (
    rotulo: string,
    v: string,
    set: (s: string) => void,
    ajuda: string,
    linhas = 4,
  ) => (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-zinc-800">{rotulo}</span>
      <textarea
        value={v}
        onChange={(e) => (set(e.target.value), setOk(false))}
        rows={linhas}
        className="rounded-xl border border-zinc-200 bg-white px-3.5 py-3 text-[15px] focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
      />
      <span className="text-sm text-zinc-500">{ajuda}</span>
    </label>
  );
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <Cartao className="flex flex-col gap-5">
        <Campo
          rotulo="WhatsApp de atendimento"
          inputMode="tel"
          placeholder="(62) 99999-0000"
          value={whats}
          onChange={(e) => (setWhats(e.target.value), setOk(false))}
          ajuda="O botão “Fale com a loja” do site abre este WhatsApp."
        />
        {area(
          "Sobre a loja",
          sobre,
          setSobre,
          "Aparece na página inicial (seção “Sobre a loja”).",
        )}
        {area(
          "Trocas e devoluções",
          politica,
          setPolitica,
          "Já vem com o texto do direito de arrependimento (7 dias, CDC art. 49). Ajuste à sua regra de troca.",
          6,
        )}
      </Cartao>
      {salvar.error && <Aviso>{msgErro(salvar.error)}</Aviso>}
      {ok && <Aviso tipo="ok">Textos salvos.</Aviso>}
      <Botao
        className="w-fit"
        carregando={salvar.isPending}
        onClick={() => salvar.mutate()}
      >
        Salvar textos
      </Botao>
    </div>
  );
}

/**
 * Mensagens automáticas da loja (spec 99 §6.1): carrinho esquecido (1 h e 24 h), obrigado + comprar de novo (3 dias depois
 * de entregue) e reconquista (60 dias sem comprar). Saem pelo WhatsApp da loja; sem WhatsApp, por e-mail. 9h às 20h.
 */
function ReguasLoja() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["loja-reguas"], queryFn: () => api<{ carrinho: boolean; pos_compra: boolean; reconquista: boolean }>("GET", "/v1/loja-online/reguas") });
  const salvar = useMutation({ mutationFn: (r: { carrinho: boolean; pos_compra: boolean; reconquista: boolean }) => api("PUT", "/v1/loja-online/reguas", r), onSuccess: () => void qc.invalidateQueries({ queryKey: ["loja-reguas"] }) });
  if (!q.data) return null;
  const r = q.data;
  const itens = [
    ["carrinho", "Carrinho esquecido", "Avisa 1 hora e 24 horas depois quem pôs no carrinho e não comprou."],
    ["pos_compra", "Obrigado pela compra", "3 dias depois de entregue: agradece e convida a comprar de novo."],
    ["reconquista", "Sentimos sua falta", "Para quem não compra há 60 dias. Uma vez a cada 90 dias."],
  ] as const;
  return (
    <Cartao className="flex flex-col gap-3">
      <div>
        <p className="font-semibold text-zinc-900">Mensagens automáticas</p>
        <p className="text-sm text-zinc-500">Pelo WhatsApp da loja (ou e-mail), das 9h às 20h. Só para quem entrou com e-mail ou WhatsApp na loja.</p>
      </div>
      {itens.map(([k, nome, ajuda]) => (
        <label key={k} className="flex items-start justify-between gap-3 text-sm">
          <span>
            <span className="block font-medium text-zinc-900">{nome}</span>
            <span className="block text-zinc-500">{ajuda}</span>
          </span>
          <input type="checkbox" className="mt-1 size-5 shrink-0" checked={r[k]} disabled={salvar.isPending} onChange={(e) => salvar.mutate({ ...r, [k]: e.target.checked })} aria-label={nome} />
        </label>
      ))}
      {salvar.error && <Aviso>{salvar.error instanceof ErroApi ? salvar.error.message : "Não deu certo."}</Aviso>}
    </Cartao>
  );
}
