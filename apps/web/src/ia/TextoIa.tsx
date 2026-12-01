/**
 * Resposta da IA com o markdown simples que os modelos usam (negrito, listas, títulos curtos), sem biblioteca e sem HTML:
 * tudo vira elemento React, então nada do texto é interpretado como código.
 */
import { Fragment, type ReactNode } from "react";

function negrito(linha: string): ReactNode[] {
  const partes = linha.split(/(\*\*[^*]+\*\*)/g);
  return partes.map((p, i) => (/^\*\*[^*]+\*\*$/.test(p) ? <strong key={i}>{p.slice(2, -2)}</strong> : <Fragment key={i}>{p.replace(/(^|\s)\*(\S[^*]*\S|\S)\*(?=\s|$)/g, "$1$2")}</Fragment>));
}

export function TextoIa({ texto }: { texto: string }) {
  const linhas = texto.split("\n");
  const blocos: ReactNode[] = [];
  let lista: { ordenada: boolean; itens: string[] } | null = null;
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
  for (const l of linhas) {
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
  return <>{blocos}</>;
}
