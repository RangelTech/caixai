import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QrCode, ShieldCheck, Wallet } from "lucide-react";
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
}

/** Configurações > Pagamentos online (spec 67 §21.5): o dono liga a conta Mercado Pago que recebe o Pix e os links. */
export function Pagamentos() {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const lojas = useQuery({
    queryKey: ["lojas"],
    queryFn: () =>
      api<LojaApi[]>("GET", "/v1/lojas").catch(() => [] as LojaApi[]),
  });
  const minhas = (lojas.data ?? []).filter(
    (l) => eu.lojas.includes(l.id) || eu.usuario.dono,
  );
  const [loja, setLoja] = useState<string | null>(null);
  const lojaAtual = loja ?? minhas[0]?.id ?? eu.lojas[0] ?? null;
  const cfg = useQuery({
    queryKey: ["pagamentos-config", lojaAtual],
    queryFn: () =>
      api<Config>("GET", `/v1/pagamentos/config?loja=${lojaAtual}`),
    enabled: !!lojaAtual,
  });
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(
    null,
  );
  const [teste, setTeste] = useState(false);
  const salvar = useMutation({
    mutationFn: (t: string | null) =>
      api<{ modo: string; conta: string | null }>(
        "PUT",
        "/v1/pagamentos/config",
        { loja: lojaAtual, token: t },
      ),
    onSuccess: (r) => {
      setToken("");
      setMsg({
        tipo: "ok",
        texto:
          r.modo === "mercadopago"
            ? `Conta ${r.conta ?? ""} ligada. O Pix e os links passam a cair nela.`
            : "Conta desligada. As cobranças voltam ao modo de teste.",
      });
      void qc.invalidateQueries({ queryKey: ["pagamentos-config"] });
    },
    onError: (e) =>
      setMsg({
        tipo: "erro",
        texto: e instanceof ErroApi ? e.message : "Não foi possível salvar.",
      }),
  });
  const ligada = cfg.data?.modo === "mercadopago";

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Titulo
        titulo="Pagamentos online"
        descricao="Pix com QR na tela do caixa e link de pagamento para mandar ao cliente. O dinheiro cai direto na sua conta Mercado Pago."
      />
      {minhas.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Loja">
          {minhas.map((l) => (
            <button
              key={l.id}
              onClick={() => setLoja(l.id)}
              className={cn(
                "rounded-full border px-4 py-2 text-sm transition-colors",
                l.id === lojaAtual
                  ? "border-zinc-900 bg-zinc-900 text-white"
                  : "border-zinc-200 hover:border-zinc-300",
              )}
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
              <p className="font-semibold">Mercado Pago</p>
              <p className="text-sm text-zinc-500">
                {ligada
                  ? `Recebendo na conta ${cfg.data?.conta ?? ""}`
                  : "Modo teste: as cobranças não recebem dinheiro de verdade."}
              </p>
            </div>
          </div>
          <Selo tom={ligada ? "marca" : "alerta"}>
            {ligada ? "Ligada" : "Modo teste"}
          </Selo>
        </div>
        {eu.usuario.dono ? (
          <>
            <Campo
              rotulo={
                ligada ? "Trocar o Access Token" : "Access Token de produção"
              }
              placeholder="APP_USR-..."
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="off"
              ajuda="No Mercado Pago: Seu negócio → Configurações → Credenciais → Credenciais de produção. Copie o Access Token e cole aqui."
            />
            <div className="flex flex-wrap gap-2">
              <Botao
                tamanho="lg"
                carregando={salvar.isPending}
                disabled={
                  token.trim().length < 20 || cfg.data?.pode_ligar === false
                }
                onClick={() => salvar.mutate(token.trim())}
              >
                {ligada ? "Trocar conta" : "Ligar conta"}
              </Botao>
              {ligada && (
                <Botao
                  variante="perigo"
                  tamanho="lg"
                  onClick={() => salvar.mutate(null)}
                >
                  Desligar
                </Botao>
              )}
            </div>
            {cfg.data?.pode_ligar === false && (
              <Aviso tipo="info">
                Este servidor ainda não está preparado para guardar credenciais
                de pagamento. Fale com o suporte.
              </Aviso>
            )}
            <p className="flex items-center gap-2 text-xs text-zinc-400">
              <ShieldCheck className="h-4 w-4" aria-hidden /> O token fica
              guardado cifrado e nunca aparece de novo na tela.
            </p>
          </>
        ) : (
          <Aviso tipo="info">
            Só o dono da empresa liga a conta que recebe os pagamentos.
          </Aviso>
        )}
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      </Cartao>
      <Cartao className="flex items-center justify-between gap-4 p-6">
        <div>
          <p className="font-semibold">Testar uma cobrança</p>
          <p className="text-sm text-zinc-500">
            Gera um Pix de R$ 1,00 para ver como o cliente recebe.
          </p>
        </div>
        <Botao
          variante="secundario"
          onClick={() => setTeste(true)}
          disabled={!lojaAtual}
        >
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
