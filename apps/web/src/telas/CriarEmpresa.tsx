import { useState, type FormEvent } from "react";
import { api, ErroApi, token } from "../api";
import { ir } from "../app";
import { Aviso, Botao, Campo } from "../ui/base";
import { Entrada } from "./Entrada";

export function CriarEmpresa({ aoCriar }: { aoCriar: () => void }) {
  const [f, setF] = useState({ empresa: "", documento: "", nome: "", email: "", senha: "" });
  const [erro, setErro] = useState<string | null>(null);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [carregando, setCarregando] = useState(false);
  const mudar = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    setErro(null);
    setCampos({});
    if (f.senha.length < 8) {
      setCampos({ senha: "A senha precisa ter pelo menos 8 caracteres." });
      return;
    }
    setCarregando(true);
    try {
      const r = await api<{ token: string }>("POST", "/v1/empresas", f);
      token.gravar(r.token);
      ir("/");
      aoCriar();
    } catch (e) {
      if (e instanceof ErroApi && e.campos) setCampos(Object.fromEntries(e.campos.map((c) => [c.campo, c.mensagem])));
      setErro(e instanceof ErroApi ? e.message : "Não foi possível cadastrar.");
    } finally {
      setCarregando(false);
    }
  }

  return (
    <Entrada
      titulo="Cadastre sua empresa"
      descricao="Leva um minuto. Você entra como dono e cadastra a equipe depois."
      rodape={
        <a href="#/" className="font-medium text-zinc-900 underline-offset-4 hover:underline">
          Já tenho conta
        </a>
      }
    >
      <form onSubmit={enviar} className="flex flex-col gap-5">
        <Campo rotulo="Nome da empresa" required autoFocus value={f.empresa} onChange={mudar("empresa")} erro={campos.empresa} />
        <Campo rotulo="CPF ou CNPJ" required inputMode="numeric" autoComplete="off" ajuda="Uma conta por CPF/CNPJ. CNPJ é conferido na Receita." value={f.documento} onChange={mudar("documento")} erro={campos.documento} />
        <Campo rotulo="Seu nome" required autoComplete="name" value={f.nome} onChange={mudar("nome")} erro={campos.nome} />
        <Campo rotulo="E-mail" type="email" required autoComplete="email" value={f.email} onChange={mudar("email")} erro={campos.email} />
        <Campo rotulo="Senha" type="password" required autoComplete="new-password" ajuda="Pelo menos 8 caracteres." value={f.senha} onChange={mudar("senha")} erro={campos.senha} />
        {erro && !Object.keys(campos).length && <Aviso>{erro}</Aviso>}
        <Botao type="submit" tamanho="lg" carregando={carregando}>
          Criar conta
        </Botao>
      </form>
    </Entrada>
  );
}
