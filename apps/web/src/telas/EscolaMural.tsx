import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Heart, ImagePlus, MessageCircle, Send, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, baixarGet, ErroApi } from "../api";
import { Aviso, Botao, Cartao, Titulo, cn } from "../ui/base";
import { Abas } from "../ui/painel";
import { ABAS_ESCOLA } from "./Escola";

/** Mural da turma (spec 91 §9.3): o professor posta fotos; só os alunos e responsáveis da turma veem, curtem, comentam e baixam. */

interface Post { id: string; turma_id: string; turma: string; legenda: string | null; estado: string; autor: string; criado_em: number; fotos: string[]; curtidas: number; eu_curti: boolean; comentarios: { id: string; nome: string; texto: string; meu: boolean; da_escola: boolean }[] }
interface Turma { id: string; nome: string }
interface Aluno { aluno_id: string; aluno: string; matricula_id: string }

const msg = (e: unknown) => (e instanceof ErroApi ? e.message : e ? "Algo deu errado. Tente de novo." : null);
const quando = (ms: number) => new Date(ms).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** Reduz a foto no navegador (lado maior 1600 px, WebP): o mural não guarda foto de 10 MB do celular. */
export async function reduzirFoto(arquivo: File, lado = 1600, qualidade = 0.82): Promise<string> {
  const bmp = await createImageBitmap(arquivo);
  const k = Math.min(1, lado / Math.max(bmp.width, bmp.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(bmp.width * k);
  cv.height = Math.round(bmp.height * k);
  cv.getContext("2d")!.drawImage(bmp, 0, 0, cv.width, cv.height);
  const webp = cv.toDataURL("image/webp", qualidade);
  return webp.startsWith("data:image/webp") ? webp : cv.toDataURL("image/jpeg", qualidade);
}

function FotoEquipe({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    void baixarGet(`/v1/escola/mural/midia/${id}`).then((b) => {
      u = URL.createObjectURL(b);
      setUrl(u);
    });
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [id]);
  return url ? <img src={url} alt="Foto da turma" className="aspect-square w-full rounded-xl object-cover" /> : <div className="aspect-square w-full animate-pulse rounded-xl bg-zinc-100" />;
}

export function MuralTela() {
  const qc = useQueryClient();
  const turmas = useQuery({ queryKey: ["escola", "turmas", "todas"], queryFn: () => api<Turma[]>("GET", "/v1/escola/turmas") });
  const [turma, setTurma] = useState("");
  const alunos = useQuery({ queryKey: ["escola", "matriculas", turma], queryFn: () => api<Aluno[]>("GET", `/v1/escola/matriculas?turma_id=${turma}`), enabled: !!turma });
  const posts = useQuery({ queryKey: ["escola", "mural", turma], queryFn: () => api<Post[]>("GET", `/v1/escola/mural${turma ? `?turma_id=${turma}` : ""}`) });
  const [fotos, setFotos] = useState<string[]>([]);
  const [legenda, setLegenda] = useState("");
  const [marcados, setMarcados] = useState<string[]>([]);
  const recarregar = () => qc.invalidateQueries({ queryKey: ["escola", "mural"] });
  const postar = useMutation({
    mutationFn: () => api<{ estado: string }>("POST", "/v1/escola/mural", { turma_id: turma, legenda, fotos, marcados }),
    onSuccess: () => {
      setFotos([]);
      setLegenda("");
      setMarcados([]);
      void recarregar();
    },
  });
  const apagar = useMutation({ mutationFn: (id: string) => api("DELETE", `/v1/escola/mural/${id}`), onSuccess: () => void recarregar() });
  const apagarCom = useMutation({ mutationFn: (id: string) => api("DELETE", `/v1/escola/mural/comentarios/${id}`), onSuccess: () => void recarregar() });
  const aprovar = useMutation({ mutationFn: (id: string) => api("POST", `/v1/escola/mural/${id}/aprovar`), onSuccess: () => void recarregar() });

  return (
    <div className="max-w-5xl">
      <Titulo titulo="Mural da turma" descricao="Fotos da turma para os pais e alunos daquela turma. Ninguém de fora vê." />
      <Abas abas={ABAS_ESCOLA} atual="/escola/diario/mural" />
      <Cartao className="mb-6 p-6">
        <div className="grid gap-4">
          <label className="grid gap-1 text-sm font-medium">Turma
            <select className="h-11 rounded-xl border border-zinc-300 bg-white px-3 text-[15px]" value={turma} onChange={(e) => setTurma(e.target.value)} aria-label="Turma do post">
              <option value="">Escolha a turma</option>
              {turmas.data?.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
            </select>
          </label>
          <label className="flex h-28 cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-zinc-300 text-[15px] text-zinc-600 hover:bg-zinc-50">
            <ImagePlus className="size-5" aria-hidden /> {fotos.length ? `${fotos.length} foto(s) escolhida(s)` : "Escolher fotos (até 6)"}
            <input type="file" accept="image/*" multiple className="sr-only" data-mural-fotos onChange={async (e) => setFotos(await Promise.all([...(e.target.files ?? [])].slice(0, 6).map((f) => reduzirFoto(f))))} />
          </label>
          {fotos.length > 0 && <div className="grid grid-cols-6 gap-2">{fotos.map((f, i) => <img key={i} src={f} alt="" className="aspect-square rounded-lg object-cover" />)}</div>}
          <textarea className="min-h-20 rounded-xl border border-zinc-300 p-3 text-[15px]" placeholder="Legenda (opcional)" value={legenda} onChange={(e) => setLegenda(e.target.value)} aria-label="Legenda" />
          {turma && alunos.data && alunos.data.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-medium">Quem aparece na foto? (marque para conferir a autorização de imagem)</p>
              <div className="flex flex-wrap gap-2">
                {alunos.data.map((al) => (
                  <label key={al.aluno_id} className={cn("flex h-10 items-center gap-2 rounded-xl border px-3 text-sm", marcados.includes(al.aluno_id) ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200")}>
                    <input type="checkbox" className="sr-only" checked={marcados.includes(al.aluno_id)} onChange={(e) => setMarcados(e.target.checked ? [...marcados, al.aluno_id] : marcados.filter((x) => x !== al.aluno_id))} />
                    {al.aluno.split(" ")[0]}
                  </label>
                ))}
              </div>
            </div>
          )}
          {postar.error && <Aviso>{msg(postar.error)}</Aviso>}
          <div><Botao disabled={!turma || !fotos.length || postar.isPending} onClick={() => postar.mutate()}><Send className="size-4" aria-hidden /> Publicar no mural</Botao></div>
        </div>
      </Cartao>
      <div className="grid gap-4">
        {posts.data?.map((p) => (
          <Cartao key={p.id} className="p-5" data-post={p.id}>
            <div className="mb-3 flex items-center justify-between text-sm text-zinc-500">
              <span><b className="text-zinc-900">{p.turma}</b> · {p.autor} · {quando(p.criado_em)}{p.estado === "aguardando" ? " · aguardando aprovação" : ""}</span>
              <span className="flex gap-3">
                {p.estado === "aguardando" && <button type="button" className="underline" onClick={() => aprovar.mutate(p.id)}>Aprovar</button>}
                <button type="button" aria-label="Apagar post" onClick={() => apagar.mutate(p.id)}><Trash2 className="size-4" /></button>
              </span>
            </div>
            <div className={cn("grid gap-2", p.fotos.length === 1 ? "max-w-md grid-cols-1" : "grid-cols-3")}>{p.fotos.map((f) => <FotoEquipe key={f} id={f} />)}</div>
            {p.legenda && <p className="mt-3 text-[15px]">{p.legenda}</p>}
            <p className="mt-2 flex items-center gap-4 text-sm text-zinc-500"><span className="flex items-center gap-1"><Heart className="size-4" aria-hidden /> {p.curtidas}</span><span className="flex items-center gap-1"><MessageCircle className="size-4" aria-hidden /> {p.comentarios.length}</span></p>
            {p.comentarios.map((c) => (
              <p key={c.id} className="mt-1 flex justify-between text-sm"><span><b>{c.nome}</b> {c.texto}</span><button type="button" className="text-xs text-zinc-400 underline" onClick={() => apagarCom.mutate(c.id)}>apagar</button></p>
            ))}
          </Cartao>
        ))}
        {posts.data && !posts.data.length && <Cartao className="p-6 text-[15px] text-zinc-500">Nenhuma foto no mural ainda.</Cartao>}
      </div>
    </div>
  );
}

type Chamar = <T>(metodo: string, caminho: string, corpo?: unknown) => Promise<T>;

/** O mural na área dos pais e do aluno. As fotos vêm por URL com a sessão (o <img> não manda cabeçalho). */
export function MuralFamilia({ chamar, base, sessao, alunoQ }: { chamar: Chamar; base: string; sessao: string; alunoQ: string }) {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [texto, setTexto] = useState<Record<string, string>>({});
  const carregar = () => void chamar<Post[]>("GET", `/escola/mural${alunoQ}`).then(setPosts).catch(() => setPosts([]));
  useEffect(() => {
    carregar();
  }, [alunoQ]);
  const sep = alunoQ ? "&" : "?";
  const foto = (id: string, baixar = false) => `${base}/escola/mural/midia/${id}${alunoQ}${sep}s=${encodeURIComponent(sessao)}${baixar ? "&baixar=1" : ""}`;
  if (!posts) return <p className="text-[15px] text-zinc-500">Carregando o mural…</p>;
  if (!posts.length) return <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-[15px] text-zinc-500">A turma ainda não tem fotos no mural.</p>;
  return (
    <div className="grid gap-4">
      {posts.map((p) => (
        <div key={p.id} className="rounded-2xl border border-zinc-200 bg-white p-4" data-post-familia={p.id}>
          <p className="mb-2 text-sm text-zinc-500"><b className="text-zinc-900">{p.turma}</b> · {p.autor} · {quando(p.criado_em)}</p>
          <div className={cn("grid gap-2", p.fotos.length === 1 ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-3")}>
            {p.fotos.map((f) => (
              <div key={f} className="relative">
                <img src={foto(f)} alt="Foto da turma" className="aspect-square w-full rounded-xl object-cover" loading="lazy" />
                <a href={foto(f, true)} download aria-label="Salvar foto" className="absolute bottom-2 right-2 grid size-9 place-items-center rounded-full bg-white/90 shadow"><Download className="size-4" /></a>
              </div>
            ))}
          </div>
          {p.legenda && <p className="mt-3 text-[15px]">{p.legenda}</p>}
          <div className="mt-3 flex items-center gap-4">
            <button type="button" aria-label="Curtir" aria-pressed={p.eu_curti} onClick={() => void chamar("POST", `/escola/mural/${p.id}/curtir${alunoQ}`, {}).then(carregar)} className="flex items-center gap-1 text-[15px]">
              <Heart className={cn("size-5", p.eu_curti && "fill-rose-500 text-rose-500")} /> {p.curtidas}
            </button>
            <span className="flex items-center gap-1 text-[15px] text-zinc-500"><MessageCircle className="size-5" aria-hidden /> {p.comentarios.length}</span>
          </div>
          {p.comentarios.map((c) => (
            <p key={c.id} className="mt-1 text-sm"><b>{c.nome}{c.da_escola ? " (escola)" : ""}</b> {c.texto} {c.meu && <button type="button" className="ml-2 text-xs text-zinc-400 underline" onClick={() => void chamar("DELETE", `/escola/mural/comentarios/${c.id}${alunoQ}`).then(carregar)}>apagar</button>}</p>
          ))}
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); const t = (texto[p.id] ?? "").trim(); if (!t) return; void chamar("POST", `/escola/mural/${p.id}/comentarios${alunoQ}`, { texto: t }).then(() => { setTexto({ ...texto, [p.id]: "" }); carregar(); }); }}>
            <input className="h-10 flex-1 rounded-xl border border-zinc-300 px-3 text-sm" placeholder="Escreva um comentário" aria-label="Comentário" value={texto[p.id] ?? ""} onChange={(e) => setTexto({ ...texto, [p.id]: e.target.value })} />
            <button type="submit" className="h-10 rounded-xl bg-zinc-900 px-4 text-sm font-semibold text-white">Enviar</button>
          </form>
        </div>
      ))}
    </div>
  );
}
