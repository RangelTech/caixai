import { lerLinhaDigitavel, NOME_FORMA } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Exportar } from "../ui/Exportar";
import { CaixaBusca, Linha, Seletor, Vazio } from "../ui/busca";
import { CampoDinheiro, reais, useAtrasado } from "../ui/numeros";
import { descreverFiltroDatas, FILTRO_DATAS_VAZIO, FiltroDatas, queryFiltroDatas, type ValorFiltroDatas } from "../ui/FiltroDatas";
import { PainelLateral } from "../ui/painel";
import { ComoPagarNoBanco, NOME_SITUACAO_BANCO, PagarDireto, PagarPeloBanco, type FormaBanco } from "./PagarBanco";
import { dataBr } from "./Receber";

interface Conta {
  id: string;
  descricao: string;
  documento: string | null;
  vencimento: string;
  valor: number;
  saldo: number;
  situacao: "aberto" | "vencido" | "pago" | "cancelado";
  parcela: number;
  parcelas: number;
  fornecedor: string | null;
  categoria: string | null;
  pagar_banco: { forma: FormaBanco } | null;
  pagfor_status: string | null;
  pagfor_erro: string | null;
}
type FormaPg = "pix" | "dinheiro" | "cartao_debito" | "cartao_credito" | "outro";
type Nova = { descricao: string; fornecedor: { id: string; nome: string } | null; categoria_id: string; valor: number | null; vencimento: string; modo: "uma" | "repetir" | "parcelar"; vezes: number; documento: string; linha: string };

const hojeIso = () => new Date().toLocaleDateString("en-CA");

