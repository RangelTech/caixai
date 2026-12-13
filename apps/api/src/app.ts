import { CABECALHO_IA, MARCA_IA, rodarComoIa } from "./servicos/origemIa.js";
import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as verificarAssinatura } from "node:crypto";
import { assinaturaAviso } from "./servicos/bancoDireto/contas.js";
import type { OpcoesDireto } from "./servicos/bancoDireto/index.js";
import { registrarPagarDireto } from "./rotas/pagarDireto.js";
import { DIAS_TESTE_GRATIS, OFERTAS_TESTE_CARTAO, PLANOS, type PlanoId, FUNCOES_COMPUTADOR, RAMOS_ONBOARDING, USOS_MODULO, aplicarModulos, telasVisiveisDoOnboarding, primeirosPassosDoRamo, ramoDoCnae, telasOcultasDoOnboarding, PERFIS_PADRAO, emailCanonico, emailDescartavel, telefoneCanonico, podeAcessar, TELAS, TERMOS_VERSAO, TODAS_TELAS, exigirTela, funcaoDe, situacaoPinSaida, telasDoUsuario, uuidv7, validarPerfil, type Tela, type UsuarioAcesso } from "@caixai/core";
import type { Armazem, Tx } from "@caixai/db";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { aparelhoDe } from "./servicos/navegador.js";
import { carregarAcesso } from "./acesso.js";
import { avisarCobrancaTeste, avisoPagamento, bloqueio, criarControleAssinatura } from "./servicos/assinatura.js";
import { limiteVozTeste, segundosDeVozHoje, somarSegundosDeVoz, transcreverAudio, transcreverAudioDaUrl } from "./servicos/voz.js";
import { buscarFichaCnpj, type BuscaFichaCnpj, conferirDocumento, type ConsultaCnpj } from "./servicos/documento.js";
import { ErroApi, naoEncontrado, tratarErro } from "./erros.js";
import { EntradaCadastro, auditar, criarEmpresa, gravarTelas } from "./servicos/empresa.js";
import { aplicarLinhas, mudancasDesde, type LinhaSync } from "@caixai/sync";
import { conferirSenha, gerarToken, hashSenha, hashToken, tenantDoToken, validarSenhaNova } from "./seguranca.js";

import type { Contexto, Env, Guarda, PerifericosLocais, Sessao } from "./contexto.js";
import { registrarCadastros } from "./rotas/cadastros.js";
import { registrarEstoque } from "./rotas/estoque.js";
import { registrarComposicao } from "./rotas/composicao.js";
import { registrarFarmacia } from "./rotas/farmacia.js";
import { registrarSngpc, type OpcoesSngpc } from "./rotas/sngpc.js";
import { registrarPrevenda } from "./rotas/prevenda.js";
import { registrarEquipe } from "./rotas/equipe.js";
import { registrarFotos } from "./rotas/fotos.js";
import { registrarFicha } from "./rotas/ficha.js";
import { criarSincronizacaoShape, gerarRecorrenciasDeTodos, registrarRecorrencia } from "./rotas/recorrencia.js";
import type { OpcoesShape } from "./servicos/shape.js";
import { registrarEntradas } from "./rotas/entradas.js";
import { registrarComercial } from "./rotas/comercial.js";
import { registrarFood } from "./rotas/food.js";
import { registrarSenhas } from "./rotas/senhas.js";
import { registrarTrocas } from "./rotas/trocas.js";
import { registrarOs } from "./rotas/os.js";
import { registrarAreaCliente } from "./rotas/areaCliente.js";
import { registrarEscola } from "./rotas/escola.js";
import { registrarEscolaAluno } from "./rotas/escolaAluno.js";
import { registrarEscolaDiario } from "./rotas/escolaDiario.js";
import { registrarEscolaHorario } from "./rotas/escolaHorario.js";
import { registrarEscolaPais } from "./rotas/escolaPais.js";
import { registrarEscolaConferencias } from "./rotas/escolaConferencias.js";
import { registrarEscolaMural } from "./rotas/escolaMural.js";
import { registrarContratos, type OpcoesContratos } from "./rotas/contratos.js";
import { registrarContratosIa } from "./rotas/contratosIa.js";
import { registrarEscolaRematricula } from "./rotas/escolaRematricula.js";
import { registrarEscolaEducacenso } from "./rotas/escolaEducacenso.js";
import { registrarEscolaDiploma } from "./rotas/escolaDiploma.js";
import { registrarReparador } from "./rotas/reparador.js";
import { registrarCampo } from "./rotas/campo.js";
import { registrarConsultorio } from "./rotas/consultorio.js";
import { registrarAgenda } from "./rotas/agenda.js";
import { registrarRelatorios } from "./rotas/relatorios.js";
import { registrarPagamentos, type OpcoesBanco, type OpcoesPagamentos } from "./rotas/pagamentos.js";
import type { OpcoesConnectTef } from "./servicos/connecttef.js";
import { registrarBalanca } from "./rotas/balanca.js";
import { registrarCanais, type OpcoesCanais } from "./rotas/canais.js";
import { registrarRegua } from "./rotas/regua.js";
import { registrarDelivery } from "./rotas/delivery.js";
import { registrarRepasseIfood } from "./rotas/ifoodRepasse.js";
import { registrarIfood } from "./rotas/ifood.js";
import { registrarTef, type OpcoesTef } from "./rotas/tef.js";
import { lembrarMontagem, registrarInicio } from "./rotas/inicio.js";
import { registrarVendedor } from "./rotas/vendedor.js";
import { registrarAssinaturas } from "./rotas/assinaturas.js";
import { registrarExclusivo } from "./rotas/exclusivo.js";
import { registrarFinanceiro } from "./rotas/financeiro.js";
import { registrarFiscal, type OpcoesContingencia, type OpcoesFiscal } from "./rotas/fiscal.js";
import { registrarIa } from "./rotas/ia.js";
import type { ModeloIa } from "./servicos/ia.js";
import type { OpcoesRoteador } from "./servicos/roteador.js";
import { registrarImpressao } from "./rotas/impressao.js";
import { registrarPdv } from "./rotas/pdv.js";
import { registrarCaixa } from "./rotas/caixa.js";
import { registrarCheckout, type OpcoesCheckout } from "./rotas/checkout.js";
import { registrarReceber } from "./rotas/receber.js";
import { geocodificadorPadrao } from "./servicos/geo.js";
import { registrarLoja } from "./rotas/loja.js";
import { registrarVeiculos } from "./rotas/veiculos.js";
import { registrarEnvios } from "./rotas/envios.js";
import { registrarMontador } from "./rotas/montador.js";
import { registrarPainel, type OpcoesPainel } from "./rotas/painel.js";
import { registrarConta } from "./rotas/conta.js";
import { criarCakto } from "./rotas/checkout.js";
import { criarCobrancaSmartPos, empresaDoDonoPorEmail, type OpcoesSmartPosCakto } from "./servicos/smartposCobranca.js";
import { registrarIaBase, type BuscarLink } from "./rotas/iaBase.js";
import { registrarBoletos } from "./rotas/boletos.js";
import { registrarRemessa } from "./rotas/remessa.js";
import { registrarPagFor } from "./rotas/pagfor.js";
import { registrarConciliacao } from "./rotas/conciliacao.js";
import { exigirPorte, medidores } from "./servicos/uso.js";
export type { Guarda, PerifericosLocais, Sessao } from "./contexto.js";

export interface RotaRegistrada {
  metodo: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  caminho: string;
  guarda: Guarda;
}

/** Como o login acha a pessoa e confere a senha. A nuvem usa o índice de login; o instalado, a cópia local. */
export interface ProvedorLogin {
  buscar(email: string): Promise<{ tenant_id: string; usuario_id: string; nome: string }[]>;
  conferir(d: { tenantId: string; usuarioId: string; email: string; senha: string; hashGuardado: string | null }): Promise<boolean>;
}

export interface ArquivoApp {
  versao: string;
  url: string;
  sha256: string | null;
}
export interface AppAndroid {
  web: ArquivoApp | null;
  apk: ArquivoApp | null;
  /** Pacote de telas mais velho que ainda pode sincronizar (abaixo disso o app pede para atualizar). */
  web_minima: string | null;
}

export interface OpcoesApp {
  /** Cobrança da Smart POS na Cakto (spec 81 itens 18 a 23): produto e oferta de R$ 45/mês. Sem isso, não cobra. */
  smartposCakto?: OpcoesSmartPosCakto;
  /** Painel interno dos sócios (spec 80). */
  painel?: OpcoesPainel | null;
  /** Testes: troca a busca de link da base de conhecimento da IA (sem rede). */
  buscarLink?: BuscarLink;
  /** Padrão: login da nuvem (índice de login + senha_hash). */
  login?: ProvedorLogin;
  /** No instalado: envia bytes à impressora (rede, depois USB/serial pelo app). */
  imprimir?: (impressora: { tipo: string; endereco: string }, dados: Uint8Array) => Promise<void>;
  /** Balança e listas do Windows (servidor local). */
  perifericos?: PerifericosLocais;
  /** No instalado: o terminal deste computador (as vendas e o caixa do dia ficam nele). */
  terminalLocal?: () => string | null;
  /** Chamado depois de toda gravação bem-sucedida (o instalado usa para sincronizar logo). */
  aoGravar?: () => void;
  /** Emissão de notas (chave de cifra dos segredos fiscais). Sem ela, as rotas fiscais respondem 503. */
  fiscal?: OpcoesFiscal;
  /** Contratos e assinatura (spec 92): selo da plataforma e o gancho do código nos testes. */
  contratos?: Omit<OpcoesContratos, "urlPublica" | "chaveFiscal">;
  /** Diploma digital: certificado da IES nos testes (em produção vem da configuração fiscal). */
  diploma?: { certificadoIes?: import("@caixai/assinatura").CertificadoSelo | null };
  /** SNGPC (ANVISA): endereço e fetch injetáveis (testes). */
  sngpc?: OpcoesSngpc;
  /** Liga a cobrança (produção): sem assinatura o sistema trava; no teste da Cakto, sem IA e sem nota. */
  cobranca?: boolean;
  /** E-mail automático ao cliente (só quem tem e-mail no cadastro). */
  correio?: import("./servicos/email.js").Correio | null;
  /** Consulta o CNPJ na Receita no cadastro (produção: BrasilAPI). Sem ela, só os dígitos. */
  consultarCnpj?: ConsultaCnpj | null;
  /** Ficha do CNPJ no cadastro de cliente (padrão: dados abertos da Receita). */
  buscarFichaCnpj?: BuscaFichaCnpj;
  /** Combo de planejamento do Sócio (modelo forte para pedido difícil e foto). */
  planejador?: import("./servicos/planejador.js").OpcoesPlanejador;
  /** Teste grátis sem cartão (spec 89): segredo do HMAC das travas e, nos testes, quem recebe o código. */
  testeGratis?: { segredo: string; aoEnviarCodigo?: (email: string, codigo: string) => void };
  /** Só no caixa instalado: emite NFC-e em contingência (sem internet) com o kit guardado no computador. */
  contingencia?: OpcoesContingencia;
  /** Modelo de IA (Hermes dos produtos na nuvem). Sem ele, /v1/ia/perguntar responde 503. */
  ia?: ModeloIa;
  /** Servidor exclusivo (spec 74): cria a máquina do cliente na Contabo depois da compra. Sem isto, a compra só é registrada. */
  exclusivo?: import("./servicos/exclusivo.js").OpcoesExclusivo | null;
  /** Segredo do webhook da Cakto (assinatura do Gesthor). */
  caktoSegredo?: string;
  /** Checkout transparente: credenciais da API pública da Cakto (conta que vende o Gesthor). */
  checkout?: OpcoesCheckout;
  /** Mercado Pago com a conta do cliente (sem isto: modo simulado). */
  pagamentos?: OpcoesPagamentos;
  /** Banco do lojista pela API NeXT (spec 72). */
  banco?: OpcoesBanco | null;
  /** Conexão DIRETA com a API do banco (spec 95), segunda opção ao lado da NeXT; só precisa da chave do cofre. */
  bancoDireto?: OpcoesDireto | null;
  /** Voz (spec 89 §9): a ponte ao vivo está ligada (main.ts) e onde fica o Whisper do plano B (gravação inteira). */
  voz?: { aoVivo?: boolean; stt?: { url: string; chave: string; fetch?: typeof fetch } | null };
  /** TEF com pinpad (spec 88 §2): motores extras (o app instalado injeta DLL e troca de arquivos) e tempo do simulador. */
  tef?: Pick<OpcoesTef, "fabricas" | "passoSimuladorMs" | "tempoPerguntaMs">;
  /** iFood (spec 88 §4): cliente do app centralizado da Rangel Tech, ou o simulador. Sem isto, as rotas do iFood respondem 503. */
  ifood?: import("./servicos/ifood.js").ClienteIfood | null;
  /** Gerador de horário escolar (spec 91 §4): serviço apartado `apps/horario`. */
  horario?: import("./rotas/escolaHorario.js").OpcoesHorario | null;
  /** Smart POS de várias adquirentes pela ConnectTEF (chave de parceiro da Rangel Tech). */
  connecttef?: OpcoesConnectTef | null;
  /** App Shape dos alunos da academia (spec 76 §3): o Gesthor cria a conta e libera o plano até a mensalidade paga. */
  shape?: OpcoesShape | null;
  /** WhatsApp/Instagram pelo gateway de canais da casa (sem isto: só o teste do atendimento). */
  canais?: OpcoesCanais;
  /** Links dos instaladores do app desktop (publicados pelo CI). */
  downloads?: { versao?: string | undefined; windows?: string | undefined; mac?: string | undefined; linux?: string | undefined; sha256?: { windows?: string | null | undefined; mac?: string | null | undefined; linux?: string | null | undefined } | undefined; android?: AppAndroid | undefined };
  /** IA por empresa no 9Router multi-tenant (spec 67 §22.5); tem preferência sobre `ia`. A chave cifra a chave de consumo. */
  roteador?: OpcoesRoteador & { chaveCofre: Uint8Array };
  /** Agente de IA (harness no contêiner caixai-agente, spec 86 §8): assume o que o laço rápido não resolve. */
  agente?: import("./servicos/agente.js").OpcoesAgente | null;
  /** Cadastro de empresa nova (só na nuvem; o instalado entra com uma conta existente). */
  permiteCadastro: boolean;
  /** Taxa de entrega por distância: acha o endereço (padrão: OpenStreetMap + BrasilAPI). */
  geo?: import("./servicos/geo.js").Geocodificador;
  duracaoSessaoMs?: number;
  duracaoTerminalMs?: number;
  /** Loja online (spec 67 §29): base dos endereços e Pix simulado (só testes: loja sem Mercado Pago "recebe" de mentira). */
  lojaOnline?: { base?: string; url?: string; pixSimulado?: boolean };
}

