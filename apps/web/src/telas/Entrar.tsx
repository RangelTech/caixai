import { useState, type FormEvent } from "react";
import { api, ErroApi, token } from "../api";
import { Aviso, Botao, Campo } from "../ui/base";
import { Entrada } from "./Entrada";
import { TelaAssinatura, type Bloqueio } from "./Assinar";

export function Entrar({ aoEntrar, podeCriarEmpresa }: { aoEntrar: () => void; podeCriarEmpresa: boolean }) {
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [empresas, setEmpresas] = useState<{ id: string; nome: string }[] | null>(null);
  const [bloqueio, setBloqueio] = useState<Bloqueio | null>(null);

  async function entrar(tenantId?: string) {
    setErro(null);
    setCarregando(true);
    try {
      const r = await api<{ token: string }>("POST", "/v1/sessoes", { email, senha, ...(tenantId ? { tenant_id: tenantId } : {}) });
      token.gravar(r.token);
      aoEntrar();
    } catch (e) {
      if (e instanceof ErroApi && e.codigo === "escolher_empresa") setEmpresas(e.detalhe as { id: string; nome: string }[]);
      else if (e instanceof ErroApi && e.codigo === "assinatura_necessaria") setBloqueio({ ...((e.detalhe as Bloqueio | null) ?? {}), mensagem: e.message });
      else setErro(e instanceof ErroApi ? e.message : "Não foi possível entrar.");
    } finally {
      setCarregando(false);
    }
  }

  const enviar = (ev: FormEvent) => {
    ev.preventDefault();
    void entrar();
  };

  if (bloqueio) return <TelaAssinatura bloqueio={bloqueio} aoTentarDeNovo={() => (setBloqueio(null), void entrar())} aoSair={() => setBloqueio(null)} />;

  if (empresas) {
    return (
      <Entrada titulo="Qual empresa?" descricao="Seu e-mail está em mais de uma empresa.">
        <div className="flex flex-col gap-3">
          {empresas.map((e) => (
            <Botao key={e.id} variante="secundario" tamanho="lg" className="justify-start" carregando={carregando} onClick={() => void entrar(e.id)}>
              {e.nome}
            </Botao>
          ))}
          <Botao variante="fantasma" onClick={() => setEmpresas(null)}>
            Voltar
          </Botao>
        </div>
      </Entrada>
    );
  }

  return (
    <Entrada
      titulo="Entrar"
      descricao="Use o e-mail e a senha da sua conta."
      rodape={
        podeCriarEmpresa ? (
          <>
            Ainda não tem conta?{" "}
            <a href="#/criar-empresa" className="font-medium text-zinc-900 underline-offset-4 hover:underline">
              Cadastre sua empresa
            </a>
          </>
        ) : undefined
      }
    >
      <form onSubmit={enviar} className="flex flex-col gap-5">
        <Campo rotulo="E-mail" type="email" autoComplete="email" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Campo rotulo="Senha" type="password" autoComplete="current-password" required value={senha} onChange={(e) => setSenha(e.target.value)} />
        {erro && <Aviso>{erro}</Aviso>}
        <Botao type="submit" tamanho="lg" carregando={carregando}>
          Entrar
        </Botao>
      </form>
    </Entrada>
  );
}
