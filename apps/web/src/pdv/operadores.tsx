/**
 * Frente de caixa, jornada do operador (spec 73 §3.2): trocar operador pelo PIN, pausar o caixa (tela travada) e
 * sangria/suprimento com autorização de gerente quando precisa.
 */
import { useQuery } from "@tanstack/react-query";
import { Lock, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ErroApi, token } from "../api";
import { Aviso, Botao, Campo, cn } from "../ui/base";
import { CampoDinheiro, reais } from "../ui/numeros";
import { Modal, PinAutorizacao } from "./modais";

const CHAVE_PAUSA = "caixai.caixa_pausado";
export const pausaGravada = () => {
  try {
    return localStorage.getItem(CHAVE_PAUSA) === "1";
  } catch {
    return false;
  }
};
const gravarPausa = (v: boolean) => {
  try {
    if (v) localStorage.setItem(CHAVE_PAUSA, "1");
    else localStorage.removeItem(CHAVE_PAUSA);
  } catch {
    /* sem armazenamento: a pausa vale só nesta tela */
  }
};

export type TelaPin = "pdv" | "mesas_comandas";

interface Operadores {
  tenant_id: string;
  operadores: { id: string; nome: string; tem_pin: boolean }[];
}

/** Entra com o PIN: devolve true se trocou de pessoa (a tela recarrega com o novo operador). */
async function entrarComPin(tenantId: string, usuarioId: string, pin: string, atual: string): Promise<boolean> {
  const r = await api<{ token: string; usuario_id: string }>("POST", "/v1/sessoes/pin", { tenant_id: tenantId, usuario_id: usuarioId, pin });
  token.gravar(r.token);
  try {
    // quem acabou de entrar com o PIN não precisa digitar de novo quando a tela recarrega com a nova sessão
    sessionStorage.setItem("caixai.pin_ok", JSON.stringify({ u: r.usuario_id, ate: Date.now() + 15_000 }));
  } catch {
    /* sem armazenamento: pede o PIN de novo depois de recarregar */
  }
  return r.usuario_id !== atual;
}

function EscolherComPin({ titulo, texto, atual, preferido, aoEntrar, aoFechar, tela = "pdv" }: { titulo: string; texto: string; atual: string; preferido?: string; aoEntrar: (trocou: boolean) => void; aoFechar?: () => void; tela?: TelaPin }) {
  const ops = useQuery({ queryKey: ["operadores", tela], queryFn: () => api<Operadores>("GET", `/v1/operadores?tela=${tela}`) });
  const [quem, setQuem] = useState<string | null>(preferido ?? null);
  const [pin, setPin] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const lista = ops.data?.operadores ?? [];
  async function entrar() {
    if (!quem || pin.length < 4 || !ops.data) return;
    setEnviando(true);
    setErro(null);
    try {
      aoEntrar(await entrarComPin(ops.data.tenant_id, quem, pin, atual));
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : "Não foi possível entrar.");
      setPin("");
    } finally {
      setEnviando(false);
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="text-lg font-semibold">{titulo}</div>
        <p className="text-sm text-zinc-500">{texto}</p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {lista.map((o) => (
          <button
            key={o.id}
            type="button"
            disabled={!o.tem_pin}
            onClick={() => (setQuem(o.id), setErro(null))}
            className={cn(
              "flex flex-col items-center gap-1.5 rounded-2xl border px-3 py-3 text-sm transition",
              quem === o.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:border-zinc-300",
              !o.tem_pin && "cursor-not-allowed opacity-40",
            )}
          >
            <UserRound className="size-5" aria-hidden />
            <span className="line-clamp-1">{o.nome}</span>
            {!o.tem_pin && <span className="text-[11px]">sem PIN</span>}
          </button>
        ))}
      </div>
      <Campo
        rotulo="PIN"
        type="password"
        inputMode="numeric"
        autoFocus
        maxLength={8}
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
        onKeyDown={(e) => e.key === "Enter" && void entrar()}
        erro={erro ?? undefined}
        ajuda="Cada operador define o próprio PIN em Meu PIN."
      />
      <div className="flex gap-2">
        {aoFechar && (
          <Botao variante="secundario" className="flex-1" onClick={aoFechar}>
            Cancelar
          </Botao>
        )}
        <Botao className="flex-1" carregando={enviando} disabled={!quem || pin.length < 4} onClick={() => void entrar()}>
          Entrar
        </Botao>
      </div>
    </div>
  );
}

