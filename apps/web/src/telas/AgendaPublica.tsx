import { diaBrDe, inicioDoDiaBr } from "@caixai/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarCheck, Clock } from "lucide-react";
import { useState } from "react";
import { api, BASE, ErroApi } from "../api";
import { Aviso, Botao, Campo, cn } from "../ui/base";
import { reais } from "../ui/numeros";

interface AgendaPub {
  loja: string;
  telefone: string | null;
  rotulo: string;
  janela_dias: number;
  servicos: { id: string; descricao: string; preco: number; duracao_min: number; foto: string | null }[];
  profissionais: { id: string; nome: string; cor: string | null; servicos: string[] | null }[];
}
interface Vaga {
  inicio: number;
  hora: string;
  profissional_id: string;
  profissional: string;
}
const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const proximosDias = (n: number) => Array.from({ length: n }, (_, i) => diaBrDe(inicioDoDiaBr(diaBrDe(Date.now())) + i * 86_400_000 + 12 * 3_600_000));
const dataLonga = (dia: string) => `${SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()]}, ${Number(dia.slice(8))} de ${MESES[Number(dia.slice(5, 7)) - 1]}`;

function Casca({ titulo, voltar, children }: { titulo: string; voltar?: (() => void) | undefined; children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-zinc-50">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-zinc-200/80 bg-white px-4 py-3">
        {voltar && (
          <button type="button" aria-label="Voltar" onClick={voltar} className="rounded-xl p-2 text-zinc-500 hover:bg-zinc-100">
            <ArrowLeft className="size-5" />
          </button>
        )}
        <h1 className="truncate text-lg font-semibold">{titulo}</h1>
      </header>
      <main className="mx-auto flex max-w-lg flex-col gap-5 px-4 py-6">{children}</main>
    </div>
  );
}

