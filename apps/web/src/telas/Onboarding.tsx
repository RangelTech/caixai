import { PorCartao, useOfertaTesteCartao } from "../ui/TesteCartao";
import { Building2, Car, Check, ChevronLeft, Dumbbell, GraduationCap, Pill, Scissors, Shirt, ShoppingCart, Smartphone, Sparkles, Stethoscope, Store, Truck, User, Utensils, Wrench, type LucideIcon } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { MODULOS_RAMO, NOME_RAMO, PERGUNTAS_RAMO, RAMOS_ONBOARDING, usoSugerido, type RamoOnboarding, type UsoModulo } from "@caixai/core";
import { api, ErroApi, token } from "../api";
import { cn } from "../ui/base";

/**
 * Onboarding do teste grátis (spec 89 §3): uma pergunta por tela, tela cheia, letra grande, celular primeiro.
 * Antes da conta: para quem é, documento, dados e código. Depois: ramo, perguntas do ramo, tela inicial, o Sócio.
 */

const ICONE_RAMO: Record<RamoOnboarding, LucideIcon> = {
  food: Utensils, mercado: ShoppingCart, atacado: Truck, moda: Shirt, farmacia: Pill, auto: Car,
  clinica: Stethoscope, beleza: Scissors, academia: Dumbbell, eletronicos: Smartphone, campo: Wrench, escola: GraduationCap, outro: Store,
};

/** Spec 94 §6: cada módulo com o problema que resolve; o dono diz como vai usar. O ajuste fino fica em Configurações > Menu. */
const USOS: [UsoModulo, string][] = [["dia_a_dia", "No dia a dia"], ["experimentar", "Experimentar"], ["nao", "Agora não"]];

type Etapa = "boas_vindas" | "para_quem" | "documento" | "dados" | "codigo" | "ramo" | "perguntas" | "modulos" | "socio" | "pronto";
const ORDEM: Etapa[] = ["boas_vindas", "para_quem", "documento", "dados", "codigo", "ramo", "perguntas", "modulos", "socio", "pronto"];

interface DadosCnpj {
  razao: string | null;
  fantasia: string | null;
  cidade: string | null;
  uf: string | null;
  ramo_sugerido: RamoOnboarding | null;
}

