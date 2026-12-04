/**
 * Equipe (spec 75 §3): Funcionários (cadastro, jornada, PIN, link do ponto), Ponto (hoje, espelho, ajustes, totens),
 * Folha (mês estimado, vales, fechar) e as páginas sem login: ponto pelo celular (GPS + selfie) e o totem (PIN + foto).
 */
import { NOME_MARCACAO, NOME_VINCULO, type TipoMarcacao } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Clock, Link2, MapPin, MonitorSmartphone, Plus, UserPlus, Users } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { api, BASE, ErroApi } from "../api";
import { Aviso, Botao, Campo, cn, Selo, Titulo } from "../ui/base";
import { CampoDinheiro, reais } from "../ui/numeros";
import { CampoFoto } from "../ui/CampoFoto";
import { Exportar } from "../ui/Exportar";

interface Funcionario {
  id: string;
  loja_id: string;
  nome: string;
  cpf: string | null;
  cargo: string | null;
  telefone: string | null;
  usuario: string | null;
  entregador: string | null;
  admissao: string | null;
  vinculo: keyof typeof NOME_VINCULO;
  base_pagamento: "mensal" | "semanal" | "diaria" | "hora";
  valor: number;
  jornada: { entrada: string; saida: string; intervalo_min: number; dias: number[] };
  pix: string | null;
  tem_pin: boolean;
  tem_link: boolean;
  tem_foto?: boolean;
  ativo: boolean;
}
const BASE_NOME = { mensal: "por mês", semanal: "por semana", diaria: "por dia", hora: "por hora" };
const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const hora = (ms: number) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const hm = (min: number) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
const mesAtual = () => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 7);
const sel = "h-12 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]";

