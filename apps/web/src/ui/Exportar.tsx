/**
 * Botão "Exportar" das listagens (spec 73 §8): baixa o que está filtrado na tela em Excel (.xlsx) ou CSV, ou abre a
 * versão para imprimir/salvar em PDF. Sem biblioteca: o .xlsx sai do @caixai/core.
 */
import { gerarCsv, gerarXlsx, type Celula } from "@caixai/core";
import { Download, FileSpreadsheet, FileText, Mail, MessageCircle, Printer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { baixarDaApi } from "../api";
import { cn } from "./base";
import { EnviarArquivo, useCanaisEnvio, type Canal } from "./EnviarArquivo";

export interface DadosExportar {
  /** vira o nome do arquivo e o título do PDF */
  nome: string;
  colunas: string[];
  linhas: Celula[][];
  /** linha de contexto no PDF (ex.: filtros ativos, período) */
  subtitulo?: string | undefined;
}

const arquivo = (nome: string) =>
  `${nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\w]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase()}-${new Date().toISOString().slice(0, 10)}`;

function baixar(nomeArq: string, dados: BlobPart, tipo: string) {
  const url = URL.createObjectURL(new Blob([dados], { type: tipo }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nomeArq;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** HTML da versão para imprimir (o usuário escolhe "Salvar como PDF" no diálogo do navegador). */
export function htmlParaImprimir(d: DadosExportar): string {
  const fmt = (v: Celula) => (v === null || v === undefined ? "" : typeof v === "number" ? v.toLocaleString("pt-BR") : String(v));
  const num = d.colunas.map((_, j) => d.linhas.length > 0 && d.linhas.every((l) => l[j] === null || l[j] === undefined || l[j] === "" || typeof l[j] === "number"));
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(d.nome)}</title><style>
  body{font-family:system-ui,Segoe UI,Arial,sans-serif;color:#0B2A36;margin:24px}
  h1{font-size:18px;margin:0}p{color:#555;font-size:12px;margin:4px 0 16px}
  table{border-collapse:collapse;width:100%;font-size:11px}th{background:#0B2A36;color:#fff;text-align:left;padding:6px 8px}
  td{padding:5px 8px;border-bottom:1px solid #e5e7eb}tr:nth-child(even) td{background:#f6f8f9}.n{text-align:right;font-variant-numeric:tabular-nums}
  @page{size:A4 landscape;margin:12mm}
  </style></head><body><h1>${esc(d.nome)}</h1><p>${esc(d.subtitulo ?? "")}${d.subtitulo ? " · " : ""}${d.linhas.length} linha(s) · gerado em ${new Date().toLocaleString("pt-BR")} · Gesthor</p>
  <table><thead><tr>${d.colunas.map((c, j) => `<th${num[j] ? ' class="n"' : ""}>${esc(c)}</th>`).join("")}</tr></thead><tbody>${d.linhas
    .map((l) => `<tr>${d.colunas.map((_, j) => `<td${num[j] ? ' class="n"' : ""}>${esc(fmt(l[j]))}</td>`).join("")}</tr>`)
    .join("")}</tbody></table><script>window.onload=()=>{window.print()}</script></body></html>`;
}

export function Exportar({ dados, className }: { dados: () => DadosExportar | Promise<DadosExportar>; className?: string }) {
  const [aberto, setAberto] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [envio, setEnvio] = useState<Canal | null>(null);
  const canais = useCanaisEnvio();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false);
    };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberto]);
  const fazer = async (tipo: "xlsx" | "csv" | "pdf" | "pdf_arquivo") => {
    setAberto(false);
    // a janela do PDF abre já no clique (senão o navegador bloqueia) e recebe o conteúdo depois
    const w = tipo === "pdf" ? window.open("", "_blank") : null;
    setOcupado(true);
    try {
      const d = await dados();
      if (tipo === "xlsx") baixar(`${arquivo(d.nome)}.xlsx`, gerarXlsx([{ aba: d.nome, colunas: d.colunas, linhas: d.linhas }]) as BlobPart, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      else if (tipo === "csv") baixar(`${arquivo(d.nome)}.csv`, gerarCsv({ aba: d.nome, colunas: d.colunas, linhas: d.linhas }), "text/csv;charset=utf-8");
      else if (tipo === "pdf_arquivo") {
        // PDF pronto do servidor (cabeçalho da loja, filtro no subtítulo, colunas e página): spec 81 item 39
        const b = await baixarDaApi("/v1/envios/pdf", { tabela: { nome: d.nome, ...(d.subtitulo ? { subtitulo: d.subtitulo } : {}), colunas: d.colunas, linhas: d.linhas } });
        baixar(`${arquivo(d.nome)}.pdf`, b, "application/pdf");
      }
      else if (w) {
        w.document.open();
        w.document.write(htmlParaImprimir(d));
        w.document.close();
      }
    } catch {
      w?.close();
      window.alert("Não deu para exportar agora. Tente de novo.");
    } finally {
      setOcupado(false);
    }
  };
  return (
    <div ref={ref} className={cn("relative", className)}>
      <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto} aria-haspopup="menu" className="flex h-11 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium active:bg-zinc-50">
        <Download className="size-4" aria-hidden /> {ocupado ? "Gerando…" : "Exportar"}
      </button>
      {aberto && (
        <div role="menu" className="absolute right-0 top-full z-30 mt-2 w-56 overflow-hidden rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-xl">
          {(
            [
              ["xlsx", FileSpreadsheet, "Excel (.xlsx)"],
              ["pdf_arquivo", FileText, "PDF (baixar)"],
              ["pdf", Printer, "Imprimir"],
              ["csv", FileText, "CSV"],
            ] as const
          ).map(([t, I, rot]) => (
            <button key={t} type="button" role="menuitem" onClick={() => void fazer(t)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-zinc-50">
              <I className="size-4 text-zinc-500" aria-hidden /> {rot}
            </button>
          ))}
          <div className="my-1 border-t border-zinc-100" />
          {canais.data?.whatsapp && (
            <button type="button" role="menuitem" onClick={() => (setAberto(false), setEnvio("whatsapp"))} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-zinc-50">
              <MessageCircle className="size-4 text-emerald-600" aria-hidden /> Enviar por WhatsApp
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => (setAberto(false), setEnvio("email"))} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-zinc-50">
            <Mail className="size-4 text-zinc-500" aria-hidden /> Enviar por e-mail
          </button>
        </div>
      )}
      {envio && <EnviarArquivo conteudo={{ tipo: "tabela", dados }} canalInicial={envio} aoFechar={() => setEnvio(null)} />}
    </div>
  );
}
