import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Plus, Store, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, BASE, baixarGet, ErroApi, type EnderecoLoja, type LojaApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Cartao, Selo, Titulo } from "../ui/base";
import { Interruptor, Linha } from "../ui/busca";
import { PainelLateral } from "../ui/painel";
import { PedirExclusao } from "../ui/PedirExclusao";
import { buscarCep, formatarDocumento, formatarTelefone } from "./Pessoas";
import { montarMenu } from "../menu";

type Rascunho = { id?: string; nome: string; cnpj: string; telefone: string; nfce_auto: boolean; comprovante_auto: boolean; endereco: EnderecoLoja; aviso_email: boolean; aviso_whatsapp: boolean; os_tecnico: boolean; folha_dia: string };
const SEM_ENDERECO: EnderecoLoja = { cep: "", logradouro: "", numero: "", complemento: null, bairro: "", municipio: "", uf: "", cMun: null };
const enderecoPronto = (e: EnderecoLoja) => e.cep.replace(/\D/g, "").length === 8 && e.logradouro.trim().length >= 2 && e.numero.trim() && e.bairro.trim().length >= 2 && e.municipio.trim().length >= 2 && /^[A-Z]{2}$/.test(e.uf);

export function Empresa() {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const [nome, setNome] = useState(eu.empresa.nome);
  useEffect(() => {
    setNome(eu.empresa.nome);
  }, [eu.empresa.nome]);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const lojas = useQuery({ queryKey: ["lojas"], queryFn: () => api<LojaApi[]>("GET", "/v1/lojas") });
  const [edicao, setEdicao] = useState<Rascunho | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const salvarNome = useMutation({
    mutationFn: () => api("PATCH", "/v1/empresa", { nome }),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Nome salvo. Ele aparece no cupom." }), void qc.invalidateQueries({ queryKey: ["eu"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  const salvarLoja = useMutation({
    mutationFn: (r: Rascunho) => {
      const end = r.endereco;
      if (end.cep && !enderecoPronto(end)) throw new ErroApi(422, "endereco", "Endereço incompleto: CEP, rua, número, bairro, cidade e UF.");
      const corpo = { nome: r.nome, cnpj: r.cnpj.replace(/\D/g, "") || null, telefone: r.telefone.replace(/\D/g, "") || null, nfce_auto: r.nfce_auto, comprovante_auto: r.comprovante_auto, aviso_email: r.aviso_email, aviso_whatsapp: r.aviso_whatsapp, os_comissao: r.os_tecnico ? "tecnico" : "quem_cobrou", folha_dia: r.folha_dia ? Math.min(31, Math.max(1, Number(r.folha_dia))) : null, ...(end.cep ? { endereco: { ...end, complemento: end.complemento || null } } : {}) };
      return r.id ? api("PATCH", `/v1/lojas/${r.id}`, corpo) : api("POST", "/v1/lojas", corpo);
    },
    onSuccess: () => (setEdicao(null), void qc.invalidateQueries({ queryKey: ["lojas"] })),
    onError: (e) => setErro(e instanceof ErroApi ? (e.campos?.map((c) => c.mensagem).join(" ") || e.message) : "Não foi possível salvar."),
  });

  return (
    <>
      <Titulo
        titulo="Empresa e lojas"
        descricao="Dados que aparecem no cupom e nas notas."
        acao={
          <a href="#/empresa/plano" className="flex h-10 items-center rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium shadow-sm hover:bg-zinc-50">
            Meu plano e uso
          </a>
        }
      />
      <Cartao className="mb-8">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-[280px] flex-1">
            <Campo rotulo="Nome da empresa" value={nome} onChange={(e) => setNome(e.target.value)} />
          </div>
          <Botao disabled={nome.trim().length < 2 || nome === eu.empresa.nome} carregando={salvarNome.isPending} onClick={() => (setMsg(null), salvarNome.mutate())}>
            Salvar
          </Botao>
        </div>
        {msg && (
          <div className="mt-4">
            <Aviso tipo={msg.tipo === "ok" ? "ok" : "erro"}>{msg.texto}</Aviso>
          </div>
        )}
        <LogoDaEmpresa />
      </Cartao>
      <ModulosNoMenu />
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Lojas</h2>
        <Botao variante="secundario" onClick={() => (setErro(null), setEdicao({ nome: "", cnpj: "", telefone: "", nfce_auto: false, comprovante_auto: false, endereco: SEM_ENDERECO, aviso_email: true, aviso_whatsapp: true, os_tecnico: true, folha_dia: "" }))}>
          <Plus className="size-4" aria-hidden /> Nova loja
        </Botao>
      </div>
      <div className="flex flex-col gap-3">
        {(lojas.data ?? []).map((l) => (
          <Linha key={l.id} aoClicar={() => (setErro(null), setEdicao({ id: l.id, nome: l.nome, cnpj: formatarDocumento(l.cnpj), telefone: formatarTelefone(l.telefone), nfce_auto: !!l.nfce_auto, comprovante_auto: !!l.comprovante_auto, endereco: l.endereco ? { ...SEM_ENDERECO, ...l.endereco } : SEM_ENDERECO, aviso_email: l.aviso_email !== false, aviso_whatsapp: l.aviso_whatsapp !== false, os_tecnico: l.os_comissao !== "quem_cobrou", folha_dia: l.folha_dia ? String(l.folha_dia) : "" }))}>
            <div className="flex min-w-0 items-center gap-4">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600">
                <Store className="size-5" aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="truncate font-medium">{l.nome}</div>
                <div className="truncate text-sm text-zinc-500">{[formatarDocumento(l.cnpj), formatarTelefone(l.telefone)].filter(Boolean).join(" · ") || "Sem CNPJ"}</div>
              </div>
            </div>
            {!l.ativa && <Selo tom="alerta">Inativa</Selo>}
          </Linha>
        ))}
      </div>
      <PainelLateral
        aberto={!!edicao}
        titulo={edicao?.id ? "Editar loja" : "Nova loja"}
        aoFechar={() => setEdicao(null)}
        rodape={
          <>
            <Botao variante="secundario" onClick={() => setEdicao(null)}>
              Cancelar
            </Botao>
            <Botao carregando={salvarLoja.isPending} onClick={() => edicao && (setErro(null), salvarLoja.mutate(edicao))}>
              Salvar
            </Botao>
          </>
        }
      >
        {edicao && (
          <div className="flex flex-col gap-6">
            <Campo rotulo="Nome da loja" autoFocus value={edicao.nome} onChange={(e) => setEdicao({ ...edicao, nome: e.target.value })} />
            <Campo rotulo="CNPJ" inputMode="numeric" ajuda="Necessário para emitir nota fiscal." value={edicao.cnpj} onChange={(e) => setEdicao({ ...edicao, cnpj: e.target.value })} />
            <Campo rotulo="Telefone" inputMode="tel" value={edicao.telefone} onChange={(e) => setEdicao({ ...edicao, telefone: e.target.value })} />
            <EnderecoDaLoja valor={edicao.endereco} aoMudar={(endereco) => setEdicao({ ...edicao, endereco })} />
            <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-5">
              <div>
                <p className="font-semibold">Caixa: ao finalizar a venda</p>
                <p className="text-sm text-zinc-500">Sem nada marcado, o caixa pergunta na hora: cupom fiscal (1) ou comprovante (2). As duas marcadas: sai o cupom fiscal e o comprovante. Venda no crediário sempre imprime o termo para o cliente assinar.</p>
              </div>
              <Interruptor rotulo="Emitir cupom fiscal (NFC-e) automaticamente" marcado={edicao.nfce_auto} aoMudar={(v) => setEdicao({ ...edicao, nfce_auto: v })} />
              <Interruptor rotulo="Imprimir comprovante de venda automaticamente" ajuda="Comprovante é o detalhe da venda, sem valor fiscal." marcado={edicao.comprovante_auto} aoMudar={(v) => setEdicao({ ...edicao, comprovante_auto: v })} />
            </div>
            <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-5">
              <div>
                <p className="font-semibold">Nota para o cliente</p>
                <p className="text-sm text-zinc-500">Nota autorizada vai sozinha para o cliente da venda que tiver e-mail ou WhatsApp. Dá para mandar de novo pela venda.</p>
              </div>
              <Interruptor rotulo="Enviar por e-mail (XML e DANFE)" marcado={edicao.aviso_email} aoMudar={(v) => setEdicao({ ...edicao, aviso_email: v })} />
              <Interruptor rotulo="Enviar no WhatsApp da loja" ajuda="Com o WhatsApp conectado em Canais." marcado={edicao.aviso_whatsapp} aoMudar={(v) => setEdicao({ ...edicao, aviso_whatsapp: v })} />
              <Interruptor rotulo="Venda da OS conta para o técnico" ajuda="No relatório por vendedor e na comissão, a venda da ordem de serviço vai para quem fez o serviço, não para quem cobrou." marcado={edicao.os_tecnico} aoMudar={(v) => setEdicao({ ...edicao, os_tecnico: v })} />
              <Campo
                rotulo="Dia do pagamento dos salários"
                inputMode="numeric"
                placeholder="5"
                ajuda="Ao fechar a folha, os salários vão para o Contas a pagar nesse dia do mês seguinte (fim de semana ou feriado, no dia útil anterior)."
                value={edicao.folha_dia}
                onChange={(e) => setEdicao({ ...edicao, folha_dia: e.target.value.replace(/\D/g, "").slice(0, 2) })}
              />
            </div>
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>
      {eu.usuario.dono && <ContaDaEmpresa nomeEmpresa={eu.empresa.nome} />}
    </>
  );
}

/** Endereço da loja: aparece no rodapé da loja online e na retirada; o CEP preenche o resto. */
function EnderecoDaLoja({ valor, aoMudar }: { valor: EnderecoLoja; aoMudar: (e: EnderecoLoja) => void }) {
  const [buscando, setBuscando] = useState(false);
  const mudar = (k: keyof EnderecoLoja) => (e: React.ChangeEvent<HTMLInputElement>) => aoMudar({ ...valor, [k]: k === "uf" ? e.target.value.toUpperCase() : e.target.value });
  const cep = async (v: string) => {
    aoMudar({ ...valor, cep: v });
    if (v.replace(/\D/g, "").length !== 8) return;
    setBuscando(true);
    const r = await buscarCep(v);
    setBuscando(false);
    if (r) aoMudar({ ...valor, cep: r.cep ?? v, logradouro: r.logradouro || valor.logradouro, bairro: r.bairro || valor.bairro, municipio: r.municipio || valor.municipio, uf: r.uf || valor.uf, cMun: r.cMun || valor.cMun || null });
  };
  return (
    <fieldset className="flex flex-col gap-4 rounded-2xl border border-zinc-200 p-5">
      <legend className="px-1 font-semibold">Endereço da loja</legend>
      <p className="-mt-2 text-sm text-zinc-500">Aparece no rodapé da loja online (a lei exige) e para quem vai retirar.</p>
      <div className="grid grid-cols-[1fr_2fr] gap-3">
        <Campo rotulo={buscando ? "CEP (buscando…)" : "CEP"} inputMode="numeric" value={valor.cep} onChange={(e) => void cep(e.target.value)} />
        <Campo rotulo="Rua" value={valor.logradouro} onChange={mudar("logradouro")} />
      </div>
      <div className="grid grid-cols-[1fr_2fr] gap-3">
        <Campo rotulo="Número" value={valor.numero} onChange={mudar("numero")} />
        <Campo rotulo="Complemento" value={valor.complemento ?? ""} onChange={mudar("complemento")} />
      </div>
      <div className="grid grid-cols-[2fr_2fr_1fr] gap-3">
        <Campo rotulo="Bairro" value={valor.bairro} onChange={mudar("bairro")} />
        <Campo rotulo="Cidade" value={valor.municipio} onChange={mudar("municipio")} />
        <Campo rotulo="UF" maxLength={2} value={valor.uf} onChange={mudar("uf")} />
      </div>
    </fieldset>
  );
}

/** Módulos no menu (spec 77): todo plano tem tudo, mas cada negócio vê só o que usa. Esconder não tira o acesso. */
function ModulosNoMenu() {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const [ocultas, setOcultas] = useState<string[]>(eu.ocultas ?? []);
  useEffect(() => {
    setOcultas(eu.ocultas ?? []);
  }, [eu.ocultas]);
  const salvar = useMutation({
    mutationFn: (lista: string[]) => api("PATCH", "/v1/empresa", { telas_ocultas: lista }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["eu"] }),
  });
  if (!eu.usuario.dono) return null;
  const grupos = montarMenu(eu.telas);
  const trocar = (t: string) => {
    const nova = ocultas.includes(t) ? ocultas.filter((x) => x !== t) : [...ocultas, t];
    setOcultas(nova);
    salvar.mutate(nova);
  };
  return (
    <Cartao className="mb-8">
      <div className="font-semibold">Módulos no menu</div>
      <p className="mt-1 text-sm text-zinc-500">Todo plano tem todas as funções. Desmarque o que o seu negócio não usa e o menu fica só com o que interessa. Dá para voltar a qualquer hora.</p>
      <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {grupos.map((g) => (
          <div key={g.grupo}>
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-zinc-500">{g.nome}</div>
            <div className="flex flex-col gap-1.5">
              {g.itens.map((i) => (
                <label key={i.tela} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-zinc-900" disabled={i.tela === "empresa_lojas" || salvar.isPending} checked={!ocultas.includes(i.tela)} onChange={() => trocar(i.tela)} /> {i.nome}
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Cartao>
  );
}

const MOTIVOS: [string, string][] = [
  ["preco", "Achei caro"],
  ["faltou_funcao", "Faltou alguma função"],
  ["dificil_de_usar", "Difícil de usar"],
  ["fechei_a_empresa", "Fechei a empresa"],
  ["troquei_de_sistema", "Troquei de sistema"],
  ["suporte", "Problema com o suporte"],
  ["outro", "Outro motivo"],
];

/** Conta da empresa (spec 81 itens 25 e 26): baixar os dados, cancelar a assinatura, encerrar a conta. Só o dono. */
function ContaDaEmpresa({ nomeEmpresa }: { nomeEmpresa: string }) {
  const [modal, setModal] = useState<"cancelar" | "encerrar" | null>(null);
  const [motivo, setMotivo] = useState("preco");
  const [detalhe, setDetalhe] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [senha, setSenha] = useState("");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const baixar = useMutation({
    mutationFn: async () => {
      const b = await baixarGet("/v1/empresa/exportar");
      const url = URL.createObjectURL(b);
      const el = document.createElement("a");
      el.href = url;
      el.download = "dados-da-empresa.xlsx";
      el.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu para baixar." }),
  });
  const cancelar = useMutation({
    mutationFn: () => api<{ pendentes: number }>("POST", "/v1/assinatura/cancelar", { motivo, ...(detalhe.trim() ? { detalhe: detalhe.trim() } : {}) }),
    onSuccess: (r) => (setModal(null), setMsg({ tipo: "ok", texto: r.pendentes ? "Pedido de cancelamento registrado. O suporte conclui o cancelamento na plataforma de pagamento e avisa você. O acesso vale até o fim do período pago." : "Assinatura cancelada. O acesso vale até o fim do período pago." })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu para cancelar." }),
  });
  const encerrar = useMutation({
    mutationFn: () => api("POST", "/v1/empresa/encerrar", { confirmacao, senha, motivo, ...(detalhe.trim() ? { detalhe: detalhe.trim() } : {}) }),
    onSuccess: () => (window.alert("Conta encerrada. Para reativar ou pedir a exclusão dos dados, fale com o suporte."), location.reload()),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu para encerrar." }),
  });
  const seletorMotivo = (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">Por que você está saindo?</span>
      <select className="h-11 rounded-xl border border-zinc-200 px-3" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
        {MOTIVOS.map(([v, n]) => (
          <option key={v} value={v}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <Cartao className="mt-8 flex flex-col gap-4 p-6">
      <div>
        <h2 className="text-lg font-semibold">Conta</h2>
        <p className="text-sm text-zinc-500">Só o dono vê esta parte.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Botao variante="secundario" carregando={baixar.isPending} onClick={() => (setMsg(null), baixar.mutate())}>
          Baixar meus dados (planilha)
        </Botao>
        <Botao variante="secundario" onClick={() => (setMsg(null), setModal("cancelar"))}>
          Cancelar assinatura
        </Botao>
        <Botao variante="perigo" onClick={() => (setMsg(null), setModal("encerrar"))}>
          Encerrar conta
        </Botao>
        <PedirExclusao
          dono
          botao={(abrir) => (
            <Botao variante="secundario" onClick={abrir}>
              Pedir exclusão dos dados pessoais
            </Botao>
          )}
        />
      </div>
      {msg && <Aviso tipo={msg.tipo === "ok" ? "ok" : "erro"}>{msg.texto}</Aviso>}
      <PainelLateral
        aberto={modal === "cancelar"}
        titulo="Cancelar assinatura"
        aoFechar={() => setModal(null)}
        rodape={
          <Botao variante="perigo" carregando={cancelar.isPending} onClick={() => cancelar.mutate()}>
            Cancelar assinatura
          </Botao>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm text-zinc-600">A cobrança para. Você continua usando até o fim do período já pago, e a conta e os dados continuam aqui: dá para voltar a assinar quando quiser.</p>
          {seletorMotivo}
          <Campo rotulo="Quer contar mais? (opcional)" value={detalhe} onChange={(e) => setDetalhe(e.target.value)} />
        </div>
      </PainelLateral>
      <PainelLateral
        aberto={modal === "encerrar"}
        titulo="Encerrar conta"
        aoFechar={() => setModal(null)}
        rodape={
          <Botao variante="perigo" disabled={confirmacao.trim().toLowerCase() !== nomeEmpresa.trim().toLowerCase() || !senha} carregando={encerrar.isPending} onClick={() => encerrar.mutate()}>
            Encerrar a conta
          </Botao>
        }
      >
        <div className="flex flex-col gap-4">
          <Aviso tipo="info">
            Ao encerrar: ninguém mais entra, os computadores do caixa param de sincronizar, a loja online e o cardápio saem do ar e as assinaturas são canceladas. Nada é apagado. Para reativar ou pedir a exclusão dos dados, fale com o suporte. Antes, baixe os seus dados.
          </Aviso>
          {seletorMotivo}
          <Campo rotulo={`Para confirmar, digite o nome da empresa: ${nomeEmpresa}`} value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} />
          <Campo rotulo="Sua senha" type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} />
        </div>
      </PainelLateral>
    </Cartao>
  );
}

/** Logo (spec 83): reduzido no aparelho (lado maior 512 px); PNG mantém o fundo transparente. */
async function reduzirLogo(f: File): Promise<string> {
  const img = await createImageBitmap(f);
  const escala = Math.min(1, 512 / Math.max(img.width, img.height));
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(img.width * escala));
  cv.height = Math.max(1, Math.round(img.height * escala));
  cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
  const png = cv.toDataURL("image/png");
  if (png.length < 850_000) return png;
  const g = cv.getContext("2d")!;
  g.globalCompositeOperation = "destination-over";
  g.fillStyle = "#fff";
  g.fillRect(0, 0, cv.width, cv.height);
  return cv.toDataURL("image/jpeg", 0.85);
}

/** Logo da empresa: aparece no menu, na receita/atestado e no PDF de orçamento e pedido. */
function LogoDaEmpresa() {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);
  const enviar = useMutation({
    mutationFn: async (f: File) => api("PUT", "/v1/empresa/logo", { imagem: await reduzirLogo(f) }),
    onSuccess: () => (setErro(null), void qc.invalidateQueries({ queryKey: ["eu"] })),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível enviar o logo."),
  });
  const tirar = useMutation({ mutationFn: () => api("DELETE", "/v1/empresa/logo"), onSuccess: () => void qc.invalidateQueries({ queryKey: ["eu"] }) });
  return (
    <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-zinc-100 pt-6">
      <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50">
        {eu.empresa.logo ? <img src={`${BASE}${eu.empresa.logo}`} alt="Logo da empresa" className="size-full object-contain p-1" /> : <ImagePlus className="size-6 text-zinc-400" aria-hidden />}
      </div>
      <div className="min-w-[220px] flex-1">
        <p className="font-medium">Logo da empresa</p>
        <p className="text-sm text-zinc-500">Aparece no menu, na receita e no atestado, e no PDF do orçamento e do pedido. PNG ou JPEG.</p>
        {erro && <p className="mt-1 text-sm text-red-600">{erro}</p>}
      </div>
      <label className="flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium shadow-sm hover:bg-zinc-50">
        <ImagePlus className="size-4" aria-hidden /> {enviar.isPending ? "Enviando…" : eu.empresa.logo ? "Trocar logo" : "Enviar logo"}
        <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) enviar.mutate(f); }} />
      </label>
      {eu.empresa.logo && (
        <Botao variante="fantasma" carregando={tirar.isPending} onClick={() => tirar.mutate()}>
          <Trash2 className="size-4" aria-hidden /> Tirar
        </Botao>
      )}
    </div>
  );
}
