import { useMutation } from "@tanstack/react-query";
import { Camera, CheckCircle2, CircleHelp, ShieldAlert, XCircle } from "lucide-react";
import { useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { Modal } from "../pdv/modais";
import { reduzirImagem } from "../telas/fotos";
import { Aviso, Botao, Campo, cn } from "./base";
import { CampoDinheiro, reais } from "./numeros";

type Resultado = { situacao: "confirmado" | "provavel" | "nao_achado" | "ja_usado"; mensagem: string; onde: string; e2e: string | null; aceito?: boolean; alerta?: string; lido?: { valor: number | null; pagador: string | null; banco: string | null; data: string | null; hora: string | null } };
const VISUAL = {
  confirmado: { icone: CheckCircle2, cor: "bg-emerald-50 text-emerald-900", titulo: "Caiu" },
  provavel: { icone: CircleHelp, cor: "bg-amber-50 text-amber-900", titulo: "Provável" },
  nao_achado: { icone: XCircle, cor: "bg-red-50 text-red-900", titulo: "Não caiu" },
  ja_usado: { icone: ShieldAlert, cor: "bg-red-50 text-red-900", titulo: "Comprovante já usado" },
} as const;

/**
 * Conferir comprovante de Pix (spec 99 §1.1): foto do print (ou o código E2E digitado) → procura no banco ligado, no
 * extrato e nos Pix do Gesthor. "Aceitar" grava o código: o mesmo print não paga outra venda.
 */
export function ConferirPix({ botao }: { botao: (abrir: () => void) => React.ReactNode }) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState<number | null>(null);
  const [e2e, setE2e] = useState("");
  const [foto, setFoto] = useState<string | null>(null);
  const [res, setRes] = useState<Resultado | null>(null);
  const arq = useRef<HTMLInputElement>(null);
  const conferir = useMutation({
    mutationFn: (aceitar: boolean) =>
      foto
        ? api<Resultado>("POST", "/v1/pix/comprovante", { imagem: foto, ...(valor ? { valor } : {}), ...(aceitar ? { aceitar: { origem_tipo: "caixa" } } : {}) })
        : api<Resultado>("POST", "/v1/pix/conferir", { valor, ...(e2e.trim() ? { e2e: e2e.trim() } : {}), ...(aceitar ? { aceitar: { origem_tipo: "caixa" } } : {}) }),
    onSuccess: (r) => setRes(r),
  });
  const limpar = () => (setValor(null), setE2e(""), setFoto(null), setRes(null), conferir.reset());
  const v = res ? VISUAL[res.situacao] : null;
  return (
    <>
      {botao(() => (limpar(), setAberto(true)))}
      {aberto && (
        <Modal titulo="Conferir Pix" aoFechar={() => setAberto(false)}>
          <div className="flex flex-col gap-4 text-sm">
            {!res ? (
              <>
                <p className="text-zinc-600">Tire foto do comprovante que o cliente mostrou (ou digite o código E2E). O Gesthor procura no seu banco se o dinheiro entrou.</p>
                <input
                  ref={arq}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={async (ev) => {
                    const f = ev.target.files?.[0];
                    if (f) setFoto(await reduzirImagem(f, 1600, 0.85));
                  }}
                />
                <Botao variante="secundario" tamanho="lg" onClick={() => arq.current?.click()}>
                  <Camera className="size-5" aria-hidden /> {foto ? "Trocar a foto" : "Foto do comprovante"}
                </Botao>
                {foto && <img src={foto} alt="Comprovante" className="max-h-48 rounded-xl border border-zinc-200 object-contain" />}
                {!foto && <Campo rotulo="Ou o código E2E (ID da transação)" placeholder="E1234567820261213…" value={e2e} onChange={(ev) => setE2e(ev.target.value)} />}
                <CampoDinheiro rotulo={foto ? "Valor da venda (opcional: confere com o print)" : "Valor"} valor={valor} aoMudar={setValor} />
                {conferir.error && <Aviso>{conferir.error instanceof ErroApi ? conferir.error.message : "Não deu para conferir agora."}</Aviso>}
                <Botao tamanho="lg" disabled={!foto && !valor} carregando={conferir.isPending} onClick={() => conferir.mutate(false)}>
                  Conferir
                </Botao>
              </>
            ) : (
              <>
                <div className={cn("flex items-start gap-3 rounded-2xl p-4", v!.cor)}>
                  {v && <v.icone className="mt-0.5 size-6 shrink-0" aria-hidden />}
                  <div>
                    <p className="text-lg font-semibold">{v!.titulo}</p>
                    <p>{res.mensagem}</p>
                  </div>
                </div>
                {res.alerta && <Aviso>{res.alerta}</Aviso>}
                {res.lido && (
                  <p className="text-zinc-600">
                    Lido no print: {res.lido.valor ? reais(res.lido.valor) : "valor ?"}
                    {res.lido.pagador ? ` · ${res.lido.pagador}` : ""}
                    {res.lido.banco ? ` (${res.lido.banco})` : ""}
                    {res.lido.data ? ` · ${res.lido.data.split("-").reverse().join("/")}` : ""}
                    {res.lido.hora ? ` ${res.lido.hora}` : ""}
                  </p>
                )}
                {res.aceito && <Aviso tipo="ok">Aceito. Esse comprovante não serve mais para outra venda.</Aviso>}
                <div className="flex gap-2">
                  <Botao variante="secundario" onClick={limpar}>
                    Conferir outro
                  </Botao>
                  {(res.situacao === "confirmado" || res.situacao === "provavel") && res.e2e && !res.aceito && (
                    <Botao carregando={conferir.isPending} onClick={() => conferir.mutate(true)}>
                      Aceitar este Pix
                    </Botao>
                  )}
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
