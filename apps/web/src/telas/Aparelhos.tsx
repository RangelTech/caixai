import { cameraDisponivel, LeitorCamera } from "../ui/LerCodigo";
import { noApp } from "../modoApp";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, ChefHat, Copy, CreditCard, Download, LayoutGrid, MessageCircle, Monitor, QrCode, Router, ScanBarcode, ShoppingCart, Smartphone, Tablet, Wifi } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../api";
import { useSessao } from "../app";
import { Titulo } from "../ui/base";
import { useContextoIa } from "../ia/contexto";

interface Downloads {
  versao: string | null;
  windows: string | null;
  mac: string | null;
  linux: string | null;
}

/** Endereço de uma tela do Gesthor nesta instalação (para abrir no celular ou no tablet). */
export function enderecoTela(caminho: string, origem = typeof window !== "undefined" ? window.location.origin + window.location.pathname : ""): string {
  return `${origem.replace(/\/$/, "")}/#${caminho}`;
}

/** Quais cartões o usuário vê: cada aparelho só aparece para quem tem a tela dele. */
export function aparelhosDoUsuario(telas: readonly string[]) {
  const tem = (t: string) => telas.includes(t);
  return {
    caixa: tem("pdv") || tem("terminais"),
    garcom: tem("mesas_comandas"),
    cozinha: tem("cozinha"),
    totem: tem("mesas_comandas"),
    qrMesas: tem("mesas_comandas"),
    vendedor: tem("pedidos"),
    delivery: tem("delivery"),
    canais: tem("canais"),
    maquininha: tem("config_pagamentos"),
  };
}

function Qr({ texto }: { texto: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let vivo = true;
    void QRCode.toString(texto, { type: "svg", margin: 1, width: 132 }).then((s) => vivo && setSvg(s));
    return () => {
      vivo = false;
    };
  }, [texto]);
  return <div role="img" aria-label="QR para abrir no celular" className="size-[132px] shrink-0" dangerouslySetInnerHTML={{ __html: svg }} />;
}

function Cartao({ icone, titulo, texto, children, qr }: { icone: ReactNode; titulo: string; texto: string; children?: ReactNode; qr?: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="flex flex-col gap-4 rounded-3xl border border-zinc-200 bg-white p-6 shadow-xs sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-700">{icone}</div>
          <h2 className="text-lg font-semibold">{titulo}</h2>
        </div>
        <p className="text-[15px] leading-relaxed text-zinc-600">{texto}</p>
        <div className="flex flex-wrap gap-2">
          {children}
          {qr && (
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(qr).then(() => (setCopiado(true), setTimeout(() => setCopiado(false), 2000)))}
              className="flex h-11 items-center gap-2 rounded-xl border border-zinc-200 px-4 text-sm font-medium active:bg-zinc-50"
            >
              <Copy className="size-4" aria-hidden /> {copiado ? "Link copiado" : "Copiar link"}
            </button>
          )}
        </div>
      </div>
      {qr && (
        <div className="flex flex-col items-center gap-1 self-center">
          <Qr texto={qr} />
          <span className="text-xs text-zinc-500">Aponte a câmera</span>
        </div>
      )}
    </div>
  );
}

const botao = "flex h-11 items-center gap-2 rounded-xl bg-zinc-900 px-4 text-sm font-semibold text-white active:scale-[.98]";

interface ServidorLoja {
  ligado: boolean;
  ativo_agora: boolean;
  porta: number;
  enderecos: string[];
}

/**
 * Servidor da loja (spec 97 B3): só aparece no Gesthor instalado. Ligado, os celulares do app e os outros
 * computadores continuam trabalhando pela rede da loja quando a internet cai, e a comanda sai na cozinha.
 */
