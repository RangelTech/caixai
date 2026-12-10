import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ComoRecebePix } from "./PixConfig";
import { MeuBanco } from "./MeuBanco";
import { ConfigPinpad, TesteTef } from "./PinpadTef";
import { Check, ChevronDown, CreditCard, Plus, QrCode, Search, ShieldCheck, Trash2, Wallet } from "lucide-react";
import { useState } from "react";
import { api, ErroApi, type LojaApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Modal } from "../pdv/modais";
import { CobrancaNaTela, QrDoTexto } from "../ui/Pix";
import { Abas } from "../ui/painel";
import { ABAS_PAGAMENTOS } from "./FormasCaixa";
import { ADQUIRENTES_EM_BREVE, MAQUININHAS_COMPATIVEIS, PRECO_MAQUININHA_CENTAVOS, precoMaquininha, procurarMaquininha } from "../ui/maquininhasCompativeis";
import { reais } from "../ui/numeros";

interface Config {
  modo: "mercadopago" | "simulado";
  conta: string | null;
  pode_ligar: boolean;
  /** Conectar com o login do Mercado Pago (sem chave de desenvolvedor). */
  pode_conectar?: boolean;
  conectada?: boolean;
}

/** Volta do login do Mercado Pago: #/pagamentos?mp=conectado|recusado|invalido */
const RETORNO_MP: Record<string, { tipo: "ok" | "erro"; texto: string }> = {
  conectado: { tipo: "ok", texto: "Conta Mercado Pago conectada. O Pix, o cartão e os links passam a cair nela." },
  recusado: { tipo: "erro", texto: "O Mercado Pago não autorizou a conexão. Tente de novo." },
  invalido: { tipo: "erro", texto: "A conexão expirou. Clique em Conectar de novo." },
  desligado: { tipo: "erro", texto: "Conectar pelo Mercado Pago ainda não está ligado. Fale com o suporte." },
};

/** Configurações > Pagamentos online (spec 67 §21.5): o dono liga a conta Mercado Pago que recebe o Pix e os links. */

type AbaPagamentos = "pix" | "maquininhas" | "banco" | "testar";

/** Quadro do topo de cada aba: o que é, para que serve (linguagem simples; termo técnico entre parênteses). */
const EXPLICA: Record<AbaPagamentos, { titulo: string; descricao: string; texto: string }> = {
  pix: {
    titulo: "Pix e link de pagamento",
    descricao: "Receber Pix com QR Code na tela e mandar link de pagamento para o cliente.",
    texto: "O cliente aponta a câmera para o QR no caixa, no totem, na loja online ou no delivery, ou paga pelo link que você manda. O dinheiro cai direto na sua conta e a venda baixa sozinha. Escolha por onde recebe: Mercado Pago ou o seu próprio banco (aba Banco, sem taxa de intermediário).",
  },
  maquininhas: {
    titulo: "Maquininhas",
    descricao: "A maquininha de cartão recebe o valor direto do caixa, sem digitar.",
    texto: "Point do Mercado Pago: grátis. Pinpad (TEF) ligado ao computador do caixa, pelo contrato da loja com a PayGo ou o SiTef. Smart POS (maquininha com tela de 20 bancos: Stone, Cielo, Rede...): R$ 45 por mês cada. O caixa manda o valor, o cliente passa o cartão e a venda fecha sozinha.",
  },
  banco: {
    titulo: "Banco",
    descricao: "Conecte o banco da empresa uma vez e ligue o que ele tem.",
    texto: "Boleto: o boleto sobe sozinho no banco, vai para o cliente e, quando ele paga, o título baixa sozinho (4 vezes ao dia). Pix do banco: o QR sai pelo seu banco. Conferir o extrato (conciliação bancária): o Gesthor lê o extrato e confere com o que foi vendido e pago. Pagar contas pelo banco: paga boletos e fornecedores sem entrar no internet banking.",
  },
  testar: {
    titulo: "Testar",
    descricao: "Cobrança de teste de R$ 1,00 e o roteiro de testes do pinpad (TEF).",
    texto: "Use depois de ligar o Mercado Pago ou o banco: gera um Pix de teste igual ao que o cliente vê. Para o boleto, emita um de valor baixo em Contas a receber.",
  },
};

function QuadroExplica({ aba }: { aba: AbaPagamentos }) {
  return <div className="rounded-2xl border border-zinc-200 bg-zinc-50 px-5 py-4 text-sm leading-relaxed text-zinc-700">{EXPLICA[aba].texto}</div>;
}

