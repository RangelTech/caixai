/**
 * Meu banco (spec 72 §9.1 e §9.2): contas de banco conectadas pela API NeXT (Testar, Desconectar) e o assistente
 * "Conectar meu banco": escolher o banco, seguir o passo a passo (com a carta pronta para o gerente), colar as
 * credenciais e enviar o certificado, e testar com um Pix de R$ 1,00.
 */
import { NOME_CAMPO_DIRETO, servicosDoBanco, type Banco, type BancoDireto, type CampoBanco, type CampoDireto } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, Copy, Landmark, PlugZap, Route } from "lucide-react";
import { useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { Modal } from "../pdv/modais";
import { Aviso, Botao, Campo, Cartao, cn } from "../ui/base";
import { CobrancaNaTela, type Cobranca } from "../ui/Pix";
import { ConfigurarCnab } from "./Remessa";
import { AtivarConciliacao } from "./Conciliacao";

interface BancoApi extends Banco {
  carta: string | null;
}
interface ContaBanco {
  id: string;
  nome: string;
  banco: string;
  /** por onde está ligada: NeXT (intermediário) ou direto na API do banco (spec 95) */
  via?: "next" | "direto";
  ambiente?: "sandbox" | "producao";
  teste?: string | null;
  pagar?: { ativo: boolean; limite_pagamento: number | null; limite_dia: number | null } | null;
  chave: string | null;
  psp?: number | null;
  situacao?: string;
  boleto?: { agencia: string; conta: string; carteira?: string; multa_pct: number; juros_mes_pct: number; envio_auto: boolean } | null;
  extrato?: { ativo: boolean } | null;
}

const NOME_CAMPO: Record<CampoBanco, string> = {
  client_id: "Client ID",
  client_secret: "Client Secret",
  dev_app_key: "Developer Application Key",
  cert_key: "Arquivo .key do certificado",
  cert_cer: "Arquivo .crt ou .cer do certificado",
  cert_pfx: "Certificado .pfx (ou .p12)",
  senha_pfx: "Senha do certificado .pfx",
  cert_root: "Certificado raiz da cadeia",
  api_key: "Chave de API",
};
const ARQUIVO: Partial<Record<CampoBanco, string>> = { cert_key: ".key,.pem", cert_cer: ".crt,.cer,.pem", cert_pfx: ".pfx,.p12", cert_root: ".crt,.cer,.pem" };

/** O que o banco faz, em chips (spec 81 itens 64 e 67). */
function ChipsServicos({ b }: { b: Banco }) {
  const s = servicosDoBanco(b);
  const chips: [string, boolean][] = [
    ["Pix", s.pix],
    [s.boleto === "arquivo" ? "Boleto por arquivo" : "Boleto automático", s.boleto !== null],
    ["Extrato", s.extrato],
    ["Pagar contas", s.pagfor],
  ];
  return (
    <span className="flex flex-wrap gap-1">
      {chips
        .filter(([, ok]) => ok)
        .map(([n]) => (
          <span key={n} className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700">
            {n}
          </span>
        ))}
    </span>
  );
}

/** Arquivo -> base64 (sem o prefixo data:). */
export function base64DoArquivo(f: File): Promise<string> {
  return new Promise((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => erro(r.error);
    r.readAsDataURL(f);
  });
}

const COR_DIFICULDADE: Record<string, string> = { fácil: "bg-emerald-50 text-emerald-700", média: "bg-amber-50 text-amber-800", difícil: "bg-red-50 text-red-700" };

export function MeuBanco({ loja, dono }: { loja: string; dono: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["bancos"], queryFn: () => api<{ ligado: boolean; direto_ligado?: boolean; catalogo: BancoApi[]; catalogo_direto?: BancoDireto[]; contas: ContaBanco[]; falhas_24h?: { quantidade: number; ultima: { metodo: string; mensagem: string | null } | null } }>("GET", "/v1/bancos") });
  const [assistente, setAssistente] = useState(false);
  const [escolhaVia, setEscolhaVia] = useState(false);
  const [direto, setDireto] = useState(false);
  const [limites, setLimites] = useState<ContaBanco | null>(null);
  const conferir = useMutation({
    mutationFn: (id: string) => api<{ situacao: string; teste: string }>("POST", `/v1/bancos/${id}/conferir`),
    onSuccess: (r) => (setMsg({ tipo: r.situacao === "ok" ? "ok" : "erro", texto: r.situacao === "ok" ? `Conexão direta funcionando (${r.teste}).` : `O banco recusou: ${r.teste}` }), void qc.invalidateQueries({ queryKey: ["bancos"] })),
  });
  const [testando, setTestando] = useState<string | null>(null);
  const [boleto, setBoleto] = useState<ContaBanco | null>(null);
  const [cnab, setCnab] = useState(false);
  const [conc, setConc] = useState<ContaBanco | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const novoBanco = useRef<string | null>(null);
  const desconectar = useMutation({
    mutationFn: (id: string) => api("DELETE", `/v1/bancos/${id}`),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Banco desconectado. O Pix volta para a reserva configurada." }), void qc.invalidateQueries({ queryKey: ["bancos"] }), void qc.invalidateQueries({ queryKey: ["pix-config"] })),
  });
  const d = q.data;
  if (!d) return null;
  return (
    <Cartao className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 font-semibold">
            <Landmark className="size-4 text-zinc-400" aria-hidden /> Meu banco
          </p>
          <p className="text-sm text-zinc-500">Pix e boleto direto na conta do seu banco, sem taxa de intermediário. O Pix confirma sozinho.</p>
          <p className="mt-1 text-sm text-zinc-500">Duas formas de ligar: <b>pela NeXT</b> (intermediário, 20 bancos com uma conexão) ou <b>direto com o banco</b> (a API do próprio banco, sem intermediário: Inter, Asaas, BB, Sicoob, Itaú e outros).</p>
        </div>
        {dono && (d.ligado || d.direto_ligado) && (
          <div className="flex flex-wrap gap-2">
            <Botao onClick={() => (setMsg(null), d.ligado && d.direto_ligado ? setEscolhaVia(true) : d.direto_ligado ? setDireto(true) : setAssistente(true))} data-conectar-banco>
              <Building2 className="size-4" aria-hidden /> Conectar meu banco
            </Botao>
            {d.ligado && (
              <Botao variante="secundario" onClick={() => (setMsg(null), setCnab(true))}>
                Boleto por arquivo
              </Botao>
            )}
          </div>
        )}
      </div>
      {!d.ligado && !d.direto_ligado && <Aviso tipo="info">A conexão com bancos ainda não está ligada neste servidor.</Aviso>}
      {!!d.falhas_24h?.quantidade && (
        <Aviso>
          O banco recusou {d.falhas_24h.quantidade} pedido(s) nas últimas 24 horas{d.falhas_24h.ultima?.mensagem ? `: "${d.falhas_24h.ultima.mensagem}"` : ""}. Confira se a credencial ou o certificado não venceu. Enquanto isso, o Pix usa a forma reserva configurada.
        </Aviso>
      )}
      {d.contas.length > 0 && (
        <div className="flex flex-col divide-y divide-zinc-100 rounded-2xl border border-zinc-200">
          {d.contas.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-conta-banco={c.id}>
              <div className="min-w-[16rem] flex-1 basis-64">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  {c.nome}
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", c.via === "direto" ? "bg-emerald-50 text-emerald-800" : "bg-zinc-100 text-zinc-600")} data-via={c.via ?? "next"}>
                    {c.via === "direto" ? `direto no banco${c.ambiente === "sandbox" ? " · teste" : ""}` : "pela NeXT"}
                  </span>
                </div>
                {dono && c.via === "direto" && ["inter", "asaas", "sicoob"].includes(c.banco) && <SaldoBanco id={c.id} />}
                <div className="text-sm text-zinc-500">
                  {c.via === "direto" ? [c.chave ? `Pix na chave ${c.chave}` : c.banco === "asaas" ? "Pix pela conta Asaas" : null, c.boleto ? "boleto pela API" : null, c.extrato?.ativo ? "extrato e conciliação" : null, c.pagar?.ativo ? "paga contas" : null, c.situacao === "erro" ? "o banco recusou no último teste" : null].filter(Boolean).join(" · ") : [c.chave ? `Pix na chave ${c.chave}` : "sem Pix por este banco", c.boleto ? `boleto: ag. ${c.boleto.agencia}, conta ${c.boleto.conta}` : d.catalogo.find((b) => b.id === c.banco)?.tipoCobranca != null ? "boleto não configurado" : null, c.extrato?.ativo ? "extrato ligado" : null].filter(Boolean).join(" · ")}
                </div>
              </div>
              {dono && c.via === "direto" && (
                <>
                  {(c.chave || c.banco === "asaas") && (
                    <Botao variante="secundario" onClick={() => setTestando(c.id)}>
                      Testar com R$ 1,00
                    </Botao>
                  )}
                  <Botao variante="secundario" carregando={conferir.isPending} onClick={() => conferir.mutate(c.id)}>
                    Conferir conexão
                  </Botao>
                  {c.pagar && (
                    <Botao variante="secundario" onClick={() => setLimites(c)}>
                      Limites de pagamento
                    </Botao>
                  )}
                  <Botao variante="perigo" carregando={desconectar.isPending} onClick={() => window.confirm(`Desconectar ${c.nome}?`) && desconectar.mutate(c.id)}>
                    Desconectar
                  </Botao>
                </>
              )}
              {dono && c.via !== "direto" && (
                <>
                  {c.chave && (
                    <Botao variante="secundario" onClick={() => setTestando(c.id)}>
                      Testar com R$ 1,00
                    </Botao>
                  )}
                  {d.catalogo.find((b) => b.id === c.banco)?.tipoCobranca != null ? (
                    <Botao variante="secundario" onClick={() => setBoleto(c)}>
                      {c.boleto ? "Boleto" : "Configurar boleto"}
                    </Botao>
                  ) : (
                    <Botao variante="secundario" onClick={() => (setMsg(null), setCnab(true))}>
                      Boleto por arquivo
                    </Botao>
                  )}
                  {d.catalogo.find((b) => b.id === c.banco)?.extrato && (
                    <Botao variante="secundario" onClick={() => setConc(c)}>
                      {c.extrato?.ativo ? "Conciliação ativa" : "Ativar conciliação"}
                    </Botao>
                  )}
                  <Botao variante="perigo" carregando={desconectar.isPending} onClick={() => window.confirm(`Desconectar ${c.nome}?`) && desconectar.mutate(c.id)}>
                    Desconectar
                  </Botao>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {escolhaVia && (
        <Modal titulo="Como conectar o banco?" aoFechar={() => setEscolhaVia(false)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" className="rounded-2xl border-2 border-emerald-500 p-5 text-left transition hover:border-emerald-700" onClick={() => (setEscolhaVia(false), setDireto(true))} data-via-escolha="direto">
              <PlugZap className="mb-2 size-5 text-emerald-600" aria-hidden />
              <span className="flex items-center gap-2 font-semibold">Direto com o banco <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">Recomendado</span></span>
              <span className="text-sm text-zinc-500">A API do próprio banco, sem intermediário e sem mensalidade. Inter e Asaas fazem tudo (Pix, boleto, extrato e pagar contas); Sicoob e Banco do Brasil fazem Pix, boleto e extrato; Itaú, Bradesco, Santander, Sicredi e Efí, o Pix.</span>
            </button>
            <button type="button" className="rounded-2xl border border-zinc-200 p-5 text-left transition hover:border-zinc-900" onClick={() => (setEscolhaVia(false), setAssistente(true))} data-via-escolha="next">
              <Route className="mb-2 size-5 text-zinc-500" aria-hidden />
              <span className="block font-semibold">Pela NeXT (complemento)</span>
              <span className="text-sm text-zinc-500">Para o banco ou a função que ainda não temos direto, como o boleto do Itaú ou do Bradesco, e bancos como Caixa e C6. Intermediário com mensalidade. Se você já conectou direto, o Pix e o boleto continuam direto.</span>
            </button>
          </div>
        </Modal>
      )}
      {direto && d.catalogo_direto && (
        <AssistenteDireto
          catalogo={d.catalogo_direto}
          loja={loja}
          aoFechar={() => setDireto(false)}
          aoConectar={(r) => {
            setDireto(false);
            void qc.invalidateQueries({ queryKey: ["bancos"] });
            void qc.invalidateQueries({ queryKey: ["pix-config"] });
            const falta = ["boleto", "extrato"].filter((x) => !(r.capacidades ?? []).includes(x));
            setMsg({ tipo: "ok", texto: `Banco conectado direto (${r.teste}). Faça o teste de R$ 1,00 para ver o Pix cair.${falta.length ? ` ${falta.map((x) => (x === "boleto" ? "Boleto" : "Extrato")).join(" e ")} do ${r.nome ?? "banco"} ainda não ${falta.length > 1 ? "são" : "é"} direto: se precisar, conecte o mesmo banco pela NeXT só para isso (o Pix continua direto).` : ""}` });
          }}
        />
      )}
      {limites && <LimitesPagamento conta={limites} aoFechar={() => setLimites(null)} aoSalvar={() => (setLimites(null), setMsg({ tipo: "ok", texto: "Limites salvos." }), void qc.invalidateQueries({ queryKey: ["bancos"] }))} />}
      {assistente && (
        <Assistente
          catalogo={d.catalogo}
          loja={loja}
          aoFechar={() => setAssistente(false)}
          aoEscolher={(id) => (novoBanco.current = id)}
          aoConectar={(id) => {
            setAssistente(false);
            void qc.invalidateQueries({ queryKey: ["bancos"] });
            void qc.invalidateQueries({ queryKey: ["pix-config"] });
            const b = d.catalogo.find((x) => x.id === novoBanco.current);
            if (b?.psp != null) {
              setMsg({ tipo: "ok", texto: "Banco conectado. Faça o teste de R$ 1,00 para ver o Pix cair." });
              setTestando(id);
            } else setMsg({ tipo: "ok", texto: `Banco conectado. Agora configure o boleto (agência, conta e convênio) no botão "Configurar boleto".` });
          }}
        />
      )}
      {conc && <AtivarConciliacao contaId={conc.id} nome={conc.nome} aoFechar={() => setConc(null)} aoSalvar={(aviso) => (setConc(null), setMsg({ tipo: "ok", texto: `Conciliação ativada. O extrato aparece no Fluxo de caixa.${aviso ? ` ${aviso}` : ""}` }), void qc.invalidateQueries({ queryKey: ["bancos"] }))} />}
      {cnab && <ConfigurarCnab aoFechar={() => setCnab(false)} aoSalvar={() => (setCnab(false), setMsg({ tipo: "ok", texto: "Boleto por arquivo configurado. Gere a remessa em Contas a receber." }))} />}
      {boleto && (
        <ConfigurarBoleto
          conta={boleto}
          banco={d.catalogo.find((b) => b.id === boleto.banco) ?? null}
          loja={loja}
          aoFechar={() => setBoleto(null)}
          aoSalvar={() => (setBoleto(null), setMsg({ tipo: "ok", texto: "Boleto configurado. Os boletos \"a emitir\" saem sozinhos em até 5 minutos." }), void qc.invalidateQueries({ queryKey: ["bancos"] }))}
        />
      )}
      {testando && (
        <Modal titulo="Teste do Pix pelo banco" aoFechar={() => setTestando(null)}>
          <CobrancaNaTela
            pedido={{ tipo: "pix", valor: 100, descricao: "Teste do Gesthor" }}
            criar={() => api<Cobranca>("POST", `/v1/bancos/${testando}/testar?loja=${loja}`)}
            aoVoltar={() => setTestando(null)}
            aoPago={() => (setTestando(null), setMsg({ tipo: "ok", texto: "Funcionou! O Pix caiu no seu banco e o Gesthor viu sozinho." }))}
          />
        </Modal>
      )}
    </Cartao>
  );
}

type Quero = "pix" | "boleto" | "extrato" | "pagfor";

function Assistente({ catalogo, loja, aoFechar, aoConectar, aoEscolher }: { catalogo: BancoApi[]; loja: string; aoFechar: () => void; aoConectar: (id: string) => void; aoEscolher?: (id: string) => void }) {
  const [banco, setBancoInterno] = useState<BancoApi | null>(null);
  const setBanco = (b: BancoApi) => (setBancoInterno(b), aoEscolher?.(b.id));
  const [quero, setQuero] = useState<Quero | null>(null);
  const [busca, setBusca] = useState("");
  const [fora, setFora] = useState(false);
  const temPix = banco?.psp != null;
  const [passo, setPasso] = useState<1 | 2 | 3>(1);
  const [valores, setValores] = useState<Partial<Record<CampoBanco | "chave_pix", string>>>({});
  const [arquivos, setArquivos] = useState<Partial<Record<CampoBanco, string>>>({});
  const [copiado, setCopiado] = useState(false);
  const conectar = useMutation({
    mutationFn: async () => {
      const corpo: Record<string, string> = { loja, banco: banco!.id, ...(temPix ? { chave_pix: valores.chave_pix ?? "" } : {}) };
      for (const c of banco!.campos) {
        const v = ARQUIVO[c] ? arquivos[c] : valores[c];
        if (v) corpo[c] = v;
      }
      return api<{ id: string }>("POST", "/v1/bancos/conectar", corpo);
    },
    onSuccess: (r) => aoConectar(r.id),
  });
  const faltando = banco ? banco.campos.filter((c) => !(ARQUIVO[c] ? arquivos[c] : valores[c]?.trim())) : [];
  return (
    <Modal titulo={banco ? `Conectar ${banco.nome}` : "Conectar meu banco"} aoFechar={aoFechar}>
      <div className="flex flex-col gap-5">
        <ol className="flex gap-2 text-xs text-zinc-500" aria-label="Passos">
          {["Banco", "Passo a passo", "Credenciais"].map((n, i) => (
            <li key={n} className={cn("rounded-full px-3 py-1", passo === i + 1 ? "bg-zinc-900 text-white" : "bg-zinc-100")}>
              {i + 1}. {n}
            </li>
          ))}
        </ol>
        {passo === 1 && fora && <MeuBancoNaoEsta aoVoltar={() => setFora(false)} />}
        {passo === 1 && !fora && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="O que eu quero">
              <span className="mr-1 self-center text-sm text-zinc-500">O que eu quero:</span>
              {(
                [
                  ["pix", "Pix"],
                  ["boleto", "Boleto automático"],
                  ["extrato", "Conferir extrato"],
                  ["pagfor", "Pagar contas"],
                ] as const
              ).map(([v, n]) => (
                <button key={v} type="button" aria-pressed={quero === v} onClick={() => setQuero(quero === v ? null : v)} className={cn("rounded-full border px-3 py-1 text-sm", quero === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700")}>
                  {n}
                </button>
              ))}
            </div>
            <Campo rotulo="Buscar banco" placeholder="Nome do banco" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <div className="grid max-h-[50vh] gap-3 overflow-y-auto sm:grid-cols-2 [&>*]:min-w-0">
            {catalogo
              .filter((b) => {
                const sv = servicosDoBanco(b);
                return (!busca.trim() || b.nome.toLowerCase().includes(busca.trim().toLowerCase())) && (!quero || (quero === "pix" ? sv.pix : quero === "boleto" ? sv.boleto === "api" : quero === "extrato" ? sv.extrato : sv.pagfor));
              })
              .map((b) => (
              <button
                key={b.id}
                type="button"
                data-banco={b.id}
                onClick={() => (setBanco(b), setPasso(2))}
                className="flex flex-col items-start gap-1 rounded-2xl border border-zinc-200 bg-white p-4 text-left transition-colors hover:border-zinc-400"
              >
                <span className="font-semibold">{b.nome}</span>
                <span className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={cn("rounded-full px-2 py-0.5 font-medium", COR_DIFICULDADE[b.dificuldade])}>{b.dificuldade}</span>
                  <span className="text-zinc-500">{b.tempo}</span>
                </span>
                <ChipsServicos b={b} />
                {b.emTeste && <span className="text-xs text-zinc-500">Novo no Gesthor: acompanhamos o seu primeiro uso</span>}
              </button>
            ))}
            <button type="button" onClick={() => setFora(true)} className="flex flex-col items-start gap-1 rounded-2xl border border-dashed border-zinc-300 bg-white p-4 text-left hover:border-zinc-500">
              <span className="font-semibold">Meu banco não está na lista</span>
              <span className="text-sm text-zinc-500">Veja como receber assim mesmo.</span>
            </button>
          </div>
          </div>
        )}
        {passo === 2 && banco && (
          <div className="flex flex-col gap-4">
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-[15px] text-zinc-700">
              {banco.passos.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ol>
            <div className="text-sm">
              Por este banco: <ChipsServicos b={banco} />
            </div>
            {!banco.extrato && <Aviso tipo="info">Este banco não manda o extrato pela integração: para conferir o extrato, importe o arquivo OFX do internet banking.</Aviso>}
            {banco.psp === null && <Aviso tipo="info">O Pix deste banco não passa pela integração. Para Pix com baixa sozinha, use o Mercado Pago (aba Pix e link de pagamento) ou outro banco da lista.</Aviso>}
            {banco.obs && <Aviso tipo="info">{banco.obs}</Aviso>}
            {banco.carta && (
              <div className="flex flex-col gap-2 rounded-2xl bg-zinc-50 p-4">
                <div className="text-sm font-medium">Mensagem pronta para o seu gerente</div>
                <pre className="whitespace-pre-wrap text-sm text-zinc-600">{banco.carta}</pre>
                <div className="flex flex-wrap gap-2">
                  <Botao variante="secundario" onClick={() => void navigator.clipboard?.writeText(banco.carta!).then(() => setCopiado(true))}>
                    <Copy className="size-4" aria-hidden /> {copiado ? "Copiada" : "Copiar"}
                  </Botao>
                  <a className="flex h-10 items-center rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium hover:bg-zinc-50" href={`https://wa.me/?text=${encodeURIComponent(banco.carta)}`} target="_blank" rel="noreferrer">
                    Mandar no WhatsApp
                  </a>
                </div>
              </div>
            )}
            <div className="flex justify-between gap-2">
              <Botao variante="fantasma" onClick={() => setPasso(1)}>
                Voltar
              </Botao>
              <Botao onClick={() => setPasso(3)}>Já tenho as credenciais</Botao>
            </div>
          </div>
        )}
        {passo === 3 && banco && (
          <div className="flex flex-col gap-4">
            {temPix && <Campo rotulo="Chave Pix da conta" placeholder="CNPJ, e-mail, celular ou aleatória" value={valores.chave_pix ?? ""} onChange={(e) => setValores({ ...valores, chave_pix: e.target.value })} />}
            {!banco.campos.length && <p className="text-sm text-zinc-600">Este banco não pede credencial aqui: depois de conectar, preencha agência, conta e o código do beneficiário em Configurar boleto.</p>}
            {banco.campos.map((c) =>
              ARQUIVO[c] ? (
                <label key={c} className="flex flex-col gap-1.5 text-sm">
                  <span className="font-medium">{NOME_CAMPO[c]}</span>
                  <input
                    type="file"
                    accept={ARQUIVO[c]}
                    aria-label={NOME_CAMPO[c]}
                    className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-100 file:px-3 file:py-2"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void base64DoArquivo(f).then((b) => setArquivos((x) => ({ ...x, [c]: b })));
                    }}
                  />
                  {arquivos[c] && (
                    <span className="flex items-center gap-1 text-xs text-emerald-700">
                      <Check className="size-3.5" aria-hidden /> arquivo carregado
                    </span>
                  )}
                </label>
              ) : (
                <Campo key={c} rotulo={NOME_CAMPO[c]} type={c === "client_secret" || c === "senha_pfx" || c === "api_key" ? "password" : "text"} autoComplete="off" value={valores[c] ?? ""} onChange={(e) => setValores({ ...valores, [c]: e.target.value })} />
              ),
            )}
            <p className="text-xs text-zinc-500">As credenciais vão direto para a integração bancária e não ficam guardadas no Gesthor.</p>
            {conectar.isError && <Aviso>{conectar.error instanceof ErroApi ? conectar.error.message : "Não deu para conectar."}</Aviso>}
            <div className="flex justify-between gap-2">
              <Botao variante="fantasma" onClick={() => setPasso(2)}>
                Voltar
              </Botao>
              <Botao carregando={conectar.isPending} disabled={(temPix && !valores.chave_pix?.trim()) || faltando.length > 0} onClick={() => conectar.mutate()}>
                Conectar
              </Botao>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Configurar o boleto da conta (spec 72 §6.2): convênio, agência/conta, multa/juros, instruções e as credenciais da API de cobrança. */
function ConfigurarBoleto({ conta, banco, loja, aoFechar, aoSalvar }: { conta: ContaBanco; banco: BancoApi | null; loja: string; aoFechar: () => void; aoSalvar: () => void }) {
  const b = conta.boleto;
  const [f, setF] = useState<Record<string, string>>({ agencia: b?.agencia ?? "", digito_agencia: "", conta: b?.conta ?? "", digito_conta: "", convenio: "", codigo_cedente: "", carteira: b?.carteira ?? "", multa_pct: String(b?.multa_pct ?? 2), juros_mes_pct: String(b?.juros_mes_pct ?? 1), instrucoes: "" });
  const [envio, setEnvio] = useState(b?.envio_auto ?? true);
  const [arquivos, setArquivos] = useState<Record<string, string>>({});
  // credenciais da API de cobrança de cada banco (catálogo, spec 81 item 57)
  const campos: CampoBanco[] = banco?.camposBoleto ?? [];
  const salvar = useMutation({
    mutationFn: () =>
      api("POST", `/v1/bancos/${conta.id}/boleto`, {
        loja,
        ...Object.fromEntries(Object.entries(f).filter(([k, v]) => v.trim() && !["multa_pct", "juros_mes_pct"].includes(k))),
        multa_pct: Number(f.multa_pct!.replace(",", ".")) || 0,
        juros_mes_pct: Number(f.juros_mes_pct!.replace(",", ".")) || 0,
        envio_auto: envio,
        ...arquivos,
      }),
    onSuccess: aoSalvar,
  });
  const campo = (k: string, rotulo: string, extra?: { placeholder?: string; tipo?: string }) => (
    <Campo key={k} rotulo={rotulo} placeholder={extra?.placeholder} type={extra?.tipo ?? "text"} autoComplete="off" value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
  );
  return (
    <Modal titulo={`Boleto no ${conta.nome}`} aoFechar={aoFechar}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-zinc-500">O convênio de cobrança é seu com o banco (o gerente ou o app do banco libera). O boleto sai com QR Pix junto quando a conta tem chave Pix.</p>
        <div className="grid gap-3 sm:grid-cols-4 [&>*]:min-w-0">
          {campo("agencia", "Agência")}
          {campo("digito_agencia", "Dígito")}
          {campo("conta", "Conta")}
          {campo("digito_conta", "Dígito")}
        </div>
        <div className="grid gap-3 sm:grid-cols-3 [&>*]:min-w-0">
          {campo("convenio", "Convênio")}
          {campo("codigo_cedente", "Código do beneficiário")}
          {campo("carteira", "Carteira")}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          {campo("multa_pct", "Multa após o vencimento (%)", { placeholder: "2" })}
          {campo("juros_mes_pct", "Juros ao mês (%)", { placeholder: "1" })}
        </div>
        {banco && !banco.jurosNoBoleto && <Aviso tipo="info">No {banco.nome} o boleto sai com multa e sem juros de mora, por enquanto.</Aviso>}
        {campo("instrucoes", "Instrução no boleto (opcional)", { placeholder: "Não receber após 30 dias do vencimento" })}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={envio} onChange={(e) => setEnvio(e.target.checked)} /> Mandar o boleto sozinho ao cliente (e-mail e WhatsApp) quando emitir
        </label>
        <div className="flex flex-col gap-3 rounded-2xl bg-zinc-50 p-4">
          <div className="text-sm font-medium">{campos.length ? "Credenciais da API de cobrança (as mesmas do Pix, se o banco usar a mesma aplicação)" : "Este banco não pede credencial de cobrança aqui."}</div>
          {campos.map((c) =>
            ARQUIVO[c] ? (
              <label key={c} className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">{NOME_CAMPO[c]}</span>
                <input type="file" accept={ARQUIVO[c]} aria-label={NOME_CAMPO[c]} className="text-sm" onChange={(e) => { const file = e.target.files?.[0]; if (file) void base64DoArquivo(file).then((x) => setArquivos((a) => ({ ...a, [c]: x }))); }} />
              </label>
            ) : (
              campo(c, NOME_CAMPO[c], c === "client_secret" ? { tipo: "password" } : undefined)
            ),
          )}
        </div>
        {salvar.isError && <Aviso>{salvar.error instanceof ErroApi ? salvar.error.message : "Não deu para salvar."}</Aviso>}
        <div className="flex justify-end gap-2">
          <Botao variante="fantasma" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao carregando={salvar.isPending} disabled={!f.agencia?.trim() || !f.conta?.trim()} onClick={() => salvar.mutate()}>
            Salvar boleto
          </Botao>
        </div>
      </div>
    </Modal>
  );
}

/** Quando o banco do cliente não está na lista (spec 81 item 53 e deck "Meu banco não está na lista"). */
function MeuBancoNaoEsta({ aoVoltar }: { aoVoltar: () => void }) {
  return (
    <div className="flex flex-col gap-3 text-[15px] text-zinc-700">
      <p className="font-semibold">Dá para receber assim mesmo:</p>
      <ul className="flex flex-col gap-2 pl-5 [&>li]:list-disc">
        <li>
          <strong>Boleto por arquivo (remessa e retorno):</strong> funciona com 17 bancos, entre eles Caixa, Santander, Banrisul, Sicredi, Unicred, Ailos, Cresol, BRB e Banco do Nordeste. O Gesthor gera o boleto e o arquivo; você sobe o arquivo no internet banking e depois sobe o retorno para dar baixa.
        </li>
        <li>
          <strong>Pix:</strong> pelo Mercado Pago (baixa sozinha) ou pela chave Pix da sua conta (você confere no app do banco e confirma no Gesthor).
        </li>
        <li>
          <strong>Conferir o extrato:</strong> importe o arquivo OFX que todo internet banking exporta (Fluxo de caixa).
        </li>
        <li>
          <strong>Peça o seu banco:</strong> fale com o suporte do Gesthor; cada banco que aparece em clientes entra na integração.
        </li>
      </ul>
      <div>
        <Botao variante="fantasma" onClick={aoVoltar}>
          Voltar para a lista
        </Botao>
      </div>
    </div>
  );
}

const CAPACIDADE: Record<string, string> = { pix: "Pix", boleto: "Boleto", extrato: "Extrato", pagar: "Pagar boletos", pagar_pix: "Pagar por Pix" };

/** Conectar DIRETO na API do banco (spec 95): escolher o banco, seguir o passo a passo, colar as credenciais e testar. */
function AssistenteDireto({ catalogo, loja, aoFechar, aoConectar }: { catalogo: BancoDireto[]; loja: string; aoFechar: () => void; aoConectar: (r: { id: string; teste: string; nome?: string; capacidades?: string[] }) => void }) {
  const [banco, setBanco] = useState<BancoDireto | null>(null);
  const [v, setV] = useState<Partial<Record<CampoDireto | "chave_pix", string>>>({});
  const [ambiente, setAmbiente] = useState<"producao" | "sandbox">("producao");
  const [pfx, setPfx] = useState(false);
  const conectar = useMutation({
    mutationFn: () => api<{ id: string; teste: string }>("POST", "/v1/bancos/direto/conectar", { loja, banco: banco!.id, ambiente, ...Object.fromEntries(Object.entries(v).filter(([k, x]) => x && (ambiente === "sandbox" || k !== "token_estatico"))) }),
    onSuccess: aoConectar,
  });
  const arquivo = (k: CampoDireto) => async (f: File | undefined) => {
    if (!f) return;
    const b = await base64DoArquivo(f);
    setV((x) => ({ ...x, [k]: b }));
  };
  return (
    <Modal titulo={banco ? `Conectar ${banco.nome} direto` : "Conectar direto com o banco"} aoFechar={aoFechar}>
      {!banco ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {catalogo.map((b) => (
            <button key={b.id} type="button" className="rounded-2xl border border-zinc-200 p-4 text-left transition hover:border-zinc-900" onClick={() => setBanco(b)} data-banco-direto={b.id}>
              <span className="flex items-center justify-between font-semibold">{b.nome}<span className="text-xs font-normal text-zinc-500">{b.dificuldade}</span></span>
              <span className="mt-1 flex flex-wrap gap-1">{b.capacidades.map((c) => <span key={c} className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700">{CAPACIDADE[c]}</span>)}</span>
              {b.gerente && <span className="mt-1 block text-xs text-amber-700">Precisa do gerente para liberar</span>}
            </button>
          ))}
        </div>
      ) : (
        <div className="grid gap-4">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-700">{banco.passos.map((p, i) => <li key={i}>{p}</li>)}</ol>
          {banco.emTeste && <Aviso tipo="info">Conexão nova: funciona pela documentação do banco e é conferida no primeiro cliente. Comece pelo modo teste, se o banco tiver.</Aviso>}
          <div className="flex gap-2 text-sm" role="radiogroup" aria-label="Ambiente">
            {(["producao", "sandbox"] as const).map((x) => (
              <button key={x} type="button" role="radio" aria-checked={ambiente === x} onClick={() => setAmbiente(x)} className={cn("h-10 rounded-xl border px-4", ambiente === x ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300")}>{x === "producao" ? "Conta de verdade" : "Teste (sandbox)"}</button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {banco.capacidades.includes("pix") && banco.id !== "asaas" && <Campo rotulo="Chave Pix da conta" value={v.chave_pix ?? ""} onChange={(e) => setV({ ...v, chave_pix: e.target.value })} />}
            {[...banco.campos, ...(ambiente === "sandbox" ? (banco.camposSandbox ?? []) : [])].map((k) => <Campo key={k} rotulo={NOME_CAMPO_DIRETO[k]} type={k.includes("secret") || k === "api_key" ? "password" : "text"} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} />)}
          </div>
          {!!banco.extras?.length && (
            <div className="grid gap-3 rounded-xl bg-zinc-50 p-4" data-extras>
              <p className="text-sm text-zinc-600">Para {banco.extras.map((x) => CAPACIDADE[x.para]!.toLowerCase()).join(", ").replace(/, ([^,]*)$/, " e $1")} (pode deixar em branco e usar só o Pix):</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {[...new Set(banco.extras.flatMap((x) => x.campos))].map((k) => <Campo key={k} rotulo={NOME_CAMPO_DIRETO[k]} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} />)}
              </div>
            </div>
          )}
          {banco.certificado && !(ambiente === "sandbox" && banco.sandboxSemCertificado) && (
            <div className="grid gap-2 rounded-xl bg-zinc-50 p-4 text-sm">
              <div className="flex gap-3">
                <label className="flex items-center gap-1"><input type="radio" checked={!pfx} onChange={() => setPfx(false)} /> .crt + .key</label>
                <label className="flex items-center gap-1"><input type="radio" checked={pfx} onChange={() => setPfx(true)} /> .pfx / .p12</label>
              </div>
              {!pfx ? (
                <>
                  <label className="grid gap-1">Certificado (.crt)<input type="file" accept=".crt,.cer,.pem" aria-label="Certificado (.crt)" onChange={(e) => void arquivo("cert_cer")(e.target.files?.[0])} /></label>
                  <label className="grid gap-1">Chave (.key)<input type="file" accept=".key,.pem" aria-label="Chave (.key)" onChange={(e) => void arquivo("cert_key")(e.target.files?.[0])} /></label>
                </>
              ) : (
                <>
                  <label className="grid gap-1">Certificado (.pfx/.p12)<input type="file" accept=".pfx,.p12" aria-label="Certificado (.pfx)" onChange={(e) => void arquivo("cert_pfx")(e.target.files?.[0])} /></label>
                  <Campo rotulo="Senha do certificado" type="password" value={v.senha_pfx ?? ""} onChange={(e) => setV({ ...v, senha_pfx: e.target.value })} />
                </>
              )}
            </div>
          )}
          {conectar.error && <Aviso>{conectar.error instanceof ErroApi ? conectar.error.message : "Não conectou. Tente de novo."}</Aviso>}
          <div className="flex gap-2">
            <Botao carregando={conectar.isPending} onClick={() => conectar.mutate()}>Conectar e testar</Botao>
            <Botao variante="secundario" onClick={() => setBanco(null)}>Outro banco</Botao>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Limites do pagamento de contas pela conexão direta: por pagamento e por dia. Em branco = sem limite. */
function LimitesPagamento({ conta, aoFechar, aoSalvar }: { conta: ContaBanco; aoFechar: () => void; aoSalvar: () => void }) {
  const real = (c: number | null | undefined) => (c ? String(c / 100) : "");
  const [f, setF] = useState({ pag: real(conta.pagar?.limite_pagamento), dia: real(conta.pagar?.limite_dia) });
  const cent = (s: string) => (s.trim() ? Math.round(Number(s.replace(",", ".")) * 100) : null);
  const salvar = useMutation({ mutationFn: () => api("PUT", `/v1/pagar/banco-direto/contas/${conta.id}`, { ativo: true, limite_pagamento: cent(f.pag), limite_dia: cent(f.dia) }), onSuccess: aoSalvar });
  return (
    <Modal titulo={`Limites de pagamento: ${conta.nome}`} aoFechar={aoFechar}>
      <div className="grid gap-3">
        <p className="text-sm text-zinc-600">Pagamento de contas pelo banco sempre passa pela sua aprovação. Os limites travam valores fora do normal.</p>
        <Campo rotulo="Limite por pagamento (R$)" inputMode="decimal" value={f.pag} onChange={(e) => setF({ ...f, pag: e.target.value })} />
        <Campo rotulo="Limite por dia (R$)" inputMode="decimal" value={f.dia} onChange={(e) => setF({ ...f, dia: e.target.value })} />
        {salvar.error && <Aviso>{salvar.error instanceof ErroApi ? salvar.error.message : "Não salvou."}</Aviso>}
        <div><Botao carregando={salvar.isPending} onClick={() => salvar.mutate()}>Salvar</Botao></div>
      </div>
    </Modal>
  );
}

/** Saldo lido no banco na hora (conexão direta): só aparece quando o banco informa. */
function SaldoBanco({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["banco-saldo", id], queryFn: () => api<{ saldo: number }>("GET", `/v1/bancos/${id}/saldo`), retry: false, staleTime: 60_000 });
  if (q.isError) return null;
  return (
    <button type="button" className="text-sm text-zinc-700 hover:underline" onClick={() => void q.refetch()} title="Atualizar o saldo" data-saldo-banco>
      Saldo no banco: <b>{q.data ? (q.data.saldo / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "…"}</b>
    </button>
  );
}
