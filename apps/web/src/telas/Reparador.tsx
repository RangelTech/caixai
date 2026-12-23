import { useMutation, useQuery } from "@tanstack/react-query";
import { Camera, Check, ClipboardList, Clock, Search, ShieldAlert, Sparkles, Wrench, X } from "lucide-react";
import { useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { Botao, Titulo, cn } from "../ui/base";

/**
 * Assistente do reparador (spec 90 §3): auxílio ao mecânico na manutenção do veículo. Celular primeiro: placa no topo,
 * câmera grande, a pergunta e a resposta em cartões. Abre solto ou de uma OS (#/reparador?os=<id>).
 */

interface Resposta {
  causas: { causa: string; chance: string }[];
  testes: string[];
  passos: string[];
  pecas: { nome: string; quantidade: number; produto: { id: string; descricao: string; preco: number } | null }[];
  tempo: string | null;
  cuidados: string[];
  fonte: "base" | "geral";
}

/** Reduz a foto no aparelho (até 1280 px, JPEG) antes de mandar. */
function reduzir(arquivo: File): Promise<string> {
  return new Promise((ok, falha) => {
    const img = new Image();
    img.onload = () => {
      const escala = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * escala);
      c.height = Math.round(img.height * escala);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      ok(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = falha;
    img.src = URL.createObjectURL(arquivo);
  });
}

/** Corpo para pôr a peça sugerida na OS: a OS conta quantidade em milésimos (1000 = 1 unidade); a IA devolve unidades. */
export function corpoPecaOs(p: { produto: { id: string } | null; quantidade: number }) {
  return { produto_id: p.produto!.id, quantidade: Math.max(1000, Math.round(p.quantidade * 1000)) };
}

export function Reparador() {
  const os = new URLSearchParams(location.hash.split("?")[1] ?? "").get("os");
  const [placa, setPlaca] = useState("");
  const [buscada, setBuscada] = useState("");
  const [pergunta, setPergunta] = useState("");
  const [fotos, setFotos] = useState<string[]>([]);
  const [feito, setFeito] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const detalheOs = useQuery({ queryKey: ["os", os], queryFn: () => api<{ numero: number; equipamento: string; marca_modelo: string | null; placa: string | null; defeito: string; laudo: string | null }>("GET", `/v1/os/${os}`), enabled: !!os });
  const hist = useQuery({ queryKey: ["reparador-hist", buscada], queryFn: () => api<{ veiculo: { modelo: string; ano: string | null; motor: string | null; cliente: string } | null; servicos: { numero: number; momento: number; defeito: string; laudo: string | null }[] }>("GET", `/v1/reparador/historico?placa=${buscada}`), enabled: buscada.length >= 6, retry: false });
  const perguntar = useMutation({
    mutationFn: () => api<{ resposta: Resposta | null; texto?: string; sem_base: boolean }>("POST", "/v1/reparador/perguntar", { ...(os ? { os_id: os } : {}), ...(buscada || placa ? { placa: buscada || placa } : {}), pergunta, fotos }),
  });
  const laudo = useMutation({
    mutationFn: (txt: string) => api("PATCH", `/v1/os/${os}`, { laudo: [detalheOs.data?.laudo, txt].filter(Boolean).join("\n") }),
    onSuccess: () => (setFeito("laudo"), void detalheOs.refetch()),
  });
  const adicionar = useMutation({
    mutationFn: (p: Resposta["pecas"][number]) => api("POST", `/v1/os/${os}/itens`, corpoPecaOs(p)),
    onSuccess: () => setFeito("pecas"),
  });
  const r = perguntar.data?.resposta ?? null;
  const textoLaudo = r ? [`Diagnóstico provável: ${r.causas.map((c) => c.causa).join("; ")}.`, r.passos.length ? `Serviço: ${r.passos.join("; ")}.` : ""].filter(Boolean).join("\n") : "";

  return (
    <div className="mx-auto max-w-2xl">
      <Titulo titulo="Assistente do reparador" descricao="Diga o carro e o problema. O Sócio ajuda com a causa, o teste, o passo a passo e as peças." />
      {os && detalheOs.data && (
        <div className="mb-4 rounded-2xl border border-zinc-200 bg-white p-4 text-[15px]">
          <p className="font-medium">
            OS {detalheOs.data.numero} · {detalheOs.data.marca_modelo ?? detalheOs.data.equipamento} {detalheOs.data.placa ? `· ${detalheOs.data.placa}` : ""}
          </p>
          <p className="text-zinc-500">{detalheOs.data.defeito}</p>
        </div>
      )}
      {!os && (
        <form
          className="mb-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setBuscada(placa.toUpperCase().replace(/[^A-Z0-9]/g, ""));
          }}
        >
          <input aria-label="Placa" value={placa} onChange={(e) => setPlaca(e.target.value.toUpperCase())} placeholder="Placa (ABC1D23)" className="h-14 min-w-0 flex-1 rounded-2xl border border-zinc-200 bg-white px-4 text-lg uppercase tracking-wider focus:outline-none focus:ring-2 focus:ring-zinc-900/10" />
          <button type="submit" aria-label="Buscar placa" className="grid size-14 place-items-center rounded-2xl bg-zinc-900 text-white">
            <Search className="size-5" />
          </button>
        </form>
      )}
      {hist.data && (
        <div className="mb-4 rounded-2xl border border-zinc-200 bg-white p-4 text-[15px]">
          <p className="font-medium">{hist.data.veiculo ? `${hist.data.veiculo.modelo}${hist.data.veiculo.ano ? ` ${hist.data.veiculo.ano}` : ""} · ${hist.data.veiculo.cliente}` : "Carro ainda não atendido aqui"}</p>
          {hist.data.servicos.slice(0, 3).map((s) => (
            <p key={s.numero} className="text-sm text-zinc-500">
              OS {s.numero} · {new Date(s.momento).toLocaleDateString("pt-BR")}: {s.defeito}
            </p>
          ))}
        </div>
      )}

      <div className="rounded-3xl border border-zinc-200 bg-white p-4">
        <textarea aria-label="O que está acontecendo" rows={3} value={pergunta} onChange={(e) => setPergunta(e.target.value)} placeholder="Ex.: falhando em marcha lenta, luz da injeção acesa" className="w-full resize-none rounded-2xl border border-zinc-200 p-4 text-[17px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10" />
        {fotos.length > 0 && (
          <div className="mt-3 flex gap-2">
            {fotos.map((f, i) => (
              <div key={i} className="relative">
                <img src={f} alt={`Foto ${i + 1}`} className="size-20 rounded-xl object-cover" />
                <button type="button" aria-label="Tirar foto" onClick={() => setFotos(fotos.filter((_, j) => j !== i))} className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-zinc-900 text-white">
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="mt-3 flex gap-2">
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => {
              const fl = e.target.files?.[0];
              if (fl && fotos.length < 3) void reduzir(fl).then((d) => setFotos((x) => [...x, d].slice(0, 3)));
              e.target.value = "";
            }}
          />
          <button type="button" onClick={() => camera.current?.click()} disabled={fotos.length >= 3} className="inline-flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl border border-zinc-200 text-[15px] font-medium disabled:opacity-40">
            <Camera className="size-5" aria-hidden /> Foto ({fotos.length}/3)
          </button>
          <Botao tamanho="lg" className="h-14 flex-1" carregando={perguntar.isPending} disabled={pergunta.trim().length < 3} onClick={() => (setFeito(null), perguntar.mutate())}>
            <Sparkles className="size-5" aria-hidden /> Perguntar
          </Botao>
        </div>
      </div>

      {perguntar.error && <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-[15px] text-red-700">{perguntar.error instanceof ErroApi ? perguntar.error.message : "Não deu certo agora."}</p>}

      {perguntar.data && !r && <p className="mt-4 whitespace-pre-wrap rounded-2xl border border-zinc-200 bg-white p-4 text-[15px]">{perguntar.data.texto}</p>}

      {r && (
        <div className="mt-4 grid gap-3">
          {r.fonte === "geral" && <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">Resposta com conhecimento geral: ainda não há manual deste carro na base.</p>}
          <Bloco titulo="Causas prováveis" icone={<Wrench className="size-4" />}>
            {r.causas.map((c) => (
              <li key={c.causa} className="flex items-center justify-between gap-3">
                <span>{c.causa}</span>
                <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", c.chance === "alta" ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-600")}>{c.chance}</span>
              </li>
            ))}
          </Bloco>
          {r.testes.length > 0 && <Bloco titulo="Como confirmar" icone={<Search className="size-4" />}>{r.testes.map((t) => <li key={t}>{t}</li>)}</Bloco>}
          {r.passos.length > 0 && (
            <Bloco titulo="Passo a passo" icone={<ClipboardList className="size-4" />}>
              {r.passos.map((t, i) => (
                <li key={t}>
                  {i + 1}. {t}
                </li>
              ))}
            </Bloco>
          )}
          {r.pecas.length > 0 && (
            <Bloco titulo="Peças" icone={<Wrench className="size-4" />}>
              {r.pecas.map((p) => (
                <li key={p.nome} className="flex items-center justify-between gap-3">
                  <span>
                    {p.quantidade}× {p.nome}
                    <span className="block text-sm text-zinc-500">{p.produto ? `No estoque: ${p.produto.descricao}` : "Não achei no estoque"}</span>
                  </span>
                  {os && p.produto && (
                    <Botao variante="secundario" carregando={adicionar.isPending && adicionar.variables?.nome === p.nome} onClick={() => adicionar.mutate(p)}>
                      Adicionar à OS
                    </Botao>
                  )}
                </li>
              ))}
            </Bloco>
          )}
          {(r.tempo || r.cuidados.length > 0) && (
            <Bloco titulo="Tempo e cuidados" icone={<Clock className="size-4" />}>
              {r.tempo && <li>Tempo estimado: {r.tempo}</li>}
              {r.cuidados.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </Bloco>
          )}
          {os && (
            <Botao tamanho="lg" variante="secundario" carregando={laudo.isPending} onClick={() => laudo.mutate(textoLaudo)}>
              {feito === "laudo" ? (
                <>
                  <Check className="size-5" aria-hidden /> Está no laudo
                </>
              ) : (
                "Pôr no laudo da OS"
              )}
            </Botao>
          )}
        </div>
      )}
      <p className="mt-6 flex items-start gap-2 text-sm text-zinc-500">
        <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> Confira antes de executar. Valores de torque e especificações: siga o manual do fabricante.
      </p>
    </div>
  );
}

function Bloco({ titulo, icone, children }: { titulo: string; icone: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-4">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-zinc-500">
        {icone} {titulo}
      </h2>
      <ul className="grid gap-2 text-[15px]">{children}</ul>
    </section>
  );
}
