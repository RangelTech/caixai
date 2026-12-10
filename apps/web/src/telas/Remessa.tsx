/**
 * Boleto por arquivo, o jeito tradicional (spec 72 §6.5): configurar o convênio CNAB (em Meu banco), gerar a remessa dos
 * boletos a emitir (o arquivo .REM baixa na hora, mais o PDF dos boletos) e subir o retorno do banco para dar baixa.
 */
import { BANCOS_CNAB } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Upload } from "lucide-react";
import { useState } from "react";
import { api, BASE, ErroApi, token } from "../api";
import { Modal } from "../pdv/modais";
import { Aviso, Botao, Campo, Cartao } from "../ui/base";
import { reais } from "../ui/numeros";
import { base64DoArquivo } from "./MeuBanco";

interface Remessas {
  conta: { id: string; banco: string; layout: number; agencia: string; conta: string } | null;
  remessas: { id: string; numero: number; layout: number; quantidade: number; total: number; momento: number; nome_arquivo: string }[];
  a_emitir: number;
}

/** Baixa um arquivo da API (com a sessão) com o nome dado. */
export async function baixar(caminho: string, nome: string, abrir = false) {
  const r = await fetch(`${BASE}${caminho}`, { headers: { authorization: `Bearer ${token.ler() ?? ""}` } });
  if (!r.ok) throw new ErroApi(r.status, "arquivo", "Não deu para baixar o arquivo.");
  const url = URL.createObjectURL(await r.blob());
  if (abrir) window.open(url, "_blank", "noopener");
  else {
    const el = document.createElement("a");
    el.href = url;
    el.download = nome;
    el.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Quadro do contas a receber: gerar remessa, baixar as anteriores e subir o retorno. Só aparece com o boleto por arquivo configurado. */
export function RemessaRetorno() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["remessas"], queryFn: () => api<Remessas>("GET", "/v1/receber/remessas") });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro" | "info"; texto: string } | null>(null);
  const atualizar = () => (void qc.invalidateQueries({ queryKey: ["remessas"] }), void qc.invalidateQueries({ queryKey: ["parcelas"] }), void qc.invalidateQueries({ queryKey: ["devedores"] }));
  const gerar = useMutation({
    mutationFn: () => api<{ id: string; nome_arquivo: string; quantidade: number; total: number; falhas: { motivo: string }[] }>("POST", "/v1/receber/remessas", {}),
    onSuccess: async (r) => {
      setMsg({ tipo: "ok", texto: `Remessa com ${r.quantidade} boleto${r.quantidade === 1 ? "" : "s"} (${reais(r.total)}) baixada. Suba o arquivo ${r.nome_arquivo} no internet banking.${r.falhas.length ? ` Ficaram de fora ${r.falhas.length}: ${r.falhas[0]!.motivo}` : ""}` });
      await baixar(`/v1/receber/remessas/${r.id}/arquivo`, r.nome_arquivo).catch(() => undefined);
      atualizar();
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu para gerar." }),
  });
  const retorno = useMutation({
    mutationFn: async (f: File) => api<{ lidos: number; pagos: number; confirmados: number; rejeitados: number; nao_encontrados: number; rejeicoes: string[] }>("POST", "/v1/receber/retornos", { nome: f.name, arquivo: await base64DoArquivo(f) }),
    onSuccess: (r) => (setMsg({ tipo: r.rejeitados ? "info" : "ok", texto: `Retorno lido: ${r.pagos} pago${r.pagos === 1 ? "" : "s"} (baixados), ${r.confirmados} confirmado${r.confirmados === 1 ? "" : "s"} no banco${r.rejeitados ? `, ${r.rejeitados} rejeitado${r.rejeitados === 1 ? "" : "s"} (${r.rejeicoes[0]})` : ""}.` }), atualizar()),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu para ler o retorno." }),
  });
  const d = q.data;
  if (!d?.conta) return null;
  return (
    <Cartao className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold">Remessa e retorno · {d.conta.banco}</p>
          <p className="text-sm text-zinc-500">Boleto por arquivo (CNAB {d.conta.layout}): gere a remessa, suba no seu banco e depois traga o retorno para dar baixa sozinho.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Botao carregando={gerar.isPending} disabled={!d.a_emitir} onClick={() => (setMsg(null), gerar.mutate())}>
            <Download className="size-4" aria-hidden /> Gerar remessa{d.a_emitir ? ` (${d.a_emitir})` : ""}
          </Botao>
          <label className="flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium shadow-sm hover:bg-zinc-50">
            <Upload className="size-4" aria-hidden /> {retorno.isPending ? "Lendo…" : "Subir retorno"}
            <input
              type="file"
              className="sr-only"
              aria-label="Arquivo de retorno do banco"
              accept=".ret,.txt,.RET,.TXT,.cnab,.dat"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) (setMsg(null), retorno.mutate(f));
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>
      {d.remessas.length > 0 && (
        <div className="flex flex-col divide-y divide-zinc-100 rounded-2xl border border-zinc-200 text-sm">
          {d.remessas.slice(0, 5).map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2 [&>*]:min-w-0">
              <span className="flex-1">
                Remessa {r.numero} · {r.quantidade} boleto{r.quantidade === 1 ? "" : "s"} · {reais(r.total)} · {new Date(r.momento).toLocaleDateString("pt-BR")}
              </span>
              <button type="button" className="flex items-center gap-1 font-medium hover:underline" onClick={() => void baixar(`/v1/receber/remessas/${r.id}/arquivo`, r.nome_arquivo)}>
                <Download className="size-3.5" aria-hidden /> {r.nome_arquivo}
              </button>
              <button type="button" className="flex items-center gap-1 font-medium hover:underline" onClick={() => void baixar(`/v1/receber/remessas/${r.id}/pdf`, `boletos-${r.numero}.pdf`, true).catch(() => setMsg({ tipo: "erro", texto: "O PDF desta remessa não está disponível." }))}>
                <FileText className="size-3.5" aria-hidden /> Boletos (PDF)
              </button>
            </div>
          ))}
        </div>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
    </Cartao>
  );
}

