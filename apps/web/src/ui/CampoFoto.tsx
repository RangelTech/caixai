/**
 * Foto do cadastro (spec 76 §6): cliente (catraca) e funcionário (ponto). Tira pela câmera do aparelho ou anexa um
 * arquivo; reduz no aparelho antes de enviar. Com `id`, salva na hora; sem `id` (cadastro novo), devolve a foto em
 * `aoEscolher` para quem salvar enviar depois de criar.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, ImagePlus, Trash2, UserRound } from "lucide-react";
import { useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { reduzirImagem } from "../telas/fotos";
import { cn } from "./base";

export type TipoFoto = "cliente" | "funcionario";

export function CampoFoto({ tipo, id, pendente, aoEscolher, ajuda }: { tipo: TipoFoto; id?: string | undefined; pendente?: string | null; aoEscolher?: (foto: string | null) => void; ajuda?: string }) {
  const qc = useQueryClient();
  const camera = useRef<HTMLInputElement>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const [erro, setErro] = useState<string | null>(null);
  const atual = useQuery({ queryKey: ["foto", tipo, id], queryFn: () => api<{ foto: string | null }>("GET", `/v1/fotos/${tipo}/${id}`), enabled: !!id });
  const salvar = useMutation({
    mutationFn: (foto: string | null) => api("PUT", `/v1/fotos/${tipo}/${id}`, { foto }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ["foto", tipo, id] }), void qc.invalidateQueries({ queryKey: [tipo === "funcionario" ? "equipe" : "clientes"] })),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar a foto."),
  });
  const foto = id ? (atual.data?.foto ?? null) : (pendente ?? null);
  async function escolher(f: File | undefined) {
    if (!f) return;
    setErro(null);
    try {
      const d = await reduzirImagem(f, 480, 0.8);
      if (id) salvar.mutate(d);
      else aoEscolher?.(d);
    } catch {
      setErro("Não consegui abrir essa imagem.");
    }
  }
  const tirar = () => (id ? salvar.mutate(null) : aoEscolher?.(null));
  const botao = "inline-flex h-10 items-center gap-2 rounded-xl border border-zinc-200 px-3.5 text-sm font-medium text-zinc-700 transition hover:border-zinc-300 disabled:opacity-50";
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-zinc-200 p-4">
      <div className={cn("grid size-20 shrink-0 place-items-center overflow-hidden rounded-full bg-zinc-100", salvar.isPending && "animate-pulse")}>
        {foto ? <img src={foto} alt="Foto do cadastro" className="size-full object-cover" /> : <UserRound className="size-9 text-zinc-400" aria-hidden />}
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <div className="text-sm font-medium text-zinc-800">Foto</div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={botao} disabled={salvar.isPending} onClick={() => camera.current?.click()}>
            <Camera className="size-4" aria-hidden /> Tirar foto
          </button>
          <button type="button" className={botao} disabled={salvar.isPending} onClick={() => arquivo.current?.click()}>
            <ImagePlus className="size-4" aria-hidden /> Anexar
          </button>
          {foto && (
            <button type="button" className={botao} disabled={salvar.isPending} onClick={tirar} aria-label="Remover a foto">
              <Trash2 className="size-4" aria-hidden />
            </button>
          )}
        </div>
        {(erro || ajuda) && <p className={cn("text-xs", erro ? "text-red-600" : "text-zinc-500")}>{erro ?? ajuda}</p>}
      </div>
      <input ref={camera} type="file" accept="image/*" capture="user" className="hidden" onChange={(e) => (void escolher(e.target.files?.[0]), (e.target.value = ""))} />
      <input ref={arquivo} type="file" accept="image/*" className="hidden" onChange={(e) => (void escolher(e.target.files?.[0]), (e.target.value = ""))} />
    </div>
  );
}

/** Foto de quem passou (catraca/teste de acesso). */
export function FotoPessoa({ tipo, id, className }: { tipo: TipoFoto; id: string; className?: string }) {
  const q = useQuery({ queryKey: ["foto", tipo, id], queryFn: () => api<{ foto: string | null }>("GET", `/v1/fotos/${tipo}/${id}`) });
  return (
    <div className={cn("grid shrink-0 place-items-center overflow-hidden rounded-full bg-zinc-100", className)}>
      {q.data?.foto ? <img src={q.data.foto} alt="Foto do cadastro" className="size-full object-cover" /> : <UserRound className="size-1/2 text-zinc-400" aria-hidden />}
    </div>
  );
}
