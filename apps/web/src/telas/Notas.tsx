import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { BASE, api, ErroApi, token } from "../api";
import { useSessao } from "../app";
import { Explica } from "../ui/Explica";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Exportar } from "../ui/Exportar";
import { EmitirCte } from "./Cte";
import { Linha, Seletor, Vazio, BuscaDaLista, useBusca } from "../ui/busca";
import { CampoDinheiro, reais } from "../ui/numeros";
import { Abas, PainelLateral } from "../ui/painel";
import { useContextoIa } from "../ia/contexto";
import { PerguntaCampo } from "../ia/GavetaIa";
import { PainelInutilizacao } from "./Inutilizacao";
import { ComprasRecebidas, FormDevolucao, type ItemDevolvivel } from "./Devolucao";

const ABAS = [
  { caminho: "/notas", nome: "Notas emitidas" },
  { caminho: "/notas/config", nome: "Configuração" },
  { caminho: "/notas/sefaz", nome: "Situação da SEFAZ" },
  { caminho: "/notas/modelos", nome: "Modelos tributários" },
  { caminho: "/notas/compras", nome: "Compras recebidas" },
  { caminho: "/notas/arquivos", nome: "Arquivos do mês" },
];

export function Compras() {
  return <ComprasRecebidas abas={ABAS} />;
}

/** AAAA-MM do mês atual e dos anteriores (horário do computador). */
export function mesesRecentes(n = 3, hoje = new Date()): string[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
}

