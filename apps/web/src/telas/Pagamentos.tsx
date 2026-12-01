import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ComoRecebePix } from "./PixConfig";
import { MeuBanco } from "./MeuBanco";
import { Plus, QrCode, ShieldCheck, Trash2, Wallet } from "lucide-react";
import { useState } from "react";
import { api, ErroApi, type LojaApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Modal } from "../pdv/modais";
import { CobrancaNaTela } from "../ui/Pix";
import { Abas } from "../ui/painel";
import { ABAS_PAGAMENTOS } from "./FormasCaixa";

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

export function Pagamentos() {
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
      <Abas abas={ABAS_PAGAMENTOS} atual="/pagamentos" />
      <Titulo titulo="Pagamentos online" descricao="Pix com QR na tela do caixa e link de pagamento para mandar ao cliente. O dinheiro cai direto na sua conta Mercado Pago." />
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
            <p className="text-sm text-zinc-500">Você entra com o login do Mercado Pago (CPF ou CNPJ) e autoriza o Caixaí. Não precisa de chave de desenvolvedor. Dá para conectar mais de uma e escolher qual usar.</p>
            {!avancado && (
              <button type="button" className="w-fit text-sm text-zinc-500 underline-offset-4 hover:underline" onClick={() => setAvancado(true)}>
                Prefiro colar o Access Token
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
      {lojaAtual && <MeuBanco loja={lojaAtual} dono={!!eu.usuario.dono} />}
      {lojaAtual && <ComoRecebePix loja={lojaAtual} dono={!!eu.usuario.dono} />}
      {ligada && eu.usuario.dono && lojaAtual && <MaquininhaPoint loja={lojaAtual} />}
      <Cartao className="flex items-center justify-between gap-4 p-6">
        <div>
          <p className="font-semibold">Testar uma cobrança</p>
          <p className="text-sm text-zinc-500">Gera um Pix de R$ 1,00 para ver como o cliente recebe.</p>
        </div>
        <Botao variante="secundario" onClick={() => setTeste(true)} disabled={!lojaAtual}>
          <QrCode className="h-4 w-4" aria-hidden /> Gerar Pix de teste
        </Botao>
      </Cartao>
      {teste && lojaAtual && (
        <Modal titulo="Pix de teste" aoFechar={() => setTeste(false)}>
          <CobrancaNaTela
            pedido={{
              tipo: "pix",
              valor: 100,
              descricao: "Teste do Caixaí",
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

function LinhaPoint({ m, n, padrao, caixas, ocupado, aoPadrao, aoSalvar }: { m: Point; n: number; padrao: boolean; caixas: { id: string; nome: string }[]; ocupado: boolean; aoPadrao: () => void; aoSalvar: (nome: string, terminal: string | null) => void }) {
  const [nome, setNome] = useState(m.nome ?? `Maquininha ${n + 1}`);
  const [caixa, setCaixa] = useState<string | null>(m.terminal_id);
  const mudou = nome !== (m.nome ?? `Maquininha ${n + 1}`) || caixa !== m.terminal_id || !m.nome;
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-zinc-500">
          {m.id.split("__")[1] ?? m.id} · {m.modo === "PDV" ? "pronta (modo PDV)" : "mude para modo PDV no app do Mercado Pago"}
        </span>
        <button type="button" role="switch" aria-checked={padrao} onClick={aoPadrao} className={cn("h-9 rounded-full border px-3 text-sm font-medium", padrao ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-600")}>
          {padrao ? "Padrão da loja" : "Usar como padrão"}
        </button>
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
    </div>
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