/** Configurar o boleto por arquivo (em Meu banco). */
export function ConfigurarCnab({ aoFechar, aoSalvar }: { aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState<Record<string, string>>({ banco_numero: "756", layout: "", agencia: "", digito_agencia: "", conta: "", digito_conta: "", convenio: "", codigo_cedente: "", carteira: "", modalidade: "", multa_pct: "2", juros_mes_pct: "1", instrucoes: "", nosso_numero_inicial: "1" });
  const salvar = useMutation({
    mutationFn: () =>
      api("POST", "/v1/bancos/cnab", {
        ...Object.fromEntries(Object.entries(f).filter(([k, v]) => v.trim() && !["layout", "multa_pct", "juros_mes_pct", "nosso_numero_inicial"].includes(k))),
        ...(f.layout ? { layout: Number(f.layout) } : {}),
        multa_pct: Number(f.multa_pct!.replace(",", ".")) || 0,
        juros_mes_pct: Number(f.juros_mes_pct!.replace(",", ".")) || 0,
        nosso_numero_inicial: Math.max(1, Number(f.nosso_numero_inicial) || 1),
      }),
    onSuccess: aoSalvar,
  });
  const campo = (k: string, rotulo: string, ajuda?: string) => <Campo key={k} rotulo={rotulo} ajuda={ajuda} value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} />;
  const banco = BANCOS_CNAB.find((b) => b.numero === f.banco_numero);
  return (
    <Modal titulo="Boleto por arquivo (remessa e retorno)" aoFechar={aoFechar}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-zinc-500">Para quem não tem a API do banco: o Gesthor gera o arquivo de remessa, você sobe no internet banking e depois traz o arquivo de retorno. Os dados vêm do contrato de cobrança (convênio) com o seu banco.</p>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Banco</span>
          <select className="h-11 rounded-xl border border-zinc-200 bg-white px-3" value={f.banco_numero} onChange={(e) => setF({ ...f, banco_numero: e.target.value })}>
            {BANCOS_CNAB.map((b) => (
              <option key={b.numero} value={b.numero}>
                {b.numero} · {b.nome}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Layout do arquivo</span>
          <select className="h-11 rounded-xl border border-zinc-200 bg-white px-3" value={f.layout} onChange={(e) => setF({ ...f, layout: e.target.value })}>
            <option value="">Padrão do banco (CNAB {banco?.layout})</option>
            <option value="240">CNAB 240</option>
            <option value="400">CNAB 400</option>
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-4 [&>*]:min-w-0">
          {campo("agencia", "Agência")}
          {campo("digito_agencia", "Dígito")}
          {campo("conta", "Conta")}
          {campo("digito_conta", "Dígito")}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          {campo("convenio", "Convênio")}
          {campo("codigo_cedente", "Código do beneficiário")}
          {campo("carteira", "Carteira")}
          {campo("modalidade", "Modalidade (se o banco pedir)")}
        </div>
        <div className="grid gap-3 sm:grid-cols-3 [&>*]:min-w-0">
          {campo("multa_pct", "Multa (%)")}
          {campo("juros_mes_pct", "Juros ao mês (%)")}
          {campo("nosso_numero_inicial", "Nosso número inicial", "Continue de onde o sistema antigo parou")}
        </div>
        {campo("instrucoes", "Instrução no boleto (opcional)")}
        {salvar.isError && <Aviso>{salvar.error instanceof ErroApi ? salvar.error.message : "Não deu para salvar."}</Aviso>}
        <div className="flex justify-end gap-2">
          <Botao variante="fantasma" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao carregando={salvar.isPending} disabled={!f.agencia?.trim() || !f.conta?.trim()} onClick={() => salvar.mutate()}>
            Salvar
          </Botao>
        </div>
      </div>
    </Modal>
  );
}
