import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { api, ErroApi, type LojaApi, type PerfilApi, type UsuarioApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo } from "../ui/base";
import { Abas, PainelLateral } from "../ui/painel";

export const ABAS_EQUIPE = [
  { caminho: "/usuarios", nome: "Pessoas" },
  { caminho: "/usuarios/perfis", nome: "Perfis" },
];

type Rascunho = { id?: string; nome: string; email: string; senha: string; perfis: string[]; lojas: string[]; ativo: boolean; dono?: boolean };

export function Usuarios() {
  const qc = useQueryClient();
  const { eu } = useSessao();
  const usuarios = useQuery({ queryKey: ["usuarios"], queryFn: () => api<UsuarioApi[]>("GET", "/v1/usuarios") });
  const perfis = useQuery({ queryKey: ["perfis"], queryFn: () => api<PerfilApi[]>("GET", "/v1/perfis") });
  const lojas = useQuery({ queryKey: ["lojas"], queryFn: () => api<LojaApi[]>("GET", "/v1/lojas").catch(() => [] as LojaApi[]) });
  const [busca, setBusca] = useState("");
  const [edicao, setEdicao] = useState<Rascunho | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const nomePerfil = useMemo(() => new Map((perfis.data ?? []).map((p) => [p.id, p.nome])), [perfis.data]);
  const lista = (usuarios.data ?? []).filter((u) => `${u.nome} ${u.email}`.toLowerCase().includes(busca.toLowerCase()));

  const salvar = useMutation({
    mutationFn: async (r: Rascunho) => {
      if (r.id) {
        const corpo: Record<string, unknown> = { nome: r.nome, perfis: r.perfis, lojas: r.lojas, ativo: r.ativo };
        if (r.senha) corpo.senha = r.senha;
        return api("PATCH", `/v1/usuarios/${r.id}`, corpo);
      }
      return api("POST", "/v1/usuarios", { nome: r.nome, email: r.email, senha: r.senha, perfis: r.perfis, lojas: r.lojas });
    },
    onSuccess: () => {
      setEdicao(null);
      void qc.invalidateQueries({ queryKey: ["usuarios"] });
    },
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });

  const novo = (): Rascunho => ({ nome: "", email: "", senha: "", perfis: [], lojas: lojas.data?.length === 1 ? [lojas.data[0]!.id] : [], ativo: true });
  const alternar = (lista: string[], id: string) => (lista.includes(id) ? lista.filter((x) => x !== id) : [...lista, id]);

  return (
    <>
      <Titulo
        titulo="Equipe"
        descricao="Quem usa o sistema e o que cada pessoa vê."
        acao={
          <Botao onClick={() => (setErro(null), setEdicao(novo()))}>
            <Plus className="size-4" aria-hidden /> Nova pessoa
          </Botao>
        }
      />
      <Abas abas={ABAS_EQUIPE} atual="/usuarios" />
      <div className="relative mb-6 max-w-sm">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" aria-hidden />
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por nome ou e-mail"
          aria-label="Buscar pessoa"
          className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-3.5 text-[15px] shadow-xs focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
        />
      </div>
      {usuarios.isError && <Aviso>Não foi possível carregar a equipe.</Aviso>}
      <div className="flex flex-col gap-3">
        {lista.map((u) => (
          <button
            key={u.id}
            onClick={() => (setErro(null), setEdicao({ id: u.id, nome: u.nome, email: u.email, senha: "", perfis: u.perfis, lojas: u.lojas, ativo: u.ativo, dono: u.dono }))}
            className="flex items-center justify-between gap-4 rounded-2xl border border-zinc-200/80 bg-white px-6 py-4 text-left shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all duration-200 hover:shadow-md"
          >
            <div className="flex min-w-0 items-center gap-4">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-sm font-semibold text-zinc-700">{u.nome.slice(0, 1).toUpperCase()}</div>
              <div className="min-w-0">
                <div className="truncate font-medium">{u.nome}</div>
                <div className="truncate text-sm text-zinc-500">{u.email}</div>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-2">
              {u.dono && <Selo tom="marca">Dono</Selo>}
              {!u.ativo && <Selo tom="alerta">Desativado</Selo>}
              {u.perfis.map((p) => (
                <Selo key={p}>{nomePerfil.get(p) ?? "Perfil"}</Selo>
              ))}
            </div>
          </button>
        ))}
        {usuarios.isSuccess && lista.length === 0 && (
          <Cartao>
            <p className="text-zinc-500">Ninguém encontrado.</p>
          </Cartao>
        )}
      </div>

      <PainelLateral
        aberto={!!edicao}
        titulo={edicao?.id ? "Editar pessoa" : "Nova pessoa"}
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
            <Campo rotulo="Nome" value={edicao.nome} onChange={(e) => setEdicao({ ...edicao, nome: e.target.value })} />
            <Campo rotulo="E-mail" type="email" disabled={!!edicao.id} ajuda={edicao.id ? "O e-mail não muda depois do cadastro." : undefined} value={edicao.email} onChange={(e) => setEdicao({ ...edicao, email: e.target.value })} />
            <Campo
              rotulo={edicao.id ? "Nova senha" : "Senha inicial"}
              type="password"
              autoComplete="new-password"
              ajuda={edicao.id ? "Deixe em branco para manter a atual. Trocar a senha encerra as sessões abertas no navegador." : "Pelo menos 8 caracteres. A pessoa pode trocar depois."}
              value={edicao.senha}
              onChange={(e) => setEdicao({ ...edicao, senha: e.target.value })}
            />
            <fieldset>
              <legend className="mb-3 text-sm font-medium text-zinc-800">Perfis</legend>
              <div className="flex flex-wrap gap-2">
                {(perfis.data ?? []).map((p) => {
                  const marcado = edicao.perfis.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={marcado}
                      onClick={() => setEdicao({ ...edicao, perfis: alternar(edicao.perfis, p.id) })}
                      className={`rounded-full border px-3.5 py-1.5 text-sm transition-all ${marcado ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"}`}
                    >
                      {p.nome}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            {(lojas.data?.length ?? 0) > 1 && (
              <fieldset>
                <legend className="mb-3 text-sm font-medium text-zinc-800">Lojas</legend>
                <div className="flex flex-col gap-2">
                  {lojas.data!.map((l) => (
                    <label key={l.id} className="flex items-center gap-3 text-[15px]">
                      <input type="checkbox" className="size-4 accent-zinc-900" checked={edicao.lojas.includes(l.id)} onChange={() => setEdicao({ ...edicao, lojas: alternar(edicao.lojas, l.id) })} />
                      {l.nome}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {edicao.id && !edicao.dono && edicao.id !== eu.usuario.id && (
              <label className="flex items-center gap-3 text-[15px]">
                <input type="checkbox" className="size-4 accent-zinc-900" checked={edicao.ativo} onChange={(e) => setEdicao({ ...edicao, ativo: e.target.checked })} />
                Pode entrar no sistema
              </label>
            )}
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>
    </>
  );
}