/** Resumo do topo (spec 81 item 50): o que está ligado, cada um levando para a aba. */
function ResumoPagamentos({ loja, mp }: { loja: string; mp: string | null }) {
  const pix = useQuery({ queryKey: ["pix-config", loja], queryFn: () => api<{ disponivel: Record<string, boolean>; banco?: { banco: string } | null }>("GET", `/v1/pix/config?loja=${loja}`), retry: false });
  const bancos = useQuery({ queryKey: ["bancos"], queryFn: () => api<{ contas: { id: string; nome: string; boleto?: unknown; extrato?: { ativo: boolean } | null }[] }>("GET", "/v1/bancos"), retry: false });
  const sp = useQuery({ queryKey: ["smartpos", loja], queryFn: () => api<SmartPosLista>("GET", `/v1/pagamentos/smartpos?loja=${loja}`), retry: false });
  const contas = bancos.data?.contas ?? [];
  const nSmart = (sp.data?.maquininhas ?? []).filter((m) => m.ativa).length;
  const itens: { rotulo: string; valor: string; ok: boolean; href: string }[] = [
    { rotulo: "Pix", valor: pix.data?.disponivel?.banco ? "pelo banco" : mp ? `Mercado Pago (${mp})` : pix.data?.disponivel?.chave ? "pela chave (confere à mão)" : "não ligado", ok: !!(pix.data?.disponivel?.banco || mp), href: "#/pagamentos" },
    { rotulo: "Maquininhas", valor: [mp && "Point", nSmart && `${nSmart} Smart POS`].filter(Boolean).join(" · ") || "nenhuma", ok: !!(mp || nSmart), href: "#/pagamentos/maquininhas" },
    { rotulo: "Banco", valor: contas.length ? contas.map((c) => `${c.nome}${c.boleto ? " (boleto" + (c.extrato?.ativo ? " e extrato)" : ")") : c.extrato?.ativo ? " (extrato)" : ""}`).join(" · ") : "nenhum conectado", ok: contas.length > 0, href: "#/pagamentos/banco" },
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {itens.map((i) => (
        <a key={i.rotulo} href={i.href} className="rounded-2xl border border-zinc-200 bg-white px-4 py-3 transition-colors hover:border-zinc-300">
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-zinc-500">
            <span className={cn("size-2 rounded-full", i.ok ? "bg-emerald-500" : "bg-zinc-300")} aria-hidden /> {i.rotulo}
          </div>
          <div className="mt-1 truncate text-sm font-medium text-zinc-900">{i.valor}</div>
        </a>
      ))}
    </div>
  );
}