function Abas({ atual }: { atual: "equipe" | "ponto" | "folha" }) {
  const abas: [string, string, string][] = [
    ["equipe", "Funcionários", "#/equipe"],
    ["ponto", "Ponto", "#/ponto"],
    ["folha", "Folha", "#/folha"],
  ];
  return (
    <div className="mb-6 flex gap-2">
      {abas.map(([k, n, h]) => (
        <a key={k} href={h} className={cn("h-10 rounded-full border px-4 text-sm leading-10", atual === k ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-700 hover:border-zinc-300")}>
          {n}
        </a>
      ))}
    </div>
  );
}

function Qr({ texto }: { texto: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let vivo = true;
    void QRCode.toString(texto, { type: "svg", margin: 1, width: 160 }).then((s) => vivo && setSvg(s));
    return () => {
      vivo = false;
    };
  }, [texto]);
  return <div className="size-40" dangerouslySetInnerHTML={{ __html: svg }} />;
}

// ---------------- Funcionários ----------------
export function EquipeTela() {
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ["equipe"], queryFn: () => api<Funcionario[]>("GET", "/v1/equipe/funcionarios") });
  const [editando, setEditando] = useState<Partial<Funcionario> & { pin?: string; foto_nova?: string | null } | null>(null);
  const [link, setLink] = useState<{ nome: string; url: string } | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro" | "info"; texto: string } | null>(null);
  const local = useQuery({ queryKey: ["equipe-local"], queryFn: () => api<{ lat: number; lng: number; raio_m: number } | null>("GET", "/v1/equipe/local") });
  const importar = useMutation({
    mutationFn: () => api<{ trazidos: number }>("POST", "/v1/equipe/importar", {}),
    onSuccess: (r) => (setMsg({ tipo: "ok", texto: r.trazidos ? `${r.trazidos} pessoa(s) trazida(s) dos usuários e entregadores. Complete salário e jornada.` : "Todo mundo que usa o sistema já está na equipe." }), void qc.invalidateQueries({ queryKey: ["equipe"] })),
  });
  const salvar = useMutation({
    mutationFn: async (f: Partial<Funcionario> & { pin?: string; foto_nova?: string | null }) => {
      const corpo = { nome: f.nome, cpf: f.cpf || null, cargo: f.cargo || null, telefone: f.telefone || null, admissao: f.admissao || null, vinculo: f.vinculo, base_pagamento: f.base_pagamento, valor: f.valor ?? 0, jornada: f.jornada, pix: f.pix || null, ...(f.pin ? { pin: f.pin } : {}) };
      if (f.id) return api("PATCH", `/v1/equipe/funcionarios/${f.id}`, corpo);
      const { id } = await api<{ id: string }>("POST", "/v1/equipe/funcionarios", corpo);
      // cadastro novo: a foto escolhida antes de existir o id sobe agora
      if (f.foto_nova) await api("PUT", `/v1/fotos/funcionario/${id}`, { foto: f.foto_nova });
    },
    onSuccess: () => (setEditando(null), setMsg({ tipo: "ok", texto: "Funcionário salvo." }), void qc.invalidateQueries({ queryKey: ["equipe"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  const gerarLink = useMutation({
    mutationFn: (f: Funcionario) => api<{ caminho: string }>("POST", `/v1/equipe/funcionarios/${f.id}/link`).then((r) => ({ nome: f.nome, url: `${location.origin}${location.pathname.replace(/\/$/, "")}${r.caminho}` })),
    onSuccess: (r) => (setLink(r), void qc.invalidateQueries({ queryKey: ["equipe"] })),
  });
  const marcarLocal = useMutation({
    mutationFn: () =>
      new Promise<{ lat: number; lng: number }>((ok, erro) => navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), () => erro(new Error("Não consegui pegar a localização deste aparelho.")), { enableHighAccuracy: true, timeout: 15000 })).then((p) =>
        api("PUT", "/v1/equipe/local", { ...p, raio_m: 150 }),
      ),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Local da loja salvo (raio de 150 m para o ponto pelo celular)." }), void qc.invalidateQueries({ queryKey: ["equipe-local"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof Error ? e.message : "Erro." }),
  });
  const pontoFoto = useQuery({ queryKey: ["ponto-foto"], queryFn: () => api<{ exigir: boolean }>("GET", "/v1/equipe/ponto-foto") });
  const mudarPontoFoto = useMutation({
    mutationFn: (exigir: boolean) => api("PUT", "/v1/equipe/ponto-foto", { exigir }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["ponto-foto"] }),
  });
  const novo: Partial<Funcionario> = { nome: "", vinculo: "clt", base_pagamento: "mensal", valor: 0, jornada: { entrada: "08:00", saida: "17:00", intervalo_min: 60, dias: [1, 2, 3, 4, 5] } };
  const fs = lista.data ?? [];
  return (
    <>
      <Abas atual="equipe" />
      <Titulo
        titulo="Funcionários"
        descricao="Quem trabalha na loja: salário, jornada, PIN do ponto e o link para bater pelo celular."
        acao={
          <div className="flex flex-wrap gap-2">
            <Exportar
              dados={() => ({
                nome: "Funcionários",
                colunas: ["Nome", "CPF", "Cargo", "Telefone", "Vínculo", "Base", "Valor (R$)", "Admissão"],
                linhas: fs.map((f) => [f.nome, f.cpf ?? "", f.cargo ?? "", f.telefone ?? "", NOME_VINCULO[f.vinculo] ?? f.vinculo, f.base_pagamento, f.valor / 100, f.admissao ? f.admissao.split("-").reverse().join("/") : ""]),
              })}
            />
            <Botao variante="secundario" carregando={importar.isPending} onClick={() => importar.mutate()}>
              <Users className="size-4" aria-hidden /> Trazer quem já usa o sistema
            </Botao>
            <Botao onClick={() => (setMsg(null), setEditando(novo))}>
              <UserPlus className="size-4" aria-hidden /> Novo funcionário
            </Botao>
          </div>
        }
      />
      {msg && (
        <div className="mb-4">
          <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>
        </div>
      )}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-5 py-4">
        <span className="flex items-center gap-2 text-sm text-zinc-700">
          <MapPin className="size-4 text-zinc-500" aria-hidden />
          {local.data ? `Local da loja marcado (raio de ${local.data.raio_m} m). O ponto pelo celular fora do raio fica sinalizado.` : "Marque o local da loja para conferir onde o ponto foi batido pelo celular."}
        </span>
        <Botao variante="secundario" carregando={marcarLocal.isPending} onClick={() => marcarLocal.mutate()}>
          {local.data ? "Marcar de novo daqui" : "Estou na loja: marcar o local"}
        </Botao>
      </div>
      {pontoFoto.data && (
        <label className="mb-6 flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-5 py-4">
          <span className="flex items-center gap-2 text-sm text-zinc-700">
            <Camera className="size-4 text-zinc-500" aria-hidden />
            {pontoFoto.data.exigir ? "Foto obrigatória ao bater o ponto (celular e totem)." : "Ponto sem foto: vale o PIN no totem e a localização no celular."}
          </span>
          <span className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="size-5 accent-zinc-900" checked={pontoFoto.data.exigir} disabled={mudarPontoFoto.isPending} onChange={(e) => mudarPontoFoto.mutate(e.target.checked)} /> Exigir foto no ponto
          </span>
        </label>
      )}
      <div className="grid gap-3">
        {fs.length === 0 && !lista.isLoading && <p className="rounded-2xl border border-dashed border-zinc-200 p-8 text-center text-zinc-500">Ninguém na equipe ainda. Traga quem já usa o sistema (caixa, vendedor, entregador) ou cadastre.</p>}
        {fs.map((f) => (
          <div key={f.id} className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white px-5 py-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 font-semibold">
                {f.nome} {!f.ativo && <Selo>inativo</Selo>}
              </div>
              <div className="text-sm text-zinc-500">
                {[f.cargo, NOME_VINCULO[f.vinculo], f.valor ? `${reais(f.valor)} ${BASE_NOME[f.base_pagamento]}` : "salário a definir", `${f.jornada.entrada}–${f.jornada.saida}`, f.usuario ? `usa o sistema como ${f.usuario}` : null, f.entregador ? "entregador" : null].filter(Boolean).join(" · ")}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {!f.tem_pin && <Selo tom="alerta">sem PIN</Selo>}
              {f.tem_foto === false && <Selo>sem foto</Selo>}
              <Botao variante="secundario" onClick={() => gerarLink.mutate(f)} carregando={gerarLink.isPending && gerarLink.variables?.id === f.id}>
                <Link2 className="size-4" aria-hidden /> {f.tem_link ? "Novo link do ponto" : "Link do ponto"}
              </Botao>
              <Botao variante="secundario" onClick={() => (setMsg(null), setEditando(f))}>
                Editar
              </Botao>
            </div>
          </div>
        ))}
      </div>
      {link && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4" role="dialog" aria-modal="true" aria-label="Link do ponto">
          <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-3xl bg-white p-8 text-center">
            <h2 className="text-xl font-bold">Ponto de {link.nome}</h2>
            <Qr texto={link.url} />
            <p className="text-sm text-zinc-500">A pessoa abre no celular dela e bate o ponto com a localização e uma selfie. O link é pessoal; gerar outro invalida este.</p>
            <input readOnly value={link.url} className="h-11 w-full rounded-xl border border-zinc-200 px-3 text-xs" onFocus={(e) => e.target.select()} />
            <Botao className="w-full" onClick={() => setLink(null)}>
              Pronto
            </Botao>
          </div>
        </div>
      )}
      {editando && <EditarFuncionario f={editando} salvando={salvar.isPending} aoFechar={() => setEditando(null)} aoSalvar={(f) => salvar.mutate(f)} />}
    </>
  );
}

function EditarFuncionario({ f: inicial, salvando, aoFechar, aoSalvar }: { f: Partial<Funcionario> & { pin?: string; foto_nova?: string | null }; salvando: boolean; aoFechar: () => void; aoSalvar: (f: Partial<Funcionario> & { pin?: string; foto_nova?: string | null }) => void }) {
  const [f, setF] = useState(inicial);
  const j = f.jornada ?? { entrada: "08:00", saida: "17:00", intervalo_min: 60, dias: [1, 2, 3, 4, 5] };
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-950/50 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="Funcionário">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 rounded-3xl bg-white p-6 sm:p-8">
        <div className="flex items-start justify-between">
          <h2 className="text-xl font-bold">{f.id ? f.nome : "Novo funcionário"}</h2>
          <Botao variante="secundario" onClick={aoFechar}>
            Fechar
          </Botao>
        </div>
        <CampoFoto tipo="funcionario" id={f.id} pendente={f.foto_nova ?? null} aoEscolher={(foto) => setF({ ...f, foto_nova: foto })} ajuda="Aparece no ponto e no totem, para conferir quem bateu." />
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo rotulo="Nome" value={f.nome ?? ""} onChange={(e) => setF({ ...f, nome: e.target.value })} />
          <Campo rotulo="Cargo" value={f.cargo ?? ""} onChange={(e) => setF({ ...f, cargo: e.target.value })} />
          <Campo rotulo="CPF" inputMode="numeric" value={f.cpf ?? ""} onChange={(e) => setF({ ...f, cpf: e.target.value })} />
          <Campo rotulo="Admissão" type="date" value={f.admissao ?? ""} onChange={(e) => setF({ ...f, admissao: e.target.value })} />
          <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
            Vínculo
            <select className={sel} value={f.vinculo} onChange={(e) => setF({ ...f, vinculo: e.target.value as Funcionario["vinculo"] })}>
              {Object.entries(NOME_VINCULO).map(([k, n]) => (
                <option key={k} value={k}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
            Recebe
            <select className={sel} value={f.base_pagamento} onChange={(e) => setF({ ...f, base_pagamento: e.target.value as Funcionario["base_pagamento"] })}>
              {Object.entries(BASE_NOME).map(([k, n]) => (
                <option key={k} value={k}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <CampoDinheiro rotulo={`Valor ${BASE_NOME[f.base_pagamento ?? "mensal"]}`} valor={f.valor ?? null} aoMudar={(v) => setF({ ...f, valor: v ?? 0 })} />
          <Campo rotulo="Pix para pagamento" value={f.pix ?? ""} onChange={(e) => setF({ ...f, pix: e.target.value })} />
        </div>
        <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-4">
          <div className="font-semibold">Jornada</div>
          <div className="grid grid-cols-3 gap-3">
            <Campo rotulo="Entrada" type="time" value={j.entrada} onChange={(e) => setF({ ...f, jornada: { ...j, entrada: e.target.value } })} />
            <Campo rotulo="Saída" type="time" value={j.saida} onChange={(e) => setF({ ...f, jornada: { ...j, saida: e.target.value } })} />
            <Campo rotulo="Intervalo (min)" inputMode="numeric" value={String(j.intervalo_min)} onChange={(e) => setF({ ...f, jornada: { ...j, intervalo_min: Number(e.target.value.replace(/\D/g, "")) || 0 } })} />
          </div>
          <div className="flex flex-wrap gap-2">
            {DIAS.map((d, i) => (
              <button key={d} type="button" onClick={() => setF({ ...f, jornada: { ...j, dias: j.dias.includes(i) ? j.dias.filter((x) => x !== i) : [...j.dias, i].sort() } })} className={cn("h-9 rounded-full border px-3.5 text-sm", j.dias.includes(i) ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-700")}>
                {d}
              </button>
            ))}
          </div>
        </div>
        <Campo rotulo={f.tem_pin ? "PIN do ponto (deixe em branco para manter)" : "PIN do ponto (4 a 8 números, para o totem)"} inputMode="numeric" type="password" autoComplete="new-password" value={f.pin ?? ""} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, "") })} />
        <Botao tamanho="lg" disabled={!f.nome || (f.nome ?? "").trim().length < 2} carregando={salvando} onClick={() => aoSalvar(f)}>
          Salvar
        </Botao>
      </div>
    </div>
  );
}

// ---------------- Ponto (gestor) ----------------
interface Marcacao {
  id: string;
  momento: number;
  tipo: string;
  meio?: string;
  situacao: string;
  distancia_m?: number | null;
  motivo?: string | null;
}

export function PontoTela() {
  const qc = useQueryClient();
  const hoje = useQuery({ queryKey: ["ponto-hoje"], queryFn: () => api<{ id: string; nome: string; cargo: string | null; marcacoes: Marcacao[]; na_loja: boolean; trabalhados: number }[]>("GET", "/v1/ponto/hoje"), refetchInterval: 30_000 });
  const [quem, setQuem] = useState<string | null>(null);
  const [mes, setMes] = useState(mesAtual());
  const esp = useQuery({ queryKey: ["espelho", quem, mes], queryFn: () => api<{ funcionario: { nome: string }; dias: { dia: string; feriado: string | null; marcacoes: Marcacao[]; trabalhados: number; previstos: number; extra: number; falta: number }[]; trabalhados: number; previstos: number; extra: number; falta: number; fora_do_raio: number }>("GET", `/v1/ponto/espelho?funcionario_id=${quem}&mes=${mes}`), enabled: !!quem });
  const totens = useQuery({ queryKey: ["totens"], queryFn: () => api<{ id: string; nome: string; ativo: number; visto_em: number | null }[]>("GET", "/v1/ponto/totens") });
  const [ajuste, setAjuste] = useState<{ dia: string; hora: string; motivo: string; substitui?: string } | null>(null);
  const [totemNovo, setTotemNovo] = useState<{ nome: string; url?: string } | null>(null);
  const [foto, setFoto] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const ajustar = useMutation({
    mutationFn: () => api("POST", "/v1/ponto/ajuste", { funcionario_id: quem, momento: Date.parse(`${ajuste!.dia}T${ajuste!.hora}:00-03:00`), motivo: ajuste!.motivo, ...(ajuste!.substitui ? { substitui_id: ajuste!.substitui } : {}) }),
    onSuccess: () => (setAjuste(null), setMsg({ tipo: "ok", texto: "Ajuste registrado com o motivo." }), void qc.invalidateQueries({ queryKey: ["espelho"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Erro." }),
  });
  const criarTotem = useMutation({
    mutationFn: (nome: string) => api<{ caminho: string }>("POST", "/v1/ponto/totens", { nome }),
    onSuccess: (r, nome) => (setTotemNovo({ nome, url: `${location.origin}${location.pathname.replace(/\/$/, "")}${r.caminho}` }), void qc.invalidateQueries({ queryKey: ["totens"] })),
  });
  async function verFoto(id: string) {
    setFoto((await api<{ foto: string }>("GET", `/v1/ponto/marcacoes/${id}/foto`)).foto);
  }
  const chip = (m: Marcacao) => (
    <button key={m.id} type="button" onClick={() => void verFoto(m.id)} title={m.motivo ?? undefined} className={cn("rounded-full px-2.5 py-1 text-xs tabular-nums", m.situacao === "fora_do_raio" ? "bg-amber-100 text-amber-900" : m.situacao === "ok" ? "bg-zinc-100 text-zinc-700" : "bg-sky-100 text-sky-900")}>
      {hora(m.momento)}
      {m.situacao === "fora_do_raio" ? " · fora do raio" : m.situacao === "incluida" || m.situacao === "ajustada" ? " · ajuste" : ""}
    </button>
  );
  return (
    <>
      <Abas atual="ponto" />
      <Titulo
        titulo="Ponto"
        descricao="Quem está na loja agora, o espelho do mês e os ajustes. Toque num horário para ver a foto."
        acao={
          <div className="flex flex-wrap gap-2">
            {esp.data && (
              <Exportar
                dados={() => ({
                  nome: `Espelho de ponto ${esp.data!.funcionario.nome} ${mes.split("-").reverse().join("-")}`,
                  colunas: ["Dia", "Feriado", "Marcações", "Trabalhado", "Previsto", "Extra", "Falta"],
                  linhas: esp.data!.dias.map((d) => [d.dia.split("-").reverse().join("/"), d.feriado ?? "", d.marcacoes.map((m) => new Date(m.momento).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })).join(" "), hm(d.trabalhados), hm(d.previstos), hm(d.extra), hm(d.falta)]),
                })}
              />
            )}
            <Botao variante="secundario" onClick={() => setTotemNovo({ nome: "Tablet da entrada" })}>
              <MonitorSmartphone className="size-4" aria-hidden /> Parear totem
            </Botao>
          </div>
        }
      />
      {msg && (
        <div className="mb-4">
          <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>
        </div>
      )}
      <section className="mb-8 grid gap-3">
        <h2 className="font-semibold">Hoje</h2>
        {(hoje.data ?? []).map((f) => (
          <button key={f.id} type="button" onClick={() => setQuem(f.id)} className={cn("flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-white px-5 py-3 text-left", quem === f.id ? "border-zinc-900" : "border-zinc-200")}>
            <span className="flex items-center gap-3">
              <span className={cn("size-2.5 rounded-full", f.na_loja ? "bg-emerald-500" : "bg-zinc-300")} aria-hidden />
              <span className="font-medium">{f.nome}</span>
              <span className="text-sm text-zinc-500">{f.na_loja ? "na loja" : f.marcacoes.length ? "saiu" : "não bateu"}</span>
            </span>
            <span className="flex flex-wrap items-center gap-1.5">
              {f.marcacoes.map(chip)}
              <span className="ml-2 text-sm tabular-nums text-zinc-600">{hm(f.trabalhados)}</span>
            </span>
          </button>
        ))}
        {hoje.data && !hoje.data.length && <p className="text-sm text-zinc-500">Cadastre a equipe em Funcionários.</p>}
      </section>
      {quem && esp.data && (
        <section className="mb-8 rounded-2xl border border-zinc-200 bg-white p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">Espelho de {esp.data.funcionario.nome}</h2>
            <div className="flex items-center gap-2">
              <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} className="h-10 rounded-xl border border-zinc-200 px-3 text-sm" aria-label="Mês" />
              <Botao variante="secundario" onClick={() => setAjuste({ dia: new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10), hora: "08:00", motivo: "" })}>
                <Plus className="size-4" aria-hidden /> Incluir marcação
              </Botao>
            </div>
          </div>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Trabalhado", hm(esp.data.trabalhados)],
              ["Previsto", hm(esp.data.previstos)],
              ["Hora extra", hm(esp.data.extra)],
              ["Faltas e atrasos", hm(esp.data.falta)],
            ].map(([n, v]) => (
              <div key={n} className="rounded-2xl bg-zinc-50 p-3">
                <div className="text-xl font-bold tabular-nums">{v}</div>
                <div className="text-xs text-zinc-500">{n}</div>
              </div>
            ))}
          </div>
          <div className="divide-y divide-zinc-100 text-sm">
            {esp.data.dias
              .filter((d) => d.previstos || d.marcacoes.length || d.feriado)
              .map((d) => (
                <div key={d.dia} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="w-28 tabular-nums">
                    {d.dia.split("-").reverse().slice(0, 2).join("/")} {DIAS[new Date(`${d.dia}T12:00:00Z`).getUTCDay()]}
                    {d.feriado && <span className="block text-xs text-zinc-500">{d.feriado}</span>}
                  </span>
                  <span className="flex flex-1 flex-wrap gap-1.5">{d.marcacoes.map(chip)}</span>
                  <span className={cn("tabular-nums", d.falta ? "text-red-700" : d.extra ? "text-emerald-700" : "text-zinc-600")}>
                    {hm(d.trabalhados)}
                    {d.extra ? ` (+${hm(d.extra)})` : d.falta ? ` (−${hm(d.falta)})` : ""}
                  </span>
                </div>
              ))}
          </div>
        </section>
      )}
      <section className="grid gap-2">
        <h2 className="font-semibold">Totens</h2>
        {(totens.data ?? []).filter((t) => t.ativo).map((t) => (
          <div key={t.id} className="flex items-center justify-between rounded-2xl border border-zinc-200 bg-white px-5 py-3 text-sm">
            <span>{t.nome}</span>
            <span className="text-zinc-500">{t.visto_em ? `visto ${new Date(t.visto_em).toLocaleString("pt-BR")}` : "ainda não abriu"}</span>
          </div>
        ))}
        {totens.data && !totens.data.some((t) => t.ativo) && <p className="text-sm text-zinc-500">Pareie um tablet na entrada: o funcionário digita o PIN e a câmera tira a foto.</p>}
      </section>
      {ajuste && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4" role="dialog" aria-modal="true" aria-label="Ajuste do ponto">
          <div className="flex w-full max-w-md flex-col gap-4 rounded-3xl bg-white p-6">
            <h2 className="text-lg font-bold">Incluir marcação</h2>
            <div className="grid grid-cols-2 gap-3">
              <Campo rotulo="Dia" type="date" value={ajuste.dia} onChange={(e) => setAjuste({ ...ajuste, dia: e.target.value })} />
              <Campo rotulo="Hora" type="time" value={ajuste.hora} onChange={(e) => setAjuste({ ...ajuste, hora: e.target.value })} />
            </div>
            <Campo rotulo="Motivo" value={ajuste.motivo} onChange={(e) => setAjuste({ ...ajuste, motivo: e.target.value })} ajuda="Fica registrado com o seu nome." />
            <div className="flex gap-2">
              <Botao variante="secundario" className="flex-1" onClick={() => setAjuste(null)}>
                Cancelar
              </Botao>
              <Botao className="flex-1" disabled={ajuste.motivo.trim().length < 5} carregando={ajustar.isPending} onClick={() => ajustar.mutate()}>
                Registrar
              </Botao>
            </div>
          </div>
        </div>
      )}
      {totemNovo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4" role="dialog" aria-modal="true" aria-label="Parear totem">
          <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-3xl bg-white p-6 text-center">
            <h2 className="text-lg font-bold">Totem de ponto</h2>
            {totemNovo.url ? (
              <>
                <Qr texto={totemNovo.url} />
                <p className="text-sm text-zinc-500">Abra este endereço no tablet da loja (com câmera). Ele fica pareado; o funcionário digita o PIN e tira a foto.</p>
                <input readOnly value={totemNovo.url} className="h-11 w-full rounded-xl border border-zinc-200 px-3 text-xs" onFocus={(e) => e.target.select()} />
                <Botao className="w-full" onClick={() => setTotemNovo(null)}>
                  Pronto
                </Botao>
              </>
            ) : (
              <>
                <Campo rotulo="Nome do totem" value={totemNovo.nome} onChange={(e) => setTotemNovo({ nome: e.target.value })} />
                <Botao className="w-full" carregando={criarTotem.isPending} onClick={() => criarTotem.mutate(totemNovo.nome)}>
                  Gerar endereço
                </Botao>
              </>
            )}
          </div>
        </div>
      )}
      {foto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/70 p-4" role="dialog" aria-modal="true" aria-label="Foto do ponto" onClick={() => setFoto(null)}>
          <img src={foto} alt="Foto tirada no ponto" className="max-h-[80vh] rounded-2xl" />
        </div>
      )}
    </>
  );
}

