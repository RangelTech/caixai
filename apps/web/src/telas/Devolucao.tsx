import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Selo, Titulo, cn } from "../ui/base";
import { Linha, Vazio } from "../ui/busca";
import { reais } from "../ui/numeros";
import { Exportar } from "../ui/Exportar";
import { Abas, PainelLateral } from "../ui/painel";
import { useContextoIa } from "../ia/contexto";

export interface ItemDevolvivel {
  n: number;
  codigo: string;
  descricao: string;
  unidade: string;
  /** Milésimos. */
  quantidade: number;
  /** Centavos (valor líquido do item na nota). */
  valor: number;
}

/** Milésimos → texto "1,5". */
export function qtdTexto(mil: number): string {
  return (mil / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

/** Texto "1,5" → milésimos (null se inválido). */
export function lerQtd(t: string): number | null {
  const v = Number(t.trim().replace(/\./g, "").replace(",", "."));
  return Number.isFinite(v) && v >= 0 ? Math.round(v * 1000) : null;
}

/**
 * O que mandar para a API: undefined quando é tudo (devolução total); senão só os itens com quantidade > 0.
 * Erro em texto quando alguma quantidade é inválida ou maior que a da nota.
 */
export function itensParaDevolver(itens: ItemDevolvivel[], escolha: Record<number, string>): { itens?: { n: number; quantidade: number }[]; erro?: string } {
  const out: { n: number; quantidade: number }[] = [];
  for (const i of itens) {
    const t = escolha[i.n];
    const q = t === undefined ? i.quantidade : lerQtd(t);
    if (q === null) return { erro: `${i.descricao}: quantidade inválida.` };
    if (q > i.quantidade) return { erro: `${i.descricao}: a nota tem só ${qtdTexto(i.quantidade)} ${i.unidade}.` };
    if (q > 0) out.push({ n: i.n, quantidade: q });
  }
  if (!out.length) return { erro: "Escolha pelo menos um item." };
  if (out.length === itens.length && out.every((o, k) => o.quantidade === itens[k]!.quantidade)) return {};
  return { itens: out };
}

/** Escolha de itens e quantidades + motivo; emite a NF-e de devolução (de venda ou de compra). */
export function FormDevolucao({ tipo, origemId, itens, texto, aoConcluir, aoVoltar }: { tipo: "venda" | "compra"; origemId: string; itens: ItemDevolvivel[]; texto: string; aoConcluir: (r: { status: string; motivo?: string }) => void; aoVoltar: () => void }) {
  const qc = useQueryClient();
  const [escolha, setEscolha] = useState<Record<number, string>>({});
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const sel = itensParaDevolver(itens, escolha);
  const total = itens.reduce((t, i) => {
    const q = escolha[i.n] === undefined ? i.quantidade : (lerQtd(escolha[i.n]!) ?? 0);
    return t + (i.quantidade ? Math.round((i.valor * Math.min(q, i.quantidade)) / i.quantidade) : 0);
  }, 0);
  const devolver = useMutation({
    mutationFn: () => api<{ status: string; motivo?: string; id: string }>("POST", "/v1/notas/devolucao", { tipo, origem_id: origemId, motivo, ...(sel.itens ? { itens: sel.itens } : {}) }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["notas"] });
      aoConcluir(r);
    },
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível devolver."),
  });
  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
      <p className="text-sm text-zinc-600">{texto}</p>
      {erro && <Aviso>{erro}</Aviso>}
      {itens.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="text-sm font-medium text-zinc-800">Quanto volta de cada item</div>
          {itens.map((i) => {
            const t = escolha[i.n] ?? qtdTexto(i.quantidade);
            return (
              <div key={i.n} className="flex items-center gap-3 rounded-xl border border-zinc-200 bg-white px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px]">{i.descricao}</div>
                  <div className="text-sm text-zinc-500">
                    na nota: {qtdTexto(i.quantidade)} {i.unidade} · {reais(i.valor)}
                  </div>
                </div>
                <input
                  aria-label={`Quantidade a devolver de ${i.descricao}`}
                  inputMode="decimal"
                  value={t}
                  onChange={(e) => setEscolha({ ...escolha, [i.n]: e.target.value })}
                  aria-invalid={(lerQtd(t) ?? Infinity) > i.quantidade}
                  className={cn("h-10 w-24 rounded-xl border px-3 text-right tabular-nums focus:outline-none focus:ring-4", (lerQtd(t) ?? Infinity) > i.quantidade ? "border-red-300 focus:ring-red-100" : "border-zinc-200 focus:border-zinc-400 focus:ring-zinc-100")}
                />
              </div>
            );
          })}
          <div className="flex justify-between text-sm">
            <span className="text-zinc-500">{sel.itens ? "Devolução parcial" : sel.erro ? "" : "Devolução total"}</span>
            <span className="font-semibold tabular-nums">{reais(total)}</span>
          </div>
          {sel.erro && <span className="text-sm text-red-700">{sel.erro}</span>}
        </div>
      )}
      <Campo rotulo="Motivo da devolução" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      <div className="flex gap-2">
        <Botao carregando={devolver.isPending} disabled={motivo.trim().length < 5 || !!sel.erro} onClick={() => (setErro(null), devolver.mutate())}>
          Emitir devolução
        </Botao>
        <Botao variante="fantasma" onClick={aoVoltar}>
          Voltar
        </Botao>
      </div>
    </div>
  );
}

