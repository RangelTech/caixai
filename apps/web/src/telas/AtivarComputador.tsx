import { useState, type FormEvent } from "react";
import { FUNCOES_COMPUTADOR, INFO_FUNCAO, type FuncaoComputador } from "@caixai/core";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo } from "../ui/base";
import { Entrada } from "./Entrada";

/** Dentro do app Android (spec 97 §4) a palavra é "aparelho"; no Windows, "computador". */
const noApp = typeof window !== "undefined" && "__gesthorApp" in window;
const aparelho = noApp ? "aparelho" : "computador";

const NUVEM_PADRAO = (import.meta.env.VITE_CAIXAI_NUVEM as string | undefined) ?? "https://caixai.rangeltech.net";

/** Primeira vez no app instalado: liga este computador à empresa. */
export function AtivarComputador({ aoAtivar }: { aoAtivar: () => void }) {
  const [f, setF] = useState<{ email: string; senha: string; nome_terminal: string; funcao: FuncaoComputador }>({ email: "", senha: "", nome_terminal: "", funcao: noApp ? "livre" : "caixa" });
  const [lojas, setLojas] = useState<{ id: string; nome: string }[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);

  async function ativar(lojaId?: string) {
    setErro(null);
    setCarregando(true);
    try {
      await api("POST", "/local/ativar", {
        nuvem_url: NUVEM_PADRAO,
        email: f.email,
        senha: f.senha,
        ...(f.nome_terminal.trim() ? { nome_terminal: f.nome_terminal.trim() } : {}),
        funcao: f.funcao,
        ...(lojaId ? { loja_id: lojaId } : {}),
      });
      aoAtivar();
    } catch (e) {
      if (e instanceof ErroApi && e.codigo === "escolher_loja") setLojas(e.detalhe as { id: string; nome: string }[]);
      else setErro(e instanceof ErroApi ? e.message : "Não foi possível ativar.");
    } finally {
      setCarregando(false);
    }
  }

  if (lojas) {
    return (
      <Entrada titulo="Em qual loja fica este computador?" descricao="As vendas feitas aqui entram nessa loja.">
        <div className="flex flex-col gap-3">
          {lojas.map((l) => (
            <Botao key={l.id} variante="secundario" tamanho="lg" className="justify-start" carregando={carregando} onClick={() => void ativar(l.id)}>
              {l.nome}
            </Botao>
          ))}
        </div>
      </Entrada>
    );
  }

  return (
    <Entrada titulo={`Ativar este ${aparelho}`} descricao={`Entre com a conta do dono ou do gerente. É só na primeira vez; depois ${noApp ? "o app" : "o caixa"} funciona mesmo sem internet.`}>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void ativar();
        }}
        className="flex flex-col gap-5"
      >
        <Campo rotulo="E-mail" type="email" required autoFocus value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Campo rotulo="Senha" type="password" required value={f.senha} onChange={(e) => setF({ ...f, senha: e.target.value })} />
        <Campo rotulo={`Nome deste ${aparelho}`} placeholder={noApp ? "Celular do garçom" : "Caixa 1"} ajuda={`Para você reconhecer na lista de ${noApp ? "aparelhos" : "computadores"}.`} value={f.nome_terminal} onChange={(e) => setF({ ...f, nome_terminal: e.target.value })} />
        <label className="flex flex-col gap-2 text-sm font-medium text-zinc-700">
          Função deste {aparelho}
          <select
            aria-label={`Função deste ${aparelho}`}
            value={f.funcao}
            onChange={(e) => setF({ ...f, funcao: e.target.value as FuncaoComputador })}
            className="h-12 rounded-xl border border-zinc-200 bg-white px-3 text-[15px] font-normal text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/10"
          >
            {FUNCOES_COMPUTADOR.map((x) => (
              <option key={x} value={x}>
                {INFO_FUNCAO[x].nome}
              </option>
            ))}
          </select>
          <span className="text-sm font-normal text-zinc-500">{noApp ? INFO_FUNCAO[f.funcao].descricao.replace(/^Computador/, "Aparelho") : INFO_FUNCAO[f.funcao].descricao} Dá para trocar depois em {noApp ? "Aparelhos" : "Computadores"}.</span>
        </label>
        {erro && <Aviso>{erro}</Aviso>}
        <Botao type="submit" tamanho="lg" carregando={carregando}>
          Ativar
        </Botao>
      </form>
    </Entrada>
  );
}