// ---------------- Folha ----------------
interface LinhaFolha {
  funcionario_id: string;
  nome: string;
  cargo: string | null;
  vinculo: string;
  status: string;
  salario: number;
  extras: number;
  faltas: number;
  comissao: number;
  bonus: number;
  bruto: number;
  inss: number;
  irrf: number;
  adiantado: number;
  descontos: number;
  liquido: number;
  fgts: number;
  provisoes: number;
  custo_empresa: number;
  horas?: { trabalhados: number; extra: number; falta: number };
  lancamentos?: { id: string; tipo: string; valor: number; descricao: string | null }[];
}

export function FolhaTela() {
  const qc = useQueryClient();
  const [mes, setMes] = useState(mesAtual());
  const folha = useQuery({ queryKey: ["folha", mes], queryFn: () => api<{ linhas: LinhaFolha[]; totais: Record<string, number> }>("GET", `/v1/folha?mes=${mes}`) });
  const [lanc, setLanc] = useState<{ funcionario_id: string; nome: string; tipo: string; valor: number | null; descricao: string } | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const lancar = useMutation({
    mutationFn: () => api("POST", "/v1/folha/lancamentos", { funcionario_id: lanc!.funcionario_id, mes, tipo: lanc!.tipo, valor: lanc!.valor, descricao: lanc!.descricao || undefined }),
    onSuccess: () => (setLanc(null), void qc.invalidateQueries({ queryKey: ["folha"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Erro." }),
  });
  const fechar = useMutation({
    mutationFn: () => api<{ fechadas: number; vencimento: string }>("POST", "/v1/folha/fechar", { mes }),
    onSuccess: (r) => (setMsg({ tipo: "ok", texto: `${r.fechadas} folha(s) fechada(s). Os salários foram para Contas a pagar com vencimento em ${r.vencimento.split("-").reverse().join("/")}.` }), void qc.invalidateQueries({ queryKey: ["folha"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Erro." }),
  });
  const t = folha.data?.totais ?? {};
  const abertas = (folha.data?.linhas ?? []).filter((l) => l.status === "aberta").length;
  return (
    <>
      <Abas atual="folha" />
      <Titulo
        titulo="Folha de pagamento"
        descricao="Salário, hora extra, faltas, comissões e vales do mês. INSS, IRRF e encargos são estimativa para o seu contador conferir."
        acao={
          <div className="flex items-center gap-2">
            <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} className="h-10 rounded-xl border border-zinc-200 px-3 text-sm" aria-label="Mês" />
            <Exportar
              dados={() => ({
                nome: `Folha de pagamento ${mes.split("-").reverse().join("-")}`,
                subtitulo: "INSS, IRRF e encargos estimados: conferir com o contador",
                colunas: ["Funcionário", "Cargo", "Situação", "Salário", "Extras", "Faltas", "Comissão", "Bônus", "Bruto", "INSS", "IRRF", "Adiantado", "Descontos", "Líquido", "FGTS", "Custo empresa"],
                linhas: (folha.data?.linhas ?? []).map((l) => [l.nome, l.cargo ?? "", l.status, l.salario / 100, l.extras / 100, l.faltas / 100, l.comissao / 100, l.bonus / 100, l.bruto / 100, l.inss / 100, l.irrf / 100, l.adiantado / 100, l.descontos / 100, l.liquido / 100, l.fgts / 100, l.custo_empresa / 100]),
              })}
            />
            {(folha.data?.linhas ?? []).some((l) => l.status !== "aberta") && (
              <a href={`#/pagar?q=${encodeURIComponent(`Folha ${mes}`)}`} className="flex h-10 items-center rounded-xl px-3 text-sm font-medium text-zinc-700 underline-offset-4 hover:underline">
                Ver no Contas a pagar
              </a>
            )}
            <Botao disabled={!abertas} carregando={fechar.isPending} onClick={() => (setMsg(null), (mes < mesAtual() || window.confirm("O mês ainda não acabou. Fechar agora congela as horas até hoje. Fechar mesmo assim?")) && fechar.mutate())}>
              Fechar o mês
            </Botao>
          </div>
        }
      />
      {msg && (
        <div className="mb-4">
          <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>
        </div>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["A pagar (líquido)", t.liquido],
          ["Salários e extras (bruto)", t.bruto],
          ["FGTS, 13º e férias", (t.fgts ?? 0) + (t.provisoes ?? 0)],
          ["Custo da equipe", t.custo_empresa],
        ].map(([n, v]) => (
          <div key={n as string} className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="text-2xl font-bold tabular-nums">{reais(Number(v ?? 0))}</div>
            <div className="text-sm text-zinc-500">{n}</div>
          </div>
        ))}
      </div>
      <div className="grid gap-3">
        {(folha.data?.linhas ?? []).map((l) => (
          <div key={l.funcionario_id} className="rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 font-semibold">
                  {l.nome} <Selo tom={l.status === "aberta" ? "neutro" : "marca"}>{l.status === "aberta" ? "aberta" : "fechada"}</Selo>
                </div>
                <div className="text-sm text-zinc-500">
                  {[l.cargo, NOME_VINCULO[l.vinculo as keyof typeof NOME_VINCULO], l.horas ? `${hm(l.horas.trabalhados)} trabalhadas` : null, l.horas?.extra ? `+${hm(l.horas.extra)} extra` : null, l.horas?.falta ? `−${hm(l.horas.falta)} falta` : null].filter(Boolean).join(" · ")}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xl font-bold tabular-nums">{reais(l.liquido)}</div>
                <div className="text-xs text-zinc-500">a pagar · custo {reais(l.custo_empresa)}</div>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
              {(
                [
                  ["Salário", l.salario],
                  ["Hora extra", l.extras],
                  ["Faltas", -l.faltas],
                  ["Comissão", l.comissao],
                  ["Bônus", l.bonus],
                  ["INSS", -l.inss],
                  ["IRRF", -l.irrf],
                  ["Vales e adiantamentos", -l.adiantado],
                ] as [string, number][]
              )
                .filter(([, v]) => v)
                .map(([n, v]) => (
                  <div key={n} className="flex justify-between gap-2">
                    <span className="text-zinc-500">{n}</span>
                    <span className={cn("tabular-nums", v < 0 && "text-red-700")}>{reais(v)}</span>
                  </div>
                ))}
            </div>
            {l.status === "aberta" && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Botao variante="secundario" onClick={() => setLanc({ funcionario_id: l.funcionario_id, nome: l.nome, tipo: "vale", valor: null, descricao: "" })}>
                  <Plus className="size-4" aria-hidden /> Vale, bônus ou desconto
                </Botao>
              </div>
            )}
          </div>
        ))}
        {folha.data && !folha.data.linhas.length && <p className="text-sm text-zinc-500">Cadastre a equipe em Funcionários.</p>}
      </div>
      {lanc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4" role="dialog" aria-modal="true" aria-label="Lançamento da folha">
          <div className="flex w-full max-w-md flex-col gap-4 rounded-3xl bg-white p-6">
            <h2 className="text-lg font-bold">{lanc.nome}</h2>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
              Tipo
              <select className={sel} value={lanc.tipo} onChange={(e) => setLanc({ ...lanc, tipo: e.target.value })}>
                <option value="vale">Vale</option>
                <option value="adiantamento">Adiantamento</option>
                <option value="bonus">Bônus</option>
                <option value="comissao">Comissão</option>
                <option value="extra">Hora extra combinada</option>
                <option value="desconto">Desconto</option>
              </select>
            </label>
            <CampoDinheiro rotulo="Valor" valor={lanc.valor} aoMudar={(v) => setLanc({ ...lanc, valor: v })} />
            <Campo rotulo="Descrição" value={lanc.descricao} onChange={(e) => setLanc({ ...lanc, descricao: e.target.value })} />
            <div className="flex gap-2">
              <Botao variante="secundario" className="flex-1" onClick={() => setLanc(null)}>
                Cancelar
              </Botao>
              <Botao className="flex-1" disabled={!lanc.valor} carregando={lancar.isPending} onClick={() => lancar.mutate()}>
                Lançar
              </Botao>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ---------------- sem login: câmera ----------------
function useCamera(ligada = true) {
  const video = useRef<HTMLVideoElement>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    if (!ligada) return;
    let stream: MediaStream | null = null;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: "user", width: 480, height: 480 }, audio: false })
      .then((s) => {
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play();
        }
      })
      .catch(() => setErro("Libere a câmera para tirar a foto do ponto."));
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, [ligada]);
  function foto(): string | null {
    const v = video.current;
    if (!v || !v.videoWidth) return null;
    const c = document.createElement("canvas");
    const lado = 320;
    c.width = lado;
    c.height = Math.round((lado * v.videoHeight) / v.videoWidth);
    c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.6);
  }
  return { video, erro, foto };
}

const TelaCheia = ({ children }: { children: React.ReactNode }) => <div className="flex min-h-dvh flex-col items-center justify-center bg-zinc-50 p-4">{children}</div>;

/** Ponto pelo celular (link pessoal): localização + selfie. */
export function PontoCelular({ token }: { token: string }) {
  const info = useQuery({ queryKey: ["ponto-link", token], queryFn: () => api<{ nome: string; empresa: string; loja: string; proxima: TipoMarcacao; hoje: { momento: number; tipo: string; situacao: string }[]; exige_foto?: boolean }>("GET", `/v1/ponto/link/${token}`), retry: false });
  const comFoto = info.data?.exige_foto !== false;
  const cam = useCamera(!!info.data && comFoto);
  const [estado, setEstado] = useState<{ tipo: "ok" | "erro" | "info"; texto: string } | null>(null);
  const [batendo, setBatendo] = useState(false);
  async function bater() {
    setEstado({ tipo: "info", texto: "Pegando a localização…" });
    setBatendo(true);
    try {
      const pos = await new Promise<GeolocationPosition>((ok, erro) => navigator.geolocation.getCurrentPosition(ok, erro, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }));
      const foto = comFoto ? cam.foto() : null;
      if (comFoto && !foto) throw new Error("A câmera ainda não abriu. Espere um segundo e tente de novo.");
      const r = await api<{ tipo: TipoMarcacao; momento: number; situacao: string }>("POST", `/v1/ponto/link/${token}/bater`, { lat: pos.coords.latitude, lng: pos.coords.longitude, precisao: pos.coords.accuracy, ...(foto ? { foto } : {}), aparelho: navigator.userAgent.slice(0, 180) });
      setEstado({ tipo: r.situacao === "ok" ? "ok" : "info", texto: `${NOME_MARCACAO[r.tipo]} registrada às ${hora(r.momento)}.${r.situacao === "fora_do_raio" ? " Você está longe da loja; o gestor vai conferir." : ""}` });
      void info.refetch();
    } catch (e) {
      setEstado({ tipo: "erro", texto: e instanceof ErroApi ? e.message : e instanceof GeolocationPositionError ? "Ligue a localização do celular e permita para este site." : e instanceof Error ? e.message : "Não foi possível registrar." });
    } finally {
      setBatendo(false);
    }
  }
  if (info.isError) return <TelaCheia><Aviso>{info.error instanceof Error ? info.error.message : "Link inválido."}</Aviso></TelaCheia>;
  const d = info.data;
  return (
    <TelaCheia>
      <div className="flex w-full max-w-sm flex-col items-center gap-5 rounded-3xl bg-white p-6 text-center shadow-sm">
        <div>
          <div className="text-sm text-zinc-500">{d ? `${d.empresa}${d.loja !== d.empresa ? ` · ${d.loja}` : ""}` : "…"}</div>
          <h1 className="text-2xl font-bold">{d?.nome ?? "Ponto"}</h1>
        </div>
        {comFoto ? (
          <div className="relative size-56 overflow-hidden rounded-full bg-zinc-100">
            <video ref={cam.video} playsInline muted className="size-full -scale-x-100 object-cover" />
            {!cam.video.current?.srcObject && <Camera className="absolute inset-0 m-auto size-10 text-zinc-400" aria-hidden />}
          </div>
        ) : (
          <div className="grid size-40 place-items-center rounded-full bg-zinc-100">
            <MapPin className="size-12 text-zinc-400" aria-hidden />
          </div>
        )}
        {cam.erro && <Aviso>{cam.erro}</Aviso>}
        {estado && <Aviso tipo={estado.tipo}>{estado.texto}</Aviso>}
        <Botao tamanho="lg" className="h-16 w-full text-lg" carregando={batendo} disabled={!d} onClick={() => void bater()}>
          <Clock className="size-5" aria-hidden /> Bater {d ? NOME_MARCACAO[d.proxima].toLowerCase() : "ponto"}
        </Botao>
        {d && d.hoje.length > 0 && (
          <div className="w-full text-left text-sm">
            <div className="mb-1 font-medium">Hoje</div>
            {d.hoje.map((m) => (
              <div key={m.momento} className="flex justify-between text-zinc-600">
                <span>{NOME_MARCACAO[m.tipo as TipoMarcacao] ?? "Ajuste"}</span>
                <span className="tabular-nums">{hora(m.momento)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </TelaCheia>
  );
}

/** Totem da loja (tablet pareado): PIN + foto. O token fica guardado no aparelho. */
export function PontoTotem({ token: doLink }: { token: string }) {
  const CHAVE = "caixai.totem_ponto";
  const [token] = useState(() => {
    try {
      if (doLink) localStorage.setItem(CHAVE, doLink);
      return doLink || localStorage.getItem(CHAVE) || "";
    } catch {
      return doLink;
    }
  });
  const info = useQuery({
    queryKey: ["totem", token],
    queryFn: async () => {
      const r = await fetch(`${BASE}/v1/ponto/totem`, { headers: { "x-totem": token } });
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { mensagem?: string } | null)?.mensagem ?? "Totem não pareado.");
      return (await r.json()) as { empresa: string; loja: string; totem: string; exige_foto?: boolean };
    },
    retry: false,
  });
  const comFoto = info.data?.exige_foto !== false;
  const cam = useCamera(!!info.data && comFoto);
  const [pin, setPin] = useState("");
  const [estado, setEstado] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  useEffect(() => {
    if (!estado) return;
    const x = setTimeout(() => setEstado(null), 6000);
    return () => clearTimeout(x);
  }, [estado]);
  async function bater() {
    const foto = comFoto ? cam.foto() : null;
    if (comFoto && !foto) return setEstado({ tipo: "erro", texto: "A câmera ainda não abriu." });
    setEnviando(true);
    try {
      const r = await fetch(`${BASE}/v1/ponto/totem/bater`, { method: "POST", headers: { "content-type": "application/json", "x-totem": token }, body: JSON.stringify({ pin, ...(foto ? { foto } : {}) }) });
      const j = (await r.json()) as { nome?: string; tipo?: TipoMarcacao; momento?: number; mensagem?: string };
      if (!r.ok) throw new Error(j.mensagem ?? "Não foi possível registrar.");
      setEstado({ tipo: "ok", texto: `${j.nome}: ${NOME_MARCACAO[j.tipo!]} às ${hora(j.momento!)}` });
    } catch (e) {
      setEstado({ tipo: "erro", texto: e instanceof Error ? e.message : "Erro." });
    } finally {
      setPin("");
      setEnviando(false);
    }
  }
  const tecla = (k: string) => (k === "⌫" ? setPin(pin.slice(0, -1)) : k === "OK" ? pin.length >= 4 && void bater() : pin.length < 8 && setPin(pin + k));
  if (info.isError) return <TelaCheia><Aviso>{info.error instanceof Error ? info.error.message : "Totem não pareado."}</Aviso></TelaCheia>;
  return (
    <TelaCheia>
      <div className="flex w-full max-w-md flex-col items-center gap-5 rounded-3xl bg-white p-6 text-center shadow-sm">
        <div>
          <div className="text-sm text-zinc-500">{info.data ? `${info.data.empresa}${info.data.loja !== info.data.empresa ? ` · ${info.data.loja}` : ""}` : "…"}</div>
          <h1 className="text-2xl font-bold">Bater o ponto</h1>
          <div className="text-4xl font-bold tabular-nums">{hora(Date.now())}</div>
        </div>
        {comFoto && (
          <div className="size-40 overflow-hidden rounded-full bg-zinc-100">
            <video ref={cam.video} playsInline muted className="size-full -scale-x-100 object-cover" />
          </div>
        )}
        {cam.erro && <Aviso>{cam.erro}</Aviso>}
        {estado && <Aviso tipo={estado.tipo}>{estado.texto}</Aviso>}
        <div className="h-10 text-3xl tracking-[0.5em]" aria-label="PIN digitado">
          {"•".repeat(pin.length)}
        </div>
        <div className="grid w-full grid-cols-3 gap-2" role="group" aria-label="Teclado do PIN">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"].map((k) => (
            <button key={k} type="button" disabled={enviando} onClick={() => tecla(k)} className={cn("h-16 rounded-2xl text-2xl font-semibold active:scale-[.98]", k === "OK" ? "bg-zinc-900 text-white" : "bg-zinc-100")}>
              {k}
            </button>
          ))}
        </div>
      </div>
    </TelaCheia>
  );
}