function CartaoServidorLoja({ podeMexer }: { podeMexer: boolean }) {
  const qc = useQueryClient();
  const st = useQuery({ queryKey: ["servidor-loja"], queryFn: () => api<ServidorLoja>("GET", "/local/servidor-loja"), retry: false });
  const mudar = useMutation({
    mutationFn: (ligado: boolean) => api<{ ligado: boolean; reiniciar: boolean }>("POST", "/local/servidor-loja", { ligado }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["servidor-loja"] }),
  });
  if (!st.isSuccess) return null; // na nuvem (navegador) não existe
  const s = st.data;
  const pendente = s.ligado !== s.ativo_agora;
  return (
    <Cartao
      icone={<Router className="size-5" aria-hidden />}
      titulo="Servidor da loja"
      texto={
        s.ativo_agora
          ? "Este computador é o servidor da loja: os celulares do app e os outros computadores continuam trabalhando pela rede da loja quando a internet cai, e a comanda sai na cozinha. Deixe-o ligado no horário da loja."
          : "Ligue para os celulares do app e os outros computadores continuarem trabalhando pela rede da loja quando a internet cair. Use o computador que fica ligado o dia todo (normalmente o da cozinha ou o do caixa)."
      }
      {...(s.ativo_agora && s.enderecos[0] ? { qr: s.enderecos[0] } : {})}
    >
      {podeMexer && (
        <button type="button" className={botao} disabled={mudar.isPending} onClick={() => mudar.mutate(!s.ligado)}>
          <Router className="size-4" aria-hidden /> {s.ligado ? "Desligar servidor da loja" : "Ligar servidor da loja"}
        </button>
      )}
      {pendente && <span className="flex h-11 items-center rounded-xl bg-amber-50 px-4 text-sm text-amber-900">Feche e abra o Gesthor para valer. O Windows pode perguntar se libera a rede: escolha "Permitir".</span>}
      {s.ativo_agora && s.enderecos.length > 0 && <span className="flex h-11 items-center rounded-xl bg-zinc-100 px-4 text-sm text-zinc-700">{s.enderecos.join(" · ")}</span>}
    </Cartao>
  );
}

/**
 * Rede da loja (spec 97 prova 5): este aparelho (celular do app ou outro computador) usa o servidor da loja quando a
 * internet cai. Pareia lendo o QR do cartão "Servidor da loja" no computador da loja, com internet.
 */