/** Link público de agendamento (spec 67 §25): o cliente marca sozinho, sem login, como no totem. */
export function AgendaPublica({ token }: { token: string }) {
  const ag = useQuery({ queryKey: ["agenda-pub", token], queryFn: () => api<AgendaPub>("GET", `/v1/publico/agenda/${token}`), retry: false });
  const [servico, setServico] = useState<string | null>(null);
  const [prof, setProf] = useState<string | null | "qualquer">(null);
  const [dia, setDia] = useState<string>(diaBrDe(Date.now()));
  const [vaga, setVaga] = useState<Vaga | null>(null);
  const [nome, setNome] = useState("");
  const [fone, setFone] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const livres = useQuery({
    queryKey: ["agenda-pub-livres", token, servico, prof, dia],
    queryFn: () => api<Vaga[]>("GET", `/v1/publico/agenda/${token}/livres?servico=${servico}&dia=${dia}${prof && prof !== "qualquer" ? `&profissional=${prof}` : ""}`),
    enabled: !!servico && !!prof,
  });
  const marcar = useMutation({
    mutationFn: () => api<{ token: string; quando: string; servico: string; profissional: string }>("POST", `/v1/publico/agenda/${token}/marcar`, { servico_id: servico, profissional_id: prof === "qualquer" ? null : prof, inicio: vaga!.inicio, nome: nome.trim(), telefone: fone }),
    onSuccess: (r) => (location.hash = `#/h/${r.token}`),
    onError: (e) => (setErro(e instanceof ErroApi ? e.message : "Não deu para marcar. Tente outro horário."), setVaga(null), void livres.refetch()),
  });

  if (ag.isError) return <Casca titulo="Agendamento"><Aviso>Este link de agendamento não existe mais. Peça o novo à loja.</Aviso></Casca>;
  if (!ag.data) return <Casca titulo="Agendamento"><p className="text-zinc-500">Carregando…</p></Casca>;
  const d = ag.data;
  const sv = d.servicos.find((s) => s.id === servico);
  const profsDoServico = d.profissionais.filter((p) => !p.servicos || !servico || p.servicos.includes(servico));

  // 1) serviço
  if (!servico)
    return (
      <Casca titulo={d.loja}>
        <div>
          <h2 className="text-2xl font-bold">Marque seu horário</h2>
          <p className="text-zinc-600">Escolha o serviço.</p>
        </div>
        {d.servicos.map((s) => (
          <button key={s.id} type="button" onClick={() => (setServico(s.id), setProf(d.profissionais.length === 1 ? d.profissionais[0]!.id : null))} className="flex items-center gap-4 rounded-2xl border border-zinc-200 bg-white p-4 text-left shadow-xs transition-transform active:scale-[.99]">
            {s.foto && <img src={`${BASE}${s.foto}`} alt="" className="size-16 shrink-0 rounded-xl object-cover" />}
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{s.descricao}</div>
              <div className="flex items-center gap-1 text-sm text-zinc-500">
                <Clock className="size-3.5" aria-hidden /> {s.duracao_min} min
              </div>
            </div>
            <div className="font-semibold">{reais(s.preco)}</div>
          </button>
        ))}
        {!d.servicos.length && <Aviso tipo="info">A loja ainda não liberou serviços para marcar por aqui.</Aviso>}
      </Casca>
    );

  // 2) profissional
  if (!prof)
    return (
      <Casca titulo={sv?.descricao ?? ""} voltar={() => setServico(null)}>
        <h2 className="text-xl font-bold">Com quem?</h2>
        <button type="button" onClick={() => setProf("qualquer")} className="rounded-2xl border border-zinc-200 bg-white p-4 text-left font-semibold">
          Tanto faz (primeiro horário livre)
        </button>
        {profsDoServico.map((p) => (
          <button key={p.id} type="button" onClick={() => setProf(p.id)} className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-4 text-left font-semibold">
            <span className="flex size-10 items-center justify-center rounded-full bg-zinc-100 text-base">{p.nome.replace(/^(Dra?\.?\s+)/i, "").charAt(0)}</span>
            {p.nome}
          </button>
        ))}
      </Casca>
    );

  // 3) dia e horário, 4) nome e telefone
  return (
    <Casca titulo={sv?.descricao ?? ""} voltar={() => (vaga ? setVaga(null) : d.profissionais.length === 1 ? setServico(null) : setProf(null))}>
      {!vaga ? (
        <>
          <h2 className="text-xl font-bold">Escolha o dia e o horário</h2>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
            {proximosDias(Math.min(d.janela_dias, 21)).map((x) => (
              <button key={x} type="button" aria-pressed={dia === x} onClick={() => setDia(x)} className={cn("flex w-16 shrink-0 flex-col items-center rounded-2xl border py-2.5", dia === x ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}>
                <span className="text-xs">{SEMANA[new Date(`${x}T12:00:00Z`).getUTCDay()]}</span>
                <span className="text-lg font-bold">{Number(x.slice(8))}</span>
              </button>
            ))}
          </div>
          {erro && <Aviso>{erro}</Aviso>}
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {(livres.data ?? []).map((v) => (
              <button key={v.inicio} type="button" onClick={() => (setErro(null), setVaga(v))} className="h-12 rounded-xl border border-zinc-200 bg-white text-base font-semibold tabular-nums active:scale-95">
                {v.hora}
              </button>
            ))}
          </div>
          {livres.isSuccess && !livres.data.length && <p className="text-zinc-500">Nenhum horário livre neste dia. Tente outro.</p>}
        </>
      ) : (
        <>
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="flex items-center gap-2 text-lg font-bold">
              <CalendarCheck className="size-5" aria-hidden /> {dataLonga(dia)}, {vaga.hora}
            </div>
            <p className="text-zinc-600">
              {sv?.descricao} com {vaga.profissional} · {reais(sv?.preco ?? 0)}
            </p>
          </div>
          <Campo rotulo="Seu nome" autoComplete="name" value={nome} onChange={(e) => setNome(e.target.value)} />
          <Campo rotulo="Seu WhatsApp (com DDD)" inputMode="tel" autoComplete="tel" placeholder="(62) 99999-9999" value={fone} onChange={(e) => setFone(e.target.value)} />
          {erro && <Aviso>{erro}</Aviso>}
          <Botao tamanho="lg" disabled={nome.trim().length < 2 || fone.replace(/\D/g, "").length < 10} carregando={marcar.isPending} onClick={() => (setErro(null), marcar.mutate())}>
            Confirmar agendamento
          </Botao>
        </>
      )}
    </Casca>
  );
}

/** Página do agendamento do cliente: confirma presença ou cancela (até a antecedência). */
export function AgendamentoCliente({ token }: { token: string }) {
  const g = useQuery({ queryKey: ["agendamento-pub", token], queryFn: () => api<{ loja: string; telefone: string | null; titulo: string; profissional: string; rotulo: string; quando: string; status: string; cliente: string | null; pode_cancelar: boolean; pode_confirmar: boolean }>("GET", `/v1/publico/agendamentos/${token}`), retry: false });
  const [erro, setErro] = useState<string | null>(null);
  const acao = useMutation({ mutationFn: (a: "confirmar" | "cancelar") => api("POST", `/v1/publico/agendamentos/${token}/${a}`, {}), onSuccess: () => void g.refetch(), onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não deu certo.") });
  if (g.isError) return <Casca titulo="Agendamento"><Aviso>Agendamento não encontrado.</Aviso></Casca>;
  if (!g.data) return <Casca titulo="Agendamento"><p className="text-zinc-500">Carregando…</p></Casca>;
  const v = g.data;
  const tom = v.status === "cancelado" ? "text-red-700" : v.status === "confirmado" ? "text-emerald-700" : "text-zinc-900";
  return (
    <Casca titulo={v.loja}>
      <div className="flex flex-col gap-2 rounded-2xl border border-zinc-200 bg-white p-6">
        <span className={cn("text-sm font-semibold uppercase tracking-wide", tom)}>{v.status === "marcado" ? "Horário marcado" : v.status === "confirmado" ? "Presença confirmada" : v.status === "cancelado" ? "Cancelado" : v.status.replace("_", " ")}</span>
        <span className="text-2xl font-bold">{v.quando}</span>
        <span className="text-zinc-600">
          {v.titulo} com {v.profissional}
        </span>
        {v.cliente && <span className="text-sm text-zinc-500">Em nome de {v.cliente}</span>}
      </div>
      {erro && <Aviso>{erro}</Aviso>}
      {v.pode_confirmar && (
        <Botao tamanho="lg" carregando={acao.isPending && acao.variables === "confirmar"} onClick={() => acao.mutate("confirmar")}>
          Confirmar presença
        </Botao>
      )}
      {v.pode_cancelar && (
        <Botao tamanho="lg" variante="secundario" carregando={acao.isPending && acao.variables === "cancelar"} onClick={() => acao.mutate("cancelar")}>
          Cancelar horário
        </Botao>
      )}
      {!v.pode_cancelar && ["marcado", "confirmado"].includes(v.status) && <p className="text-sm text-zinc-500">Para cancelar ou mudar agora, fale com a loja{v.telefone ? `: ${v.telefone}` : ""}.</p>}
      <p className="text-center text-sm text-zinc-400">Guarde este link para ver o seu horário.</p>
    </Casca>
  );
}
