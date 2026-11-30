/**
 * Meu banco (spec 72 §9.1 e §9.2): contas de banco conectadas pela API NeXT (Testar, Desconectar) e o assistente
 * "Conectar meu banco": escolher o banco, seguir o passo a passo (com a carta pronta para o gerente), colar as
 * credenciais e enviar o certificado, e testar com um Pix de R$ 1,00.
 */
import type { Banco, CampoBanco } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, Copy, Landmark } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Modal } from "../pdv/modais";
import { Aviso, Botao, Campo, Cartao, cn } from "../ui/base";
import { CobrancaNaTela, type Cobranca } from "../ui/Pix";

interface BancoApi extends Banco {
  carta: string | null;
}
interface ContaBanco {
  id: string;
  nome: string;
  banco: string;
  chave: string;
  situacao?: string;
}

const NOME_CAMPO: Record<CampoBanco, string> = {
  client_id: "Client ID",
  client_secret: "Client Secret",
  dev_app_key: "Developer Application Key",
  cert_key: "Arquivo .key do certificado",
  cert_cer: "Arquivo .crt ou .cer do certificado",
  cert_pfx: "Certificado .pfx (ou .p12)",
  senha_pfx: "Senha do certificado .pfx",
};
const ARQUIVO: Partial<Record<CampoBanco, string>> = { cert_key: ".key,.pem", cert_cer: ".crt,.cer,.pem", cert_pfx: ".pfx,.p12" };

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
  const q = useQuery({ queryKey: ["bancos"], queryFn: () => api<{ ligado: boolean; catalogo: BancoApi[]; contas: ContaBanco[] }>("GET", "/v1/bancos") });
  const [assistente, setAssistente] = useState(false);
  const [testando, setTestando] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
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
        </div>
        {dono && d.ligado && (
          <Botao onClick={() => (setMsg(null), setAssistente(true))}>
            <Building2 className="size-4" aria-hidden /> Conectar meu banco
          </Botao>
        )}
      </div>
      {!d.ligado && <Aviso tipo="info">A conexão com bancos ainda não está ligada neste servidor.</Aviso>}
      {d.contas.length > 0 && (
        <div className="flex flex-col divide-y divide-zinc-100 rounded-2xl border border-zinc-200">
          {d.contas.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3 [&>*]:min-w-0" data-conta-banco={c.id}>
              <div className="flex-1">
                <div className="font-medium">{c.nome}</div>
                <div className="text-sm text-zinc-500">Chave {c.chave}</div>
              </div>
              {dono && (
                <>
                  <Botao variante="secundario" onClick={() => setTestando(c.id)}>
                    Testar com R$ 1,00
                  </Botao>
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
      {assistente && (
        <Assistente
          catalogo={d.catalogo}
          loja={loja}
          aoFechar={() => setAssistente(false)}
          aoConectar={(id) => {
            setAssistente(false);
            void qc.invalidateQueries({ queryKey: ["bancos"] });
            void qc.invalidateQueries({ queryKey: ["pix-config"] });
            setMsg({ tipo: "ok", texto: "Banco conectado. Faça o teste de R$ 1,00 para ver o Pix cair." });
            setTestando(id);
          }}
        />
      )}
      {testando && (
        <Modal titulo="Teste do Pix pelo banco" aoFechar={() => setTestando(null)}>
          <CobrancaNaTela
            pedido={{ tipo: "pix", valor: 100, descricao: "Teste do Caixaí" }}
            criar={() => api<Cobranca>("POST", `/v1/bancos/${testando}/testar?loja=${loja}`)}
            aoVoltar={() => setTestando(null)}
            aoPago={() => (setTestando(null), setMsg({ tipo: "ok", texto: "Funcionou! O Pix caiu no seu banco e o Caixaí viu sozinho." }))}
          />
        </Modal>
      )}
    </Cartao>
  );
}

function Assistente({ catalogo, loja, aoFechar, aoConectar }: { catalogo: BancoApi[]; loja: string; aoFechar: () => void; aoConectar: (id: string) => void }) {
  const [banco, setBanco] = useState<BancoApi | null>(null);
  const [passo, setPasso] = useState<1 | 2 | 3>(1);
  const [valores, setValores] = useState<Partial<Record<CampoBanco | "chave_pix", string>>>({});
  const [arquivos, setArquivos] = useState<Partial<Record<CampoBanco, string>>>({});
  const [copiado, setCopiado] = useState(false);
  const conectar = useMutation({
    mutationFn: async () => {
      const corpo: Record<string, string> = { loja, banco: banco!.id, chave_pix: valores.chave_pix ?? "" };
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
        {passo === 1 && (
          <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
            {catalogo.map((b) => (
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
                {b.emTeste && <span className="text-xs text-amber-700">Em teste: libera depois do primeiro Pix real</span>}
              </button>
            ))}
          </div>
        )}
        {passo === 2 && banco && (
          <div className="flex flex-col gap-4">
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-[15px] text-zinc-700">
              {banco.passos.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ol>
            {!banco.extrato && <Aviso tipo="info">Este banco não tem extrato pela integração: o Pix e o boleto funcionam, mas a conciliação completa do extrato fica de fora.</Aviso>}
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
            <Campo rotulo="Chave Pix da conta" placeholder="CNPJ, e-mail, celular ou aleatória" value={valores.chave_pix ?? ""} onChange={(e) => setValores({ ...valores, chave_pix: e.target.value })} />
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
                <Campo key={c} rotulo={NOME_CAMPO[c]} type={c === "client_secret" || c === "senha_pfx" ? "password" : "text"} autoComplete="off" value={valores[c] ?? ""} onChange={(e) => setValores({ ...valores, [c]: e.target.value })} />
              ),
            )}
            <p className="text-xs text-zinc-500">As credenciais vão direto para a integração bancária e não ficam guardadas no Caixaí.</p>
            {conectar.isError && <Aviso>{conectar.error instanceof ErroApi ? conectar.error.message : "Não deu para conectar."}</Aviso>}
            <div className="flex justify-between gap-2">
              <Botao variante="fantasma" onClick={() => setPasso(2)}>
                Voltar
              </Botao>
              <Botao carregando={conectar.isPending} disabled={!valores.chave_pix?.trim() || faltando.length > 0} onClick={() => conectar.mutate()}>
                Conectar
              </Botao>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
