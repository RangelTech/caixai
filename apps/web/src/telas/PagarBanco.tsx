/**
 * Pagar fornecedores pelo banco (spec 72 §10, PagFor): quadro do contas a pagar (conta pagadora, gerar o arquivo de
 * pagamentos, subir o retorno) e a escolha de como cada conta sai no banco (boleto, Pix ou TED).
 */
import { lerLinhaDigitavel } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Landmark, Upload } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Modal } from "../pdv/modais";
import { Aviso, Botao, Campo, Cartao } from "../ui/base";
import { Seletor } from "../ui/busca";
import { reais } from "../ui/numeros";
import { base64DoArquivo } from "./MeuBanco";
import { dataBr } from "./Receber";
import { baixar } from "./Remessa";

interface ConfigPagFor {
  ligado: boolean;
  bancos: { numero: string; nome: string }[];
  conta: { banco: string; banco_nome: string; agencia: string; conta: string; convenio: string | null } | null;
}
interface Remessas {
  conta: { banco: string; agencia: string; conta: string } | null;
  prontas: { quantidade: number; total: number };
  no_banco: { id: string; descricao: string; valor: number; vencimento: string; pagfor_status: string; pagfor_erro: string | null }[];
  remessas: { id: string; numero: number; nome_arquivo: string; quantidade: number; total: number; momento: number }[];
}
export type FormaBanco = "boleto" | "pix" | "ted";

export const NOME_SITUACAO_BANCO: Record<string, { nome: string; tom: "neutro" | "marca" | "alerta" }> = {
  remessa: { nome: "No arquivo do banco", tom: "neutro" },
  agendado: { nome: "Agendada no banco", tom: "marca" },
  rejeitado: { nome: "Recusada pelo banco", tom: "alerta" },
  // conexão direta com o banco (spec 95)
  aprovacao: { nome: "Esperando sua aprovação", tom: "alerta" },
  aprovar_banco: { nome: "Aprovar no internet banking", tom: "alerta" },
  enviado: { nome: "Enviada ao banco", tom: "marca" },
  conferir: { nome: "Conferir no banco", tom: "alerta" },
  cancelado: { nome: "Cancelada no banco", tom: "neutro" },
  pago: { nome: "Paga pelo banco", tom: "marca" },
};

