import { KeyRound } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Modal } from "../pdv/modais";
import { Aviso, Botao, Campo } from "../ui/base";

/** PIN de 4 a 8 números: troca rápida no caixa e autorização de desconto/sangria. */
export function MeuPin() {
  const [aberto, setAberto] = useState(false);
  const [pin, setPin] = useState("");
  const [conf, setConf] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [enviando, setEnviando] = useState(false);
  async function salvar() {
    setErro(null);
    if (pin !== conf) return setErro("Os dois PINs não são iguais.");
    setEnviando(true);
    try {
      await api("PUT", "/v1/eu/pin", { pin });
      setOk(true);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar.");
    } finally {
      setEnviando(false);
    }
  }
  return (
    <>
      <button onClick={() => (setAberto(true), setOk(false), setPin(""), setConf(""), setErro(null))} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900">
        <KeyRound className="size-4" aria-hidden /> Meu PIN
      </button>
      {aberto && (
        <Modal titulo="Meu PIN" aoFechar={() => setAberto(false)}>
          {ok ? (
            <div className="flex flex-col gap-4">
              <Aviso tipo="ok">PIN salvo. Use no caixa para entrar rápido e para autorizar.</Aviso>
              <Botao tamanho="lg" onClick={() => setAberto(false)}>
                Pronto
              </Botao>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <p className="text-sm text-zinc-500">4 a 8 números. Serve para trocar de operador no caixa e para autorizar desconto e sangria.</p>
              <Campo rotulo="Novo PIN" type="password" inputMode="numeric" autoFocus maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
              <Campo rotulo="Repita o PIN" type="password" inputMode="numeric" maxLength={8} value={conf} onChange={(e) => setConf(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => e.key === "Enter" && void salvar()} />
              {erro && <Aviso>{erro}</Aviso>}
              <Botao tamanho="lg" disabled={pin.length < 4} carregando={enviando} onClick={() => void salvar()}>
                Salvar PIN
              </Botao>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