export function Onboarding({ aoTerminar }: { aoTerminar: () => void }) {
  const [etapa, setEtapa] = useState<Etapa>("boas_vindas");
  const [perfil, setPerfil] = useState<"pessoa" | "empresa" | null>(null);
  const [documento, setDocumento] = useState("");
  const [cnpj, setCnpj] = useState<DadosCnpj | null>(null);
  const [negocio, setNegocio] = useState("");
  const [f, setF] = useState({ nome: "", telefone: "", email: "", senha: "" });
  const [aceite, setAceite] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [destino, setDestino] = useState("");
  const [ramo, setRamo] = useState<RamoOnboarding | null>(null);
  const [respostas, setRespostas] = useState<Record<string, boolean>>({});
  const [modulos, setModulos] = useState<Record<string, UsoModulo> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const passo = ORDEM.indexOf(etapa);

  const ir = (e: Etapa) => (setErro(null), setEtapa(e));
  const voltar = () => passo > 0 && !["ramo", "pronto"].includes(etapa) && ir(ORDEM[passo - 1]!);

  async function acao(fn: () => Promise<void>) {
    setErro(null);
    setCarregando(true);
    try {
      await fn();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : "Não deu certo agora. Tente de novo.");
    } finally {
      setCarregando(false);
    }
  }

  const usos = useMemo(() => (ramo ? { ...usoSugerido(ramo, respostas), ...(modulos ?? {}) } : {}), [ramo, respostas, modulos]);

  const doc = documento.replace(/\D/g, "");
  const nomeEmpresa = cnpj?.fantasia || cnpj?.razao || negocio;

  return (
    <div className="min-h-dvh bg-zinc-50 text-zinc-900">
      <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col px-6 pb-8 pt-6">
        <header className="flex h-12 items-center justify-between">
          {passo > 0 && !["ramo", "pronto"].includes(etapa) ? (
            <button type="button" onClick={voltar} aria-label="Voltar" className="grid size-11 place-items-center rounded-full text-zinc-600 transition hover:bg-zinc-200/60">
              <ChevronLeft className="size-6" />
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-1.5" aria-label={`Passo ${passo + 1} de ${ORDEM.length}`}>
            {ORDEM.map((e, i) => (
              <span key={e} className={cn("h-1.5 rounded-full transition-all duration-300", i === passo ? "w-6 bg-zinc-900" : i < passo ? "w-1.5 bg-zinc-900" : "w-1.5 bg-zinc-300")} />
            ))}
          </div>
          <span className="w-11" />
        </header>

        <main key={etapa} className="flex flex-1 animate-[entrar_300ms_ease-out] flex-col pt-8">
          {etapa === "boas_vindas" && (
            <Tela titulo="Vamos deixar tudo pronto para você vender" texto="Leva uns 2 minutos. No fim, você põe o cartão e testa 3 dias grátis: cancele quando quiser.">
              <Grande onClick={() => ir("para_quem")}>Começar</Grande>
            </Tela>
          )}

          {etapa === "para_quem" && (
            <Tela titulo="O sistema é para quem?">
              <div className="grid gap-4">
                <Escolha icone={User} titulo="Para mim" texto="Autônomo ou profissional sem CNPJ (entra com o CPF)" ativo={perfil === "pessoa"} onClick={() => (setPerfil("pessoa"), ir("documento"))} />
                <Escolha icone={Building2} titulo="Para o meu negócio" texto="Empresa ou MEI, com CNPJ" ativo={perfil === "empresa"} onClick={() => (setPerfil("empresa"), ir("documento"))} />
              </div>
            </Tela>
          )}

          {etapa === "documento" && (
            <Tela titulo={perfil === "empresa" ? "Qual é o CNPJ?" : "Qual é o seu CPF?"} texto={perfil === "empresa" ? "A gente busca os dados na Receita para você não digitar." : "É só para garantir um teste por pessoa."}>
              <form
                className="grid gap-4"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  void acao(async () => {
                    if (perfil === "empresa") {
                      const r = await api<DadosCnpj>("GET", `/v1/teste-gratis/cnpj/${doc}`);
                      setCnpj(r);
                      if (r.ramo_sugerido) setRamo(r.ramo_sugerido);
                    } else if (doc.length !== 11) throw new ErroApi(422, "cpf", "O CPF tem 11 números.");
                    if (perfil === "pessoa" && !negocio.trim()) throw new ErroApi(422, "negocio", "Como se chama o seu negócio?");
                    if (perfil === "empresa" && cnpj) return ir("dados");
                    if (perfil === "pessoa") ir("dados");
                  });
                }}
              >
                <Campo rotulo={perfil === "empresa" ? "CNPJ" : "CPF"} inputMode="numeric" autoFocus value={documento} onChange={(v) => (setDocumento(v), setCnpj(null))} />
                {perfil === "pessoa" && <Campo rotulo="Nome do seu negócio" value={negocio} onChange={setNegocio} />}
                {cnpj && (
                  <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                    <p className="text-sm text-zinc-500">É esta empresa?</p>
                    <p className="mt-1 text-lg font-semibold">{cnpj.fantasia || cnpj.razao || "Empresa encontrada"}</p>
                    {cnpj.razao && cnpj.fantasia && <p className="text-[15px] text-zinc-600">{cnpj.razao}</p>}
                    {cnpj.cidade && <p className="text-[15px] text-zinc-600">{[cnpj.cidade, cnpj.uf].filter(Boolean).join(" / ")}</p>}
                  </div>
                )}
                {erro && <Erro>{erro}</Erro>}
                <Grande type="submit" carregando={carregando} disabled={doc.length < 11}>
                  {cnpj ? "Sim, é esta" : "Continuar"}
                </Grande>
              </form>
            </Tela>
          )}

          {etapa === "dados" && (
            <Tela titulo="Seus dados de acesso" texto="O código chega no seu e-mail. O WhatsApp é por onde o Sócio te avisa das coisas.">
              <form
                className="grid gap-4"
                onSubmit={(ev: FormEvent) => {
                  ev.preventDefault();
                  void acao(async () => {
                    if (!aceite) throw new ErroApi(422, "aceite", "Para começar, aceite os termos de uso e a política de privacidade.");
                    const r = await api<{ destino: string }>("POST", "/v1/teste-gratis/codigo", { email: f.email, telefone: f.telefone, documento: doc });
                    setDestino(r.destino);
                    ir("codigo");
                  });
                }}
              >
                <Campo rotulo="Seu nome" autoFocus value={f.nome} onChange={(v) => setF({ ...f, nome: v })} />
                <Campo rotulo="WhatsApp com DDD" inputMode="tel" value={f.telefone} onChange={(v) => setF({ ...f, telefone: v })} />
                <Campo rotulo="E-mail" type="email" value={f.email} onChange={(v) => setF({ ...f, email: v })} />
                <Campo rotulo="Crie uma senha" type="password" value={f.senha} onChange={(v) => setF({ ...f, senha: v })} ajuda="Pelo menos 8 caracteres." />
                <label className="flex items-start gap-3 text-[15px] text-zinc-600">
                  <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} className="mt-1 size-5 rounded border-zinc-300" />
                  <span>
                    Li e aceito os{" "}
                    <a href="#/termos" target="_blank" rel="noreferrer" className="font-medium text-zinc-900 underline underline-offset-4">
                      termos de uso
                    </a>{" "}
                    e a{" "}
                    <a href="#/privacidade" target="_blank" rel="noreferrer" className="font-medium text-zinc-900 underline underline-offset-4">
                      política de privacidade
                    </a>
                    .
                  </span>
                </label>
                {erro && <Erro>{erro}</Erro>}
                <Grande type="submit" carregando={carregando} disabled={!f.nome || !f.telefone || !f.email || f.senha.length < 8}>
                  Receber o código
                </Grande>
              </form>
            </Tela>
          )}

          {etapa === "codigo" && (
            <Tela titulo="Digite o código" texto={`Mandamos 6 números para ${destino}. Ele vale por 10 minutos.`}>
              <form
                className="grid gap-4"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  void acao(async () => {
                    const r = await api<{ token: string }>("POST", "/v1/teste-gratis", {
                      empresa: nomeEmpresa || f.nome,
                      nome: f.nome,
                      email: f.email,
                      senha: f.senha,
                      telefone: f.telefone,
                      documento: doc,
                      codigo,
                      aceite_termos: true,
                    });
                    token.gravar(r.token);
                    ir("ramo");
                  });
                }}
              >
                <input
                  aria-label="Código de 6 números"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  maxLength={6}
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))}
                  className="h-16 rounded-2xl border border-zinc-200 bg-white text-center text-3xl tracking-[0.5em] focus:outline-none focus:ring-2 focus:ring-zinc-900/10"
                />
                {erro && <Erro>{erro}</Erro>}
                <Grande type="submit" carregando={carregando} disabled={codigo.length !== 6}>
                  Começar meu teste
                </Grande>
              </form>
            </Tela>
          )}

          {etapa === "ramo" && (
            <Tela titulo="Qual é o seu ramo?" texto={ramo ? "Já marcamos pelo seu CNPJ. Troque se não for." : "Escolha o que mais parece com o seu negócio."}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {RAMOS_ONBOARDING.map((r) => {
                  const I = ICONE_RAMO[r];
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => (setRamo(r), setRespostas({}), setModulos(null))}
                      aria-pressed={ramo === r}
                      className={cn("flex min-h-28 flex-col items-start justify-between gap-3 rounded-2xl border p-4 text-left transition duration-200 hover:-translate-y-0.5", ramo === r ? "border-zinc-900 bg-zinc-900 text-white shadow-md" : "border-zinc-200 bg-white hover:border-zinc-300")}
                    >
                      <I className="size-6" aria-hidden />
                      <span className="text-[15px] font-medium leading-tight">{NOME_RAMO[r]}</span>
                    </button>
                  );
                })}
              </div>
              <Grande className="mt-6" disabled={!ramo} onClick={() => ir(PERGUNTAS_RAMO[ramo!].length ? "perguntas" : "modulos")}>
                Continuar
              </Grande>
            </Tela>
          )}

          {etapa === "perguntas" && ramo && (
            <Tela titulo="Só mais umas perguntas" texto="Assim o menu já vem do jeito do seu negócio.">
              <div className="grid gap-3">
                {PERGUNTAS_RAMO[ramo].map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-4">
                    <span className="text-[17px]">{p.texto}</span>
                    <div className="flex gap-2">
                      {[true, false].map((v) => (
                        <button key={String(v)} type="button" aria-pressed={respostas[p.id] === v} onClick={() => setRespostas((r) => ({ ...r, [p.id]: v }))} className={cn("h-11 min-w-16 rounded-xl px-4 text-[15px] font-medium transition", respostas[p.id] === v ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200")}>
                          {v ? "Sim" : "Não"}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <Grande className="mt-6" onClick={() => ir("modulos")}>
                Continuar
              </Grande>
            </Tela>
          )}

          {etapa === "modulos" && ramo && perfil && (
            <Tela titulo="O que você vai usar?" texto="Ligamos só o que faz sentido para você. O resto fica guardado e dá para ligar quando quiser.">
              <div className="grid gap-3" data-modulos>
                {MODULOS_RAMO[ramo].map((m) => {
                  const uso = m.essencial ? "dia_a_dia" : usos[m.id] ?? "experimentar";
                  return (
                    <div key={m.id} data-modulo={m.id} className={cn("rounded-2xl border bg-white p-4 text-left transition", uso === "nao" ? "border-dashed border-zinc-300" : "border-zinc-200")}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className={cn("text-[17px] font-semibold", uso === "nao" && "text-zinc-400")}>{m.nome}</p>
                          <p className="mt-0.5 text-[14px] leading-snug text-zinc-500">{m.resolve}</p>
                        </div>
                        {m.essencial && <span className="shrink-0 rounded-full bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-white">Essencial</span>}
                      </div>
                      {!m.essencial && (
                        <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-xl bg-zinc-100 p-1">
                          {USOS.map(([v, rot]) => (
                            <button key={v} type="button" aria-pressed={uso === v} onClick={() => setModulos((x) => ({ ...(x ?? {}), [m.id]: v }))} className={cn("h-10 rounded-lg px-1 text-[13px] font-medium transition", uso === v ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-800")}>
                              {rot}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {erro && <Erro>{erro}</Erro>}
              <Grande
                className="mt-6"
                carregando={carregando}
                onClick={() =>
                  void acao(async () => {
                    await api("PUT", "/v1/onboarding", { ramo, perfil, respostas, modulos: usos });
                    ir("socio");
                  })
                }
              >
                Pronto, é assim
              </Grande>
            </Tela>
          )}

          {etapa === "socio" && ramo && (
            <Tela titulo="Conheça o seu Sócio" texto="Você decide, ele faz. No primeiro acesso ele monta o básico junto com você: produtos, Pix, loja online e WhatsApp.">
              <div className="grid gap-3">
                {(ramo === "food" ? ["Cadastre meu cardápio pela foto", "Quanto vendi hoje?", "Monte uma promoção para sexta"] : ramo === "clinica" ? ["Quem falta confirmar amanhã?", "Lance a conta de luz de 230 reais", "Quanto recebi este mês?"] : ["Cadastre meus produtos pela planilha", "Quanto vendi hoje?", "O que está acabando no estoque?"]).map((s) => (
                  <div key={s} className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-4 text-[17px]">
                    <Sparkles className="size-5 shrink-0 text-violet-600" aria-hidden />
                    {s}
                  </div>
                ))}
              </div>
              <Grande className="mt-6" onClick={() => ir("pronto")}>
                Continuar
              </Grande>
            </Tela>
          )}

          {etapa === "pronto" && <ComoComecar nomeEmpresa={nomeEmpresa} aoTerminar={aoTerminar} />}
        </main>
      </div>
      <style>{`@keyframes entrar{from{opacity:0;transform:translateX(16px)}to{opacity:1;transform:none}}`}</style>
    </div>
  );
}

function Tela({ titulo, texto, children }: { titulo: string; texto?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col">
      <h1 className="text-[32px] font-bold leading-tight tracking-tight sm:text-4xl">{titulo}</h1>
      {texto && <p className="mt-3 text-[17px] text-zinc-500">{texto}</p>}
      <div className="mt-8">{children}</div>
    </section>
  );
}

function Grande({ children, carregando, className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { carregando?: boolean }) {
  return (
    <button type="button" {...p} disabled={p.disabled || carregando} className={cn("h-14 w-full rounded-2xl bg-zinc-900 text-[17px] font-semibold text-white shadow-sm transition duration-200 hover:bg-zinc-800 active:scale-[0.99] disabled:opacity-40", className)}>
      {carregando ? "Um instante…" : children}
    </button>
  );
}

function Escolha({ icone: I, titulo, texto, ativo, onClick }: { icone: LucideIcon; titulo: string; texto: string; ativo: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={ativo} className={cn("flex items-center gap-4 rounded-2xl border p-5 text-left transition duration-200 hover:-translate-y-0.5", ativo ? "border-zinc-900 bg-white shadow-md" : "border-zinc-200 bg-white hover:border-zinc-300")}>
      <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-zinc-100 text-zinc-700">
        <I className="size-6" aria-hidden />
      </span>
      <span>
        <span className="block text-[17px] font-semibold">{titulo}</span>
        <span className="block text-[15px] text-zinc-500">{texto}</span>
      </span>
    </button>
  );
}

function Campo({ rotulo, value, onChange, ajuda, ...p }: { rotulo: string; value: string; onChange: (v: string) => void; ajuda?: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return (
    <label className="grid gap-2">
      <span className="text-[15px] font-medium text-zinc-700">{rotulo}</span>
      <input {...p} value={value} onChange={(e) => onChange(e.target.value)} className="h-14 rounded-2xl border border-zinc-200 bg-white px-4 text-[17px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10" />
      {ajuda && <span className="text-sm text-zinc-500">{ajuda}</span>}
    </label>
  );
}

function Erro({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-[15px] text-red-700">
      {children}
    </p>
  );
}

/** Última tela (spec 89 §2.1): o teste só existe com cartão (decisão do Lucas, 09/12); ou assinar agora. */
function ComoComecar({ nomeEmpresa, aoTerminar }: { nomeEmpresa: string; aoTerminar: () => void }) {
  const oferta = useOfertaTesteCartao("essencial");
  return (
    <Tela titulo="Tudo pronto!" texto={`${nomeEmpresa || "Seu negócio"} está configurado. Falta só o cartão para liberar o teste.`}>
      <div className="mb-6 grid size-20 place-items-center rounded-full bg-emerald-100 text-emerald-700">
        <Check className="size-10" aria-hidden />
      </div>
      {oferta.data ? (
        <div className="flex w-full flex-col gap-4 text-left">
          <div className="rounded-3xl border-2 border-zinc-900 p-5">
            <p className="mb-3 text-lg font-bold">Testar 3 dias grátis com cartão</p>
            <PorCartao oferta={oferta.data} aoAbrir={aoTerminar} />
          </div>
          <a href="#/empresa/plano" onClick={aoTerminar} className="text-center text-[15px] font-medium text-zinc-600 underline underline-offset-4">
            Assinar agora
          </a>
        </div>
      ) : (
        <Grande onClick={aoTerminar}>Escolher o plano</Grande>
      )}
    </Tela>
  );
}
