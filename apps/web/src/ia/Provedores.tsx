import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { PainelLateral } from "../ui/painel";
import { useContextoIa } from "./contexto";

interface Catalogo {
  id: string;
  nome: string;
  modelo: string;
  ajuda: string;
}
interface Provedor {
  id: string;
  provedor: string;
  nome: string;
  modelo: string | null;
  situacao: string | null;
  erro: string | null;
}
interface Uso {
  perguntas: number | null;
  tokens: number | null;
  fonte: string;
}

/** Situação do provedor em palavras de quem usa. */
export function situacaoProvedor(p: Pick<Provedor, "situacao" | "erro">): { texto: string; tom: "marca" | "alerta" | "neutro" } {
  if (p.erro || p.situacao === "unavailable" || p.situacao === "error") return { texto: "Com problema", tom: "alerta" };
  if (p.situacao === "active" || p.situacao === "success") return { texto: "Funcionando", tom: "marca" };
  return { texto: "Ligado", tom: "neutro" };
}

/** Uso da IA no mês, em uma linha. */
export function textoUso(u: Uso | undefined): string {
  if (!u || u.perguntas === null) return "Uso do mês indisponível agora.";
  return `${u.perguntas.toLocaleString("pt-BR")} pergunta${u.perguntas === 1 ? "" : "s"} este mês`;
}