// ---------- compras recebidas (entradas por XML) e devolução ao fornecedor ----------

interface EntradaLista {
  id: string;
  numero: number;
  serie: number;
  emissao: string | null;
  total: number;
  status: string;
  momento: number;
  fornecedor: string | null;
  /** spec 81 item 40: veio da SEFAZ, manifestação e quem emitiu */
  fonte?: string | null;
  manifestacao?: string | null;
  emitente_nome?: string | null;
}

const SITUACAO_ENTRADA: Record<string, { nome: string; tom: "marca" | "neutro" | "alerta" }> = {
  lancada: { nome: "Lançada", tom: "marca" },
  conferindo: { nome: "Conferindo", tom: "neutro" },
  sefaz_resumo: { nome: "Chegou da SEFAZ (aguardando o XML)", tom: "alerta" },
  recusada: { nome: "Recusada", tom: "neutro" },
};
interface EntradaDetalhe {
  id: string;
  status: string;
  fonte?: string | null;
  manifestacao?: string | null;
  resumo?: boolean;
  chave: string;
  numero: number;
  total: number;
  fornecedor: { id: string; nome: string } | null;
  itens: { n: number; codigo: string; descricao: string; unidade: string; quantidade: number; vProd: number; vDesc: number }[];
}

interface NfseRecebida {
  id: string;
  numero: string | null;
  prestador_nome: string | null;
  prestador_doc: string | null;
  emissao: string | null;
  valor: number;
  descricao: string | null;
  cancelada: boolean;
}

/** NFS-e em que a loja é a tomadora, lidas da distribuição do Ambiente de Dados Nacional. */
function ServicosTomados() {
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ["nfse-recebidas"], queryFn: () => api<NfseRecebida[]>("GET", "/v1/nfse/recebidas?papel=tomada") });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const buscar = useMutation({
    mutationFn: () => api<{ novos: number }>("POST", "/v1/nfse/recebidas/sincronizar", {}),
    onSuccess: (r) => {
      setMsg({ tipo: "ok", texto: r.novos ? `${r.novos} documento(s) novo(s) do Ambiente Nacional.` : "Nada novo no Ambiente Nacional." });
      void qc.invalidateQueries({ queryKey: ["nfse-recebidas"] });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível buscar." }),
  });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[15px] text-zinc-500">Notas de serviço que outras empresas emitiram para a sua (contador, manutenção, aluguel de sistema).</p>
        <Botao variante="secundario" carregando={buscar.isPending} onClick={() => (setMsg(null), buscar.mutate())}>
          Buscar no Ambiente Nacional
        </Botao>
      </div>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {(lista.data ?? []).map((x) => (
        <div key={x.id} className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-5 py-4">
          <div className="min-w-0">
            <div className="truncate font-medium">
              {x.prestador_nome ?? x.prestador_doc ?? "Prestador"} <span className="text-zinc-400">· NFS-e nº {x.numero}</span>
            </div>
            <div className="truncate text-sm text-zinc-500">
              {x.emissao ? new Date(x.emissao).toLocaleDateString("pt-BR") : ""}
              {x.descricao ? ` · ${x.descricao}` : ""}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {x.cancelada && <Selo tom="alerta">Cancelada</Selo>}
            <span className={cn("w-28 text-right font-semibold tabular-nums", x.cancelada && "text-zinc-400 line-through")}>{reais(x.valor)}</span>
          </div>
        </div>
      ))}
      {lista.isSuccess && lista.data.length === 0 && <Vazio>Nenhuma nota de serviço recebida ainda. Clique em buscar.</Vazio>}
      {lista.isError && <Aviso>{lista.error instanceof ErroApi ? lista.error.message : "Falha ao carregar."}</Aviso>}
    </div>
  );
}