export function Pagar() {
  const qc = useQueryClient();
  const [situacao, setSituacao] = useState<"aberto" | "pago" | "cancelado" | "todos">("aberto");
  // busca pode vir no link (ex.: a folha manda #/pagar?q=Folha 2026-12)
  const [busca, setBusca] = useState(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("q") ?? "");
  const termo = useAtrasado(busca);
  const [datas, setDatas] = useState<ValorFiltroDatas>(FILTRO_DATAS_VAZIO);
  const [categoriaFiltro, setCategoriaFiltro] = useState("");
  const [formaFiltro, setFormaFiltro] = useState("");
  const extra = [queryFiltroDatas(datas), categoriaFiltro && `categoria_id=${categoriaFiltro}`, formaFiltro && `forma=${formaFiltro}`].filter(Boolean).join("&");
  const r = useQuery({
    queryKey: ["pagar", situacao, termo, extra],
    queryFn: () => api<{ contas: Conta[]; total_aberto: number; vencido: number; vence_7_dias: number; filtro: { quantidade: number; valor: number; pago: number; aberto: number } }>("GET", `/v1/pagar?situacao=${situacao}&q=${encodeURIComponent(termo)}${extra ? `&${extra}` : ""}`),
    placeholderData: (a) => a,
  });
  const categorias = useQuery({ queryKey: ["cat-fin"], queryFn: () => api<{ id: string; nome: string }[]>("GET", "/v1/financeiro/categorias") });
  const [aberta, setAberta] = useState<Conta | null>(null);
  // a lista atualiza (ex.: pagamento pedido ao banco): o painel aberto acompanha a versão nova da conta
  useEffect(() => {
    if (!aberta) return;
    const nova = r.data?.contas.find((c) => c.id === aberta.id);
    if (nova && (nova.pagfor_status !== aberta.pagfor_status || nova.saldo !== aberta.saldo || JSON.stringify(nova.pagar_banco) !== JSON.stringify(aberta.pagar_banco))) setAberta(nova);
  }, [r.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [nova, setNova] = useState<Nova | null>(null);
  const [forma, setForma] = useState<FormaPg>("pix");
  const [valor, setValor] = useState<number | null>(null);
  const [juros, setJuros] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [buscaForn, setBuscaForn] = useState("");
  const tf = useAtrasado(buscaForn);
  const fornecedores = useQuery({ queryKey: ["forn", tf], queryFn: () => api<{ id: string; nome: string }[]>("GET", `/v1/fornecedores?limite=6&q=${encodeURIComponent(tf)}`), enabled: !!nova && tf.length > 1 });
  const [novaCat, setNovaCat] = useState("");

  const atualizar = () => void qc.invalidateQueries({ queryKey: ["pagar"] });
  const pagar = useMutation({
    mutationFn: () => api("POST", `/v1/pagar/${aberta!.id}/pagar`, { forma, ...(valor !== null ? { valor } : {}), juros: juros ?? 0 }),
    onSuccess: () => (setAberta(null), atualizar()),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível pagar."),
  });
  const cancelar = useMutation({
    mutationFn: () => api("POST", `/v1/pagar/${aberta!.id}/cancelar`, {}),
    onSuccess: () => (setAberta(null), atualizar()),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível cancelar."),
  });
  const lancar = useMutation({
    mutationFn: async (n: Nova) => {
      const r = await api<{ ids: string[] }>("POST", "/v1/pagar", {
        descricao: n.descricao,
        fornecedor_id: n.fornecedor?.id ?? null,
        categoria_id: n.categoria_id || null,
        valor: n.valor ?? 0,
        vencimento: n.vencimento,
        documento: n.documento.trim() || null,
        ...(n.modo === "repetir" ? { repetir_meses: n.vezes } : n.modo === "parcelar" ? { parcelas: n.vezes } : {}),
      });
      // boleto com linha digitável: já fica marcado para sair pelo banco (se a conta de pagamentos estiver configurada)
      if (n.linha.trim() && n.modo === "uma" && lerLinhaDigitavel(n.linha)) await api("PUT", `/v1/pagar/${r.ids[0]}/banco`, { forma: "boleto", linha: n.linha }).catch(() => undefined);
      return r;
    },
    onSuccess: () => (setNova(null), atualizar()),
    onError: (e) => setErro(e instanceof ErroApi ? (e.campos?.map((c) => c.mensagem).join(" ") || e.message) : "Não foi possível lançar."),
  });
  const criarCat = useMutation({
    mutationFn: (nome: string) => api<{ id: string }>("POST", "/v1/financeiro/categorias", { nome }),
    onSuccess: (x) => (void qc.invalidateQueries({ queryKey: ["cat-fin"] }), nova && setNova({ ...nova, categoria_id: x.id }), setNovaCat("")),
  });

  return (
    <>
      <Titulo
        titulo="Contas a pagar"
        descricao="Boletos, fornecedores e despesas da loja."
        acao={
          <div className="flex gap-2">
          <Exportar
            dados={() => ({
              nome: "Contas a pagar",
              subtitulo: [`Situação: ${situacao}`, termo && `busca "${termo}"`, descreverFiltroDatas(datas), categoriaFiltro && `categoria: ${categorias.data?.find((x) => x.id === categoriaFiltro)?.nome ?? ""}`, formaFiltro && `forma: ${formaFiltro}`].filter(Boolean).join(" · "),
              colunas: ["Vencimento", "Descrição", "Fornecedor", "Categoria", "Documento", "Parcela", "Situação", "Valor (R$)", "Saldo (R$)"],
              linhas: (r.data?.contas ?? []).map((c) => [c.vencimento.split("-").reverse().join("/"), c.descricao, c.fornecedor ?? "", c.categoria ?? "", c.documento ?? "", c.parcelas > 1 ? `${c.parcela}/${c.parcelas}` : "", c.situacao, c.valor / 100, c.saldo / 100]),
            })}
          />
          <Botao onClick={() => (setErro(null), setNova({ descricao: "", fornecedor: null, categoria_id: "", valor: null, vencimento: hojeIso(), modo: "uma", vezes: 2, documento: "", linha: "" }))}>
            <Plus className="size-4" aria-hidden /> Nova conta
          </Botao>
          </div>
        }
      />
      <PagarPeloBanco />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Cartao>
          <div className="text-sm text-zinc-500">A pagar</div>
          <div className="mt-1 text-[28px] font-bold tabular-nums">{reais(r.data?.total_aberto ?? 0)}</div>
        </Cartao>
        <Cartao className={(r.data?.vencido ?? 0) > 0 ? "border-red-200 bg-red-50" : ""}>
          <div className="text-sm text-zinc-500">Vencido</div>
          <div className={cn("mt-1 text-[28px] font-bold tabular-nums", (r.data?.vencido ?? 0) > 0 && "text-red-700")}>{reais(r.data?.vencido ?? 0)}</div>
        </Cartao>
        <Cartao>
          <div className="text-sm text-zinc-500">Vence em 7 dias</div>
          <div className="mt-1 text-[28px] font-bold tabular-nums">{reais(r.data?.vence_7_dias ?? 0)}</div>
        </Cartao>
      </div>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <CaixaBusca valor={busca} aoMudar={setBusca} placeholder="Descrição, fornecedor, documento" rotulo="Buscar conta" />
        <div className="flex gap-1 rounded-xl bg-zinc-100 p-1">
          {(
            [
              ["aberto", "Em aberto"],
              ["pago", "Pagas"],
              ["cancelado", "Canceladas"],
              ["todos", "Todas"],
            ] as const
          ).map(([v, n]) => (
            <button key={v} onClick={() => setSituacao(v)} className={cn("rounded-lg px-4 py-2 text-sm font-medium transition-all", situacao === v ? "bg-white shadow-sm" : "text-zinc-600")}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4">
        <FiltroDatas valor={datas} aoMudar={setDatas} />
        <div className="flex flex-wrap gap-3">
          <Seletor rotulo="Categoria" valor={categoriaFiltro} aoMudar={setCategoriaFiltro} opcoes={[{ valor: "", nome: "Todas" }, ...(categorias.data ?? []).map((x) => ({ valor: x.id, nome: x.nome }))]} />
          <Seletor
            rotulo="Pagar pelo banco"
            valor={formaFiltro}
            aoMudar={setFormaFiltro}
            opcoes={[
              { valor: "", nome: "Todas" },
              { valor: "boleto", nome: "Só boletos" },
              { valor: "pix", nome: "Pix" },
              { valor: "ted", nome: "TED" },
              { valor: "sem", nome: "Sem forma definida" },
            ]}
          />
        </div>
      </div>
      {r.data?.filtro && (
        <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 px-1 text-sm text-zinc-600" aria-live="polite">
          <span>
            <strong className="text-zinc-900">{r.data.filtro.quantidade}</strong> conta(s)
          </span>
          <span>
            Total <strong className="tabular-nums text-zinc-900">{reais(r.data.filtro.valor)}</strong>
          </span>
          <span>
            Pago <strong className="tabular-nums text-emerald-700">{reais(r.data.filtro.pago)}</strong>
          </span>
          <span>
            Em aberto <strong className="tabular-nums text-zinc-900">{reais(r.data.filtro.aberto)}</strong>
          </span>
        </div>
      )}
      <div className="flex flex-col gap-3">
        {(r.data?.contas ?? []).map((c) => (
          <Linha key={c.id} aoClicar={() => (setErro(null), setForma("pix"), setValor(null), setJuros(null), setAberta(c))}>
            <div className="min-w-0">
              <div className="truncate font-medium">
                {c.descricao}
                {c.parcelas > 1 ? ` (${c.parcela}/${c.parcelas})` : ""}
              </div>
              <div className="truncate text-sm text-zinc-500">{[`vence ${dataBr(c.vencimento)}`, c.fornecedor, c.categoria, c.documento].filter(Boolean).join(" · ")}</div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {c.pagfor_status && NOME_SITUACAO_BANCO[c.pagfor_status] && c.situacao !== "pago" && <Selo tom={NOME_SITUACAO_BANCO[c.pagfor_status]!.tom}>{NOME_SITUACAO_BANCO[c.pagfor_status]!.nome}</Selo>}
              {c.situacao === "vencido" && <Selo tom="alerta">Vencida</Selo>}
              <span className="w-28 text-right font-semibold tabular-nums">{reais(c.situacao === "pago" ? c.valor : c.saldo)}</span>
            </div>
          </Linha>
        ))}
        {r.isSuccess && r.data.contas.length === 0 && <Vazio>Nenhuma conta aqui.</Vazio>}
      </div>

      <PainelLateral
        aberto={!!aberta}
        titulo={aberta?.descricao ?? ""}
        aoFechar={() => setAberta(null)}
        rodape={
          aberta && aberta.saldo > 0 ? (
            <>
              <Botao variante="perigo" carregando={cancelar.isPending} onClick={() => cancelar.mutate()}>
                Cancelar conta
              </Botao>
              <Botao carregando={pagar.isPending} onClick={() => (setErro(null), pagar.mutate())}>
                Pagar {reais((valor ?? aberta.saldo) + (juros ?? 0))}
              </Botao>
            </>
          ) : undefined
        }
      >
        {aberta && (
          <div className="flex flex-col gap-6">
            <div className="rounded-2xl bg-zinc-900 p-5 text-white">
              <div className="text-sm text-zinc-400">{aberta.saldo > 0 ? `Saldo · vence ${dataBr(aberta.vencimento)}` : "Paga"}</div>
              <div className="text-3xl font-bold tabular-nums">{reais(aberta.saldo > 0 ? aberta.saldo : aberta.valor)}</div>
            </div>
            {aberta.saldo > 0 && (
              <>
                <Seletor<FormaPg> rotulo="Pagou com" valor={forma} opcoes={(["pix", "dinheiro", "cartao_debito", "cartao_credito", "outro"] as const).map((f) => ({ valor: f, nome: f === "outro" ? "Boleto / transferência" : NOME_FORMA[f] }))} aoMudar={setForma} />
                {forma === "dinheiro" && <Aviso tipo="info">Se o caixa estiver aberto, o valor sai da gaveta e aparece no fechamento.</Aviso>}
                <div className="grid grid-cols-2 gap-4">
                  <CampoDinheiro rotulo="Valor pago" valor={valor ?? aberta.saldo} aoMudar={setValor} ajuda="Menor que o saldo = pagamento parcial." />
                  <CampoDinheiro rotulo="Juros e multa" valor={juros} aoMudar={setJuros} />
                </div>
              </>
            )}
            {aberta.saldo > 0 && <ComoPagarNoBanco key={aberta.id} conta={aberta} aoSalvar={atualizar} />}
            {aberta.saldo > 0 && <PagarDireto key={`d${aberta.id}`} conta={aberta as never} aoMudar={atualizar} />}
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>

      <PainelLateral
        aberto={!!nova}
        titulo="Nova conta"
        aoFechar={() => setNova(null)}
        rodape={
          <>
            <Botao variante="secundario" onClick={() => setNova(null)}>
              Cancelar
            </Botao>
            <Botao carregando={lancar.isPending} onClick={() => nova && (setErro(null), lancar.mutate(nova))}>
              Lançar
            </Botao>
          </>
        }
      >
        {nova && (
          <div className="flex flex-col gap-6">
            <Campo rotulo="Descrição" autoFocus placeholder="Aluguel, luz, compra de farinha..." value={nova.descricao} onChange={(e) => setNova({ ...nova, descricao: e.target.value })} />
            <Campo
              rotulo="Linha digitável do boleto (opcional)"
              inputMode="numeric"
              placeholder="Cole os números: valor e vencimento vêm sozinhos"
              value={nova.linha}
              onChange={(e) => {
                const l = lerLinhaDigitavel(e.target.value);
                setNova({ ...nova, linha: e.target.value, ...(l ? { valor: nova.valor ?? (l.valor || null), vencimento: l.vencimento ?? nova.vencimento } : {}) });
              }}
              ajuda={nova.linha && !lerLinhaDigitavel(nova.linha) ? "Linha inválida: confira os números." : undefined}
            />
            <div className="grid grid-cols-2 gap-4">
              <CampoDinheiro rotulo={nova.modo === "parcelar" ? "Valor total" : "Valor"} valor={nova.valor} aoMudar={(v) => setNova({ ...nova, valor: v })} />
              <Campo rotulo="Vencimento" type="date" value={nova.vencimento} onChange={(e) => setNova({ ...nova, vencimento: e.target.value })} />
            </div>
            <Seletor<Nova["modo"]>
              rotulo="Frequência"
              valor={nova.modo}
              opcoes={[
                { valor: "uma", nome: "Uma vez" },
                { valor: "repetir", nome: "Todo mês" },
                { valor: "parcelar", nome: "Parcelado" },
              ]}
              aoMudar={(v) => setNova({ ...nova, modo: v })}
            />
            {nova.modo !== "uma" && <Seletor<number> rotulo={nova.modo === "repetir" ? "Por quantos meses" : "Parcelas"} valor={nova.vezes} opcoes={[2, 3, 4, 5, 6, 10, 12].map((n) => ({ valor: n, nome: `${n}x` }))} aoMudar={(v) => setNova({ ...nova, vezes: v })} />}
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-zinc-800">Fornecedor</span>
              {nova.fornecedor ? (
                <div className="flex items-center justify-between rounded-xl bg-zinc-50 px-4 py-3">
                  <span>{nova.fornecedor.nome}</span>
                  <button className="text-sm text-zinc-500" onClick={() => setNova({ ...nova, fornecedor: null })}>
                    trocar
                  </button>
                </div>
              ) : (
                <>
                  <CaixaBusca valor={buscaForn} aoMudar={setBuscaForn} placeholder="Buscar fornecedor (opcional)" rotulo="Buscar fornecedor" />
                  {(fornecedores.data ?? []).map((f) => (
                    <button key={f.id} onClick={() => (setNova({ ...nova, fornecedor: f }), setBuscaForn(""))} className="rounded-xl px-4 py-2 text-left hover:bg-zinc-50">
                      {f.nome}
                    </button>
                  ))}
                </>
              )}
            </div>
            <Seletor<string> rotulo="Categoria" valor={nova.categoria_id} opcoes={[{ valor: "", nome: "Sem categoria" }, ...(categorias.data ?? []).map((c) => ({ valor: c.id, nome: c.nome }))]} aoMudar={(v) => setNova({ ...nova, categoria_id: v })} />
            <div className="flex gap-2">
              <input value={novaCat} onChange={(e) => setNovaCat(e.target.value)} placeholder="Nova categoria" aria-label="Nova categoria" className="h-10 flex-1 rounded-xl border border-zinc-200 px-3 text-sm focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100" />
              <Botao variante="secundario" disabled={novaCat.trim().length < 2} onClick={() => criarCat.mutate(novaCat.trim())}>
                Criar
              </Botao>
            </div>
            <Campo rotulo="Documento" placeholder="Nº do boleto ou da nota" value={nova.documento} onChange={(e) => setNova({ ...nova, documento: e.target.value })} />
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>
    </>
  );
}
