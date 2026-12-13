import { DialogoTef, useTefConfig } from "../ui/Tef";
import { alternarEscolha, faltando, gruposDe, textoLimite } from "../food/combo";
import { FORMAS, NOME_FORMA, formasCaixaPadrao, formasAceitas, formasLigadas, type FormasCaixa, type Forma } from "@caixai/core";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, BASE, ErroApi } from "../api";
import { Aviso, Botao, Campo, cn } from "../ui/base";
import { CampoDinheiro, lerQuantidade, reais } from "../ui/numeros";
import { CobrancaNaTela } from "../ui/Pix";
import { CartaoDigitado } from "../ui/Cartao";
import { comAdicionais } from "../food/sacola";
import type { ProdutoCaixa } from "./carrinho";
import { CobrarNaPoint } from "../ui/Maquininha";
import { formaParaMaquininha } from "../ui/Pix";

export function Modal({ titulo, aoFechar, children, largura = "md" }: { titulo: string; aoFechar: () => void; children: ReactNode; largura?: "md" | "lg" }) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        aoFechar();
      }
    };
    window.addEventListener("keydown", f, true);
    return () => window.removeEventListener("keydown", f, true);
  }, [aoFechar]);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
      <div className="absolute inset-0 bg-zinc-900/30 backdrop-blur-[2px]" onClick={aoFechar} aria-hidden />
      <section role="dialog" aria-modal="true" aria-label={titulo} className={cn("entrar relative max-h-[calc(100dvh-3rem)] w-full overflow-y-auto overscroll-contain rounded-3xl bg-white p-8 shadow-2xl", largura === "lg" ? "max-w-2xl" : "max-w-md")}>
        <h2 className="mb-6 text-xl font-semibold">{titulo}</h2>
        {children}
      </section>
    </div>,
    document.body,
  );
}

