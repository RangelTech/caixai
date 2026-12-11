import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Selo, Titulo } from "../ui/base";
import { Exportar } from "../ui/Exportar";
import { apagarRascunho, OfertaRascunho, useGuardarRascunho } from "../ui/rascunho";
import { useSessao } from "../app";
import { ChipsFiltro, Filtros, paramsFiltro, resumoFiltros, UFS, type CampoFiltro, type ValoresFiltro } from "../ui/Filtros";
import { CaixaBusca, Interruptor, Linha, Vazio } from "../ui/busca";
import { CampoDinheiro, reais, useAtrasado } from "../ui/numeros";
import { TelaCheia } from "../ui/painel";
import { CampoFoto } from "../ui/CampoFoto";
import { TextoComVoz } from "../ui/Microfone";

interface PessoaApi {
  id: string;
  nome: string;
  documento: string | null;
  telefone: string | null;
  email: string | null;
  observacao?: string | null;
  ativo: boolean;
  limite_credito?: number;
  bloqueado?: boolean;
  endereco?: Record<string, string | null> | string | null;
  ie?: string | null;
  municipio?: string | null;
  uf?: string | null;
  placa?: string | null;
  placa_uf?: string | null;
  rntc?: string | null;
  /** fornecedor: como pagar pelo banco */
  pagamento?: Record<string, string> | null;
}

type Rascunho = {
  id?: string;
  nome: string;
  documento: string;
  telefone: string;
  email: string;
  observacao: string;
  ativo: boolean;
  limite_credito: number | null;
  bloqueado: boolean;
  end: Record<string, string>;
  /** transportadora */
  tr: Record<string, string>;
  /** fornecedor: chave Pix e conta para pagar pelo banco */
  pg: Record<string, string>;
};

const CAMPOS_END = ["logradouro", "numero", "complemento", "bairro", "municipio", "uf", "cep", "cMun", "ie"] as const;
const CAMPOS_TR = ["ie", "endereco", "municipio", "uf", "placa", "placa_uf", "rntc"] as const;
const CAMPOS_PG = ["pix_chave", "banco", "agencia", "agencia_dv", "conta", "conta_dv"] as const;
/** Dados de pagamento do formulário para a API: tudo vazio = sem dados. */
export function pagamentoParaApi(pg: Record<string, string>): Record<string, string> | null {
  const l = Object.fromEntries(CAMPOS_PG.map((k) => [k, (pg[k] ?? "").trim()]).filter(([, v]) => v));
  return Object.keys(l).length ? l : null;
}

/** Endereço do formulário para a API: tudo vazio = sem endereço; UF em maiúsculas; opcionais vazios saem como null. */
export function enderecoParaApi(end: Record<string, string>): Record<string, string | null> | null {
  const limpo = Object.fromEntries(CAMPOS_END.map((k) => [k, (end[k] ?? "").trim()]));
  if (Object.values(limpo).every((v) => !v)) return null;
  return { ...limpo, uf: limpo.uf!.toUpperCase(), complemento: limpo.complemento || null, ie: limpo.ie || null };
}

/** CPF/CNPJ e telefone formatados para leitura. */
export function formatarDocumento(d: string | null): string {
  if (!d) return "";
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return d;
}
export function formatarTelefone(t: string | null): string {
  if (!t) return "";
  if (t.length === 11) return t.replace(/(\d{2})(\d{5})(\d{4})/, "($1) $2-$3");
  if (t.length === 10) return t.replace(/(\d{2})(\d{4})(\d{4})/, "($1) $2-$3");
  return t;
}

interface FichaCnpj {
  cnpj: string;
  razao: string;
  situacao: string;
  telefone: string | null;
  email: string | null;
  ie: string | null;
  endereco: Record<string, string | null>;
}

/** CEP -> rua, bairro, cidade, UF e código IBGE (ViaCEP, gratuito). Devolve null se não achar. */
export async function buscarCep(cep: string): Promise<Record<string, string> | null> {
  const d = cep.replace(/\D/g, "");
  if (d.length !== 8) return null;
  try {
    const r = await fetch(`https://viacep.com.br/ws/${d}/json/`);
    const j = (await r.json()) as { erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string; ibge?: string };
    if (j.erro) return null;
    return { logradouro: j.logradouro ?? "", bairro: j.bairro ?? "", municipio: j.localidade ?? "", uf: j.uf ?? "", cMun: j.ibge ?? "", cep: `${d.slice(0, 5)}-${d.slice(5)}` };
  } catch {
    return null;
  }
}

