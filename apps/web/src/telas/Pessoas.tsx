import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Selo, Titulo } from "../ui/base";
import { CaixaBusca, Interruptor, Linha, Vazio } from "../ui/busca";
import { CampoDinheiro, reais, useAtrasado } from "../ui/numeros";
import { PainelLateral } from "../ui/painel";

interface PessoaApi {
  id: string;
  nome: string;
  documento: string | null;
  telefone: string | null;
  email: string | null;
  observacao: string | null;
  ativo: boolean;
  limite_credito?: number;
  bloqueado?: boolean;
  endereco?: Record<string, string | null> | null;
}

type Rascunho = { id?: string; nome: string; documento: string; telefone: string; email: string; observacao: string; ativo: boolean; limite_credito: number | null; bloqueado: boolean; end: Record<string, string> };

const CAMPOS_END = ["logradouro", "numero", "complemento", "bairro", "municipio", "uf", "cep", "cMun", "ie"] as const;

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

const CONFIG = {
  clientes: { titulo: "Clientes", descricao: "Quem compra de você, com limite para o crediário.", novo: "Novo cliente", singular: "cliente" },
  fornecedores: { titulo: "Fornecedores", descricao: "De quem você compra mercadoria.", novo: "Novo fornecedor", singular: "fornecedor" },
} as const;

