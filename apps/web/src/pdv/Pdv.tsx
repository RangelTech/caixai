import { TefPendentes } from "../ui/Tef";
import { BotaoCamera } from "../ui/LerCodigo";
import { formasLigadas, uuidv7, type Forma, type FormasCaixa } from "@caixai/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Barcode, CheckCircle2, Lock, Share2, User } from "lucide-react";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api, baixarGet, ErroApi, type StatusLocal } from "../api";
import { compartilharArquivo } from "../ui/compartilhar";
import { useSessao } from "../app";
import { IndicadorSync } from "../telas/Layout";
import { Aviso, Botao, cn } from "../ui/base";
import { CampoDinheiro, qtd, reais } from "../ui/numeros";
import { ReceberDoCliente } from "../telas/Receber";
import { carrinhoVazio, corpoVenda, lerEntrada, precoDoItem, reduzir, totais, type Carrinho, type ProdutoCaixa } from "./carrinho";
import { AdicionaisCaixa, BuscaProduto, Desconto, EscolherCliente, FecharCaixa, Modal, Pagamento, PinAutorizacao, Quantidade, type ResultadoPagamento } from "./modais";
import { comAdicionais } from "../food/sacola";
import { ReceitaModal, type ReceitaCaixa } from "./receita";
import { CaixaPausado, MovimentoCaixa, pausaGravada, pausar, TrocarOperador, useTemPin } from "./operadores";
import { ConferirPix } from "../ui/ConferirPix";

/** Rascunho do carrinho por empresa: no mesmo navegador, outra empresa (ou outra conta) não herda a venda em andamento. */
const chaveCarrinho = (empresa: string) => `caixai.pdv.carrinho:${empresa}`;

function carregarCarrinho(empresa: string): Carrinho {
  try {
    localStorage.removeItem("caixai.pdv.carrinho"); // chave antiga, sem a empresa
    const c = JSON.parse(localStorage.getItem(chaveCarrinho(empresa)) ?? "null") as Carrinho | null;
    if (c?.id && Array.isArray(c.itens)) return c;
  } catch {
    /* sem armazenamento */
  }
  return carrinhoVazio(uuidv7());
}

interface CaixaAtual {
  sessao: { id: string; vendas: number } | null;
  /** O que sai sozinho ao finalizar (Empresa e lojas > Caixa); nada marcado = o operador escolhe. */
  documentos?: { nfce_auto: boolean; comprovante_auto: boolean };
  /** Formas de pagamento deste caixa (spec 73). */
  formas?: FormasCaixa;
}
type Documento = "fiscal" | "comprovante" | "termo";
interface VendaFeita {
  id: string;
  numero: number;
  total: number;
  troco: number;
  /** Venda no crediário: o termo para o cliente assinar sai sempre. */
  crediario?: boolean;
  itens: { descricao: string; quantidade: number; total: number; unidade: string }[];
}

type Janela =
  | { tipo: "adicionais"; produto: ProdutoCaixa; quantidade: number }
  | null
  | { tipo: "busca" }
  | { tipo: "quantidade" }
  | { tipo: "peso"; produto: ProdutoCaixa }
  | { tipo: "desconto" }
  | { tipo: "cliente" }
  | { tipo: "pagamento"; forma: Forma }
  | { tipo: "pin"; pagamento: ResultadoPagamento; erro: string | null }
  | { tipo: "receita"; pagamento: ResultadoPagamento | null; produtoId: string; produto: string; erro: string | null; receitas: ReceitaCaixa[] }
  | { tipo: "puxar" }
  | { tipo: "prevenda_ok"; numero: number; total: number }
  | { tipo: "fechar" }
  | { tipo: "operador" }
  | { tipo: "sangria" }
  | { tipo: "suprimento" }
  | { tipo: "consulta"; produto: ProdutoCaixa }
  | { tipo: "receber" }
  | { tipo: "receber_de"; cliente: { cliente_id: string; nome: string } };

const ATALHOS = [
  ["F2", "Buscar"],
  ["F3", "Quantidade"],
  ["F4", "Cliente"],
  ["F6", "Desconto"],
  ["F7", "Reimprimir"],
  ["F8", "Tirar item"],
  ["F9", "Consultar preço"],
  ["F5", "Pré-venda"],
  ["F10", "Finalizar"],
  ["F11", "Receber crediário"],
  ["F12", "Pix"],
] as const;

const ATALHOS_BALCAO = [
  ["F2", "Buscar"],
  ["F3", "Quantidade"],
  ["F4", "Cliente"],
  ["F8", "Tirar item"],
  ["F9", "Consultar preço"],
  ["F10", "Enviar ao caixa"],
] as const;

/** Pré-venda puxada pelo caixa: a receita já veio conferida do balcão. */
interface PrevendaCarregada {
  id: string;
  numero: number;
  receitas: ReceitaCaixa[];
}

/**
 * Caixa (modo "caixa") ou balcão (modo "balcao"): no balcão o atendente lança os itens e a receita e envia ao caixa
 * (pré-venda numerada); não precisa de caixa aberto nem recebe dinheiro.
 */