/** Quadro "Pagar pelo banco" no topo do contas a pagar. Não aparece se o servidor não tem a conexão com bancos. */
export function PagarPeloBanco() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["pagfor-cfg"], queryFn: () => api<ConfigPagFor>("GET", "/v1/bancos/pagfor"), retry: false });
  const rem = useQuery({ queryKey: ["pagfor-rem"], queryFn: () => api<Remessas>("GET", "/v1/pagar/remessas"), enabled: !!cfg.data?.conta });
  const [config, setConfig] = useState(false);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro" | "info"; texto: string } | null>(null);
  const atualizar = () => (void qc.invalidateQueries({ queryKey: ["pagfor-rem"] }), void qc.invalidateQueries({ queryKey: ["pagar"] }));
  const gerar = useMutation({
    mutationFn: () => api<{ id: string; nome_arquivo: string; quantidade: number; total: number; falhas: { motivo: string }[] }>("POST", "/v1/pagar/remessas", {}),
    onSuccess: async (r) => {
      setMsg({ tipo: r.falhas.length ? "info" : "ok", texto: `Arquivo com ${r.quantidade} pagamento${r.quantidade === 1 ? "" : "s"} (${reais(r.total)}) baixado. Suba ${r.nome_arquivo} no internet banking e aprove os pagamentos.${r.falhas.length ? ` Ficou de fora: ${r.falhas.map((f) => f.motivo).join("; ")}.` : ""}` });
      await baixar(`/v1/pagar/remessas/${r.id}/arquivo`, r.nome_arquivo).catch(() => undefined);
      atualizar();
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu para gerar." }),
  });
  const retorno = useMutation({
    mutationFn: async (f: File) => api<{ lidos: number; pagos: number; agendados: number; rejeitados: number; rejeicoes: string[] }>("POST", "/v1/pagar/retornos", { nome: f.name, arquivo: await base64DoArquivo(f) }),
    onSuccess: (r) => (setMsg({ tipo: r.rejeitados ? "info" : "ok", texto: `Retorno lido: ${r.pagos} paga${r.pagos === 1 ? "" : "s"} (baixadas), ${r.agendados} agendada${r.agendados === 1 ? "" : "s"}${r.rejeitados ? `, ${r.rejeitados} recusada${r.rejeitados === 1 ? "" : "s"} (${r.rejeicoes[0]})` : ""}.` }), atualizar()),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu para ler o retorno." }),
  });
  if (!cfg.data?.ligado) return null;
  const c = cfg.data.conta;
  const d = rem.data;
  return (
    <Cartao className="mb-6 flex flex-col gap-4 p-5" >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-zinc-100">
            <Landmark className="size-5 text-zinc-700" aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="font-semibold">Pagar pelo banco</p>
            <p className="text-sm text-zinc-500">
              {c
                ? `${c.banco_nome} · ag. ${c.agencia} · conta ${c.conta}. Marque como cada conta sai (boleto, Pix ou TED), gere o arquivo e aprove no seu banco. O retorno dá baixa sozinho.`
                : "Pague boletos, Pix e TED de fornecedores de uma vez: o Gesthor gera o arquivo de pagamentos, você sobe no internet banking e aprova. Funciona em 13 bancos, sem precisar de API do banco."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {c ? (
            <>
              <Botao carregando={gerar.isPending} disabled={!d?.prontas.quantidade} onClick={() => (setMsg(null), gerar.mutate())}>
                <Download className="size-4" aria-hidden /> Gerar arquivo{d?.prontas.quantidade ? ` (${d.prontas.quantidade} · ${reais(d.prontas.total)})` : ""}
              </Botao>
              <label className="flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium shadow-sm hover:bg-zinc-50">
                <Upload className="size-4" aria-hidden /> {retorno.isPending ? "Lendo…" : "Subir retorno"}
                <input
                  type="file"
                  className="sr-only"
                  aria-label="Arquivo de retorno de pagamentos"
                  accept=".ret,.txt,.RET,.TXT,.cnab,.dat"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) (setMsg(null), retorno.mutate(f));
                    e.target.value = "";
                  }}
                />
              </label>
              <Botao variante="fantasma" onClick={() => setConfig(true)}>
                Trocar conta
              </Botao>
            </>
          ) : (
            <Botao onClick={() => setConfig(true)}>Configurar a conta</Botao>
          )}
        </div>
      </div>
      {d && d.no_banco.length > 0 && (
        <div className="flex flex-col divide-y divide-zinc-100 rounded-2xl border border-zinc-200 text-sm">
          {d.no_banco.slice(0, 6).map((t) => (
            <div key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-2 [&>*]:min-w-0">
              <span className="flex-1">
                {t.descricao} · {reais(t.valor)} · {dataBr(t.vencimento)}
              </span>
              <span className={t.pagfor_status === "rejeitado" ? "text-red-700" : "text-zinc-500"}>{NOME_SITUACAO_BANCO[t.pagfor_status]?.nome ?? t.pagfor_status}{t.pagfor_erro ? `: ${t.pagfor_erro}` : ""}</span>
            </div>
          ))}
        </div>
      )}
      {d && d.remessas.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-zinc-600">Arquivos gerados ({d.remessas.length})</summary>
          <div className="mt-2 flex flex-col gap-1">
            {d.remessas.slice(0, 10).map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-3 text-zinc-600">
                <span className="flex-1">
                  Arquivo {r.numero} · {r.quantidade} pagamento{r.quantidade === 1 ? "" : "s"} · {reais(r.total)} · {new Date(r.momento).toLocaleDateString("pt-BR")}
                </span>
                <button type="button" className="flex items-center gap-1 font-medium text-zinc-900 hover:underline" onClick={() => void baixar(`/v1/pagar/remessas/${r.id}/arquivo`, r.nome_arquivo)}>
                  <Download className="size-3.5" aria-hidden /> {r.nome_arquivo}
                </button>
              </div>
            ))}
          </div>
        </details>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {config && <ConfigurarPagFor bancos={cfg.data.bancos} atual={c} aoFechar={() => setConfig(false)} aoSalvar={() => (setConfig(false), void qc.invalidateQueries({ queryKey: ["pagfor-cfg"] }), atualizar())} />}
    </Cartao>
  );
}