/** F2: busca por nome com setas e Enter. */
export function BuscaProduto({ aoEscolher, aoFechar }: { aoEscolher: (p: ProdutoCaixa) => void; aoFechar: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const r = useQuery({
    queryKey: ["pdv-busca", q],
    queryFn: () => api<ProdutoCaixa[]>("GET", `/v1/pdv/produtos?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length > 1,
  });
  const lista = r.data ?? [];
  return (
    <Modal titulo="Buscar produto" aoFechar={aoFechar} largura="lg">
      <input
        autoFocus
        value={q}
        onChange={(e) => (setQ(e.target.value), setSel(0))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(s + 1, lista.length - 1)));
          if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)));
          if (e.key === "Enter" && lista[sel]) aoEscolher(lista[sel]!);
        }}
        placeholder="Digite parte do nome"
        aria-label="Nome do produto"
        className="h-14 w-full rounded-2xl border border-zinc-200 px-4 text-lg focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
      />
      <div className="mt-4 flex max-h-[50vh] flex-col gap-1 overflow-y-auto">
        {lista.map((p, i) => (
          <button
            key={p.id}
            onClick={() => aoEscolher(p)}
            className={cn("flex items-center justify-between rounded-xl px-4 py-3 text-left transition-colors", i === sel ? "bg-zinc-900 text-white" : "hover:bg-zinc-50")}
          >
            <span className="flex min-w-0 items-center gap-3">
              {p.foto && (
                <span className="size-11 shrink-0 overflow-hidden rounded-lg bg-zinc-100">
                  <img src={`${BASE}${p.foto}`} alt="" loading="lazy" className="size-full object-cover" onError={(e) => (e.currentTarget.style.display = "none")} />
                </span>
              )}
              <span>
                {p.descricao}
                <span className={cn("ml-2 text-sm", i === sel ? "text-zinc-300" : "text-zinc-400")}>cód. {p.codigo}</span>
              </span>
            </span>
            <span className="font-semibold tabular-nums">
              {reais(p.preco)}
              {p.por_peso ? `/${p.unidade}` : ""}
            </span>
          </button>
        ))}
        {r.isSuccess && lista.length === 0 && <p className="px-4 py-3 text-zinc-500">Nada encontrado.</p>}
      </div>
    </Modal>
  );
}

/** Quantidade ou peso (F3, ou produto por peso sem balança). */
export function Quantidade({ titulo, porPeso, unidade, aoConfirmar, aoFechar }: { titulo: string; porPeso: boolean; unidade: string; aoConfirmar: (milesimos: number) => void; aoFechar: () => void }) {
  const [t, setT] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const balanca = useQuery({
    queryKey: ["balanca-caixa"],
    queryFn: () => api<{ balanca: string | null; pode_ler: boolean }>("GET", "/v1/balanca"),
    enabled: porPeso,
    retry: false,
    staleTime: 60_000,
  });
  const [lendo, setLendo] = useState(false);
  const leuSozinho = useRef(false);
  async function lerBalanca() {
    setLendo(true);
    setErro(null);
    try {
      const r = await api<{ peso: number | null; mensagem: string | null }>("GET", "/v1/balanca/peso");
      if (r.peso !== null) setT((r.peso / 1000).toFixed(3).replace(".", ","));
      else setErro(r.mensagem ?? "Leitura inválida.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "A balança não respondeu.");
    } finally {
      setLendo(false);
    }
  }
  useEffect(() => {
    // produto por peso com balança ligada: já lê ao abrir
    if (balanca.data?.pode_ler && !leuSozinho.current) {
      leuSozinho.current = true;
      void lerBalanca();
    }
  }, [balanca.data]);
  const confirmar = () => {
    const q = lerQuantidade(t);
    if (!q || q <= 0) return setErro("Quantidade inválida.");
    if (!porPeso && q % 1000 !== 0) return setErro("Este produto é vendido por unidade.");
    aoConfirmar(q);
  };
  return (
    <Modal titulo={titulo} aoFechar={aoFechar}>
      <div className="flex flex-col gap-4">
        <Campo
          rotulo={porPeso ? `Peso (${unidade})` : "Quantidade"}
          autoFocus
          inputMode="decimal"
          placeholder={porPeso ? "0,350" : "2"}
          value={t}
          onChange={(e) => setT(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && confirmar()}
          erro={erro ?? undefined}
        />
        {balanca.data?.pode_ler && (
          <Botao variante="secundario" tamanho="lg" carregando={lendo} onClick={() => void lerBalanca()}>
            Ler de novo na balança ({balanca.data.balanca})
          </Botao>
        )}
        <Botao tamanho="lg" onClick={confirmar}>
          Confirmar (Enter)
        </Botao>
      </div>
    </Modal>
  );
}

/** F6: desconto em reais ou em %. */
export function Desconto({ subtotal, atual, aoConfirmar, aoFechar }: { subtotal: number; atual: number; aoConfirmar: (centavos: number) => void; aoFechar: () => void }) {
  const [modo, setModo] = useState<"valor" | "percentual">("valor");
  const [valor, setValor] = useState<number | null>(atual || null);
  const [pct, setPct] = useState("");
  const calculado = modo === "valor" ? (valor ?? 0) : Math.round((subtotal * Number((pct || "0").replace(",", "."))) / 100);
  const invalido = calculado < 0 || calculado > subtotal || Number.isNaN(calculado);
  return (
    <Modal titulo="Desconto na venda" aoFechar={aoFechar}>
      <div className="flex flex-col gap-4">
        <div className="flex gap-1 rounded-xl bg-zinc-100 p-1">
          {(["valor", "percentual"] as const).map((m) => (
            <button key={m} onClick={() => setModo(m)} className={cn("flex-1 rounded-lg px-4 py-2 text-sm font-medium transition-all", modo === m ? "bg-white shadow-sm" : "text-zinc-600")}>
              {m === "valor" ? "Em reais" : "Em %"}
            </button>
          ))}
        </div>
        {modo === "valor" ? (
          <CampoDinheiro rotulo="Valor do desconto" autoFocus valor={valor} aoMudar={setValor} />
        ) : (
          <Campo rotulo="Percentual" autoFocus inputMode="decimal" placeholder="10" value={pct} onChange={(e) => setPct(e.target.value)} ajuda={`= ${reais(calculado)}`} />
        )}
        <p className="text-sm text-zinc-500">Acima de 10% o sistema pede a autorização de um gerente ao finalizar.</p>
        <Botao tamanho="lg" disabled={invalido} onClick={() => aoConfirmar(calculado)}>
          Aplicar
        </Botao>
      </div>
    </Modal>
  );
}

interface ClienteCaixa {
  id: string;
  nome: string;
  documento: string | null;
  limite_credito: number;
  bloqueado: boolean;
  disponivel: number;
}

/** F4: cliente da venda (crediário, CPF na nota). */
export function EscolherCliente({ aoEscolher, aoFechar }: { aoEscolher: (c: ClienteCaixa | null) => void; aoFechar: () => void }) {
  const [q, setQ] = useState("");
  const r = useQuery({
    queryKey: ["pdv-clientes", q],
    queryFn: () => api<ClienteCaixa[]>("GET", `/v1/pdv/clientes?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length > 1,
  });
  return (
    <Modal titulo="Cliente" aoFechar={aoFechar} largura="lg">
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Nome, CPF ou telefone"
        aria-label="Buscar cliente"
        className="h-14 w-full rounded-2xl border border-zinc-200 px-4 text-lg focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
      />
      <div className="mt-4 flex max-h-[50vh] flex-col gap-1 overflow-y-auto">
        {(r.data ?? []).map((c) => (
          <button key={c.id} onClick={() => aoEscolher(c)} className="flex items-center justify-between rounded-xl px-4 py-3 text-left hover:bg-zinc-50">
            <span>{c.nome}</span>
            <span className="text-sm text-zinc-500">{c.bloqueado ? "bloqueado" : c.limite_credito > 0 ? `crédito disponível ${reais(c.disponivel)}` : "sem crediário"}</span>
          </button>
        ))}
      </div>
      <Botao variante="fantasma" className="mt-4" onClick={() => aoEscolher(null)}>
        Venda sem cliente
      </Botao>
    </Modal>
  );
}

/** PIN de quem autoriza (desconto alto, sangria). */
export function PinAutorizacao({ motivo, aoConfirmar, aoFechar, erro }: { motivo: string; aoConfirmar: (a: { usuario_id: string; pin: string }) => void; aoFechar: () => void; erro?: string | null }) {
  const r = useQuery({
    queryKey: ["autorizadores"],
    queryFn: () => api<{ id: string; nome: string }[]>("GET", "/v1/pdv/autorizadores"),
  });
  const [quem, setQuem] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  useEffect(() => {
    if (!quem && r.data?.length === 1) setQuem(r.data[0]!.id);
  }, [r.data, quem]);
  return (
    <Modal titulo="Autorização" aoFechar={aoFechar}>
      <p className="mb-4 text-zinc-600">{motivo}</p>
      {r.data?.length === 0 && <Aviso>Ninguém com PIN pode autorizar. O dono define o PIN em "Meu PIN".</Aviso>}
      <div className="mb-4 flex flex-wrap gap-2">
        {(r.data ?? []).map((u) => (
          <button key={u.id} onClick={() => setQuem(u.id)} className={cn("rounded-full border px-4 py-2 text-sm", quem === u.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200")}>
            {u.nome}
          </button>
        ))}
      </div>
      <Campo
        rotulo="PIN"
        type="password"
        inputMode="numeric"
        autoFocus
        maxLength={8}
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
        onKeyDown={(e) => e.key === "Enter" && quem && pin.length >= 4 && aoConfirmar({ usuario_id: quem, pin })}
        erro={erro ?? undefined}
      />
      <Botao tamanho="lg" className="mt-4 w-full" disabled={!quem || pin.length < 4} onClick={() => quem && aoConfirmar({ usuario_id: quem, pin })}>
        Autorizar
      </Botao>
    </Modal>
  );
}

const CURTO: Record<Forma, string> = {
  dinheiro: "Dinheiro",
  pix: "Pix",
  cartao_debito: "Débito",
  cartao_credito: "Crédito",
  crediario: "Crediário",
  boleto: "Boleto",
  outro: "Outro",
  vale_refeicao: "Vale-refeição",
  vale_alimentacao: "Vale-alim.",
  cheque: "Cheque",
  vale_troca: "Vale-troca",
};

export interface ResultadoPagamento {
  pagamentos: { forma: Forma; valor: number; detalhe?: string }[];
  /** Transações do TEF aprovadas nesta cobrança: o PDV confirma depois de gravar a venda (ou desfaz se ela falhar). */
  tef?: string[];
  crediario?: { parcelas: number; primeiro_vencimento: string };
}

const daquiA = (dias: number) => {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
};

/** F10: pagamento com uma ou várias formas; troco só do dinheiro. */
export function Pagamento({
  total,
  cliente,
  formaInicial,
  aoConfirmar,
  aoFechar,
  enviando,
  erro,
  formasCaixa,
}: {
  total: number;
  cliente: { nome: string; disponivel: number; bloqueado: boolean } | null;
  formaInicial: Forma;
  /** Formas deste caixa (spec 73): só as ligadas aparecem, na ordem do dono; atalhos 1..9. */
  formasCaixa?: FormasCaixa | null;
  aoConfirmar: (r: ResultadoPagamento) => void;
  aoFechar: () => void;
  enviando: boolean;
  erro: string | null;
}) {
  const cfg = formasCaixa ?? formasCaixaPadrao();
  const botoes = formasAceitas(cfg);
  const [pags, setPags] = useState<{ forma: Forma; valor: number; tef?: string; detalhe?: string }[]>([]);
  // vale-troca (spec 99 §8): o código impresso na troca; o saldo vem da nuvem/servidor da loja
  const [codigoVale, setCodigoVale] = useState("");
  const [conferindoVale, setConferindoVale] = useState(false);
  const tefCfg = useTefConfig();
  const temTef = !!tefCfg.data?.config?.ativo;
  const [noPinpad, setNoPinpad] = useState<{ valor: number; forma: Forma } | null>(null);
  const [parcelasTef, setParcelasTef] = useState(1);
  const [forma, setForma] = useState<Forma>(botoes.includes(formaInicial) ? formaInicial : (botoes[0] ?? "dinheiro"));
  const pago = pags.reduce((a, p) => a + p.valor, 0);
  const falta = Math.max(total - pago, 0);
  const [valor, setValor] = useState<number | null>(total);
  const [parcelas, setParcelas] = useState(1);
  const [vencimento, setVencimento] = useState(daquiA(30));
  const [aviso, setAviso] = useState<string | null>(null);
  const semDinheiro = pags.filter((p) => p.forma !== "dinheiro").reduce((a, p) => a + p.valor, 0);
  const troco = Math.max(pago - total, 0);
  const temCrediario = pags.some((p) => p.forma === "crediario");
  const refValor = useRef<HTMLDivElement>(null);
  const [pixNaTela, setPixNaTela] = useState<number | null>(null);
  const [naPoint, setNaPoint] = useState<{ valor: number; forma: Forma } | null>(null);
  const [digitado, setDigitado] = useState<number | null>(null);
  const pagStatus = useQuery({ queryKey: ["pagamentos-status"], queryFn: () => api<{ modo: string; point: boolean; cartao: { public_key: string } | null; pix_caixa?: string | null }>("GET", "/v1/pagamentos/status"), staleTime: 60_000, retry: false });
  const ehCartao = forma === "cartao_debito" || forma === "cartao_credito";
  // maquininha separada: o caixa só registra (nada de Point nem cartão digitado)
  const cartaoIntegrado = cfg.cartao === "point";
  // Pix com QR na tela: banco, Mercado Pago ou chave (tela do Pix); "só registrar" esconde
  const pixQr = cfg.pix === "configurado" && (!!pagStatus.data?.pix_caixa || pagStatus.data?.modo === "mercadopago");

  useEffect(() => {
    setValor(falta || null);
  }, [falta]);
  useEffect(() => {
    refValor.current?.querySelector("input")?.focus();
  }, [forma, pags.length]);

  async function lancarVale() {
    const cod = codigoVale.trim().toUpperCase();
    if (!cod) return setAviso("Digite o código do vale-troca.");
    if (pags.some((p) => p.forma === "vale_troca" && p.detalhe === cod)) return setAviso("Esse vale já entrou nesta venda.");
    setConferindoVale(true);
    try {
      const vale = await api<{ saldo: number; valido_ate: number }>("GET", `/v1/vales/${encodeURIComponent(cod)}`);
      if (vale.saldo <= 0) return setAviso("Esse vale não tem mais saldo.");
      const v = Math.min(valor ?? falta, vale.saldo, falta);
      if (v <= 0) return;
      setPags([...pags, { forma: "vale_troca", valor: v, detalhe: cod }]);
      setCodigoVale("");
      if (vale.saldo > v) setAviso(`Usado ${reais(v)} do vale. Sobra ${reais(vale.saldo - v)} no mesmo código.`);
    } catch (e) {
      setAviso(e instanceof ErroApi ? e.message : "Não deu para conferir o vale agora.");
    } finally {
      setConferindoVale(false);
    }
  }

  function lancar() {
    setAviso(null);
    if (forma === "vale_troca") return void lancarVale();
    const v = valor ?? 0;
    if (v <= 0) return;
    if (forma !== "dinheiro" && semDinheiro + v > total) return setAviso(`${NOME_FORMA[forma]} não pode passar do que falta (${reais(falta)}).`);
    if (forma === "crediario") {
      if (!cliente) return setAviso("Consumidor final não compra no crediário: identifique o cliente (F4).");
      if (cliente.bloqueado) return setAviso("Cliente bloqueado para o crediário.");
      if (cliente.disponivel <= 0) return setAviso("Este cliente não tem limite de crediário livre. O limite fica no cadastro do cliente.");
      if (v > cliente.disponivel) return setAviso(`Limite disponível: ${reais(cliente.disponivel)}.`);
    }
    setPags([...pags, { forma, valor: v }]);
  }

  const tefDe = (ps: typeof pags) => ps.flatMap((p) => (p.tef ? [p.tef] : []));
  function finalizar() {
    if (pago < total) return setAviso(`Falta receber ${reais(falta)}.`);
    aoConfirmar({
      pagamentos: pags.map(({ forma, valor, detalhe }) => ({ forma, valor, ...(detalhe ? { detalhe } : {}) })),
      ...(tefDe(pags).length ? { tef: tefDe(pags) } : {}),
      ...(temCrediario ? { crediario: { parcelas, primeiro_vencimento: vencimento } } : {}),
    });
  }

  function abrirPix() {
    setAviso(null);
    const v = valor ?? 0;
    if (v <= 0) return;
    if (semDinheiro + v > total) return setAviso(`Pix não pode passar do que falta (${reais(falta)}).`);
    setPixNaTela(v);
  }

  if (noPinpad)
    return (
      <DialogoTef
        pedido={{ operacao: "venda", valor: noPinpad.valor, forma: noPinpad.forma === "cartao_debito" ? "debito" : noPinpad.forma === "pix" ? "pix" : noPinpad.forma === "cartao_credito" ? "credito" : "qualquer", parcelas: noPinpad.forma === "cartao_credito" ? parcelasTef : 1 }}
        aoFechar={() => setNoPinpad(null)}
        aoAprovada={(t) => {
          const f: Forma = t.forma === "debito" ? "cartao_debito" : t.forma === "pix" ? "pix" : "cartao_credito";
          const novos = [...pags, { forma: f, valor: noPinpad.valor, tef: t.id }];
          setPags(novos);
          setNoPinpad(null);
          if (novos.reduce((x, p) => x + p.valor, 0) >= total) aoConfirmar({ pagamentos: novos.map(({ forma, valor }) => ({ forma, valor })), tef: tefDe(novos), ...(novos.some((p) => p.forma === "crediario") ? { crediario: { parcelas, primeiro_vencimento: vencimento } } : {}) });
        }}
      />
    );

  if (digitado !== null && pagStatus.data?.cartao)
    return (
      <Modal titulo="Cartão" aoFechar={() => setDigitado(null)}>
        <CartaoDigitado
          publicKey={pagStatus.data.cartao.public_key}
          pedido={{ valor: digitado, descricao: "Venda no caixa", origem_tipo: "venda" }}
          aoVoltar={() => setDigitado(null)}
          aoPago={(f) => {
            const novos = [...pags, { forma: (f === "cartao_debito" ? "cartao_debito" : "cartao_credito") as Forma, valor: digitado }];
            setPags(novos);
            setDigitado(null);
            if (novos.reduce((x, p) => x + p.valor, 0) >= total) aoConfirmar({ pagamentos: novos, ...(novos.some((p) => p.forma === "crediario") ? { crediario: { parcelas, primeiro_vencimento: vencimento } } : {}) });
          }}
        />
      </Modal>
    );

  if (naPoint)
    return (
      <Modal titulo="Maquininha" aoFechar={() => setNaPoint(null)}>
        <CobrarNaPoint
          pedido={{ valor: naPoint.valor, descricao: "Venda no caixa", origem_tipo: "venda", ...(formaParaMaquininha(naPoint.forma) ? { forma_cartao: formaParaMaquininha(naPoint.forma)! } : {}) }}
          aoVoltar={() => setNaPoint(null)}
          aoPago={() => {
            const novos = [...pags, { forma: naPoint.forma, valor: naPoint.valor }];
            setPags(novos);
            setNaPoint(null);
            if (novos.reduce((x, p) => x + p.valor, 0) >= total) aoConfirmar({ pagamentos: novos, ...(novos.some((p) => p.forma === "crediario") ? { crediario: { parcelas, primeiro_vencimento: vencimento } } : {}) });
          }}
        />
      </Modal>
    );

  if (pixNaTela !== null)
    return (
      <Modal titulo="Pix na tela" aoFechar={() => setPixNaTela(null)}>
        <CobrancaNaTela
          pedido={{
            tipo: "pix",
            valor: pixNaTela,
            descricao: "Venda no caixa",
            origem_tipo: "venda",
          }}
          aoVoltar={() => setPixNaTela(null)}
          aoPago={() => {
            const novos = [...pags, { forma: "pix" as const, valor: pixNaTela }];
            setPags(novos);
            setPixNaTela(null);
            // caiu tudo o que faltava: conclui a venda sozinho
            if (novos.reduce((x, p) => x + p.valor, 0) >= total)
              aoConfirmar({
                pagamentos: novos,
                ...(novos.some((p) => p.forma === "crediario") ? { crediario: { parcelas, primeiro_vencimento: vencimento } } : {}),
              });
          }}
        />
      </Modal>
    );

  return (
    <Modal titulo="Pagamento" aoFechar={aoFechar} largura="lg">
      <div
        className="grid gap-8 md:grid-cols-[1fr_240px]"
        onKeyDown={(e) => {
          const n = Number(e.key);
          const f = Number.isInteger(n) && n >= 1 ? botoes[n - 1] : undefined;
          if (f && (e.target as HTMLElement).tagName !== "INPUT") (e.preventDefault(), setForma(f));
        }}
      >
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {botoes.map((f, i) => (
              <button
                key={f}
                onClick={() => setForma(f)}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-2xl border px-2 py-3 text-sm transition-all",
                  forma === f ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:border-zinc-300",
                )}
              >
                <span className={cn("text-xs", forma === f ? "text-zinc-300" : "text-zinc-400")}>{i + 1}</span>
                {CURTO[f]}
              </button>
            ))}
          </div>
          <div ref={refValor} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), pago >= total ? finalizar() : lancar())}>
            {forma === "vale_troca" && (
              <div className="mb-3">
                <Campo rotulo="Código do vale-troca" autoFocus placeholder="Ex.: VT7K2M9Q" value={codigoVale} onChange={(e) => setCodigoVale(e.target.value.toUpperCase())} disabled={conferindoVale} />
              </div>
            )}
            <CampoDinheiro
              rotulo={`Valor em ${NOME_FORMA[forma].toLowerCase()}`}
              valor={valor}
              aoMudar={setValor}
              ajuda={forma === "dinheiro" ? "Digite o valor que o cliente entregou." : undefined}
            />
          </div>
          {(ehCartao || forma === "pix") && temTef && pago < total && (
            <div className="flex flex-col gap-2">
              {forma === "cartao_credito" && (tefCfg.data?.config?.parcelas_max ?? 1) > 1 && (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-medium">Parcelas no cartão</span>
                  <select aria-label="Parcelas no cartão" className="h-11 rounded-xl border border-zinc-200 px-3" value={parcelasTef} onChange={(e) => setParcelasTef(Number(e.target.value))}>
                    {Array.from({ length: tefCfg.data?.config?.parcelas_max ?? 1 }, (_, i) => (
                      <option key={i + 1} value={i + 1}>
                        {i + 1 === 1 ? "À vista" : `${i + 1}x`}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <Botao
                tamanho="lg"
                onClick={() => {
                  const v = valor ?? 0;
                  if (v <= 0) return;
                  if (semDinheiro + v > total) return setAviso(`Cartão não pode passar do que falta (${reais(falta)}).`);
                  setAviso(null);
                  setNoPinpad({ valor: v, forma });
                }}
              >
                Passar no pinpad
              </Botao>
            </div>
          )}
          {ehCartao && cartaoIntegrado && pago < total && pagStatus.data?.point && (
            <Botao
              variante="secundario"
              tamanho="lg"
              onClick={() => {
                const v = valor ?? 0;
                if (v <= 0) return;
                if (semDinheiro + v > total) return setAviso(`Cartão não pode passar do que falta (${reais(falta)}).`);
                setNaPoint({ valor: v, forma });
              }}
            >
              Cobrar na maquininha
            </Botao>
          )}
          {ehCartao && cartaoIntegrado && pago < total && pagStatus.data?.cartao && (
            <Botao
              variante="secundario"
              tamanho="lg"
              onClick={() => {
                const v = valor ?? 0;
                if (v <= 0) return;
                if (semDinheiro + v > total) return setAviso(`Cartão não pode passar do que falta (${reais(falta)}).`);
                setDigitado(v);
              }}
            >
              Digitar o cartão
            </Botao>
          )}
          {/* sem conta Mercado Pago conectada, Pix só registra (a loja cobra na maquininha dela) */}
          {forma === "pix" && pago < total && pixQr && (
            <Botao variante="secundario" tamanho="lg" onClick={abrirPix}>
              Mostrar QR do Pix na tela
            </Botao>
          )}
          {temCrediario && (
            <div className="grid grid-cols-2 gap-4">
              <Campo rotulo="Parcelas" type="number" min={1} max={12} value={parcelas} onChange={(e) => setParcelas(Math.min(12, Math.max(1, Number(e.target.value) || 1)))} />
              <Campo rotulo="1º vencimento" type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} />
            </div>
          )}
          <div className="flex flex-col gap-2">
            {pags.map((p, i) => (
              <div key={i} className="flex items-center justify-between rounded-xl bg-zinc-50 px-4 py-2 text-sm">
                <span>{NOME_FORMA[p.forma]}</span>
                <span className="flex items-center gap-3 tabular-nums">
                  {reais(p.valor)}
                  <button
                    className="text-zinc-400 hover:text-zinc-900"
                    aria-label="Tirar pagamento"
                    onClick={() => {
                      // pagamento já aprovado no pinpad: tirar = desfazer no TEF
                      if (p.tef) void api("POST", `/v1/tef/transacoes/${p.tef}/desfazer`, { motivo: "operador" }).catch(() => undefined);
                      setPags(pags.filter((_, n) => n !== i));
                    }}
                  >
                    ×
                  </button>
                </span>
              </div>
            ))}
          </div>
          {(aviso || erro) && <Aviso>{aviso ?? erro}</Aviso>}
        </div>
        <div className="flex flex-col gap-4 rounded-2xl bg-zinc-50 p-6">
          <Linha rotulo="Total" valor={total} forte />
          <Linha rotulo="Recebido" valor={pago} />
          {falta > 0 ? <Linha rotulo="Falta" valor={falta} destaque="alerta" /> : <Linha rotulo="Troco" valor={troco} destaque="ok" forte />}
          <div className="mt-auto flex flex-col gap-2">
            {pago < total ? (
              <Botao tamanho="lg" onClick={lancar}>
                Lançar (Enter)
              </Botao>
            ) : (
              <Botao tamanho="lg" carregando={enviando} onClick={finalizar}>
                Concluir (Enter)
              </Botao>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function Linha({ rotulo, valor, forte, destaque }: { rotulo: string; valor: number; forte?: boolean; destaque?: "ok" | "alerta" }) {
  return (
    <div className="flex items-baseline justify-between">
      <span className="text-sm text-zinc-500">{rotulo}</span>
      <span className={cn("tabular-nums", forte ? "text-2xl font-bold" : "text-lg font-semibold", destaque === "ok" && "text-emerald-700", destaque === "alerta" && "text-amber-700")}>
        {reais(valor)}
      </span>
    </div>
  );
}

/** Fechamento cego: digita o que contou; só depois vê o esperado. */
export function FecharCaixa({ aoFechar, aoFechado, formasCaixa }: { aoFechar: () => void; aoFechado: () => void; formasCaixa?: FormasCaixa | null }) {
  // conta só o que este caixa recebe (o crediário não entra na gaveta); dinheiro sempre, por causa do troco
  const ligadas = formasLigadas(formasCaixa ?? formasCaixaPadrao()).filter((f) => f !== "crediario");
  const formas: Forma[] = ligadas.includes("dinheiro") ? ligadas : ["dinheiro", ...ligadas];
  const [impresso, setImpresso] = useState<string | null>(null);
  const [dec, setDec] = useState<Record<string, number | null>>({});
  const [res, setRes] = useState<null | {
    id: string;
    esperado: Record<string, number>;
    diferencas: Record<string, number>;
    diferenca: number;
    vendas: number;
  }>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  async function enviar() {
    setEnviando(true);
    setErro(null);
    try {
      const declarado = Object.fromEntries(Object.entries(dec).filter(([, v]) => v !== null && v !== undefined));
      setRes(await api("POST", "/v1/caixa/fechar", { declarado }));
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível fechar.");
    } finally {
      setEnviando(false);
    }
  }
  if (res) {
    return (
      <Modal titulo="Caixa fechado" aoFechar={aoFechado}>
        <p className="mb-4 text-zinc-600">{res.vendas} vendas neste caixa.</p>
        <div className="flex flex-col gap-2">
          {Object.entries(res.esperado).map(([f, v]) => (
            <div key={f} className="flex justify-between text-sm">
              <span>{NOME_FORMA[f as Forma]}</span>
              <span className="tabular-nums">
                esperado {reais(v)}
                {res.diferencas[f] ? (
                  <span className={cn("ml-2 font-semibold", (res.diferencas[f] ?? 0) < 0 ? "text-red-700" : "text-emerald-700")}>
                    ({(res.diferencas[f] ?? 0) > 0 ? "+" : ""}
                    {reais(res.diferencas[f])})
                  </span>
                ) : null}
              </span>
            </div>
          ))}
        </div>
        <div className={cn("mt-6 rounded-2xl p-4 text-center font-semibold", res.diferenca === 0 ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800")}>
          {res.diferenca === 0 ? "Caixa conferido, sem diferença." : `Diferença total: ${reais(res.diferenca)}`}
        </div>
        {impresso && <p className="mt-4 text-center text-sm text-zinc-500">{impresso}</p>}
        <div className="mt-6 flex gap-2">
          <Botao
            tamanho="lg"
            variante="secundario"
            className="flex-1"
            onClick={async () => {
              try {
                await api("POST", `/v1/impressao/caixa/${res.id}`);
                setImpresso("Comprovante do fechamento impresso.");
              } catch (e) {
                setImpresso(e instanceof Error ? e.message : "Não foi possível imprimir.");
              }
            }}
          >
            Imprimir comprovante
          </Botao>
          <Botao tamanho="lg" className="flex-1" onClick={aoFechado}>
            Pronto
          </Botao>
        </div>
      </Modal>
    );
  }
  return (
    <Modal titulo="Fechar o caixa" aoFechar={aoFechar}>
      <p className="mb-4 text-sm text-zinc-500">Conte a gaveta e os comprovantes e digite os valores. O sistema só mostra o esperado depois.</p>
      <div className="flex flex-col gap-4">
        {formas.map((f) => (
          <CampoDinheiro key={f} rotulo={NOME_FORMA[f]} valor={dec[f] ?? null} aoMudar={(v) => setDec({ ...dec, [f]: v })} />
        ))}
        {erro && <Aviso>{erro}</Aviso>}
        <Botao tamanho="lg" carregando={enviando} onClick={() => void enviar()}>
          Fechar caixa
        </Botao>
      </div>
    </Modal>
  );
}

/** Adicionais no caixa, pelo teclado: o número marca (no grupo do combo troca a opção), Enter confirma, Esc volta. */
export function AdicionaisCaixa({ produto, aoConfirmar, aoFechar }: { produto: ProdutoCaixa; aoConfirmar: (extras: string[]) => void; aoFechar: () => void }) {
  const todos = produto.adicionais ?? [];
  const [sel, setSel] = useState<string[]>([]);
  const faltam = faltando(todos, sel);
  const limites = new Map(gruposDe(todos).map((g) => [g.nome, textoLimite(g.limite)]));
  const final = comAdicionais(produto, sel);
  const alternar = (id: string) => setSel(alternarEscolha(todos, sel, id));
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (n >= 1 && n <= todos.length) {
        e.preventDefault();
        alternar(todos[n - 1]!.id);
      } else if (e.key === "Enter" && !faltam.length) {
        e.preventDefault();
        aoConfirmar(sel);
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  });
  return (
    <Modal titulo={produto.descricao} aoFechar={aoFechar}>
      <div className="flex flex-col gap-2">
        {todos.map((a, i) => (
          <button key={a.id} type="button" onClick={() => alternar(a.id)} className={cn("flex items-center justify-between rounded-xl border px-4 py-3 text-left", sel.includes(a.id) ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200")}>
            <span>
              <span className={cn("mr-3 text-xs", sel.includes(a.id) ? "text-zinc-300" : "text-zinc-400")}>{i + 1}</span>
              {a.nome}
              {a.grupo && <span className={cn("ml-2 text-xs", sel.includes(a.id) ? "text-zinc-300" : "text-zinc-500")}>{a.grupo} · {limites.get(a.grupo)}</span>}
            </span>
            <span className="tabular-nums">{a.preco ? `+ ${reais(a.preco)}` : "incluso"}</span>
          </button>
        ))}
        <Botao tamanho="lg" className="mt-2" disabled={faltam.length > 0} onClick={() => aoConfirmar(sel)}>
          {faltam.length ? `Escolha ${faltam[0]}` : `Lançar ${reais(final.preco)} (Enter)`}
        </Botao>
      </div>
    </Modal>
  );
}
