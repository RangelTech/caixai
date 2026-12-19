import { TermosNovos } from "./ui/TermosNovos";
import { FichasTela } from "./telas/Ficha";
import { Vendedor } from "./telas/Vendedor";
import { Landing, Recursos } from "./telas/Landing";
import { AcompanharEntrega, CardapioDelivery, Delivery } from "./food/Delivery";
import { Canais, Conversas } from "./telas/Canais";
import { Pagamentos } from "./telas/Pagamentos";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, quandoBloquear, quandoSessaoExpirar, token, type Eu, type StatusLocal } from "./api";
import { TelaAssinatura, type Bloqueio } from "./telas/Assinar";
import { telaDoCaminho } from "./menu";
import { AtivarComputador } from "./telas/AtivarComputador";
import { LiberarFuncao } from "./telas/LiberarFuncao";
import { Onboarding } from "./telas/Onboarding";
import { AreaCliente } from "./telas/AreaCliente";
import { Reparador } from "./telas/Reparador";
import { INFO_FUNCAO, caminhoPermitidoNaFuncao, type FuncaoComputador } from "@caixai/core";
import { CriarEmpresa } from "./telas/CriarEmpresa";
import { MeuPlano } from "./telas/MeuPlano";
import { Entrar } from "./telas/Entrar";
import { Montar } from "./telas/Montar";
import { Aprender } from "./telas/Aprender";
import { Inicio } from "./telas/Inicio";
import { Layout } from "./telas/Layout";
import { Pdv } from "./pdv/Pdv";
import { EquipeTela, FolhaTela, PontoCelular, PontoTela, PontoTotem } from "./telas/Equipe";
import { SenhaAcompanhar, Senhas, SenhaTotem, SenhaTv } from "./telas/Senhas";
import { Ajuda } from "./telas/Ajuda";
import { Cabecalho, Rodape } from "./site/Moldura";
import { Mensalidades } from "./telas/Mensalidades";
import { ReceberParcelas } from "./telas/ReceberParcelas";
import { QuemUsa } from "./pdv/operadores";
import { Estoque } from "./telas/Estoque";
import { Perfis } from "./telas/Perfis";
import { Empresa } from "./telas/Empresa";
import { Fluxo } from "./telas/Fluxo";
import { ConferirExtrato } from "./telas/ConferirExtrato";
import { ArquivosFiscais, Compras, ConfigFiscal, ModelosTributarios, Notas, SituacaoSefaz } from "./telas/Notas";
import { Pagar } from "./telas/Pagar";
import { Pedidos } from "./telas/Pedidos";
import { Agenda } from "./telas/Agenda";
import { AgendaPublica, AgendamentoCliente } from "./telas/AgendaPublica";
import { AcompanharCampo, TelasCampo } from "./telas/Campo";
import { ConsultorioTela } from "./telas/Consultorio";
import { Perifericos } from "./telas/Perifericos";
import { Receber } from "./telas/Receber";
import { Vendas } from "./telas/Vendas";
import { Pessoas } from "./telas/Pessoas";
import { Produtos } from "./telas/Produtos";
import { Terminais } from "./telas/Terminais";
import { Usuarios } from "./telas/Usuarios";
import { Aviso } from "./ui/base";
import { ProvedorIa } from "./ia/contexto";
import { TelaIa } from "./ia/TelaIa";
import { BoletimTela, DeclaracaoTela, TelaEscola } from "./telas/Escola";
import { DiarioTela, HorarioTela, RecadosTela } from "./telas/EscolaAulas";
import { MuralTela } from "./telas/EscolaMural";
import { ContratosTela } from "./telas/Contratos";
import { AssinarPublico, VerificarPublico } from "./telas/AssinarPublico";
import { MatriculaPublica, RematriculaPublica } from "./telas/RematriculaPublica";
import { ProvedoresIa } from "./ia/Provedores";
import { PainelInterno } from "./telas/PainelInterno";
import { AutonomiaSocio, EnsinarIa } from "./ia/EnsinarIa";
import { CardapioMesa } from "./food/Cardapio";
import { Cozinha } from "./food/Cozinha";
import { Garcom } from "./food/Garcom";
import { Totem } from "./food/Totem";
import { Aparelhos } from "./telas/Aparelhos";
import { OrcamentoOs, OrdensServico } from "./telas/Os";
import { Relatorios } from "./telas/Relatorios";
import { Abas } from "./ui/painel";
import { Vitrine } from "./loja/Vitrine";
import { apelidoDoHost } from "./loja/dados";
import { LojaOnline } from "./telas/LojaOnline";
import { Veiculos } from "./telas/Veiculos";
import { FormasCaixaTela } from "./telas/FormasCaixa";
import { Checkout } from "./telas/Checkout";
import { PaginaRamo } from "./site/PaginaRamo";
import { Fechamentos } from "./telas/Fechamentos";
import { PoliticaPrivacidade, TermosUso } from "./telas/Termos";

