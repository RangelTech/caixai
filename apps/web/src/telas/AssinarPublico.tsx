import { Check, Download, FileText, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../ui/base";

/** Página de quem assina (spec 92 §4.2), sem conta, celular primeiro. E a verificação pública do documento. */

interface Pagina {
  emissor: string;
  titulo: string;
  estado: string;
  voce: { nome: string; papel: string; estado: string; pede_documento: boolean; canal_codigo: string };
  signatarios: { nome: string; papel: string; estado: string }[];
  termo: string;
  final_disponivel: boolean;
}

async function chamar<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
  const r = await fetch(caminho, { method: metodo, headers: { "content-type": "application/json" }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { mensagem?: string }).mensagem ?? "Não deu certo agora. Tente de novo.");
  return j as T;
}

const campo = "h-12 w-full rounded-xl border border-zinc-300 bg-white px-4 text-[16px] outline-none focus:border-zinc-900";

function Desenho({ aoMudar }: { aoMudar: (png: string | null) => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const desenhando = useRef(false);
  const usado = useRef(false);
  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * e.currentTarget.width, ((e.clientY - r.top) / r.height) * e.currentTarget.height] as const;
  };
  return (
    <div>
      <canvas
        ref={cv}
        width={600}
        height={180}
        aria-label="Assine com o dedo"
        data-desenho
        className="w-full touch-none rounded-xl border border-dashed border-zinc-400 bg-white"
        onPointerDown={(e) => {
          desenhando.current = true;
          const g = e.currentTarget.getContext("2d")!;
          g.lineWidth = 3;
          g.lineCap = "round";
          g.strokeStyle = "#18181b";
          g.beginPath();
          g.moveTo(...pos(e));
        }}
        onPointerMove={(e) => {
          if (!desenhando.current) return;
          const g = e.currentTarget.getContext("2d")!;
          g.lineTo(...pos(e));
          g.stroke();
          usado.current = true;
        }}
        onPointerUp={() => {
          desenhando.current = false;
          if (usado.current && cv.current) aoMudar(cv.current.toDataURL("image/png"));
        }}
      />
      <button type="button" className="mt-1 text-sm text-zinc-500 underline" onClick={() => { cv.current?.getContext("2d")?.clearRect(0, 0, 600, 180); usado.current = false; aoMudar(null); }}>Limpar</button>
    </div>
  );
}