function ConfigurarPagFor({ bancos, atual, aoFechar, aoSalvar }: { bancos: ConfigPagFor["bancos"]; atual: ConfigPagFor["conta"]; aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState({ banco_numero: atual?.banco ?? "341", agencia: atual?.agencia ?? "", agencia_dv: "", conta: atual?.conta.split("-")[0] ?? "", conta_dv: atual?.conta.split("-")[1] ?? "", convenio: atual?.convenio ?? "" });
  const salvar = useMutation({ mutationFn: () => api("POST", "/v1/bancos/pagfor", Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim()))), onSuccess: aoSalvar });
  const campo = (k: keyof typeof f, rotulo: string, ajuda?: string) => <Campo rotulo={rotulo} ajuda={ajuda} inputMode={k === "convenio" ? "text" : "numeric"} autoComplete="off" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />;
  return (
    <Modal titulo="Conta de onde saem os pagamentos" aoFechar={aoFechar}>
      <div className="flex flex-col gap-4">
        <Seletor<string> rotulo="Banco" valor={f.banco_numero} opcoes={bancos.map((b) => ({ valor: b.numero, nome: `${b.numero} · ${b.nome}` }))} aoMudar={(v) => setF({ ...f, banco_numero: v })} />
        <div className="grid grid-cols-[1fr_90px] gap-3 [&>*]:min-w-0">
          {campo("agencia", "Agência")}
          {campo("agencia_dv", "Dígito")}
        </div>
        <div className="grid grid-cols-[1fr_90px] gap-3 [&>*]:min-w-0">
          {campo("conta", "Conta")}
          {campo("conta_dv", "Dígito")}
        </div>
        {campo("convenio", "Convênio de pagamentos", "Só alguns bancos pedem (Banco do Brasil, Caixa, Santander). Peça ao gerente o convênio do Pag-For / pagamento a fornecedores.")}
        <Aviso tipo="info">Antes do primeiro arquivo, peça ao banco para liberar o envio de arquivo de pagamentos (CNAB 240) no internet banking da empresa. Não precisa de API nem de certificado.</Aviso>
        {salvar.isError && <Aviso>{salvar.error instanceof ErroApi ? salvar.error.message : "Não deu para salvar."}</Aviso>}
        <div className="flex justify-end gap-2">
          <Botao variante="fantasma" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao carregando={salvar.isPending} disabled={!f.agencia.trim() || !f.conta.trim() || !f.conta_dv.trim()} onClick={() => salvar.mutate()}>
            Salvar conta
          </Botao>
        </div>
      </div>
    </Modal>
  );
}