export function ComprasRecebidas({ abas }: { abas: { caminho: string; nome: string }[] }) {
  const [tipo, setTipo] = useState<"mercadorias" | "servicos">("mercadorias");
  const lista = useQuery({ queryKey: ["entradas"], queryFn: () => api<EntradaLista[]>("GET", "/v1/entradas"), enabled: tipo === "mercadorias" });
  const [aberta, setAberta] = useState<string | null>(null);
  const det = useQuery({ queryKey: ["entrada", aberta], queryFn: () => api<EntradaDetalhe>("GET", `/v1/entradas/${aberta}`), enabled: !!aberta });
  const [devolvendo, setDevolvendo] = useState(false);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const qc = useQueryClient();
  const recarregar = () => (void qc.invalidateQueries({ queryKey: ["entradas"] }), void qc.invalidateQueries({ queryKey: ["entrada"] }));
  // spec 81 item 40: buscar na SEFAZ as notas emitidas contra o CNPJ
  const buscarSefaz = useMutation({
    mutationFn: () => api<{ novas: number; completas: number }>("POST", "/v1/entradas/sefaz/buscar", {}),
    onSuccess: (r) => (setAviso({ tipo: "ok", texto: r.novas || r.completas ? `${r.novas} nota(s) nova(s) e ${r.completas} com o XML completo.` : "Nenhuma nota nova na SEFAZ agora. A próxima busca automática é em até 6 horas." }), recarregar()),
    onError: (x) => setAviso({ tipo: "erro", texto: x instanceof ErroApi ? x.message : "Não deu para buscar." }),
  });
  // spec 81 item 43: vários XMLs de uma vez
  const importarXmls = useMutation({
    mutationFn: async (arquivos: File[]) => {
      let ok = 0;
      const falhas: string[] = [];
      for (const f of arquivos) {
        try {
          await api("POST", "/v1/entradas/xml", { xml: await f.text() });
          ok++;
        } catch (x) {
          falhas.push(`${f.name}: ${x instanceof ErroApi ? x.message : "erro"}`);
        }
      }
      return { ok, falhas };
    },
    onSuccess: (r) => (setAviso({ tipo: r.falhas.length ? "erro" : "ok", texto: `${r.ok} nota(s) importada(s).${r.falhas.length ? ` Não entraram: ${r.falhas.slice(0, 5).join("; ")}${r.falhas.length > 5 ? "…" : ""}` : ""}` }), recarregar()),
  });
  const manifestar = useMutation({
    mutationFn: (v: { tipo: string; justificativa?: string }) => api("POST", `/v1/entradas/${aberta}/manifestar`, v),
    onSuccess: (_r, v) => (setMsg({ tipo: "ok", texto: v.tipo === "confirmacao" ? "Operação confirmada na SEFAZ." : "Registrado na SEFAZ: você não reconhece esta nota." }), recarregar()),
    onError: (x) => setMsg({ tipo: "erro", texto: x instanceof ErroApi ? x.message : "Não deu para registrar." }),
  });
  const e = det.data;
  useContextoIa({
    tela: "notas",
    titulo: e ? `Compra nº ${e.numero}` : "Compras recebidas",
    dados: e ? { compra: { numero: e.numero, fornecedor: e.fornecedor?.nome ?? null, total: e.total, status: e.status, itens: e.itens.length } } : { quantidade: lista.data?.length ?? 0 },
    sugestoes: ["Quando faço devolução de compra ao fornecedor?", "Qual CFOP vai na devolução de compra?", "A devolução de compra gera crédito ou débito de imposto?"],
  });
  return (
    <>
      <Titulo
        titulo="Notas fiscais"
        descricao="O que a sua loja recebeu: mercadorias (NF-e de compra) e serviços (NFS-e)."
        acao={
          tipo === "mercadorias" ? (
            <div className="flex flex-wrap gap-2">
            <Botao variante="secundario" carregando={buscarSefaz.isPending} onClick={() => (setAviso(null), buscarSefaz.mutate())}>
              Buscar notas na SEFAZ
            </Botao>
            <label className="flex h-11 cursor-pointer items-center rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium">
              {importarXmls.isPending ? "Importando…" : "Importar XMLs"}
              <input type="file" accept=".xml" multiple className="hidden" onChange={(x) => (x.target.files?.length && importarXmls.mutate([...x.target.files]), (x.target.value = ""))} />
            </label>
            <Exportar
              dados={() => ({
                nome: "Compras recebidas",
                colunas: ["Emissão", "Número", "Série", "Fornecedor", "Situação", "Total (R$)"],
                linhas: (lista.data ?? []).map((e) => [e.emissao ? e.emissao.slice(0, 10).split("-").reverse().join("/") : "", e.numero, e.serie, e.fornecedor ?? e.emitente_nome ?? "", SITUACAO_ENTRADA[e.status]?.nome ?? e.status, e.total / 100]),
              })}
            />
            </div>
          ) : undefined
        }
      />
      <Abas abas={abas} atual="/notas/compras" />
      <div className="mb-6 flex gap-1 rounded-xl bg-zinc-100 p-1 sm:w-fit">
        {(
          [
            ["mercadorias", "Mercadorias (NF-e)"],
            ["servicos", "Serviços (NFS-e)"],
          ] as const
        ).map(([v, nome]) => (
          <button key={v} onClick={() => setTipo(v)} className={cn("rounded-lg px-5 py-2 text-sm font-medium transition-all", tipo === v ? "bg-white shadow-sm" : "text-zinc-600")}>
            {nome}
          </button>
        ))}
      </div>
      {aviso && tipo === "mercadorias" && (
        <div className="mb-4">
          <Aviso tipo={aviso.tipo}>{aviso.texto}</Aviso>
        </div>
      )}
      {tipo === "mercadorias" && (lista.data ?? []).some((x) => x.fonte === "sefaz" && (!x.manifestacao || x.manifestacao === "ciencia") && x.status !== "lancada" && Date.now() - x.momento > 10 * 86_400_000) && (
        <div className="mb-4">
          <Aviso tipo="info">Há notas da SEFAZ paradas há mais de 10 dias. Confirme ou recuse: a manifestação tem prazo legal.</Aviso>
        </div>
      )}
      {tipo === "servicos" && <ServicosTomados />}
      <div className={cn("flex flex-col gap-3", tipo !== "mercadorias" && "hidden")}>
        {(lista.data ?? []).map((x) => (
          <Linha key={x.id} aoClicar={() => (setMsg(null), setDevolvendo(false), setAberta(x.id))}>
            <div className="min-w-0">
              <div className="truncate font-medium">
                NF-e nº {x.numero} <span className="text-zinc-400">· série {x.serie}</span>
              </div>
              <div className="truncate text-sm text-zinc-500">
                {x.fornecedor ?? x.emitente_nome ?? "Fornecedor"} · {new Date(x.momento).toLocaleDateString("pt-BR")}
                {x.fonte === "sefaz" ? " · veio da SEFAZ" : ""}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Selo tom={SITUACAO_ENTRADA[x.status]?.tom ?? "neutro"}>{SITUACAO_ENTRADA[x.status]?.nome ?? x.status}</Selo>
              <span className="w-28 text-right font-semibold tabular-nums">{reais(x.total)}</span>
            </div>
          </Linha>
        ))}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>Nenhuma compra lançada pelo XML.</Vazio>}
        {lista.isError && <Aviso>{lista.error instanceof ErroApi ? lista.error.message : "Falha ao carregar."}</Aviso>}
      </div>
      <PainelLateral
        aberto={!!aberta}
        titulo={e ? `Compra nº ${e.numero}` : "Compra"}
        aoFechar={() => setAberta(null)}
        rodape={
          e && !devolvendo && e.status === "lancada" ? (
            <Botao variante="secundario" onClick={() => (setMsg(null), setDevolvendo(true))}>
              Devolver ao fornecedor
            </Botao>
          ) : undefined
        }
      >
        {e && (
          <div className="flex flex-col gap-6">
            {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
            <div className="flex items-center justify-between">
              <span className="text-[15px] text-zinc-600">{e.fornecedor?.nome ?? "Fornecedor"}</span>
              <span className="text-2xl font-bold tabular-nums">{reais(e.total)}</span>
            </div>
            {e.fonte === "sefaz" && (!e.manifestacao || e.manifestacao === "ciencia") && e.status !== "lancada" && (
              <div className="flex flex-col gap-2 rounded-2xl bg-zinc-50 p-4 text-sm">
                <span className="font-medium">Esta nota chegou pela SEFAZ. Você reconhece esta compra?</span>
                {e.resumo && <span className="text-zinc-600">Por enquanto veio só o resumo; o XML com os itens chega na próxima busca.</span>}
                <div className="flex flex-wrap gap-2">
                  <Botao variante="secundario" carregando={manifestar.isPending} onClick={() => manifestar.mutate({ tipo: "confirmacao" })}>
                    Sim, confirmar
                  </Botao>
                  <Botao variante="fantasma" onClick={() => window.confirm("Registrar na SEFAZ que você NÃO reconhece esta nota?") && manifestar.mutate({ tipo: "desconhecimento" })}>
                    Não reconheço
                  </Botao>
                  <Botao
                    variante="fantasma"
                    onClick={() => {
                      const j = window.prompt("Por que a operação não aconteceu? (mínimo 15 letras)");
                      if (j && j.trim().length >= 15) manifestar.mutate({ tipo: "nao_realizada", justificativa: j.trim() });
                    }}
                  >
                    A compra não aconteceu
                  </Botao>
                </div>
              </div>
            )}
            {!devolvendo && (
              <div className="flex flex-col gap-2">
                {e.itens.map((i) => (
                  <div key={i.n} className={cn("flex justify-between gap-3 rounded-xl border border-zinc-200 px-4 py-3 text-sm")}>
                    <span className="min-w-0 truncate">{i.descricao}</span>
                    <span className="shrink-0 tabular-nums text-zinc-600">
                      {qtdTexto(i.quantidade)} {i.unidade} · {reais(i.vProd - i.vDesc)}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {devolvendo && (
              <FormDevolucao
                tipo="compra"
                origemId={e.id}
                itens={e.itens.map((i) => ({ n: i.n, codigo: i.codigo, descricao: i.descricao, unidade: i.unidade, quantidade: i.quantidade, valor: i.vProd - i.vDesc }))}
                texto="Emite a NF-e de devolução ao fornecedor, pelo preço e NCM da nota de compra. O estoque sai quando a SEFAZ autorizar."
                aoVoltar={() => setDevolvendo(false)}
                aoConcluir={(r) => {
                  setDevolvendo(false);
                  setMsg(r.status === "autorizada" ? { tipo: "ok", texto: "Devolução autorizada. O estoque saiu." } : { tipo: "erro", texto: r.motivo ?? "A devolução ficou pendente." });
                }}
              />
            )}
          </div>
        )}
      </PainelLateral>
    </>
  );
}
