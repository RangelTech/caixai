import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Printer } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Selo, Titulo } from "../ui/base";
import { Interruptor, Linha, Seletor, Vazio } from "../ui/busca";
import { PainelLateral } from "../ui/painel";

interface ImpressoraApi {
  id: string;
  nome: string;
  tipo: "rede" | "usb" | "serial";
  endereco: string;
  largura: 32 | 48;
  abre_gaveta: boolean;
  padrao: boolean;
  deste_computador: boolean;
  rodape: string | null;
}

type Rascunho = { id?: string; nome: string; tipo: "rede" | "usb" | "serial"; endereco: string; largura: 32 | 48; abre_gaveta: boolean; padrao: boolean; so_este_computador: boolean; rodape: string };

export function Perifericos() {
  const { instalado } = useSessao();
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ["impressoras"], queryFn: () => api<ImpressoraApi[]>("GET", "/v1/impressoras") });
  const [edicao, setEdicao] = useState<Rascunho | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);

  const salvar = useMutation({
    mutationFn: (r: Rascunho) => {
      const corpo = { nome: r.nome, tipo: r.tipo, endereco: r.endereco, largura: r.largura, abre_gaveta: r.abre_gaveta, padrao: r.padrao, so_este_computador: r.so_este_computador, rodape: r.rodape.trim() || null };
      return r.id ? api("PUT", `/v1/impressoras/${r.id}`, corpo) : api("POST", "/v1/impressoras", corpo);
    },
    onSuccess: () => (setEdicao(null), void qc.invalidateQueries({ queryKey: ["impressoras"] })),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });
  const testar = useMutation({
    mutationFn: (id: string) => api("POST", `/v1/impressoras/${id}/teste`, {}),
    onSuccess: () => setMsg({ tipo: "ok", texto: "Página de teste enviada. Confira os acentos e o corte do papel." }),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Falha no teste." }),
  });

  return (
    <>
      <Titulo
        titulo="Periféricos"
        descricao="Impressora do cupom e gaveta. A impressão sai pelo Caixaí instalado no computador do caixa."
        acao={
          <Botao onClick={() => (setErro(null), setEdicao({ nome: "", tipo: "rede", endereco: "", largura: 48, abre_gaveta: true, padrao: true, so_este_computador: true, rodape: "" }))}>
            <Plus className="size-4" aria-hidden /> Nova impressora
          </Botao>
        }
      />
      {!instalado && (
        <div className="mb-6">
          <Aviso tipo="info">Você está no navegador. Cadastre aqui, mas o teste e a impressão funcionam no computador do caixa.</Aviso>
        </div>
      )}
      {msg && (
        <div className="mb-6">
          <Aviso tipo={msg.tipo === "ok" ? "ok" : "erro"}>{msg.texto}</Aviso>
        </div>
      )}
      <div className="flex flex-col gap-3">
        {(lista.data ?? []).map((i) => (
          <Linha key={i.id}>
            <button className="flex min-w-0 items-center gap-4 text-left" onClick={() => (setErro(null), setEdicao({ id: i.id, nome: i.nome, tipo: i.tipo, endereco: i.endereco, largura: i.largura, abre_gaveta: i.abre_gaveta, padrao: i.padrao, so_este_computador: i.deste_computador, rodape: i.rodape ?? "" }))}>
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600">
                <Printer className="size-5" aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="truncate font-medium">{i.nome}</div>
                <div className="truncate text-sm text-zinc-500">
                  {i.endereco} · papel {i.largura === 48 ? "80 mm" : "58 mm"}
                  {i.abre_gaveta ? " · abre gaveta" : ""}
                </div>
              </div>
            </button>
            <div className="flex shrink-0 items-center gap-3">
              {i.padrao && <Selo tom="marca">Padrão</Selo>}
              {i.deste_computador && <Selo>Este computador</Selo>}
              <Botao variante="secundario" carregando={testar.isPending && testar.variables === i.id} onClick={() => (setMsg(null), testar.mutate(i.id))}>
                Testar
              </Botao>
            </div>
          </Linha>
        ))}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>Nenhuma impressora. Cadastre a do caixa para imprimir o cupom.</Vazio>}
      </div>

      <PainelLateral
        aberto={!!edicao}
        titulo={edicao?.id ? "Editar impressora" : "Nova impressora"}
        aoFechar={() => setEdicao(null)}
        rodape={
          <>
            <Botao variante="secundario" onClick={() => setEdicao(null)}>
              Cancelar
            </Botao>
            <Botao carregando={salvar.isPending} onClick={() => edicao && (setErro(null), salvar.mutate(edicao))}>
              Salvar
            </Botao>
          </>
        }
      >
        {edicao && (
          <div className="flex flex-col gap-6">
            <Campo rotulo="Nome" autoFocus placeholder="Balcão" value={edicao.nome} onChange={(e) => setEdicao({ ...edicao, nome: e.target.value })} />
            <Seletor
              rotulo="Ligada por"
              valor={edicao.tipo}
              opcoes={[
                { valor: "rede", nome: "Rede (cabo ou Wi-Fi)" },
                { valor: "usb", nome: "USB" },
                { valor: "serial", nome: "Serial" },
              ]}
              aoMudar={(v) => setEdicao({ ...edicao, tipo: v })}
            />
            {edicao.tipo !== "rede" && <Aviso tipo="info">USB e serial chegam na próxima versão do app. Por enquanto use uma impressora de rede.</Aviso>}
            <Campo
              rotulo={edicao.tipo === "rede" ? "Endereço da impressora" : "Porta"}
              placeholder={edicao.tipo === "rede" ? "192.168.0.50" : "COM3"}
              ajuda={edicao.tipo === "rede" ? "O IP aparece na página de configuração que a impressora imprime ao ligar segurando o botão de avanço." : undefined}
              value={edicao.endereco}
              onChange={(e) => setEdicao({ ...edicao, endereco: e.target.value })}
            />
            <Seletor
              rotulo="Papel"
              valor={edicao.largura}
              opcoes={[
                { valor: 48, nome: "80 mm (comum)" },
                { valor: 32, nome: "58 mm (estreito)" },
              ]}
              aoMudar={(v) => setEdicao({ ...edicao, largura: v })}
            />
            <Interruptor rotulo="Abrir a gaveta" ajuda="A gaveta ligada à impressora abre nas vendas em dinheiro." marcado={edicao.abre_gaveta} aoMudar={(v) => setEdicao({ ...edicao, abre_gaveta: v })} />
            <Interruptor rotulo="Impressora padrão" ajuda="O cupom sai nela sem perguntar." marcado={edicao.padrao} aoMudar={(v) => setEdicao({ ...edicao, padrao: v })} />
            {instalado && <Interruptor rotulo="Só deste computador" ajuda="Desligado: vale para todos os caixas da loja." marcado={edicao.so_este_computador} aoMudar={(v) => setEdicao({ ...edicao, so_este_computador: v })} />}
            <Campo rotulo="Mensagem no fim do cupom" placeholder="Obrigado e volte sempre!" value={edicao.rodape} onChange={(e) => setEdicao({ ...edicao, rodape: e.target.value })} />
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>
    </>
  );
}