export function AssinarPublico({ token }: { token: string }) {
  const base = `/v1/publico/assinar/${token}`;
  const [p, setP] = useState<Pagina | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [codigoPara, setCodigoPara] = useState<string | null>(null);
  const [f, setF] = useState({ codigo: "", nome: "", documento: "", aceite: false });
  const [desenho, setDesenho] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [feito, setFeito] = useState<"assinado" | "recusado" | null>(null);
  const [recusar, setRecusar] = useState<string | null>(null);
  const carregar = () => void chamar<Pagina>("GET", base).then(setP).catch((e: Error) => setErro(e.message));
  useEffect(() => {
    carregar();
  }, [token]);

  if (erro && !p) return <Moldura><p className="text-[16px] text-zinc-700">{erro}</p></Moldura>;
  if (!p) return <Moldura><p className="text-zinc-500">Carregando…</p></Moldura>;
  const pronto = p.voce.estado === "aberto" && p.estado === "enviado";
  return (
    <Moldura>
      <p className="text-sm text-zinc-500">{p.emissor} enviou para você assinar</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">{p.titulo}</h1>
      <a href={`${base}/pdf`} target="_blank" rel="noreferrer" className="mt-4 flex items-center justify-between rounded-2xl border border-zinc-200 bg-white p-4 text-[16px] font-medium" data-ver-documento>
        <span className="flex items-center gap-3"><FileText className="size-5 text-zinc-500" aria-hidden /> Ler o documento inteiro</span>
        <span className="text-sm text-zinc-500">abrir</span>
      </a>
      <ul className="mt-4 grid gap-1 text-sm">
        {p.signatarios.map((s, i) => (
          <li key={i} className="flex justify-between"><span>{s.nome} · {s.papel}</span><span className={s.estado === "assinado" ? "text-emerald-700" : s.estado === "recusado" ? "text-red-600" : "text-zinc-400"}>{s.estado === "assinado" ? "assinou" : s.estado === "recusado" ? "recusou" : "falta"}</span></li>
        ))}
      </ul>

      {(feito === "assinado" || p.voce.estado === "assinado") && (
        <div className="mt-6 rounded-2xl bg-emerald-50 p-5 text-[16px] text-emerald-900" data-assinou>
          <p className="flex items-center gap-2 font-semibold"><Check className="size-5" /> Você assinou.</p>
          <p className="mt-1 text-sm">{p.final_disponivel ? "Todos assinaram. Baixe a sua via:" : "Quando todos assinarem, a via assinada chega para você."}</p>
          {p.final_disponivel && <a href={`${base}/pdf?final=1&baixar=1`} className="mt-3 inline-flex items-center gap-2 font-semibold underline"><Download className="size-4" /> Baixar o documento assinado</a>}
        </div>
      )}
      {(feito === "recusado" || p.voce.estado === "recusado") && <p className="mt-6 rounded-2xl bg-zinc-100 p-5 text-[16px]">Você recusou este documento. Quem enviou foi avisado.</p>}
      {!pronto && !feito && p.voce.estado === "aberto" && <p className="mt-6 rounded-2xl bg-zinc-100 p-5 text-[16px]">Este documento não está mais esperando assinatura ({p.estado}).</p>}

      {pronto && !feito && (
        <div className="mt-6 grid gap-4">
          {!codigoPara ? (
            <button type="button" className="h-14 rounded-2xl bg-zinc-900 text-[17px] font-semibold text-white" onClick={() => void chamar<{ enviado_para: string }>("POST", `${base}/codigo`, {}).then((r) => setCodigoPara(r.enviado_para)).catch((e: Error) => setErro(e.message))}>
              Li o documento e quero assinar
            </button>
          ) : (
            <>
              <p className="text-[15px] text-zinc-600">Mandamos um código de 6 números para {codigoPara}.</p>
              <input className={campo} inputMode="numeric" maxLength={6} placeholder="Código de 6 números" aria-label="Código de 6 números" value={f.codigo} onChange={(e) => setF({ ...f, codigo: e.target.value.replace(/\D/g, "") })} />
              <input className={campo} placeholder="Seu nome completo" aria-label="Seu nome completo" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />
              {p.voce.pede_documento && <input className={campo} inputMode="numeric" placeholder="Seu CPF" aria-label="Seu CPF" value={f.documento} onChange={(e) => setF({ ...f, documento: e.target.value })} />}
              <p className="text-sm font-medium">Assine aqui com o dedo (opcional)</p>
              <Desenho aoMudar={setDesenho} />
              <label className="flex items-start gap-3 text-[15px] text-zinc-700">
                <input type="checkbox" className="mt-1 size-5" checked={f.aceite} onChange={(e) => setF({ ...f, aceite: e.target.checked })} aria-label="Aceito assinar eletronicamente" />
                <span>{p.termo}</span>
              </label>
              {erro && <p className="rounded-xl bg-red-50 p-3 text-[15px] text-red-700">{erro}</p>}
              <button
                type="button"
                disabled={enviando || f.codigo.length !== 6 || f.nome.trim().length < 3 || !f.aceite}
                className="h-14 rounded-2xl bg-zinc-900 text-[17px] font-semibold text-white disabled:opacity-40"
                onClick={() => {
                  setEnviando(true);
                  setErro(null);
                  void chamar("POST", base, { codigo: f.codigo, nome: f.nome, documento: f.documento || null, aceite: true, desenho })
                    .then(() => {
                      setFeito("assinado");
                      carregar();
                    })
                    .catch((e: Error) => setErro(e.message))
                    .finally(() => setEnviando(false));
                }}
              >
                Assinar
              </button>
            </>
          )}
          {recusar === null ? (
            <button type="button" className="text-sm text-zinc-500 underline" onClick={() => setRecusar("")}>Não quero assinar</button>
          ) : (
            <div className="grid gap-2">
              <input className={campo} placeholder="Diga o motivo" aria-label="Motivo da recusa" value={recusar} onChange={(e) => setRecusar(e.target.value)} />
              <button type="button" disabled={recusar.trim().length < 3} className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-zinc-300 text-[16px] disabled:opacity-40" onClick={() => void chamar("POST", `${base}/recusar`, { motivo: recusar }).then(() => setFeito("recusado")).catch((e: Error) => setErro(e.message))}><X className="size-4" /> Recusar</button>
            </div>
          )}
        </div>
      )}
    </Moldura>
  );
}

