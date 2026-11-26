import { GRUPOS, TELAS, telasDoGrupo, validarPerfil, type Grupo } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Lock, Plus } from "lucide-react";
import { useState } from "react";
import { api, ErroApi, type PerfilApi } from "../api";
import { Aviso, Botao, Campo, Selo, Titulo } from "../ui/base";
import { Abas, PainelLateral } from "../ui/painel";
import { ABAS_EQUIPE } from "./Usuarios";

type Rascunho = { id?: string; nome: string; telas: string[]; somenteLeitura: boolean };

export function Perfis() {
  const qc = useQueryClient();
  const perfis = useQuery({ queryKey: ["perfis"], queryFn: () => api<PerfilApi[]>("GET", "/v1/perfis") });
  const [edicao, setEdicao] = useState<Rascunho | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const salvar = useMutation({
    mutationFn: (r: Rascunho) => (r.id ? api("PUT", `/v1/perfis/${r.id}`, { nome: r.nome, telas: r.telas }) : api("POST", "/v1/perfis", { nome: r.nome, telas: r.telas })),
    onSuccess: () => {
      setEdicao(null);
      void qc.invalidateQueries({ queryKey: ["perfis"] });
    },
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });

  const enviar = () => {
    if (!edicao) return;
    const problemas = validarPerfil(edicao.nome, edicao.telas);
    if (problemas.length) return setErro(problemas.map((p) => p.mensagem).join(" "));
    setErro(null);
    salvar.mutate(edicao);
  };

  const alternarTela = (t: string) => edicao && setEdicao({ ...edicao, telas: edicao.telas.includes(t) ? edicao.telas.filter((x) => x !== t) : [...edicao.telas, t] });
  const alternarGrupo = (g: Grupo) => {
    if (!edicao) return;
    const doGrupo = telasDoGrupo(g);
    const todas = doGrupo.every((t) => edicao.telas.includes(t));
    setEdicao({ ...edicao, telas: todas ? edicao.telas.filter((t) => !doGrupo.includes(t as never)) : [...new Set([...edicao.telas, ...doGrupo])] });
  };

  return (
    <>
      <Titulo
        titulo="Equipe"
        descricao="Cada perfil é uma lista de telas. Quem tem a tela usa tudo o que está nela."
        acao={
          <Botao onClick={() => (setErro(null), setEdicao({ nome: "", telas: [], somenteLeitura: false }))}>
            <Plus className="size-4" aria-hidden /> Novo perfil
          </Botao>
        }
      />
      <Abas abas={ABAS_EQUIPE} atual="/usuarios/perfis" />
      <div className="grid gap-4 md:grid-cols-2">
        {(perfis.data ?? []).map((p) => (
          <button
            key={p.id}
            onClick={() => (setErro(null), setEdicao({ id: p.id, nome: p.nome, telas: p.telas, somenteLeitura: p.padrao }))}
            className="flex flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white p-6 text-left shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all duration-200 hover:shadow-md"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="font-semibold">{p.nome}</span>
              {p.padrao && (
                <Selo>
                  <Lock className="mr-1 size-3" aria-hidden /> Pronto
                </Selo>
              )}
            </div>
            <p className="text-sm text-zinc-500">
              {p.telas.length} {p.telas.length === 1 ? "tela" : "telas"}: {p.telas.slice(0, 4).map((t) => TELAS[t as keyof typeof TELAS]?.nome ?? t).join(", ")}
              {p.telas.length > 4 ? "…" : ""}
            </p>
          </button>
        ))}
      </div>

      <PainelLateral
        aberto={!!edicao}
        titulo={edicao?.somenteLeitura ? `Perfil ${edicao.nome}` : edicao?.id ? "Editar perfil" : "Novo perfil"}
        aoFechar={() => setEdicao(null)}
        rodape={
          edicao?.somenteLeitura ? (
            <Botao onClick={() => edicao && setEdicao({ nome: `${edicao.nome} (cópia)`, telas: edicao.telas, somenteLeitura: false })}>
              <Copy className="size-4" aria-hidden /> Copiar e editar
            </Botao>
          ) : (
            <>
              <Botao variante="secundario" onClick={() => setEdicao(null)}>
                Cancelar
              </Botao>
              <Botao carregando={salvar.isPending} onClick={enviar}>
                Salvar
              </Botao>
            </>
          )
        }
      >
        {edicao && (
          <div className="flex flex-col gap-6">
            {edicao.somenteLeitura && <Aviso tipo="info">Perfis prontos não mudam. Copie para criar um parecido.</Aviso>}
            <Campo rotulo="Nome do perfil" disabled={edicao.somenteLeitura} value={edicao.nome} onChange={(e) => setEdicao({ ...edicao, nome: e.target.value })} />
            {(Object.keys(GRUPOS) as Grupo[]).map((g) => {
              const telas = telasDoGrupo(g);
              const todas = telas.every((t) => edicao.telas.includes(t));
              return (
                <fieldset key={g} className="rounded-2xl border border-zinc-200/80 p-4">
                  <legend className="flex w-full items-center justify-between px-1">
                    <span className="text-sm font-semibold">{GRUPOS[g]}</span>
                  </legend>
                  {!edicao.somenteLeitura && (
                    <button type="button" onClick={() => alternarGrupo(g)} className="mb-2 text-xs font-medium text-zinc-500 hover:text-zinc-900">
                      {todas ? "Desmarcar todas" : "Marcar todas"}
                    </button>
                  )}
                  <div className="flex flex-col gap-3">
                    {telas.map((t) => (
                      <label key={t} className="flex items-start gap-3">
                        <input type="checkbox" className="mt-0.5 size-4 accent-zinc-900" disabled={edicao.somenteLeitura} checked={edicao.telas.includes(t)} onChange={() => alternarTela(t)} />
                        <span>
                          <span className="block text-[15px]">{TELAS[t].nome}</span>
                          <span className="block text-sm text-zinc-500">{TELAS[t].descricao}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>
    </>
  );
}