export function Pagamentos({ aba = "pix" }: { aba?: AbaPagamentos }) {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const lojas = useQuery({
    queryKey: ["lojas"],
    queryFn: () => api<LojaApi[]>("GET", "/v1/lojas").catch(() => [] as LojaApi[]),
  });
  const minhas = (lojas.data ?? []).filter((l) => eu.lojas.includes(l.id) || eu.usuario.dono);
  const [loja, setLoja] = useState<string | null>(null);
  const lojaAtual = loja ?? minhas[0]?.id ?? eu.lojas[0] ?? null;
  const cfg = useQuery({
    queryKey: ["pagamentos-config", lojaAtual],
    queryFn: () => api<Config>("GET", `/v1/pagamentos/config?loja=${lojaAtual}`),
    enabled: !!lojaAtual,
  });
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(() => RETORNO_MP[new URLSearchParams(location.hash.split("?")[1] ?? "").get("mp") ?? ""] ?? null);
  const [avancado, setAvancado] = useState(false);
  const conectar = useMutation({
    mutationFn: () => api<{ url: string }>("POST", "/v1/pagamentos/mp/conectar", { loja: lojaAtual }),
    onSuccess: (r) => void (location.href = r.url),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível abrir o Mercado Pago." }),
  });
  const [teste, setTeste] = useState(false);
  const salvar = useMutation({
    mutationFn: (t: string | null) => api<{ modo: string; conta: string | null }>("PUT", "/v1/pagamentos/config", { loja: lojaAtual, token: t }),
    onSuccess: (r) => {
      setToken("");
      setMsg({
        tipo: "ok",
        texto: r.modo === "mercadopago" ? `Conta ${r.conta ?? ""} ligada. O Pix e os links passam a cair nela.` : "Conta desligada. As cobranças voltam ao modo de teste.",
      });
      atualizar();
    },
    onError: (e) =>
      setMsg({
        tipo: "erro",
        texto: e instanceof ErroApi ? e.message : "Não foi possível salvar.",
      }),
  });
  const contas = useQuery({
    queryKey: ["pagamentos-contas", lojaAtual],
    queryFn: () => api<{ contas: { id: string; conexao: string; conta: string | null }[]; escolhida: string | null; pode_conectar: boolean; pode_ligar: boolean }>("GET", `/v1/pagamentos/contas?loja=${lojaAtual}`),
    enabled: !!lojaAtual,
  });
  const atualizar = () => {
    for (const k of ["pagamentos-contas", "pagamentos-config", "pagamentos-status", "terminais"]) void qc.invalidateQueries({ queryKey: [k] });
  };
  const escolher = useMutation({
    mutationFn: (id: string | null) => api("PUT", "/v1/pagamentos/escolha", { loja: lojaAtual, conta_id: id }),
    onSuccess: (_r, id) => (setMsg({ tipo: "ok", texto: id ? "Pronto: o sistema todo passa a receber nesta conta." : "Pronto: o sistema só registra as formas de pagamento (sem QR nem link)." }), atualizar()),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível trocar a conta." }),
  });
  const remover = useMutation({
    mutationFn: (id: string) => api("DELETE", `/v1/pagamentos/contas/${id}`),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Conta removida." }), atualizar()),
  });
  const ligada = !!contas.data?.escolhida;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Abas abas={ABAS_PAGAMENTOS} atual={aba === "pix" ? "/pagamentos" : `/pagamentos/${aba}`} />
      <Titulo titulo={EXPLICA[aba].titulo} descricao={EXPLICA[aba].descricao} />
      {minhas.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Loja">
          {minhas.map((l) => (
            <button
              key={l.id}
              onClick={() => setLoja(l.id)}
              className={cn("rounded-full border px-4 py-2 text-sm transition-colors", l.id === lojaAtual ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:border-zinc-300")}
            >
              {l.nome}
            </button>
          ))}
        </div>
      )}
      {lojaAtual && <ResumoPagamentos loja={lojaAtual} mp={ligada ? (contas.data?.contas.find((c) => c.id === contas.data?.escolhida)?.conta ?? "conta") : null} />}
      <QuadroExplica aba={aba} />
      {aba === "pix" && (
      <Cartao className="flex flex-col gap-5 p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-zinc-100">
              <Wallet className="h-5 w-5 text-zinc-600" aria-hidden />
            </span>
            <div>
              <p className="font-semibold">Conta que recebe os pagamentos</p>
              <p className="text-sm text-zinc-500">Vale para o sistema todo: caixa, contas a receber, pedidos, delivery e totem.</p>
            </div>
          </div>
          <Selo tom={ligada ? "marca" : "neutro"}>{ligada ? "Recebendo" : "Só registro"}</Selo>
        </div>
        <div className="flex flex-col gap-2" role="radiogroup" aria-label="Conta de pagamento em uso">
          <OpcaoConta
            marcada={!contas.data?.escolhida}
            titulo="Nenhuma: só registrar"
            detalhe="Uso a minha maquininha (de qualquer banco). O sistema só anota se foi Pix, cartão ou dinheiro, para os relatórios."
            podeMarcar={eu.usuario.dono}
            aoMarcar={() => escolher.mutate(null)}
          />
          {(contas.data?.contas ?? []).map((ct) => (
            <OpcaoConta
              key={ct.id}
              marcada={contas.data?.escolhida === ct.id}
              titulo={`Mercado Pago · ${ct.conta ?? "conta"}`}
              detalhe={ct.conexao === "oauth" ? "Conectada pelo login do Mercado Pago. Pix com QR, link e cartão caem nesta conta." : "Ligada pelo Access Token. Pix com QR, link e cartão caem nesta conta."}
              podeMarcar={eu.usuario.dono}
              aoMarcar={() => escolher.mutate(ct.id)}
              aoRemover={eu.usuario.dono ? () => remover.mutate(ct.id) : undefined}
            />
          ))}
        </div>
        {eu.usuario.dono && contas.data?.pode_conectar && (
          <div className="flex flex-col gap-3">
            <Botao tamanho="lg" variante={(contas.data?.contas.length ?? 0) > 0 ? "secundario" : "primario"} carregando={conectar.isPending} onClick={() => (setMsg(null), conectar.mutate())}>
              <Plus className="h-4 w-4" aria-hidden /> Conectar conta Mercado Pago
            </Botao>
            <p className="text-sm text-zinc-500">Você entra com o login do Mercado Pago (CPF ou CNPJ) e autoriza o Gesthor. Não precisa de chave de desenvolvedor. Dá para conectar mais de uma e escolher qual usar.</p>
            {!avancado && (
              <button type="button" className="w-fit text-sm text-zinc-500 underline-offset-4 hover:underline" onClick={() => setAvancado(true)}>
                Opções avançadas: colar o Access Token
              </button>
            )}
          </div>
        )}
        {eu.usuario.dono && (!contas.data?.pode_conectar || avancado) && (
          <>
            <Campo
              rotulo="Access Token de produção"
              placeholder="APP_USR-..."
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="off"
              ajuda="No Mercado Pago: Seu negócio → Configurações → Credenciais → Credenciais de produção. Copie o Access Token e cole aqui."
            />
            <Botao tamanho="lg" carregando={salvar.isPending} disabled={token.trim().length < 20 || contas.data?.pode_ligar === false} onClick={() => salvar.mutate(token.trim())}>
              Ligar esta conta
            </Botao>
            <p className="flex items-center gap-2 text-xs text-zinc-400">
              <ShieldCheck className="h-4 w-4" aria-hidden /> O token fica guardado cifrado e nunca aparece de novo na tela.
            </p>
          </>
        )}
        {!eu.usuario.dono && <Aviso tipo="info">Só o dono da empresa escolhe a conta que recebe os pagamentos.</Aviso>}
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      </Cartao>
      )}
      {aba === "pix" && lojaAtual && <ComoRecebePix loja={lojaAtual} dono={!!eu.usuario.dono} />}
      {aba === "banco" && lojaAtual && <MeuBanco loja={lojaAtual} dono={!!eu.usuario.dono} />}
      {aba === "maquininhas" && !ligada && <Aviso tipo="info">A Point do Mercado Pago aparece aqui depois de ligar a conta Mercado Pago na aba Pix e link de pagamento.</Aviso>}
      {aba === "maquininhas" && ligada && eu.usuario.dono && lojaAtual && <MaquininhaPoint loja={lojaAtual} />}
      {aba === "maquininhas" && eu.usuario.dono && lojaAtual && <SmartPos loja={lojaAtual} />}
      {aba === "maquininhas" && eu.usuario.dono && lojaAtual && <ConfigPinpad loja={lojaAtual} />}
      {aba === "testar" && eu.usuario.dono && <TesteTef />}
      {aba === "testar" && (
      <Cartao className="flex items-center justify-between gap-4 p-6">
        <div>
          <p className="font-semibold">Testar uma cobrança</p>
          <p className="text-sm text-zinc-500">Gera um Pix de R$ 1,00 para ver como o cliente recebe.</p>
        </div>
        <Botao variante="secundario" onClick={() => setTeste(true)} disabled={!lojaAtual}>
          <QrCode className="h-4 w-4" aria-hidden /> Gerar Pix de teste
        </Botao>
      </Cartao>
      )}
      {teste && lojaAtual && (
        <Modal titulo="Pix de teste" aoFechar={() => setTeste(false)}>
          <CobrancaNaTela
            pedido={{
              tipo: "pix",
              valor: 100,
              descricao: "Teste do Gesthor",
              origem_tipo: "avulsa",
            }}
            aoVoltar={() => setTeste(false)}
            aoPago={() => setTeste(false)}
          />
        </Modal>
      )}
    </div>
  );
}