function CartaoRedeLoja() {
  const qc = useQueryClient();
  const st = useQuery({ queryKey: ["rede-loja"], queryFn: () => api<{ url: string | null; usando_agora: boolean }>("GET", "/local/rede-loja"), retry: false, refetchInterval: 15_000 });
  const [lendo, setLendo] = useState(false);
  const [digitado, setDigitado] = useState("");
  const parear = useMutation({
    mutationFn: (url: string | null) => api<{ url: string | null }>("POST", "/local/rede-loja", { url }),
    onSuccess: () => (setDigitado(""), void qc.invalidateQueries({ queryKey: ["rede-loja"] })),
  });
  const souServidor = useQuery({ queryKey: ["servidor-loja"], queryFn: () => api<ServidorLoja>("GET", "/local/servidor-loja"), retry: false, enabled: !noApp });
  if (!st.isSuccess) return null; // só no app e no instalado
  if (souServidor.data?.ativo_agora) return null; // o próprio servidor da loja não pareia com ele mesmo
  const s = st.data;
  return (
    <Cartao
      icone={<Wifi className="size-5" aria-hidden />}
      titulo="Rede da loja"
      texto={
        s.url
          ? s.usando_agora
            ? "Sem internet agora: este aparelho está sincronizando com os outros pelo computador da loja. Tudo sobe para a nuvem quando a internet voltar."
            : "Pareado com o computador da loja. Se a internet cair, este aparelho continua falando com os outros pelo Wi-Fi da loja."
          : "Pareie com o computador da loja para continuar trabalhando junto com os outros aparelhos quando a internet cair. Com internet, abra Aparelhos no computador da loja e leia o QR do cartão Servidor da loja."
      }
    >
      {s.url && <span className="flex h-11 items-center rounded-xl bg-zinc-100 px-4 text-sm text-zinc-700">{s.url}</span>}
      {cameraDisponivel() && (
        <button type="button" className={botao} disabled={parear.isPending} onClick={() => setLendo(true)}>
          <ScanBarcode className="size-4" aria-hidden /> {s.url ? "Ler outro QR" : "Ler QR do computador da loja"}
        </button>
      )}
      {!cameraDisponivel() && !s.url && (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => (e.preventDefault(), digitado.trim() && parear.mutate(digitado.trim()))}>
          <input value={digitado} onChange={(e) => setDigitado(e.target.value)} placeholder="http://192.168.0.10:4517" aria-label="Endereço do servidor da loja" className="h-11 w-64 rounded-xl border border-zinc-200 px-4 text-[15px] focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100" />
          <button type="submit" className={botao} disabled={parear.isPending}>Parear</button>
        </form>
      )}
      {s.url && (
        <button type="button" className={botao} disabled={parear.isPending} onClick={() => parear.mutate(null)}>
          Desparear
        </button>
      )}
      {parear.isPending && <span className="flex h-11 items-center text-sm text-zinc-500">Conferindo com o computador da loja…</span>}
      {parear.error && <span className="flex min-h-11 items-center rounded-xl bg-red-50 px-4 text-sm text-red-800">{parear.error.message}</span>}
      {lendo && (
        <LeitorCamera
          titulo="Leia o QR do cartão Servidor da loja"
          aoFechar={() => setLendo(false)}
          aoLer={(url) => {
            setLendo(false);
            parear.mutate(url);
          }}
        />
      )}
    </Cartao>
  );
}