// ---------- rotas por hash (funciona igual no navegador e no app instalado) ----------
function lerCaminho() {
  // /solucoes/<ramo> sem # (endereço que o Google indexa, servido pela API com o texto no HTML) abre a mesma página do ramo
  return window.location.hash.replace(/^#/, "") || (window.location.pathname.startsWith("/solucoes/") ? window.location.pathname : "/");
}
export function useCaminho() {
  const [c, setC] = useState(lerCaminho);
  useEffect(() => {
    const f = () => setC(lerCaminho());
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return c;
}
export const ir = (c: string) => {
  window.location.hash = c;
};

// ---------- sessão ----------
interface CtxSessao {
  eu: Eu;
  sair: () => Promise<void>;
  /** Rodando dentro do app instalado (servidor local responde /local/status). */
  instalado: boolean;
}
export const Sessao = createContext<CtxSessao | null>(null);
export const useSessao = () => {
  const s = useContext(Sessao);
  if (!s) throw new Error("fora da sessão");
  return s;
};

function useModoInstalado() {
  return useQuery({
    queryKey: ["local-status"],
    queryFn: async () => {
      try {
        const s = await api<StatusLocal>("GET", "/local/status");
        return typeof s?.ativado === "boolean" ? s : null;
      } catch {
        return null; // navegador: não há servidor local
      }
    },
    refetchInterval: (q) => (q.state.data ? 5000 : false),
  });
}

function Raiz() {
  const qc = useQueryClient();
  const caminho = useCaminho();
  const [tem, setTem] = useState(() => !!token.ler());
  const local = useModoInstalado();
  const instalado = !!local.data;

  const sair = useCallback(async () => {
    await api("DELETE", "/v1/sessoes/atual").catch(() => {});
    token.gravar(null);
    qc.clear();
    setTem(false);
    ir("/");
  }, [qc]);

  const [travado, setTravado] = useState<Bloqueio | null>(null);
  const [reativar, setReativar] = useState(false);
  useEffect(() => {
    quandoSessaoExpirar(() => (token.gravar(null), setTem(false)));
    quandoBloquear((d, m) => setTravado({ ...((d as Bloqueio | null) ?? {}), mensagem: m }));
  }, []);

  const eu = useQuery({ queryKey: ["eu"], queryFn: () => api<Eu>("GET", "/v1/eu"), enabled: tem, retry: false });
  const ctx = useMemo(() => (eu.data ? { eu: eu.data, sair, instalado } : null), [eu.data, sair, instalado]);

  // função do computador (spec 81 itens 12-13): o app instalado abre na tela da função; outra tela pede o PIN de um gerente
  const funcao = useQuery({
    queryKey: ["local-funcao", tem],
    queryFn: () => api<{ terminal_id: string | null; funcao: FuncaoComputador; setor: string | null }>("GET", "/local/funcao"),
    // o tablet de mesa abre o cardápio da mesa sem ninguém logado: a função vale antes do login
    enabled: instalado,
    retry: false,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const [funcaoLiberada, setFuncaoLiberada] = useState(() => sessionStorage.getItem("caixai-funcao-liberada") === "1");
  const [pedirPin, setPedirPin] = useState(false);
  useEffect(() => {
    // atalho escondido para o gerente sair da tela da função (tela cheia, sem menu): Ctrl+Shift+F12
    const tecla = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key === "F12") setPedirPin(true);
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, []);
  // app Android (spec 97): aparelho da loja fica fixado na tela (lock task) enquanto a função vale; o PIN solta
  const funcaoAtual = funcao.data?.funcao;
  useEffect(() => {
    const modo = (window as unknown as { Capacitor?: { Plugins?: { ModoLoja?: { fixar(): Promise<void>; soltar(): Promise<void> } } } }).Capacitor?.Plugins?.ModoLoja;
    if (!modo || !funcaoAtual) return;
    const prender = funcaoAtual !== "livre" && INFO_FUNCAO[funcaoAtual].sairComPin && !funcaoLiberada;
    void (prender ? modo.fixar() : modo.soltar()).catch(() => undefined);
  }, [funcaoAtual, funcaoLiberada]);
  const liberarFuncao = useCallback(() => {
    sessionStorage.setItem("caixai-funcao-liberada", "1");
    // avisa a janela do app (bandeja "Sair" só fecha depois do PIN)
    void api("POST", "/local/funcao/liberada").catch(() => {});
    setFuncaoLiberada(true);
    setPedirPin(false);
    ir("/");
  }, []);

  // loja online do cliente: no endereço próprio (<apelido>.loja.rangeltech.net) ou em /#/loja/<apelido>, sem login
  const hostLoja = typeof window !== "undefined" ? apelidoDoHost(window.location.hostname) : null;
  if (hostLoja) return <Vitrine apelido={hostLoja} prefixo="" caminho={caminho} />;
  if (caminho.startsWith("/loja/")) {
    const ap = caminho.slice(6).split(/[/?]/)[0] ?? "";
    return <Vitrine apelido={ap} prefixo={`/loja/${ap}`} caminho={caminho} />;
  }
  // páginas por ramo do site: públicas
  if (caminho.startsWith("/solucoes/")) return <PaginaRamo id={caminho.slice(10).split(/[/?]/)[0] ?? ""} />;
  // catálogo completo do site (o que saiu da home na reestruturação de 12/12/2026)
  if (caminho.startsWith("/recursos")) return <Recursos />;
  // checkout transparente da assinatura: público, sem login
  if (caminho.startsWith("/checkout/")) {
    const [pl, qs] = caminho.slice(10).split("?");
    return <Checkout plano={pl ?? ""} periodoInicial={new URLSearchParams(qs ?? "").get("periodo")} servidorInicial={new URLSearchParams(qs ?? "").get("servidor") === "1"} />;
  }
  // painel interno dos sócios (spec 80): caixai-painel.rangeltech.net ou #/painel, login próprio
  if (caminho.startsWith("/painel") || location.hostname.startsWith("caixai-painel.")) return <PainelInterno />;
  // Central de Ajuda pública (site): os mesmos guias e jornadas de dentro do sistema, sem login
  if (caminho.startsWith("/suporte"))
    return (
      <div className="min-h-dvh bg-zinc-50">
        <Cabecalho />
        <main className="mx-auto max-w-7xl px-4 pb-20 pt-10 sm:px-6">
          <Ajuda caminho={caminho} publico />
        </main>
        <Rodape />
      </div>
    );
  // termos de uso e política de privacidade: públicos
  if (caminho.startsWith("/termos")) return <TermosUso />;
  if (caminho.startsWith("/privacidade")) return <PoliticaPrivacidade />;
  // cardápio do QR da mesa: público, sem login (o cliente do restaurante)
  if (caminho.startsWith("/m/")) return <CardapioMesa token={caminho.slice(3).split(/[/?]/)[0] ?? ""} />;
  // orçamento da OS: o cliente aprova pelo celular, sem login
  if (caminho.startsWith("/o/")) return <OrcamentoOs token={caminho.slice(3).split(/[/?]/)[0] ?? ""} />;
  // acompanhamento do delivery: o cliente vê o andamento sem login
  if (caminho.startsWith("/e/")) return <AcompanharEntrega token={caminho.slice(3).split(/[/?]/)[0] ?? ""} />;
  // cardápio de delivery: o cliente pede de casa, sem login
  if (caminho.startsWith("/d/")) return <CardapioDelivery token={caminho.slice(3).split(/[/?]/)[0] ?? ""} />;
  // agenda: o cliente marca horário pelo link e depois confirma ou cancela, sem login
  // técnico em campo: o cliente final acompanha e avalia, sem login
  if (caminho.startsWith("/c/")) return <AcompanharCampo token={caminho.slice(3).split(/[/?]/)[0] ?? ""} />;
  if (caminho.startsWith("/ag/")) return <AgendaPublica token={caminho.slice(4).split(/[/?]/)[0] ?? ""} />;
  if (caminho.startsWith("/h/")) return <AgendamentoCliente token={caminho.slice(3).split(/[/?]/)[0] ?? ""} />;
  // ponto sem login: link pessoal do funcionário (celular) e totem pareado da loja
  if (caminho.startsWith("/ponto/")) return <PontoCelular token={caminho.slice(7).split(/[/?]/)[0] ?? ""} />;
  if (caminho.startsWith("/ponto-totem")) return <PontoTotem token={caminho.slice(13).split(/[/?]/)[0] ?? ""} />;
  // senha e chamada (spec 85): totem de senha e TV pareados por link; acompanhamento da senha pelo celular
  if (caminho.startsWith("/senha/")) return <SenhaTotem token={caminho.slice(7).split(/[/?]/)[0] ?? ""} />;
  if (caminho.startsWith("/tv/")) return <SenhaTv token={caminho.slice(4).split(/[/?]/)[0] ?? ""} />;
  if (caminho.startsWith("/s/")) return <SenhaAcompanhar token={caminho.slice(3).split(/[/?]/)[0] ?? ""} />;
  // área do cliente (spec 90): login e senha próprios, sem a conta da loja
  if (caminho.startsWith("/cliente/")) return <AreaCliente token={caminho.slice(9).split(/[/?]/)[0] ?? ""} />;
  // contratos (spec 92): quem assina e a verificação pública, sem login
  if (caminho.startsWith("/assinar/")) return <AssinarPublico token={caminho.slice(9).split(/[/?]/)[0] ?? ""} />;
  if (caminho.startsWith("/rematricula/")) return <RematriculaPublica token={caminho.slice(13).split(/[/?]/)[0] ?? ""} />;
  if (caminho.startsWith("/matricula/")) return <MatriculaPublica token={caminho.slice(11).split(/[/?]/)[0] ?? ""} />;
  if (caminho.startsWith("/verificar/")) return <VerificarPublico codigo={caminho.slice(11).split(/[/?]/)[0] ?? ""} />;
  // teste grátis de 3 dias com onboarding (spec 89): público, só na nuvem
  if (caminho.startsWith("/comecar") && !instalado && !local.isLoading)
    return (
      <Onboarding
        aoTerminar={() => {
          window.location.hash = "/";
          window.location.reload();
        }}
      />
    );
  if (local.isLoading) return null;
  // tablet de mesa (spec 97): fica no cardápio da mesa escolhida em Terminais (público, sem login)
  if (instalado && funcao.data?.funcao === "mesa" && funcao.data.setor && !caminho.startsWith("/m/")) {
    ir(`/m/${funcao.data.setor}`);
    return null;
  }
  // caixa travado pela nuvem (assinatura) ou desativado (fraude): nem entra
  // (trava por assinatura no caixa chega como 403 nas chamadas e no login, como na nuvem)
  const travaLocal = local.data?.bloqueio;
  if (instalado && travaLocal?.motivo === "fraude" && !reativar) return <TelaAssinatura bloqueio={{ mensagem: travaLocal.mensagem, fraude: true }} aoTentarDeNovo={() => setReativar(true)} />;
  if (instalado && !local.data?.ativado) return <AtivarComputador aoAtivar={() => void local.refetch()} />;
  const travaEu = ctx?.eu.assinatura?.bloqueio ?? null;
  if (tem && (travado || travaEu)) {
    const b = travado ?? travaEu!;
    return <TelaAssinatura bloqueio={b} aoTentarDeNovo={() => (setTravado(null), void qc.invalidateQueries({ queryKey: ["eu"] }), void local.refetch())} aoSair={() => void sair()} />;
  }
  if (!tem || eu.isError) {
    if (caminho.startsWith("/criar-empresa") && !instalado) return <CriarEmpresa aoCriar={() => setTem(true)} />;
    // na nuvem, quem chega sem login no endereço principal vê a página de venda; "Entrar" leva ao login
    if (!instalado && (caminho === "/" || caminho === "")) return <Landing />;
    return <Entrar podeCriarEmpresa={!instalado} aoEntrar={() => (setTem(true), caminho.startsWith("/entrar") && ir("/"))} />;
  }
  if (!ctx) return null;
  // termos mudaram: o dono aceita a versão nova antes de seguir (spec 89 §7)
  if (ctx.eu.termos_pendente) return <TermosNovos versao={ctx.eu.termos_pendente} aoAceitar={() => void qc.invalidateQueries({ queryKey: ["eu"] })} aoSair={() => void sair()} />;

  const f = instalado ? funcao.data?.funcao : undefined;
  if (f && f !== "livre" && INFO_FUNCAO[f].sairComPin && !funcaoLiberada) {
    if (pedirPin) return <LiberarFuncao funcao={f} terminal={funcao.data?.terminal_id ?? null} aoLiberar={liberarFuncao} aoVoltar={() => setPedirPin(false)} />;
    if (!caminhoPermitidoNaFuncao(f, caminho)) {
      // abrindo o app (início): vai direto para a tela da função; outra tela: pede o PIN
      if (caminho === "/" || caminho === "" || caminho.startsWith("/entrar")) {
        ir(INFO_FUNCAO[f].rota);
        return null;
      }
      return <LiberarFuncao funcao={f} terminal={funcao.data?.terminal_id ?? null} aoLiberar={liberarFuncao} aoVoltar={() => ir(INFO_FUNCAO[f].rota)} />;
    }
  }

  // pagamento da assinatura não identificado: faixa no topo de toda tela da equipe (o totem, que o cliente usa, fica sem)
  const faixa = (
    <>
      {/* empresa de demonstração: sem faixa na tela (decisão do Lucas, 02/12/2026); a SEFAZ continua simulada por trás */}
      <FaixaPagamento aviso={ctx.eu.assinatura?.aviso ?? null} />
    </>
  );

  // totem de autoatendimento: tela inteira, modo quiosque (o dono entra uma vez com um usuário da loja)
  if (caminho.startsWith("/totem") && (ctx.eu.telas.includes("totem") || ctx.eu.telas.includes("mesas_comandas"))) {
    return (
      <Sessao.Provider value={ctx}>
        <Totem loja={ctx.eu.empresa.nome} />
      </Sessao.Provider>
    );
  }

  // balcão (pré-venda): mesma tela do caixa, sem receber; manda ao caixa pelo número
  if (caminho.startsWith("/balcao") && (ctx.eu.telas.includes("balcao") || ctx.eu.telas.includes("pdv"))) {
    return (
      <Sessao.Provider value={ctx}>
        <ProvedorIa>
          {faixa}
          <Pdv status={local.data ?? null} modo="balcao" />
        </ProvedorIa>
      </Sessao.Provider>
    );
  }

  // a frente de caixa ocupa a tela inteira (sem menu lateral)
  if (caminho.startsWith("/pdv") && ctx.eu.telas.includes("pdv")) {
    return (
      <Sessao.Provider value={ctx}>
        <ProvedorIa>
          {faixa}
          <QuemUsa tela="pdv" atual={ctx.eu.usuario.id} nome={ctx.eu.usuario.nome}>
            <Pdv status={local.data ?? null} />
          </QuemUsa>
        </ProvedorIa>
      </Sessao.Provider>
    );
  }

  return (
    <Sessao.Provider value={ctx}>
      <ProvedorIa>
        {faixa}
        <Layout status={local.data ?? null}>
          <Pagina caminho={caminho} telas={ctx.eu.telas} empresa={ctx.eu.empresa.nome} />
        </Layout>
      </ProvedorIa>
    </Sessao.Provider>
  );
}

/** Tela do garçom em celular compartilhado: pede o PIN ao entrar e depois de 2 minutos parado (spec 73 §9.1). */
function GarcomComPin() {
  const { eu } = useSessao();
  return (
    <QuemUsa tela="mesas_comandas" atual={eu.usuario.id} nome={eu.usuario.nome} inativoMin={2}>
      <Garcom />
    </QuemUsa>
  );
}

function Pagina({ caminho, telas, empresa }: { caminho: string; telas: string[]; empresa: string }) {
  const exigida = telaDoCaminho(caminho);
  if (exigida && !telas.includes(exigida)) return <Aviso>Seu perfil não tem acesso a esta tela. Peça ao responsável da empresa.</Aviso>;
  if (caminho.startsWith("/montar")) return <Montar />;
  if (caminho.startsWith("/aprender")) return <Aprender />;
  if (caminho.startsWith("/ajuda")) return <Ajuda caminho={caminho} />;
  if (caminho.startsWith("/ia/provedores")) return <ProvedoresIa />;
  if (caminho.startsWith("/ia/ensinar")) return <div className="flex max-w-4xl flex-col gap-6"><AutonomiaSocio /><EnsinarIa alvoPadrao="assistente" /></div>;
  if (caminho.startsWith("/ia")) return <TelaIa />;
  if (caminho.startsWith("/usuarios/perfis")) return <Perfis />;
  if (caminho.startsWith("/usuarios")) return <Usuarios />;
  if (caminho.startsWith("/terminais")) return <Terminais />;
  if (caminho.startsWith("/produtos")) return <Produtos />;
  if (caminho.startsWith("/perifericos")) return <Perifericos />;
  if (caminho.startsWith("/pagamentos/formas")) return <FormasCaixaTela />;
  if (caminho.startsWith("/pagamentos/maquininhas")) return <Pagamentos aba="maquininhas" />;
  if (caminho.startsWith("/pagamentos/banco")) return <Pagamentos aba="banco" />;
  if (caminho.startsWith("/pagamentos/testar")) return <Pagamentos aba="testar" />;
  if (caminho.startsWith("/pagamentos")) return <Pagamentos aba="pix" />;
  if (caminho.startsWith("/fechamentos")) return <Fechamentos />;
  if (caminho.startsWith("/vendas")) return <Vendas />;
  if (caminho.startsWith("/vendedor")) return <Vendedor />;
  if (caminho.startsWith("/pedidos")) return <Pedidos empresa={empresa} />;
  if (caminho.startsWith("/loja-online")) return <LojaOnline />;
  if (caminho.startsWith("/veiculos")) return <Veiculos />;
  if (caminho.startsWith("/mesas"))
    return (
      <GarcomComPin />
    );
  if (caminho.startsWith("/aparelhos")) return <Aparelhos />;
  if (caminho.startsWith("/reparador")) return <Reparador />;
  if (caminho.startsWith("/os")) return <OrdensServico />;
  if (caminho.startsWith("/campo")) return <TelasCampo caminho={caminho} />;
  if (caminho.startsWith("/consultorio")) return <ConsultorioTela />;
  if (caminho.startsWith("/fichas")) return <FichasTela />;
  if (caminho.startsWith("/senhas")) return <Senhas caminho={caminho} />;
  if (caminho.startsWith("/escola/horario")) return <HorarioTela />;
  if (caminho.startsWith("/contratos")) return <ContratosTela caminho={caminho} />;
  if (caminho.startsWith("/escola/diario/mural")) return <MuralTela />;
  if (caminho.startsWith("/escola/diario")) return <DiarioTela />;
  if (caminho.startsWith("/escola/recados")) return <RecadosTela />;
  if (caminho.startsWith("/escola/declaracao/")) return <DeclaracaoTela matriculaId={caminho.slice(19).split(/[/?]/)[0] ?? ""} />;
  if (caminho.startsWith("/escola/boletim/")) return <BoletimTela alunoId={caminho.slice(16).split(/[/?]/)[0] ?? ""} />;
  if (caminho.startsWith("/escola")) return <TelaEscola caminho={caminho} />;
  if (caminho.startsWith("/agenda")) return <Agenda />;
  if (caminho.startsWith("/relatorios")) return <Relatorios />;
  if (caminho.startsWith("/equipe")) return <EquipeTela />;
  if (caminho.startsWith("/ponto")) return <PontoTela />;
  if (caminho.startsWith("/folha")) return <FolhaTela />;
  if (caminho.startsWith("/canais/conversas")) return <Conversas />;
  if (caminho.startsWith("/canais")) return <Canais />;
  if (caminho.startsWith("/cozinha")) return <Cozinha />;
  if (caminho.startsWith("/delivery")) return <Delivery />;
  if (caminho.startsWith("/receber/mensalidades")) return <Mensalidades />;
  if (caminho.startsWith("/receber/parcelas")) return <ReceberParcelas />;
  if (caminho.startsWith("/receber")) return <Receber />;
  if (caminho.startsWith("/pagar")) return <Pagar />;
  if (caminho.startsWith("/fluxo/banco")) return <ConferirExtrato />;
  if (caminho.startsWith("/fluxo")) return <Fluxo />;
  if (caminho.startsWith("/notas/config")) return <ConfigFiscal />;
  if (caminho.startsWith("/notas/sefaz")) return <SituacaoSefaz />;
  if (caminho.startsWith("/notas/modelos")) return <ModelosTributarios />;
  if (caminho.startsWith("/notas/arquivos")) return <ArquivosFiscais />;
  if (caminho.startsWith("/notas/compras")) return <Compras />;
  if (caminho.startsWith("/notas")) return <Notas />;
  if (caminho.startsWith("/empresa/plano")) return <MeuPlano />;
  if (caminho.startsWith("/empresa")) return <Empresa />;
  if (caminho.startsWith("/estoque")) return <Estoque />;
  if (caminho.startsWith("/clientes")) return <Pessoas key="clientes" tipo="clientes" />;
  if (caminho.startsWith("/fornecedores"))
    return (
      <>
        <Abas abas={[{ caminho: "/fornecedores", nome: "Fornecedores" }, { caminho: "/fornecedores/transportadoras", nome: "Transportadoras" }]} atual={caminho.startsWith("/fornecedores/transportadoras") ? "/fornecedores/transportadoras" : "/fornecedores"} />
        {caminho.startsWith("/fornecedores/transportadoras") ? <Pessoas key="transportadoras" tipo="transportadoras" /> : <Pessoas key="fornecedores" tipo="fornecedores" />}
      </>
    );
  return <Inicio />;
}

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false } } });

export function App({ children }: { children?: ReactNode }) {
  return <QueryClientProvider client={qc}>{children ?? <Raiz />}</QueryClientProvider>;
}

/** Faixa fixa no topo: o sistema segue funcionando, mas avisa que a cobrança não passou e leva ao pagamento. Não fecha. */
export function FaixaPagamento({ aviso }: { aviso: { mensagem: string; pagar: string; dias_para_travar: number } | null }) {
  if (!aviso) return null;
  const dias = aviso.dias_para_travar;
  return (
    <div role="alert" className="sticky top-0 z-[60] flex flex-wrap items-center justify-center gap-x-4 gap-y-2 bg-red-600 px-4 py-2.5 text-center text-sm font-medium text-white shadow-sm">
      <span>{aviso.mensagem}</span>
      <span className="opacity-90">{dias <= 0 ? "O sistema trava hoje." : dias === 1 ? "Falta 1 dia para travar." : `Faltam ${dias} dias para travar.`}</span>
      <a href={aviso.pagar} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-full bg-white px-4 font-semibold text-red-700 hover:bg-red-50">
        Pagar agora
      </a>
    </div>
  );
}