type Point = { id: string; modo: string | null; nome: string | null; terminal_id: string | null };

/**
 * Maquininhas Point da conta. Cada uma ganha um nome e pode ficar presa a um caixa instalado (caixa 1 na Point X,
 * caixa 2 na Point Y). Totem e telas no navegador escolhem a sua na primeira cobrança e o aparelho lembra.
 * A "padrão da loja" é a usada quando nada disso foi definido.
 */
function MaquininhaPoint({ loja }: { loja: string }) {
  const qc = useQueryClient();
  const t = useQuery({ queryKey: ["terminais", loja], queryFn: () => api<{ terminais: Point[]; escolhido: string | null; caixas: { id: string; nome: string }[] }>("GET", `/v1/pagamentos/terminais?loja=${loja}`), retry: false });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const atualizar = () => (void qc.invalidateQueries({ queryKey: ["terminais"] }), void qc.invalidateQueries({ queryKey: ["pagamentos-status"] }), void qc.invalidateQueries({ queryKey: ["maquininhas"] }));
  const padrao = useMutation({
    mutationFn: (id: string | null) => api("PUT", "/v1/pagamentos/point", { loja, terminal_id: id }),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Maquininha padrão da loja atualizada." }), atualizar()),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível." }),
  });
  const salvar = useMutation({
    mutationFn: (v: { id: string; nome: string; terminal_id: string | null }) => api("PUT", `/v1/pagamentos/maquininhas/${encodeURIComponent(v.id)}`, { loja, nome: v.nome, terminal_id: v.terminal_id }),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Maquininha salva." }), atualizar()),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível." }),
  });
  const lista = t.data?.terminais ?? [];
  return (
    <Cartao className="flex flex-col gap-4 p-6">
      <div>
        <p className="font-semibold">Maquininhas Point</p>
        <p className="text-sm text-zinc-500">
          O valor vai para a maquininha e a venda fecha sozinha quando o cartão passa. Dê um nome a cada uma e diga qual caixa usa qual. Totem e tablets escolhem a deles na primeira cobrança (o aparelho lembra).
        </p>
      </div>
      {t.isError && <Aviso>Não deu para listar as maquininhas da conta.</Aviso>}
      {t.data && lista.length === 0 && <Aviso tipo="info">Nenhuma maquininha Point nesta conta. Vincule a maquininha no app do Mercado Pago e volte aqui.</Aviso>}
      {lista.map((m, n) => (
        <LinhaPoint key={m.id} m={m} n={n} padrao={t.data?.escolhido === m.id} caixas={t.data?.caixas ?? []} ocupado={salvar.isPending || padrao.isPending} aoPadrao={() => padrao.mutate(t.data?.escolhido === m.id ? null : m.id)} aoSalvar={(nome, terminal_id) => salvar.mutate({ id: m.id, nome, terminal_id })} />
      ))}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
    </Cartao>
  );
}