const CONFIG = {
  clientes: { titulo: "Clientes", descricao: "Quem compra de você, com limite para o crediário.", novo: "Novo cliente", singular: "cliente" },
  fornecedores: { titulo: "Fornecedores", descricao: "De quem você compra mercadoria (ligados à entrada de notas).", novo: "Novo fornecedor", singular: "fornecedor" },
  transportadoras: { titulo: "Transportadoras", descricao: "Quem leva os pedidos. Vai no pedido e na NF-e.", novo: "Nova transportadora", singular: "transportadora" },
} as const;

function Bloco({ titulo, descricao, children }: { titulo: string; descricao?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <div>
        <h3 className="text-[15px] font-semibold">{titulo}</h3>
        {descricao && <p className="text-sm text-zinc-500">{descricao}</p>}
      </div>
      {children}
    </section>
  );
}

/** Filtros escondidos de clientes e fornecedores (spec 73 §8). */
const CAMPOS_FILTRO: CampoFiltro[] = [
  { chave: "inicial", rotulo: "Nome começa com", tipo: "texto", dica: "Ex.: L traz Leandro, Luz Mercearia..." },
  { chave: "uf", rotulo: "Estado", tipo: "opcoes", opcoes: UFS.map((u) => ({ valor: u, rotulo: u })) },
  { chave: "cidade", rotulo: "Cidade", tipo: "texto", dica: "Pode escrever sem acento: sao paulo" },
  { chave: "bairro", rotulo: "Bairro", tipo: "texto" },
  { chave: "situacao", rotulo: "Situação", tipo: "opcoes", opcoes: [{ valor: "ativos", rotulo: "Ativos" }, { valor: "inativos", rotulo: "Inativos" }, { valor: "bloqueados", rotulo: "Bloqueados" }] },
  { chave: "com_email", rotulo: "E-mail", tipo: "sim", texto: "Só com e-mail" },
  { chave: "com_telefone", rotulo: "Telefone", tipo: "sim", texto: "Só com telefone" },
];

