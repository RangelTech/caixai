/**
 * Receita no caixa (spec 73 §8.5): medicamento que retém receita (antibiótico, controlado) pede os dados da receita antes
 * de fechar a venda. O caixa preenche uma vez por medicamento; a venda é reenviada com a receita.
 */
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
}

export function ReceitaModal({ produtoId, produto, erro, aoFechar, aoConfirmar }: { produtoId: string; produto: string; erro: string | null; aoFechar: () => void; aoConfirmar: (r: ReceitaCaixa) => void }) {
  const hoje = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
  const [r, setR] = useState<ReceitaCaixa>({ produto_id: produtoId, prescritor: "", conselho: "CRM", numero_conselho: "", uf_conselho: "GO", data_receita: hoje, paciente: "", paciente_documento: null, comprador: null });
  const ok = r.prescritor.trim().length >= 3 && r.numero_conselho.trim() && r.paciente.trim().length >= 3 && r.data_receita;
  return (
    <Modal titulo="Receita" aoFechar={aoFechar}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <FileText className="mt-0.5 size-5 shrink-0" aria-hidden />
          <span>
            <strong>{produto}</strong> retém receita. Confira a receita e preencha os dados (ficam no livro de controlados).
          </span>
        </div>
        {erro && <Aviso>{erro}</Aviso>}
        <Campo rotulo="Quem prescreveu" autoFocus value={r.prescritor} onChange={(e) => setR({ ...r, prescritor: e.target.value })} />
        <div className="grid grid-cols-[110px_1fr_80px] gap-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
            Conselho
            <select value={r.conselho} onChange={(e) => setR({ ...r, conselho: e.target.value })} className="h-12 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]">
              {["CRM", "CRO", "CRMV", "COREN", "CRF"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <Campo rotulo="Número" inputMode="numeric" value={r.numero_conselho} onChange={(e) => setR({ ...r, numero_conselho: e.target.value })} />
          <Campo rotulo="UF" maxLength={2} value={r.uf_conselho} onChange={(e) => setR({ ...r, uf_conselho: e.target.value.toUpperCase() })} />
        </div>
        <Campo rotulo="Data da receita" type="date" max={hoje} value={r.data_receita} onChange={(e) => setR({ ...r, data_receita: e.target.value })} ajuda="Antibiótico vale 10 dias; controle especial, 30." />
        <Campo rotulo="Paciente" value={r.paciente} onChange={(e) => setR({ ...r, paciente: e.target.value })} />
        <Campo rotulo="Quem está comprando (se não for o paciente)" value={r.comprador ?? ""} onChange={(e) => setR({ ...r, comprador: e.target.value || null })} />
        <div className="flex gap-2">
          <Botao variante="secundario" className="flex-1" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao className="flex-1" disabled={!ok} onClick={() => aoConfirmar(r)}>
            Confirmar e concluir
          </Botao>
        </div>
      </div>
    </Modal>
  );
}