export function ArquivosFiscais() {
  const meses = mesesRecentes(3);
  const [mes, setMes] = useState(meses[1]!);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const nomeMes = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const baixar = (tipo: "sped" | "sintegra") =>
    baixarArquivo(`/v1/fiscal/${tipo}?mes=${mes}`, `${tipo === "sped" ? "EFD" : "SINTEGRA"}_${mes}.txt`)
      .then(() => setMsg({ tipo: "ok", texto: "Arquivo baixado. Mande para o seu contador validar antes de transmitir." }))
      .catch((e: Error) => setMsg({ tipo: "erro", texto: e.message }));
  return (
    <>
      <Titulo titulo="Notas fiscais" descricao="Arquivos das obrigações do mês, gerados das notas emitidas e das notas de compra lançadas." />
      <Abas abas={ABAS} atual="/notas/arquivos" />
      <div className="mb-6 flex flex-wrap gap-2">
        {meses.map((m) => (
          <button key={m} onClick={() => setMes(m)} className={cn("h-10 rounded-xl border px-4 text-sm font-medium capitalize", mes === m ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700")}>
            {nomeMes(m)}
          </button>
        ))}
      </div>
      {msg && (
        <div className="mb-6">
          <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Cartao className="flex flex-col gap-3">
          <div className="text-lg font-semibold">SPED Fiscal (EFD ICMS/IPI)</div>
          <p className="text-[15px] text-zinc-500">Obrigatório para o regime normal. Leva as notas de saída e de entrada e a apuração do ICMS. Passe no PVA da Receita antes de transmitir.</p>
          <Botao className="self-start" onClick={() => (setMsg(null), void baixar("sped"))}>
            Baixar EFD de {nomeMes(mes)}
          </Botao>
        </Cartao>
        <Cartao className="flex flex-col gap-3">
          <div className="text-lg font-semibold">Sintegra</div>
          <p className="text-[15px] text-zinc-500">Para os estados que ainda pedem. Só NF-e (a NFC-e não entra). Confira no validador do Sintegra da sua UF.</p>
          <Botao className="self-start" variante="secundario" onClick={() => (setMsg(null), void baixar("sintegra"))}>
            Baixar Sintegra de {nomeMes(mes)}
          </Botao>
        </Cartao>
      </div>
    </>
  );
}

// ---------- funções puras (testadas) ----------

/** "18,5" → 1850 pontos-base; vazio → undefined; inválido → null. */
export function percentualParaBp(t: string): number | null | undefined {
  const s = t.trim().replace("%", "").replace(",", ".");
  if (!s) return undefined;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const n = Math.round(Number(s) * 100);
  return n > 10000 ? null : n;
}
export const bpParaPercentual = (bp: number | undefined | null) => (bp === undefined || bp === null ? "" : String(bp / 100).replace(".", ","));

export const SITUACAO: Record<string, { nome: string; tom: "neutro" | "marca" | "alerta" }> = {
  autorizada: { nome: "Autorizada", tom: "marca" },
  pendente: { nome: "Pendente", tom: "neutro" },
  contingencia: { nome: "Contingência", tom: "neutro" },
  rejeitada: { nome: "Rejeitada", tom: "alerta" },
  denegada: { nome: "Denegada", tom: "alerta" },
  cancelada: { nome: "Cancelada", tom: "alerta" },
  inutilizada: { nome: "Inutilizada", tom: "neutro" },
  // a venda saiu em contingência e esta tentativa online nunca chegou à SEFAZ: número pulado, inutilizar
  substituida: { nome: "Substituída (inutilizar)", tom: "neutro" },
};

/** Nome do documento pelo modelo (0 = NFS-e Nacional). */
export const nomeModelo = (m: number) => (m === 65 ? "NFC-e" : m === 0 ? "NFS-e" : m === 57 ? "CT-e" : "NF-e");

export const chaveEmBlocos = (c: string | null) => (c ?? "").replace(/(\d{4})(?=\d)/g, "$1 ");

function arquivoBase64(f: File): Promise<string> {
  return new Promise((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => falha(r.error);
    r.readAsDataURL(f);
  });
}

/** Baixa o XML ou abre o PDF (DANFE) da nota numa aba nova. */
export async function baixarArquivo(caminho: string, nome: string, abrir = false) {
  const r = await fetch(`${BASE}${caminho}`, { headers: { authorization: `Bearer ${token.ler() ?? ""}` } });
  if (!r.ok) throw new Error("Falha ao baixar o arquivo.");
  const url = URL.createObjectURL(await r.blob());
  if (abrir) {
    window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  a.click();
  URL.revokeObjectURL(url);
}
const baixarXml = (id: string, chave: string | null) => baixarArquivo(`/v1/notas/${id}?xml=1`, `${chave ?? id}.xml`);

// ---------- avisos: o que pede ação do lojista ----------

interface AvisoNota { id: string; modelo: number; serie: number; numero: number; motivo: string | null; momento: number }
const numeros = (l: AvisoNota[]) => l.slice(0, 5).map((n) => `${n.serie}/${n.numero}`).join(", ") + (l.length > 5 ? "…" : "");

export function AvisosFiscais({ aoInutilizar, aoVer }: { aoInutilizar: () => void; aoVer: (s: "rejeitada" | "pendente") => void }) {
  const q = useQuery({ queryKey: ["fiscal-avisos"], queryFn: () => api<{ contingencia_rejeitada: AvisoNota[]; a_inutilizar: AvisoNota[]; pendentes: AvisoNota[] }>("GET", "/v1/fiscal/avisos"), refetchInterval: 60_000 });
  const d = q.data;
  if (!d || (!d.contingencia_rejeitada.length && !d.a_inutilizar.length && !d.pendentes.length)) return null;
  const link = "ml-2 font-medium underline underline-offset-2";
  return (
    <div className="mb-6 grid gap-2">
      {d.contingencia_rejeitada.length > 0 && (
        <Aviso>
          {d.contingencia_rejeitada.length === 1 ? "1 NFC-e emitida sem internet foi rejeitada" : `${d.contingencia_rejeitada.length} NFC-e emitidas sem internet foram rejeitadas`} pela SEFAZ (nº {numeros(d.contingencia_rejeitada)}). O cliente saiu com um cupom que não vale: corrija o motivo e emita de novo.
          <button className={link} onClick={() => aoVer("rejeitada")}>Ver</button>
        </Aviso>
      )}
      {d.a_inutilizar.length > 0 && (
        <Aviso tipo="info">
          {d.a_inutilizar.length === 1 ? "1 número de NFC-e ficou pulado" : `${d.a_inutilizar.length} números de NFC-e ficaram pulados`} (nº {numeros(d.a_inutilizar)}) e ainda não foi inutilizado.
          <button className={link} onClick={aoInutilizar}>Inutilizar</button>
        </Aviso>
      )}
      {d.pendentes.length > 0 && (
        <Aviso tipo="info">
          {d.pendentes.length === 1 ? "1 nota está pendente" : `${d.pendentes.length} notas estão pendentes`} há mais de uma hora (nº {numeros(d.pendentes)}). Abra e tente de novo.
          <button className={link} onClick={() => aoVer("pendente")}>Ver</button>
        </Aviso>
      )}
    </div>
  );
}

// ---------- notas emitidas ----------

interface NotaLista {
  id: string;
  venda_id: string | null;
  modelo: number;
  serie: number;
  numero: number;
  chave: string | null;
  status: string;
  cstat: string | null;
  motivo: string | null;
  protocolo: string | null;
  total: number;
  ambiente: number;
  momento: number;
}
interface NotaDetalhe extends NotaLista {
  tem_xml: boolean;
  itens?: ItemDevolvivel[];
  finalidade: number;
  ref_chave: string | null;
  eventos: { id: string; tipo: string; seq: number; cstat: string | null; motivo: string | null; protocolo: string | null; texto: string | null; momento: number }[];
}

const FILTROS = [
  ["", "Todas"],
  ["autorizada", "Autorizadas"],
  ["pendente", "Pendentes"],
  ["rejeitada", "Rejeitadas"],
  ["cancelada", "Canceladas"],
] as const;

export function Notas() {
  const qc = useQueryClient();
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number][0]>("");
  const busca = useBusca();
  const lista = useQuery({ queryKey: ["notas", filtro, busca.q], queryFn: () => api<NotaLista[]>("GET", `/v1/notas?${[filtro ? `status=${filtro}` : "", busca.param].filter(Boolean).join("&")}`) });
  const [aberta, setAberta] = useState<string | null>(null);
  const [cte, setCte] = useState(false);
  const det = useQuery({ queryKey: ["nota", aberta], queryFn: () => api<NotaDetalhe>("GET", `/v1/notas/${aberta}`), enabled: !!aberta });
  const [cancelando, setCancelando] = useState(false);
  const [devolvendo, setDevolvendo] = useState(false);
  const [corrigindo, setCorrigindo] = useState(false);
  const [inutilizando, setInutilizando] = useState(false);
  const cfgNum = useQuery({ queryKey: ["fiscal-config"], queryFn: () => api<{ serie_nfce: number; serie_nfe: number }>("GET", "/v1/fiscal/config"), enabled: inutilizando });
  const [servico, setServico] = useState<{ documento: string; nome: string; descricao: string; valor: number | null; ctribnac: string; issRetido?: boolean; irrf?: number | null; csll?: number | null } | null>(null);
  const [paramIss, setParamIss] = useState<string | null>(null);
  const consultarIss = async () => {
    setParamIss("Consultando a prefeitura…");
    try {
      const r = await api<{ aliquota_iss_bp: number | null; aderente_emissor_nacional: boolean }>("GET", `/v1/nfse/parametros?ctribnac=${servico?.ctribnac || ""}`);
      setParamIss(r.aliquota_iss_bp !== null ? `ISS oficial do município: ${bpParaPercentual(r.aliquota_iss_bp)}%${r.aderente_emissor_nacional ? "" : " (município fora do emissor nacional)"}` : "O município não publicou alíquota para esse código.");
    } catch (e) {
      setParamIss(e instanceof ErroApi ? e.message : "Não foi possível consultar.");
    }
  };
  const [erroServico, setErroServico] = useState<string | null>(null);
  const emitirNfse = useMutation({
    mutationFn: () =>
      api<{ id: string; status: string; erros?: { codigo: string; descricao: string }[] }>("POST", "/v1/nfse", {
        ...(servico!.documento.trim() ? { tomador: { documento: servico!.documento.trim(), nome: servico!.nome.trim() || "Consumidor" } } : {}),
        descricao: servico!.descricao,
        valor: servico!.valor ?? 0,
        ...(servico!.ctribnac.trim() ? { ctribnac: servico!.ctribnac.trim() } : {}),
        iss_retido: !!servico!.issRetido,
        ...(servico!.irrf || servico!.csll ? { retencoes: { ...(servico!.irrf ? { irrf: servico!.irrf } : {}), ...(servico!.csll ? { csll: servico!.csll } : {}) } } : {}),
      }),
    onSuccess: (r) => {
      setServico(null);
      void qc.invalidateQueries({ queryKey: ["notas"] });
      setAberta(r.id);
    },
    onError: (e) => setErroServico(e instanceof ErroApi ? e.message : "Não foi possível emitir."),
  });
  const [motivo, setMotivo] = useState("");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const corrigir = useMutation({
    mutationFn: () => api<{ seq: number }>("POST", `/v1/notas/${aberta}/correcao`, { texto: motivo }),
    onSuccess: (r) => {
      setCorrigindo(false);
      setMotivo("");
      setMsg({ tipo: "ok", texto: `Carta de correção nº ${r.seq} registrada na SEFAZ.` });
      void qc.invalidateQueries({ queryKey: ["nota", aberta] });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível registrar a correção." }),
  });
  const cancelar = useMutation({
    mutationFn: () => api("POST", det.data?.modelo === 57 ? `/v1/cte/${aberta}/cancelar` : `/v1/notas/${aberta}/cancelar`, { motivo }),
    onSuccess: () => {
      setCancelando(false);
      setMotivo("");
      setMsg({ tipo: "ok", texto: "Nota cancelada na SEFAZ." });
      void qc.invalidateQueries({ queryKey: ["notas"] });
      void qc.invalidateQueries({ queryKey: ["nota", aberta] });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível cancelar." }),
  });
  const n = det.data;
  useContextoIa(
    n
      ? {
          tela: "notas",
          titulo: `Notas fiscais · ${nomeModelo(n.modelo)} nº ${n.numero}`,
          dados: { nota: { modelo: n.modelo, numero: n.numero, serie: n.serie, status: n.status, cstat: n.cstat, motivo: n.motivo, protocolo: n.protocolo, total: n.total, ambiente: n.ambiente === 1 ? "produção" : "homologação", eventos: n.eventos } },
          sugestoes:
            n.status === "rejeitada" || n.status === "pendente"
              ? ["Por que a SEFAZ recusou e como resolvo?", "Posso usar o mesmo número de novo?", "O que acontece se eu não emitir essa nota?"]
              : n.status === "autorizada"
                ? ["Até quando posso cancelar esta nota?", "Quando uso carta de correção em vez de cancelar?", "O que muda nesta nota com a reforma tributária?"]
                : ["O que significa esta situação da nota?"],
        }
      : { tela: "notas", titulo: "Notas fiscais", dados: { filtro: filtro || "todas", quantidade: lista.data?.length ?? 0, por_situacao: Object.entries((lista.data ?? []).reduce<Record<string, number>>((m, x) => ((m[x.status] = (m[x.status] ?? 0) + 1), m), {})) }, sugestoes: ["Tenho nota pendente ou rejeitada para resolver?", "Qual a diferença entre NFC-e e NF-e?", "O que muda nas notas com a reforma tributária?"] },
  );

  return (
    <>
      {cte && <EmitirCte aoFechar={(feito) => (setCte(false), feito && setMsg({ tipo: "ok", texto: feito }))} />}
      <Titulo titulo="Notas fiscais" descricao="NFC-e, NF-e, NFS-e e CT-e: situação, XML, devolução e cancelamento." acao={
          <div className="flex flex-wrap gap-2">
            <Exportar
              dados={() => ({
                nome: "Notas fiscais",
                subtitulo: [filtro && `Situação: ${filtro}`, busca.q && `busca "${busca.q}"`].filter(Boolean).join(" · ") || undefined,
                colunas: ["Data", "Modelo", "Série", "Número", "Situação", "Total (R$)", "Chave de acesso", "Protocolo", "Motivo"],
                linhas: (lista.data ?? []).map((n) => [new Date(n.momento).toLocaleString("pt-BR"), nomeModelo(n.modelo), n.serie, n.numero, n.status, n.total / 100, n.chave ?? "", n.protocolo ?? "", n.motivo ?? ""]),
              })}
            />
            <Botao variante="secundario" onClick={() => setInutilizando(true)}>
              Inutilizar numeração
            </Botao>
            <Botao variante="secundario" onClick={() => (setMsg(null), setCte(true))}>Emitir CT-e</Botao>
            <Botao onClick={() => (setMsg(null), setServico({ documento: "", nome: "", descricao: "", valor: null, ctribnac: "" }))}>Emitir NFS-e</Botao>
          </div>
        }
      />
      <PainelInutilizacao aberto={inutilizando} aoFechar={() => setInutilizando(false)} serieNfce={cfgNum.data?.serie_nfce ?? 1} serieNfe={cfgNum.data?.serie_nfe ?? 1} />
      <Abas abas={ABAS} atual="/notas" />
      <AvisosFiscais aoInutilizar={() => setInutilizando(true)} aoVer={(s) => setFiltro(s)} />
      <BuscaDaLista busca={busca} placeholder="Buscar por produto, código, cliente, número ou chave" />
      <div className="mb-6 flex flex-wrap gap-2">
        {FILTROS.map(([v, nome]) => (
          <button key={v} onClick={() => setFiltro(v)} className={cn("h-11 rounded-xl border px-4 text-sm font-medium transition-all", filtro === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300")}>
            {nome}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-3">
        {(lista.data ?? []).map((x) => (
          <Linha key={x.id} aoClicar={() => (setMsg(null), setCancelando(false), setAberta(x.id))}>
            <div className="min-w-0">
              <div className="truncate font-medium">
                {nomeModelo(x.modelo)} nº {x.numero} <span className="text-zinc-400">· série {x.serie}</span>
                {x.ambiente === 2 && <span className="ml-2 text-xs font-normal text-amber-700">homologação</span>}
              </div>
              <div className="truncate text-sm text-zinc-500">
                {new Date(x.momento).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                {x.status === "rejeitada" && x.motivo ? ` · ${x.motivo}` : ""}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Selo tom={SITUACAO[x.status]?.tom ?? "neutro"}>{SITUACAO[x.status]?.nome ?? x.status}</Selo>
              <span className={cn("w-28 text-right font-semibold tabular-nums", x.status === "cancelada" && "text-zinc-400 line-through")}>{reais(x.total)}</span>
            </div>
          </Linha>
        ))}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>Nenhuma nota {filtro ? "nessa situação" : "emitida ainda"}.</Vazio>}
        {lista.isError && <Aviso>{lista.error instanceof ErroApi ? lista.error.message : "Falha ao carregar."}</Aviso>}
      </div>

      <PainelLateral
        aberto={!!servico}
        titulo="Emitir NFS-e (nota de serviço)"
        aoFechar={() => (setServico(null), setErroServico(null))}
        rodape={
          <Botao tamanho="lg" carregando={emitirNfse.isPending} disabled={!servico || servico.descricao.trim().length < 5 || !servico.valor} onClick={() => (setErroServico(null), emitirNfse.mutate())}>
            Emitir na Sefin Nacional
          </Botao>
        }
      >
        {servico && (
          <div className="flex flex-col gap-5">
            {erroServico && <Aviso>{erroServico}</Aviso>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo rotulo="CPF ou CNPJ do cliente" inputMode="numeric" ajuda="Opcional para pessoa física." value={servico.documento} onChange={(e) => setServico({ ...servico, documento: e.target.value })} autoFocus />
              <Campo rotulo="Nome do cliente" value={servico.nome} onChange={(e) => setServico({ ...servico, nome: e.target.value })} />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="desc-servico" className="text-sm font-medium text-zinc-800">
                O que foi feito
              </label>
              <textarea id="desc-servico" rows={4} value={servico.descricao} onChange={(e) => setServico({ ...servico, descricao: e.target.value })} className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-[15px] shadow-xs focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100" />
            </div>
            <CampoDinheiro rotulo="Valor do serviço" valor={servico.valor} aoMudar={(v) => setServico({ ...servico, valor: v })} />
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Campo rotulo="Código do serviço (tributação nacional)" inputMode="numeric" maxLength={6} placeholder="usa o padrão da configuração" value={servico.ctribnac} onChange={(e) => setServico({ ...servico, ctribnac: e.target.value })} />
              </div>
              <div className="pb-3">
                <PerguntaCampo pergunta={`Qual código de tributação nacional (cTribNac) da NFS-e uso para este serviço: "${servico.descricao || "descreva o serviço"}"?`} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Botao variante="secundario" disabled={!/^\d{6}$/.test(servico.ctribnac)} onClick={() => void consultarIss()}>
                Consultar ISS da prefeitura
              </Botao>
              {paramIss && <span className="text-zinc-600">{paramIss}</span>}
            </div>
            <div className="flex flex-col gap-4 rounded-2xl border border-zinc-200 p-4">
              <div className="text-[15px] font-medium">Retenções (quando o cliente é empresa)</div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    [false, "ISS por minha conta"],
                    [true, "Cliente retém o ISS"],
                  ] as const
                ).map(([v, n]) => (
                  <button key={n} type="button" onClick={() => setServico({ ...servico, issRetido: v })} className={cn("h-10 rounded-xl border px-4 text-sm font-medium", !!servico.issRetido === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700")}>
                    {n}
                  </button>
                ))}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <CampoDinheiro rotulo="IRRF retido" valor={servico.irrf ?? null} aoMudar={(v) => setServico({ ...servico, irrf: v })} ajuda="Regime normal" />
                <CampoDinheiro rotulo="CSLL retida" valor={servico.csll ?? null} aoMudar={(v) => setServico({ ...servico, csll: v })} ajuda="Regime normal" />
              </div>
            </div>
          </div>
        )}
      </PainelLateral>

      <PainelLateral
        aberto={!!aberta}
        titulo={n ? `${nomeModelo(n.modelo)} nº ${n.numero}` : "Nota"}
        aoFechar={() => setAberta(null)}
        rodape={
          n && !cancelando && !devolvendo && !corrigindo ? (
            <>
              {n.status === "autorizada" && n.finalidade !== 4 && (
                <Botao variante="secundario" onClick={() => (setMsg(null), setMotivo(""), setDevolvendo(true))}>
                  Devolução
                </Botao>
              )}
              {n.status === "autorizada" && n.modelo === 55 && (
                <Botao variante="secundario" onClick={() => (setMsg(null), setMotivo(""), setCorrigindo(true))}>
                  Carta de correção
                </Botao>
              )}
              {n.tem_xml && (n.modelo === 55 || (n.modelo === 0 && n.status !== "rejeitada" && n.status !== "pendente")) && (
                <Botao variante="secundario" onClick={() => void baixarArquivo(`/v1/notas/${n.id}?pdf=1`, "", true).catch((e: Error) => setMsg({ tipo: "erro", texto: e.message }))}>
                  {n.modelo === 0 ? "DANFSe (PDF)" : "DANFE (PDF)"}
                </Botao>
              )}
              {n.tem_xml && (
                <Botao variante="secundario" onClick={() => void baixarXml(n.id, n.chave).catch((e: Error) => setMsg({ tipo: "erro", texto: e.message }))}>
                  Baixar XML
                </Botao>
              )}
              {n.status === "autorizada" && (
                <Botao variante="perigo" onClick={() => setCancelando(true)}>
                  Cancelar nota
                </Botao>
              )}
            </>
          ) : undefined
        }
      >
        {n && (
          <div className="flex flex-col gap-6">
            {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
            <div className="flex items-center gap-3">
              <Selo tom={SITUACAO[n.status]?.tom ?? "neutro"}>{SITUACAO[n.status]?.nome ?? n.status}</Selo>
              <span className="text-2xl font-bold tabular-nums">{reais(n.total)}</span>
            </div>
            {n.motivo && n.status !== "autorizada" && <Aviso tipo={n.status === "pendente" ? "info" : "erro"}>{n.cstat ? `${n.cstat} · ` : ""}{n.motivo}</Aviso>}
            <dl className="grid gap-3 text-[15px]">
              <div>
                <dt className="text-sm text-zinc-500">Chave de acesso</dt>
                <dd className="font-mono text-sm tracking-tight">{chaveEmBlocos(n.chave)}</dd>
              </div>
              {n.protocolo && (
                <div>
                  <dt className="text-sm text-zinc-500">Protocolo</dt>
                  <dd className="tabular-nums">{n.protocolo}</dd>
                </div>
              )}
              <div>
                <dt className="text-sm text-zinc-500">Emitida em</dt>
                <dd>{new Date(n.momento).toLocaleString("pt-BR")} · {n.ambiente === 1 ? "produção" : "homologação (sem valor fiscal)"}</dd>
              </div>
            </dl>
            {n.eventos.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="text-sm font-medium">Eventos</div>
                {n.eventos.map((e) => (
                  <div key={e.id} className="rounded-xl border border-zinc-200 px-4 py-3 text-sm">
                    <div className="font-medium">
                      {e.tipo === "cancelamento" ? `Cancelamento · ${e.cstat}` : `Carta de correção nº ${e.seq} · ${e.protocolo ? `protocolo ${e.protocolo}` : `recusada (${e.cstat})`}`}
                    </div>
                    <div className="text-zinc-500">{e.texto}</div>
                  </div>
                ))}
              </div>
            )}
            {n.finalidade === 4 && <Aviso tipo="info">Nota de devolução da chave {chaveEmBlocos(n.ref_chave)}.</Aviso>}
            {devolvendo && (
              <FormDevolucao
                tipo="venda"
                origemId={n.id}
                itens={n.itens ?? []}
                texto="Emite a NF-e de devolução (o cliente precisa de CPF/CNPJ e endereço). Deixe a quantidade de cada item que volta; 0 para o que fica. O estoque volta quando a SEFAZ autorizar."
                aoVoltar={() => setDevolvendo(false)}
                aoConcluir={(r) => {
                  setDevolvendo(false);
                  setMsg(r.status === "autorizada" ? { tipo: "ok", texto: "Nota de devolução autorizada. O estoque voltou." } : { tipo: "erro", texto: r.motivo ?? "A devolução ficou pendente." });
                }}
              />
            )}
            {corrigindo && (
              <div className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
                <p className="text-sm text-zinc-600">A carta corrige texto da nota (endereço, transporte, observação, CFOP de natureza). Não corrige valor, imposto, quantidade, quem comprou nem a data: para isso, cancele e emita de novo. A última carta vale no lugar das anteriores.</p>
                <div className="flex flex-col gap-2">
                  <label htmlFor="texto-cce" className="text-sm font-medium text-zinc-800">
                    O que está errado e como fica
                  </label>
                  <textarea id="texto-cce" rows={4} value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-[15px] shadow-xs focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100" />
                  <div className="flex items-center gap-2 text-sm text-zinc-500">
                    Na dúvida se dá para corrigir? <PerguntaCampo pergunta="O que posso e o que não posso corrigir com carta de correção na NF-e?" />
                  </div>
                </div>
                <div className="flex gap-2">
                  <Botao carregando={corrigir.isPending} disabled={motivo.trim().length < 15} onClick={() => corrigir.mutate()}>
                    Enviar carta de correção
                  </Botao>
                  <Botao variante="fantasma" onClick={() => setCorrigindo(false)}>
                    Voltar
                  </Botao>
                </div>
              </div>
            )}
            {cancelando && (
              <div className="flex flex-col gap-4 rounded-2xl border border-red-200 bg-red-50/50 p-4">
                <Campo rotulo="Motivo do cancelamento" ajuda="Pelo menos 15 letras. Vai para a SEFAZ." value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus />
                <div className="flex gap-2">
                  <Botao variante="perigo" carregando={cancelar.isPending} disabled={motivo.trim().length < 15} onClick={() => cancelar.mutate()}>
                    Confirmar cancelamento
                  </Botao>
                  <Botao variante="fantasma" onClick={() => setCancelando(false)}>
                    Voltar
                  </Botao>
                </div>
              </div>
            )}
          </div>
        )}
      </PainelLateral>
    </>
  );
}

// ---------- configuração fiscal da loja ----------

interface Config {
  cnpj: string | null;
  ie: string | null;
  regime: string | null;
  endereco: { logradouro: string; numero: string; complemento?: string | null; bairro: string; cMun: string; municipio: string; uf: string; cep: string } | null;
  razao_social: string | null;
  ambiente: 1 | 2;
  serie_nfce: number;
  proximo_nfce: number;
  csc_id: string | null;
  tem_csc: boolean;
  certificado: { titular: string; validade: number; dias_para_vencer: number } | null;
  tp_regime_ibscbs: 1 | 2 | 3 | 4 | null;
  nfse: { ambiente?: 1 | 2; im: string | null; serie_dps: number; proximo_dps: number; ctribnac_padrao: string | null; cnbs_padrao: string | null; aliq_iss_bp: number | null; ptottribsn_bp: number | null };
}

const REGIMES = [
  { valor: "mei", nome: "MEI" },
  { valor: "simples", nome: "Simples Nacional" },
  { valor: "simples_excesso", nome: "Simples (excesso de sublimite)" },
  { valor: "presumido", nome: "Lucro Presumido" },
  { valor: "real", nome: "Lucro Real" },
] as const;

/** tpRegimeIBSCBS (NT 2026.005): só aparece para quem tem escolha a fazer. */
function opcoesTpRegime(regime: string) {
  if (regime === "simples" || regime === "simples_excesso")
    return [
      { valor: "", nome: "Não: IBS/CBS dentro do DAS (padrão)" },
      { valor: "1", nome: "Sim: optei pelo regime regular do IBS/CBS" },
    ];
  if (regime === "presumido" || regime === "real")
    return [
      { valor: "", nome: "Sem opção pendente (padrão)" },
      { valor: "2", nome: "Opção pendente pelo Simples, sem regime regular" },
      { valor: "3", nome: "Opção pendente pelo Simples (excesso), sem regime regular" },
      { valor: "4", nome: "Opção pendente pelo Simples, com regime regular" },
    ];
  return null;
}

export function ConfigFiscal() {
  const { eu } = useSessao();
  /** Só quem tem a tela "Configuração fiscal" altera (certificado, CSC, séries, ambiente); os outros só veem. */
  const podeAlterar = eu.usuario.dono || eu.telas.includes("config_fiscal");
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["fiscal-config"], queryFn: () => api<Config>("GET", "/v1/fiscal/config") });
  const [f, setF] = useState<Record<string, string>>({});
  const [regime, setRegime] = useState("simples");
  const [tpRegime, setTpRegime] = useState("");
  const [ambiente, setAmbiente] = useState<1 | 2>(2);
  const [ambienteNfse, setAmbienteNfse] = useState<1 | 2>(2);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro" | "info"; texto: string } | null>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [senhaCert, setSenhaCert] = useState("");

  useEffect(() => {
    const c = cfg.data;
    if (!c) return;
    const e = c.endereco;
    setF({
      cnpj: c.cnpj ?? "",
      ie: c.ie ?? "",
      razao_social: c.razao_social ?? "",
      logradouro: e?.logradouro ?? "",
      numero: e?.numero ?? "",
      complemento: e?.complemento ?? "",
      bairro: e?.bairro ?? "",
      cMun: e?.cMun ?? "",
      municipio: e?.municipio ?? "",
      uf: e?.uf ?? "",
      cep: e?.cep ?? "",
      serie_nfce: String(c.serie_nfce),
      proximo_nfce: String(c.proximo_nfce),
      csc_id: c.csc_id ?? "",
      csc: "",
      im: c.nfse?.im ?? "",
      ctribnac_padrao: c.nfse?.ctribnac_padrao ?? "",
      cnbs_padrao: c.nfse?.cnbs_padrao ?? "",
      aliq_iss: bpParaPercentual(c.nfse?.aliq_iss_bp),
      ptottribsn: bpParaPercentual(c.nfse?.ptottribsn_bp),
    });
    setRegime(c.regime ?? "simples");
    setTpRegime(c.tp_regime_ibscbs ? String(c.tp_regime_ibscbs) : "");
    setAmbiente(c.ambiente);
    setAmbienteNfse(c.nfse?.ambiente === 1 ? 1 : 2);
  }, [cfg.data]);

  const campo = (k: string, rotulo: string, extra: Record<string, unknown> = {}) => <Campo rotulo={rotulo} value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} />;

  const salvar = useMutation({
    mutationFn: () =>
      api("PUT", "/v1/fiscal/config", {
        cnpj: f.cnpj,
        ie: f.ie ?? "",
        regime,
        tp_regime_ibscbs: tpRegime && opcoesTpRegime(regime)?.some((o) => o.valor === tpRegime) ? Number(tpRegime) : null,
        razao_social: f.razao_social,
        endereco: { logradouro: f.logradouro, numero: f.numero, complemento: f.complemento || null, bairro: f.bairro, cMun: f.cMun, municipio: f.municipio, uf: (f.uf ?? "").toUpperCase(), cep: f.cep },
        ambiente,
        ambiente_nfse: ambienteNfse,
        serie_nfce: Number(f.serie_nfce || 1),
        proximo_nfce: Number(f.proximo_nfce || 1),
        csc_id: f.csc_id || null,
        im: (f.im ?? "").trim() || null,
        ctribnac_padrao: (f.ctribnac_padrao ?? "").trim() || null,
        cnbs_padrao: (f.cnbs_padrao ?? "").trim() || null,
        aliq_iss_bp: percentualParaBp(f.aliq_iss ?? "") ?? null,
        ptottribsn_bp: percentualParaBp(f.ptottribsn ?? "") ?? null,
        ...(f.csc ? { csc: f.csc } : {}),
      }),
    onSuccess: () => {
      setMsg({ tipo: "ok", texto: "Dados fiscais salvos." });
      void qc.invalidateQueries({ queryKey: ["fiscal-config"] });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  const enviarCert = useMutation({
    mutationFn: async () => api<{ titular: string; dias_para_vencer: number }>("POST", "/v1/fiscal/certificado", { pfx_base64: await arquivoBase64(arquivo!), senha: senhaCert }),
    onSuccess: (r) => {
      setArquivo(null);
      setSenhaCert("");
      setMsg({ tipo: "ok", texto: `Certificado de ${r.titular} instalado. Vence em ${r.dias_para_vencer} dias.` });
      void qc.invalidateQueries({ queryKey: ["fiscal-config"] });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível instalar o certificado." }),
  });

  const c = cfg.data;
  const pronto = !!(c?.cnpj && c.endereco && c.tem_csc && c.certificado);
  useContextoIa({
    tela: "notas",
    titulo: "Configuração fiscal",
    dados: c ? { pronta: pronto, regime, ambiente: ambiente === 1 ? "produção" : "homologação", tem_ie: !!c.ie, uf: c.endereco?.uf ?? null, tem_csc: c.tem_csc, certificado_vence_em_dias: c.certificado?.dias_para_vencer ?? null, proxima_nfce: c.proximo_nfce } : undefined,
    sugestoes: ["O que falta para eu emitir NFC-e?", "Qual regime tributário é o meu e o que muda na reforma?", "Onde eu gero o CSC na SEFAZ?"],
  });
  return (
    <>
      <Titulo titulo="Notas fiscais" descricao="Dados da loja para emitir NFC-e direto na SEFAZ." />
      <Abas abas={ABAS} atual="/notas/config" />
      {!podeAlterar && (
        <div className="mb-6">
          <Aviso tipo="info">Você vê a configuração, mas quem altera é o dono ou quem tem a tela Configuração fiscal.</Aviso>
        </div>
      )}
      {cfg.isError && <Aviso>{cfg.error instanceof ErroApi ? cfg.error.message : "Falha ao carregar."}</Aviso>}
      {msg && (
        <div className="mb-6">
          <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>
        </div>
      )}
      {c && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <Cartao>
            <div className="text-sm text-zinc-500">Emissão</div>
            <div className={cn("mt-1 text-xl font-bold", pronto ? "text-emerald-700" : "text-amber-700")}>{pronto ? "Pronta" : "Falta configurar"}</div>
          </Cartao>
          <Cartao>
            <div className="text-sm text-zinc-500">Certificado digital</div>
            <div className="mt-1 text-xl font-bold">{c.certificado ? `${c.certificado.dias_para_vencer} dias` : "Não enviado"}</div>
            {c.certificado && <div className="truncate text-sm text-zinc-500">{c.certificado.titular}</div>}
          </Cartao>
          <Cartao>
            <div className="text-sm text-zinc-500">Próxima NFC-e</div>
            <div className="mt-1 text-xl font-bold tabular-nums">
              nº {c.proximo_nfce} · série {c.serie_nfce}
            </div>
          </Cartao>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Cartao className="flex flex-col gap-5">
          <div className="text-lg font-semibold">Empresa</div>
          {campo("razao_social", "Razão social")}
          <div className="grid gap-4 sm:grid-cols-2">
            {campo("cnpj", "CNPJ", { inputMode: "numeric" })}
            {campo("ie", "Inscrição estadual", { inputMode: "numeric" })}
          </div>
          <div className="flex items-center gap-2 text-sm text-zinc-500">
            Na dúvida sobre o regime? <PerguntaCampo pergunta={`Como sei se minha empresa é ${REGIMES.find((r) => r.valor === regime)?.nome} e o que isso muda nas notas e na reforma tributária?`} />
          </div>
          <Seletor
            rotulo="Regime tributário"
            valor={regime}
            opcoes={REGIMES}
            aoMudar={(r) => {
              setRegime(r);
              setTpRegime("");
            }}
          />
          {opcoesTpRegime(regime) && (
            <div className="flex flex-col gap-2">
              <Seletor rotulo="Reforma: regime do IBS/CBS" valor={tpRegime} opcoes={opcoesTpRegime(regime)!} aoMudar={setTpRegime} />
              <div className="flex items-center gap-2 text-sm text-zinc-500">
                Vai na nota como tpRegimeIBSCBS. <PerguntaCampo pergunta={`Minha empresa é ${REGIMES.find((r) => r.valor === regime)?.nome}. Vale a pena optar pelo regime regular do IBS e da CBS? O que muda na nota e no crédito dos meus clientes?`} />
              </div>
            </div>
          )}
          <Seletor
            rotulo="Ambiente da NF-e e NFC-e"
            valor={ambiente}
            opcoes={[
              { valor: 2 as const, nome: "Homologação (teste)" },
              ...(eu.usuario.dono ? [{ valor: 1 as const, nome: "Produção (vale de verdade)" }] : []),
            ]}
            aoMudar={setAmbiente}
          />
        </Cartao>
        <Cartao className="flex flex-col gap-5">
          <div className="text-lg font-semibold">Endereço</div>
          <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
            {campo("logradouro", "Rua")}
            {campo("numero", "Número")}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {campo("complemento", "Complemento")}
            {campo("bairro", "Bairro")}
          </div>
          <div className="grid gap-4 sm:grid-cols-[1fr_80px]">
            {campo("municipio", "Cidade")}
            {campo("uf", "UF", { maxLength: 2 })}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {campo("cep", "CEP", { inputMode: "numeric" })}
            {campo("cMun", "Código IBGE da cidade", { inputMode: "numeric", ajuda: "7 números (Goiânia: 5208707)" })}
          </div>
        </Cartao>
        <Cartao className="flex flex-col gap-5">
          <div className="flex items-center gap-2 text-lg font-semibold">
            NFC-e <PerguntaCampo pergunta="O que é o CSC da NFC-e e como gero o meu no portal da SEFAZ?" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {campo("serie_nfce", "Série", { inputMode: "numeric" })}
            {campo("proximo_nfce", "Próximo número", { inputMode: "numeric" })}
          </div>
          <div className="grid gap-4 sm:grid-cols-[120px_1fr]">
            {campo("csc_id", "ID do CSC", { inputMode: "numeric" })}
            {campo("csc", "CSC (código da NFC-e)", { type: "password", autoComplete: "off", placeholder: c?.tem_csc ? "já cadastrado — deixe em branco para manter" : "gerado no portal da SEFAZ" })}
          </div>
          <Botao tamanho="lg" disabled={!podeAlterar} carregando={salvar.isPending} onClick={() => (setMsg(null), salvar.mutate())}>
            Salvar dados fiscais
          </Botao>
        </Cartao>
        <Cartao className="flex flex-col gap-5">
          <div className="flex items-center gap-2 text-lg font-semibold">
            Nota de serviço (NFS-e Nacional) <PerguntaCampo pergunta="Como descubro o código de tributação nacional e a NBS do meu serviço na NFS-e Nacional?" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {campo("im", "Inscrição municipal")}
            {campo("ctribnac_padrao", "Código do serviço padrão", { inputMode: "numeric", maxLength: 6, ajuda: "Tributação nacional, 6 números" })}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {campo("cnbs_padrao", "NBS", { inputMode: "numeric", maxLength: 9 })}
            {campo("aliq_iss", "ISS (%)", { inputMode: "decimal", ajuda: "Regime normal" })}
            {campo("ptottribsn", "Simples aprox. (%)", { inputMode: "decimal", ajuda: "Alíquota efetiva do Simples" })}
          </div>
          <Seletor
            rotulo="Ambiente da NFS-e"
            valor={ambienteNfse}
            opcoes={[
              { valor: 2 as const, nome: "Homologação (teste)" },
              ...(eu.usuario.dono ? [{ valor: 1 as const, nome: "Produção (vale de verdade)" }] : []),
            ]}
            aoMudar={setAmbienteNfse}
          />
          <p className="text-sm text-zinc-500">Homologação serve para testar com o seu certificado: a nota vai para a Receita, mas não tem valor fiscal.</p>
          <p className="text-sm text-zinc-500">Próxima DPS: nº {c?.nfse?.proximo_dps ?? 1} · série {c?.nfse?.serie_dps ?? 1}. Não precisa de inscrição estadual nem de CSC.</p>
        </Cartao>
        {eu.usuario.dono && (
          <Cartao className="flex flex-col gap-5">
            <div className="text-lg font-semibold">Certificado digital A1</div>
            <label className="flex h-24 cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 text-sm text-zinc-600 hover:border-zinc-400">
              <input type="file" accept=".pfx,.p12" className="hidden" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
              {arquivo ? arquivo.name : "Escolher arquivo .pfx"}
            </label>
            <Campo rotulo="Senha do certificado" type="password" autoComplete="off" value={senhaCert} onChange={(e) => setSenhaCert(e.target.value)} />
            <Botao tamanho="lg" variante="secundario" disabled={!podeAlterar || !arquivo || !senhaCert} carregando={enviarCert.isPending} onClick={() => (setMsg(null), enviarCert.mutate())}>
              Instalar certificado
            </Botao>
            <p className="text-sm text-zinc-500">O arquivo e a senha ficam cifrados no servidor e só são usados para assinar as notas.</p>
          </Cartao>
        )}
      </div>
    </>
  );
}

// ---------- modelos tributários ----------

interface Perfil {
  icms: string;
  aliq_icms_bp?: number;
  reducao_bc_bp?: number;
  cbenef?: string;
  credito_sn_bp?: number;
  mva_bp?: number;
  aliq_icms_st_bp?: number;
  pis_cofins: string;
  origem?: number;
  aprox_federal_bp?: number;
  aprox_estadual_bp?: number;
  cst_ibscbs?: string;
  cclass_trib?: string;
  reducao_ibscbs_bp?: number;
}
interface Modelo {
  id: string;
  nome: string;
  perfil: Perfil;
  padrao: boolean;
  /** quantos produtos usam (o padrão soma os sem modelo) */
  produtos?: number;
  sem_modelo?: number;
}

const ICMS = [
  { valor: "tributado", nome: "Tributado" },
  { valor: "st_anterior", nome: "ST já recolhida" },
  { valor: "substituto", nome: "Retém ST" },
  { valor: "reducao", nome: "Base reduzida" },
  { valor: "isento", nome: "Isento" },
  { valor: "nao_tributado", nome: "Não tributado" },
  { valor: "imune", nome: "Imune" },
] as const;
const PIS = [
  { valor: "tributado", nome: "Tributado" },
  { valor: "monofasico", nome: "Monofásico" },
  { valor: "aliquota_zero", nome: "Alíquota zero" },
  { valor: "isento", nome: "Isento" },
] as const;
const ORIGEM = [
  { valor: 0, nome: "0 · Nacional" },
  { valor: 1, nome: "1 · Importado direto" },
  { valor: 2, nome: "2 · Importado comprado no Brasil" },
  { valor: 3, nome: "3 · Nacional, 40% a 70% importado" },
  { valor: 4, nome: "4 · Nacional, processo básico (PPB)" },
  { valor: 5, nome: "5 · Nacional, até 40% importado" },
  { valor: 6, nome: "6 · Importado direto, sem similar" },
  { valor: 7, nome: "7 · Importado no Brasil, sem similar" },
  { valor: 8, nome: "8 · Nacional, mais de 70% importado" },
] as const;

/** CST do IBS e da CBS mais usados no comércio (o "outro" deixa digitar qualquer um). */
const CST_IBSCBS = [
  { valor: "000", nome: "000 · Tributação integral" },
  { valor: "200", nome: "200 · Alíquota reduzida" },
  { valor: "410", nome: "410 · Imunidade / não incidência" },
  { valor: "620", nome: "620 · Monofásica" },
] as const;

/** Explicações curtas dos campos do modelo (o "?" ao lado do nome). */
const EXPLICA: Record<string, string> = {
  aliq_icms_bp: "A alíquota do ICMS do seu estado para este tipo de produto (ex.: 19% em Goiás para a maioria das mercadorias). Para Simples Nacional, quase sempre fica em branco.",
  reducao_bc_bp: "Quando a lei manda calcular o ICMS sobre só uma parte do preço (ex.: 33,33% de redução na base de alguns alimentos).",
  mva_bp: "Margem de Valor Agregado: o percentual que a lei soma ao preço para calcular o ICMS-ST que você retém. Vem do convênio ou protocolo do produto.",
  aliq_icms_st_bp: "Alíquota interna do ICMS usada no cálculo da substituição tributária.",
  credito_sn_bp: "Simples Nacional: o percentual de crédito de ICMS que o seu cliente pode aproveitar. Seu contador informa (está no PGDAS).",
  aprox_federal_bp: "Lei da Transparência: o quanto de imposto federal vai no preço, só para mostrar no cupom (tabela do IBPT).",
  aprox_estadual_bp: "Lei da Transparência: o quanto de imposto estadual vai no preço, só para mostrar no cupom (tabela do IBPT).",
  reducao_ibscbs_bp: "Redução da alíquota do IBS e da CBS prevista na reforma: 30% (alguns serviços profissionais), 60% (saúde, educação, alimentos) ou 100% (cesta básica nacional).",
};

const PCT: [keyof Perfil, string, string[]][] = [
  ["aliq_icms_bp", "Alíquota ICMS (%)", ["tributado", "reducao", "substituto"]],
  ["reducao_bc_bp", "Redução da base (%)", ["reducao"]],
  ["mva_bp", "MVA (%)", ["substituto"]],
  ["aliq_icms_st_bp", "Alíquota ICMS-ST (%)", ["substituto"]],
  ["credito_sn_bp", "Crédito do Simples (%)", ["tributado", "reducao", "substituto"]],
  ["aprox_federal_bp", "Tributos federais aprox. (%)", []],
  ["aprox_estadual_bp", "Tributos estaduais aprox. (%)", []],
  ["reducao_ibscbs_bp", "Redução IBS/CBS (%)", []],
];

export function ModelosTributarios() {
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ["modelos"], queryFn: () => api<Modelo[]>("GET", "/v1/fiscal/modelos") });
  const [editando, setEditando] = useState<Modelo | "novo" | null>(null);
  const [nome, setNome] = useState("");
  const [icms, setIcms] = useState("tributado");
  const [pis, setPis] = useState("tributado");
  const [origem, setOrigem] = useState(0);
  const [padrao, setPadrao] = useState(false);
  const [reforma, setReforma] = useState({ cst: "", cclass: "" });
  const [pcts, setPcts] = useState<Record<string, string>>({});
  const [cbenef, setCbenef] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  // GO, PR, RJ, RS, SC e DF recusam a nota (rejeição 930) sem o cBenef quando o ICMS tem benefício
  const pedeCbenef = ["reducao", "isento", "nao_tributado", "imune", "suspenso"].includes(icms);

  const abrir = (m: Modelo | "novo") => {
    setErro(null);
    setEditando(m);
    const p = m === "novo" ? ({ icms: "tributado", pis_cofins: "tributado" } as Perfil) : m.perfil;
    setNome(m === "novo" ? "" : m.nome);
    setIcms(p.icms);
    setPis(p.pis_cofins);
    setOrigem(p.origem ?? 0);
    setCbenef(p.cbenef ?? "");
    setReforma({ cst: p.cst_ibscbs ?? "", cclass: p.cclass_trib ?? "" });
    setPadrao(m === "novo" ? (lista.data ?? []).length === 0 : m.padrao);
    setPcts(Object.fromEntries(PCT.map(([k]) => [k, bpParaPercentual(p[k] as number | undefined)])));
  };

  useContextoIa(
    editando
      ? {
          tela: "notas",
          titulo: `Modelo tributário · ${nome || "novo"}`,
          dados: { modelo: { nome, icms, pis_cofins: pis, origem, percentuais: pcts, padrao } },
          sugestoes: ["Este modelo está certo para revenda no Simples?", "Quando uso ST já recolhida?", "Qual cClassTrib este tipo de produto terá na reforma?"],
        }
      : { tela: "notas", titulo: "Modelos tributários", dados: { modelos: (lista.data ?? []).map((m) => ({ nome: m.nome, icms: m.perfil.icms, pis_cofins: m.perfil.pis_cofins, padrao: m.padrao })) }, sugestoes: ["Quais modelos tributários eu preciso criar?", "O que é monofásico no PIS/COFINS?", "Como a reforma muda a tributação dos meus produtos?"] },
  );

  const salvar = useMutation({
    mutationFn: () => {
      const perfil: Record<string, unknown> = { icms, pis_cofins: pis, origem };
      if (pedeCbenef && cbenef.trim()) perfil.cbenef = cbenef.trim().toUpperCase();
      if (reforma.cst.trim() && reforma.cst !== "0") perfil.cst_ibscbs = reforma.cst.trim();
      if (reforma.cclass.trim()) perfil.cclass_trib = reforma.cclass.trim();
      for (const [k, rot, quando] of PCT) {
        if (quando.length && !quando.includes(icms)) continue;
        const v = percentualParaBp(pcts[k] ?? "");
        if (v === null) throw new Error(`${rot}: número inválido.`);
        if (v !== undefined) perfil[k] = v;
      }
      const corpo = { nome, perfil, padrao };
      return editando === "novo" ? api("POST", "/v1/fiscal/modelos", corpo) : api("PUT", `/v1/fiscal/modelos/${(editando as Modelo).id}`, corpo);
    },
    onSuccess: () => {
      setEditando(null);
      void qc.invalidateQueries({ queryKey: ["modelos"] });
    },
    onError: (e) => setErro(e instanceof Error ? e.message : "Não foi possível salvar."),
  });

  return (
    <>
      <Titulo
        titulo="Notas fiscais"
        descricao="Como cada grupo de produto é tributado. Confira com o seu contador antes de emitir em produção."
        acao={<Botao onClick={() => abrir("novo")}>Novo modelo</Botao>}
      />
      <Abas abas={ABAS} atual="/notas/modelos" />
      {lista.isSuccess && <CatalogoDoRamo semModelo={lista.data.find((m) => m.padrao)?.sem_modelo ?? 0} temModelos={lista.data.length > 0} />}
      <div className="flex flex-col gap-3">
        {(lista.data ?? []).map((m) => (
          <Linha key={m.id} aoClicar={() => abrir(m)}>
            <div className="min-w-0">
              <div className="truncate font-medium">{m.nome}</div>
              <div className="truncate text-sm text-zinc-500">
                ICMS {ICMS.find((x) => x.valor === m.perfil.icms)?.nome.toLowerCase()}
                {m.perfil.aliq_icms_bp ? ` ${bpParaPercentual(m.perfil.aliq_icms_bp)}%` : ""} · PIS/COFINS {PIS.find((x) => x.valor === m.perfil.pis_cofins)?.nome.toLowerCase()}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-sm text-zinc-500">{m.produtos ?? 0} produto{m.produtos === 1 ? "" : "s"}</span>
              {m.padrao && <Selo tom="marca">Padrão</Selo>}
            </div>
          </Linha>
        ))}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>Nenhum modelo ainda. Crie o primeiro: ele vira o padrão dos produtos.</Vazio>}
      </div>
      <PainelLateral
        aberto={!!editando}
        titulo={editando === "novo" ? "Novo modelo tributário" : "Modelo tributário"}
        aoFechar={() => setEditando(null)}
        rodape={
          <Botao tamanho="lg" carregando={salvar.isPending} disabled={nome.trim().length < 2} onClick={() => (setErro(null), salvar.mutate())}>
            Salvar modelo
          </Botao>
        }
      >
        <div className="flex flex-col gap-6">
          {erro && <Aviso>{erro}</Aviso>}
          <Campo rotulo="Nome" placeholder="Ex.: Revenda, Bebidas com ST, Hortifrúti" value={nome} onChange={(e) => setNome(e.target.value)} />
          <div className="flex items-center gap-2 text-sm text-zinc-500">
            Qual escolher? <PerguntaCampo pergunta={`No ICMS, quando o produto é "${ICMS.find((x) => x.valor === icms)?.nome}"? Explique com exemplos de comércio.`} />
          </div>
          <Seletor rotulo="ICMS" valor={icms} opcoes={ICMS} aoMudar={setIcms} />
          <div className="grid gap-4 sm:grid-cols-2">
            {PCT.filter(([, , q]) => q.length && q.includes(icms)).map(([k, rot]) => (
              <Campo key={k} rotulo={rot} inputMode="decimal" explica={EXPLICA[k] ? { texto: EXPLICA[k]!, pergunta: `Qual ${rot.replace(" (%)", "")} usar para "${nome || "este modelo"}" na minha empresa?` } : undefined} value={pcts[k] ?? ""} onChange={(e) => setPcts({ ...pcts, [k]: e.target.value })} />
            ))}
          </div>
          {pedeCbenef && (
            <Campo
              rotulo="Código de benefício fiscal (cBenef)"
              placeholder="Ex.: GO821005"
              maxLength={10}
              value={cbenef}
              onChange={(e) => setCbenef(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ""))}
              ajuda="Goiás, Paraná, Rio de Janeiro, Rio Grande do Sul, Santa Catarina e DF exigem na nota quando o ICMS tem redução, isenção ou não incidência. O contador passa o código da tabela da SEFAZ."
              explica={{ texto: "Sem esse código, a SEFAZ desses estados recusa a nota (rejeição 930).", pergunta: `Qual cBenef usar para "${nome || "este modelo"}" com ICMS ${icms}?` }}
            />
          )}
          <Seletor rotulo="PIS e COFINS" valor={pis} opcoes={PIS} aoMudar={setPis} />
          <Seletor rotulo="Origem da mercadoria" valor={origem} opcoes={ORIGEM} aoMudar={setOrigem} />
          <div className="grid gap-4 sm:grid-cols-2">
            {PCT.filter(([k, , q]) => !q.length && k !== "reducao_ibscbs_bp").map(([k, rot]) => (
              <Campo key={k} rotulo={rot} inputMode="decimal" explica={EXPLICA[k] ? { texto: EXPLICA[k]! } : undefined} value={pcts[k] ?? ""} onChange={(e) => setPcts({ ...pcts, [k]: e.target.value })} />
            ))}
          </div>
          <div className="flex flex-col gap-4 rounded-2xl border border-violet-200 bg-violet-50/40 p-4">
            <div className="flex items-center gap-2 text-[15px] font-medium">
              Reforma tributária (IBS e CBS) <PerguntaCampo pergunta="Qual CST e cClassTrib de IBS/CBS eu uso para este tipo de produto? Tem redução de alíquota?" />
            </div>
            <p className="text-sm text-zinc-500">Vale para empresa no regime normal (em 2026, só destaque na nota). Em branco: tributação integral (CST 000, cClassTrib 000001).</p>
            <div className="flex flex-col gap-2">
              <span className="flex items-center gap-1.5 text-sm font-medium text-zinc-800">
                CST do IBS e da CBS
                <Explica texto="Diz como o produto é tratado na reforma. A maioria é 000 (tributação integral). 200 quando a lei dá redução de alíquota (ex.: alimentos, saúde). 410 para imunidade ou não incidência. 620 para monofásicos (ex.: combustíveis)." pergunta={`Qual CST de IBS/CBS usar para "${nome || "este modelo"}"?`} />
              </span>
              <div className="flex flex-wrap gap-2">
                {[...CST_IBSCBS, { valor: "outro", nome: "Outro" }].map((o) => {
                  const ativo = o.valor === "outro" ? !!reforma.cst && !CST_IBSCBS.some((x) => x.valor === reforma.cst) : reforma.cst === o.valor || (o.valor === "000" && !reforma.cst);
                  return (
                    <button key={o.valor} type="button" aria-pressed={ativo} onClick={() => setReforma({ ...reforma, cst: o.valor === "outro" ? (CST_IBSCBS.some((x) => x.valor === reforma.cst) ? "" : reforma.cst) || "0" : o.valor })} className={cn("h-11 rounded-xl border px-4 text-sm font-medium transition-colors", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300")}>
                      {o.nome}
                    </button>
                  );
                })}
              </div>
              {!!reforma.cst && !CST_IBSCBS.some((x) => x.valor === reforma.cst) && (
                <Campo rotulo="CST (3 números)" inputMode="numeric" maxLength={3} placeholder="ex.: 510" value={reforma.cst === "0" ? "" : reforma.cst} onChange={(e) => setReforma({ ...reforma, cst: e.target.value.replace(/\D/g, "").slice(0, 3) || "0" })} />
              )}
            </div>
            {reforma.cst === "200" && (
              <div className="flex flex-col gap-2">
                <span className="flex items-center gap-1.5 text-sm font-medium text-zinc-800">
                  Redução da alíquota
                  <Explica texto={EXPLICA.reducao_ibscbs_bp!} pergunta={`"${nome || "este modelo"}" tem redução de IBS/CBS? De quanto?`} />
                </span>
                <div className="flex flex-wrap gap-2">
                  {["30", "60", "100"].map((r) => (
                    <button key={r} type="button" aria-pressed={pcts.reducao_ibscbs_bp === r} onClick={() => setPcts({ ...pcts, reducao_ibscbs_bp: r })} className={cn("h-11 rounded-xl border px-4 text-sm font-medium transition-colors", pcts.reducao_ibscbs_bp === r ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300")}>
                      {r}%{r === "100" ? " · cesta básica" : r === "60" ? " · alimentos, saúde" : " · serviços profissionais"}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <Campo
              rotulo="cClassTrib"
              inputMode="numeric"
              maxLength={6}
              placeholder="000001"
              explica={{ texto: "Classificação tributária da reforma (6 números) que detalha o motivo do tratamento: 000001 = tributação integral. Para redução ou isenção, o código vem da tabela oficial; pergunte à IA ou ao seu contador.", pergunta: `Qual cClassTrib usar para "${nome || "este modelo"}"?` }}
              value={reforma.cclass}
              onChange={(e) => setReforma({ ...reforma, cclass: e.target.value.replace(/\D/g, "").slice(0, 6) })}
            />
            <NomeCclass codigo={reforma.cclass} />
          </div>
          <Seletor
            rotulo="Usar para produto sem modelo"
            valor={padrao ? 1 : 0}
            opcoes={[
              { valor: 1, nome: "Sim, é o padrão" },
              { valor: 0, nome: "Não" },
            ]}
            aoMudar={(v) => setPadrao(v === 1)}
          />
          {editando && editando !== "novo" && <TrocarEmLote key={editando.id} de={editando} produtos={editando.produtos ?? 0} modelos={lista.data ?? []} />}
        </div>
      </PainelLateral>
    </>
  );
}


/** Mostra o nome oficial do cClassTrib digitado (tabela do Portal NF-e) ou avisa que ele não existe. */
function NomeCclass({ codigo }: { codigo: string }) {
  const q = useQuery({ queryKey: ["cclass", codigo], queryFn: () => api<{ cst: string; cclass_trib: string; nome: string; reducao_pct: number; nfce: boolean }[]>("GET", `/v1/fiscal/cclasstrib?q=${codigo}`), enabled: codigo.length === 6, staleTime: 3_600_000 });
  if (codigo.length !== 6 || !q.data) return null;
  const c = q.data.find((x) => x.cclass_trib === codigo);
  if (!c) return <p className="-mt-2 text-sm text-red-600">Esse cClassTrib não está na tabela oficial vigente.</p>;
  return (
    <p className="-mt-2 text-sm text-zinc-600">
      {c.nome} · CST {c.cst}
      {c.reducao_pct ? ` · redução de ${c.reducao_pct}%` : ""}
      {!c.nfce ? " · não vale na NFC-e (só NF-e)" : ""}
    </p>
  );
}

// ---------- situação da SEFAZ: dá para emitir agora? ----------

interface StatusServico { situacao: "em_operacao" | "paralisado" | "sem_resposta" | "instavel" | "sem_certificado"; cStat?: string | null; mensagem?: string | null; tempo_medio_s?: number | null; consultado_em?: number; autorizador?: string | null }
const SIT: Record<StatusServico["situacao"], { nome: string; cor: string; ponto: string; texto: string }> = {
  em_operacao: { nome: "Em operação", cor: "border-emerald-200 bg-emerald-50", ponto: "bg-emerald-500", texto: "Pode emitir normalmente." },
  instavel: { nome: "Instável", cor: "border-amber-200 bg-amber-50", ponto: "bg-amber-500", texto: "A SEFAZ respondeu com aviso. Emita normalmente; se uma nota ficar pendente, o sistema tenta de novo." },
  paralisado: { nome: "Paralisada", cor: "border-red-200 bg-red-50", ponto: "bg-red-500", texto: "A SEFAZ está parada. O caixa instalado emite em contingência e manda as notas quando ela voltar." },
  sem_resposta: { nome: "Sem resposta", cor: "border-red-200 bg-red-50", ponto: "bg-red-500", texto: "A SEFAZ não respondeu. O caixa instalado emite em contingência; confira também a internet da loja." },
  sem_certificado: { nome: "Sem certificado", cor: "border-zinc-200 bg-zinc-50", ponto: "bg-zinc-400", texto: "Envie o certificado digital na aba Configuração para consultar." },
};

function CartaoServico({ titulo, s }: { titulo: string; s: StatusServico }) {
  const x = SIT[s.situacao];
  return (
    <div className={cn("rounded-2xl border p-5", x.cor)}>
      <div className="text-sm font-semibold text-zinc-500">{titulo}</div>
      <div className="mt-1 flex items-center gap-2 text-xl font-bold text-zinc-900">
        <span className={cn("size-3 rounded-full", x.ponto)} aria-hidden /> {x.nome}
      </div>
      <p className="mt-2 text-sm text-zinc-600">{x.texto}</p>
      <div className="mt-3 space-y-0.5 text-xs text-zinc-500">
        {s.mensagem && <div>Resposta: {s.cStat ? `${s.cStat} · ` : ""}{s.mensagem}</div>}
        {s.tempo_medio_s != null && <div>Tempo médio de resposta: {s.tempo_medio_s} s</div>}
        {s.autorizador && <div>Quem autoriza: {s.autorizador === "SVRS" ? "SEFAZ Virtual do RS (SVRS)" : s.autorizador === "SVAN" ? "SEFAZ Virtual do Ambiente Nacional (SVAN)" : `SEFAZ ${s.autorizador}`}</div>}
        {s.consultado_em && <div>Consultado às {new Date(s.consultado_em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</div>}
      </div>
    </div>
  );
}

export function SituacaoSefaz() {
  const q = useQuery({
    queryKey: ["fiscal-sefaz"],
    queryFn: () => api<{ uf: string | null; ambiente: number; nfce: StatusServico; nfe: StatusServico; certificado: { titular: string | null; dias_para_vencer: number } | null; contingencia: { aguardando: number; mais_antiga_horas: number }; pendentes: number }>("GET", "/v1/fiscal/sefaz"),
    refetchInterval: 3 * 60_000,
  });
  const d = q.data;
  return (
    <>
      <Titulo titulo="Notas fiscais" descricao="A SEFAZ do seu estado está funcionando? Consulta a cada 3 minutos." acao={<Botao variante="secundario" carregando={q.isFetching} onClick={() => void q.refetch()}>Consultar agora</Botao>} />
      <Abas abas={ABAS} atual="/notas/sefaz" />
      {q.isError && <Aviso>Não deu para consultar agora. Tente de novo em instantes.</Aviso>}
      {d && (
        <div className="grid gap-4">
          <div className="text-sm text-zinc-500">
            Estado da loja: <b className="text-zinc-800">{d.uf ?? "sem endereço"}</b> · Ambiente: <b className="text-zinc-800">{d.ambiente === 1 ? "produção" : "homologação (teste)"}</b>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <CartaoServico titulo="NFC-e (cupom do caixa)" s={d.nfce} />
            <CartaoServico titulo="NF-e (nota de produto)" s={d.nfe} />
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <Cartao>
              <div className="text-sm font-semibold text-zinc-500">Certificado digital</div>
              <div className={cn("mt-1 text-xl font-bold", d.certificado && d.certificado.dias_para_vencer < 30 ? "text-red-600" : "text-zinc-900")}>{d.certificado ? `${d.certificado.dias_para_vencer} dias` : "Não enviado"}</div>
              <p className="mt-1 text-sm text-zinc-500">{d.certificado ? "para vencer. Renove antes: sem ele, nenhuma nota sai." : "Envie na aba Configuração."}</p>
            </Cartao>
            <Cartao>
              <div className="text-sm font-semibold text-zinc-500">Emitidas sem internet</div>
              <div className={cn("mt-1 text-xl font-bold", d.contingencia.mais_antiga_horas >= 20 ? "text-red-600" : "text-zinc-900")}>{d.contingencia.aguardando}</div>
              <p className="mt-1 text-sm text-zinc-500">{d.contingencia.aguardando ? `aguardando envio (a mais antiga tem ${d.contingencia.mais_antiga_horas} h; o prazo é de 24 h).` : "nenhuma nota esperando envio."}</p>
            </Cartao>
            <Cartao>
              <div className="text-sm font-semibold text-zinc-500">Pendentes</div>
              <div className="mt-1 text-xl font-bold text-zinc-900">{d.pendentes}</div>
              <p className="mt-1 text-sm text-zinc-500">{d.pendentes ? "notas sem resposta da SEFAZ: abra em Notas emitidas e tente de novo." : "nenhuma nota presa."}</p>
            </Cartao>
          </div>
        </div>
      )}
    </>
  );
}

/** Começar com os modelos do ramo (spec 81 item 44) e aplicar a sugestão pelo NCM nos produtos sem modelo (item 45). */
function CatalogoDoRamo({ semModelo, temModelos }: { semModelo: number; temModelos: boolean }) {
  const qc = useQueryClient();
  const cat = useQuery({ queryKey: ["modelos-catalogo"], queryFn: () => api<{ aviso: string; ramos: { ramo: string; nome: string; modelos: { chave: string; nome: string; explica: string }[] }[] }>("GET", "/v1/fiscal/modelos/catalogo") });
  const [aberto, setAberto] = useState(!temModelos);
  const [ramo, setRamo] = useState("mercado");
  const [msg, setMsg] = useState<string | null>(null);
  const atualizar = () => {
    void qc.invalidateQueries({ queryKey: ["modelos"] });
    void qc.invalidateQueries({ queryKey: ["modelos-tributarios"] });
  };
  const criar = useMutation({
    mutationFn: () => api<{ criados: string[]; ja_tinha: string[] }>("POST", "/v1/fiscal/modelos/catalogo", { ramo }),
    onSuccess: (r) => {
      setMsg(r.criados.length ? `Criados: ${r.criados.join(", ")}.` : "Você já tem todos os modelos desse ramo.");
      atualizar();
    },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não deu para criar."),
  });
  const sugerir = useMutation({
    mutationFn: () => api<{ trocados: number }>("POST", "/v1/fiscal/modelos/trocar", { pela_sugestao: true }),
    onSuccess: (r) => {
      setMsg(r.trocados ? `${r.trocados} produto(s) receberam o modelo sugerido pelo NCM.` : "Nenhum produto sem modelo tem NCM que dê para sugerir.");
      atualizar();
    },
  });
  const r = cat.data?.ramos.find((x) => x.ramo === ramo);
  return (
    <Cartao className="mb-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-medium">Modelos prontos do seu ramo</div>
          <div className="text-sm text-zinc-500">Cria os modelos mais comuns de uma vez. {cat.data?.aviso}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {semModelo > 0 && temModelos && (
            <Botao variante="secundario" carregando={sugerir.isPending} onClick={() => sugerir.mutate()}>
              Sugerir pelo NCM ({semModelo} sem modelo)
            </Botao>
          )}
          {!aberto && (
            <Botao variante="secundario" onClick={() => setAberto(true)}>
              Ver modelos do ramo
            </Botao>
          )}
        </div>
      </div>
      {aberto && cat.data && (
        <>
          <Seletor rotulo="Qual é o seu ramo?" valor={ramo} opcoes={cat.data.ramos.map((x) => ({ valor: x.ramo, nome: x.nome }))} aoMudar={setRamo} />
          <ul className="flex flex-col gap-1 text-sm text-zinc-600">
            {r?.modelos.map((m) => (
              <li key={m.chave}>
                <span className="font-medium text-zinc-800">{m.nome}:</span> {m.explica}
              </li>
            ))}
          </ul>
          <div>
            <Botao carregando={criar.isPending} onClick={() => criar.mutate()}>
              Começar com os modelos do meu ramo
            </Botao>
          </div>
        </>
      )}
      {msg && <Aviso tipo="info">{msg}</Aviso>}
    </Cartao>
  );
}

/** Trocar em lote (spec 81 item 46): leva todos os produtos de um modelo para outro. */
function TrocarEmLote({ de, produtos, modelos }: { de: Modelo; produtos: number; modelos: Modelo[] }) {
  const qc = useQueryClient();
  const outros = modelos.filter((m) => m.id !== de.id);
  const [para, setPara] = useState(outros[0]?.id ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const trocar = useMutation({
    mutationFn: () => api<{ trocados: number }>("POST", "/v1/fiscal/modelos/trocar", { de: de.id, para }),
    onSuccess: (r) => {
      setMsg(`${r.trocados} produto(s) mudaram de modelo.`);
      void qc.invalidateQueries({ queryKey: ["modelos"] });
      void qc.invalidateQueries({ queryKey: ["modelos-tributarios"] });
    },
  });
  if (!outros.length || produtos - (de.sem_modelo ?? 0) <= 0) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-zinc-100 pt-4">
      <div className="text-sm font-medium text-zinc-800">Trocar em lote</div>
      <div className="text-sm text-zinc-500">Leva os {produtos - (de.sem_modelo ?? 0)} produto(s) deste modelo para outro.</div>
      <select className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]" value={para} onChange={(e) => setPara(e.target.value)} aria-label="Modelo novo">
        {outros.map((m) => (
          <option key={m.id} value={m.id}>
            {m.nome}
          </option>
        ))}
      </select>
      <div>
        <Botao variante="secundario" carregando={trocar.isPending} onClick={() => trocar.mutate()}>
          Trocar todos
        </Botao>
      </div>
      {msg && <Aviso tipo="info">{msg}</Aviso>}
    </div>
  );
}