export function Pessoas({ tipo }: { tipo: keyof typeof CONFIG }) {
  const cfg = CONFIG[tipo];
  const ehCliente = tipo === "clientes";
  const qc = useQueryClient();
  const [busca, setBusca] = useState("");
  const termo = useAtrasado(busca);
  const lista = useQuery({ queryKey: [tipo, termo], queryFn: () => api<PessoaApi[]>("GET", `/v1/${tipo}?limite=200&q=${encodeURIComponent(termo)}`), placeholderData: (a) => a });
  const [edicao, setEdicao] = useState<Rascunho | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const salvar = useMutation({
    mutationFn: (r: Rascunho) => {
      const corpo: Record<string, unknown> = { nome: r.nome, documento: r.documento, telefone: r.telefone, email: r.email, observacao: r.observacao.trim() || null, ativo: r.ativo };
      if (ehCliente) Object.assign(corpo, { limite_credito: r.limite_credito ?? 0, bloqueado: r.bloqueado, endereco: enderecoParaApi(r.end) });
      return r.id ? api("PATCH", `/v1/${tipo}/${r.id}`, corpo) : api("POST", `/v1/${tipo}`, corpo);
    },
    onSuccess: () => {
      setEdicao(null);
      void qc.invalidateQueries({ queryKey: [tipo] });
    },
    onError: (e) => setErro(e instanceof ErroApi ? (e.campos?.map((c) => c.mensagem).join(" ") || e.message) : "Não foi possível salvar."),
  });

  const abrir = (p?: PessoaApi) => {
    setErro(null);
    setEdicao(
      p
        ? { id: p.id, nome: p.nome, documento: formatarDocumento(p.documento), telefone: formatarTelefone(p.telefone), email: p.email ?? "", observacao: p.observacao ?? "", ativo: p.ativo, limite_credito: p.limite_credito ?? 0, bloqueado: !!p.bloqueado, end: Object.fromEntries(CAMPOS_END.map((k) => [k, p.endereco?.[k] ?? ""])) }
        : { nome: "", documento: "", telefone: "", email: "", observacao: "", ativo: true, limite_credito: 0, bloqueado: false, end: {} },
    );
  };

  return (
    <>
      <Titulo
        titulo={cfg.titulo}
        descricao={cfg.descricao}
        acao={
          <Botao onClick={() => abrir()}>
            <Plus className="size-4" aria-hidden /> {cfg.novo}
          </Botao>
        }
      />
      <div className="mb-6">
        <CaixaBusca valor={busca} aoMudar={setBusca} placeholder="Nome, CPF/CNPJ ou telefone" rotulo={`Buscar ${cfg.singular}`} />
      </div>
      <div className="flex flex-col gap-3">
        {(lista.data ?? []).map((p) => (
          <Linha key={p.id} aoClicar={() => abrir(p)}>
            <div className="min-w-0">
              <div className="truncate font-medium">{p.nome}</div>
              <div className="truncate text-sm text-zinc-500">{[formatarDocumento(p.documento), formatarTelefone(p.telefone), p.email].filter(Boolean).join(" · ") || "Sem contato"}</div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {p.bloqueado && <Selo tom="alerta">Bloqueado</Selo>}
              {!p.ativo && <Selo tom="alerta">Inativo</Selo>}
              {ehCliente && (p.limite_credito ?? 0) > 0 && <span className="text-sm text-zinc-500">limite {reais(p.limite_credito)}</span>}
            </div>
          </Linha>
        ))}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>{busca ? "Ninguém encontrado." : `Cadastre o primeiro ${cfg.singular}.`}</Vazio>}
      </div>

      <PainelLateral
        aberto={!!edicao}
        titulo={edicao?.id ? `Editar ${cfg.singular}` : cfg.novo}
        aoFechar={() => setEdicao(null)}
        rodape={
          <>
            <Botao variante="secundario" onClick={() => setEdicao(null)}>
              Cancelar
            </Botao>
            <Botao carregando={salvar.isPending} onClick={() => edicao && (setErro(null), salvar.mutate(edicao))}>
              Salvar
            </Botao>
          </>
        }
      >
        {edicao && (
          <div className="flex flex-col gap-6">
            <Campo rotulo="Nome" autoFocus value={edicao.nome} onChange={(e) => setEdicao({ ...edicao, nome: e.target.value })} />
            <div className="grid grid-cols-2 gap-4">
              <Campo rotulo="CPF ou CNPJ" inputMode="numeric" ajuda="Opcional." value={edicao.documento} onChange={(e) => setEdicao({ ...edicao, documento: e.target.value })} />
              <Campo rotulo="Telefone" inputMode="tel" placeholder="(11) 98765-4321" value={edicao.telefone} onChange={(e) => setEdicao({ ...edicao, telefone: e.target.value })} />
            </div>
            <Campo rotulo="E-mail" type="email" value={edicao.email} onChange={(e) => setEdicao({ ...edicao, email: e.target.value })} />
            {ehCliente && (
              <>
                <CampoDinheiro rotulo="Limite de crédito" valor={edicao.limite_credito} aoMudar={(v) => setEdicao({ ...edicao, limite_credito: v })} ajuda="Quanto este cliente pode dever no crediário. Zero = não compra fiado." />
                <Interruptor rotulo="Bloqueado" ajuda="Não compra no crediário enquanto estiver bloqueado." marcado={edicao.bloqueado} aoMudar={(v) => setEdicao({ ...edicao, bloqueado: v })} />
                <div className="flex flex-col gap-4 rounded-2xl border border-zinc-200 p-4">
                  <div>
                    <div className="text-[15px] font-medium">Endereço</div>
                    <div className="text-sm text-zinc-500">Opcional. Necessário para emitir NF-e para este cliente.</div>
                  </div>
                  {(
                    [
                      [["logradouro", "Rua"], ["numero", "Número"]],
                      [["complemento", "Complemento"], ["bairro", "Bairro"]],
                      [["municipio", "Cidade"], ["uf", "UF"]],
                      [["cep", "CEP"], ["cMun", "Código IBGE"]],
                      [["ie", "Inscrição estadual (se for contribuinte)"]],
                    ] as const
                  ).map((linha, n) => (
                    <div key={n} className={linha.length === 2 ? "grid gap-4 sm:grid-cols-2" : ""}>
                      {linha.map(([k, rot]) => (
                        <Campo key={k} rotulo={rot} value={edicao.end[k] ?? ""} onChange={(e) => setEdicao({ ...edicao, end: { ...edicao.end, [k]: e.target.value } })} />
                      ))}
                    </div>
                  ))}
                </div>
              </>
            )}
            <div className="flex flex-col gap-2">
              <label htmlFor="obs" className="text-sm font-medium text-zinc-800">
                Observação
              </label>
              <textarea id="obs" rows={3} value={edicao.observacao} onChange={(e) => setEdicao({ ...edicao, observacao: e.target.value })} className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-[15px] shadow-xs focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100" />
            </div>
            {edicao.id && <Interruptor rotulo="Ativo" marcado={edicao.ativo} aoMudar={(v) => setEdicao({ ...edicao, ativo: v })} />}
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>
    </>
  );
}
