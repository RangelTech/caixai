import { useSessao } from "../app";
import { montarMenu } from "../menu";
import { Cartao, Titulo } from "../ui/base";

export function Inicio() {
  const { eu } = useSessao();
  const itens = montarMenu(eu.telas).flatMap((g) => g.itens);
  const primeiro = eu.usuario.nome.split(" ")[0];
  return (
    <>
      <Titulo titulo={`Olá, ${primeiro}`} descricao={eu.empresa.nome} />
      {itens.length === 0 ? (
        <Cartao>
          <p className="text-zinc-600">As telas do seu perfil chegam nas próximas versões. Fale com o responsável da empresa se precisar de outro acesso.</p>
        </Cartao>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {itens.map((i) => (
            <a key={i.tela} href={`#${i.caminho}`} className="group rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
              <div className="font-semibold">{i.nome}</div>
              <div className="mt-1 text-sm text-zinc-500 transition-colors group-hover:text-zinc-700">Abrir</div>
            </a>
          ))}
        </div>
      )}
    </>
  );
}
