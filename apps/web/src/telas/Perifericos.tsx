import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Printer, Scale } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Selo, Titulo, cn } from "../ui/base";
import { Interruptor, Linha, Seletor, Vazio } from "../ui/busca";
import { PainelLateral } from "../ui/painel";
import { nomeArea, useAreas } from "../food/areas";

interface ImpressoraApi {
  id: string;
  nome: string;
  tipo: "rede" | "usb" | "serial";
  endereco: string;
  largura: 32 | 48;
  abre_gaveta: boolean;
  padrao: boolean;
  deste_computador: boolean;
  /** Impressora da produção: tem um computador dono (só ele imprime as comandas). */
  tem_dono?: boolean;
  /** Este acesso vem de um Gesthor instalado que pode passar a imprimir nela. */
  pode_assumir?: boolean;
  rodape: string | null;
  setor: string | null;
}
interface BalancaApi {
  id: string;
  nome: string;
  protocolo: "toledo" | "filizola" | "urano";
  tipo: "serial" | "rede";
  endereco: string;
  baud: 2400 | 4800 | 9600 | 19200;
  deste_computador: boolean;
}
interface Disponiveis {
  impressoras: { nome: string; porta: string; driver: string }[];
  portas: string[];
  instalado: boolean;
}

type Rascunho = {
  id?: string;
  nome: string;
  tipo: "rede" | "usb" | "serial";
  endereco: string;
  largura: 32 | 48;
  abre_gaveta: boolean;
  padrao: boolean;
  so_este_computador: boolean;
  rodape: string;
  setor: string;
};
type RascunhoBalanca = {
  id?: string;
  nome: string;
  protocolo: BalancaApi["protocolo"];
  tipo: BalancaApi["tipo"];
  endereco: string;
  baud: BalancaApi["baud"];
  so_este_computador: boolean;
};

const VELOCIDADES = [9600, 19200, 38400, 115200] as const;
const NOME_PROTOCOLO: Record<BalancaApi["protocolo"], string> = {
  toledo: "Toledo",
  filizola: "Filizola",
  urano: "Urano",
};

