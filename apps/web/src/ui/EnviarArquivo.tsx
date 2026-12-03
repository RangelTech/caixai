/**
 * Enviar qualquer arquivo (relatório, listagem, o que a IA gerou, a conversa com a IA) por e-mail ou pelo WhatsApp da
 * loja (spec 79 §3). O WhatsApp só aparece quando a loja tem WhatsApp conectado em Canais.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { FileSpreadsheet, FileText, Mail, MessageCircle, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, cn } from "./base";
import type { DadosExportar } from "./Exportar";

export type Canal = "email" | "whatsapp";
export type ConteudoEnvio = { tipo: "tabela"; dados: () => DadosExportar | Promise<DadosExportar> } | { tipo: "arquivo"; nome: string; mime: string; base64: () => string | Promise<string> };

export const useCanaisEnvio = () => useQuery({ queryKey: ["envios-canais"], queryFn: () => api<{ email: boolean; whatsapp: boolean }>("GET", "/v1/envios/canais"), staleTime: 60_000, retry: false });

export function EnviarArquivo({ conteudo, canalInicial, aoFechar }: { conteudo: ConteudoEnvio; canalInicial: Canal; aoFechar: () => void }) {
  const canais = useCanaisEnvio();
  const [canal, setCanal] = useState<Canal>(canalInicial);
  const [para, setPara] = useState("");
  const [formato, setFormato] = useState<"pdf" | "xlsx">("pdf");
  const [mensagem, setMensagem] = useState("");
  const [ok, setOk] = useState<string | null>(null);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aoFechar]);
  const enviar = useMutation({
    mutationFn: async () => {
      const base = { canal, para: para.trim(), ...(mensagem.trim() ? { mensagem: mensagem.trim() } : {}) };
      if (conteudo.tipo === "tabela") {
        const d = await conteudo.dados();
        const linhas = d.linhas.map((l) => l.map((v) => (v === undefined ? null : v)));
        return api("POST", "/v1/envios/arquivo", { ...base, formato, tabela: { nome: d.nome, ...(d.subtitulo ? { subtitulo: d.subtitulo } : {}), colunas: d.colunas, linhas } });
      }
      return api("POST", "/v1/envios/arquivo", { ...base, formato: "arquivo", arquivo: { nome: conteudo.nome, mime: conteudo.mime, base64: await conteudo.base64() } });
    },
    onSuccess: () => setOk(canal === "email" ? `Enviado para ${para.trim()}.` : `Enviado no WhatsApp ${para.trim()}.`),
  });
  const temWhats = canais.data?.whatsapp ?? false;
  const valido = canal === "email" ? /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(para.trim()) : para.replace(/\D/g, "").length >= 10;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-zinc-950/40 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Enviar arquivo" onMouseDown={(e) => e.target === e.currentTarget && aoFechar()}>
      <div className="w-full max-w-md animate-[entrar_200ms_ease-out] rounded-3xl border border-white/60 bg-white/95 p-6 shadow-2xl">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">Enviar</h2>
            <p className="text-sm text-zinc-500">{conteudo.tipo === "arquivo" ? conteudo.nome : "O que está na tela, do jeito que está filtrado."}</p>
          </div>
          <button type="button" onClick={aoFechar} aria-label="Fechar" className="grid size-9 place-items-center rounded-full hover:bg-zinc-100">
            <X className="size-4" />
          </button>
        </div>
        <div className="mb-4 grid grid-cols-2 gap-2">
          {(
            [
              ["whatsapp", MessageCircle, "WhatsApp"],
              ["email", Mail, "E-mail"],
            ] as const
          ).map(([c, I, rot]) => {
            const desligado = c === "whatsapp" ? !temWhats : canais.data ? !canais.data.email : false;
            return (
              <button key={c} type="button" disabled={desligado} onClick={() => (setCanal(c), setOk(null))} aria-pressed={canal === c} className={cn("flex h-12 items-center justify-center gap-2 rounded-xl border text-sm font-medium transition", canal === c ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white", desligado && "cursor-not-allowed opacity-40")}>
                <I className="size-4" aria-hidden /> {rot}
              </button>
            );
          })}
        </div>
        {!temWhats && canais.isSuccess && <p className="-mt-2 mb-4 text-xs text-zinc-500">Para enviar pelo WhatsApp, conecte o WhatsApp da loja em Canais.</p>}
        {conteudo.tipo === "tabela" && (
          <div className="mb-4 grid grid-cols-2 gap-2">
            {(
              [
                ["pdf", FileText, "PDF"],
                ["xlsx", FileSpreadsheet, "Excel"],
              ] as const
            ).map(([f, I, rot]) => (
              <button key={f} type="button" onClick={() => setFormato(f)} aria-pressed={formato === f} className={cn("flex h-11 items-center justify-center gap-2 rounded-xl border text-sm", formato === f ? "border-zinc-900 font-semibold" : "border-zinc-200 text-zinc-600")}>
                <I className="size-4" aria-hidden /> {rot}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-col gap-3">
          <Campo rotulo={canal === "email" ? "E-mail de quem recebe" : "WhatsApp com DDD"} inputMode={canal === "email" ? "email" : "tel"} autoFocus value={para} onChange={(e) => (setPara(e.target.value), setOk(null))} placeholder={canal === "email" ? "nome@empresa.com" : "(62) 99999-0000"} />
          <Campo rotulo="Mensagem (opcional)" value={mensagem} onChange={(e) => setMensagem(e.target.value)} placeholder="Segue o relatório de vendas do mês." />
          {enviar.error && <Aviso>{enviar.error instanceof ErroApi ? enviar.error.message : "Não deu certo. Tente de novo."}</Aviso>}
          {ok && <Aviso tipo="ok">{ok}</Aviso>}
          <Botao disabled={!valido} carregando={enviar.isPending} onClick={() => enviar.mutate()}>
            Enviar
          </Botao>
        </div>
      </div>
    </div>
  );
}