export function Pdv({ status, modo = "caixa" }: { status: StatusLocal | null; modo?: "caixa" | "balcao" }) {
  const balcao = modo === "balcao";
  const { eu } = useSessao();
  const qc = useQueryClient();
  const caixa = useQuery({ queryKey: ["caixa-atual"], queryFn: () => api<CaixaAtual>("GET", "/v1/caixa/atual") });
  // a loja emite NFC-e? (certificado, CSC e dados fiscais prontos na nuvem)
  const fiscal = useQuery({
    queryKey: ["fiscal-pronto"],
    queryFn: () => api<{ nfce: boolean; ambiente?: number; contingencia_pendentes?: number; contingencia_horas?: number }>("GET", "/v1/fiscal/pronto").catch(() => ({ nfce: false })),
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
  });
  const paradas = (fiscal.data && "contingencia_pendentes" in fiscal.data && fiscal.data.contingencia_pendentes) || 0;
  const horasParadas = (fiscal.data && "contingencia_horas" in fiscal.data && fiscal.data.contingencia_horas) || 0;
  const [carrinho, despachar] = useReducer(reduzir, eu.empresa.id, carregarCarrinho);
  const [codigo, setCodigo] = useState("");
  const [qtdProxima, setQtdProxima] = useState<number | null>(null);
  const [consultando, setConsultando] = useState(false);
  const [janela, setJanela] = useState<Janela>(null);
  const [pausado, setPausado] = useState(pausaGravada);
  const temPin = useTemPin(eu.usuario.id);
  const [recado, setRecado] = useState<string | null>(null);
  useEffect(() => {
    if (!recado) return;
    const x = setTimeout(() => setRecado(null), 4000);
    return () => clearTimeout(x);
  }, [recado]);
  const [aviso, setAviso] = useState<string | null>(null);
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erroPagamento, setErroPagamento] = useState<string | null>(null);
  const [feita, setFeita] = useState<VendaFeita | null>(null);
  const [abertura, setAbertura] = useState<number | null>(null);
  const [impressao, setImpressao] = useState<{ estado: "imprimindo" | "ok" | "erro" | "sem"; texto: string } | null>(null);
  const [ultima, setUltima] = useState<string | null>(null);
  const [nota, setNota] = useState<{ estado: "emitindo" | "ok" | "erro"; texto: string } | null>(null);
  const [cupom, setCupom] = useState<{ id: string; numero: number } | null>(null);
  /** Documentos já emitidos para a venda concluída (spec 67 §26: toda venda sai com cupom fiscal ou comprovante). */
  const [emitidos, setEmitidos] = useState<Documento[]>([]);
  const [prevenda, setPrevenda] = useState<PrevendaCarregada | null>(null);
  const docs = caixa.data?.documentos ?? { nfce_auto: false, comprovante_auto: false };

  const imprimir = useCallback(async (vendaId: string, documento: Documento | "auto" = "auto", segundaVia = false) => {
    const nome = { fiscal: "Cupom fiscal", comprovante: "Comprovante", termo: "Termo do crediário", auto: "Cupom" }[documento];
    setImpressao({ estado: "imprimindo", texto: `Imprimindo: ${nome.toLowerCase()}…` });
    try {
      const r = await api<{ impressora: string }>("POST", `/v1/impressao/venda/${vendaId}`, { segunda_via: segundaVia, documento, abrir_gaveta: documento !== "termo" });
      setImpressao({ estado: "ok", texto: `${nome} impresso em ${r.impressora}.` });
      return true;
    } catch (e) {
      const sem = e instanceof ErroApi && (e.codigo === "sem_impressora" || e.codigo === "impressao_so_no_app");
      setImpressao({ estado: sem ? "sem" : "erro", texto: e instanceof Error ? e.message : "Falha ao imprimir." });
      return false;
    }
  }, []);
  /** Cupom fiscal: emite a NFC-e e imprime o DANFCE. */
  const emitirFiscal = useCallback(
    async (vendaId: string) => {
      if (!fiscal.data?.nfce) {
        setNota({ estado: "erro", texto: "A loja ainda não emite cupom fiscal: configure em Notas fiscais (certificado e CSC)." });
        return;
      }
      setNota({ estado: "emitindo", texto: "Emitindo o cupom fiscal (NFC-e)…" });
      try {
        const r = await api<{ id?: string; numero?: number; status: string; motivo?: string }>("POST", `/v1/vendas/${vendaId}/nfce`);
        const saiu = r.status === "autorizada" || r.status === "contingencia";
        if (saiu && r.id) setCupom({ id: r.id, numero: r.numero ?? 0 });
        setNota(
          r.status === "autorizada"
            ? { estado: "ok", texto: "Cupom fiscal autorizado." }
            : r.status === "contingencia"
              ? { estado: "ok", texto: "Sem internet: cupom fiscal em contingência. Ele é transmitido sozinho quando a rede voltar." }
              : { estado: "erro", texto: `Cupom fiscal pendente: ${r.motivo ?? "tente de novo em Vendas."}` },
        );
        if (saiu) {
          setEmitidos((x) => (x.includes("fiscal") ? x : [...x, "fiscal"]));
          await imprimir(vendaId, "fiscal");
        }
      } catch (e) {
        setNota({ estado: "erro", texto: `Cupom fiscal não emitido: ${e instanceof Error ? e.message : "erro"}` });
      }
    },
    [fiscal.data?.nfce, imprimir],
  );
  const comprovante = useCallback(
    async (vendaId: string, segundaVia = false) => {
      await imprimir(vendaId, "comprovante", segundaVia);
      setEmitidos((x) => (x.includes("comprovante") ? x : [...x, "comprovante"]));
    },
    [imprimir],
  );
  /** Depois da venda: termo do crediário sempre; cupom fiscal e/ou comprovante se a loja deixou automático. */
  const depoisDaVenda = useCallback(
    async (vendaId: string, crediario: boolean) => {
      setNota(null);
      setCupom(null);
      setImpressao(null);
      setEmitidos([]);
      if (crediario) await imprimir(vendaId, "termo");
      if (docs.nfce_auto) await emitirFiscal(vendaId);
      if (docs.comprovante_auto) await comprovante(vendaId);
    },
    [docs.nfce_auto, docs.comprovante_auto, emitirFiscal, comprovante, imprimir],
  );
  /** Fecha a venda concluída: se nada saiu ainda, sai o comprovante (nunca fica sem documento). */
  const encerrar = useCallback(async () => {
    if (feita && emitidos.length === 0) await comprovante(feita.id);
    setFeita(null);
  }, [feita, emitidos.length, comprovante]);
  const campo = useRef<HTMLInputElement>(null);
  const t = totais(carrinho);
  // Pix desligado neste caixa (Pagamentos > Formas no caixa): o F12 não abre
  const pixLigado = !caixa.data?.formas || formasLigadas(caixa.data.formas).includes("pix");
  const podeFecharCaixa = eu.telas.includes("caixa_sessao");
  const podeReceber = eu.telas.includes("contas_receber");

  // a venda em andamento sobrevive a fechar o app ou faltar energia
  useEffect(() => {
    try {
      localStorage.setItem(chaveCarrinho(eu.empresa.id), JSON.stringify(carrinho));
    } catch {
      /* ignora */
    }
  }, [carrinho, eu.empresa.id]);

  const focar = useCallback(() => setTimeout(() => campo.current?.focus(), 0), []);
  const sessaoId = caixa.data?.sessao?.id;
  useEffect(() => {
    if (!janela && !feita) focar();
  }, [janela, feita, focar, sessaoId]);

  const adicionar = useCallback(
    (p: ProdutoCaixa & { etiqueta?: { preco?: number; peso?: number } | null; codigo_lido?: string }, quantidade: number, explicita: boolean) => {
      setAviso(null);
      if (p.etiqueta?.preco !== undefined) {
        const q = p.preco > 0 ? Math.max(1, Math.round((p.etiqueta.preco * 1000) / p.preco)) : 1000;
        despachar({ tipo: "adicionar", produto: p, quantidade: q, etiqueta: p.codigo_lido!, totalFixo: p.etiqueta.preco });
      } else if (p.etiqueta?.peso !== undefined) {
        despachar({ tipo: "adicionar", produto: p, quantidade: p.etiqueta.peso, etiqueta: p.codigo_lido! });
      } else if (p.por_peso && !explicita) {
        setJanela({ tipo: "peso", produto: p });
        return;
      } else {
        if (!p.por_peso && quantidade % 1000 !== 0) return setAviso(`"${p.descricao}" é vendido por unidade.`);
        // produto com adicionais (ou combo): escolhe antes de lançar
        if (p.adicionais?.length) {
          setJanela({ tipo: "adicionais", produto: p, quantidade });
          return;
        }
        despachar({ tipo: "adicionar", produto: p, quantidade });
      }
      setQtdProxima(null);
    },
    [],
  );

  async function lerCodigo(texto = codigo) {
    const e = lerEntrada(texto, qtdProxima ?? 1000);
    setCodigo("");
    if (!e) return;
    try {
      const p = await api<ProdutoCaixa & { etiqueta: { preco?: number; peso?: number } | null; codigo_lido: string }>("GET", `/v1/pdv/produto?codigo=${encodeURIComponent(e.codigo)}`);
      if (consultando) {
        setConsultando(false);
        setJanela({ tipo: "consulta", produto: p });
        return;
      }
      adicionar(p, e.quantidade, codigo.includes("*") || qtdProxima !== null);
    } catch (err) {
      setAviso(err instanceof ErroApi && err.status === 404 ? `Código ${e.codigo} não encontrado.` : err instanceof Error ? err.message : "Erro ao ler o código.");
    }
  }

  async function concluir(pag: ResultadoPagamento, autorizacao?: { usuario_id: string; pin: string }, receitas: ReceitaCaixa[] = []) {
    setEnviando(true);
    setErroPagamento(null);
    try {
      const todas = [...(prevenda?.receitas ?? []), ...receitas.filter((r) => !prevenda?.receitas.some((x) => x.produto_id === r.produto_id))];
      const v = await api<VendaFeita>("POST", "/v1/vendas", { ...corpoVenda(carrinho, pag.pagamentos, { ...(pag.crediario ? { crediario: pag.crediario } : {}), ...(autorizacao ? { autorizacao } : {}), ...(todas.length ? { receitas: todas } : {}) }), ...(prevenda ? { prevenda_id: prevenda.id } : {}) });
      setPrevenda(null);
      setFeita({ ...v, crediario: !!pag.crediario });
      setUltima(v.id);
      // TEF: confirma depois da venda gravada e do cupom (spec 88 §2.3); se a confirmação falhar, o aviso de pendência resolve
      void depoisDaVenda(v.id, !!pag.crediario).finally(() => {
        // confirma e imprime o comprovante do cartão (via do cliente e da loja) na térmica deste caixa
        for (const t of pag.tef ?? [])
          void api("POST", `/v1/tef/transacoes/${t}/confirmar`, { venda_id: v.id })
            .then(() => api("POST", `/v1/impressao/tef/${t}`, { via: "ambas" }))
            .catch(() => undefined);
        if (pag.tef?.length) void qc.invalidateQueries({ queryKey: ["tef-pendentes"] });
      });
      setJanela(null);
      despachar({ tipo: "nova", id: uuidv7() });
      void qc.invalidateQueries({ queryKey: ["caixa-atual"] });
    } catch (err) {
      if (err instanceof ErroApi && (err.codigo === "autorizacao_necessaria" || err.codigo === "autorizacao_invalida")) {
        setJanela({ tipo: "pin", pagamento: pag, erro: err.codigo === "autorizacao_invalida" ? err.message : null });
      } else if (err instanceof ErroApi && (err.codigo === "receita_obrigatoria" || err.codigo === "receita_invalida")) {
        // farmácia: pede a receita do medicamento e reenvia a venda (spec 73 §8.5)
        const produtoId = String((err.detalhe as { produto_id?: string } | undefined)?.produto_id ?? "");
        const produto = carrinho.itens.find((i) => i.produto.id === produtoId)?.produto.descricao ?? "Medicamento";
        setJanela({ tipo: "receita", pagamento: pag, produtoId, produto, erro: err.codigo === "receita_invalida" ? err.message : null, receitas: receitas.filter((r) => r.produto_id !== produtoId) });
      } else {
        // a venda não foi gravada: desfaz o que passou no pinpad (o cliente não paga sem levar)
        for (const t of pag.tef ?? []) await api("POST", `/v1/tef/transacoes/${t}/desfazer`, { motivo: "outro" }).catch(() => undefined);
        setErroPagamento(`${err instanceof Error ? err.message : "Não foi possível concluir."}${pag.tef?.length ? " O pagamento no cartão foi desfeito: tire-o da lista e passe de novo." : ""}`);
        if (pag.tef?.length) void qc.invalidateQueries({ queryKey: ["tef-pendentes"] });
      }
    } finally {
      setEnviando(false);
    }
  }

  /** Balcão: manda os itens (e a receita) ao caixa como pré-venda numerada. */
  async function enviarAoCaixa(receitas: ReceitaCaixa[] = []) {
    if (!carrinho.itens.length) return;
    setEnviando(true);
    try {
      const r = await api<{ numero: number; total: number }>("POST", "/v1/prevendas", { itens: carrinho.itens.map((i) => ({ produto_id: i.produto.id, quantidade: i.quantidade })), ...(receitas.length ? { receitas } : {}), ...(carrinho.cliente ? { cliente_id: carrinho.cliente.id } : {}) });
      setJanela({ tipo: "prevenda_ok", numero: r.numero, total: r.total });
      despachar({ tipo: "nova", id: uuidv7() });
    } catch (err) {
      if (err instanceof ErroApi && (err.codigo === "receita_obrigatoria" || err.codigo === "receita_invalida")) {
        const produtoId = String((err.detalhe as { produto_id?: string } | undefined)?.produto_id ?? "");
        const produto = carrinho.itens.find((i) => i.produto.id === produtoId)?.produto.descricao ?? "Medicamento";
        setJanela({ tipo: "receita", pagamento: null, produtoId, produto, erro: err.codigo === "receita_invalida" ? err.message : null, receitas: receitas.filter((r) => r.produto_id !== produtoId) });
      } else setAviso(err instanceof Error ? err.message : "Não foi possível enviar ao caixa.");
    } finally {
      setEnviando(false);
    }
  }

  /** Caixa: puxa a pré-venda do balcão pelo número e junta no carrinho (o cliente pode trazer mais coisas). */
  async function puxarPrevenda(numero: number) {
    try {
      const r = await api<{ id: string; numero: number; itens: { produto: ProdutoCaixa; quantidade: number }[]; receitas: ReceitaCaixa[] }>("GET", `/v1/prevendas/numero/${numero}`);
      for (const i of r.itens) despachar({ tipo: "adicionar", produto: i.produto, quantidade: i.quantidade });
      setPrevenda({ id: r.id, numero: r.numero, receitas: r.receitas });
      setJanela(null);
      setRecado(`Pré-venda ${r.numero} no caixa${r.receitas.length ? " (receita conferida no balcão)" : ""}.`);
    } catch (err) {
      setAviso(err instanceof Error ? err.message : "Pré-venda não encontrada.");
      setJanela(null);
    }
  }

  // ---- teclado ----
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (feita) {
        if (e.key === "Enter" || e.key === "Escape") (e.preventDefault(), void encerrar());
        else if (e.key === "1") (e.preventDefault(), void emitirFiscal(feita.id));
        else if (e.key === "2") (e.preventDefault(), void comprovante(feita.id, emitidos.includes("comprovante")));
        else if (e.key === "3" && feita.crediario) (e.preventDefault(), void imprimir(feita.id, "termo", true));
        return;
      }
      if (janela) return;
      // o leitor de código "digita" de qualquer lugar: tecla comum fora de um campo vai para o código
      const ativo = document.activeElement?.tagName;
      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && ativo !== "INPUT" && ativo !== "TEXTAREA" && ativo !== "SELECT") campo.current?.focus();
      const mapa: Record<string, () => void> = {
        F2: () => setJanela({ tipo: "busca" }),
        F3: () => setJanela({ tipo: "quantidade" }),
        F4: () => setJanela({ tipo: "cliente" }),
        F6: () => t && setJanela({ tipo: "desconto" }),
        F8: () => {
          const alvo = selecionado ?? carrinho.itens.at(-1)?.chave;
          if (alvo) despachar({ tipo: "remover", chave: alvo });
          setSelecionado(null);
        },
        F7: () => ultima && void imprimir(ultima, "auto", true),
        F9: () => (setConsultando(true), focar()),
        F5: () => !balcao && !prevenda && setJanela({ tipo: "puxar" }),
        F11: () => !balcao && podeReceber && carrinho.itens.length === 0 && setJanela({ tipo: "receber" }),
        F10: () => (balcao ? t && void enviarAoCaixa() : t && (setErroPagamento(null), setJanela({ tipo: "pagamento", forma: "dinheiro" }))),
        F12: () => !balcao && t && pixLigado && (setErroPagamento(null), setJanela({ tipo: "pagamento", forma: "pix" })),
      };
      const acao = mapa[e.key];
      if (acao) {
        e.preventDefault();
        acao();
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [janela, feita, t, carrinho.itens, selecionado, focar, ultima, imprimir, podeReceber, encerrar, emitirFiscal, comprovante, emitidos, balcao, prevenda]);

  // ---- caixa fechado ----
  if (!balcao && caixa.isSuccess && !caixa.data.sessao) {
    return (
      <Tela status={status} operador={eu.usuario.nome}>
        <div className="flex flex-1 items-center justify-center">
          <div className="entrar w-full max-w-sm text-center">
            <div className="mx-auto mb-6 flex size-14 items-center justify-center rounded-2xl bg-zinc-100">
              <Lock className="size-6 text-zinc-600" />
            </div>
            <h1 className="text-[28px] font-bold">Caixa fechado</h1>
            {podeFecharCaixa ? (
              <div className="mt-8 flex flex-col gap-4 text-left">
                <CampoDinheiro rotulo="Troco inicial na gaveta" autoFocus valor={abertura} aoMudar={setAbertura} />
                <Botao
                  tamanho="lg"
                  onClick={async () => {
                    await api("POST", "/v1/caixa/abrir", { valor_abertura: abertura ?? 0 });
                    void qc.invalidateQueries({ queryKey: ["caixa-atual"] });
                  }}
                >
                  Abrir caixa
                </Botao>
              </div>
            ) : (
              <p className="mt-2 text-zinc-500">Peça a quem cuida do caixa para abrir.</p>
            )}
          </div>
        </div>
      </Tela>
    );
  }

  return (
    <Tela
      status={status}
      operador={eu.usuario.nome}
      acoes={
        <div className="flex w-max items-center gap-1.5">
          {podeFecharCaixa && !balcao && (
            <>
              <Botao variante="secundario" onClick={() => setJanela({ tipo: "sangria" })} disabled={carrinho.itens.length > 0}>
                Sangria
              </Botao>
              <Botao variante="secundario" onClick={() => setJanela({ tipo: "suprimento" })} disabled={carrinho.itens.length > 0}>
                Suprimento
              </Botao>
            </>
          )}
          <ConferirPix botao={(abrir) => <Botao variante="secundario" onClick={abrir}>Conferir Pix</Botao>} />
          <Botao variante="secundario" onClick={() => setJanela({ tipo: "operador" })} disabled={carrinho.itens.length > 0}>
            Trocar operador
          </Botao>
          <Botao variante="secundario" disabled={!temPin} title={temPin ? "Travar a tela até o PIN" : "Defina seu PIN em Meu PIN para poder pausar"} onClick={() => (pausar(), setPausado(true))}>
            Pausar
          </Botao>
          {podeFecharCaixa && !balcao && (
            <Botao variante="secundario" onClick={() => setJanela({ tipo: "fechar" })} disabled={carrinho.itens.length > 0}>
              Fechar caixa
            </Botao>
          )}
        </div>
      }
    >
      <div className="grid min-h-0 flex-1 grid-rows-[1fr_auto] gap-3 p-3 md:gap-6 md:p-6 lg:grid-cols-[1fr_380px] lg:grid-rows-none">
        {/* itens */}
        <section className="flex min-h-0 flex-col rounded-3xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <div className="border-b border-zinc-100 p-4">
            <div className="relative">
              <Barcode className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-zinc-400" aria-hidden />
              <input
                ref={campo}
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), void lerCodigo())}
                placeholder={consultando ? "Consulta de preço: passe o produto" : qtdProxima ? `Quantidade ${qtd(qtdProxima)}: passe o produto` : "Passe o produto ou digite o código (3*código para 3 unidades)"}
                aria-label="Código do produto"
                className={cn("h-14 w-full rounded-2xl border bg-zinc-50 pl-12 pr-14 text-lg focus:bg-white focus:outline-none focus:ring-4", consultando ? "border-amber-300 focus:ring-amber-100" : "border-zinc-200 focus:border-zinc-400 focus:ring-zinc-100")}
              />
              <BotaoCamera className="absolute right-1.5 top-1/2 -translate-y-1/2" aoLer={(c) => void lerCodigo(c)} />
            </div>
            {aviso && (
              <div className="mt-3">
                <Aviso>{aviso}</Aviso>
              </div>
            )}
            <div className="mt-3 empty:mt-0">
              <TefPendentes />
            </div>
            {paradas > 0 && (
              <div className="mt-3">
                <Aviso tipo={horasParadas >= 20 ? "erro" : "info"}>
                  {paradas === 1 ? "1 nota emitida sem internet ainda não foi enviada" : `${paradas} notas emitidas sem internet ainda não foram enviadas`} à SEFAZ
                  {horasParadas >= 20 ? ` (a mais antiga tem ${horasParadas} h; o prazo é de 24 h). Ligue a internet deste computador agora.` : ". Elas vão sozinhas quando a internet voltar."}
                </Aviso>
              </div>
            )}
          </div>
          <ol className="min-h-0 flex-1 overflow-y-auto p-2" aria-label="Itens da venda">
            {carrinho.itens.length === 0 && <li className="flex h-full items-center justify-center text-zinc-400">Nenhum item. Passe o primeiro produto.</li>}
            {carrinho.itens.map((i, n) => {
              const total = t?.itens[n]?.bruto ?? 0;
              return (
                <li key={i.chave}>
                  <button
                    onClick={() => setSelecionado(selecionado === i.chave ? null : i.chave)}
                    className={cn("flex w-full items-center justify-between gap-4 rounded-2xl px-4 py-3 text-left transition-colors", selecionado === i.chave ? "bg-zinc-900 text-white" : n === carrinho.itens.length - 1 ? "bg-zinc-50" : "hover:bg-zinc-50")}
                  >
                    <span className="flex min-w-0 items-baseline gap-3">
                      <span className={cn("w-6 shrink-0 text-right text-sm tabular-nums", selecionado === i.chave ? "text-zinc-400" : "text-zinc-400")}>{n + 1}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-[16px] font-medium">{i.produto.descricao}</span>
                        <span className={cn("block text-sm tabular-nums", selecionado === i.chave ? "text-zinc-300" : "text-zinc-500")}>
                          {qtd(i.quantidade, i.produto.por_peso)} {i.produto.unidade} × {reais(precoDoItem(i))}{precoDoItem(i) < i.produto.preco ? " (atacado)" : ""}
                          {i.etiqueta ? " · balança" : ""}
                        </span>
                      </span>
                    </span>
                    <span className="shrink-0 text-lg font-semibold tabular-nums">{reais(total)}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>

        {/* total e atalhos */}
        <aside className="flex min-h-0 flex-col gap-3 lg:gap-4">
          <div className="rounded-3xl bg-zinc-900 p-4 text-white lg:p-6">
            <div className="text-sm text-zinc-400">Total</div>
            <div className="mt-1 text-4xl font-bold tabular-nums tracking-tight lg:text-5xl">{reais(t?.total ?? 0)}</div>
            {t && t.descontoTotal > 0 && (
              <div className="mt-3 text-sm text-zinc-300">
                subtotal {reais(t.subtotal)} · desconto {reais(t.descontoTotal)}
              </div>
            )}
            <div className="mt-3 text-sm text-zinc-400">
              {carrinho.itens.length} {carrinho.itens.length === 1 ? "item" : "itens"}
            </div>
          </div>
          {!carrinho.cliente && (
            <button type="button" onClick={() => setJanela({ tipo: "cliente" })} className="flex items-center justify-between rounded-2xl border border-zinc-200/80 bg-white px-4 py-3 text-left">
              <span className="flex items-center gap-2 text-sm">
                <User className="size-4 text-zinc-500" /> Consumidor final
              </span>
              <span className="text-sm text-zinc-500"><span className="hidden lg:inline">F4 </span>identificar</span>
            </button>
          )}
          {carrinho.cliente && (
            <div className="flex items-center justify-between rounded-2xl border border-zinc-200/80 bg-white px-4 py-3">
              <span className="flex items-center gap-2 text-sm">
                <User className="size-4 text-zinc-500" /> {carrinho.cliente.nome}
              </span>
              <button className="text-sm text-zinc-500 hover:text-zinc-900" onClick={() => despachar({ tipo: "cliente", cliente: null })}>
                tirar
              </button>
            </div>
          )}
          {/* teclas de atalho: só no computador */}
          <div className="hidden grid-cols-2 gap-2 lg:grid">
            {(balcao ? ATALHOS_BALCAO : ATALHOS).map(([tecla, nome]) => (
              <div key={tecla} className="flex items-center gap-2 rounded-xl border border-zinc-200/80 bg-white px-3 py-2 text-sm">
                <kbd className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-xs text-zinc-700">{tecla}</kbd>
                <span className="text-zinc-700">{nome}</span>
              </div>
            ))}
          </div>
          {prevenda && (
            <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
              <span>Pré-venda nº {prevenda.numero} do balcão</span>
              {prevenda.receitas.length > 0 && <span>receita conferida</span>}
            </div>
          )}
          {balcao ? (
            <Botao tamanho="lg" className="mt-auto h-14 text-lg lg:h-16" disabled={!t || enviando} onClick={() => void enviarAoCaixa()}>
              Enviar ao caixa<span className="hidden lg:inline"> (F10)</span>
            </Botao>
          ) : (
            <Botao tamanho="lg" className="mt-auto h-14 text-lg lg:h-16" disabled={!t} onClick={() => (setErroPagamento(null), setJanela({ tipo: "pagamento", forma: "dinheiro" }))}>
              Finalizar<span className="hidden lg:inline"> (F10)</span>
            </Botao>
          )}
        </aside>
      </div>

      {/* ---- janelas ---- */}
      {janela?.tipo === "busca" && (
        <BuscaProduto
          aoFechar={() => setJanela(null)}
          aoEscolher={(p) => {
            setJanela(null);
            adicionar(p, qtdProxima ?? 1000, qtdProxima !== null);
          }}
        />
      )}
      {janela?.tipo === "adicionais" && (
        <AdicionaisCaixa
          produto={janela.produto}
          aoFechar={() => setJanela(null)}
          aoConfirmar={(ex) => {
            despachar({ tipo: "adicionar", produto: comAdicionais(janela.produto, ex), quantidade: janela.quantidade, extras: ex });
            setQtdProxima(null);
            setJanela(null);
          }}
        />
      )}
      {janela?.tipo === "quantidade" && <Quantidade titulo="Quantidade do próximo item" porPeso unidade="" aoFechar={() => setJanela(null)} aoConfirmar={(q) => (setQtdProxima(q), setJanela(null))} />}
      {janela?.tipo === "peso" && (
        <Quantidade
          titulo={janela.produto.descricao}
          porPeso
          unidade={janela.produto.unidade}
          aoFechar={() => setJanela(null)}
          aoConfirmar={(q) => {
            despachar({ tipo: "adicionar", produto: janela.produto, quantidade: q });
            setJanela(null);
          }}
        />
      )}
      {janela?.tipo === "desconto" && t && <Desconto subtotal={t.subtotal} atual={carrinho.desconto} aoFechar={() => setJanela(null)} aoConfirmar={(v) => (despachar({ tipo: "desconto", valor: v }), setJanela(null))} />}
      {janela?.tipo === "cliente" && (
        <EscolherCliente
          aoFechar={() => setJanela(null)}
          aoEscolher={(c) => {
            despachar({ tipo: "cliente", cliente: c ? { id: c.id, nome: c.nome, disponivel: c.disponivel, bloqueado: c.bloqueado } : null });
            setJanela(null);
          }}
        />
      )}
      {janela?.tipo === "pagamento" && t && <Pagamento total={t.total} cliente={carrinho.cliente} formaInicial={janela.forma} formasCaixa={caixa.data?.formas ?? null} enviando={enviando} erro={erroPagamento} aoFechar={() => setJanela(null)} aoConfirmar={(p) => void concluir(p)} />}
      {janela?.tipo === "receita" && (
        <ReceitaModal
          key={`${janela.produtoId}-${janela.erro ?? ""}`}
          produtoId={janela.produtoId}
          produto={janela.produto}
          erro={janela.erro}
          aoFechar={() => setJanela(null)}
          aoConfirmar={(r) => (janela.pagamento ? void concluir(janela.pagamento, undefined, [...janela.receitas, r]) : void enviarAoCaixa([...janela.receitas, r]))}
        />
      )}
      {janela?.tipo === "puxar" && <PuxarPrevenda aoFechar={() => setJanela(null)} aoPuxar={(n) => void puxarPrevenda(n)} />}
      {janela?.tipo === "prevenda_ok" && (
        <Modal titulo="Enviado ao caixa" aoFechar={() => setJanela(null)}>
          <div className="flex flex-col items-center text-center">
            <CheckCircle2 className="size-12 text-emerald-600" />
            <div className="mt-4 text-sm font-medium uppercase tracking-wide text-zinc-500">Pré-venda</div>
            <div className="text-7xl font-bold tabular-nums">{janela.numero}</div>
            <div className="mt-2 text-zinc-500">Total {reais(janela.total)} · o cliente passa no caixa com este número</div>
            <Botao tamanho="lg" className="mt-6 w-full" autoFocus onClick={() => setJanela(null)}>
              Próximo cliente
            </Botao>
          </div>
        </Modal>
      )}
      {janela?.tipo === "pin" && <PinAutorizacao motivo="Desconto acima de 10% precisa da autorização de um gerente." erro={janela.erro} aoFechar={() => setJanela(null)} aoConfirmar={(a) => void concluir(janela.pagamento, a)} />}
      {janela?.tipo === "operador" && <TrocarOperador atual={eu.usuario.id} aoFechar={() => setJanela(null)} />}
      {(janela?.tipo === "sangria" || janela?.tipo === "suprimento") && <MovimentoCaixa tipo={janela.tipo} aoFechar={(feito) => (setJanela(null), feito && setRecado(feito))} />}
      {pausado && <CaixaPausado atual={eu.usuario.id} nome={eu.usuario.nome} aoVoltar={() => setPausado(false)} />}
      {recado && (
        <div className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-2xl bg-zinc-900 px-5 py-3 text-sm text-white shadow-lg" role="status">
          {recado}
          <button className="ml-4 text-zinc-400 hover:text-white" onClick={() => setRecado(null)} aria-label="Fechar aviso">
            ×
          </button>
        </div>
      )}
      {janela?.tipo === "fechar" && <FecharCaixa formasCaixa={caixa.data?.formas ?? null} aoFechar={() => setJanela(null)} aoFechado={() => (setJanela(null), void qc.invalidateQueries({ queryKey: ["caixa-atual"] }))} />}
      {janela?.tipo === "receber" && (
        <EscolherCliente
          aoFechar={() => setJanela(null)}
          aoEscolher={(c) => setJanela(c ? { tipo: "receber_de", cliente: { cliente_id: c.id, nome: c.nome } } : null)}
        />
      )}
      {janela?.tipo === "receber_de" && (
        <Modal titulo={`Receber de ${janela.cliente.nome}`} aoFechar={() => setJanela(null)} largura="lg">
          <ReceberDoCliente cliente={janela.cliente} aoReceber={() => setJanela(null)} />
        </Modal>
      )}
      {janela?.tipo === "consulta" && (
        <Modal titulo="Consulta de preço" aoFechar={() => setJanela(null)}>
          <div className="text-lg">{janela.produto.descricao}</div>
          <div className="mt-2 text-4xl font-bold tabular-nums">
            {reais(janela.produto.preco)}
            {janela.produto.por_peso ? <span className="text-lg font-medium text-zinc-500">/{janela.produto.unidade}</span> : null}
          </div>
          <Botao tamanho="lg" className="mt-6 w-full" onClick={() => setJanela(null)}>
            Ok
          </Botao>
        </Modal>
      )}
      {feita && (
        <Modal titulo={`Venda nº ${feita.numero} concluída`} aoFechar={() => void encerrar()}>
          <div className="flex flex-col items-center text-center">
            <CheckCircle2 className="size-12 text-emerald-600" />
            <div className="mt-4 text-zinc-500">Total {reais(feita.total)}</div>
            {feita.troco > 0 && (
              <>
                <div className="mt-6 text-sm font-medium uppercase tracking-wide text-zinc-500">Troco</div>
                <div className="text-6xl font-bold tabular-nums text-emerald-700">{reais(feita.troco)}</div>
              </>
            )}
            {emitidos.length === 0 && nota?.estado !== "emitindo" && <p className="mt-6 text-lg font-semibold">Cupom fiscal ou comprovante?</p>}
            <div className="mt-4 grid w-full grid-cols-2 gap-2">
              <Botao tamanho="lg" variante={emitidos.includes("fiscal") ? "secundario" : "primario"} disabled={emitidos.includes("fiscal") || nota?.estado === "emitindo"} onClick={() => void emitirFiscal(feita.id)}>
                <kbd className="rounded bg-white/20 px-1.5 font-mono text-xs">1</kbd> {emitidos.includes("fiscal") ? "Cupom fiscal emitido" : "Cupom fiscal"}
              </Botao>
              <Botao tamanho="lg" variante={emitidos.includes("comprovante") ? "secundario" : "primario"} onClick={() => void comprovante(feita.id, emitidos.includes("comprovante"))}>
                <kbd className="rounded bg-white/20 px-1.5 font-mono text-xs">2</kbd> {emitidos.includes("comprovante") ? "Comprovante de novo" : "Comprovante"}
              </Botao>
            </div>
            {feita.crediario && (
              <Botao tamanho="lg" variante="secundario" className="mt-2 w-full" onClick={() => void imprimir(feita.id, "termo", true)}>
                <kbd className="rounded bg-zinc-100 px-1.5 font-mono text-xs">3</kbd> Termo do crediário (assinatura) de novo
              </Botao>
            )}
            {nota && <p className={cn("mt-4 text-sm font-medium", nota.estado === "erro" ? "text-red-700" : nota.estado === "ok" ? "text-emerald-700" : "text-zinc-500")}>{nota.texto}</p>}
            {cupom && (
              <Botao
                tamanho="lg"
                variante="secundario"
                className="mt-3 w-full"
                onClick={async () => {
                  try {
                    const pdf = await baixarGet(`/v1/notas/${cupom.id}?pdf=1`);
                    await compartilharArquivo(`cupom-${cupom.numero}.pdf`, pdf, "Cupom fiscal");
                  } catch (e) {
                    setImpressao({ estado: "erro", texto: e instanceof Error ? e.message : "Não deu para enviar o cupom." });
                  }
                }}
              >
                <Share2 className="size-5" /> Enviar cupom ao cliente
              </Botao>
            )}
            {impressao && <p className={cn("mt-2 text-sm", impressao.estado === "erro" ? "text-red-700" : impressao.estado === "ok" ? "text-emerald-700" : "text-zinc-500")}>{impressao.texto}</p>}
            <Botao tamanho="lg" className="mt-6 w-full" variante="secundario" autoFocus onClick={() => void encerrar()}>
              {emitidos.length ? "Nova venda (Enter)" : "Nova venda com comprovante (Enter)"}
            </Botao>
          </div>
        </Modal>
      )}
    </Tela>
  );
}

function Tela({ children, status, operador, acoes }: { children: React.ReactNode; status: StatusLocal | null; operador: string; acoes?: React.ReactNode }) {
  return (
    <div className="flex h-[100dvh] flex-col bg-zinc-100">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-zinc-200 bg-white px-3 py-2 md:flex-nowrap md:px-6 md:py-3">
        <div className="flex items-center gap-2 md:gap-4">
          <a href="#/" className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
            <ArrowLeft className="size-4" /> Menu
          </a>
          <span className="text-sm text-zinc-500">
            Operador: <span className="font-medium text-zinc-900">{operador}</span>
          </span>
        </div>
        {status && (
          <div className="w-40 md:order-none md:w-64">
            <IndicadorSync status={status} />
          </div>
        )}
        {acoes && <div className="-mx-3 w-[calc(100%+1.5rem)] overflow-x-auto px-3 pb-1 [scrollbar-width:none] md:mx-0 md:w-auto md:overflow-visible md:p-0">{acoes}</div>}
      </header>
      {children}
    </div>
  );
}

function PuxarPrevenda({ aoFechar, aoPuxar }: { aoFechar: () => void; aoPuxar: (numero: number) => void }) {
  const [n, setN] = useState("");
  const abertas = useQuery({ queryKey: ["prevendas"], queryFn: () => api<{ id: string; numero: number; total: number; atendente: string | null; momento: number }[]>("GET", "/v1/prevendas"), refetchInterval: 10_000 });
  return (
    <Modal titulo="Pré-venda do balcão" aoFechar={aoFechar}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (Number(n) > 0) aoPuxar(Number(n));
        }}
      >
        <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
          Número da pré-venda
          <input autoFocus inputMode="numeric" value={n} onChange={(e) => setN(e.target.value.replace(/\D/g, ""))} className="h-14 rounded-2xl border border-zinc-200 px-4 text-2xl tabular-nums focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100" />
        </label>
        <Botao tamanho="lg" type="submit" disabled={!n}>
          Puxar para o caixa
        </Botao>
        {(abertas.data?.length ?? 0) > 0 && (
          <div className="flex flex-col gap-1">
            <div className="text-sm text-zinc-500">Esperando no caixa</div>
            {abertas.data!.map((p) => (
              <button key={p.id} type="button" onClick={() => aoPuxar(p.numero)} className="flex items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-zinc-50">
                <span className="font-medium tabular-nums">nº {p.numero}</span>
                <span className="text-sm text-zinc-500">{p.atendente ?? ""}</span>
                <span className="tabular-nums">{reais(p.total)}</span>
              </button>
            ))}
          </div>
        )}
      </form>
    </Modal>
  );
}