export function Pessoas({ tipo }: { tipo: keyof typeof CONFIG }) {
  const cfg = CONFIG[tipo];
  const ehCliente = tipo === "clientes";
  const ehTransp = tipo === "transportadoras";
  const qc = useQueryClient();
  const [busca, setBusca] = useState("");
  const termo = useAtrasado(busca);
  const [filtros, setFiltros] = useState<ValoresFiltro>({});
  const comFiltro = tipo !== "transportadoras";
  const campos = ehCliente ? CAMPOS_FILTRO : CAMPOS_FILTRO.filter((c) => !["uf", "cidade", "bairro"].includes(c.chave));
  const pf = comFiltro ? paramsFiltro(filtros) : "";
  const lista = useQuery({ queryKey: [tipo, termo, pf], queryFn: () => api<PessoaApi[]>("GET", `/v1/${tipo}?limite=200&q=${encodeURIComponent(termo)}${pf ? `&${pf}` : ""}`), placeholderData: (a) => a });
  /** Exporta tudo o que a busca e os filtros trazem (todas as páginas). */
  const todosParaExportar = async () => {
    const todos: PessoaApi[] = [];
    for (let pagina = 0; pagina < 100; pagina++) {
      const r = await api<PessoaApi[]>("GET", `/v1/${tipo}?limite=200&pagina=${pagina}&q=${encodeURIComponent(termo)}${pf ? `&${pf}` : ""}`);
      todos.push(...r);
      if (r.length < 200 || tipo === "transportadoras") break;
    }
    return todos;
  };
  const [edicao, setEdicao] = useState<Rascunho | null>(null);
  // rascunho que não se perde (spec 73 §9.4)
  const { eu } = useSessao();
  const escopo = `${eu.empresa.id}.${eu.usuario.id}`;
  const [abertoComo, setAbertoComo] = useState("");
  useGuardarRascunho(escopo, tipo, edicao, edicao?.nome.trim() ?? "", !!edicao && JSON.stringify(edicao) !== abertoComo);
  const fecharEdicao = () => (apagarRascunho(escopo, tipo), setFotoNova(null), setEdicao(null));
  const [erro, setErro] = useState<string | null>(null);
  const [cepMsg, setCepMsg] = useState<string | null>(null);
  const [cnpjMsg, setCnpjMsg] = useState<string | null>(null);
  // foto do cliente (catraca): fora do rascunho local, que não guarda imagem
  const [fotoNova, setFotoNova] = useState<string | null>(null);

  const salvar = useMutation({
    mutationFn: (r: Rascunho) => {
      const corpo: Record<string, unknown> = { nome: r.nome, documento: r.documento, telefone: r.telefone, email: r.email, ativo: r.ativo };
      if (!ehTransp) corpo.observacao = r.observacao.trim() || null;
      if (ehCliente) Object.assign(corpo, { limite_credito: r.limite_credito ?? 0, bloqueado: r.bloqueado, endereco: enderecoParaApi(r.end) });
      if (tipo === "fornecedores") corpo.pagamento = pagamentoParaApi(r.pg);
      if (ehTransp) for (const k of CAMPOS_TR) corpo[k] = (r.tr[k] ?? "").trim() ? (k === "uf" || k === "placa" || k === "placa_uf" ? r.tr[k]!.trim().toUpperCase() : r.tr[k]!.trim()) : null;
      if (r.id) return api("PATCH", `/v1/${tipo}/${r.id}`, corpo);
      return api<{ id: string }>("POST", `/v1/${tipo}`, corpo).then(async (x) => {
        if (ehCliente && fotoNova) await api("PUT", `/v1/fotos/cliente/${x.id}`, { foto: fotoNova });
      });
    },
    onSuccess: () => {
      setFotoNova(null);
      apagarRascunho(escopo, tipo);
      setEdicao(null);
      void qc.invalidateQueries({ queryKey: [tipo] });
    },
    onError: (e) => setErro(e instanceof ErroApi ? (e.campos?.map((c) => c.mensagem).join(" ") || e.message) : "Não foi possível salvar."),
  });

  const abrir = (p?: PessoaApi) => {
    setErro(null);
    setCepMsg(null);
    const inicial: Rascunho = (
      p
        ? {
            id: p.id, nome: p.nome, documento: formatarDocumento(p.documento), telefone: formatarTelefone(p.telefone), email: p.email ?? "", observacao: p.observacao ?? "", ativo: p.ativo,
            limite_credito: p.limite_credito ?? 0, bloqueado: !!p.bloqueado,
            end: Object.fromEntries(CAMPOS_END.map((k) => [k, (typeof p.endereco === "object" && p.endereco ? p.endereco[k] : "") ?? ""])),
            tr: Object.fromEntries(CAMPOS_TR.map((k) => [k, ((p as unknown as Record<string, string | null>)[k] ?? "") as string])),
            pg: { ...(p.pagamento ?? {}) },
          }
        : { nome: "", documento: "", telefone: "", email: "", observacao: "", ativo: true, limite_credito: 0, bloqueado: false, end: {}, tr: {}, pg: {} }
    );
    setAbertoComo(JSON.stringify(inicial));
    setCnpjMsg(null);
    setEdicao(inicial);
  };

  const preencherCep = async (cep: string) => {
    if (!edicao) return;
    const r = await buscarCep(cep);
    if (!r) return setCepMsg("CEP não encontrado. Preencha à mão.");
    setCepMsg(null);
    setEdicao((e) => (e ? { ...e, end: { ...e.end, ...Object.fromEntries(Object.entries(r).filter(([, v]) => v)) } } : e));
  };

  /** CNPJ completo num cadastro novo: razão social, telefone, endereço e inscrição estadual vêm da Receita. */
  const preencherCnpj = async (documento: string) => {
    setCnpjMsg("Buscando os dados na Receita…");
    try {
      const r = await api<FichaCnpj>("GET", `/v1/cnpj/${documento.replace(/\D/g, "")}`);
      const end = Object.fromEntries(Object.entries({ ...r.endereco, ie: r.ie }).filter(([, v]) => v)) as Record<string, string>;
      setEdicao((e) => {
        if (!e || e.documento.replace(/\D/g, "") !== r.cnpj) return e;
        const tr = ehTransp ? { ...e.tr, ...(r.ie ? { ie: r.ie } : {}), endereco: [r.endereco.logradouro, r.endereco.numero].filter(Boolean).join(", "), municipio: r.endereco.municipio ?? "", uf: r.endereco.uf ?? "" } : e.tr;
        return { ...e, nome: e.nome.trim() || r.razao, telefone: e.telefone.trim() || formatarTelefone(r.telefone), email: e.email.trim() || (r.email ?? ""), end: { ...end, ...Object.fromEntries(Object.entries(e.end).filter(([, v]) => v)) }, tr };
      });
      setCnpjMsg(r.situacao && r.situacao !== "ATIVA" ? `Atenção: CNPJ ${r.situacao.toLowerCase()} na Receita.` : "Dados preenchidos pela Receita. Confira antes de salvar.");
    } catch (e) {
      setCnpjMsg(e instanceof ErroApi ? e.message : "Não consegui consultar agora. Preencha à mão.");
    }
  };

  return (
    <>
      <Titulo
        titulo={cfg.titulo}
        descricao={cfg.descricao}
        acao={
          <div className="flex gap-2">
            <Exportar
              dados={async () => {
                const todos = await todosParaExportar();
                const end = (p: PessoaApi) => (p.endereco && typeof p.endereco === "object" ? p.endereco : {}) as Record<string, string | null>;
                return {
                  nome: cfg.titulo,
                  subtitulo: [termo && `Busca: "${termo}"`, comFiltro && resumoFiltros(campos, filtros)].filter(Boolean).join(" · ") || undefined,
                  colunas: ["Nome", "CPF/CNPJ", "IE", "Telefone", "E-mail", "Endereço", "Bairro", "Cidade", "UF", "CEP", "Limite de crédito (R$)", "Situação"],
                  linhas: todos.map((p) => {
                    const e = end(p);
                    return [p.nome, p.documento ?? "", p.ie ?? e.ie ?? "", p.telefone ?? "", p.email ?? "", [e.logradouro, e.numero].filter(Boolean).join(", "), e.bairro ?? "", p.municipio ?? e.municipio ?? "", p.uf ?? e.uf ?? "", e.cep ?? "", p.limite_credito == null ? null : p.limite_credito / 100, p.bloqueado ? "Bloqueado" : p.ativo ? "Ativo" : "Inativo"];
                  }),
                };
              }}
            />
            <Botao onClick={() => abrir()}>
              <Plus className="size-4" aria-hidden /> {cfg.novo}
            </Botao>
          </div>
        }
      />
      <div className="mb-6 flex gap-3">
        <div className="min-w-0 flex-1">
          <CaixaBusca valor={busca} aoMudar={setBusca} placeholder={ehTransp ? "Nome, CNPJ ou placa" : "Nome, CPF/CNPJ ou telefone"} rotulo={`Buscar ${cfg.singular}`} />
        </div>
        {comFiltro && <Filtros campos={campos} valores={filtros} aoMudar={setFiltros} />}
      </div>
      <OfertaRascunho<Rascunho> escopo={escopo} tipo={tipo} rotulo={`cadastrando ${cfg.singular === "transportadora" ? "a transportadora" : `o ${cfg.singular}`}`} aoContinuar={(r) => (setAbertoComo(""), setEdicao(r))} />
      {comFiltro && <ChipsFiltro campos={campos} valores={filtros} aoMudar={setFiltros} />}
      <div className="flex flex-col gap-3">
        {(lista.data ?? []).map((p) => (
          <Linha key={p.id} aoClicar={() => abrir(p)}>
            <div className="min-w-0">
              <div className="truncate font-medium">{p.nome}</div>
              <div className="truncate text-sm text-zinc-500">
                {[formatarDocumento(p.documento), formatarTelefone(p.telefone), p.email, ehTransp && p.placa ? `placa ${p.placa}` : null, ehTransp && p.municipio ? `${p.municipio}/${p.uf ?? ""}` : null].filter(Boolean).join(" · ") || "Sem contato"}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {p.bloqueado && <Selo tom="alerta">Bloqueado</Selo>}
              {!p.ativo && <Selo tom="alerta">Inativo</Selo>}
              {ehCliente && (p.limite_credito ?? 0) > 0 && <span className="text-sm text-zinc-500">limite {reais(p.limite_credito)}</span>}
            </div>
          </Linha>
        ))}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>{busca ? "Ninguém encontrado." : `Cadastre ${ehTransp ? "a primeira" : "o primeiro"} ${cfg.singular}.`}</Vazio>}
      </div>

      {edicao && (
        <TelaCheia
          titulo={edicao.id ? edicao.nome || `Editar ${cfg.singular}` : cfg.novo}
          subtitulo={cfg.titulo}
          aoFechar={fecharEdicao}
          acoes={
            <>
              <Botao variante="secundario" className="hidden sm:inline-flex" onClick={fecharEdicao}>
                Cancelar
              </Botao>
              <Botao carregando={salvar.isPending} onClick={() => (setErro(null), salvar.mutate(edicao))}>
                Salvar
              </Botao>
            </>
          }
        >
          <div className="mx-auto grid max-w-5xl gap-6 px-4 py-6 sm:px-8 lg:grid-cols-2">
            <div className="flex flex-col gap-6">
              {erro && <Aviso>{erro}</Aviso>}
              <Bloco titulo="Dados">
                {ehCliente && <CampoFoto tipo="cliente" id={edicao.id ?? undefined} pendente={fotoNova} aoEscolher={setFotoNova} ajuda="Aparece na catraca e no teste de acesso, para conferir quem entrou." />}
                <Campo rotulo={ehTransp ? "Razão social ou nome" : "Nome"} autoFocus value={edicao.nome} onChange={(e) => setEdicao({ ...edicao, nome: e.target.value })} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Campo rotulo="CPF ou CNPJ" inputMode="numeric" ajuda={cnpjMsg ?? (ehCliente ? "Obrigatório para boleto e NF-e. Com o CNPJ, os dados vêm sozinhos." : "Com o CNPJ, os dados vêm sozinhos.")} value={edicao.documento} onChange={(e) => (setEdicao({ ...edicao, documento: e.target.value }), setCnpjMsg(null), e.target.value.replace(/\D/g, "").length === 14 && e.target.value.replace(/\D/g, "") !== edicao.documento.replace(/\D/g, "") && void preencherCnpj(e.target.value))} />
                  <Campo rotulo="Telefone" inputMode="tel" placeholder="(11) 98765-4321" value={edicao.telefone} onChange={(e) => setEdicao({ ...edicao, telefone: e.target.value })} />
                </div>
                <Campo rotulo="E-mail" type="email" ajuda={ehCliente ? "Recebe o link de pagamento, o comprovante e os lembretes de vencimento." : undefined} value={edicao.email} onChange={(e) => setEdicao({ ...edicao, email: e.target.value })} />
                {ehTransp && <Campo rotulo="Inscrição estadual" value={edicao.tr.ie ?? ""} onChange={(e) => setEdicao({ ...edicao, tr: { ...edicao.tr, ie: e.target.value } })} />}
              </Bloco>
              {ehCliente && (
                <Bloco titulo="Crédito" descricao="Crediário da loja (fiado).">
                  <CampoDinheiro rotulo="Limite de crédito" valor={edicao.limite_credito} aoMudar={(v) => setEdicao({ ...edicao, limite_credito: v })} ajuda="Quanto este cliente pode dever no crediário. Zero = não compra fiado." />
                  <Interruptor rotulo="Bloqueado" ajuda="Não compra no crediário enquanto estiver bloqueado." marcado={edicao.bloqueado} aoMudar={(v) => setEdicao({ ...edicao, bloqueado: v })} />
                </Bloco>
              )}
              {ehTransp && (
                <Bloco titulo="Veículo" descricao="Vai na NF-e quando a mercadoria sai com esta transportadora.">
                  <div className="grid grid-cols-2 gap-4">
                    <Campo rotulo="Placa" placeholder="ABC1D23" value={edicao.tr.placa ?? ""} onChange={(e) => setEdicao({ ...edicao, tr: { ...edicao.tr, placa: e.target.value.toUpperCase() } })} />
                    <Campo rotulo="UF da placa" maxLength={2} value={edicao.tr.placa_uf ?? ""} onChange={(e) => setEdicao({ ...edicao, tr: { ...edicao.tr, placa_uf: e.target.value.toUpperCase() } })} />
                  </div>
                  <Campo rotulo="RNTC (ANTT)" ajuda="Opcional." value={edicao.tr.rntc ?? ""} onChange={(e) => setEdicao({ ...edicao, tr: { ...edicao.tr, rntc: e.target.value } })} />
                </Bloco>
              )}
            </div>
            <div className="flex flex-col gap-6">
              {ehCliente && (
                <Bloco titulo="Endereço" descricao="Digite o CEP: rua, bairro, cidade e o código IBGE vêm sozinhos. Necessário para NF-e e entrega.">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Campo rotulo="CEP" inputMode="numeric" value={edicao.end.cep ?? ""} onChange={(e) => (setEdicao({ ...edicao, end: { ...edicao.end, cep: e.target.value } }), e.target.value.replace(/\D/g, "").length === 8 && void preencherCep(e.target.value))} erro={cepMsg ?? undefined} />
                    <Campo rotulo="Número" value={edicao.end.numero ?? ""} onChange={(e) => setEdicao({ ...edicao, end: { ...edicao.end, numero: e.target.value } })} />
                  </div>
                  {(
                    [
                      [["logradouro", "Rua"]],
                      [["complemento", "Complemento"], ["bairro", "Bairro"]],
                      [["municipio", "Cidade"], ["uf", "UF"]],
                      [["cMun", "Código IBGE"], ["ie", "Inscrição estadual (se contribuinte)"]],
                    ] as const
                  ).map((linha, n) => (
                    <div key={n} className={linha.length === 2 ? "grid gap-4 sm:grid-cols-2" : ""}>
                      {linha.map(([k, rot]) => (
                        <Campo key={k} rotulo={rot} value={edicao.end[k] ?? ""} onChange={(e) => setEdicao({ ...edicao, end: { ...edicao.end, [k]: e.target.value } })} />
                      ))}
                    </div>
                  ))}
                </Bloco>
              )}
              {ehTransp && (
                <Bloco titulo="Endereço">
                  <Campo rotulo="Endereço" value={edicao.tr.endereco ?? ""} onChange={(e) => setEdicao({ ...edicao, tr: { ...edicao.tr, endereco: e.target.value } })} />
                  <div className="grid grid-cols-[1fr_90px] gap-4">
                    <Campo rotulo="Cidade" value={edicao.tr.municipio ?? ""} onChange={(e) => setEdicao({ ...edicao, tr: { ...edicao.tr, municipio: e.target.value } })} />
                    <Campo rotulo="UF" maxLength={2} value={edicao.tr.uf ?? ""} onChange={(e) => setEdicao({ ...edicao, tr: { ...edicao.tr, uf: e.target.value.toUpperCase() } })} />
                  </div>
                </Bloco>
              )}
              {tipo === "fornecedores" && (
                <Bloco titulo="Como pagar pelo banco" descricao="Opcional. Usado quando a conta a pagar sai pelo arquivo de pagamentos do banco: Pix pela chave ou TED para a conta.">
                  <Campo rotulo="Chave Pix" placeholder="CNPJ, e-mail, celular ou chave aleatória" value={edicao.pg.pix_chave ?? ""} onChange={(e) => setEdicao({ ...edicao, pg: { ...edicao.pg, pix_chave: e.target.value } })} />
                  <div className="grid grid-cols-[110px_1fr_80px] gap-4 [&>*]:min-w-0">
                    <Campo rotulo="Banco" inputMode="numeric" maxLength={3} placeholder="237" value={edicao.pg.banco ?? ""} onChange={(e) => setEdicao({ ...edicao, pg: { ...edicao.pg, banco: e.target.value.replace(/\D/g, "") } })} />
                    <Campo rotulo="Agência" inputMode="numeric" value={edicao.pg.agencia ?? ""} onChange={(e) => setEdicao({ ...edicao, pg: { ...edicao.pg, agencia: e.target.value.replace(/\D/g, "") } })} />
                    <Campo rotulo="Dígito" maxLength={1} value={edicao.pg.agencia_dv ?? ""} onChange={(e) => setEdicao({ ...edicao, pg: { ...edicao.pg, agencia_dv: e.target.value } })} />
                  </div>
                  <div className="grid grid-cols-[1fr_80px] gap-4 [&>*]:min-w-0">
                    <Campo rotulo="Conta" inputMode="numeric" value={edicao.pg.conta ?? ""} onChange={(e) => setEdicao({ ...edicao, pg: { ...edicao.pg, conta: e.target.value.replace(/\D/g, "") } })} />
                    <Campo rotulo="Dígito" maxLength={2} value={edicao.pg.conta_dv ?? ""} onChange={(e) => setEdicao({ ...edicao, pg: { ...edicao.pg, conta_dv: e.target.value } })} />
                  </div>
                </Bloco>
              )}
              {!ehTransp && (
                <Bloco titulo="Observação">
                  <TextoComVoz aria-label="Observação" rows={4} valor={edicao.observacao} aoMudar={(v) => setEdicao({ ...edicao, observacao: v })} className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-[15px] shadow-xs focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100" />
                </Bloco>
              )}
              {edicao.id && (
                <Bloco titulo="Situação">
                  <Interruptor rotulo="Ativo" marcado={edicao.ativo} aoMudar={(v) => setEdicao({ ...edicao, ativo: v })} />
                </Bloco>
              )}
            </div>
          </div>
        </TelaCheia>
      )}
    </>
  );
}