/** Dentro da conta a pagar: como ela sai pelo banco. */
export function ComoPagarNoBanco({ conta, aoSalvar }: { conta: { id: string; saldo: number; pagar_banco: { forma: FormaBanco } | null; pagfor_status: string | null; pagfor_erro: string | null }; aoSalvar: () => void }) {
  const cfg = useQuery({ queryKey: ["pagfor-cfg"], queryFn: () => api<ConfigPagFor>("GET", "/v1/bancos/pagfor"), retry: false });
  const [forma, setForma] = useState<FormaBanco | "">(conta.pagar_banco?.forma ?? "");
  const [linha, setLinha] = useState("");
  const [chave, setChave] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const salvar = useMutation({
    mutationFn: () => api<{ aviso: string | null }>("PUT", `/v1/pagar/${conta.id}/banco`, { forma: forma || null, ...(forma === "boleto" ? { linha } : {}), ...(forma === "pix" && chave.trim() ? { pix_chave: chave.trim() } : {}) }),
    onSuccess: (r) => (setAviso(r.aviso ?? "Salvo. Entra no próximo arquivo de pagamentos."), aoSalvar()),
  });
  if (!cfg.data?.conta) return null;
  const travada = conta.pagfor_status === "remessa" || conta.pagfor_status === "agendado";
  const lida = forma === "boleto" && linha ? lerLinhaDigitavel(linha) : null;
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">Pagar pelo banco</span>
        {conta.pagfor_status && <span className={conta.pagfor_status === "rejeitado" ? "text-sm text-red-700" : "text-sm text-zinc-500"}>{NOME_SITUACAO_BANCO[conta.pagfor_status]?.nome}</span>}
      </div>
      {conta.pagfor_erro && <Aviso>{conta.pagfor_erro}. Corrija e salve de novo para entrar no próximo arquivo.</Aviso>}
      {travada ? (
        <p className="text-sm text-zinc-500">Esta conta está no banco. A baixa vem com o arquivo de retorno.</p>
      ) : (
        <>
          <Seletor<FormaBanco | "">
            rotulo="Sai como"
            valor={forma}
            opcoes={[
              { valor: "", nome: "Não pagar pelo banco" },
              { valor: "boleto", nome: "Boleto" },
              { valor: "pix", nome: "Pix" },
              { valor: "ted", nome: "TED" },
            ]}
            aoMudar={setForma}
          />
          {forma === "boleto" && (
            <Campo
              rotulo="Linha digitável do boleto"
              inputMode="numeric"
              placeholder="00190.00009 01234.567890 ..."
              value={linha}
              onChange={(e) => setLinha(e.target.value)}
              ajuda={lida ? `Boleto de ${reais(lida.valor)}${lida.vencimento ? `, vence ${dataBr(lida.vencimento)}` : ""}.` : linha.replace(/\D/g, "").length >= 44 ? "Linha inválida: confira os números." : "Cole os números do boleto."}
            />
          )}
          {forma === "pix" && <Campo rotulo="Chave Pix (opcional)" placeholder="Em branco = a chave do cadastro do fornecedor" value={chave} onChange={(e) => setChave(e.target.value)} />}
          {forma === "ted" && <p className="text-sm text-zinc-500">Vai para a conta do cadastro do fornecedor (banco, agência e conta).</p>}
          {salvar.isError && <Aviso>{salvar.error instanceof ErroApi ? salvar.error.message : "Não deu para salvar."}</Aviso>}
          {aviso && !salvar.isError && <Aviso tipo="ok">{aviso}</Aviso>}
          <div className="flex justify-end">
            <Botao variante="secundario" carregando={salvar.isPending} disabled={forma === "boleto" && !lida} onClick={() => (setAviso(null), salvar.mutate())}>
              Salvar
            </Botao>
          </div>
        </>
      )}
    </div>
  );
}

interface PedidoDireto { forma?: "boleto" | "pix"; pix_chave?: string; conta_id: string; valor: number; vencimento: string | null; data: string; beneficiario: string | null; taxa: number | null; solicitante_id: string }
/**
 * Pagar DIRETO pela API do banco (spec 95 §5): boleto (lê no banco antes) ou Pix pela chave; alguém pede, e o dono aprova (quem pediu e aprova sozinho
 * digita o valor de novo). Só aparece quando há conta conectada direto com "pagar contas".
 */
