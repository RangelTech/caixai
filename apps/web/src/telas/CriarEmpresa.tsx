import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, ErroApi, token } from "../api";
import { ir, useCaminho } from "../app";
import { Aviso, Botao, Campo } from "../ui/base";
import { Entrada } from "./Entrada";

/**
 * Cadastro (spec 67 §27.6): primeiro paga, depois cadastra. Quem pagou recebe por e-mail o link pessoal
 * (/#/criar-empresa?c=...), que abre este cadastro com o e-mail da compra. Sem o link, a pessoa vai escolher o plano.
 */
export function CriarEmpresa({ aoCriar }: { aoCriar: () => void }) {
  const caminho = useCaminho();
  const convite = new URLSearchParams(caminho.split("?")[1] ?? "").get("c");
  const cv = useQuery({
    queryKey: ["convite", convite],
    queryFn: () => api<{ email: string; nome: string | null; ja_tem_conta: boolean }>("GET", `/v1/convite?c=${encodeURIComponent(convite!)}`),
    enabled: !!convite,
    retry: false,
  });
  const [f, setF] = useState({ empresa: "", documento: "", nome: "", email: "", senha: "" });
  const [aceite, setAceite] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [carregando, setCarregando] = useState(false);
  const mudar = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const email = cv.data?.email ?? f.email;
  const nome = f.nome || (cv.data?.nome ?? "");

  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    setErro(null);
    setCampos({});
    if (f.senha.length < 8) {
      setCampos({ senha: "A senha precisa ter pelo menos 8 caracteres." });
      return;
    }
    if (!aceite) {
      setErro("Para criar a conta, aceite os termos de uso e a política de privacidade.");
      return;
    }
    setCarregando(true);
    try {
      const r = await api<{ token: string }>("POST", "/v1/empresas", { ...f, nome, email, aceite_termos: true, ...(convite ? { convite } : {}) });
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

  // sem o link do e-mail: primeiro o plano (a Cakto manda o link de cadastro depois do pagamento)
  if (!convite)
    return (
      <Entrada
        titulo="Primeiro, escolha o seu plano"
        descricao="Você assina com 7 dias de teste e recebe no e-mail o link para criar a sua conta."
        rodape={
          <a href="#/entrar" className="font-medium text-zinc-900 underline-offset-4 hover:underline">
            Já tenho conta
          </a>
        }
      >
        <div className="flex flex-col gap-4">
          <Botao tamanho="lg" onClick={() => ((window.location.hash = "/"), setTimeout(() => document.getElementById("planos")?.scrollIntoView({ behavior: "smooth" }), 300))}>
            Ver os planos
          </Botao>
          <p className="text-sm text-zinc-500">Já pagou e não achou o e-mail? Procure por "Bem-vindo ao Caixaí" na caixa de spam, ou fale com o suporte.</p>
        </div>
      </Entrada>
    );

  if (cv.isLoading) return <Entrada titulo="Carregando…" descricao="Conferindo o seu link de cadastro." children={null} />;
  if (cv.error || !cv.data)
    return (
      <Entrada titulo="Link de cadastro inválido" descricao="O link venceu ou foi copiado pela metade. Abra de novo pelo e-mail ou fale com o suporte.">
        <Botao tamanho="lg" onClick={() => ir("/")}>
          Voltar ao início
        </Botao>
      </Entrada>
    );
  if (cv.data.ja_tem_conta)
    return (
      <Entrada titulo="Você já tem conta" descricao={`O e-mail ${cv.data.email} já tem acesso ao Caixaí. É só entrar.`}>
        <Botao tamanho="lg" onClick={() => ir("/entrar")}>
          Entrar
        </Botao>
      </Entrada>
    );

  return (
    <Entrada
      titulo="Crie o seu acesso"
      descricao="Pagamento recebido. Falta a senha e os dados da empresa; você entra como dono e cadastra a equipe depois."
      rodape={
        <a href="#/entrar" className="font-medium text-zinc-900 underline-offset-4 hover:underline">
          Já tenho conta
        </a>
      }
    >
      <form onSubmit={enviar} className="flex flex-col gap-5">
        <Campo rotulo="E-mail da compra" type="email" value={email} disabled readOnly ajuda="É o e-mail de login." />
        <Campo rotulo="Seu nome" required autoComplete="name" value={nome} onChange={mudar("nome")} erro={campos.nome} />
        <Campo rotulo="Senha" type="password" required autoComplete="new-password" ajuda="Pelo menos 8 caracteres." value={f.senha} onChange={mudar("senha")} erro={campos.senha} />
        <Campo rotulo="Nome da empresa" required autoFocus value={f.empresa} onChange={mudar("empresa")} erro={campos.empresa} />
        <Campo rotulo="CPF ou CNPJ" required inputMode="numeric" autoComplete="off" ajuda="Uma conta por CPF/CNPJ. CNPJ é conferido na Receita." value={f.documento} onChange={mudar("documento")} erro={campos.documento} />
        <label className="flex items-start gap-3 text-[15px]">
          <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} className="mt-1 size-5" />
          <span>
            Li e aceito os{" "}
            <a href="#/termos" target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">
              termos de uso
            </a>{" "}
            e a{" "}
            <a href="#/privacidade" target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">
              política de privacidade
            </a>{" "}
            do Caixaí.
          </span>
        </label>
        {erro && !Object.keys(campos).length && <Aviso>{erro}</Aviso>}
        <Botao type="submit" tamanho="lg" carregando={carregando}>
          Criar conta
        </Botao>
      </form>
    </Entrada>
  );
}