/** Trocar o operador sem sair do caixa. No computador do caixa a gaveta é a mesma; na nuvem cada um abre o seu caixa. */
export function TrocarOperador({ atual, aoFechar }: { atual: string; aoFechar: () => void }) {
  return (
    <Modal titulo="Trocar operador" aoFechar={aoFechar}>
      <EscolherComPin titulo="Quem vai operar?" texto="Escolha o nome e digite o PIN." atual={atual} aoFechar={aoFechar} aoEntrar={(trocou) => (trocou ? window.location.reload() : aoFechar())} />
    </Modal>
  );
}

/** Caixa pausado: a tela fica travada até o PIN (do mesmo operador ou de outro, que assume o caixa). */
export function CaixaPausado({ atual, nome, aoVoltar }: { atual: string; nome: string; aoVoltar: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-zinc-950/90 p-6 backdrop-blur">
      <div className="w-full max-w-md rounded-3xl bg-white p-8">
        <div className="mb-6 flex items-center gap-3">
          <span className="grid size-12 place-items-center rounded-2xl bg-zinc-100">
            <Lock className="size-5" aria-hidden />
          </span>
          <div>
            <div className="text-xl font-bold">Caixa pausado</div>
            <div className="text-sm text-zinc-500">Operador: {nome}</div>
          </div>
        </div>
        <EscolherComPin
          titulo="Voltar ao caixa"
          texto="Digite o PIN para continuar."
          atual={atual}
          preferido={atual}
          aoEntrar={(trocou) => {
            gravarPausa(false);
            if (trocou) window.location.reload();
            else aoVoltar();
          }}
        />
        {/* saída de segurança: quem esqueceu o PIN entra de novo com e-mail e senha */}
        <button
          type="button"
          className="mt-4 w-full text-center text-sm text-zinc-500 underline-offset-4 hover:text-zinc-900 hover:underline"
          onClick={() => {
            gravarPausa(false);
            token.gravar(null);
            window.location.hash = "/entrar";
            window.location.reload();
          }}
        >
          Esqueci o PIN: entrar com e-mail e senha
        </button>
      </div>
    </div>
  );
}
export const pausar = () => gravarPausa(true);

/** O operador atual tem PIN? Sem PIN não dá para pausar (ninguém destravaria). */
export function useTemPin(atual: string) {
  const ops = useQuery({ queryKey: ["caixa-operadores"], queryFn: () => api<Operadores>("GET", "/v1/caixa/operadores"), staleTime: 60_000 });
  return !!ops.data?.operadores.find((o) => o.id === atual)?.tem_pin;
}

/** Sangria (tirar dinheiro da gaveta) ou suprimento (colocar troco). Sangria pede PIN de gerente se o operador não pode. */
export function MovimentoCaixa({ tipo, aoFechar }: { tipo: "sangria" | "suprimento"; aoFechar: (feito?: string) => void }) {
  const [valor, setValor] = useState<number | null>(null);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [pinErro, setPinErro] = useState<string | null>(null);
  const [pedirPin, setPedirPin] = useState(false);
  const [enviando, setEnviando] = useState(false);
  async function enviar(autorizacao?: { usuario_id: string; pin: string }) {
    if (!valor || valor <= 0) return setErro("Informe o valor.");
    setEnviando(true);
    setErro(null);
    try {
      await api("POST", "/v1/caixa/movimentos", { tipo, valor, ...(motivo.trim() ? { motivo: motivo.trim() } : {}), ...(autorizacao ? { autorizacao } : {}) });
      aoFechar(tipo === "sangria" ? `Sangria de ${reais(valor)} registrada.` : `Suprimento de ${reais(valor)} registrado.`);
    } catch (e) {
      if (e instanceof ErroApi && e.codigo === "autorizacao_necessaria") setPedirPin(true);
      else if (e instanceof ErroApi && e.codigo === "autorizacao_invalida") (setPinErro(e.message), setPedirPin(true));
      else setErro(e instanceof Error ? e.message : "Não foi possível registrar.");
    } finally {
      setEnviando(false);
    }
  }
  if (pedirPin) return <PinAutorizacao motivo={`A sangria de ${reais(valor ?? 0)} precisa da autorização de um gerente.`} erro={pinErro} aoFechar={() => setPedirPin(false)} aoConfirmar={(a) => (setPedirPin(false), void enviar(a))} />;
  return (
    <Modal titulo={tipo === "sangria" ? "Sangria" : "Suprimento"} aoFechar={() => aoFechar()}>
      <p className="mb-4 text-sm text-zinc-500">{tipo === "sangria" ? "Dinheiro que sai da gaveta (depósito, cofre, pagamento). Entra no fechamento." : "Dinheiro que entra na gaveta (troco). Entra no fechamento."}</p>
      <div className="flex flex-col gap-4">
        <CampoDinheiro rotulo="Valor" autoFocus valor={valor} aoMudar={setValor} />
        <Campo rotulo="Motivo (opcional)" value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} placeholder={tipo === "sangria" ? "Ex.: depósito no banco" : "Ex.: troco do cofre"} />
        {erro && <Aviso>{erro}</Aviso>}
        <Botao tamanho="lg" carregando={enviando} onClick={() => void enviar()}>
          Registrar {tipo}
        </Botao>
      </div>
    </Modal>
  );
}