function LinhaPoint({ m, n, padrao, caixas, ocupado, aoPadrao, aoSalvar, rotulo, extra }: { m: Point; n: number; padrao?: boolean; caixas: { id: string; nome: string }[]; ocupado: boolean; aoPadrao?: () => void; aoSalvar: (nome: string, terminal: string | null) => void; rotulo?: string; extra?: React.ReactNode }) {
  const [nome, setNome] = useState(m.nome ?? `Maquininha ${n + 1}`);
  const [caixa, setCaixa] = useState<string | null>(m.terminal_id);
  const mudou = nome !== (m.nome ?? `Maquininha ${n + 1}`) || caixa !== m.terminal_id || !m.nome;
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-zinc-500">{rotulo ?? `${m.id.split("__")[1] ?? m.id} · ${m.modo === "PDV" ? "pronta (modo PDV)" : "mude para modo PDV no app do Mercado Pago"}`}</span>
        {aoPadrao && (
          <button type="button" role="switch" aria-checked={!!padrao} onClick={aoPadrao} className={cn("h-9 rounded-full border px-3 text-sm font-medium", padrao ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-600")}>
            {padrao ? "Padrão da loja" : "Usar como padrão"}
          </button>
        )}
      </div>
      <Campo rotulo="Nome" value={nome} placeholder="Ex.: Caixa 1, Totem" onChange={(e) => setNome(e.target.value)} />
      {caixas.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-zinc-800">Caixa instalado que usa esta maquininha</span>
          <div className="flex flex-wrap gap-2">
            {[{ id: null as string | null, nome: "Nenhum" }, ...caixas].map((c) => (
              <button key={c.id ?? "nenhum"} type="button" aria-pressed={caixa === c.id} onClick={() => setCaixa(c.id)} className={cn("h-11 rounded-xl border px-4 text-sm font-medium", caixa === c.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700")}>
                {c.nome}
              </button>
            ))}
          </div>
        </div>
      )}
      {mudou && (
        <Botao carregando={ocupado} disabled={!nome.trim()} onClick={() => aoSalvar(nome.trim(), caixa)}>
          Salvar
        </Botao>
      )}
      {extra}
    </div>
  );
}

type SmartPosLista = {
  disponivel: boolean;
  conectada: boolean;
  /** cobrança de R$ 45/mês por maquininha (spec 81 itens 18 a 23); null = não cobra neste servidor */
  cobranca?: { ligada: boolean; pagas: number; em_uso: number; preco: number; link: string | null } | null;
  teste: boolean;
  maquininhas: { point_id: string; nome: string; terminal_id: string | null; smartpos_id: string | null; adquirente: string | null; ativa: boolean }[];
  caixas: { id: string; nome: string }[];
};


/**
 * Smart POS de qualquer adquirente (ConnectTEF): a loja conecta o CNPJ, pede a liberação do aplicativo na maquininha
 * e lê o QR desta tela com ela. A partir daí o caixa, as contas a receber, os pedidos e o totem mandam o valor direto.
 */
function SmartPos({ loja }: { loja: string }) {
  const qc = useQueryClient();
  const [qr, setQr] = useState<string | null>(null);
  const [pedir, setPedir] = useState(false);
  const [testar, setTestar] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const q = useQuery({ queryKey: ["smartpos", loja], queryFn: () => api<SmartPosLista>("GET", `/v1/pagamentos/smartpos?loja=${loja}`), retry: false, refetchInterval: qr ? 4000 : false });
  const atualizar = () => ["smartpos", "pagamentos-status", "maquininhas"].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
  const erro = (e: unknown) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível falar com as maquininhas agora." });
  const conectar = useMutation({ mutationFn: () => api("POST", "/v1/pagamentos/smartpos/conectar", {}), onSuccess: () => (setMsg({ tipo: "ok", texto: "Empresa conectada. Agora ligue as maquininhas." }), atualizar()), onError: erro });
  const gerarQr = useMutation({
    mutationFn: () => api<{ qr_code: string }>("POST", "/v1/pagamentos/smartpos/qrcode", { loja }),
    onSuccess: (r) => (setMsg(null), setQr(r.qr_code)),
    onError: (e) => (e instanceof ErroApi && e.codigo === "smartpos_sem_assinatura" ? setMsg({ tipo: "erro", texto: "Para ligar mais uma maquininha, pague a assinatura dela (R$ 45 por mês) no botão acima. Assim que o pagamento cair, o QR libera." }) : erro(e)),
  });
  const salvar = useMutation({
    mutationFn: (v: { id: string; nome: string; terminal_id: string | null }) => api("PUT", `/v1/pagamentos/maquininhas/${encodeURIComponent(v.id)}`, { loja, nome: v.nome, terminal_id: v.terminal_id }),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Maquininha salva." }), atualizar()),
    onError: erro,
  });
  const remover = useMutation({ mutationFn: (id: string) => api("DELETE", `/v1/pagamentos/maquininhas/${encodeURIComponent(id)}`), onSuccess: () => (setMsg({ tipo: "ok", texto: "Maquininha retirada desta loja." }), atualizar()), onError: erro });
  const d = q.data;
  const qtd = d?.maquininhas.length ?? 0;
  // chegou maquininha nova enquanto o QR estava aberto: fecha
  const [qtdNoQr, setQtdNoQr] = useState(0);
  if (qr && qtd > qtdNoQr) {
    setQr(null);
    setMsg({ tipo: "ok", texto: "Maquininha ligada. Dê um nome e escolha o caixa dela." });
  }
  if (q.isLoading) return null;
  if (!d?.disponivel) return null;
  const cob = d.cobranca;
  return (
    <Cartao className="flex flex-col gap-5 p-6">
      {cob?.ligada && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-zinc-50 px-4 py-3 text-sm">
          <span>
            <strong>{cob.pagas}</strong> maquininha(s) paga(s) · {cob.em_uso} em uso · {reais(cob.preco)} por mês cada (cobrança separada na Cakto, dá para cancelar tirando a maquininha)
          </span>
          {cob.link && (
            <a href={cob.link} target="_blank" rel="noreferrer" className="flex h-10 items-center rounded-xl bg-zinc-900 px-4 font-medium text-white">
              Pagar mais uma ({reais(cob.preco)}/mês)
            </a>
          )}
        </div>
      )}
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-zinc-100">
            <CreditCard className="h-5 w-5 text-zinc-600" aria-hidden />
          </span>
          <div>
            <p className="font-semibold">Maquininhas Smart POS</p>
            <p className="text-sm text-zinc-500">Stone, Cielo, Rede, Getnet, PagBank, Mercado Pago, Sicredi e outras. O valor sai do caixa direto para a maquininha, sem digitar, e a venda fecha quando o cartão aprova.</p>
          </div>
        </div>
        <span className="shrink-0 whitespace-nowrap">
          <Selo tom={d.conectada && qtd > 0 ? "marca" : "neutro"}>{!d.conectada ? "Não conectada" : qtd ? `${qtd} ligada${qtd > 1 ? "s" : ""}` : "Conectada"}</Selo>
        </span>
      </div>
      {d.teste && <Aviso tipo="info">Ambiente de homologação: as maquininhas são simuladas (uma aprova, a outra recusa).</Aviso>}
      {!d.conectada ? (
        <div className="flex flex-col gap-3">
          <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-zinc-600">
            <li>Conecte a empresa (usa o CNPJ do cadastro).</li>
            <li>Peça a liberação do aplicativo para a sua adquirente.</li>
            <li>Abra o aplicativo ConnectTEF na maquininha e leia o QR desta tela.</li>
          </ol>
          <Botao tamanho="lg" carregando={conectar.isPending} onClick={() => (setMsg(null), conectar.mutate())}>
            <Plus className="h-4 w-4" aria-hidden /> Conectar minhas maquininhas
          </Botao>
        </div>
      ) : (
        <>
          {d.maquininhas.map((m, n) => (
            <div key={m.point_id} className="flex flex-col gap-2">
              <LinhaPoint
                m={{ id: m.point_id, modo: "PDV", nome: m.nome, terminal_id: m.terminal_id }}
                n={n}
                rotulo={`${m.adquirente ?? "Smart POS"} · ${m.smartpos_id ?? ""}${m.ativa ? "" : " · não encontrada na ConnectTEF"}`}
                caixas={d.caixas}
                ocupado={salvar.isPending}
                aoSalvar={(nome, terminal_id) => salvar.mutate({ id: m.point_id, nome, terminal_id })}
                extra={
                  <div className="flex gap-2">
                    <Botao variante="secundario" onClick={() => setTestar(m.point_id)}>
                      Cobrar R$ 1,00 de teste
                    </Botao>
                    <Botao variante="fantasma" carregando={remover.isPending} onClick={() => window.confirm(`Retirar ${m.nome} desta loja?`) && remover.mutate(m.point_id)}>
                      <Trash2 className="h-4 w-4" aria-hidden /> Retirar
                    </Botao>
                  </div>
                }
              />
            </div>
          ))}
          {qr ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-zinc-200 p-6 text-center">
              <QrDoTexto texto={qr} base64={null} />
              <p className="text-[15px] font-semibold">Abra o aplicativo ConnectTEF na maquininha e leia este QR</p>
              <p className="text-sm text-zinc-500">A maquininha aparece aqui sozinha, em poucos segundos.</p>
              <Botao variante="fantasma" onClick={() => setQr(null)}>
                Fechar
              </Botao>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Botao carregando={gerarQr.isPending} onClick={() => (setQtdNoQr(qtd), gerarQr.mutate())}>
                <QrCode className="h-4 w-4" aria-hidden /> Ligar uma maquininha
              </Botao>
              <Botao variante="secundario" onClick={() => setPedir(true)}>
                O aplicativo não está na maquininha
              </Botao>
            </div>
          )}
        </>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <Compativeis />
      <p className="text-xs text-zinc-400">As taxas do cartão continuam as do seu contrato com a adquirente. O Gesthor não passa a mão no dinheiro: ele cai direto na sua conta.</p>
      {pedir && <PedirLiberacao loja={loja} aoFechar={(ok) => (setPedir(false), ok && setMsg({ tipo: "ok", texto: "Pedido enviado. Avisamos quando o aplicativo estiver liberado na sua maquininha." }))} />}
      {testar && (
        <Modal titulo="Teste na maquininha" aoFechar={() => setTestar(null)}>
          <CobrancaNaTela pedido={{ tipo: "point", valor: 100, descricao: "Teste do Gesthor", origem_tipo: "avulsa", point_id: testar }} aoVoltar={() => setTestar(null)} aoPago={() => (setTestar(null), setMsg({ tipo: "ok", texto: "Teste aprovado: a maquininha está pronta para o caixa." }))} />
        </Modal>
      )}
    </Cartao>
  );
}

/**
 * Maquininhas que funcionam com o Gesthor, por adquirente, com busca pelo modelo da etiqueta. Fechada por padrão:
 * quem já tem a maquininha ligada não precisa dela; quem vai comprar ou trocar confere antes.
 */
function Compativeis() {
  const [aberta, setAberta] = useState(true);
  const [busca, setBusca] = useState("");
  const lista = procurarMaquininha(busca);
  return (
    <div className="rounded-2xl border border-zinc-200">
      <button type="button" aria-expanded={aberta} onClick={() => setAberta(!aberta)} className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-sm font-medium text-zinc-800">
        <span>Maquininhas compatíveis e quanto custa</span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-zinc-500 transition-transform duration-200", aberta && "rotate-180")} aria-hidden />
      </button>
      {aberta && (
        <div className="flex flex-col gap-4 border-t border-zinc-200 p-4">
          <div className="grid items-center gap-4 rounded-2xl bg-zinc-50 p-4 sm:grid-cols-[140px_1fr]">
            <img src="/site/maq_smartpos.webp" alt="Maquininha smart com tela" loading="lazy" className="mx-auto h-36 w-36 rounded-xl object-contain" />
            <div className="flex flex-col gap-2">
              <div className="text-[15px] font-semibold text-zinc-900">Quanto custa ligar a maquininha no Gesthor</div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-xl border border-emerald-200 bg-white p-3">
                  <div className="text-xs text-zinc-500">Mercado Pago (Point)</div>
                  <div className="text-xl font-bold text-emerald-700">R$ 0</div>
                  <div className="text-xs text-zinc-500">integração própria, sem custo no Gesthor</div>
                </div>
                <div className="rounded-xl border border-zinc-200 bg-white p-3">
                  <div className="text-xs text-zinc-500">Outras maquininhas smart</div>
                  <div className="text-xl font-bold text-zinc-900">{reais(PRECO_MAQUININHA_CENTAVOS)} <span className="text-sm font-normal text-zinc-500">por mês</span></div>
                  <div className="text-xs text-zinc-500">por maquininha que vendeu no mês; parada não paga</div>
                </div>
              </div>
              <p className="text-xs text-zinc-500">A taxa do cartão continua a do seu contrato com a adquirente. O valor sai junto com a mensalidade do Gesthor.</p>
            </div>
          </div>
          <p className="text-sm text-zinc-500">Precisa ser uma maquininha smart, com tela e loja de aplicativos. O modelo vem na etiqueta atrás dela. Vai comprar ou trocar? Confira aqui antes.</p>
          <label className="relative block">
            <span className="sr-only">Procurar adquirente ou modelo</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Procure: Stone, P2, L400…" className="h-11 w-full rounded-xl border border-zinc-200 bg-white pr-3 pl-9 text-[15px] outline-none focus:border-zinc-400 focus:ring-4 focus:ring-zinc-100" />
          </label>
          {lista.length ? (
            <ul className="grid gap-3 sm:grid-cols-2">
              {lista.map((a) => (
                <li key={a.nome} className="flex flex-col gap-2 rounded-xl bg-zinc-50 p-3">
                  <span className="flex items-center justify-between gap-2 text-sm font-semibold text-zinc-900">
                    <span className="flex items-center gap-2"><Check className="h-4 w-4 text-emerald-600" aria-hidden /> {a.nome}</span>
                    <span className={cn("rounded-full px-2 py-0.5 text-xs", precoMaquininha(a.nome) === 0 ? "bg-emerald-100 text-emerald-800" : "bg-zinc-200 text-zinc-700")}>{precoMaquininha(a.nome) === 0 ? "R$ 0" : `${reais(precoMaquininha(a.nome))}/mês`}</span>
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {a.modelos.map((m) => (
                      <span key={m} className="rounded-lg border border-zinc-200 bg-white px-2 py-0.5 text-xs text-zinc-700">
                        {m}
                      </span>
                    ))}
                  </span>
                  {a.passos && <span className="text-xs text-zinc-500">Na instalação, {a.passos}.</span>}
                </li>
              ))}
            </ul>
          ) : (
            <Aviso tipo="info">Esse modelo não está na lista. Peça a liberação mesmo assim: a gente confere com a adquirente e responde antes de você comprar.</Aviso>
          )}
          <p className="text-xs text-zinc-400">Chegando em breve: {ADQUIRENTES_EM_BREVE.join(", ")}.</p>
        </div>
      )}
    </div>
  );
}

function PedirLiberacao({ loja, aoFechar }: { loja: string; aoFechar: (ok: boolean) => void }) {
  const [adq, setAdq] = useState("Stone");
  const [modelo, setModelo] = useState("");
  const [qtd, setQtd] = useState("1");
  const [contato, setContato] = useState("");
  const enviar = useMutation({ mutationFn: () => api("POST", "/v1/pagamentos/smartpos/liberacao", { loja, adquirente: adq, modelo, quantidade: Math.max(1, Number(qtd) || 1), contato }), onSuccess: () => aoFechar(true) });
  const daAdq = MAQUININHAS_COMPATIVEIS.find((a) => a.nome === adq);
  const opcao = (ativo: boolean) => cn("h-11 rounded-xl border px-4 text-sm font-medium transition-colors", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300");
  return (
    <Modal titulo="Liberar o aplicativo na maquininha" aoFechar={() => aoFechar(false)}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-zinc-500">Cada adquirente libera o aplicativo ConnectTEF na sua maquininha. A gente faz o pedido por você e avisa quando estiver pronto. O prazo depende da adquirente.</p>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-zinc-800">Adquirente</span>
          <div className="flex flex-wrap gap-2">
            {[...MAQUININHAS_COMPATIVEIS.map((a) => a.nome), "Outra"].map((a) => (
              <button key={a} type="button" aria-pressed={adq === a} onClick={() => (setAdq(a), setModelo(""))} className={opcao(adq === a)}>
                {a}
              </button>
            ))}
          </div>
        </div>
        {daAdq ? (
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-zinc-800">Modelo da maquininha</span>
            <div className="flex flex-wrap gap-2">
              {daAdq.modelos.map((m) => (
                <button key={m} type="button" aria-pressed={modelo === m} onClick={() => setModelo(m)} className={opcao(modelo === m)}>
                  {m}
                </button>
              ))}
            </div>
            <span className="text-xs text-zinc-500">O modelo vem na etiqueta atrás da maquininha.{daAdq.passos ? ` Na ${daAdq.nome}, a instalação ${daAdq.passos}.` : ""}</span>
          </div>
        ) : (
          <>
            <Campo rotulo="Adquirente e modelo" placeholder="Ex.: PicPay, Q92" value={modelo} onChange={(e) => setModelo(e.target.value)} ajuda="Conferimos com a ConnectTEF e respondemos antes de você comprar." />
          </>
        )}
        <Campo rotulo="Quantas maquininhas" inputMode="numeric" value={qtd} onChange={(e) => setQtd(e.target.value.replace(/\D/g, ""))} />
        <Campo rotulo="WhatsApp para avisarmos" placeholder="(62) 99999-0000" value={contato} onChange={(e) => setContato(e.target.value)} autoComplete="tel" />
        {enviar.isError && <Aviso>{enviar.error instanceof ErroApi ? enviar.error.message : "Não foi possível enviar."}</Aviso>}
        <Botao tamanho="lg" carregando={enviar.isPending} disabled={!modelo.trim()} onClick={() => enviar.mutate()}>
          Pedir a liberação
        </Botao>
      </div>
    </Modal>
  );
}

/** Cartão de escolha (rádio grande, bom para toque): a conta marcada é a que o sistema usa. */
function OpcaoConta({ marcada, titulo, detalhe, podeMarcar, aoMarcar, aoRemover }: { marcada: boolean; titulo: string; detalhe: string; podeMarcar: boolean; aoMarcar: () => void; aoRemover?: (() => void) | undefined }) {
  return (
    <div className={cn("flex items-start gap-3 rounded-2xl border p-4 transition-colors", marcada ? "border-zinc-900 bg-zinc-50" : "border-zinc-200 bg-white")}>
      <button type="button" role="radio" aria-checked={marcada} disabled={!podeMarcar} onClick={aoMarcar} className="flex min-h-11 flex-1 items-start gap-3 text-left disabled:cursor-default">
        <span className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2", marcada ? "border-zinc-900" : "border-zinc-300")} aria-hidden>
          {marcada && <span className="size-2.5 rounded-full bg-zinc-900" />}
        </span>
        <span>
          <span className="block text-[15px] font-semibold">{titulo}</span>
          <span className="block text-sm text-zinc-500">{detalhe}</span>
        </span>
      </button>
      {aoRemover && !marcada && (
        <button type="button" onClick={aoRemover} className="flex size-11 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700" aria-label={`Remover ${titulo}`}>
          <Trash2 className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}