function Moldura({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-zinc-50 px-5 py-8">
      <div className="mx-auto max-w-lg">
        {children}
        <p className="mt-10 flex items-center gap-2 text-xs text-zinc-400"><ShieldCheck className="size-4" aria-hidden /> Assinatura eletrônica com registro de data, hora, IP e aparelho. Gesthor · Rangel Tech</p>
      </div>
    </div>
  );
}

interface Verif { emissor: string; titulo: string; estado: string; concluido_em: number | null; hash_final: string | null; selo: string | null; trilha_integra: boolean; signatarios: { nome: string; papel: string; estado: string; assinado_em: number | null }[] }

export function VerificarPublico({ codigo }: { codigo: string }) {
  const [v, setV] = useState<Verif | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [conf, setConf] = useState<{ confere: boolean; mensagem: string } | null>(null);
  useEffect(() => {
    void chamar<Verif>("GET", `/v1/publico/verificar/${codigo}`).then(setV).catch((e: Error) => setErro(e.message));
  }, [codigo]);
  return (
    <Moldura>
      <p className="text-sm text-zinc-500">Verificação de documento · código {codigo.toUpperCase()}</p>
      {erro && <p className="mt-4 text-[16px]">{erro}</p>}
      {v && (
        <div data-verificacao>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">{v.titulo}</h1>
          <p className="text-[15px] text-zinc-600">Emitido por {v.emissor}</p>
          <p className={cn("mt-4 rounded-2xl p-4 text-[16px] font-semibold", v.estado === "concluido" && v.trilha_integra ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900")}>
            {v.estado === "concluido" ? (v.trilha_integra ? "Assinado por todas as partes. Registro íntegro." : "Atenção: o registro foi alterado.") : `Ainda não concluído (${v.estado}).`}
          </p>
          <ul className="mt-4 grid gap-1 text-[15px]">
            {v.signatarios.map((s, i) => <li key={i}>{s.nome} · {s.papel} · {s.estado === "assinado" && s.assinado_em ? new Date(s.assinado_em).toLocaleString("pt-BR") : s.estado}</li>)}
          </ul>
          {v.selo && <p className="mt-2 text-sm text-zinc-500">Selo: {v.selo}</p>}
          {v.hash_final && (
            <label className="mt-6 block rounded-2xl border border-zinc-200 bg-white p-4 text-[15px]">
              Conferir um arquivo: escolha o PDF que você recebeu
              <input type="file" accept="application/pdf" className="mt-2 block" aria-label="PDF para conferir" onChange={async (e) => {
                const arq = e.target.files?.[0];
                if (!arq) return;
                const b64 = await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.readAsDataURL(arq); });
                void chamar<{ confere: boolean; mensagem: string }>("POST", `/v1/publico/verificar/${codigo}`, { pdf_base64: b64 }).then(setConf).catch((er: Error) => setErro(er.message));
              }} />
            </label>
          )}
          {conf && <p className={cn("mt-3 rounded-2xl p-4 text-[16px] font-semibold", conf.confere ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800")} data-confere={conf.confere}>{conf.mensagem}</p>}
        </div>
      )}
    </Moldura>
  );
}