/** Botões grandes para escolher da lista (sem digitar nem combobox). */
function Escolhas({ rotulo, opcoes, valor, aoEscolher, vazio }: { rotulo: string; opcoes: string[]; valor: string; aoEscolher: (v: string) => void; vazio: string }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-zinc-700">{rotulo}</span>
      {opcoes.length === 0 ? (
        <p className="text-sm text-zinc-500">{vazio}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {opcoes.map((o) => (
            <button
              key={o}
              type="button"
              onClick={() => aoEscolher(o)}
              className={cn("rounded-xl border px-4 py-2.5 text-sm transition-colors", o === valor ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:border-zinc-300")}
            >
              {o}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Perifericos() {
  const { instalado } = useSessao();
  const qc = useQueryClient();
  const lista = useQuery({
    queryKey: ["impressoras"],
    queryFn: () => api<ImpressoraApi[]>("GET", "/v1/impressoras"),
  });
  const balancas = useQuery({
    queryKey: ["balancas"],
    queryFn: () => api<BalancaApi[]>("GET", "/v1/balancas"),
  });
  const disp = useQuery({
    queryKey: ["perifericos-disponiveis"],
    queryFn: () => api<Disponiveis>("GET", "/v1/perifericos/disponiveis"),
    staleTime: 30_000,
  });
  const [edicao, setEdicao] = useState<Rascunho | null>(null);
  const areas = useAreas();
  const [balanca, setBalanca] = useState<RascunhoBalanca | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const portas = disp.data?.portas ?? [];

  const salvar = useMutation({
    mutationFn: (r: Rascunho) => {
      const corpo = {
        nome: r.nome,
        tipo: r.tipo,
        endereco: r.endereco,
        largura: r.largura,
        abre_gaveta: r.abre_gaveta,
        padrao: r.padrao,
        so_este_computador: r.so_este_computador,
        rodape: r.rodape.trim() || null,
        setor: r.setor.trim() || null,
      };
      return r.id ? api("PUT", `/v1/impressoras/${r.id}`, corpo) : api("POST", "/v1/impressoras", corpo);
    },
    onSuccess: () => (setEdicao(null), void qc.invalidateQueries({ queryKey: ["impressoras"] })),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });
  const testar = useMutation({
    mutationFn: (id: string) => api("POST", `/v1/impressoras/${id}/teste`, {}),
    onSuccess: () =>
      setMsg({
        tipo: "ok",
        texto: "Página de teste enviada. Confira os acentos e o corte do papel.",
      }),
    onError: (e) =>
      setMsg({
        tipo: "erro",
        texto: e instanceof ErroApi ? e.message : "Falha no teste.",
      }),
  });
  const salvarBalanca = useMutation({
    mutationFn: (r: RascunhoBalanca) => {
      const corpo = {
        nome: r.nome,
        protocolo: r.protocolo,
        tipo: r.tipo,
        endereco: r.endereco,
        baud: r.baud,
        so_este_computador: r.so_este_computador,
      };
      return r.id ? api("PUT", `/v1/balancas/${r.id}`, corpo) : api("POST", "/v1/balancas", corpo);
    },
    onSuccess: () => (setBalanca(null), void qc.invalidateQueries({ queryKey: ["balancas"] }), void qc.invalidateQueries({ queryKey: ["balanca-caixa"] })),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });
  const apagarBalanca = useMutation({
    mutationFn: (id: string) => api("DELETE", `/v1/balancas/${id}`),
    onSuccess: () => (setBalanca(null), void qc.invalidateQueries({ queryKey: ["balancas"] }), void qc.invalidateQueries({ queryKey: ["balanca-caixa"] })),
  });
  const testarBalanca = useMutation({
    mutationFn: (id: string) => api<{ peso: number | null; mensagem: string | null }>("POST", `/v1/balancas/${id}/teste`, {}),
    onSuccess: (r) =>
      setMsg(
        r.peso !== null
          ? {
              tipo: "ok",
              texto: `A balança respondeu: ${(r.peso / 1000).toFixed(3).replace(".", ",")} kg.`,
            }
          : { tipo: "erro", texto: r.mensagem ?? "Leitura inválida." },
      ),
    onError: (e) =>
      setMsg({
        tipo: "erro",
        texto: e instanceof ErroApi ? e.message : "Falha no teste.",
      }),
  });

  const [portaSerial, velSerial] = (edicao?.endereco ?? "").split(":");

  return (
    <>
      <Titulo
        titulo="Periféricos"
        descricao="Impressora, gaveta, balança e leitor. Eles funcionam no aplicativo Gesthor instalado no computador (caixa, balcão, totem, cozinha...)."
        acao={
          <Botao
            onClick={() => (
              setErro(null),
              setEdicao({
                nome: "",
                tipo: "rede",
                endereco: "",
                largura: 48,
                abre_gaveta: true,
                padrao: true,
                so_este_computador: true,
                rodape: "",
                setor: "",
              })
            )}
          >
            <Plus className="size-4" aria-hidden /> Nova impressora
          </Botao>
        }
      />
      {!instalado && (
        <div className="mb-6">
          <Aviso tipo="info">
            Você está no navegador. Cadastre aqui; o teste, a impressão e a balança funcionam no aplicativo Gesthor instalado no computador.{" "}
            <a href="#/aparelhos" className="font-medium underline underline-offset-4">
              Baixar o aplicativo
            </a>
          </Aviso>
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
            <button
              className="flex min-w-0 items-center gap-4 text-left"
              onClick={() => (
                setErro(null),
                setEdicao({
                  id: i.id,
                  nome: i.nome,
                  tipo: i.tipo,
                  endereco: i.endereco,
                  largura: i.largura,
                  abre_gaveta: i.abre_gaveta,
                  padrao: i.padrao,
                  so_este_computador: i.deste_computador,
                  rodape: i.rodape ?? "",
                  setor: i.setor ?? "",
                })
              )}
            >
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600">
                <Printer className="size-5" aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="truncate font-medium">{i.nome}</div>
                <div className="truncate text-sm text-zinc-500">
                  {i.tipo === "usb" ? "USB · " : i.tipo === "serial" ? "Serial · " : ""}
                  {i.endereco} · papel {i.largura === 48 ? "80 mm" : "58 mm"}
                  {i.abre_gaveta ? " · abre gaveta" : ""}
                </div>
              </div>
            </button>
            <div className="flex shrink-0 items-center gap-3">
              {i.setor && <Selo>Produção · {i.setor}</Selo>}
              {i.padrao && !i.setor && <Selo tom="marca">Padrão</Selo>}
              {i.setor ? (
                i.deste_computador ? <Selo>Imprime por este computador</Selo> : i.tem_dono ? <Selo>Imprime por outro computador</Selo> : <Selo tom="alerta">Sem computador dono</Selo>
              ) : (
                i.deste_computador && <Selo>Este computador</Selo>
              )}
              {i.setor && i.pode_assumir && (
                <Botao
                  variante="secundario"
                  carregando={salvar.isPending && salvar.variables?.id === i.id}
                  onClick={() =>
                    salvar.mutate({ id: i.id, nome: i.nome, tipo: i.tipo, endereco: i.endereco, largura: i.largura, abre_gaveta: i.abre_gaveta, padrao: i.padrao, so_este_computador: true, rodape: i.rodape ?? "", setor: i.setor ?? "" })
                  }
                >
                  Imprimir por este computador
                </Botao>
              )}
              <Botao variante="secundario" carregando={testar.isPending && testar.variables === i.id} onClick={() => (setMsg(null), testar.mutate(i.id))}>
                Testar
              </Botao>
            </div>
          </Linha>
        ))}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>Nenhuma impressora. Cadastre a do caixa para imprimir o cupom.</Vazio>}
      </div>

      <div className="mt-12 mb-4 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Balança</h2>
          <p className="text-sm text-zinc-500">Produto vendido por peso pega o peso da balança sozinho no caixa.</p>
        </div>
        <Botao
          variante="secundario"
          onClick={() => (
            setErro(null),
            setBalanca({
              nome: "",
              protocolo: "toledo",
              tipo: "serial",
              endereco: portas[0] ?? "",
              baud: 9600,
              so_este_computador: true,
            })
          )}
        >
          <Plus className="size-4" aria-hidden /> Nova balança
        </Botao>
      </div>
      <div className="flex flex-col gap-3">
        {(balancas.data ?? []).map((b) => (
          <Linha key={b.id}>
            <button
              className="flex min-w-0 items-center gap-4 text-left"
              onClick={() => (
                setErro(null),
                setBalanca({
                  id: b.id,
                  nome: b.nome,
                  protocolo: b.protocolo,
                  tipo: b.tipo,
                  endereco: b.endereco,
                  baud: b.baud,
                  so_este_computador: b.deste_computador,
                })
              )}
            >
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600">
                <Scale className="size-5" aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="truncate font-medium">{b.nome}</div>
                <div className="truncate text-sm text-zinc-500">
                  {NOME_PROTOCOLO[b.protocolo]} · {b.tipo === "serial" ? `${b.endereco} a ${b.baud}` : b.endereco}
                </div>
              </div>
            </button>
            <div className="flex shrink-0 items-center gap-3">
              {b.deste_computador && <Selo>Este computador</Selo>}
              <Botao variante="secundario" carregando={testarBalanca.isPending && testarBalanca.variables === b.id} onClick={() => (setMsg(null), testarBalanca.mutate(b.id))}>
                Ler peso
              </Botao>
            </div>
          </Linha>
        ))}
        {balancas.isSuccess && balancas.data.length === 0 && <Vazio>Nenhuma balança. Sem ela, o caixa digita o peso.</Vazio>}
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
              aoMudar={(v) =>
                setEdicao({
                  ...edicao,
                  tipo: v,
                  endereco: v === "serial" ? `${portas[0] ?? "COM1"}:9600` : v === "usb" ? (disp.data?.impressoras[0]?.nome ?? "") : "",
                })
              }
            />
            {edicao.tipo === "rede" && (
              <Campo
                rotulo="Endereço da impressora"
                placeholder="192.168.0.50"
                ajuda="O IP aparece na página de configuração que a impressora imprime ao ligar segurando o botão de avanço."
                value={edicao.endereco}
                onChange={(e) => setEdicao({ ...edicao, endereco: e.target.value })}
              />
            )}
            {edicao.tipo === "usb" && (
              <>
                <Escolhas
                  rotulo="Impressora instalada no Windows"
                  opcoes={(disp.data?.impressoras ?? []).map((i) => i.nome)}
                  valor={edicao.endereco}
                  aoEscolher={(v) => setEdicao({ ...edicao, endereco: v })}
                  vazio={
                    disp.data?.instalado
                      ? "Nenhuma impressora instalada neste Windows. Instale o driver da impressora e volte aqui."
                      : "A lista aparece no Gesthor instalado. Aqui, digite o nome exato da impressora no Windows."
                  }
                />
                {!disp.data?.instalado && (
                  <Campo rotulo="Nome no Windows" placeholder="EPSON TM-T20 Receipt" value={edicao.endereco} onChange={(e) => setEdicao({ ...edicao, endereco: e.target.value })} />
                )}
              </>
            )}
            {edicao.tipo === "serial" && (
              <>
                <Escolhas
                  rotulo="Porta"
                  opcoes={portas.length ? portas : ["COM1", "COM2", "COM3", "COM4"]}
                  valor={portaSerial ?? ""}
                  aoEscolher={(v) =>
                    setEdicao({
                      ...edicao,
                      endereco: `${v}:${velSerial || 9600}`,
                    })
                  }
                  vazio=""
                />
                <Escolhas
                  rotulo="Velocidade"
                  opcoes={VELOCIDADES.map(String)}
                  valor={velSerial ?? "9600"}
                  aoEscolher={(v) =>
                    setEdicao({
                      ...edicao,
                      endereco: `${portaSerial || "COM1"}:${v}`,
                    })
                  }
                  vazio=""
                />
              </>
            )}
            <Seletor
              rotulo="Papel"
              valor={edicao.largura}
              opcoes={[
                { valor: 48, nome: "80 mm (comum)" },
                { valor: 32, nome: "58 mm (estreito)" },
              ]}
              aoMudar={(v) => setEdicao({ ...edicao, largura: v })}
            />
            <Escolhas
              rotulo="Para que serve"
              opcoes={["Cupom do caixa", ...(areas.data ?? []).map((ar) => ar.nome), ...(edicao.setor && !(areas.data ?? []).some((ar) => ar.chave === edicao.setor) ? [edicao.setor] : [])]}
              valor={edicao.setor ? nomeArea(areas.data, edicao.setor) : "Cupom do caixa"}
              aoEscolher={(v) => {
                const chave = v === "Cupom do caixa" ? "" : ((areas.data ?? []).find((ar) => ar.nome === v)?.chave ?? v.toLowerCase());
                setEdicao({ ...edicao, setor: chave, ...(chave ? { padrao: false, abre_gaveta: false } : {}) });
              }}
              vazio=""
            />
            {edicao.setor ? (
              <p className="-mt-3 text-sm text-zinc-500">Os pedidos da área {nomeArea(areas.data, edicao.setor)} saem aqui sozinhos. Só um computador imprime nela: este, onde você está salvando (deixe a tela de Produção aberta nele). Os outros computadores e os celulares só lançam.</p>
            ) : (
              <p className="-mt-3 text-sm text-zinc-500">As áreas (Cozinha, Bar, Cozinha 2...) se cadastram na tela de Produção, botão Áreas, ou na ficha do produto.</p>
            )}
            <Interruptor
              rotulo="Abrir a gaveta"
              ajuda="A gaveta ligada à impressora abre nas vendas em dinheiro."
              marcado={edicao.abre_gaveta}
              aoMudar={(v) => setEdicao({ ...edicao, abre_gaveta: v })}
            />
            <Interruptor rotulo="Impressora padrão" ajuda="O cupom sai nela sem perguntar." marcado={edicao.padrao} aoMudar={(v) => setEdicao({ ...edicao, padrao: v })} />
            {instalado && (
              <Interruptor
                rotulo="Só deste computador"
                ajuda="Desligado: vale para todos os caixas da loja."
                marcado={edicao.so_este_computador}
                aoMudar={(v) => setEdicao({ ...edicao, so_este_computador: v })}
              />
            )}
            <Campo rotulo="Mensagem no fim do cupom" placeholder="Obrigado e volte sempre!" value={edicao.rodape} onChange={(e) => setEdicao({ ...edicao, rodape: e.target.value })} />
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>

      <PainelLateral
        aberto={!!balanca}
        titulo={balanca?.id ? "Editar balança" : "Nova balança"}
        aoFechar={() => setBalanca(null)}
        rodape={
          <>
            {balanca?.id && (
              <Botao variante="perigo" onClick={() => balanca.id && apagarBalanca.mutate(balanca.id)}>
                Remover
              </Botao>
            )}
            <Botao variante="secundario" onClick={() => setBalanca(null)}>
              Cancelar
            </Botao>
            <Botao carregando={salvarBalanca.isPending} onClick={() => balanca && (setErro(null), salvarBalanca.mutate(balanca))}>
              Salvar
            </Botao>
          </>
        }
      >
        {balanca && (
          <div className="flex flex-col gap-6">
            <Campo rotulo="Nome" autoFocus placeholder="Balança do caixa 1" value={balanca.nome} onChange={(e) => setBalanca({ ...balanca, nome: e.target.value })} />
            <Seletor
              rotulo="Marca (protocolo)"
              valor={balanca.protocolo}
              opcoes={[
                { valor: "toledo", nome: "Toledo" },
                { valor: "filizola", nome: "Filizola" },
                { valor: "urano", nome: "Urano" },
              ]}
              aoMudar={(v) => setBalanca({ ...balanca, protocolo: v })}
            />
            <Seletor
              rotulo="Ligada por"
              valor={balanca.tipo}
              opcoes={[
                { valor: "serial", nome: "Cabo serial (COM)" },
                { valor: "rede", nome: "Rede (conversor)" },
              ]}
              aoMudar={(v) =>
                setBalanca({
                  ...balanca,
                  tipo: v,
                  endereco: v === "serial" ? (portas[0] ?? "COM1") : "",
                })
              }
            />
            {balanca.tipo === "serial" ? (
              <>
                <Escolhas
                  rotulo="Porta"
                  opcoes={portas.length ? portas : ["COM1", "COM2", "COM3", "COM4"]}
                  valor={balanca.endereco}
                  aoEscolher={(v) => setBalanca({ ...balanca, endereco: v })}
                  vazio=""
                />
                <Escolhas
                  rotulo="Velocidade"
                  opcoes={["2400", "4800", "9600", "19200"]}
                  valor={String(balanca.baud)}
                  aoEscolher={(v) =>
                    setBalanca({
                      ...balanca,
                      baud: Number(v) as BalancaApi["baud"],
                    })
                  }
                  vazio=""
                />
                <p className="-mt-3 text-xs text-zinc-500">Quase todas usam 9600. Cabo USB-serial aparece como uma porta COM depois de instalar o driver dele.</p>
              </>
            ) : (
              <Campo
                rotulo="Endereço"
                placeholder="192.168.0.60:4001"
                ajuda="IP e porta do conversor serial-rede ligado na balança."
                value={balanca.endereco}
                onChange={(e) => setBalanca({ ...balanca, endereco: e.target.value })}
              />
            )}
            {instalado && (
              <Interruptor
                rotulo="Só deste computador"
                ajuda="Desligado: vale para todos os caixas da loja."
                marcado={balanca.so_este_computador}
                aoMudar={(v) => setBalanca({ ...balanca, so_este_computador: v })}
              />
            )}
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>
      <Catracas />
    </>
  );
}

const FABRICANTES: Record<string, { nome: string; modo: string; porta: number }> = {
  controlid: { nome: "Control iD (iDBlock, iDFlex, iDAccess)", modo: "a lista fica na catraca", porta: 80 },
  topdata: { nome: "Topdata Inner (FIT, Acesso)", modo: "a lista fica na catraca", porta: 80 },
  henry: { nome: "Henry 7x / Primme", modo: "o computador do caixa responde", porta: 3000 },
  toletus: { nome: "Toletus LiteNet2", modo: "o computador do caixa responde", porta: 7878 },
};

/** Catracas (spec 75 §2.2): o Gesthor instalado manda quem pode passar e continua funcionando sem internet. */
function Catracas() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["catracas"], queryFn: () => api<{ id: string; nome: string; fabricante: string; endereco: string; porta: number | null; ativo: number; situacao: string | null; sincronizado_em: number | null }[]>("GET", "/v1/catracas") });
  const [nova, setNova] = useState<{ nome: string; fabricante: string; endereco: string; porta: string; usuario: string; senha: string } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const criar = useMutation({
    mutationFn: () => api("POST", "/v1/catracas", { nome: nova!.nome, fabricante: nova!.fabricante, endereco: nova!.endereco, porta: nova!.porta ? Number(nova!.porta) : null, usuario: nova!.usuario || null, senha: nova!.senha || null }),
    onSuccess: () => (setNova(null), void qc.invalidateQueries({ queryKey: ["catracas"] })),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });
  return (
    <section className="mt-10 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Catracas</h2>
          <p className="text-sm text-zinc-500">Liberam quem está com a mensalidade em dia. O Gesthor instalado fala com a catraca pela rede da loja e continua funcionando sem internet.</p>
        </div>
        <Botao variante="secundario" onClick={() => (setErro(null), setNova({ nome: "Catraca da entrada", fabricante: "controlid", endereco: "", porta: "", usuario: "admin", senha: "" }))}>
          <Plus className="size-4" aria-hidden /> Nova catraca
        </Botao>
      </div>
      {(q.data ?? []).map((c) => (
        <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-5 py-3 text-sm">
          <span>
            <span className="font-medium">{c.nome}</span> <span className="text-zinc-500">· {FABRICANTES[c.fabricante]?.nome ?? c.fabricante} · {c.endereco}</span>
          </span>
          <span className={cn(c.situacao?.startsWith("sem resposta") ? "text-red-700" : "text-zinc-600")}>{c.situacao ?? "aguardando o caixa instalado"}</span>
        </div>
      ))}
      {nova && (
        <div className="grid gap-3 rounded-2xl border border-zinc-200 bg-white p-5 sm:grid-cols-2">
          {erro && <div className="sm:col-span-2"><Aviso>{erro}</Aviso></div>}
          <Campo rotulo="Nome" value={nova.nome} onChange={(e) => setNova({ ...nova, nome: e.target.value })} />
          <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-800">
            Fabricante
            <select className="h-12 rounded-xl border border-zinc-200 bg-white px-3 text-[15px]" value={nova.fabricante} onChange={(e) => setNova({ ...nova, fabricante: e.target.value })}>
              {Object.entries(FABRICANTES).map(([k, f]) => (
                <option key={k} value={k}>
                  {f.nome}
                </option>
              ))}
            </select>
            <span className="text-xs font-normal text-zinc-500">Sem internet: {FABRICANTES[nova.fabricante]!.modo}.</span>
          </label>
          <Campo rotulo="IP da catraca na rede da loja" placeholder="192.168.0.50" value={nova.endereco} onChange={(e) => setNova({ ...nova, endereco: e.target.value })} />
          <Campo rotulo={`Porta (padrão ${FABRICANTES[nova.fabricante]!.porta})`} inputMode="numeric" value={nova.porta} onChange={(e) => setNova({ ...nova, porta: e.target.value.replace(/\D/g, "") })} />
          {(nova.fabricante === "controlid" || nova.fabricante === "topdata") && (
            <>
              <Campo rotulo="Usuário da catraca" autoComplete="off" value={nova.usuario} onChange={(e) => setNova({ ...nova, usuario: e.target.value })} />
              <Campo rotulo="Senha da catraca" type="password" autoComplete="new-password" value={nova.senha} onChange={(e) => setNova({ ...nova, senha: e.target.value })} />
            </>
          )}
          <div className="flex gap-2 sm:col-span-2">
            <Botao variante="secundario" onClick={() => setNova(null)}>
              Cancelar
            </Botao>
            <Botao disabled={nova.endereco.trim().length < 3} carregando={criar.isPending} onClick={() => criar.mutate()}>
              Salvar catraca
            </Botao>
          </div>
        </div>
      )}
    </section>
  );
}
