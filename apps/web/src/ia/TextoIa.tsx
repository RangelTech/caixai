/**
 * Resposta da IA com o markdown simples que os modelos usam (negrito, listas, títulos curtos, tabelas), sem biblioteca e
 * sem HTML: tudo vira elemento React, então nada do texto é interpretado como código.
 * *um asterisco* (negrito do WhatsApp) também vira negrito.
 */
import { Fragment, type ReactNode } from "react";

function negrito(linha: string): ReactNode[] {
  // _texto_ (itálico) vira texto discreto; o sublinhado no meio de palavra (nome_de_campo) fica como está
  const partes = linha.split(/(\*\*[^*]+\*\*|(?:^|(?<=\s))\*[^*\s](?:[^*]*[^*\s])?\*(?=\s|$|[.,;:!?)])|(?:^|(?<=\s))_[^_\s](?:[^_]*[^_\s])?_(?=\s|$|[.,;:!?)]))/g);
  return partes.map((p, i) =>
    /^\*\*[^*]+\*\*$/.test(p) ? (
      <strong key={i}>{p.slice(2, -2)}</strong>
    ) : /^\*[^*]+\*$/.test(p) ? (
      <strong key={i}>{p.slice(1, -1)}</strong>
    ) : /^_[^_]+_$/.test(p) ? (
      <em key={i} className="text-zinc-500">
        {p.slice(1, -1)}
      </em>
    ) : (
      <Fragment key={i}>{p}</Fragment>
    ),
  );
}

const celulas = (l: string) =>
  l
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
const ehSeparador = (l: string) => /^\s*\|?[\s:-]*\|[\s|:-]*$/.test(l) && l.includes("-");
const ehLinhaTabela = (l: string) => /^\s*\|.*\|\s*$/.test(l);

export function TextoIa({ texto }: { texto: string }) {
  const linhas = texto.split("\n");
  const blocos: ReactNode[] = [];
  let lista: { ordenada: boolean; itens: string[] } | null = null;
  let tabela: string[][] | null = null;
  const fecharLista = () => {
    if (!lista) return;
    const Tag = lista.ordenada ? "ol" : "ul";
    blocos.push(
      <Tag key={blocos.length} className={lista.ordenada ? "my-1 list-decimal pl-5" : "my-1 list-disc pl-5"}>
        {lista.itens.map((it, i) => (
          <li key={i}>{negrito(it)}</li>
        ))}
      </Tag>,
    );
    lista = null;
  };
  const fecharTabela = () => {
    if (!tabela) return;
    const [cab, ...corpo] = tabela;
    blocos.push(
      <div key={blocos.length} className="my-2 overflow-x-auto">
        <table className="min-w-full border-collapse text-sm">
          <thead>
            <tr>
              {cab!.map((c, i) => (
                <th key={i} className="border-b border-zinc-300 px-2 py-1 text-left font-semibold">
                  {negrito(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {corpo.map((r, i) => (
              <tr key={i} className="border-b border-zinc-100">
                {r.map((c, j) => (
                  <td key={j} className={j > 0 && /^[\sR$\d.,%-]+$/.test(c) ? "px-2 py-1 text-right tabular-nums" : "px-2 py-1"}>
                    {negrito(c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>,
    );
    tabela = null;
  };
  for (const l of linhas) {
    if (ehLinhaTabela(l)) {
      fecharLista();
      if (ehSeparador(l)) continue;
      (tabela ??= []).push(celulas(l));
      continue;
    }
    fecharTabela();
    const item = /^\s*[-*•]\s+(.*)$/.exec(l);
    const num = /^\s*\d+[.)]\s+(.*)$/.exec(l);
    if (item || num) {
      const ordenada = !!num;
      if (lista && lista.ordenada !== ordenada) fecharLista();
      if (!lista) lista = { ordenada, itens: [] };
      lista.itens.push((item ?? num)![1]!);
      continue;
    }
    fecharLista();
    const titulo = /^#{1,4}\s+(.*)$/.exec(l);
    if (titulo) blocos.push(<div key={blocos.length} className="mt-2 font-semibold">{negrito(titulo[1]!)}</div>);
    else if (l.trim() === "") blocos.push(<div key={blocos.length} className="h-2" />);
    else blocos.push(<div key={blocos.length}>{negrito(l)}</div>);
  }
  fecharLista();
  fecharTabela();
  return <>{blocos}</>;
}
