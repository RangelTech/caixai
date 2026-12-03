/**
 * Veículos (spec 67 §30): o estoque da concessionária/revenda. Ficha com FIPE, fotos (galeria), preço e preço mínimo,
 * e o anúncio na loja online. O veículo é um produto: vende no caixa e no pedido como qualquer outro.
 */
import { CAMBIOS, COMBUSTIVEIS, NOME_SITUACAO_VEICULO, NOME_TIPO_VEICULO, OPCIONAIS_COMUNS, SITUACOES_VEICULO, TIPOS_VEICULO, formatarPlaca, type SituacaoVeiculo, type TipoVeiculo } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Car, ImagePlus, Plus, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { api, ErroApi } from "../api";
import { useContextoIa } from "../ia/contexto";
import { urlFoto } from "../loja/dados";
import { Aviso, Botao, Campo, Selo, Titulo, cn } from "../ui/base";
import { Exportar } from "../ui/Exportar";
import { Interruptor, Vazio } from "../ui/busca";
import { CampoDinheiro, reais } from "../ui/numeros";
import { TelaCheia } from "../ui/painel";
import { reduzirImagem } from "./fotos";

interface Linha {
  id: string;
  descricao: string;
  preco: number;
  custo: number | null;
  online: boolean;
  tipo_veiculo: TipoVeiculo;
  marca: string;
  modelo: string;
  versao: string | null;
  ano_fabricacao: number;
  ano_modelo: number;
  cor: string | null;
  km: number | null;
  placa: string | null;
  situacao: SituacaoVeiculo;
  fipe_valor: number | null;
  preco_minimo: number | null;
  foto: string | null;
  disponivel: boolean;
  vendido: boolean;
  dias_estoque: number;
}

interface Ficha {
  tipo_veiculo: TipoVeiculo;
  marca: string;
  modelo: string;
  versao: string;
  ano_fabricacao: string;
  ano_modelo: string;
  cor: string;
  combustivel: string;
  cambio: string;
  km: string;
  placa: string;
  chassi: string;
  renavam: string;
  portas: string;
  opcionais: string[];
  situacao: SituacaoVeiculo;
  preco: number | null;
  preco_minimo: number | null;
  custo: number | null;
  fipe_codigo: string | null;
  fipe_valor: number | null;
  fipe_referencia: string | null;
  observacao: string;
  online: boolean;
  descricao_online: string;
}