const SETE_DIAS = 7 * 24 * 60 * 60 * 1000;
const NOVENTA_DIAS = 90 * 24 * 60 * 60 * 1000;
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Id do caminho: inválido vira 404 (e nunca chega ao banco como uuid malformado). */
function idDaRota(c: Context<Env>, nome = "id"): string {
  const id = c.req.param(nome);
  if (!id || !RE_UUID.test(id)) throw naoEncontrado();
  return id;
}

export function criarApp(a: Armazem, o: OpcoesApp) {
  const app = new Hono<Env>();
  const rotas: RotaRegistrada[] = [];
  const duracao = o.duracaoSessaoMs ?? SETE_DIAS;
  app.onError(tratarErro);
  // App Android do Gesthor (spec 97 §4): a tela roda em https://localhost (Capacitor) e o motor chama a nuvem.
  // CORS só para as origens do app; a autenticação é por token no cabeçalho (sem cookie), então não abre nada a sites.
  // gravação pela IA (marca interna do processo) fica marcada na auditoria (spec 86 §8.3)
  app.use(async (c, next) => (c.req.header(CABECALHO_IA) === MARCA_IA ? rodarComoIa(() => next()) : next()));
  const ORIGENS_APP = new Set(["https://localhost", "capacitor://localhost", "http://localhost"]);
  app.use(async (c, next) => {
    const origem = c.req.header("origin");
    if (!origem || !ORIGENS_APP.has(origem)) return next();
    const cab = { "access-control-allow-origin": origem, "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS", "access-control-allow-headers": c.req.header("access-control-request-headers") ?? "authorization,content-type", "access-control-max-age": "600", vary: "origin" };
    if (c.req.method === "OPTIONS") return c.body(null, 204, cab);
    await next();
    for (const [k, v] of Object.entries(cab)) c.res.headers.set(k, v);
  });
  if (o.aoGravar) {
    const aviso = o.aoGravar;
    app.use(async (c, next) => {
      await next();
      if (c.req.method !== "GET" && c.res.status < 400) aviso();
    });
  }

  // tentativas de login e PIN: trava 5 min depois de muitos erros (por e-mail ou usuário)
  const tentativas = new Map<string, { erros: number; ate: number }>();
  const conferirTrava = (chave: string, max: number) => {
    const t = tentativas.get(chave);
    if (t && t.ate > a.agora()) throw new ErroApi(429, "muitas_tentativas", "Muitas tentativas. Espere 5 minutos.");
    if (t && t.ate <= a.agora() && t.erros >= max) tentativas.delete(chave);
  };
  const registrarErro = (chave: string, max: number) => {
    const t = tentativas.get(chave) ?? { erros: 0, ate: 0 };
    t.erros++;
    if (t.erros >= max) t.ate = a.agora() + 5 * 60 * 1000;
    tentativas.set(chave, t);
  };

  const loginPadrao: ProvedorLogin = {
    buscar: (email) =>
      a.semTenant((tx) =>
        tx
          .selectFrom("login_indice as li")
          .innerJoin("tenant as t", "t.id", "li.tenant_id")
          .select(["li.tenant_id", "li.usuario_id", "t.nome"])
          .where("li.email", "=", email)
          .where("t.ativo", "=", 1)
          .execute(),
      ),
    conferir: (d) => conferirSenha(d.senha, d.hashGuardado),
  };
  const provedorLogin = o.login ?? loginPadrao;
  /** A senha confere numa empresa encerrada? (só para dar a mensagem certa no login) */
  async function contaEncerradaComSenha(email: string, senha: string): Promise<boolean> {
    const ixs = await a.semTenant((tx) => tx.selectFrom("login_indice as li").innerJoin("tenant as t", "t.id", "li.tenant_id").select(["li.tenant_id", "li.usuario_id"]).where("li.email", "=", email).where("t.ativo", "=", 0).where("t.encerrada_em", "is not", null).execute());
    for (const ix of ixs) {
      const u = await a.emTenant(ix.tenant_id, (tx) => tx.selectFrom("usuario").select("senha_hash").where("tenant_id", "=", ix.tenant_id).where("id", "=", ix.usuario_id).executeTakeFirst());
      if (u && (await conferirSenha(senha, u.senha_hash))) return true;
    }
    return false;
  }

  async function autenticar(c: Context<Env>): Promise<Sessao> {
    const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const tenantId = tenantDoToken(token);
    if (!tenantId) throw new ErroApi(401, "nao_autenticado", "Entre novamente.");
    const sessao = await a.emTenant(tenantId, async (tx) => {
      const s = await tx
        .selectFrom("sessao")
        .select(["id", "usuario_id", "expira_em", "revogada_em", "terminal_id"])
        .where("tenant_id", "=", tenantId)
        .where("token_hash", "=", hashToken(token))
        .executeTakeFirst();
      if (!s || s.revogada_em !== null || s.expira_em <= a.agora()) return null;
      const acesso = await carregarAcesso(tx, tenantId, s.usuario_id);
      if (!acesso || !acesso.ativo) return null;
      if (s.terminal_id) {
        const t = await tx.selectFrom("terminal").select("ativo").where("tenant_id", "=", tenantId).where("id", "=", s.terminal_id).executeTakeFirst();
        if (!t || t.ativo !== 1) return null;
      }
      return { tenantId, usuarioId: s.usuario_id, sessaoId: s.id, terminalId: s.terminal_id, acesso };
    });
    if (!sessao) throw new ErroApi(401, "nao_autenticado", "Sua sessão terminou. Entre novamente.");
    return sessao;
  }

  const cobranca = criarControleAssinatura(a, o.cobranca === true);
  /** Abertas mesmo com a assinatura travada: quem sou eu, sair, licença do caixa, downloads, sincronização e a nota de contingência já emitida. */
  const SEM_TRAVA = new Set(["/v1/eu", "/v1/onboarding", "/v1/assinatura/teste-cartao", "/v1/termos/aceite", "/v1/conta/pedir-exclusao", "/v1/sessoes/atual", "/v1/licenca", "/v1/downloads", "/v1/sync/linhas", "/v1/sync/mudancas", "/v1/fiscal/contingencia/transmitir"]);

  /** Sem assinatura (ou vencida): nem entra. Devolve o motivo e o checkout para a tela mostrar. */
  async function exigirLiberado(tenantId: string) {
    if (!cobranca.ligado) return;
    const b = bloqueio(await cobranca.situacao(tenantId));
    if (b) throw new ErroApi(403, "assinatura_necessaria", b.mensagem, b);
  }

  function rota(metodo: RotaRegistrada["metodo"], caminho: string, guarda: Guarda, fn: (c: Context<Env>) => Promise<Response>) {
    rotas.push({ metodo, caminho, guarda });
    app.on(metodo, caminho, async (c) => {
      if (!("publica" in guarda)) {
        const s = await autenticar(c);
        if (!SEM_TRAVA.has(caminho)) await exigirLiberado(s.tenantId);
        if ("tela" in guarda) exigirTela(s.acesso, guarda.tela);
        if ("telas" in guarda) {
          const tem = guarda.telas.find((t) => {
            try {
              exigirTela(s.acesso, t);
              return true;
            } catch {
              return false;
            }
          });
          if (!tem) exigirTela(s.acesso, guarda.telas[0]!);
        }
        c.set("sessao", s);
      }
      return fn(c);
    });
  }

  const corpo = async <T extends z.ZodType>(c: Context<Env>, esquema: T): Promise<z.infer<T>> => {
    let bruto: unknown;
    try {
      bruto = await c.req.json();
    } catch {
      throw new ErroApi(400, "json_invalido", "Corpo da requisição inválido.");
    }
    return esquema.parse(bruto);
  };

  async function abrirSessao(tenantId: string, usuarioId: string, terminalId: string | null, validade = duracao, aparelho: string | null = null) {
    const { token, hash } = gerarToken(tenantId);
    await a.emTenant(tenantId, (tx) =>
      tx
        .insertInto("sessao")
        .values({ id: uuidv7(), tenant_id: tenantId, usuario_id: usuarioId, token_hash: hash, terminal_id: terminalId, criado_em: a.agora(), expira_em: a.agora() + validade, revogada_em: null, aparelho })
        .execute(),
    );
    return token;
  }

  /**
   * Entrou com e-mail e senha num aparelho que essa pessoa não usou nos últimos 90 dias: avisa por e-mail (spec 99 §2,
   * sessão roubada). Primeira entrada da conta não avisa. Falha no envio não atrapalha o login.
   */
  async function avisarAparelhoNovo(tenantId: string, usuarioId: string, aparelho: string) {
    if (!o.correio) return;
    const r = await a.emTenant(tenantId, async (tx) => {
      const antes = await tx.selectFrom("sessao").select(["aparelho"]).where("tenant_id", "=", tenantId).where("usuario_id", "=", usuarioId).where("terminal_id", "is", null).where("criado_em", ">", a.agora() - 90 * 86_400_000).execute();
      const u = await tx.selectFrom("usuario").select(["nome", "email"]).where("tenant_id", "=", tenantId).where("id", "=", usuarioId).executeTakeFirst();
      return { antes, u };
    });
    // a sessão que acabou de abrir já está na lista: só ela com esse aparelho = aparelho novo
    if (r.antes.length <= 1 || r.antes.filter((x) => x.aparelho === aparelho).length > 1 || !r.u?.email) return;
    const quando = new Date(a.agora()).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
    await o.correio
      .enviar({
        para: r.u.email, loja: "Gesthor", assunto: "Novo acesso à sua conta do Gesthor", titulo: "Entraram na sua conta por um aparelho novo",
        linhas: [`Olá, ${r.u.nome.split(" ")[0]}.`, `Aparelho: ${aparelho}`, `Quando: ${quando}`, "Se foi você, pode ignorar.", "Se não foi: entre no Gesthor, abra Meus aparelhos e toque em \"Sair de todos os aparelhos\". Depois troque a sua senha."],
      })
      .catch(() => undefined);
  }

  // ---------------- saúde ----------------
  rota("GET", "/v1/saude", { publica: true }, async (c) => c.json({ ok: true, dialeto: a.dialeto, no: a.no }));

  /** Central de aparelhos e downloads: links dos instaladores publicados (CAIXAI_DOWNLOAD_WINDOWS/MAC/LINUX e a versão). */
  // App Android (spec 97 §4.7): versão mais nova das telas (pacote para o OTA) e do APK. Pública: o app pergunta antes
  // de qualquer login; o pacote é conferido pelo sha256 antes de trocar.
  rota("GET", "/v1/app/android", { publica: true }, async (c) => c.json(o.downloads?.android ?? { web: null, apk: null, web_minima: null }));

  rota("GET", "/v1/downloads", { autenticado: true }, async (c) => {
    const d = o.downloads ?? {};
    // sha256: o botão "Atualizar sistema" do caixa instalado confere o instalador baixado antes de abrir (spec 67 §27.2)
    const h = d.sha256 ?? {};
    return c.json({ versao: d.versao ?? null, windows: d.windows ?? null, mac: d.mac ?? null, linux: d.linux ?? null, sha256: { windows: h.windows ?? null, mac: h.mac ?? null, linux: h.linux ?? null } });
  });

  /**
   * Central de Ajuda: o tipo de negócio pelo que a empresa USA (o dono tem todas as telas, então a tela não diz nada).
   * A primeira tabela característica com dado decide; sem nenhuma, comércio (supermercado).
   */
  rota("GET", "/v1/ajuda/perfil", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const ordem = [
      ["os_campo", "fibra"], ["veiculo", "veiculos"], ["consulta", "clinica"], ["catraca", "academia"], ["mesa", "food"],
      ["produto_farmacia", "farmacia"], ["agenda_profissional", "salao"], ["ordem_servico", "oficina"], ["meta_vendedor", "distribuidora"],
    ] as const;
    const ramo = await a.emTenant(s.tenantId, async (tx) => {
      for (const [tabela, r] of ordem) {
        const tem = await tx.selectFrom(tabela).select("id").where("tenant_id", "=", s.tenantId).limit(1).executeTakeFirst();
        if (tem) return r;
      }
      return "supermercado";
    });
    return c.json({ ramo });
  });

  // ---------------- convite do e-mail pós-pagamento (spec 67 §27.6: primeiro paga, depois cadastra) ----------------
  const chaveConvite = o.pagamentos?.chave ?? o.canais?.chave ?? randomBytes(32);
  const urlPublica = (o.pagamentos?.urlPublica ?? o.canais?.urlPublica ?? "").replace(/\/$/, "");
  function criarConvite(email: string, nome: string | null): string {
    const corpoTk = Buffer.from(JSON.stringify({ e: email, n: nome, x: a.agora() + 30 * 86_400_000 })).toString("base64url");
    return `${corpoTk}.${createHmac("sha256", chaveConvite).update(`convite:${corpoTk}`).digest("base64url")}`;
  }
  function lerConvite(tk: string): { email: string; nome: string | null } | null {
    const [corpoTk, sig] = tk.split(".");
    if (!corpoTk || !sig) return null;
    const esperado = createHmac("sha256", chaveConvite).update(`convite:${corpoTk}`).digest();
    const dado = Buffer.from(sig, "base64url");
    if (dado.length !== esperado.length || !timingSafeEqual(dado, esperado)) return null;
    const x = JSON.parse(Buffer.from(corpoTk, "base64url").toString()) as { e: string; n: string | null; x: number };
    return x.x > a.agora() ? { email: x.e, nome: x.n } : null;
  }
  rota("GET", "/v1/convite", { publica: true }, async (c) => {
    const cv = lerConvite(c.req.query("c") ?? "");
    if (!cv) throw new ErroApi(404, "convite_invalido", "O link de cadastro venceu ou não é válido.");
    const jaTem = !!(await a.semTenant((tx) => tx.selectFrom("login_indice").select("id").where("email", "=", cv.email).executeTakeFirst()));
    return c.json({ email: cv.email, nome: cv.nome, ja_tem_conta: jaTem, termos_versao: TERMOS_VERSAO });
  });
  const linkConvite = (email: string, nome: string | null) => (urlPublica ? `${urlPublica}/#/criar-empresa?c=${criarConvite(email, nome)}` : null);

  // ---------------- empresa e sessão ----------------
  rota("POST", "/v1/empresas", { publica: true }, async (c) => {
    if (!o.permiteCadastro) throw new ErroApi(403, "cadastro_fechado", "Cadastre a empresa pelo site e entre com a sua conta.");
    const e = await corpo(c, EntradaCadastro);
    // veio pelo link do e-mail de boas-vindas: o e-mail é o de quem pagou
    if (e.convite) {
      const cv = lerConvite(e.convite);
      if (!cv) throw new ErroApi(422, "convite_invalido", "O link de cadastro venceu ou não é válido. Peça um novo ao suporte.");
      if (cv.email !== e.email.trim().toLowerCase()) throw new ErroApi(422, "convite_outro_email", "Use o mesmo e-mail da compra para criar a conta.");
    }
    // CPF/CNPJ: identidade da empresa (um documento, uma empresa; o teste é um só por documento)
    let documentoConferido: string | null = null;
    if (e.documento || cobranca.ligado) {
      if (!e.documento) throw new ErroApi(422, "documento_obrigatorio", "Informe o CPF ou o CNPJ da empresa.");
      documentoConferido = await conferirDocumento(e.documento, o.consultarCnpj === undefined ? null : o.consultarCnpj);
      const ja = await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("documento", "=", documentoConferido).executeTakeFirst());
      if (ja) throw new ErroApi(409, "documento_em_uso", "Já existe uma conta com este CPF/CNPJ. Entre com ela (ou recupere o acesso com o dono).");
    }
    // termos de uso e privacidade: aceite obrigatório (com a cobrança ligada, o cadastro de verdade)
    if (cobranca.ligado && e.aceite_termos !== true) throw new ErroApi(422, "aceite_termos", "Para criar a conta, aceite os termos de uso e a política de privacidade.");
    const r = await criarEmpresa(a, { ...e, documentoConferido });
    if (e.aceite_termos) {
      const ip = (c.req.header("x-forwarded-for") ?? "").split(",")[0]!.trim() || null;
      await a.emTenant(r.tenantId, async (tx) => {
        for (const documento of ["termos_de_uso", "politica_de_privacidade"])
          await tx.insertInto("termos_aceite").values({ id: uuidv7(), tenant_id: r.tenantId, usuario_id: r.usuarioId, email: e.email.trim().toLowerCase(), documento, versao: TERMOS_VERSAO, ip, momento: a.agora() }).execute();
      });
    }
    // quem já assinou na Cakto com este e-mail entra com o plano ativo
    await assinaturas.aplicar(e.email.trim().toLowerCase());
    const token = await abrirSessao(r.tenantId, r.usuarioId, null, duracao, aparelhoDe(c.req.header("user-agent"), c.req.header("x-gesthor-app")));
    return c.json({ ...r, token }, 201);
  });

  // ---------------- teste grátis de 3 dias sem cartão (spec 89 §2) ----------------
  const segredoTrava = o.testeGratis?.segredo ?? "caixai-trava-desenvolvimento";
  const hashTrava = (tipo: string, valor: string) => createHmac("sha256", segredoTrava).update(`${tipo}:${valor}`).digest("hex");
  const pedidosPorIp = new Map<string, number[]>();
  const EntradaCodigoTeste = z.object({
    email: z.email("E-mail inválido."),
    telefone: z.string().trim().min(10, "Informe o WhatsApp com DDD.").max(20),
    documento: z.string().trim().min(11, "Informe o CPF ou o CNPJ.").max(20),
    aparelho: z.string().trim().max(80).optional(),
  });
  /** Confere as travas antes de qualquer coisa: um teste por documento, e-mail, telefone e aparelho, para sempre. */
  async function conferirTravasTeste(e: { email: string; telefone: string; documento: string; aparelho?: string | undefined }) {
    if (emailDescartavel(e.email)) throw new ErroApi(422, "email_descartavel", "Use um e-mail de verdade (e-mail temporário não vale para o teste).");
    const documento = await conferirDocumento(e.documento, o.consultarCnpj === undefined ? null : o.consultarCnpj);
    const travas: [string, string][] = [["documento", documento], ["email", emailCanonico(e.email)], ["telefone", telefoneCanonico(e.telefone)], ...(e.aparelho ? [["aparelho", e.aparelho] as [string, string]] : [])];
    const hashes = travas.map(([tipo, v]) => ({ tipo, hash: hashTrava(tipo, v) }));
    const usado = await a.semTenant(async (tx) => {
      for (const h of hashes) if (await tx.selectFrom("teste_gratis_trava").select("id").where("tipo", "=", h.tipo).where("hash", "=", h.hash).executeTakeFirst()) return true;
      return !!(await tx.selectFrom("tenant").select("id").where("documento", "=", documento).executeTakeFirst());
    });
    if (usado) throw new ErroApi(409, "teste_ja_usado", "Você já usou o teste grátis. Para continuar, é só escolher um plano.");
    return { documento, hashes };
  }
  /** "É esta empresa?" do onboarding: dados públicos do CNPJ na Receita e o ramo sugerido pela atividade. */
  const consultasPorIp = new Map<string, number[]>();
  rota("GET", "/v1/teste-gratis/cnpj/:cnpj", { publica: true }, async (c) => {
    const ip = (c.req.header("x-forwarded-for") ?? "").split(",")[0]!.trim() || "local";
    const agora = a.agora();
    const doIp = (consultasPorIp.get(ip) ?? []).filter((t) => agora - t < 3_600_000);
    if (doIp.length >= 30) throw new ErroApi(429, "muitas_consultas", "Muitas consultas seguidas. Tente em alguns minutos.");
    consultasPorIp.set(ip, [...doIp, agora]);
    const d = (c.req.param("cnpj") ?? "").replace(/\D/g, "");
    if (d.length !== 14) throw new ErroApi(422, "documento_invalido", "Informe um CNPJ válido.");
    await conferirDocumento(d, null);
    const r = o.consultarCnpj ? await o.consultarCnpj(d) : null;
    if (r === "nao_encontrado") throw new ErroApi(422, "cnpj_inexistente", "Este CNPJ não existe na Receita Federal.");
    if (!r) return c.json({ cnpj: d, razao: null, fantasia: null, cnae: null, cidade: null, uf: null, situacao: null, ramo_sugerido: null });
    return c.json({ cnpj: d, razao: r.razao, fantasia: r.fantasia || null, cnae: r.cnae || null, cidade: r.cidade || null, uf: r.uf || null, situacao: r.situacao, ramo_sugerido: ramoDoCnae(r.cnae) });
  });
  rota("POST", "/v1/teste-gratis/codigo", { publica: true }, async (c) => {
    if (!o.permiteCadastro) throw new ErroApi(403, "cadastro_fechado", "O teste grátis não está aberto.");
    const e = await corpo(c, EntradaCodigoTeste);
    const ip = (c.req.header("x-forwarded-for") ?? "").split(",")[0]!.trim() || "local";
    const agora = a.agora();
    const doIp = (pedidosPorIp.get(ip) ?? []).filter((t) => agora - t < 86_400_000);
    if (doIp.length >= 6) throw new ErroApi(429, "muitos_pedidos", "Muitos pedidos de teste por esta conexão hoje. Tente amanhã ou fale com o suporte.");
    pedidosPorIp.set(ip, [...doIp, agora]);
    await conferirTravasTeste(e);
    const codigo = String(randomBytes(4).readUInt32BE(0) % 1_000_000).padStart(6, "0");
    const destino = hashTrava("codigo", emailCanonico(e.email));
    await a.semTenant((tx) => tx.insertInto("codigo_verificacao").values({ id: uuidv7(), destino, codigo_hash: hashTrava("valor", codigo), expira_em: agora + 10 * 60_000, tentativas: 0, usado_em: null, criado_em: agora }).execute());
    o.testeGratis?.aoEnviarCodigo?.(e.email, codigo);
    if (o.correio) await o.correio.enviar({ para: e.email, assunto: `Seu código: ${codigo}`, loja: "Gesthor", titulo: "Seu código para começar o teste grátis", linhas: [`Código: ${codigo}`, "Ele vale por 10 minutos.", "Se não foi você, ignore este e-mail."] });
    const [u, d] = e.email.split("@");
    return c.json({ enviado: "email", destino: `${(u ?? "").slice(0, 2)}***@${d ?? ""}` });
  });
  rota("POST", "/v1/teste-gratis", { publica: true }, async (c) => {
    if (!o.permiteCadastro) throw new ErroApi(403, "cadastro_fechado", "O teste grátis não está aberto.");
    const e = await corpo(c, EntradaCadastro.extend({ telefone: z.string().trim().min(10).max(20), documento: z.string().trim().min(11).max(20), codigo: z.string().regex(/^\d{6}$/, "Código de 6 números."), aparelho: z.string().trim().max(80).optional() }));
    if (e.aceite_termos !== true) throw new ErroApi(422, "aceite_termos", "Para começar o teste, aceite os termos de uso e a política de privacidade.");
    const agora = a.agora();
    const destino = hashTrava("codigo", emailCanonico(e.email));
    const cod = await a.semTenant((tx) => tx.selectFrom("codigo_verificacao").selectAll().where("destino", "=", destino).where("usado_em", "is", null).orderBy("criado_em", "desc").executeTakeFirst());
    if (!cod || cod.expira_em < agora || cod.tentativas >= 5) throw new ErroApi(422, "codigo_vencido", "O código venceu. Peça um novo.");
    if (cod.codigo_hash !== hashTrava("valor", e.codigo)) {
      await a.semTenant((tx) => tx.updateTable("codigo_verificacao").set({ tentativas: cod.tentativas + 1 }).where("id", "=", cod.id).execute());
      throw new ErroApi(422, "codigo_errado", "Código errado. Confira no seu e-mail.");
    }
    const { documento, hashes } = await conferirTravasTeste({ email: e.email, telefone: e.telefone, documento: e.documento, aparelho: e.aparelho });
    const r = await criarEmpresa(a, { ...e, documentoConferido: documento });
    const email = e.email.trim().toLowerCase();
    await a.semTenant(async (tx) => {
      await tx.updateTable("codigo_verificacao").set({ usado_em: agora }).where("id", "=", cod.id).execute();
      // teste SÓ com cartão (decisão do Lucas, 09/12): a conta nasce travada; o teste de 3 dias começa quando a Cakto
      // confirmar o cartão (webhook subscription_created). Não existe liberação sem cartão.
      await tx.updateTable("tenant").set({ plano: "essencial" }).where("id", "=", r.tenantId).execute();
      for (const h of hashes) await tx.insertInto("teste_gratis_trava").values({ id: uuidv7(), tipo: h.tipo, hash: h.hash, tenant_id: r.tenantId, criado_em: agora }).execute();
    });
    const ip = (c.req.header("x-forwarded-for") ?? "").split(",")[0]!.trim() || null;
    await a.emTenant(r.tenantId, async (tx) => {
      for (const doc of ["termos_de_uso", "politica_de_privacidade", "teste_gratis"])
        await tx.insertInto("termos_aceite").values({ id: uuidv7(), tenant_id: r.tenantId, usuario_id: r.usuarioId, email, documento: doc, versao: TERMOS_VERSAO, ip, momento: agora }).execute();
    });
    cobranca.esquecer(r.tenantId);
    const token = await abrirSessao(r.tenantId, r.usuarioId, null, duracao, aparelhoDe(c.req.header("user-agent"), c.req.header("x-gesthor-app")));
    return c.json({ ...r, token, precisa_cartao: true }, 201);
  });

  // ---------------- onboarding (spec 89 §3): ramo e respostas montam o menu ----------------
  rota("GET", "/v1/onboarding", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const t = await a.semTenant((tx) => tx.selectFrom("tenant").select(["ramo", "perfil_negocio", "respostas_onboarding", "onboarding_concluido_em", "documento"]).where("id", "=", s.tenantId).executeTakeFirst());
    return c.json({
      ramo: t?.ramo ?? null,
      perfil: t?.perfil_negocio ?? (t?.documento && t.documento.replace(/\D/g, "").length === 14 ? "empresa" : t?.documento ? "pessoa" : null),
      ...(() => {
        const r = (t?.respostas_onboarding ? JSON.parse(t.respostas_onboarding) : {}) as Record<string, unknown>;
        const { modulos, ...resto } = r;
        const respostas = Object.fromEntries(Object.entries(resto).filter(([, v]) => typeof v === "boolean"));
        return { respostas, modulos: (modulos as Record<string, string> | undefined) ?? null };
      })(),
      concluido_em: t?.onboarding_concluido_em ?? null,
    });
  });
  rota("PUT", "/v1/onboarding", { tela: "empresa_lojas" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ ramo: z.enum(RAMOS_ONBOARDING), perfil: z.enum(["pessoa", "empresa"]), respostas: z.record(z.string().max(40), z.boolean()).default({}), modulos: z.record(z.string().max(40), z.enum(USOS_MODULO)).optional(), telas_ocultas: z.array(z.enum(TODAS_TELAS as [Tela, ...Tela[]])).max(100).optional(), concluir: z.boolean().default(true) }));
    // spec 94 §6: os módulos "agora não" saem do menu (o acesso pelo perfil continua)
    const ocultas = e.telas_ocultas ?? (e.modulos ? (() => { const v = new Set(aplicarModulos(telasVisiveisDoOnboarding(e.ramo, e.respostas, e.perfil), e.ramo, e.modulos)); return TODAS_TELAS.filter((t) => !v.has(t)); })() : telasOcultasDoOnboarding(e.ramo, e.respostas, e.perfil));
    // o lembrete do dia seguinte (spec 94 §6.3) é marcado uma vez só: mexer nos módulos não o reenvia
    const antigo = await a.semTenant((tx) => tx.selectFrom("tenant").select("respostas_onboarding").where("id", "=", s.tenantId).executeTakeFirst());
    const lembrete = antigo?.respostas_onboarding ? (JSON.parse(antigo.respostas_onboarding) as { lembrete_montagem_em?: number }).lembrete_montagem_em : undefined;
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("tenant").set({ ramo: e.ramo, perfil_negocio: e.perfil, respostas_onboarding: JSON.stringify({ ...e.respostas, ...(e.modulos ? { modulos: e.modulos } : {}), ...(lembrete ? { lembrete_montagem_em: lembrete } : {}) }), telas_ocultas: JSON.stringify(ocultas), ...(e.concluir ? { onboarding_concluido_em: a.agora() } : {}) }).where("id", "=", s.tenantId).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "empresa_lojas", acao: "onboarding", entidade: "tenant", entidadeId: s.tenantId, depois: { ramo: e.ramo, perfil: e.perfil, respostas: e.respostas } });
    });
    return c.json({ ok: true, telas_ocultas: ocultas, passos: primeirosPassosDoRamo(e.ramo, e.respostas) });
  });

  rota("POST", "/v1/sessoes", { publica: true }, async (c) => {
    const e = await corpo(
      c,
      z.object({ email: z.email().transform((x) => x.toLowerCase()), senha: z.string(), tenant_id: z.uuid().optional() }),
    );
    conferirTrava(`email:${e.email}`, 10);
    const indices = await provedorLogin.buscar(e.email);
    const candidatos = e.tenant_id ? indices.filter((i) => i.tenant_id === e.tenant_id) : indices;
    if (candidatos.length > 1) {
      throw new ErroApi(409, "escolher_empresa", "Este e-mail está em mais de uma empresa. Escolha qual.", candidatos.map((i) => ({ id: i.tenant_id, nome: i.nome })));
    }
    const alvo = candidatos[0];
    const usuario = alvo
      ? await a.emTenant(alvo.tenant_id, (tx) =>
          tx.selectFrom("usuario").select(["id", "senha_hash", "ativo"]).where("tenant_id", "=", alvo.tenant_id).where("id", "=", alvo.usuario_id).where("apagado_em", "is", null).executeTakeFirst(),
        )
      : undefined;
    const ok = alvo && usuario
      ? await provedorLogin.conferir({ tenantId: alvo.tenant_id, usuarioId: usuario.id, email: e.email, senha: e.senha, hashGuardado: usuario.senha_hash })
      : await conferirSenha(e.senha, null);
    if (!alvo || !usuario || !ok || usuario.ativo !== 1) {
      registrarErro(`email:${e.email}`, 10);
      // conta encerrada (spec 81 item 25): com a senha certa, diz o que aconteceu e como voltar
      if (!alvo && (await contaEncerradaComSenha(e.email, e.senha))) throw new ErroApi(403, "conta_encerrada", "Esta conta foi encerrada. Para reativar ou pedir a exclusão dos dados, fale com o suporte: comercial@rangeltech.net ou WhatsApp (62) 99967-1998.");
      throw new ErroApi(401, "credenciais", "E-mail ou senha não conferem.");
    }
    tentativas.delete(`email:${e.email}`);
    await exigirLiberado(alvo.tenant_id);
    const aparelho = aparelhoDe(c.req.header("user-agent"), c.req.header("x-gesthor-app"));
    const token = await abrirSessao(alvo.tenant_id, usuario.id, null, duracao, aparelho);
    void avisarAparelhoNovo(alvo.tenant_id, usuario.id, aparelho).catch(() => undefined);
    return c.json({ token, tenant_id: alvo.tenant_id, usuario_id: usuario.id }, 201);
  });

  // troca rápida de operador no caixa (funciona offline: o pin_hash sincroniza)
  rota("POST", "/v1/sessoes/pin", { publica: true }, async (c) => {
    const e = await corpo(c, z.object({ tenant_id: z.uuid(), usuario_id: z.uuid(), pin: z.string().regex(/^\d{4,8}$/, "PIN de 4 a 8 números.") }));
    const chave = `pin:${e.usuario_id}`;
    conferirTrava(chave, 5);
    const u = await a.emTenant(e.tenant_id, (tx) =>
      tx.selectFrom("usuario").select(["id", "pin_hash", "ativo"]).where("tenant_id", "=", e.tenant_id).where("id", "=", e.usuario_id).where("apagado_em", "is", null).executeTakeFirst(),
    );
    const ok = await conferirSenha(e.pin, u?.pin_hash ?? null);
    if (!u || !ok || u.ativo !== 1) {
      registrarErro(chave, 5);
      throw new ErroApi(401, "pin", "PIN não confere.");
    }
    tentativas.delete(chave);
    await exigirLiberado(e.tenant_id);
    const token = await abrirSessao(e.tenant_id, u.id, null, 12 * 60 * 60 * 1000, aparelhoDe(c.req.header("user-agent"), c.req.header("x-gesthor-app")));
    return c.json({ token, tenant_id: e.tenant_id, usuario_id: u.id }, 201);
  });

  rota("PUT", "/v1/eu/pin", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ pin: z.string().regex(/^\d{4,8}$/, "PIN de 4 a 8 números.") }));
    if (/^(\d)\1+$/.test(e.pin) || "0123456789".includes(e.pin) || "9876543210".includes(e.pin)) {
      throw new ErroApi(422, "pin_fraco", "Escolha um PIN menos óbvio (nada de 1111 ou 1234).");
    }
    const pinHash = await hashSenha(e.pin);
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx.updateTable("usuario").set({ pin_hash: pinHash, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", s.usuarioId).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, acao: "definir_pin", entidade: "usuario", entidadeId: s.usuarioId });
    });
    return c.body(null, 204);
  });

  rota("DELETE", "/v1/sessoes/atual", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    await a.emTenant(s.tenantId, (tx) => tx.updateTable("sessao").set({ revogada_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", s.sessaoId).execute());
    return c.body(null, 204);
  });

  // ---- Meus aparelhos (spec 99 §2): onde a conta está aberta, encerrar um ou todos. Computador do caixa fica em Aparelhos.
  rota("GET", "/v1/eu/sessoes", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const l = await a.emTenant(s.tenantId, (tx) =>
      tx.selectFrom("sessao").select(["id", "aparelho", "criado_em", "expira_em"]).where("tenant_id", "=", s.tenantId).where("usuario_id", "=", s.usuarioId).where("terminal_id", "is", null).where("revogada_em", "is", null).where("expira_em", ">", a.agora()).orderBy("criado_em", "desc").limit(50).execute(),
    );
    return c.json(l.map((x) => ({ id: x.id, aparelho: x.aparelho ?? "Aparelho sem nome", desde: x.criado_em, ate: x.expira_em, este: x.id === s.sessaoId })));
  });

  rota("DELETE", "/v1/eu/sessoes/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const n = await a.emTenant(s.tenantId, (tx) =>
      tx.updateTable("sessao").set({ revogada_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("usuario_id", "=", s.usuarioId).where("terminal_id", "is", null).where("id", "=", id).where("revogada_em", "is", null).executeTakeFirst(),
    );
    if (!Number(n.numUpdatedRows)) throw new ErroApi(404, "nao_encontrado", "Esse acesso já foi encerrado.");
    return c.body(null, 204);
  });

  rota("POST", "/v1/eu/sessoes/sair-de-todos", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ incluir_este: z.boolean().default(false) }));
    const n = await a.emTenant(s.tenantId, (tx) => {
      let q = tx.updateTable("sessao").set({ revogada_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("usuario_id", "=", s.usuarioId).where("terminal_id", "is", null).where("revogada_em", "is", null);
      if (!e.incluir_este) q = q.where("id", "!=", s.sessaoId);
      return q.executeTakeFirst();
    });
    return c.json({ encerradas: Number(n.numUpdatedRows) });
  });

  rota("GET", "/v1/eu", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const dados = await a.emTenant(s.tenantId, async (tx) => {
      const u = await tx.selectFrom("usuario").select(["id", "nome", "email", "dono"]).where("tenant_id", "=", s.tenantId).where("id", "=", s.usuarioId).executeTakeFirstOrThrow();
      const t0 = await tx.selectFrom("tenant").select(["id", "nome", "plano", "demonstracao", "telas_ocultas", "logo_id"]).where("id", "=", s.tenantId).executeTakeFirst();
      const t = t0 ? { id: t0.id, nome: t0.nome, plano: t0.plano, demonstracao: t0.demonstracao === 1, logo: t0.logo_id ? `/v1/publico/fotos/${t0.id}/${t0.logo_id}` : null } : { id: s.tenantId, nome: "", plano: null, demonstracao: false, logo: null };
      const ocultas: string[] = t0?.telas_ocultas ? (JSON.parse(t0.telas_ocultas) as string[]) : [];
      // termos novos (spec 89 §7): o dono que aceitou uma versão anterior precisa aceitar a atual
      let termosPendente = false;
      if (u.dono === 1 && !o.terminalLocal) {
        const aceites = await tx.selectFrom("termos_aceite").select("versao").where("tenant_id", "=", s.tenantId).where("usuario_id", "=", s.usuarioId).execute();
        termosPendente = aceites.length > 0 && !aceites.some((x) => x.versao === TERMOS_VERSAO);
      }
      return { u, t, ocultas, termosPendente };
    });
    // situação da assinatura: só a nuvem sabe (no caixa instalado a tela pergunta à nuvem pelo mesmo /v1/eu quando online)
    const sit = o.terminalLocal || !cobranca.ligado ? null : await cobranca.situacao(s.tenantId);
    const assinatura = sit ? { ...sit, bloqueio: bloqueio(sit), aviso: avisoPagamento(sit) } : null;
    return c.json({ usuario: { ...dados.u, dono: dados.u.dono === 1 }, empresa: dados.t, telas: [...telasDoUsuario(s.acesso)].sort(), ocultas: dados.ocultas, lojas: s.acesso.lojas, assinatura, termos_pendente: dados.termosPendente ? TERMOS_VERSAO : null });
  });

  /** Aceite da versão atual dos termos de uso e da política de privacidade (o dono, quando os termos mudam). */
  rota("POST", "/v1/termos/aceite", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const ip = (c.req.header("x-forwarded-for") ?? "").split(",")[0]!.trim() || null;
    await a.emTenant(s.tenantId, async (tx) => {
      const u = await tx.selectFrom("usuario").select(["email"]).where("tenant_id", "=", s.tenantId).where("id", "=", s.usuarioId).executeTakeFirstOrThrow();
      const ja = await tx.selectFrom("termos_aceite").select("documento").where("tenant_id", "=", s.tenantId).where("usuario_id", "=", s.usuarioId).where("versao", "=", TERMOS_VERSAO).execute();
      for (const documento of ["termos_de_uso", "politica_de_privacidade"])
        if (!ja.some((x) => x.documento === documento))
          await tx.insertInto("termos_aceite").values({ id: uuidv7(), tenant_id: s.tenantId, usuario_id: s.usuarioId, email: u.email, documento, versao: TERMOS_VERSAO, ip, momento: a.agora() }).execute();
    });
    return c.json({ versao: TERMOS_VERSAO });
  });

  rota("GET", "/v1/telas", { autenticado: true }, async (c) =>
    c.json(TODAS_TELAS.map((id) => ({ id, ...TELAS[id] }))),
  );

  // ---------------- perfis ----------------
  /**
   * Ninguém dá o que não tem: quem não é dono só cria/edita perfil e vincula pessoas com telas que ele mesmo usa,
   * e só mexe em quem tem no máximo o acesso dele. O dono só o próprio dono altera.
   */
  const exigirSubconjunto = (s: Sessao, telas: Iterable<string>, oQue: string) => {
    if (s.acesso.dono) return;
    const minhas = telasDoUsuario(s.acesso);
    const faltam = [...new Set(telas)].filter((t) => !minhas.has(t as Tela));
    if (faltam.length) throw new ErroApi(403, "acima_do_seu_acesso", `${oQue} teria acesso que você não tem (${faltam.map((t) => TELAS[t as Tela]?.nome ?? t).join(", ")}). Peça ao dono.`);
  };
  const telasDosPerfis = async (tx: Tx, tenantId: string, perfis: string[]) =>
    perfis.length ? (await tx.selectFrom("perfil_tela").select("tela").where("tenant_id", "=", tenantId).where("perfil_id", "in", perfis).where("apagado_em", "is", null).execute()).map((x) => x.tela) : [];
  const exigirLojas = (s: Sessao, lojas: string[]) => {
    if (s.acesso.dono) return;
    if (lojas.some((l) => !s.acesso.lojas.includes(l))) throw new ErroApi(403, "loja_sem_acesso", "Você só pode dar acesso às lojas em que trabalha.");
  };

  const EntradaPerfil = z.object({ nome: z.string().trim().max(60), telas: z.array(z.string()) });

  rota("GET", "/v1/perfis", { tela: "usuarios_perfis" }, async (c) => {
    const s = c.get("sessao");
    const linhas = await a.emTenant(s.tenantId, (tx) =>
      tx
        .selectFrom("perfil as p")
        .leftJoin("perfil_tela as pt", (j) => j.onRef("pt.perfil_id", "=", "p.id").on("pt.apagado_em", "is", null))
        .select(["p.id", "p.nome", "p.padrao", "pt.tela"])
        .where("p.tenant_id", "=", s.tenantId)
        .where("p.apagado_em", "is", null)
        .orderBy("p.nome")
        .execute(),
    );
    const m = new Map<string, { id: string; nome: string; padrao: boolean; telas: string[] }>();
    for (const l of linhas) {
      const p = m.get(l.id) ?? { id: l.id, nome: l.nome, padrao: l.padrao === 1, telas: [] };
      if (l.tela) p.telas.push(l.tela);
      m.set(l.id, p);
    }
    return c.json([...m.values()].map((p) => ({ ...p, telas: p.telas.sort() })));
  });

  rota("POST", "/v1/perfis", { tela: "usuarios_perfis" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaPerfil);
    const problemas = validarPerfil(e.nome, e.telas);
    if (problemas.length) throw new ErroApi(422, "perfil_invalido", problemas.map((p) => p.mensagem).join(" "), problemas);
    exigirSubconjunto(s, e.telas, "Esse perfil");
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const existe = await tx.selectFrom("perfil").select("id").where("tenant_id", "=", s.tenantId).where("nome", "=", e.nome).where("apagado_em", "is", null).executeTakeFirst();
      if (existe) throw new ErroApi(409, "perfil_existe", "Já existe um perfil com esse nome.");
      await tx.insertInto("perfil").values({ id, tenant_id: s.tenantId, nome: e.nome, padrao: 0, ...a.controle() }).execute();
      await gravarTelas(a, tx, s.tenantId, id, e.telas);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "usuarios_perfis", acao: "criar", entidade: "perfil", entidadeId: id, depois: e });
    });
    return c.json({ id }, 201);
  });

  rota("PUT", "/v1/perfis/:id", { tela: "usuarios_perfis" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, EntradaPerfil);
    const problemas = validarPerfil(e.nome, e.telas);
    if (problemas.length) throw new ErroApi(422, "perfil_invalido", problemas.map((p) => p.mensagem).join(" "), problemas);
    exigirSubconjunto(s, e.telas, "Esse perfil");
    await a.emTenant(s.tenantId, async (tx) => {
      exigirSubconjunto(s, await telasDosPerfis(tx, s.tenantId, [id]), "Esse perfil hoje");
      const p = await tx.selectFrom("perfil").select(["id", "padrao", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Perfil");
      if (p.padrao === 1) throw new ErroApi(409, "perfil_padrao", "Perfis prontos não mudam. Copie e edite a cópia.");
      const { criado_em: _, ...ctl } = a.controle();
      await tx.updateTable("perfil").set({ nome: e.nome, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      await gravarTelas(a, tx, s.tenantId, id, e.telas);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "usuarios_perfis", acao: "alterar", entidade: "perfil", entidadeId: id, antes: { nome: p.nome }, depois: e });
    });
    return c.json({ id });
  });

  // ---------------- usuários ----------------
  const EntradaUsuario = z.object({
    nome: z.string().trim().min(2).max(120),
    email: z.email().transform((x) => x.toLowerCase()),
    senha: z.string().optional(),
    perfis: z.array(z.uuid()).min(1, "Escolha pelo menos um perfil."),
    lojas: z.array(z.uuid()).min(1, "Escolha pelo menos uma loja."),
    ativo: z.boolean().optional(),
  });

  rota("GET", "/v1/usuarios", { tela: "usuarios_perfis" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const us = await tx.selectFrom("usuario").select(["id", "nome", "email", "dono", "ativo"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).orderBy("nome").execute();
      const up = await tx.selectFrom("usuario_perfil").select(["usuario_id", "perfil_id"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute();
      const ul = await tx.selectFrom("usuario_loja").select(["usuario_id", "loja_id"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute();
      return us.map((u) => ({
        ...u,
        dono: u.dono === 1,
        ativo: u.ativo === 1,
        perfis: up.filter((x) => x.usuario_id === u.id).map((x) => x.perfil_id),
        lojas: ul.filter((x) => x.usuario_id === u.id).map((x) => x.loja_id),
      }));
    });
    return c.json(r);
  });

  async function gravarVinculos(tx: Parameters<Parameters<Armazem["emTenant"]>[1]>[0], tenantId: string, usuarioId: string, perfis: string[], lojas: string[]) {
    const pv = await tx.selectFrom("perfil").select("id").where("tenant_id", "=", tenantId).where("id", "in", perfis).where("apagado_em", "is", null).execute();
    if (pv.length !== new Set(perfis).size) throw new ErroApi(422, "perfil_inexistente", "Algum perfil escolhido não existe.");
    const lv = await tx.selectFrom("loja").select("id").where("tenant_id", "=", tenantId).where("id", "in", lojas).where("apagado_em", "is", null).execute();
    if (lv.length !== new Set(lojas).size) throw new ErroApi(422, "loja_inexistente", "Alguma loja escolhida não existe.");
    await tx.deleteFrom("usuario_perfil").where("tenant_id", "=", tenantId).where("usuario_id", "=", usuarioId).execute();
    await tx.deleteFrom("usuario_loja").where("tenant_id", "=", tenantId).where("usuario_id", "=", usuarioId).execute();
    for (const p of new Set(perfis)) await tx.insertInto("usuario_perfil").values({ id: uuidv7(), tenant_id: tenantId, usuario_id: usuarioId, perfil_id: p, ...a.controle() }).execute();
    for (const l of new Set(lojas)) await tx.insertInto("usuario_loja").values({ id: uuidv7(), tenant_id: tenantId, usuario_id: usuarioId, loja_id: l, ...a.controle() }).execute();
  }

  rota("POST", "/v1/usuarios", { tela: "usuarios_perfis" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaUsuario);
    if (!e.senha) throw new ErroApi(422, "senha_obrigatoria", "Defina uma senha inicial.");
    const problema = validarSenhaNova(e.senha);
    if (problema) throw new ErroApi(422, "senha_fraca", problema);
    const senhaHash = await hashSenha(e.senha);
    const id = uuidv7();
    exigirLojas(s, e.lojas);
    await a.emTenant(s.tenantId, async (tx) => {
      exigirSubconjunto(s, await telasDosPerfis(tx, s.tenantId, e.perfis), "Essa pessoa");
      const existe = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", s.tenantId).where("email", "=", e.email).executeTakeFirst();
      if (!existe) await conferirLimite(tx, s.tenantId, "usuarios");
      if (existe) throw new ErroApi(409, "email_existe", "Já existe um usuário com esse e-mail nesta empresa.");
      await tx
        .insertInto("usuario")
        .values({ id, tenant_id: s.tenantId, nome: e.nome, email: e.email, senha_hash: senhaHash, pin_hash: null, dono: 0, ativo: e.ativo === false ? 0 : 1, ...a.controle() })
        .execute();
      await gravarVinculos(tx, s.tenantId, id, e.perfis, e.lojas);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "usuarios_perfis", acao: "criar", entidade: "usuario", entidadeId: id, depois: { ...e, senha: undefined } });
    });
    await a.semTenant((tx) => tx.insertInto("login_indice").values({ id: uuidv7(), email: e.email, tenant_id: s.tenantId, usuario_id: id, criado_em: a.agora() }).execute());
    return c.json({ id }, 201);
  });

  rota("PATCH", "/v1/usuarios/:id", { tela: "usuarios_perfis" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, EntradaUsuario.omit({ email: true }).partial());
    await a.emTenant(s.tenantId, async (tx) => {
      const u = await tx.selectFrom("usuario").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!u) throw naoEncontrado("Usuário");
      if (u.dono === 1 && !s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono altera os dados do dono.");
      if (!s.acesso.dono) {
        const dela = await carregarAcesso(tx, s.tenantId, id);
        exigirSubconjunto(s, dela ? [...telasDoUsuario({ ...dela, ativo: true })] : [], "Essa pessoa");
        if (e.perfis) exigirSubconjunto(s, await telasDosPerfis(tx, s.tenantId, e.perfis), "Essa pessoa");
        if (e.lojas) exigirLojas(s, e.lojas);
      }
      if (u.dono === 1 && e.ativo === false) throw new ErroApi(409, "dono_ativo", "O dono da empresa não pode ser desativado.");
      if (id === s.usuarioId && e.ativo === false) throw new ErroApi(409, "auto_desativar", "Você não pode desativar a si mesmo.");
      const mudancas: Record<string, unknown> = {};
      if (e.nome !== undefined) mudancas.nome = e.nome;
      if (e.ativo !== undefined) mudancas.ativo = e.ativo ? 1 : 0;
      if (e.senha !== undefined) {
        const problema = validarSenhaNova(e.senha);
        if (problema) throw new ErroApi(422, "senha_fraca", problema);
        mudancas.senha_hash = await hashSenha(e.senha);
      }
      const ctl = a.controle();
      await tx.updateTable("usuario").set({ ...mudancas, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      if (e.perfis || e.lojas) {
        const atuais = await carregarAcesso(tx, s.tenantId, id);
        await gravarVinculos(tx, s.tenantId, id, e.perfis ?? atuais?.perfis.map((p) => p.id) ?? [], e.lojas ?? [...(atuais?.lojas ?? [])]);
      }
      if (e.ativo === false || e.senha !== undefined) {
        // desativar ou trocar senha derruba as sessões de navegador dessa pessoa.
        // Trocar a senha NÃO derruba os computadores que ela ativou (senão todos os caixas param).
        let q = tx.updateTable("sessao").set({ revogada_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("usuario_id", "=", id).where("revogada_em", "is", null);
        if (e.ativo !== false) q = q.where("terminal_id", "is", null);
        await q.execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "usuarios_perfis", acao: "alterar", entidade: "usuario", entidadeId: id, antes: { nome: u.nome, ativo: u.ativo }, depois: { ...e, senha: e.senha ? "(alterada)" : undefined } });
    });
    return c.json({ id });
  });

  // ---------------- lojas ----------------
  const EntradaLoja = z.object({
    nome: z.string().trim().min(2).max(120),
    cnpj: z.string().regex(/^\d{14}$/, "CNPJ com 14 dígitos, só números.").nullable().optional(),
    telefone: z.string().max(30).nullable().optional(),
    /** Caixa: emitir cupom fiscal (NFC-e) e/ou comprovante automaticamente ao finalizar a venda. */
    nfce_auto: z.boolean().optional(),
    os_comissao: z.enum(["tecnico", "quem_cobrou"]).optional(),
    /** dia do pagamento da folha (1 a 31; nulo = 5) */
    folha_dia: z.number().int().min(1).max(31).nullable().optional(),
    comprovante_auto: z.boolean().optional(),
    /** Envio automático da nota ao cliente por e-mail e WhatsApp (spec 67 §27.5). */
    aviso_email: z.boolean().optional(),
    aviso_whatsapp: z.boolean().optional(),
    /** Endereço da loja (rodapé da loja online, retirada e entrega). A configuração fiscal completa o código do município. */
    endereco: z
      .object({
        cep: z.string().regex(/^\d{5}-?\d{3}$/, "CEP inválido."),
        logradouro: z.string().trim().min(2).max(60),
        numero: z.string().trim().min(1).max(60),
        complemento: z.string().trim().max(60).nullable().optional(),
        bairro: z.string().trim().min(2).max(60),
        municipio: z.string().trim().min(2).max(60),
        uf: z.string().regex(/^[A-Z]{2}$/, "UF com 2 letras maiúsculas."),
        cMun: z.string().regex(/^\d{7}$/).nullable().optional(),
      })
      .nullable()
      .optional(),
  });

  rota("PATCH", "/v1/empresa", { tela: "empresa_lojas" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ nome: z.string().trim().min(2).max(120).optional(), telas_ocultas: z.array(z.enum(TODAS_TELAS as [Tela, ...Tela[]])).max(100).optional() }));
    // o menu "Empresa e lojas" nunca some: é por ele que o dono volta a mostrar o resto
    const ocultas = e.telas_ocultas?.filter((t) => t !== "empresa_lojas");
    await a.semTenant((tx) => tx.updateTable("tenant").set({ ...(e.nome ? { nome: e.nome } : {}), ...(ocultas ? { telas_ocultas: ocultas.length ? JSON.stringify(ocultas) : null } : {}), atualizado_em: a.agora() }).where("id", "=", s.tenantId).execute());
    await a.emTenant(s.tenantId, (tx) => auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "empresa_lojas", acao: "alterar", entidade: "tenant", entidadeId: s.tenantId, depois: e }));
    return c.json({ nome: e.nome, telas_ocultas: ocultas });
  });

  /** Logo da empresa (spec 83): JPEG/PNG reduzido no aparelho; fica com as imagens públicas (mesmo endereço das fotos). */
  rota("PUT", "/v1/empresa/logo", { tela: "empresa_lojas" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ imagem: z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "Envie uma imagem JPEG, PNG ou WebP.").max(900_000, "Imagem grande demais (até ~650 KB).") }));
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.insertInto("loja_online_imagem").values({ id, tenant_id: s.tenantId, imagem: e.imagem, momento: a.agora(), ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "empresa_lojas", acao: "alterar", entidade: "tenant", entidadeId: s.tenantId, depois: { logo_id: id } });
    });
    await a.semTenant((tx) => tx.updateTable("tenant").set({ logo_id: id, atualizado_em: a.agora() }).where("id", "=", s.tenantId).execute());
    return c.json({ logo: `/v1/publico/fotos/${s.tenantId}/${id}` });
  });
  rota("DELETE", "/v1/empresa/logo", { tela: "empresa_lojas" }, async (c) => {
    const s = c.get("sessao");
    await a.semTenant((tx) => tx.updateTable("tenant").set({ logo_id: null, atualizado_em: a.agora() }).where("id", "=", s.tenantId).execute());
    await a.emTenant(s.tenantId, (tx) => auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "empresa_lojas", acao: "alterar", entidade: "tenant", entidadeId: s.tenantId, depois: { logo_id: null } }));
    return c.body(null, 204);
  });

  rota("GET", "/v1/lojas", { tela: "empresa_lojas" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("loja").select(["id", "nome", "cnpj", "telefone", "ativa", "nfce_auto", "comprovante_auto", "endereco_json", "aviso_email", "aviso_whatsapp", "os_comissao", "folha_dia"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).orderBy("nome").execute());
    return c.json(r.map(({ endereco_json, ...l }) => ({ ...l, ativa: l.ativa === 1, nfce_auto: l.nfce_auto === 1, comprovante_auto: l.comprovante_auto === 1, aviso_email: l.aviso_email !== 0, aviso_whatsapp: l.aviso_whatsapp !== 0, os_comissao: l.os_comissao === "quem_cobrou" ? "quem_cobrou" : "tecnico", endereco: endereco_json ? JSON.parse(endereco_json) : null })));
  });

  rota("PATCH", "/v1/lojas/:id", { tela: "empresa_lojas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, EntradaLoja.partial().extend({ ativa: z.boolean().optional() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("loja").select(["id", "nome", "endereco_json"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!l) throw naoEncontrado("Loja");
      // endereço: guarda o que veio sem perder o código do município e o telefone que a configuração fiscal já gravou
      const antes = l.endereco_json ? (JSON.parse(l.endereco_json) as Record<string, unknown>) : {};
      const endereco = e.endereco === undefined ? undefined : e.endereco === null ? null : JSON.stringify({ ...antes, ...e.endereco, cep: e.endereco.cep.replace(/\D/g, ""), cMun: e.endereco.cMun ?? antes.cMun ?? null });
      if (e.ativa === false) {
        const ativas = await tx.selectFrom("loja").select("id").where("tenant_id", "=", s.tenantId).where("ativa", "=", 1).where("apagado_em", "is", null).execute();
        if (ativas.length <= 1) throw new ErroApi(409, "ultima_loja", "A empresa precisa de pelo menos uma loja ativa.");
      }
      const ctl = a.controle();
      await tx
        .updateTable("loja")
        .set({
          ...(e.nome !== undefined ? { nome: e.nome } : {}),
          ...(e.cnpj !== undefined ? { cnpj: e.cnpj ?? null } : {}),
          ...(e.telefone !== undefined ? { telefone: e.telefone ?? null } : {}),
          ...(e.ativa !== undefined ? { ativa: e.ativa ? 1 : 0 } : {}),
          ...(e.nfce_auto !== undefined ? { nfce_auto: e.nfce_auto ? 1 : 0 } : {}),
          ...(e.os_comissao !== undefined ? { os_comissao: e.os_comissao } : {}),
          ...(e.folha_dia !== undefined ? { folha_dia: e.folha_dia } : {}),
          ...(e.comprovante_auto !== undefined ? { comprovante_auto: e.comprovante_auto ? 1 : 0 } : {}),
          ...(endereco !== undefined ? { endereco_json: endereco } : {}),
          ...(e.aviso_email !== undefined ? { aviso_email: e.aviso_email ? 1 : 0 } : {}),
          ...(e.aviso_whatsapp !== undefined ? { aviso_whatsapp: e.aviso_whatsapp ? 1 : 0 } : {}),
          atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc,
        })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", id)
        .execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "empresa_lojas", acao: "alterar", entidade: "loja", entidadeId: id, antes: { nome: l.nome }, depois: e });
    });
    return c.json({ id });
  });

  /** Limite de porte do plano (spec 72 §2): lojas, caixas, usuários. Sem plano gravado (teste): sem limite. */
  const conferirLimite = (tx: Tx, tenantId: string, tipo: "lojas" | "caixas" | "usuarios") => exigirPorte(tx, tenantId, tipo, a.agora());

  /** Meu plano e uso: medidores do mês (spec 72 §9.7). */
  rota("GET", "/v1/plano/uso", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, (tx) => medidores(a, tx, s.tenantId)));
  });

  rota("POST", "/v1/lojas", { tela: "empresa_lojas" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaLoja);
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      await conferirLimite(tx, s.tenantId, "lojas");
      await tx
        .insertInto("loja")
        .values({ id, tenant_id: s.tenantId, nome: e.nome, cnpj: e.cnpj ?? null, ie: null, im: null, regime: null, endereco_json: null, telefone: e.telefone ?? null, ativa: 1, ...a.controle() })
        .execute();
      // o dono entra em toda loja nova
      const donos = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", s.tenantId).where("dono", "=", 1).execute();
      for (const d of donos) await tx.insertInto("usuario_loja").values({ id: uuidv7(), tenant_id: s.tenantId, usuario_id: d.id, loja_id: id, ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "empresa_lojas", acao: "criar", entidade: "loja", entidadeId: id, depois: e });
    });
    return c.json({ id }, 201);
  });

  // ---------------- terminais (computadores instalados) ----------------
  const EntradaTerminal = z.object({
    nome: z.string().trim().min(2).max(60),
    loja_id: z.uuid(),
    chave_publica: z.string().min(32).max(2000),
    sistema: z.enum(["windows", "macos", "linux", "android"]).optional(),
    versao_app: z.string().max(40).optional(),
    funcao: z.enum(FUNCOES_COMPUTADOR).optional(),
    setor: z.string().trim().max(40).optional(),
  });

  rota("POST", "/v1/terminais", { tela: "terminais" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaTerminal);
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const loja = await tx.selectFrom("loja").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.loja_id).where("apagado_em", "is", null).executeTakeFirst();
      if (!loja) throw new ErroApi(422, "loja_inexistente", "Escolha uma loja da empresa.");
      await conferirLimite(tx, s.tenantId, "caixas");
      await tx
        .insertInto("terminal")
        .values({ id, tenant_id: s.tenantId, loja_id: e.loja_id, nome: e.nome, chave_publica: e.chave_publica, sistema: e.sistema ?? null, versao_app: e.versao_app ?? null, servidor_loja: 0, visto_em: a.agora(), ativo: 1, funcao: e.funcao && e.funcao !== "livre" ? e.funcao : null, setor: e.funcao === "cozinha" ? (e.setor ?? null) : null, ...a.controle() })
        .execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "terminais", acao: "registrar", entidade: "terminal", entidadeId: id, lojaId: e.loja_id, depois: { nome: e.nome, sistema: e.sistema, funcao: e.funcao ?? "livre" } });
    });
    // token do terminal: dura mais que o de navegador e morre se o terminal for desativado
    const token = await abrirSessao(s.tenantId, s.usuarioId, id, o.duracaoTerminalMs ?? NOVENTA_DIAS);
    return c.json({ id, token, tenant_id: s.tenantId }, 201);
  });

  /**
   * Licença do caixa instalado: o computador assina "caixai-licenca:<terminal>:<momento>" com a chave dele (não depende do
   * token, que vence). Responde se a empresa pode usar e se o computador é conhecido. Desconhecido, desativado ou assinatura
   * falsa = fraude: o caixa guarda uma cópia do banco, limpa e volta para a ativação.
   */
  rota("POST", "/v1/licenca/terminal", { publica: true }, async (c) => {
    const e = await corpo(c, z.object({ tenant_id: z.uuid(), terminal_id: z.uuid(), momento: z.number().int(), assinatura: z.string().min(16).max(400) }));
    if (Math.abs(a.agora() - e.momento) > 15 * 60_000) return c.json({ estado: "relogio", mensagem: "O relógio deste computador está errado. Acerte a data e a hora." });
    const t = await a.emTenant(e.tenant_id, (tx) => tx.selectFrom("terminal").select(["chave_publica", "ativo", "apagado_em"]).where("tenant_id", "=", e.tenant_id).where("id", "=", e.terminal_id).executeTakeFirst()).catch(() => undefined);
    let confere = false;
    try {
      confere = !!t && verificarAssinatura(null, Buffer.from(`caixai-licenca:${e.terminal_id}:${e.momento}`), createPublicKey(t.chave_publica), Buffer.from(e.assinatura, "base64"));
    } catch {
      confere = false;
    }
    if (!t || !confere || t.ativo !== 1 || t.apagado_em) return c.json({ estado: "desconhecido", mensagem: "Este computador não está ativado (ou foi desativado) na sua empresa. Os dados foram guardados e o caixa voltou para a ativação." });
    await a.emTenant(e.tenant_id, (tx) => tx.updateTable("terminal").set({ visto_em: a.agora() }).where("id", "=", e.terminal_id).execute());
    const sit = await cobranca.situacao(e.tenant_id);
    const b = bloqueio(sit);
    return c.json({ estado: b ? "bloqueado" : "ok", situacao: sit.situacao, completo: sit.completo, ate: sit.ate, ...(b ? { bloqueio: b } : {}) });
  });

  // ---------- função do computador (spec 81 itens 12 e 13) ----------
  // Erros de PIN de saída por computador (memória do processo: na nuvem e em cada app instalado).
  const errosPinSaida = new Map<string, number[]>();
  async function terminalDaFuncao(tx: Tx, s: Sessao, informado: string | undefined) {
    const id = s.terminalId ?? informado;
    if (!id) return null;
    return tx.selectFrom("terminal").select(["id", "loja_id", "funcao", "setor", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
  }

  /** Função deste computador (o app instalado abre direto na tela dela). Navegador comum: livre. */
  rota("GET", "/v1/computador/funcao", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const t = await a.emTenant(s.tenantId, (tx) => terminalDaFuncao(tx, s, c.req.query("terminal") || undefined));
    return c.json({ terminal_id: t?.id ?? null, nome: t?.nome ?? null, loja_id: t?.loja_id ?? null, funcao: funcaoDe(t?.funcao), setor: t?.setor ?? null });
  });

  /** Quem pode liberar a saída da função (gerentes com PIN que autorizam no caixa daquela loja). */
  rota("GET", "/v1/computador/autorizadores", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const t = await terminalDaFuncao(tx, s, c.req.query("terminal") || undefined);
      const us = await tx.selectFrom("usuario").select(["id", "nome", "pin_hash"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("nome").execute();
      const lista: { id: string; nome: string }[] = [];
      for (const u of us) {
        if (!u.pin_hash) continue;
        const ac = await carregarAcesso(tx, s.tenantId, u.id);
        if (ac && podeAcessar(ac, "autorizacoes_caixa", t?.loja_id ?? undefined)) lista.push({ id: u.id, nome: u.nome });
      }
      return lista;
    });
    return c.json(r);
  });

  /** Libera a saída da tela da função com o PIN de um gerente. 5 erros em 5 minutos travam este computador por 5 minutos. */
  rota("POST", "/v1/computador/liberar", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ usuario_id: z.uuid(), pin: z.string().min(4).max(12), terminal_id: z.uuid().optional() }));
    const chave = `${s.tenantId}:${s.terminalId ?? e.terminal_id ?? s.sessaoId}`;
    const agora = a.agora();
    const sit = situacaoPinSaida(errosPinSaida.get(chave) ?? [], agora);
    if (sit.travado) throw new ErroApi(429, "pin_travado", `Muitas tentativas erradas. Tente de novo em ${Math.ceil(((sit.liberaEm ?? agora) - agora) / 60_000)} min.`);
    const ok = await a.emTenant(s.tenantId, async (tx) => {
      const t = await terminalDaFuncao(tx, s, e.terminal_id);
      const u = await tx.selectFrom("usuario").select(["id", "pin_hash", "ativo"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.usuario_id).where("apagado_em", "is", null).executeTakeFirst();
      if (!u || u.ativo !== 1 || !u.pin_hash || !(await conferirSenha(e.pin, u.pin_hash))) return false;
      const ac = await carregarAcesso(tx, s.tenantId, u.id);
      if (!ac || !podeAcessar(ac, "autorizacoes_caixa", t?.loja_id ?? undefined)) return false;
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: u.id, tela: "terminais", acao: "liberar_funcao", entidade: "terminal", entidadeId: t?.id ?? s.sessaoId, depois: { funcao: funcaoDe(t?.funcao) } });
      return true;
    });
    if (!ok) {
      errosPinSaida.set(chave, [...(errosPinSaida.get(chave) ?? []).filter((x) => agora - x < 10 * 60_000), agora]);
      throw new ErroApi(403, "pin_invalido", "PIN não confere ou essa pessoa não pode liberar.");
    }
    errosPinSaida.delete(chave);
    return c.json({ ok: true });
  });

  rota("GET", "/v1/terminais", { tela: "terminais" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx.selectFrom("terminal").select(["id", "nome", "loja_id", "sistema", "versao_app", "servidor_loja", "visto_em", "ativo", "funcao", "setor"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).orderBy("nome").execute(),
    );
    return c.json(r.map((t) => ({ ...t, ativo: t.ativo === 1, servidor_loja: t.servidor_loja === 1, funcao: funcaoDe(t.funcao) })));
  });

  rota("PATCH", "/v1/terminais/:id", { tela: "terminais" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ nome: z.string().trim().min(2).max(60).optional(), ativo: z.boolean().optional(), servidor_loja: z.boolean().optional(), funcao: z.enum(FUNCOES_COMPUTADOR).optional(), setor: z.string().trim().max(40).nullable().optional() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("terminal").select(["id", "nome", "ativo"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!t) throw naoEncontrado("Terminal");
      const ctl = a.controle();
      await tx
        .updateTable("terminal")
        .set({
          ...(e.nome !== undefined ? { nome: e.nome } : {}),
          ...(e.ativo !== undefined ? { ativo: e.ativo ? 1 : 0 } : {}),
          ...(e.servidor_loja !== undefined ? { servidor_loja: e.servidor_loja ? 1 : 0 } : {}),
          // setor: o da cozinha ou, no tablet de mesa (spec 97), o QR da mesa
          ...(e.funcao !== undefined ? { funcao: e.funcao === "livre" ? null : e.funcao, ...(e.funcao !== "cozinha" && e.funcao !== "mesa" ? { setor: null } : {}) } : {}),
          ...(e.setor !== undefined && ["cozinha", "mesa"].includes(e.funcao ?? "cozinha") ? { setor: e.setor || null } : {}),
          atualizado_em: ctl.atualizado_em,
          versao: ctl.versao,
          origem: ctl.origem,
          sinc: ctl.sinc,
        })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", id)
        .execute();
      if (e.ativo === false) {
        await tx.updateTable("sessao").set({ revogada_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("terminal_id", "=", id).where("revogada_em", "is", null).execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "terminais", acao: "alterar", entidade: "terminal", entidadeId: id, antes: { nome: t.nome, ativo: t.ativo }, depois: e });
    });
    return c.json({ id });
  });

  // ---------------- sincronização (só token de terminal) ----------------
  const exigirTerminal = async (s: Sessao) => {
    if (!s.terminalId) throw new ErroApi(403, "so_terminal", "A sincronização é feita pelo aplicativo instalado.");
    const terminalId = s.terminalId;
    await a.emTenant(s.tenantId, (tx) => tx.updateTable("terminal").set({ visto_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", terminalId).execute());
    return terminalId;
  };

  /** App Android abaixo da versão mínima (CAIXAI_APP_WEB_MINIMA) não sincroniza: pede para atualizar (spec 97 T18). */
  const exigirAppAtual = (c: { req: { header: (n: string) => string | undefined } }) => {
    const minima = o.downloads?.android?.web_minima;
    const m = /^android\/(\d+)\.(\d+)\.(\d+)$/.exec(c.req.header("x-gesthor-app") ?? "");
    if (!minima || !m) return;
    const v = [Number(m[1]), Number(m[2]), Number(m[3])];
    const n = minima.split(".").map((x) => Number(x) || 0);
    for (let i = 0; i < 3; i++) {
      if (v[i]! > (n[i] ?? 0)) return;
      if (v[i]! < (n[i] ?? 0)) throw new ErroApi(426, "app_desatualizado", "Esta versão do app Gesthor ficou antiga e parou de sincronizar. Atualize o app para continuar.");
    }
  };

  rota("POST", "/v1/sync/linhas", { tela: "terminais" }, async (c) => {
    const s = c.get("sessao");
    exigirAppAtual(c);
    await exigirTerminal(s);
    const e = await corpo(c, z.object({ linhas: z.array(z.object({ tabela: z.string(), dados: z.record(z.string(), z.unknown()) })).max(500) }));
    const resultados = await aplicarLinhas(a, s.tenantId, s.acesso, e.linhas as LinhaSync[]);
    return c.json({ resultados, agora: a.agora() });
  });

  rota("GET", "/v1/sync/mudancas", { tela: "terminais" }, async (c) => {
    const s = c.get("sessao");
    exigirAppAtual(c);
    await exigirTerminal(s);
    const desde = c.req.query("desde") ?? "0";
    if (desde.length > 80) throw new ErroApi(400, "cursor_invalido", "Cursor inválido.");
    const limite = Math.min(Number(c.req.query("limite") ?? 500) || 500, 500);
    // os=1: cliente que conhece as tabelas de OS (spec 97); os antigos não recebem (número repetido travaria a descida)
    return c.json({ ...(await mudancasDesde(a, s.tenantId, desde, limite, { os: c.req.query("os") === "1" })), agora: a.agora() });
  });

  // ---------------- módulos ----------------
  const ctx: Contexto = { a, rota, corpo, idDaRota, terminalLocal: o.terminalLocal ?? (() => null), imprimir: o.imprimir ?? null, perifericos: o.perifericos ?? null, assinatura: cobranca, correio: o.correio ?? null, whatsapp: { avisar: async () => false, conectado: async () => false }, ganchos: { pedidoPago: () => undefined, notaAutorizada: () => undefined } };
  const exclusivo = registrarExclusivo(ctx, o.exclusivo ?? null);
  const cobrancaSmartPosW = criarCobrancaSmartPos(a, o.smartposCakto ?? null, empresaDoDonoPorEmail(a));
  const assinaturas = registrarAssinaturas(ctx, o.caktoSegredo ?? null, cobranca, linkConvite, exclusivo.registrarCompra, cobrancaSmartPosW);

  // ---------------- voz (spec 89 §9) ----------------
  rota("GET", "/v1/voz/disponivel", { autenticado: true }, async (c) => c.json({ ao_vivo: !!o.voz?.aoVivo, gravacao: !!o.voz?.stt }));

  /** Plano B: a gravação inteira vai ao Whisper (GPU, com o da CPU atrás). O áudio não é guardado: só o texto volta. */
  rota("POST", "/v1/voz/transcrever", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const stt = o.voz?.stt;
    if (!stt) throw new ErroApi(503, "voz_desligada", "O ditado está indisponível agora. Escreva ou tente em instantes.");
    const corpoForm = await c.req.parseBody();
    const arq = corpoForm["arquivo"];
    if (!(arq instanceof File)) throw new ErroApi(422, "arquivo", "Mande o áudio.");
    if (arq.size > 25 * 1024 * 1024) throw new ErroApi(422, "grande", "Áudio grande demais (até 25 MB).");
    const sit = cobranca.ligado ? await cobranca.situacao(s.tenantId) : null;
    if (sit && !sit.liberado) throw new ErroApi(403, "assinatura_necessaria", "O ditado libera com a assinatura.");
    const estimado = Math.max(1, Math.ceil(arq.size / 4000)); // opus/aac ~32 kbps
    if (sit?.situacao === "teste" && (await segundosDeVozHoje(a, s.tenantId)) + estimado > limiteVozTeste()) throw new ErroApi(429, "voz_cota", "Os minutos de voz do teste acabaram por hoje. Com o plano, a voz é à vontade.");
    let texto: string;
    try {
      texto = await transcreverAudio(stt, arq, arq.name || "audio.webm");
    } catch {
      throw new ErroApi(503, "voz_falhou", "O ditado está indisponível agora. Escreva ou tente em instantes.");
    }
    await somarSegundosDeVoz(a, s.tenantId, estimado);
    return c.json({ texto });
  });

  // ---------------- dados do CNPJ para o cadastro (cliente, fornecedor, transportadora) ----------------
  const consultasPorEmpresa = new Map<string, number[]>();
  rota("GET", "/v1/cnpj/:cnpj", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const d = (c.req.param("cnpj") ?? "").replace(/\D/g, "");
    if (d.length !== 14) throw new ErroApi(422, "documento_invalido", "Informe um CNPJ válido.");
    await conferirDocumento(d, null);
    const agora = a.agora();
    const feitas = (consultasPorEmpresa.get(s.tenantId) ?? []).filter((t) => agora - t < 3_600_000);
    if (feitas.length >= 120) throw new ErroApi(429, "muitas_consultas", "Muitas consultas seguidas. Tente em alguns minutos.");
    consultasPorEmpresa.set(s.tenantId, [...feitas, agora]);
    const r = await (o.buscarFichaCnpj ?? buscarFichaCnpj)(d);
    if (r === "nao_encontrado") throw new ErroApi(404, "cnpj_inexistente", "Este CNPJ não existe na Receita Federal.");
    if (!r) throw new ErroApi(503, "consulta_fora", "A consulta de CNPJ não respondeu. Preencha à mão ou tente de novo.");
    return c.json(r);
  });

  // ---------------- teste grátis com cartão (spec 89 §2.1) ----------------
  /** Link do checkout da oferta com 3 dias de teste, com o e-mail e o nome do dono preenchidos. */
  rota("GET", "/v1/assinatura/teste-cartao", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono da empresa pode fazer isso.");
    const plano = (c.req.query("plano") ?? "essencial") as PlanoId;
    const oferta = OFERTAS_TESTE_CARTAO[plano];
    const p = PLANOS.find((x) => x.id === plano);
    if (!p) throw new ErroApi(422, "plano", "Plano inválido.");
    if (!oferta) throw new ErroApi(503, "teste_cartao_indisponivel", "O teste com cartão ainda não está disponível. Assine ou fale com o suporte.");
    const sit = cobranca.ligado ? await cobranca.situacao(s.tenantId) : null;
    if (sit && sit.situacao === "teste") throw new ErroApi(409, "ja_tem_cartao", "O seu teste já está com cartão.");
    if (sit && (sit.situacao === "ativa" || sit.situacao === "pagamento_pendente")) throw new ErroApi(409, "ja_assinante", "Você já é assinante.");
    const u = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("usuario").select(["nome", "email"]).where("tenant_id", "=", s.tenantId).where("id", "=", s.usuarioId).executeTakeFirstOrThrow());
    const q = new URLSearchParams({ email: u.email, name: u.nome });
    const cobraEm = a.agora() + DIAS_TESTE_GRATIS * 86_400_000;
    return c.json({ link: `https://pay.cakto.com.br/${oferta}?${q.toString()}`, plano: p.nome, valor: p.mensal, cobra_em: cobraEm });
  });
  registrarCadastros(ctx);
  registrarVeiculos(ctx);
  registrarEstoque(ctx);
  registrarComposicao(ctx);
  registrarFarmacia(ctx);
  registrarSngpc(ctx, o.fiscal ?? null, o.sngpc ?? null);
  registrarPrevenda(ctx);
  registrarEquipe(ctx);
  registrarFotos(ctx);
  registrarFicha(ctx);
  const shapeSync = criarSincronizacaoShape(ctx, o.shape ?? null);
  registrarRecorrencia(ctx, shapeSync);
  registrarEntradas(ctx);
  // receber antes do pdv: /v1/vendas/resumo precisa vir antes de /v1/vendas/:id
  registrarReceber(ctx);
  const comercial = registrarComercial(ctx);
  const delivery = registrarDelivery(ctx, comercial, o.geo ?? geocodificadorPadrao());
  const ifood = registrarIfood(ctx, comercial, o.ifood ?? null);
  // central do iFood para os servidores exclusivos (só onde a chave do iFood mora; o exclusivo já é repasse)
  if (o.ifood && !("reservar" in o.ifood)) registrarRepasseIfood(ctx, o.ifood);
  registrarTef(ctx, { ...o.tef, chave: o.fiscal?.chave ?? null });
  registrarInicio(ctx);
  registrarFood(ctx);
  registrarSenhas(ctx);
  registrarTrocas(ctx);
  const ordens = registrarOs(ctx);
  const areaCliente = registrarAreaCliente(ctx, { urlPublica });
  // Contratos (spec 92): o Fecha Aí dentro do Gesthor; a escola usa na rematrícula e no diploma
  const contratos = registrarContratos(ctx, { urlPublica, chaveFiscal: o.fiscal?.chave ?? null, ...o.contratos });
  // Escolas (spec 91): secretaria, horário, diário e área do aluno
  const escola = registrarEscola(ctx, { darAcesso: areaCliente.darAcesso });
  registrarEscolaRematricula(ctx, { urlPublica, matricularTx: escola.matricularTx as never, boletimDoAluno: escola.boletimDoAluno, salvarTexto: contratos.salvarTexto, enviarPeloSistema: contratos.enviarPeloSistema });
  registrarEscolaDiario(ctx);
  registrarEscolaAluno(ctx, { exigirSessao: areaCliente.exigirSessao, boletimDoAluno: escola.boletimDoAluno });
  registrarEscolaPais(ctx, { darAcesso: areaCliente.darAcesso });
  registrarEscolaConferencias(ctx);
  registrarEscolaEducacenso(ctx);
  registrarEscolaDiploma(ctx, { chaveFiscal: o.fiscal?.chave ?? null, certificadoIes: o.diploma?.certificadoIes ?? null });
  registrarEscolaMural(ctx, { exigirSessao: areaCliente.exigirSessao });
  const campo = registrarCampo(ctx, { urlPublica, abrirOs: ordens.abrirOs });
  const agenda = registrarAgenda(ctx, ordens);
  registrarRelatorios(ctx);
  // toda chamada aos bancos fica registrada (sem segredos) para o painel interno e o ajuste do 1º cliente de cada banco
  if (o.banco && !o.banco.next.aoChamar) {
    o.banco = {
      ...o.banco,
      next: {
        ...o.banco.next,
        aoChamar: (r) =>
          void a
            .semTenant((tx) => tx.insertInto("banco_chamada").values({ id: uuidv7(), momento: a.agora(), cnpj: r.cnpj, servico: r.servico, metodo: r.metodo, ok: r.ok ? 1 : 0, http: r.http, mensagem: r.mensagem || null, ms: r.ms }).execute())
            .catch(() => undefined),
      },
    };
  }
  const cobrancaSmartPos = criarCobrancaSmartPos(a, o.smartposCakto ?? null, empresaDoDonoPorEmail(a));
  const pagamentos = registrarPagamentos(ctx, o.pagamentos ?? null, o.banco ?? null, o.connecttef ?? null, cobrancaSmartPos, o.bancoDireto ?? null);
  const boletos = registrarBoletos(ctx, o.banco ?? null, (t, u, id) => pagamentos.boletoMercadoPago(t, u, id), o.bancoDireto ?? null);

  /**
   * Aviso na hora do banco (webhook, spec 95 §12 itens 1.6 e 1.7). O endereço é assinado com a chave do cofre (ninguém
   * fabrica) e o conteúdo do aviso NÃO é usado para dar baixa: ele só faz o Gesthor perguntar ao banco agora o que foi
   * pago. Aviso falso ou repetido não paga nada. No máximo uma conferência a cada 20 s por conta; responde 200 na hora.
   */
  const ultimoAviso = new Map<string, number>();
  rota("POST", "/v1/webhooks/banco/:conta/:assinatura", { publica: true }, async (c) => {
    const conta = c.req.param("conta") ?? "", ass = c.req.param("assinatura") ?? "";
    if (!o.bancoDireto || !/^[0-9a-f-]{36}$/i.test(conta)) return c.json({ ok: false }, 404);
    const certa = Buffer.from(assinaturaAviso(o.bancoDireto.chave, conta)), veio = Buffer.from(ass);
    if (certa.length !== veio.length || !timingSafeEqual(certa, veio)) return c.json({ ok: false }, 404);
    const agora = Date.now();
    if (agora - (ultimoAviso.get(conta) ?? 0) > 20_000) {
      ultimoAviso.set(conta, agora);
      void Promise.allSettled([pagamentos.conferirPixBancoPendentes(), boletos.baixarPagos(), pagarDireto.conferirPendentes()]).catch(() => undefined);
    }
    return c.json({ ok: true });
  });
  // alguns bancos testam o endereço com GET antes de cadastrar
  rota("GET", "/v1/webhooks/banco/:conta/:assinatura", { publica: true }, async (c) => c.json({ ok: true }));
  registrarRemessa(ctx, o.banco ?? null);
  registrarPagFor(ctx, o.banco ?? null);
  const conciliacao = registrarConciliacao(ctx, o.banco ?? null, o.bancoDireto ?? null);
  const pagarDireto = registrarPagarDireto(ctx, o.bancoDireto ?? null);
  registrarBalanca(ctx);
  registrarFinanceiro(ctx);
  const fiscalApi = registrarFiscal(ctx, o.fiscal ?? null, o.contingencia ?? null);
  // as ferramentas da IA chamam a própria API por dentro, com o token de quem pergunta
  const ia = registrarIa(ctx, o.ia ?? null, o.roteador ?? null, (r) => Promise.resolve(app.fetch(r)), o.agente ?? null, o.planejador ?? null);
  registrarVendedor(ctx, ia.modeloDa);
  registrarConsultorio(ctx, { modeloDa: ia.modeloDa });
  registrarReparador(ctx, { modeloDa: ia.modeloDa });
  registrarEscolaHorario(ctx, { horario: o.horario ?? null, modeloDa: ia.modeloDa });
  registrarContratosIa(ctx, { modeloDa: ia.modeloDa, salvarTexto: contratos.salvarTexto, nomeDaEmpresa: contratos.nomeDaEmpresa });
  const iaBase = registrarIaBase(ctx, { modeloDa: ia.modeloDa, ...(o.buscarLink ? { buscarLink: o.buscarLink } : {}) });
  const canais = registrarCanais(ctx, o.canais ?? { gateway: null, chave: new Uint8Array(32), urlPublica: "" }, { modeloDa: ia.modeloDa, aprender: iaBase.aprenderDaConversa, criarPedidoCanal: comercial.criarPedidoCanal, criarOrcamentoCanal: comercial.criarOrcamentoCanal, anexoComercial: (t: string, tipo: "pedido" | "orcamento", id: string) => envios.anexoComercial(t, tipo, id), anexoImagem: (b: Uint8Array, n: string) => envios.anexoImagem(b, n), pixDaConversa: pagamentos.pixDaConversa, linkPagamento: pagamentos.linkPagamento, campo, agenda, ...(o.voz?.stt ? { transcrever: async (tenantId: string, url: string, mime: string | null, nome: string | null) => {
    const r = await transcreverAudioDaUrl(o.voz!.stt!, url, mime, nome, o.voz!.stt!.fetch ?? fetch);
    await somarSegundosDeVoz(a, tenantId, r.segundos);
    return r.texto;
  } } : {}) });
  ctx.whatsapp.avisar = canais.avisar;
  ctx.whatsapp.conectado = canais.conectado;
  const regua = registrarRegua(ctx, (t, l, u, v, d, or, cl) => pagamentos.linkPagamento(t, l, u, v, d, or, cl, true));
  registrarPdv(ctx);
  registrarCaixa(ctx);
  registrarCheckout(ctx, o.checkout ?? null);
  // conta: exportar, cancelar assinatura e encerrar (spec 81 itens 25 e 26)
  registrarConta(ctx, { cancelarCakto: o.checkout ? (id) => criarCakto(o.checkout!).cancelarAssinatura(id) : null });
  registrarImpressao(ctx);
  const loja = registrarLoja(ctx, {
    chave: o.pagamentos?.chave ?? o.canais?.chave ?? randomBytes(32),
    base: o.lojaOnline?.base ?? "loja.rangeltech.net",
    url: o.lojaOnline?.url,
    pixSimulado: o.lojaOnline?.pixSimulado ?? false,
    criarPedidoCanal: comercial.criarPedidoCanal,
    faturarPedido: (tx, s, id, e) => comercial.faturarPedido(tx, s, id, e),
    historico: comercial.historico,
    taxaEntregaPropria: delivery.taxaEntregaPropria,
    pagamentos: pagamentos as never,
    modeloDa: ia.modeloDa,
  });
  ctx.ganchos.pedidoPago = loja.pedidoPago;
  const envios = registrarEnvios(ctx, { urlPublica, pdfComercial: comercial.pdf });
  registrarMontador(ctx);
  registrarPainel(ctx, o.painel ?? null, criarCobrancaSmartPos(a, o.smartposCakto ?? null, empresaDoDonoPorEmail(a)));
  ctx.ganchos.notaAutorizada = envios.notaAutorizada;

  return Object.assign(app, { rotas: rotas as readonly RotaRegistrada[], perfisPadrao: PERFIS_PADRAO, exclusivo: { ciclo: exclusivo.ciclo }, regua: regua.executar, lojaOnline: { expirar: loja.expirarTodos, meta: loja.meta, reguas: loja.executarReguas }, delivery: { expirarPagamentos: delivery.expirarPagamentos }, ifood: { ciclo: ifood.ciclo }, avisarCobrancaTeste: () => avisarCobrancaTeste(a, o.correio ?? null, urlPublica), lembrarMontagem: () => lembrarMontagem(a, o.correio ?? null, urlPublica), recorrencias: { gerar: () => gerarRecorrenciasDeTodos(a) }, shape: { sincronizar: shapeSync.deTodos }, bancos: { conferirPix: pagamentos.conferirPixBancoPendentes, emitirBoletos: boletos.emitirPendentes, baixarBoletos: boletos.baixarPagos, baixasAgendadas: boletos.baixasAgendadas, importarExtratos: conciliacao.importarTodas, conferirPagamentos: pagarDireto.conferirPendentes }, notasSefaz: { buscarTodas: fiscalApi.buscarTodasNotasSefaz } });
}

export type AppCaixai = ReturnType<typeof criarApp>;
