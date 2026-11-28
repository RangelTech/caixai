import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, QrCode, ShieldCheck, Trash2, Wallet } from "lucide-react";
import { useState } from "react";
import { api, ErroApi, type LojaApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Modal } from "../pdv/modais";
import { CobrancaNaTela } from "../ui/Pix";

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

/** Maquininha Point da loja: escolhida por toque entre as da conta (precisam estar em modo PDV). */
function MaquininhaPoint({ loja }: { loja: string }) {
  const qc = useQueryClient();
  const t = useQuery({ queryKey: ["terminais", loja], queryFn: () => api<{ terminais: { id: string; modo: string | null }[]; escolhido: string | null }>("GET", `/v1/pagamentos/terminais?loja=${loja}`), retry: false });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const escolher = useMutation({
    mutationFn: (id: string | null) => api("PUT", "/v1/pagamentos/point", { loja, terminal_id: id }),
    onSuccess: (_r, id) => (setMsg({ tipo: "ok", texto: id ? "Maquininha ligada ao caixa. No pagamento em cartão aparece \"Cobrar na maquininha\"." : "Maquininha desligada do caixa." }), void qc.invalidateQueries({ queryKey: ["terminais"] }), void qc.invalidateQueries({ queryKey: ["pagamentos-status"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível." }),
  });
  return (
    <Cartao className="flex flex-col gap-4 p-6">
      <div>
        <p className="font-semibold">Maquininha Point</p>
        <p className="text-sm text-zinc-500">O caixa manda o valor para a maquininha e a venda fecha sozinha quando o cartão passa.</p>
      </div>
      {t.isError && <Aviso>Não deu para listar as maquininhas da conta.</Aviso>}
      {t.data && t.data.terminais.length === 0 && <Aviso tipo="info">Nenhuma maquininha Point nesta conta. Vincule a maquininha no app do Mercado Pago e volte aqui.</Aviso>}
      <div className="flex flex-wrap gap-2">
        {(t.data?.terminais ?? []).map((m) => (
          <button key={m.id} type="button" onClick={() => escolher.mutate(m.id === t.data?.escolhido ? null : m.id)} className={cn("rounded-xl border px-4 py-3 text-left text-sm transition-colors", m.id === t.data?.escolhido ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:border-zinc-300")}>
            <span className="block font-medium">{m.id.split("__")[1] ?? m.id}</span>
            <span className={cn("block text-xs", m.id === t.data?.escolhido ? "text-zinc-300" : "text-zinc-500")}>{m.id === t.data?.escolhido ? "Ligada a este caixa" : m.modo === "PDV" ? "Pronta (modo PDV)" : "Mude para modo PDV no app"}</span>
          </button>
        ))}
      </div>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
    </Cartao>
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
