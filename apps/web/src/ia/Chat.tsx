import { useQueryClient } from "@tanstack/react-query";
import { ArrowUp, CircleCheck, FileSpreadsheet, Loader2, Send, Sparkles, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { cn } from "../ui/base";
import { EnviarArquivo, useCanaisEnvio, type ConteudoEnvio } from "../ui/EnviarArquivo";
import { aplicarAgente, perguntar, type MensagemChat } from "./fluxo";
import { PainelAgente } from "./PainelAgente";
import { TextoIa } from "./TextoIa";
import type { ContextoIa } from "./contexto";

/** Conversa com a IA: lista de mensagens, sugestões, campo de pergunta e resposta em fluxo. Usado na gaveta e na aba IA. */
export function Chat({
  conversaId,
  aoMudarConversa,
  contexto,
  perguntaInicial,
  compacto = false,
}: {
  conversaId: string | null;
  aoMudarConversa: (id: string | null) => void;
  contexto: ContextoIa | null;
  perguntaInicial?: { texto: string; enviar: boolean; n: number } | null;
  compacto?: boolean;
}) {
  const qc = useQueryClient();
  const [msgs, setMsgs] = useState<MensagemChat[]>([]);
  const [texto, setTexto] = useState("");
  const [respondendo, setRespondendo] = useState(false);
  const parar = useRef<AbortController | null>(null);
  const fim = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const atual = useRef<string | null>(conversaId);
  const [envio, setEnvio] = useState<ConteudoEnvio | null>(null);
  const canaisEnvio = useCanaisEnvio();
  const canalPadrao = canaisEnvio.data?.whatsapp ? "whatsapp" : "email";
  /** Arquivo gerado pela IA → base64 (o link é público e vale 1 hora). */
  const arquivoParaEnvio = (f: { nome: string; url: string }): ConteudoEnvio => ({
    tipo: "arquivo",
    nome: f.nome,
    mime: f.nome.endsWith(".csv") ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    base64: async () => {
      const b = new Uint8Array(await (await fetch(f.url)).arrayBuffer());
      let bin = "";
      for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
      return btoa(bin);
    },
  });
  const conversaParaEnvio = (): ConteudoEnvio => ({
    tipo: "tabela",
    dados: () => ({ nome: "Conversa com a IA", subtitulo: new Date().toLocaleString("pt-BR"), colunas: ["Quem", "Mensagem"], linhas: msgs.filter((m) => m.texto.trim()).map((m) => [m.papel === "usuario" ? "Você" : "IA", m.texto.replace(/\*\*/g, "")]) }),
  });

  // carrega a conversa escolhida (a que acabou de nascer aqui já está na tela)
  useEffect(() => {
    if (conversaId === atual.current && msgs.length) return;
    atual.current = conversaId;
    if (!conversaId) return setMsgs([]);
    void api<{ mensagens: { id: string; papel: "usuario" | "ia"; texto: string; agente?: { passos: string[]; segundos: number | null } }[] }>("GET", `/v1/ia/conversas/${conversaId}`)
      .then((c) => setMsgs(c.mensagens.map(({ agente, ...m }) => (agente ? { ...m, agente: { estado: "concluido" as const, passos: agente.passos, inicio: 0, ...(agente.segundos ? { segundos: agente.segundos } : {}) } } : m))))
      .catch(() => setMsgs([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversaId]);

  // corpo em bloco: no Chrome/Edge novo scrollIntoView devolve uma Promise, e efeito que devolve algo que não é função quebra o React
  useEffect(() => {
    fim.current?.scrollIntoView({ block: "end" });
  }, [msgs]);

  async function enviar(pergunta: string) {
    const p = pergunta.trim();
    if (!p || respondendo) return;
    setTexto("");
    setRespondendo(true);
    const idIa = `ia-${Date.now()}`;
    setMsgs((m) => [...m, { id: `u-${Date.now()}`, papel: "usuario", texto: p }, { id: idIa, papel: "ia", texto: "" }]);
    const ctl = new AbortController();
    parar.current = ctl;
    const anexar = (t: string, erro = false) => setMsgs((m) => m.map((x) => (x.id === idIa ? { ...x, texto: x.texto + t, ...(erro ? { erro } : {}) } : x)));
    try {
      await perguntar({
        mensagem: p,
        conversaId: atual.current,
        contexto,
        sinal: ctl.signal,
        aoEvento: (e) => {
          if (e.tipo === "inicio" && !atual.current) {
            atual.current = e.conversa_id;
            aoMudarConversa(e.conversa_id);
          } else if (e.tipo === "texto") anexar(e.t);
          else if (e.tipo === "consulta" && e.resumo.startsWith("feito: ")) {
            // a IA gravou algo: mostra o selo e atualiza as telas abertas
            const f = e.resumo.slice(7);
            setMsgs((m) => m.map((x) => (x.id === idIa ? { ...x, feitos: [...(x.feitos ?? []), f] } : x)));
            void qc.invalidateQueries();
          }
          else if (e.tipo === "consulta" && e.resumo.startsWith("arquivo: ")) {
            const [nome = "planilha.xlsx", url = ""] = e.resumo.slice(9).split("|");
            setMsgs((m) => m.map((x) => (x.id === idIa ? { ...x, arquivos: [...(x.arquivos ?? []), { nome, url }] } : x)));
          }
          else if (e.tipo === "agente") setMsgs((m) => m.map((x) => (x.id === idIa ? aplicarAgente(x, e) : x)));
          else if (e.tipo === "erro") anexar(e.mensagem, true);
        },
      });
    } catch (e) {
      if (!ctl.signal.aborted) anexar(e instanceof ErroApi ? e.message : "A IA não respondeu agora.", true);
    } finally {
      setRespondendo(false);
      parar.current = null;
      void qc.invalidateQueries({ queryKey: ["ia-conversas"] });
      campo.current?.focus();
    }
  }

  // pergunta que veio de um botão da tela ("?" do campo, "Corrigir com a IA")
  useEffect(() => {
    if (!perguntaInicial) return;
    if (perguntaInicial.enviar) void enviar(perguntaInicial.texto);
    else {
      setTexto(perguntaInicial.texto);
      campo.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perguntaInicial?.n]);

  const sugestoes = contexto?.sugestoes?.slice(0, 3) ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={cn("min-h-0 flex-1 overflow-y-auto", compacto ? "px-5 py-4" : "px-2 py-6")}>
        {msgs.length === 0 && (
          <div className="flex flex-col items-start gap-4 pt-4">
            <div className="flex size-10 items-center justify-center rounded-2xl bg-zinc-900 text-white">
              <Sparkles className="size-5" aria-hidden />
            </div>
            <div>
              <div className="text-lg font-semibold">Como posso ajudar?</div>
              <div className="text-[15px] text-zinc-500">{contexto ? `Estou vendo a tela ${contexto.titulo}. Pergunte sobre ela ou sobre qualquer coisa do sistema.` : "Peça que eu faço: lançar conta, cadastrar cliente ou produto, mudar preço, marcar horário, gerar link de pagamento, acertar a tributação. Ou pergunte sobre vendas, impostos e a reforma."}</div>
            </div>
            <div className="flex w-full flex-col gap-2">
              {(sugestoes.length ? sugestoes : ["Lança a conta de luz de R$ 300 para dia 10", "Meus produtos estão certos para a reforma tributária?", "Quanto vendi esta semana?"]).map((s) => (
                <button key={s} onClick={() => void enviar(s)} className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-left text-[15px] text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="flex flex-col gap-4">
          {msgs.map((m) =>
            m.papel === "usuario" ? (
              <div key={m.id} className="ml-10 self-end whitespace-pre-wrap rounded-2xl rounded-br-md bg-zinc-900 px-4 py-2.5 text-[15px] text-white">
                {m.texto}
              </div>
            ) : (
              <div key={m.id} className={cn("mr-6 text-[15px] leading-relaxed", m.erro ? "text-red-700" : "text-zinc-800")}>
                {(m.agente || m.rascunho) && <PainelAgente agente={m.agente} rascunho={m.rascunho} />}
                {m.feitos?.map((f) => (
                  <div key={f} className="mb-2 flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                    <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> {f}
                  </div>
                ))}
                {m.arquivos?.map((f) => (
                  <div key={f.url} className="mb-2 flex flex-wrap items-center gap-2">
                    <a href={f.url} download={f.nome} className="flex w-fit items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm font-medium text-zinc-800 hover:border-zinc-300 hover:bg-zinc-50">
                      <FileSpreadsheet className="size-5 text-emerald-600" aria-hidden /> Baixar {f.nome}
                    </a>
                    <button type="button" onClick={() => setEnvio(arquivoParaEnvio(f))} className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm text-zinc-700 hover:bg-zinc-50">
                      <Send className="size-4" aria-hidden /> Enviar
                    </button>
                  </div>
                ))}
                {m.texto ? m.erro ? m.texto : <TextoIa texto={m.texto} /> : !m.feitos?.length && !m.arquivos?.length && !m.agente && <Loader2 className="size-4 animate-spin text-zinc-400" aria-label="Pensando" />}
              </div>
            ),
          )}
          {msgs.length > 1 && !respondendo && (
            <button type="button" onClick={() => setEnvio(conversaParaEnvio())} className="flex w-fit items-center gap-2 self-center rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-50">
              <Send className="size-3.5" aria-hidden /> Enviar esta conversa por {canalPadrao === "whatsapp" ? "WhatsApp ou e-mail" : "e-mail"}
            </button>
          )}
          <div ref={fim} />
        </div>
      </div>
      <form
        className={cn("border-t border-zinc-100", compacto ? "p-4" : "pt-4")}
        onSubmit={(e) => {
          e.preventDefault();
          void enviar(texto);
        }}
      >
        <div className="flex items-end gap-2 rounded-2xl border border-zinc-200 bg-white p-2 focus-within:border-zinc-400">
          <textarea
            ref={campo}
            rows={1}
            value={texto}
            autoFocus
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void enviar(texto);
              }
            }}
            placeholder="Pergunte qualquer coisa…"
            aria-label="Pergunta para a IA"
            className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-[15px] focus:outline-none"
          />
          {respondendo ? (
            <button type="button" aria-label="Parar" onClick={() => parar.current?.abort()} className="flex size-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700">
              <Square className="size-4" />
            </button>
          ) : (
            <button type="submit" aria-label="Enviar" disabled={!texto.trim()} className="flex size-10 items-center justify-center rounded-xl bg-zinc-900 text-white transition-opacity disabled:opacity-30">
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>
        <p className="mt-2 px-1 text-xs text-zinc-400">A IA pode errar. Imposto e nota: confirme com seu contador.</p>
      </form>
      {envio && <EnviarArquivo conteudo={envio} canalInicial={canalPadrao} aoFechar={() => setEnvio(null)} />}
    </div>
  );
}