/** Central de aparelhos e downloads: onde o dono acha o instalador do caixa, o app do garçom, a tela da cozinha e o totem. */
export function Aparelhos() {
  const { eu } = useSessao();
  const d = useQuery({ queryKey: ["downloads"], queryFn: () => api<Downloads>("GET", "/v1/downloads") });
  const v = aparelhosDoUsuario(eu.telas);
  useContextoIa({ tela: "aparelhos", titulo: "Aparelhos e downloads", sugestoes: ["Como instalo o Gesthor no computador do caixa?", "Como o garçom usa o celular dele?", "Que tablet serve para a cozinha?"] });
  return (
    <>
      <Titulo titulo="Aparelhos e downloads" descricao="Tudo o que você instala ou abre em cada aparelho da loja, num lugar só." />
      <div className="flex flex-col gap-4">
        {!noApp && <CartaoServidorLoja podeMexer={eu.telas.includes("terminais")} />}
        <CartaoRedeLoja />
        {v.caixa && (
          <Cartao icone={<Monitor className="size-5" aria-hidden />} titulo="Computador do caixa" texto="O Gesthor instalado vende mesmo sem internet, imprime o cupom e fala com a balança. Instale e ative com o código que aparece em Computadores.">
            {d.data?.windows ? (
              <a href={d.data.windows} className={botao}>
                <Download className="size-4" aria-hidden /> Baixar para Windows{d.data.versao ? ` (${d.data.versao})` : ""}
              </a>
            ) : (
              <span className="flex h-11 items-center rounded-xl bg-zinc-100 px-4 text-sm text-zinc-600">O instalador aparece aqui assim que a versão for publicada.</span>
            )}
            {d.data?.mac && <a href={d.data.mac} className={botao}>Mac</a>}
            {d.data?.linux && <a href={d.data.linux} className={botao}>Linux</a>}
            <a href="#/terminais" className="flex h-11 items-center rounded-xl border border-zinc-200 px-4 text-sm font-medium active:bg-zinc-50">Ativar computador</a>
          </Cartao>
        )}
        {v.garcom && (
          <Cartao icone={<Smartphone className="size-5" aria-hidden />} titulo="Celular do garçom" texto="Abra no celular e entre com o usuário do garçom. Para virar um app: no Android, menu ⋮ > Instalar app; no iPhone, Compartilhar > Adicionar à Tela de Início." qr={enderecoTela("/mesas")}>
            <a href="#/mesas" className={botao}><LayoutGrid className="size-4" aria-hidden /> Abrir mesas</a>
          </Cartao>
        )}
        {v.cozinha && (
          <Cartao icone={<ChefHat className="size-5" aria-hidden />} titulo="Tablet ou TV da cozinha e do bar" texto="Deixe a tela de produção aberta num tablet ou numa TV com navegador. Cada setor filtra só o que é dele; o toque avança o pedido." qr={enderecoTela("/cozinha")}>
            <a href="#/cozinha" className={botao}><ChefHat className="size-4" aria-hidden /> Abrir produção</a>
          </Cartao>
        )}
        {v.totem && (
          <Cartao icone={<Tablet className="size-5" aria-hidden />} titulo="Totem de autoatendimento" texto="Num tablet grande ou tela de toque: abra o totem, entre com um usuário da loja e deixe em tela cheia (no Chrome, F11). O cliente pede, digita o nome, paga no Pix ou na maquininha (ou no caixa) e recebe a senha." qr={enderecoTela("/totem")}>
            <a href="#/totem" className={botao}><Tablet className="size-4" aria-hidden /> Abrir totem</a>
          </Cartao>
        )}
        {v.qrMesas && (
          <Cartao icone={<QrCode className="size-5" aria-hidden />} titulo="QR Code das mesas" texto="Crie as mesas, imprima a folha de QR e cole uma em cada mesa. O cliente pede pelo celular e o pedido cai direto na produção.">
            <a href="#/mesas" className={botao}><QrCode className="size-4" aria-hidden /> Criar e imprimir QRs</a>
          </Cartao>
        )}
        {v.vendedor && (
          <Cartao icone={<ShoppingCart className="size-5" aria-hidden />} titulo="Celular do vendedor" texto="Orçamentos e pedidos na rua, pelo celular. Funciona como app depois de instalado pelo navegador." qr={enderecoTela("/pedidos")}>
            <a href="#/pedidos" className={botao}><ShoppingCart className="size-4" aria-hidden /> Abrir pedidos</a>
          </Cartao>
        )}
        {v.delivery && (
          <Cartao icone={<Bike className="size-5" aria-hidden />} titulo="Delivery e entregadores" texto="Quadro de entregas num tablet do balcão: preparo, saída com o entregador e acerto do dia. O cliente acompanha o pedido por um link que você manda no WhatsApp." qr={enderecoTela("/delivery")}>
            <a href="#/delivery" className={botao}><Bike className="size-4" aria-hidden /> Abrir delivery</a>
          </Cartao>
        )}
        {v.canais && (
          <Cartao icone={<MessageCircle className="size-5" aria-hidden />} titulo="WhatsApp e Instagram" texto="Conecte o WhatsApp e o Instagram da loja lendo um QR. As conversas ficam no Gesthor e a IA responde preço, anota pedidos e consulta o crediário quando você ligar.">
            <a href="#/canais" className={botao}><MessageCircle className="size-4" aria-hidden /> Conectar canais</a>
          </Cartao>
        )}
        {v.maquininha && (
          <Cartao icone={<CreditCard className="size-5" aria-hidden />} titulo="Pix e maquininha Point" texto="Ligue a conta Mercado Pago da loja: Pix com QR na tela do caixa, do garçom e do totem, link de pagamento e a maquininha Point recebendo o valor direto do caixa.">
            <a href="#/pagamentos" className={botao}><CreditCard className="size-4" aria-hidden /> Configurar pagamentos</a>
          </Cartao>
        )}
      </div>
    </>
  );
}