/**
 * Aparelho compartilhado (spec 73 §9.1): ao entrar na tela do caixa ou do garçom, pergunta "Quem está usando?" e entra
 * com o PIN da pessoa (a sessão do aparelho passa a ser dela: tudo que lançar sai no nome certo). Só pergunta quando a
 * tela tem duas ou mais pessoas; com `inativoMin`, trava de novo depois de N minutos sem mexer (celular do garçom).
 */
export function QuemUsa({ tela, atual, nome, inativoMin, children }: { tela: TelaPin; atual: string; nome: string; inativoMin?: number; children: React.ReactNode }) {
  const ops = useQuery({ queryKey: ["operadores", tela], queryFn: () => api<Operadores>("GET", `/v1/operadores?tela=${tela}`), staleTime: 60_000, retry: false });
  // quem acabou de digitar o PIN e trocou de pessoa: a página recarrega e não pede de novo (vale 15 s, só para essa pessoa)
  const [liberado, setLiberado] = useState(() => {
    try {
      const v = JSON.parse(sessionStorage.getItem("caixai.pin_ok") ?? "null") as { u: string; ate: number } | null;
      return !!v && v.u === atual && v.ate > Date.now();
    } catch {
      return false;
    }
  });
  const compartilhada = (ops.data?.operadores.length ?? 0) >= 2;
  useEffect(() => {
    if (!liberado) return;
    // a liberação vale até o tempo de inatividade, também ao sair da tela e voltar (no celular o garçom ia ao Menu e
    // voltava e o PIN era pedido de novo; achado no celular, 13/12). Sem inatividade (caixa): vale o turno (8 h).
    const janela = (inativoMin ?? 8 * 60) * 60_000;
    const guardar = () => {
      try {
        sessionStorage.setItem("caixai.pin_ok", JSON.stringify({ u: atual, ate: Date.now() + janela }));
      } catch {
        /* sem armazenamento: pede o PIN ao voltar */
      }
    };
    guardar();
    if (!inativoMin) return;
    const expirar = () => {
      try {
        sessionStorage.removeItem("caixai.pin_ok");
      } catch {
        /* nada guardado */
      }
      setLiberado(false);
    };
    let t = setTimeout(expirar, janela);
    const mexeu = () => {
      clearTimeout(t);
      guardar();
      t = setTimeout(expirar, janela);
    };
    window.addEventListener("pointerdown", mexeu);
    window.addEventListener("keydown", mexeu);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", mexeu);
      window.removeEventListener("keydown", mexeu);
    };
  }, [liberado, inativoMin, atual]);
  if (ops.isLoading) return null;
  if (!compartilhada || liberado) return <>{children}</>;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-zinc-950/90 p-4 backdrop-blur">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 sm:p-8">
        <EscolherComPin
          tela={tela}
          titulo="Quem está usando?"
          texto={tela === "mesas_comandas" ? "Toque no seu nome e digite o seu PIN: os pedidos saem no seu nome." : "Toque no seu nome e digite o seu PIN para abrir o caixa."}
          atual={atual}
          preferido={atual}
          aoEntrar={(trocou) => (trocou ? window.location.reload() : setLiberado(true))}
        />
        <p className="mt-4 text-center text-xs text-zinc-400">Aparelho entrou como {nome}. Sem PIN? Cadastre em Meu PIN.</p>
      </div>
    </div>
  );
}