const VAZIA: Ficha = {
  tipo_veiculo: "carros", marca: "", modelo: "", versao: "", ano_fabricacao: "", ano_modelo: "", cor: "", combustivel: "Flex", cambio: "Manual", km: "", placa: "", chassi: "", renavam: "", portas: "4",
  opcionais: [], situacao: "seminovo", preco: null, preco_minimo: null, custo: null, fipe_codigo: null, fipe_valor: null, fipe_referencia: null, observacao: "", online: false, descricao_online: "",
};
const msgErro = (e: unknown) => (e instanceof ErroApi ? (e.campos?.map((c) => c.mensagem).join(" ") || e.message) : "Não deu certo.");
const km = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("pt-BR")} km`);

export function Veiculos() {
  const [q, setQ] = useState("");
  const [estado, setEstado] = useState<"disponiveis" | "vendidos" | "todos">("disponiveis");
  const [aberto, setAberto] = useState<string | "novo" | null>(null);
  const lista = useQuery({ queryKey: ["veiculos", estado], queryFn: () => api<Linha[]>("GET", `/v1/veiculos?estado=${estado}`) });
  const tenant = useQuery({ queryKey: ["eu-tenant"], queryFn: () => api<{ empresa: { id: string } }>("GET", "/v1/eu") }).data?.empresa.id;
  useContextoIa({ tela: "veiculos", titulo: "Veículos", sugestoes: ["Quais carros estão parados há mais de 60 dias?", "Qual o valor FIPE de um Onix 2020?", "Como anuncio o carro na loja online?"] });
  const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const vis = useMemo(() => (lista.data ?? []).filter((v) => !q.trim() || norm(`${v.descricao} ${v.placa ?? ""}`).includes(norm(q.trim()))), [lista.data, q]);
  const total = vis.reduce((s, v) => s + v.preco, 0);
  return (
    <>
      <Titulo
        titulo="Veículos"
        descricao="Estoque de carros e motos com FIPE, fotos e anúncio na loja online."
        acao={
          <div className="flex gap-2">
            <Exportar
              dados={() => ({
                nome: "Veículos",
                colunas: ["Descrição", "Marca", "Modelo", "Versão", "Ano", "Cor", "Km", "Placa", "Situação", "Preço (R$)", "Preço mínimo (R$)", "FIPE (R$)", "Dias em estoque"],
                linhas: (lista.data ?? []).map((v) => [v.descricao, v.marca, v.modelo, v.versao ?? "", `${v.ano_fabricacao}/${v.ano_modelo}`, v.cor ?? "", v.km, v.placa ?? "", v.situacao, v.preco / 100, v.preco_minimo == null ? null : v.preco_minimo / 100, v.fipe_valor == null ? null : v.fipe_valor / 100, v.dias_estoque]),
              })}
            />
            <Botao onClick={() => setAberto("novo")}>
              <Plus className="size-4" aria-hidden /> Novo veículo
            </Botao>
          </div>
        }
      />
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <label className="flex h-11 min-w-[240px] flex-1 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5">
          <Search className="size-4 text-zinc-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por modelo, marca ou placa" aria-label="Buscar veículo" className="h-full flex-1 bg-transparent text-[15px] outline-none" />
        </label>
        {(["disponiveis", "vendidos", "todos"] as const).map((e) => (
          <button key={e} type="button" onClick={() => setEstado(e)} className={cn("h-11 rounded-full border px-4 text-sm font-medium", estado === e ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700")}>
            {e === "disponiveis" ? "No estoque" : e === "vendidos" ? "Vendidos" : "Todos"}
          </button>
        ))}
      </div>
      {estado === "disponiveis" && vis.length > 0 && (
        <p className="mb-4 text-sm text-zinc-500">
          {vis.length} veículo(s) · {reais(total)} em estoque
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {vis.map((v) => {
          const fipe = v.fipe_valor ? Math.round(((v.preco - v.fipe_valor) / v.fipe_valor) * 100) : null;
          return (
            <button key={v.id} type="button" onClick={() => setAberto(v.id)} className="group flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-left transition hover:border-zinc-300 hover:shadow-sm">
              <div className="relative aspect-[16/10] bg-zinc-100">
                {v.foto && tenant ? <img src={urlFoto(tenant, v.foto)!} alt="" className="size-full object-cover" /> : <Car className="absolute inset-0 m-auto size-10 text-zinc-300" aria-hidden />}
                <div className="absolute left-3 top-3 flex gap-1.5">
                  {v.vendido && <Selo tom="alerta">Vendido</Selo>}
                  {v.online && !v.vendido && <Selo tom="marca">Na loja online</Selo>}
                </div>
              </div>
              <div className="flex flex-1 flex-col gap-1 p-4">
                <p className="line-clamp-2 font-semibold leading-snug">{v.descricao}</p>
                <p className="text-sm text-zinc-500">
                  {[v.ano_fabricacao === v.ano_modelo ? v.ano_modelo : `${v.ano_fabricacao}/${v.ano_modelo}`, km(v.km), formatarPlaca(v.placa), NOME_SITUACAO_VEICULO[v.situacao]].filter(Boolean).join(" · ")}
                </p>
                <div className="mt-2 flex items-end justify-between gap-2">
                  <span className="text-lg font-bold tabular-nums">{reais(v.preco)}</span>
                  <span className="text-xs text-zinc-500">
                    {fipe !== null ? `${fipe > 0 ? "+" : ""}${fipe}% da FIPE · ` : ""}
                    {v.dias_estoque} dia(s)
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>
      {lista.data && vis.length === 0 && <Vazio>{estado === "vendidos" ? "Nenhum veículo vendido." : "Nenhum veículo no estoque. Cadastre o primeiro."}</Vazio>}
      {aberto && <EditorVeiculo id={aberto === "novo" ? null : aberto} tenant={tenant ?? null} aoFechar={() => setAberto(null)} aoCriar={(id) => setAberto(id)} />}
    </>
  );
}

// ---------------- editor ----------------
/** O nome da FIPE diz o câmbio: "Aut." / "Automático" / "CVT" / "Automatizado" (ex.: Corolla Cross XRE 2.0 16V Flex Aut.). */
export function cambioDoModelo(modelo: string): string | null {
  // palavras do nome, sem pontuação: "Flex Aut." -> ["flex", "aut"]
  const p = modelo.toLowerCase().split(/[^a-z0-9áâãéêíóôõúç-]+/).filter(Boolean);
  const tem = (...w: string[]) => p.some((x) => w.includes(x));
  if (tem("cvt")) return "CVT";
  if (tem("automatizado", "automatizada", "i-motion", "dualogic", "powershift")) return "Automatizado";
  if (tem("aut", "automático", "automatico", "automática", "automatica", "tiptronic")) return "Automático";
  if (tem("mec", "mecânico", "mecanico", "manual")) return "Manual";
  return null;
}

function AssistenteFipe({ tipo, aoUsar }: { tipo: TipoVeiculo; aoUsar: (x: { marca: string; modelo: string; ano: number; combustivel: string; valor: number | null; codigo: string; referencia: string; zero_km: boolean }) => void }) {
  const [marca, setMarca] = useState("");
  const [modelo, setModelo] = useState("");
  const [ano, setAno] = useState("");
  const [filtro, setFiltro] = useState("");
  const marcas = useQuery({ queryKey: ["fipe-marcas", tipo], queryFn: () => api<{ codigo: string; nome: string }[]>("GET", `/v1/veiculos/fipe/marcas?tipo=${tipo}`), staleTime: 86_400_000 });
  const modelos = useQuery({ queryKey: ["fipe-modelos", tipo, marca], queryFn: () => api<{ codigo: string; nome: string }[]>("GET", `/v1/veiculos/fipe/modelos?tipo=${tipo}&marca=${marca}`), enabled: !!marca, staleTime: 86_400_000 });
  const anos = useQuery({ queryKey: ["fipe-anos", tipo, marca, modelo], queryFn: () => api<{ codigo: string; nome: string }[]>("GET", `/v1/veiculos/fipe/anos?tipo=${tipo}&marca=${marca}&modelo=${modelo}`), enabled: !!modelo, staleTime: 86_400_000 });
  const valor = useMutation({
    mutationFn: () => api<{ valor: number | null; marca: string; modelo: string; ano_modelo: number; zero_km: boolean; combustivel: string; codigo: string; referencia: string }>("GET", `/v1/veiculos/fipe/valor?tipo=${tipo}&marca=${marca}&modelo=${modelo}&ano=${ano}`),
    onSuccess: (r) => aoUsar({ marca: r.marca.split(" - ")[0]!.trim(), modelo: r.modelo, ano: r.ano_modelo, combustivel: r.combustivel, valor: r.valor, codigo: r.codigo, referencia: r.referencia, zero_km: r.zero_km }),
  });
  const ms = (modelos.data ?? []).filter((m) => !filtro.trim() || m.nome.toLowerCase().includes(filtro.trim().toLowerCase()));
  const sel = "h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-[15px] disabled:opacity-50";
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-zinc-50/60 p-4">
      <p className="text-sm font-semibold">Buscar na tabela FIPE</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <select aria-label="Marca (FIPE)" className={sel} value={marca} onChange={(e) => (setMarca(e.target.value), setModelo(""), setAno(""))}>
          <option value="">{marcas.isLoading ? "Carregando marcas…" : "Marca"}</option>
          {(marcas.data ?? []).map((m) => (
            <option key={m.codigo} value={m.codigo}>
              {m.nome}
            </option>
          ))}
        </select>
        <input aria-label="Filtrar modelo" disabled={!marca} value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Filtrar modelo (ex.: onix)" className={sel} />
        <select aria-label="Modelo (FIPE)" className={sel} disabled={!marca} value={modelo} onChange={(e) => (setModelo(e.target.value), setAno(""))}>
          <option value="">{modelos.isLoading ? "Carregando…" : `Modelo (${ms.length})`}</option>
          {ms.slice(0, 400).map((m) => (
            <option key={m.codigo} value={m.codigo}>
              {m.nome}
            </option>
          ))}
        </select>
        <select aria-label="Ano (FIPE)" className={sel} disabled={!modelo} value={ano} onChange={(e) => setAno(e.target.value)}>
          <option value="">{anos.isLoading ? "Carregando anos…" : "Ano"}</option>
          {(anos.data ?? []).map((m) => (
            <option key={m.codigo} value={m.codigo}>
              {m.nome.replace(/^32000/, "0 km")}
            </option>
          ))}
        </select>
      </div>
      {(marcas.error || modelos.error || anos.error || valor.error) && <Aviso>{msgErro(marcas.error ?? modelos.error ?? anos.error ?? valor.error)}</Aviso>}
      <Botao variante="secundario" className="w-fit" disabled={!ano} carregando={valor.isPending} onClick={() => valor.mutate()}>
        Usar os dados da FIPE
      </Botao>
    </div>
  );
}

function EditorVeiculo({ id, tenant, aoFechar, aoCriar }: { id: string | null; tenant: string | null; aoFechar: () => void; aoCriar: (id: string) => void }) {
  const qc = useQueryClient();
  const det = useQuery({
    queryKey: ["veiculo", id],
    enabled: !!id,
    queryFn: () =>
      api<Record<string, unknown> & { produto: { descricao: string; preco: number; custo: number | null; online: boolean; descricao_online: string | null; ativo: boolean }; opcionais: string[]; fotos: string[] }>("GET", `/v1/veiculos/${id}`),
  });
  const [f, setF] = useState<Ficha | null>(id ? null : VAZIA);
  const [novoOpc, setNovoOpc] = useState("");
  const [ok, setOk] = useState<string | null>(null);
  const d = det.data;
  if (id && d && !f) {
    const s = (k: string) => (d[k] === null || d[k] === undefined ? "" : String(d[k]));
    setF({
      tipo_veiculo: d.tipo_veiculo as TipoVeiculo, marca: s("marca"), modelo: s("modelo"), versao: s("versao"), ano_fabricacao: s("ano_fabricacao"), ano_modelo: s("ano_modelo"), cor: s("cor"), combustivel: s("combustivel"),
      cambio: s("cambio"), km: s("km"), placa: formatarPlaca(s("placa")), chassi: s("chassi"), renavam: s("renavam"), portas: s("portas"), opcionais: d.opcionais, situacao: d.situacao as SituacaoVeiculo,
      preco: d.produto.preco, preco_minimo: (d.preco_minimo as number | null) ?? null, custo: d.produto.custo, fipe_codigo: (d.fipe_codigo as string | null) ?? null, fipe_valor: (d.fipe_valor as number | null) ?? null,
      fipe_referencia: (d.fipe_referencia as string | null) ?? null, observacao: s("observacao"), online: d.produto.online, descricao_online: d.produto.descricao_online ?? "",
    });
  }
  const mudar = (x: Partial<Ficha>) => (f && setF({ ...f, ...x }), setOk(null));
  const num = (t: string) => (t.trim() ? Number(t.replace(/\D/g, "")) : null);
  const salvar = useMutation({
    mutationFn: async () => {
      const x = f!;
      const corpo = {
        tipo_veiculo: x.tipo_veiculo, marca: x.marca, modelo: x.modelo, versao: x.versao || null, ano_fabricacao: num(x.ano_fabricacao) ?? 0, ano_modelo: num(x.ano_modelo) ?? 0, cor: x.cor || null,
        combustivel: x.combustivel || null, cambio: x.cambio || null, km: num(x.km), placa: x.placa || null, chassi: x.chassi || null, renavam: x.renavam || null, portas: num(x.portas), opcionais: x.opcionais,
        situacao: x.situacao, preco: x.preco ?? 0, preco_minimo: x.preco_minimo, custo: x.custo, fipe_codigo: x.fipe_codigo, fipe_valor: x.fipe_valor, fipe_referencia: x.fipe_referencia, observacao: x.observacao || null,
        online: x.online, descricao_online: x.descricao_online || null,
      };
      return id ? api<{ id: string }>("PUT", `/v1/veiculos/${id}`, corpo) : api<{ id: string }>("POST", "/v1/veiculos", corpo);
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["veiculos"] });
      void qc.invalidateQueries({ queryKey: ["veiculo", r.id] });
      setOk(id ? "Veículo salvo." : "Veículo cadastrado. Agora coloque as fotos.");
      if (!id) aoCriar(r.id);
    },
  });
  const foto = useMutation({
    mutationFn: async (arqs: File[]) => {
      for (const a of arqs.slice(0, 30)) await api("POST", `/v1/veiculos/${id}/fotos`, { imagem: await reduzirImagem(a, 1600) });
    },
    onSuccess: () => (void det.refetch(), void qc.invalidateQueries({ queryKey: ["veiculos"] })),
  });
  const tirar = useMutation({ mutationFn: (fotoId: string) => api("DELETE", `/v1/veiculos/${id}/fotos/${fotoId}`), onSuccess: () => (void det.refetch(), void qc.invalidateQueries({ queryKey: ["veiculos"] })) });
  const ordem = useMutation({ mutationFn: (ids: string[]) => api("PUT", `/v1/veiculos/${id}/fotos`, { ordem: ids }), onSuccess: () => (void det.refetch(), void qc.invalidateQueries({ queryKey: ["veiculos"] })) });
  const fotos = d?.fotos ?? [];
  const mover = (i: number, j: number) => {
    const x = [...fotos];
    [x[i], x[j]] = [x[j]!, x[i]!];
    ordem.mutate(x);
  };
  const margem = f?.preco && f.custo ? Math.round(((f.preco - f.custo) / f.preco) * 100) : null;
  const vsFipe = f?.preco && f.fipe_valor ? Math.round(((f.preco - f.fipe_valor) / f.fipe_valor) * 100) : null;
  const sel = "h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]";
  return (
    <TelaCheia
      titulo={id ? (d?.produto.descricao ?? "Carregando…") : "Novo veículo"}
      subtitulo={d ? `${reais(d.produto.preco)}${d.produto.ativo ? "" : " · desativado"}` : undefined}
      aoFechar={aoFechar}
      acoes={
        f && (
          <Botao carregando={salvar.isPending} onClick={() => salvar.mutate()}>
            Salvar
          </Botao>
        )
      }
    >
      {f && (
        <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_380px] [&>*]:min-w-0">
          <div className="flex flex-col gap-5">
            {salvar.error && <Aviso>{msgErro(salvar.error)}</Aviso>}
            {ok && <Aviso tipo="ok">{ok}</Aviso>}
            <div className="flex flex-wrap gap-2">
              {TIPOS_VEICULO.map((t) => (
                <button key={t} type="button" onClick={() => mudar({ tipo_veiculo: t })} className={cn("h-10 rounded-full border px-4 text-sm font-medium", f.tipo_veiculo === t ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}>
                  {NOME_TIPO_VEICULO[t]}
                </button>
              ))}
            </div>
            <AssistenteFipe
              tipo={f.tipo_veiculo}
              aoUsar={(x) =>
                mudar({ marca: x.marca, modelo: x.modelo, ano_modelo: String(x.ano), ano_fabricacao: f.ano_fabricacao || String(x.zero_km ? x.ano - 1 : x.ano), combustivel: COMBUSTIVEIS.find((c) => x.combustivel.toLowerCase().includes(c.toLowerCase().slice(0, 4))) ?? f.combustivel, fipe_valor: x.valor, fipe_codigo: x.codigo, fipe_referencia: x.referencia, ...(cambioDoModelo(x.modelo) ? { cambio: cambioDoModelo(x.modelo)! } : {}), ...(x.zero_km ? { situacao: "novo" as const, km: "0" } : {}) })
              }
            />
            <div className="grid gap-3 sm:grid-cols-3">
              <Campo rotulo="Marca" value={f.marca} onChange={(e) => mudar({ marca: e.target.value })} />
              <Campo rotulo="Modelo" value={f.modelo} onChange={(e) => mudar({ modelo: e.target.value })} />
              <Campo rotulo="Versão" placeholder="Ex.: LTZ 1.4 Turbo" value={f.versao} onChange={(e) => mudar({ versao: e.target.value })} />
              <Campo rotulo="Ano de fabricação" inputMode="numeric" value={f.ano_fabricacao} onChange={(e) => mudar({ ano_fabricacao: e.target.value.replace(/\D/g, "").slice(0, 4) })} />
              <Campo rotulo="Ano do modelo" inputMode="numeric" value={f.ano_modelo} onChange={(e) => mudar({ ano_modelo: e.target.value.replace(/\D/g, "").slice(0, 4) })} />
              <Campo rotulo="Cor" value={f.cor} onChange={(e) => mudar({ cor: e.target.value })} />
              <Campo rotulo="Quilometragem" inputMode="numeric" value={f.km} onChange={(e) => mudar({ km: e.target.value.replace(/\D/g, "").slice(0, 7) })} />
              <label className="flex flex-col gap-2">
                <span className="text-sm font-medium text-zinc-800">Combustível</span>
                <select className={sel} value={f.combustivel} onChange={(e) => mudar({ combustivel: e.target.value })}>
                  {COMBUSTIVEIS.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-sm font-medium text-zinc-800">Câmbio</span>
                <select className={sel} value={f.cambio} onChange={(e) => mudar({ cambio: e.target.value })}>
                  {CAMBIOS.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <Campo rotulo="Placa" value={f.placa} onChange={(e) => mudar({ placa: e.target.value.toUpperCase().slice(0, 8) })} />
              <Campo rotulo="Chassi" value={f.chassi} onChange={(e) => mudar({ chassi: e.target.value.toUpperCase().slice(0, 17) })} />
              <Campo rotulo="Renavam" inputMode="numeric" value={f.renavam} onChange={(e) => mudar({ renavam: e.target.value.replace(/\D/g, "").slice(0, 11) })} />
              <Campo rotulo="Portas" inputMode="numeric" value={f.portas} onChange={(e) => mudar({ portas: e.target.value.replace(/\D/g, "").slice(0, 1) })} />
              <label className="flex flex-col gap-2 sm:col-span-2">
                <span className="text-sm font-medium text-zinc-800">Situação</span>
                <div className="flex flex-wrap gap-2">
                  {SITUACOES_VEICULO.map((s) => (
                    <button key={s} type="button" onClick={() => mudar({ situacao: s })} className={cn("h-11 rounded-xl border px-4 text-sm font-medium", f.situacao === s ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}>
                      {NOME_SITUACAO_VEICULO[s]}
                    </button>
                  ))}
                </div>
              </label>
            </div>
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium text-zinc-800">Opcionais</p>
              <div className="flex flex-wrap gap-2">
                {[...new Set([...OPCIONAIS_COMUNS, ...f.opcionais])].map((o) => {
                  const tem = f.opcionais.includes(o);
                  return (
                    <button key={o} type="button" onClick={() => mudar({ opcionais: tem ? f.opcionais.filter((x) => x !== o) : [...f.opcionais, o] })} className={cn("h-9 rounded-full border px-3.5 text-sm", tem ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700")}>
                      {o}
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <input value={novoOpc} onChange={(e) => setNovoOpc(e.target.value)} placeholder="Outro opcional" aria-label="Outro opcional" className="h-10 min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]" />
                <Botao variante="secundario" disabled={novoOpc.trim().length < 2} onClick={() => (mudar({ opcionais: [...f.opcionais, novoOpc.trim()] }), setNovoOpc(""))}>
                  Pôr
                </Botao>
              </div>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-zinc-800">Observação interna</span>
              <textarea value={f.observacao} onChange={(e) => mudar({ observacao: e.target.value })} rows={2} placeholder="Ex.: consignado do João, documento ok, revisar pneus" className="rounded-xl border border-zinc-200 bg-white px-3.5 py-3 text-[15px]" />
            </label>
          </div>

          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5">
              <CampoDinheiro rotulo="Preço de venda" valor={f.preco} aoMudar={(v) => mudar({ preco: v })} />
              <CampoDinheiro rotulo="Preço mínimo" valor={f.preco_minimo} aoMudar={(v) => mudar({ preco_minimo: v })} ajuda="Menor valor que o vendedor pode aceitar." />
              <CampoDinheiro rotulo="Custo de aquisição" valor={f.custo} aoMudar={(v) => mudar({ custo: v })} ajuda={margem !== null ? `Margem de ${margem}% no preço de venda.` : undefined} />
              <div className="rounded-xl bg-zinc-50 px-4 py-3 text-sm">
                <p className="font-medium">FIPE {f.fipe_valor ? reais(f.fipe_valor) : "não consultada"}</p>
                {f.fipe_valor ? (
                  <p className="text-zinc-500">
                    {f.fipe_codigo} · {f.fipe_referencia}
                    {vsFipe !== null ? ` · preço ${vsFipe > 0 ? "+" : ""}${vsFipe}% da FIPE` : ""}
                  </p>
                ) : (
                  <p className="text-zinc-500">Use a busca da FIPE ao lado.</p>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5">
              <Interruptor rotulo="Anunciar na loja online" ajuda="Aparece com as fotos e a ficha técnica; o cliente chama no WhatsApp. Placa e chassi não aparecem." marcado={f.online} aoMudar={(v) => mudar({ online: v })} />
              {f.online && (
                <textarea value={f.descricao_online} onChange={(e) => mudar({ descricao_online: e.target.value })} rows={4} placeholder="Texto do anúncio: estado, revisões, diferenciais." aria-label="Texto do anúncio" className="rounded-xl border border-zinc-200 bg-white px-3.5 py-3 text-[15px]" />
              )}
            </div>
            <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <p className="font-semibold">Fotos {fotos.length ? `(${fotos.length})` : ""}</p>
                {id && (
                  <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 text-sm font-medium hover:bg-zinc-50">
                    <ImagePlus className="size-4" aria-hidden /> Enviar fotos
                    <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => e.target.files?.length && foto.mutate([...e.target.files])} />
                  </label>
                )}
              </div>
              {!id && <p className="text-sm text-zinc-500">Salve o veículo para colocar as fotos.</p>}
              {foto.isPending && <p className="text-sm text-zinc-500">Enviando…</p>}
              {foto.error && <Aviso>{msgErro(foto.error)}</Aviso>}
              <div className="grid grid-cols-3 gap-2">
                {fotos.map((fid, i) => (
                  <div key={fid} className="group relative aspect-square overflow-hidden rounded-xl bg-zinc-100">
                    {tenant && <img src={urlFoto(tenant, fid)!} alt={`Foto ${i + 1}`} className="size-full object-cover" />}
                    {i === 0 && <span className="absolute left-1.5 top-1.5 rounded-md bg-zinc-900/80 px-1.5 py-0.5 text-[11px] font-medium text-white">Capa</span>}
                    <div className="absolute inset-x-1 bottom-1 flex justify-between">
                      <button type="button" disabled={i === 0} onClick={() => mover(i, i - 1)} className="grid size-7 place-items-center rounded-md bg-white/90 disabled:opacity-30" aria-label="Mover para a esquerda">
                        <ArrowLeft className="size-3.5" />
                      </button>
                      <button type="button" onClick={() => tirar.mutate(fid)} className="grid size-7 place-items-center rounded-md bg-white/90 text-red-600" aria-label={`Tirar foto ${i + 1}`}>
                        <Trash2 className="size-3.5" />
                      </button>
                      <button type="button" disabled={i === fotos.length - 1} onClick={() => mover(i, i + 1)} className="grid size-7 place-items-center rounded-md bg-white/90 disabled:opacity-30" aria-label="Mover para a direita">
                        <ArrowRight className="size-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </TelaCheia>
  );
}
