/**
 * Receita no balcão ou no caixa (spec 73 §8.5): medicamento que retém receita (antibiótico, controlado) pede os dados da
 * receita antes de seguir. São os campos do livro de controlados e do SNGPC: quem prescreveu, a notificação (receita A,
 * B ou especial), o documento de quem compra e, no antibiótico, idade e sexo do paciente.
 */
import { DOCUMENTOS_COMPRADOR } from "@caixai/core";
import { FileText } from "lucide-react";
import { useState } from "react";
import { Aviso, Botao, Campo } from "../ui/base";
import { Modal } from "./modais";

export interface ReceitaCaixa {
  produto_id: string;
  prescritor: string;
  conselho: string;
  numero_conselho: string;
  uf_conselho: string;
  data_receita: string;
  paciente: string;
  paciente_documento: string | null;
  comprador: string | null;
  comprador_documento?: string | null;
  comprador_tipo_doc?: string | null;
  comprador_orgao?: string | null;
  comprador_uf?: string | null;
  numero_notificacao?: string | null;
  paciente_idade?: number | null;
  paciente_unidade_idade?: 1 | 2 | null;
  paciente_sexo?: 1 | 2 | null;
  veterinario?: boolean;
}

const sel = "h-12 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]";

export function ReceitaModal({ produtoId, produto, erro, aoFechar, aoConfirmar }: { produtoId: string; produto: string; erro: string | null; aoFechar: () => void; aoConfirmar: (r: ReceitaCaixa) => void }) {
  const hoje = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
  const [r, setR] = useState<ReceitaCaixa>({ produto_id: produtoId, prescritor: "", conselho: "CRM", numero_conselho: "", uf_conselho: "GO", data_receita: hoje, paciente: "", paciente_documento: null, comprador: null, comprador_documento: "", comprador_tipo_doc: "2", comprador_orgao: "SSP", comprador_uf: "GO", numero_notificacao: "", paciente_idade: null, paciente_unidade_idade: 1, paciente_sexo: null, veterinario: false });
  const ok = r.prescritor.trim().length >= 3 && r.numero_conselho.trim() && r.paciente.trim().length >= 3 && r.data_receita && (r.comprador_documento ?? "").trim().length >= 3;
  return (
    <Modal titulo="Receita" aoFechar={aoFechar} largura="lg">
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <FileText className="mt-0.5 size-5 shrink-0" aria-hidden />
          <span>
            <strong>{produto}</strong> retém receita. Confira a receita e preencha os dados: vão para o livro de controlados e para o SNGPC.
          </span>
        </div>
        {erro && <Aviso>{erro}</Aviso>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_96px_110px_64px]">
          <Campo rotulo="Quem prescreveu" autoFocus value={r.prescritor} onChange={(e) => setR({ ...r, prescritor: e.target.value })} />
          <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
            Conselho
            <select value={r.conselho} onChange={(e) => setR({ ...r, conselho: e.target.value })} className={sel}>
              {["CRM", "CRO", "CRMV", "COREN", "CRF", "RMS"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <Campo rotulo="Número" inputMode="numeric" value={r.numero_conselho} onChange={(e) => setR({ ...r, numero_conselho: e.target.value })} />
          <Campo rotulo="UF" maxLength={2} value={r.uf_conselho} onChange={(e) => setR({ ...r, uf_conselho: e.target.value.toUpperCase() })} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Data da receita" type="date" max={hoje} value={r.data_receita} onChange={(e) => setR({ ...r, data_receita: e.target.value })} ajuda="Antibiótico vale 10 dias; controle especial, 30." />
          <Campo rotulo="Nº da notificação" value={r.numero_notificacao ?? ""} maxLength={10} onChange={(e) => setR({ ...r, numero_notificacao: e.target.value })} ajuda="Receita amarela (A), azul (B) ou especial." />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_80px_130px] gap-3">
          <Campo rotulo="Paciente" value={r.paciente} onChange={(e) => setR({ ...r, paciente: e.target.value })} />
          <Campo rotulo="Idade" inputMode="numeric" value={r.paciente_idade ?? ""} onChange={(e) => setR({ ...r, paciente_idade: e.target.value ? Number(e.target.value.replace(/\D/g, "")) : null })} />
          <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
            Sexo
            <select value={r.paciente_sexo ?? ""} onChange={(e) => setR({ ...r, paciente_sexo: e.target.value ? (Number(e.target.value) as 1 | 2) : null })} className={sel}>
              <option value="">-</option>
              <option value="2">Feminino</option>
              <option value="1">Masculino</option>
            </select>
          </label>
        </div>
        <p className="-mt-2 text-xs text-zinc-500">Idade e sexo do paciente são obrigatórios em antibiótico.</p>
        <Campo rotulo="Quem está comprando (se não for o paciente)" value={r.comprador ?? ""} onChange={(e) => setR({ ...r, comprador: e.target.value || null })} />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_76px_64px]">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
            Documento de quem compra
            <select value={r.comprador_tipo_doc ?? "2"} onChange={(e) => setR({ ...r, comprador_tipo_doc: e.target.value })} className={sel}>
              {Object.entries(DOCUMENTOS_COMPRADOR).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <Campo rotulo="Número" value={r.comprador_documento ?? ""} onChange={(e) => setR({ ...r, comprador_documento: e.target.value })} />
          <Campo rotulo="Órgão" maxLength={6} value={r.comprador_orgao ?? ""} onChange={(e) => setR({ ...r, comprador_orgao: e.target.value.toUpperCase() })} />
          <Campo rotulo="UF" maxLength={2} value={r.comprador_uf ?? ""} onChange={(e) => setR({ ...r, comprador_uf: e.target.value.toUpperCase() })} />
        </div>
        <label className="flex items-center gap-2 text-sm text-zinc-700">
          <input type="checkbox" checked={!!r.veterinario} onChange={(e) => setR({ ...r, veterinario: e.target.checked })} /> Uso veterinário
        </label>
        <div className="flex gap-2">
          <Botao variante="secundario" className="flex-1" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao className="flex-1" disabled={!ok} onClick={() => aoConfirmar({ ...r, numero_notificacao: r.numero_notificacao?.trim() || null })}>
            Confirmar
          </Botao>
        </div>
      </div>
    </Modal>
  );
}