/** IA > Provedores (spec 67 §10.0 e §22.5): o dono liga a conta dele (ChatGPT, Claude...); a IA da casa fica de reserva. */
export function ProvedoresIa() {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const dono = !!eu.usuario.dono;
  const dados = useQuery({ queryKey: ["ia-provedores"], queryFn: () => api<{ catalogo: Catalogo[]; provedores: Provedor[]; reserva: string }>("GET", "/v1/ia/provedores"), enabled: dono, retry: false });
  const uso = useQuery({ queryKey: ["ia-uso"], queryFn: () => api<Uso>("GET", "/v1/ia/uso") });
  const [escolhido, setEscolhido] = useState<Catalogo | null>(null);
  const [chave, setChave] = useState("");
  const [modelo, setModelo] = useState("");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const ligar = useMutation({
    mutationFn: () => api("POST", "/v1/ia/provedores", { provedor: escolhido!.id, chave: chave.trim(), ...(modelo.trim() ? { modelo: modelo.trim() } : {}) }),
    onSuccess: () => {
      setMsg({ tipo: "ok", texto: `${escolhido!.nome} ligado. A IA do Caixaí passa a usar a sua conta; se ela falhar, a IA da casa responde.` });
      setEscolhido(null);
      setChave("");
      setModelo("");
      void qc.invalidateQueries({ queryKey: ["ia-provedores"] });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível ligar." }),
  });
  const desligar = useMutation({
    mutationFn: (id: string) => api("DELETE", `/v1/ia/provedores/${id}`),
    onSuccess: () => {
      setMsg({ tipo: "ok", texto: "Provedor desligado. A IA da casa volta a responder sozinha." });
      void qc.invalidateQueries({ queryKey: ["ia-provedores"] });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível desligar." }),
  });
  useContextoIa({
    tela: "ia",
    titulo: "Provedores de IA",
    dados: { provedores: (dados.data?.provedores ?? []).map((p) => ({ nome: p.nome, modelo: p.modelo, situacao: situacaoProvedor(p).texto })) },
    sugestoes: ["Vale a pena usar a minha conta do ChatGPT?", "Qual provedor é mais barato para perguntas do dia a dia?", "O que acontece se a minha chave parar de funcionar?"],
  });

  return (
    <>
      <Titulo titulo="Provedores de IA" descricao="Por padrão o Caixaí usa a IA da casa, sem configurar nada. Se quiser, ligue a sua própria conta." />
      <div className="mb-6 flex flex-wrap items-center gap-3 text-sm text-zinc-600">
        <a href="#/ia" className="font-medium text-zinc-900 underline-offset-4 hover:underline">
          Voltar para a IA
        </a>
        <span aria-hidden>·</span>
        <span>{textoUso(uso.data)}</span>
      </div>
      {msg && (
        <div className="mb-6">
          <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>
        </div>
      )}
      {!dono && <Aviso tipo="info">Só o dono da empresa liga ou desliga provedores de IA.</Aviso>}
      {dono && dados.isError && <Aviso>{dados.error instanceof ErroApi ? dados.error.message : "Falha ao carregar."}</Aviso>}
      {dono && dados.data && (
        <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="flex flex-col gap-3">
            {dados.data.provedores.map((p) => {
              const st = situacaoProvedor(p);
              return (
                <Cartao key={p.id} className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-3">
                      <KeyRound className="size-4 text-zinc-400" aria-hidden />
                      <span className="font-medium">{p.nome}</span>
                      <Selo tom={st.tom}>{st.texto}</Selo>
                    </div>
                    <div className="mt-1 text-sm text-zinc-500">Modelo {p.modelo ?? "padrão"}</div>
                    {p.erro && <div className="mt-2 text-sm text-red-700">{p.erro}</div>}
                  </div>
                  <Botao variante="fantasma" carregando={desligar.isPending && desligar.variables === p.id} onClick={() => (setMsg(null), desligar.mutate(p.id))} aria-label={`Desligar ${p.nome}`}>
                    <Trash2 className="size-4" aria-hidden /> Desligar
                  </Botao>
                </Cartao>
              );
            })}
            <Cartao className="flex items-center gap-4">
              <div className="flex size-10 items-center justify-center rounded-xl bg-zinc-900 text-white">
                <Sparkles className="size-5" aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="font-medium">{dados.data.reserva}</div>
                <div className="text-sm text-zinc-500">{dados.data.provedores.length ? "Reserva: responde quando a sua conta falhar." : "Em uso. Já vem pronta, sem chave."}</div>
              </div>
            </Cartao>
          </div>
          <Cartao className="flex flex-col gap-3">
            <div className="text-[15px] font-medium">Ligar a sua conta</div>
            <p className="text-sm text-zinc-500">A chave fica guardada cifrada e nunca aparece de novo, nem para você.</p>
            {dados.data.catalogo.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => (setMsg(null), setEscolhido(c), setChave(""), setModelo(""))}
                className={cn("flex h-12 items-center justify-between rounded-xl border px-4 text-left text-sm font-medium transition-colors", "border-zinc-200 bg-white hover:border-zinc-300 hover:bg-zinc-50")}
              >
                {c.nome}
                <span className="text-xs font-normal text-zinc-400">{dados.data.provedores.some((p) => p.provedor === c.id) ? "ligado" : "ligar"}</span>
              </button>
            ))}
            <div className="mt-2 flex items-center gap-2 text-xs text-zinc-500">
              <ShieldCheck className="size-4" aria-hidden /> Cada empresa só enxerga as próprias contas.
            </div>
          </Cartao>
        </div>
      )}
      <PainelLateral
        aberto={!!escolhido}
        titulo={escolhido ? `Ligar ${escolhido.nome}` : "Ligar provedor"}
        aoFechar={() => setEscolhido(null)}
        rodape={
          <Botao tamanho="lg" carregando={ligar.isPending} disabled={chave.trim().length < 10} onClick={() => (setMsg(null), ligar.mutate())}>
            Ligar
          </Botao>
        }
      >
        {escolhido && (
          <div className="flex flex-col gap-5">
            <p className="text-[15px] text-zinc-600">{escolhido.ajuda}.</p>
            <Campo rotulo="Chave de API" type="password" autoComplete="off" value={chave} onChange={(e) => setChave(e.target.value)} autoFocus />
            <Campo rotulo="Modelo" ajuda={`Em branco usa ${escolhido.modelo}.`} placeholder={escolhido.modelo} value={modelo} onChange={(e) => setModelo(e.target.value)} />
          </div>
        )}
      </PainelLateral>
    </>
  );
}