export function PagarDireto({ conta, aoMudar }: { conta: { id: string; saldo: number; pagar_banco: { forma?: string; linha?: string; direto?: PedidoDireto } | null; pagfor_status: string | null; pagfor_erro: string | null }; aoMudar: () => void }) {
  const contas = useQuery({ queryKey: ["pagar-direto-contas"], queryFn: () => api<{ id: string; nome: string; ambiente: string; pix?: boolean; boleto?: boolean }[]>("GET", "/v1/pagar/banco-direto/contas"), retry: false });
  const [contaId, setContaId] = useState("");
  const [forma, setForma] = useState<"boleto" | "pix">(conta.pagar_banco?.forma === "pix" ? "pix" : "boleto");
  const [chave, setChave] = useState("");
  const [linha, setLinha] = useState(conta.pagar_banco?.linha ?? "");
  const [data, setData] = useState("");
  const [digitado, setDigitado] = useState("");
  const [lido, setLido] = useState<{ valor: number; vencimento: string | null; beneficiario: string | null; taxa: number | null } | null>(null);
  const msg = (e: unknown) => (e instanceof ErroApi ? e.message : "Não deu certo. Tente de novo.");
  const id = contaId || contas.data?.[0]?.id || "";
  const consultar = useMutation({ mutationFn: () => api<typeof lido>("POST", `/v1/pagar/${conta.id}/banco-direto/consultar`, { conta_id: id, linha }), onSuccess: setLido });
  const solicitar = useMutation({ mutationFn: () => api("POST", `/v1/pagar/${conta.id}/banco-direto/solicitar`, { conta_id: id, forma: f, ...(f === "boleto" ? { linha } : chave.trim() ? { pix_chave: chave.trim() } : {}), ...(data ? { data } : {}) }), onSuccess: aoMudar });
  const aprovar = useMutation({ mutationFn: () => api<{ aviso: string | null }>("POST", `/v1/pagar/${conta.id}/banco-direto/aprovar`, digitado ? { valor_digitado: Math.round(Number(digitado.replace(/\./g, "").replace(",", ".")) * 100) } : {}), onSuccess: aoMudar });
  const recusar = useMutation({ mutationFn: () => api("POST", `/v1/pagar/${conta.id}/banco-direto/recusar`), onSuccess: aoMudar });
  const resolver = useMutation({ mutationFn: (pago: boolean) => api("POST", `/v1/pagar/${conta.id}/banco-direto/resolver`, { pago }), onSuccess: aoMudar });
  const st = conta.pagfor_status;
  const pedido = conta.pagar_banco?.direto;
  // a conta do banco foi desconectada com um pagamento no meio: o painel continua, para o dono dizer se foi pago
  const emAndamento = !!pedido && ["aprovacao", "conferir", "enviado", "agendado", "aprovar_banco"].includes(st ?? "");
  if (!contas.data || (!contas.data.length && !emAndamento)) return null;
  const temPix = !!contas.data.find((c) => c.id === id)?.pix;
  // conta que só paga por Pix (Sicoob): sem a opção de boleto
  const temBoleto = contas.data.find((c) => c.id === id)?.boleto !== false;
  const soPix = temPix && !temBoleto;
  const f: "boleto" | "pix" = soPix ? "pix" : temPix ? forma : "boleto";
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4" data-pagar-direto>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">Pagar direto pelo banco</span>
        {st && NOME_SITUACAO_BANCO[st] && <span className="text-sm text-zinc-600">{NOME_SITUACAO_BANCO[st]!.nome}</span>}
      </div>
      {conta.pagfor_erro && st !== "aprovacao" && <Aviso>{conta.pagfor_erro}</Aviso>}
      {st === "aprovacao" && pedido ? (
        <>
          <p className="text-sm text-zinc-700">{pedido.forma === "pix" ? "Pix" : "Boleto"} de <b>{reais(pedido.valor)}</b>{pedido.beneficiario ? ` para ${pedido.beneficiario}` : ""}{pedido.pix_chave ? ` (chave ${pedido.pix_chave})` : ""}, pagamento em {dataBr(pedido.data)}{pedido.taxa ? ` (tarifa ${reais(pedido.taxa)})` : ""}.</p>
          <Campo rotulo="Digite o valor para confirmar (se foi você quem pediu)" inputMode="decimal" placeholder="150,00" value={digitado} onChange={(e) => setDigitado(e.target.value)} />
          {(aprovar.error || recusar.error) && <Aviso>{msg(aprovar.error ?? recusar.error)}</Aviso>}
          <div className="flex justify-end gap-2">
            <Botao variante="fantasma" carregando={recusar.isPending} onClick={() => recusar.mutate()}>Cancelar pedido</Botao>
            <Botao carregando={aprovar.isPending} onClick={() => aprovar.mutate()}>Aprovar e pagar</Botao>
          </div>
        </>
      ) : st === "conferir" && pedido ? (
        <>
          <p className="text-sm text-zinc-700">Abra o internet banking e procure este pagamento de <b>{reais(pedido.valor)}</b>. O que apareceu lá?</p>
          {resolver.error && <Aviso>{msg(resolver.error)}</Aviso>}
          <div className="flex flex-wrap justify-end gap-2">
            <Botao variante="secundario" carregando={resolver.isPending} onClick={() => window.confirm("Tem certeza de que o banco NÃO fez este pagamento? A conta será liberada para pagar de novo.") && resolver.mutate(false)}>Não foi pago</Botao>
            <Botao carregando={resolver.isPending} onClick={() => resolver.mutate(true)}>Foi pago</Botao>
          </div>
        </>
      ) : st === "remessa" ? (
        <p className="text-sm text-zinc-600">Esta conta já está no arquivo de pagamentos do banco.</p>
      ) : st && ["aprovar_banco", "agendado", "enviado", "pago"].includes(st) ? (
        <p className="text-sm text-zinc-600">{st === "aprovar_banco" ? "O banco pede a aprovação no internet banking (regra da sua conta). A baixa vem sozinha depois." : "A baixa vem sozinha quando o banco confirmar."}</p>
      ) : (
        <>
          {contas.data.length > 1 && (
            <Seletor<string> rotulo="Conta" valor={id} opcoes={contas.data.map((c) => ({ valor: c.id, nome: c.nome }))} aoMudar={setContaId} />
          )}
          {temPix && temBoleto && <Seletor<"boleto" | "pix"> rotulo="Pagar por" valor={forma} opcoes={[{ valor: "boleto", nome: "Boleto" }, { valor: "pix", nome: "Pix" }]} aoMudar={setForma} />}
          {f === "pix" && <Campo rotulo="Chave Pix de quem recebe" placeholder="Em branco = a chave do cadastro do fornecedor" value={chave} onChange={(e) => setChave(e.target.value)} ajuda={`Sai um Pix de ${reais(conta.saldo)}, o que falta desta conta.`} />}
          {f !== "pix" && <Campo rotulo="Linha digitável" inputMode="numeric" placeholder="Cole os números do boleto" value={linha} onChange={(e) => (setLinha(e.target.value), setLido(null))} />}
          {lido && f === "boleto" && <p className="text-sm text-zinc-700">O banco leu: <b>{reais(lido.valor)}</b>{lido.vencimento ? `, vence ${dataBr(lido.vencimento)}` : ""}{lido.beneficiario ? `, para ${lido.beneficiario}` : ""}{lido.valor !== conta.saldo ? ` (a conta está em ${reais(conta.saldo)})` : ""}.</p>}
          <Campo rotulo="Pagar em (opcional, padrão hoje)" type="date" value={data} onChange={(e) => setData(e.target.value)} />
          {(consultar.error || solicitar.error) && <Aviso>{msg(consultar.error ?? solicitar.error)}</Aviso>}
          <div className="flex justify-end gap-2">
            {f !== "pix" && <Botao variante="secundario" carregando={consultar.isPending} disabled={linha.replace(/\D/g, "").length < 44} onClick={() => consultar.mutate()}>Ler no banco</Botao>}
            <Botao carregando={solicitar.isPending} disabled={f === "boleto" && !lido} onClick={() => solicitar.mutate()}>Pedir pagamento</Botao>
          </div>
        </>
      )}
    </div>
  );
}
