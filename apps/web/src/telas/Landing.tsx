import { CSS_MOVIMENTO, FaixaCorrida, Revelar } from "../site/Movimento";
import { LOJA_ADICIONAL, OFERTAS_PLANO, PLANOS as PLANOS_CORE, SERVIDOR_EXCLUSIVO, type PlanoId } from "@caixai/core";
import {
  ArrowRight,
  Bike,
  CalendarCheck,
  Check,
  CircleCheck,
  Code2,
  Database,
  DatabaseBackup,
  FileCheck2,
  Globe,
  Headphones,
  KeyRound,
  MessageCircle,
  Minus,
  MonitorSmartphone,
  QrCode,
  RefreshCw,
  ScanBarcode,
  Server,
  ShieldCheck,
  Sparkles,
  Truck,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "../ui/base";
import { ANIMACOES, Carrossel } from "../site/Carrossel";
import { ChamadaCompra } from "../site/SocioDemo";
import { BotaoDemo, Cabecalho, Celular, irPara, LARANJA, Rodape, Tela, WHATS_DEMO } from "../site/Moldura";
import { RAMOS } from "../site/ramos";
import { ANIMACAO_HEROI, Heroi } from "../site/Heroi";
import { ANIMACOES_HOME, SecaoBancos, SecaoMaquininhas, SecaoIa, SecaoSobre, SecaoSuporte } from "../site/SecoesHome";

/** Links diretos da Cakto (usados por quem já está logado: Assinar e Meu plano). A página de venda usa o checkout transparente. */
const CHECKOUT_PLANO = Object.fromEntries(Object.entries(OFERTAS_PLANO).map(([k, v]) => [k, { mensal: `https://pay.cakto.com.br/${v.mensal}`, anual: `https://pay.cakto.com.br/${v.anual}` }])) as Record<PlanoId, { mensal: string; anual: string }>;
const qtd = (n: number, um: string, varios: string) => (Number.isFinite(n) ? `${n.toLocaleString("pt-BR")} ${n === 1 ? um : varios}` : `${varios[0]!.toUpperCase()}${varios.slice(1)} ilimitados`);

/** O que cada plano mostra: porte e suporte crescem; as funções são as mesmas em todos. */
const SUPORTE: Record<PlanoId, { titulo: string; itens: string[] }> = {
  essencial: {
    titulo: "Para começar com tudo",
    itens: ["Todas as funções do Gesthor, sem módulo extra", "Nota fiscal (NFC-e, NF-e e NFS-e) sem custo por nota", "Pix pela sua chave e Mercado Pago, sem limite", "IA que faz por você, sem limite", "Suporte por chat e WhatsApp", "Implante sozinho, sem custo, com suporte remoto", "Quer implantação com especialista? Fale com a gente", "Central de ajuda e vídeos"],
  },
  pro: {
    titulo: "Tudo do Essencial, mais",
    itens: ["Suporte prioritário no WhatsApp", "Especialista com acesso remoto ao seu computador", "Implante sozinho sem custo, ou com especialista: produtos, impressora e balança", "Treinamento da equipe online", "Configuração fiscal junto com o seu contador", "Pix e boleto pela API do seu banco", "Conciliação de 2 contas bancárias", "Relatórios por operador e vendedor"],
  },
  avancado: {
    titulo: "Tudo do Pro, mais",
    itens: ["Gerente de sucesso dedicado", "Implantação agendada, remota ou presencial, sob orçamento", "Treinamento presencial da equipe", "Migração dos dados do sistema antigo", "Integração com bancos e Mercado Pago feita por nós", "2 lojas e até 5 caixas somados, com estoque e caixa de cada uma", "Conciliação de 4 contas bancárias", "Revisão do cadastro fiscal com especialista", "Reunião mensal de acompanhamento"],
  },
  empresa: {
    titulo: "Tudo do Avançado, mais",
    itens: ["Suporte presencial na sua empresa", "Atendimento com prazo de resposta (SLA) e plantão", "Acesso remoto sempre que precisar", "Implantação por projeto, com cronograma e orçamento", "Prioridade no Gesthor Sob Medida", "2 lojas e até 10 caixas somados, usuários ilimitados", "Conciliação de 8 contas bancárias", "Integrações com outros sistemas da empresa", "Ambiente de homologação para a sua equipe", "Reunião de resultados com a diretoria"],
  },
};

export const PLANOS = PLANOS_CORE.map((p) => ({
  ...p,
  checkout: CHECKOUT_PLANO[p.id],
  capacidade: [
    `${Number.isFinite(p.limites.lojas) ? qtd(p.limites.lojas, "loja", "lojas") : "Lojas ilimitadas"}`,
    `${Number.isFinite(p.limites.caixas) ? qtd(p.limites.caixas, "caixa", "caixas") : "Caixas ilimitados"}`,
    Number.isFinite(p.limites.usuarios) ? `Até ${p.limites.usuarios} usuários` : "Usuários ilimitados",
  ],
  suporte: SUPORTE[p.id],
  itens: [...SUPORTE[p.id].itens],
}));

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** Valor redondo sem centavos (R$ 150 em vez de R$ 150,00): o menor número possível à vista. */
/** Adicional do servidor exclusivo por mês: no anual, (anual com servidor - anual do plano) / 12. */
const adicionalServidor = (id: PlanoId, anual: boolean) => (anual ? Math.round((SERVIDOR_EXCLUSIVO[id].totalAnual - (PLANOS_CORE.find((p) => p.id === id)?.anual ?? 0)) / 12) : SERVIDOR_EXCLUSIVO[id].mensal);
const reaisCurto = (c: number) => (c % 100 === 0 ? `R$ ${(c / 100).toLocaleString("pt-BR")}` : reais(c));

const WHATS_EXCLUSIVO = "https://wa.me/556299671998?text=" + encodeURIComponent("Olá! Quero falar com um especialista sobre o Gesthor com servidor exclusivo.");
const WHATS_AGENDA_EXCLUSIVO = "https://wa.me/556299671998?text=" + encodeURIComponent("Olá! Quero agendar uma demonstração do Gesthor com servidor exclusivo.");

const EXCLUSIVO = [
  { icone: Server, titulo: "Instalação só sua", texto: "O Gesthor roda num servidor da sua empresa, num endereço com o nome da sua loja, sem dividir máquina nem banco de dados com ninguém." },
  { icone: Wrench, titulo: "Ajustes em até 7 dias*", texto: "Precisa de um campo, uma regra ou um relatório diferente? A gente ajusta o sistema para o seu jeito de trabalhar." },
  { icone: Database, titulo: "Seu banco de dados", texto: "Acesso direto aos seus dados para Power BI, Metabase, planilhas e integrações." },
  { icone: KeyRound, titulo: "API do Gesthor", texto: "Chave própria para ligar o Gesthor aos outros sistemas da empresa." },
  { icone: DatabaseBackup, titulo: "Backup todo dia", texto: "Cópia diária guardada fora do servidor." },
  { icone: RefreshCw, titulo: "Sempre atualizado", texto: "As novidades do Gesthor chegam de madrugada, sem perder os seus ajustes." },
] as const;

/** Spec 74: o mesmo Gesthor, numa instalação só do cliente, que se adapta a ele. */
function SecaoServidorExclusivo() {
  return (
    <section id="exclusivo" className="bg-[#111113] text-white">
      <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.1fr] lg:items-start">
          <div>
            <span className="flex w-fit items-center gap-2 rounded-full bg-[#2ECF94]/15 px-3.5 py-1.5 text-xs font-semibold text-[#8EEBC4]">
              <Server className="size-3.5" aria-hidden /> Servidor exclusivo · a partir de + {reaisCurto(adicionalServidor("essencial", true))}/mês
            </span>
            <h2 className="mt-5 text-3xl font-extrabold tracking-tight sm:text-5xl">Seu Gesthor, no seu servidor. O sistema se adapta a você.</h2>
            <p className="mt-5 text-lg leading-relaxed text-zinc-300">Sistema engessado obriga a empresa a mudar o jeito de trabalhar. Com o servidor exclusivo, o Gesthor roda numa instalação só da sua empresa e a nossa equipe ajusta o sistema ao seu processo. Vale para qualquer plano.</p>
            <div className="mt-8 overflow-hidden rounded-3xl border border-white/10">
              {PLANOS_CORE.map((p, i) => {
                const x = SERVIDOR_EXCLUSIVO[p.id];
                return (
                  <div key={p.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:flex-nowrap sm:px-5", i > 0 && "border-t border-white/10")}>
                    <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
                      <div className="font-semibold">{p.nome}</div>
                      <div className="text-sm text-zinc-400">
                        no plano anual · até {x.horasAjuste} h de ajustes no mês · no mensal: + {reaisCurto(x.mensal)}
                      </div>
                    </div>
                    <div className="flex-1 whitespace-nowrap sm:flex-none">
                      <span className="text-2xl font-extrabold">+ {reaisCurto(adicionalServidor(p.id, true))}</span>
                      <span className="text-sm text-zinc-400">/mês</span>
                    </div>
                    <a href={`#/checkout/${p.id}?periodo=anual&servidor=1`} className="whitespace-nowrap rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-[#111113] transition hover:bg-zinc-200">
                      Assinar
                    </a>
                  </div>
                );
              })}
            </div>
            <div className="mt-8 flex flex-wrap gap-3">
              <BotaoDemo />
              <a href="#planos" onClick={irPara("planos")} className="rounded-2xl border border-white/20 px-7 py-4 text-[15px] font-semibold text-white transition hover:bg-white/5">
                Ver os planos
              </a>
            </div>
            <p className="mt-4 text-sm text-zinc-400">Assinou? Em cerca de 20 minutos o seu servidor fica pronto e chega no seu e-mail o link para criar o acesso.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {EXCLUSIVO.map(({ icone: Icone, titulo, texto }) => (
              <div key={titulo} className="rounded-3xl border border-white/10 bg-white/[0.04] p-6">
                <span className="grid size-11 place-items-center rounded-2xl bg-[#2ECF94]/15 text-[#3BE0A3]">
                  <Icone className="size-5" aria-hidden />
                </span>
                <h3 className="mt-4 text-lg font-bold">{titulo}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-zinc-300">{texto}</p>
              </div>
            ))}
          </div>
        </div>
        <p className="mt-10 max-w-4xl text-xs leading-relaxed text-zinc-500">
          * Ajustes pontuais dentro das horas do plano, entregues em até 7 dias depois de uma análise rápida da nossa equipe. Pedidos maiores recebem orçamento e cronograma. Horas acima da franquia são cobradas à parte e não acumulam de um mês para o outro. O acesso ao banco de dados é de leitura; alterações de dados são feitas pela API. O acesso administrativo ao servidor é exclusivo da equipe do Gesthor. A assinatura do plano com servidor exclusivo pode ser mensal ou anual (valores por mês no anual: total do ano dividido por 12), sem teste grátis: o servidor é criado na hora.
        </p>
      </div>
    </section>
  );
}

const FATOS = [
  ["27 estados", "NFC-e e NF-e direto na SEFAZ de cada um"],
  ["20 adquirentes", "de maquininha ligadas ao caixa"],
  ["17 bancos", "com boleto automático; Pix direto no banco em 11"],
  ["R$ 0", "por nota fiscal emitida"],
] as const;

const SEM_COM = [
  ["O sábado acaba e ninguém sabe quanto sobrou.", "O caixa fecha em minutos e você vê o lucro do dia antes de ir embora."],
  ["Comanda de papel some e o prato sai errado.", "O pedido vai da mesa para a tela da cozinha, com a observação em destaque."],
  ["Boleto digitado um por um no site do banco.", "Boleto e Pix saem pela API do seu banco e a baixa entra sozinha."],
  ["Nota fiscal com medo de multa e de reforma tributária.", "NCM, CEST e IBS/CBS sugeridos pelo próprio sistema, sem planilha."],
  ["Cliente esperando resposta no WhatsApp.", "A IA responde, anota o pedido e manda o link de pagamento na hora."],
] as const;


const FISCAL = [
  ["Cupom fiscal (NFC-e)", "Direto na SEFAZ, inclusive em contingência quando a internet cai."],
  ["NF-e de produto", "Faturamento de pedido, devolução, carta de correção e cancelamento."],
  ["NFS-e de serviço", "Padrão nacional, para oficina, clínica, salão e prestador de serviço."],
  ["Reforma tributária", "IBS, CBS e cClassTrib sugeridos pelo NCM, já na tabela oficial."],
  ["Todos os regimes", "MEI, Simples Nacional, Lucro Presumido e Lucro Real."],
  ["Entrada de notas", "Importa o XML do fornecedor, casa os itens e lança estoque, custo e contas."],
] as const;

const CANAIS = [
  { icone: ScanBarcode, titulo: "Frente de caixa", texto: "Leitor, balança, gaveta e impressora. Vende sem internet." },
  { icone: MonitorSmartphone, titulo: "Totem de autoatendimento", texto: "O cliente escolhe, paga e retira com senha." },
  { icone: QrCode, titulo: "Cardápio no QR da mesa", texto: "Pede sem app e chama o garçom pelo celular." },
  { icone: Bike, titulo: "Delivery próprio", texto: "Seu link, taxa por bairro e motoboy na rota." },
  { icone: Globe, titulo: "Loja online pronta", texto: "Seu site de vendas com estoque e frete." },
  { icone: Truck, titulo: "Força de vendas", texto: "O vendedor lança o pedido no celular, na visita." },
] as const;

const COMPARATIVO = [
  ["Módulos", "Cada função é um módulo pago à parte", "Tudo incluso em todos os planos"],
  ["Emissor de nota fiscal", "Mensalidade à parte ou cobrança por nota", "Incluso, sem limite de notas"],
  ["Delivery e cardápio online", "Outro sistema ou comissão por pedido", "Incluso, sem comissão"],
  ["IA que executa tarefas", "Não existe ou só tira dúvida", "Lança, cadastra, marca e confere por você"],
  ["Pix", "Pelo intermediador, com taxa", "Na sua chave sem taxa, ou pela API do seu banco"],
  ["Suporte", "Só por ticket", "WhatsApp, acesso remoto e presencial, conforme o porte"],
  ["Contratos com assinatura", "Outra plataforma, paga por envelope", "Vem no plano: o Sócio redige, o sistema confere e o documento sai com selo ICP-Brasil"],
  ["Escola", "Sistema separado só para a escola", "Pais, mural da turma, rematrícula online, horário e Educacenso no mesmo sistema"],
] as const;

const FAQ = [
  ["E se eu não souber mexer?", "Você não precisa aprender o sistema inteiro. Na entrada, você conta o que faz e o Gesthor liga só o que você usa. Depois o Sócio monta o básico junto com você: cadastra os produtos a partir de uma foto ou planilha, deixa o Pix e a loja online prontos e mostra o passo a passo de cada coisa. Se travar, é só perguntar a ele."],
  ["Tem que comprar módulo?", "Não. Todo plano tem todas as funções do Gesthor: caixa, nota fiscal, estoque, financeiro, delivery, mesas, força de vendas, ordens de serviço, agenda, loja online e IA. O que muda de um plano para o outro é o porte (lojas, caixas e usuários) e o nível de suporte."],
  ["A IA faz mesmo as coisas por mim?", "Faz. Peça em português: lançar uma conta, cadastrar um cliente ou produto, marcar um horário, gerar um link de pagamento ou acertar a tributação de um produto. Ela mostra o que vai fazer, você confirma e está feito. Ela só mexe no que o seu usuário pode mexer."],
  ["Posso usar a minha própria IA?", "Pode. A IA da casa vem inclusa e sem limite. Se preferir, conecte a sua conta do Claude, ChatGPT, Gemini ou OpenRouter."],
  ["Funciona com a minha maquininha?", "Funciona com a maquininha Smart POS que você já tem: Stone, Cielo, Rede, Getnet, PagBank, Mercado Pago, Sicredi, Sicoob/Sipag, Vero e outras. O caixa, o faturamento de pedidos e as contas a receber mandam o valor direto para ela, e a venda fecha quando o cartão aprova. A taxa do cartão continua a do seu contrato com a adquirente."],
  ["Como funciona o Pix?", "Do jeito que você quiser: pela sua chave Pix, sem taxa nenhuma (o QR aparece no caixa e o operador confirma que caiu); pela API do seu banco, que confirma sozinho; ou pelo Mercado Pago, com Pix, maquininha Point e link de pagamento. O dinheiro cai direto na sua conta, nunca passa pelo Gesthor."],
  ["Está pronto para a reforma tributária?", "Sim. Pelo NCM o sistema sugere a tributação nova (IBS, CBS e cClassTrib) com base na LC 214/2025 e na tabela oficial, além do CEST. Vale para MEI, Simples, Presumido e Real."],
  ["Funciona sem internet?", "Sim. O caixa instalado no computador vende, imprime e emite a nota em contingência. Quando a internet volta, tudo sincroniza com a nuvem."],
  ["Emite nota em qualquer estado?", "Emite. NFC-e e NF-e nos 27 estados, cada um pelo servidor da sua SEFAZ, já com o leiaute da reforma tributária (IBS e CBS). A tela Situação da SEFAZ mostra se o serviço do seu estado está no ar antes de você vender."],
  ["Tem controle de ponto e folha?", "Tem. A equipe bate o ponto pelo celular, com foto e localização, ou num tablet na loja, com o PIN. O sistema monta o espelho do mês com horas extras, faltas e feriados, calcula a folha com comissão e vales e manda os salários para Contas a pagar."],
  ["Funciona para farmácia e academia?", "Funciona. Na farmácia, o farmacêutico lança a receita no balcão e o caixa só puxa o número; o SNGPC vai direto para a ANVISA. Na academia, a mensalidade cobra sozinha, a catraca libera quem está em dia mesmo sem internet e o aluno ganha o app Shape de treino e dieta."],
  ["Vocês fazem a implantação?", "Fazemos. Do cadastro dos produtos à impressora e à balança, com treinamento da equipe. Cada loja é uma implantação, orçada conforme o tamanho da operação (número de caixas, balanças, migração de dados). Fale com a gente pelo WhatsApp. No Essencial e no Pro você também pode se implantar sozinho, sem custo, com o nosso suporte remoto."],
  ["E se eu tiver mais lojas ou caixas que o plano?", "Essencial e Pro atendem 1 loja. Avançado e Empresa atendem 2 lojas, com até 5 e 10 caixas somados. Passou disso, cada loja a mais custa 80% do plano que você assina e já traz os caixas dela; no anual, os 80% saem do preço anual (desconto em cima do desconto). Da 10ª loja em diante, a loja a mais sai com 60% de desconto na mensalidade. Você contrata em Meu plano e uso, sem trocar de sistema."],
  ["Posso ter o Gesthor num servidor só da minha empresa?", "Pode. Com o adicional Servidor exclusivo, o Gesthor roda numa instalação só sua, com acesso ao seu banco de dados e à API, backup diário e horas de ajuste no mês para adaptar o sistema ao seu processo, entregues em até 7 dias depois de uma análise rápida. Vale para qualquer plano. Para academia, o app Shape dos alunos vai junto no servidor, com a marca da academia."],
  ["Preciso de algo que o sistema não tem. E agora?", "Somos uma software house. No Gesthor Sob Medida desenvolvemos o que a sua empresa precisa, integrado ao Gesthor ou fora dele, com orçamento à parte."],
  ["Contrato assinado pelo Gesthor vale?", "Vale. As partes aceitam a assinatura eletrônica (MP 2.200-2/2001, art. 10, §2º); cada assinatura tem código pelo outro canal, CPF conferido, data, hora, IP e aparelho, e o documento final leva selo digital ICP-Brasil e verificação pública. Imóvel acima de 30 salários mínimos a lei pede escritura em cartório, e o sistema avisa."],
  ["Meus dados têm backup?", "Têm. Backup automático todo dia, cifrado e guardado fora do servidor, além do caixa instalado que guarda o dia da loja no computador."],
  ["Como saio do meu sistema atual?", "Na implantação a gente traz clientes, produtos e estoque, inclusive pelos XML das suas notas de compra, e treina a equipe."],
  ["Serve para escola e faculdade?", "Serve. Matrícula com mensalidade, área dos pais com mural da turma, rematrícula online com contrato assinado, horário de aula gerado sem conflito, diário pelo celular, Educacenso e, na faculdade, o aluno monta a própria grade."],
  ["Posso cancelar quando quiser?", "Sim. Sem fidelidade: a assinatura mensal pode ser cancelada a qualquer momento. A anual sai com 2 meses de desconto."],
] as const;

/** Jornada da home: todos os passos de todas as pessoas do ramo escolhido. */
/** Pedidos reais ao Sócio e o que ele faz (spec 94 §5.7). */
const SOCIO_FAZ: [string, string][] = [
  ["Faz as notas desse carro aqui.", "Pela foto do caderno: separa peça de mão de obra, avisa quando a soma não bate, acha o cliente pelo CNPJ e emite a NF-e e a NFS-e depois do seu sim."],
  ["Cadastra esses produtos.", "Pela foto da prateleira: reconhece cada produto, acha o NCM, pergunta o preço de cada um e cadastra tudo de uma vez."],
  ["Lança essa nota.", "Pela foto ou pelo XML: entra no estoque, atualiza o custo e já deixa o boleto do fornecedor no contas a pagar."],
  ["Cancela esse cupom.", "Confere o prazo, mostra o que vai cancelar e cancela na SEFAZ. Também corrige, inutiliza número pulado e manda a nota para o cliente."],
  ["Cadastra esse Excel de clientes.", "Lê a planilha do jeito que ela estiver, junta os repetidos, cadastra todo mundo e te diz quem ficou sem CPF ou telefone."],
  ["De quem eu compro para pagar menos imposto?", "Pelas notas de compra, calcula o crédito de ICMS de cada fornecedor e o custo real de cada um no seu regime."],
  ["Como eu aumento a receita esse mês?", "Acha os clientes que sumiram, os dias fracos e o produto mal precificado. E já oferece o cupom ou o combo pronto."],
  ["Cobra quem está devendo.", "Lista quem deve, quanto e desde quando, com a mensagem pronta e o Pix. Com o WhatsApp da loja conectado, ele mesmo manda."],
  ["Deu lucro esse mês?", "Responde com o número: vendas, custo das mercadorias, despesas e impostos. Sem planilha, sem esperar o contador."],
];

function JornadaHome() {
  const [ramo, setRamo] = useState(RAMOS[0]!.id);
  const r = RAMOS.find((x) => x.id === ramo)!;
  const passos = useMemo(() => r.pessoas.flatMap((p) => p.passos.map((x) => ({ ...x, quem: p.quem }))), [r]);
  return (
    <div>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:justify-center sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Tipo de negócio">
        {RAMOS.map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={ramo === x.id} onClick={() => setRamo(x.id)} className={cn("flex shrink-0 items-center gap-2 rounded-full border px-4 py-2.5 text-sm font-semibold transition", ramo === x.id ? "border-[#111113] bg-[#111113] text-white" : "border-zinc-200 bg-white text-[#111113] hover:border-zinc-300")}>
            <x.icone className="size-4" aria-hidden /> {x.nome}
          </button>
        ))}
      </div>
      <p className="mx-auto mt-6 max-w-2xl text-center text-lg text-zinc-600">{r.chamada}</p>
      <div className="mt-10">
        <Carrossel passos={passos} rotulo={r.nome} />
      </div>
      <div className="mt-8 text-center">
        <a href={`#/solucoes/${r.id}`} className="inline-flex items-center gap-2 font-bold text-[#111113] underline-offset-4 hover:underline">
          Ver a jornada completa de {r.nome.toLowerCase()} <ArrowRight className="size-4" aria-hidden />
        </a>
      </div>
    </div>
  );
}

/** Spec 93: o jeito do Bling (número específico + print + link), com números MEDIDOS nos nossos testes de 10/12/2026. */
const CASES_MEDIDOS = [
  { ramo: "escola", numero: "5 s", titulo: "Horário de aula sem conflito", texto: "12 turmas e 25 professores, ninguém em duas salas, disponibilidade respeitada.", img: "/site/c/escola/horario.webp", cel: false },
  { ramo: "escola", numero: "1 login", titulo: "A família vê todos os filhos", texto: "Notas, faltas, recados, mensalidade e o mural com as fotos da turma, filho por filho.", img: "/site/c/escola/pais_mural.webp", cel: true },
  { ramo: "contratos", numero: "1 minuto", titulo: "Contrato assinado no celular", texto: "Link no WhatsApp, código pelo outro canal, CPF conferido e selo ICP-Brasil no documento final.", img: "/site/c/contratos/assinar_celular.webp", cel: true },
  { ramo: "contratos", numero: "1 toque", titulo: "Parcela que não fecha, pega antes", texto: "O sistema confere o contrato e o Sócio ajusta sozinho, mostrando a linha que mudou.", img: "/site/c/contratos/socio_ajustado.webp", cel: false },
] as const;

/** Página de venda do Gesthor (quem não está logado cai aqui). */
const FAIXA = ["Fila andando no caixa", "Cliente respondido na hora", "Lucro do mês em reais", "Nota que sai sozinha", "Estoque que avisa antes de faltar", "Fiado cobrado por você", "Vende até sem internet", "Do MEI ao Lucro Real"];

/** Spec 89 §4.3: cada bloco é um problema que o dono sente → como o Sócio resolve → o resultado. Função nunca é título. */
const PROBLEMAS = [
  { dor: "Fila no caixa e cliente indo embora.", como: "O caixa fecha a venda em segundos, com a maquininha que você já tem, e continua vendendo se a internet cair.", fim: "Ninguém desiste da compra." },
  { dor: "Cliente chama no WhatsApp e ninguém responde a tempo.", como: "O Sócio responde, monta o pedido e manda o Pix na hora, enquanto você atende quem está na loja.", fim: "Venda que antes se perdia." },
  { dor: "Não sei se tive lucro no mês.", como: "Pergunte ao Sócio \"tive lucro?\" e ele mostra em reais, com o que entrou, o que saiu e o que sobrou.", fim: "Decisão com número, não com chute." },
  { dor: "Nota fiscal me dá dor de cabeça.", como: "A nota sai sozinha na venda, com a tributação sugerida pelo próprio sistema, e o Sócio avisa se algo está errado.", fim: "Sem multa e sem pagar emissor à parte." },
  { dor: "Mercadoria some e eu não sei onde.", como: "O estoque baixa sozinho a cada venda e avisa o que está acabando antes de faltar na prateleira.", fim: "Compra certa, sem dinheiro parado." },
  { dor: "Contrato e papelada me tomam o dia.", como: "O Sócio escreve o contrato do seu jeito, confere os valores e o cliente assina pelo celular, com validade jurídica.", fim: "Fechou na hora, sem cartório." },
  { dor: "Fiado que ninguém paga.", como: "O Sócio cobra por você no WhatsApp, com o Pix pronto, e a baixa entra sozinha quando o cliente paga.", fim: "Dinheiro de volta no caixa." },
] as const;

/** Spec 94 §5.3: a agitação (o sistema "completo" virou o problema) e o plano em 3 passos. */
const DOR_SISTEMA = ["Você pagou por mil funções e usa três.", "O funcionário erra porque a tela é confusa.", "No fim do mês, você ainda não sabe se teve lucro."] as const;
const PASSOS_VIRADA = [
  ["Conta o que você faz", "Seu ramo e o seu jeito de trabalhar. Leva 2 minutos."],
  ["O sistema liga só o que você usa", "O resto fica guardado. Menu limpo, do tamanho do seu negócio."],
  ["O Sócio cuida do resto", "Cadastra, cobra, responde e avisa. Você decide, ele faz."],
] as const;

export function Landing() {
  const [anual, setAnual] = useState(true); // abre no anual (o menor valor por mês)
  return (
    <div className="min-h-dvh bg-white pb-20 text-[#111113] sm:pb-0">
      <style>{ANIMACOES + ANIMACOES_HOME + ANIMACAO_HEROI + CSS_MOVIMENTO}</style>
      <Cabecalho />

      <Heroi />
      <section className="relative bg-[#0A0A0C] text-white">
        <div className="relative border-t border-white/10">
          <dl className="mx-auto grid max-w-7xl grid-cols-2 px-4 sm:px-6 lg:grid-cols-4">
            {FATOS.map(([n, t], k) => (
              <div key={n} className={cn("py-7", k > 0 && "lg:border-l lg:border-white/10 lg:pl-8", k % 2 === 1 && "border-l border-white/10 pl-5 lg:pl-8")}>
                <dt className="text-3xl font-extrabold tracking-tight text-white">{n}</dt>
                <dd className="mt-1 text-sm text-zinc-400">{t}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="border-t border-white/10 py-5">
          <FaixaCorrida
            escuro
            itens={FAIXA.map((t) => (
              <span className="flex items-center gap-3 text-sm font-semibold text-zinc-300">
                <span className="size-1.5 rounded-full bg-[#2ECF94]" /> {t}
              </span>
            ))}
          />
        </div>
      </section>

      {/* O SÓCIO FAZ (spec 94 §5.7): a segunda dobra vende pelo que o Sócio faz, com pedido e resultado */}
      <section id="socio-faz" className="bg-[#F4F4F5]">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <Revelar className="mx-auto max-w-3xl text-center">
            <span className="text-sm font-bold uppercase tracking-wider text-[#1F8F66]">Outros sistemas te dão telas. O Gesthor te dá um sócio.</span>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">Você pede. Ele faz. Na hora.</h2>
            <p className="mt-5 text-lg text-zinc-600">Sem treinamento, sem tutorial, sem funcionário digitando o dia inteiro. Escreve ou manda um áudio do jeito que você fala.</p>
          </Revelar>
          <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {SOCIO_FAZ.map(([pedido, faz], k) => (
              <Revelar key={pedido} atraso={(k % 3) * 90}>
                <article className="flex h-full flex-col rounded-3xl border border-zinc-200 bg-white p-7" data-socio-faz>
                  <p className="w-fit rounded-2xl rounded-tr-md bg-[#0A0A0C] px-4 py-2.5 text-[15px] font-semibold text-white">“{pedido}”</p>
                  <p className="mt-5 flex flex-1 gap-2.5 text-[15px] leading-relaxed text-zinc-700">
                    <Sparkles className="mt-0.5 size-4 shrink-0 text-[#1F8F66]" aria-hidden /> <span>{faz}</span>
                  </p>
                </article>
              </Revelar>
            ))}
          </div>
          {/* caso real: o caderno de uma oficina virou NF-e e NFS-e (teste de 11/12/2026, conta de demonstração) */}
          <Revelar className="mt-16">
            <figure className="overflow-hidden rounded-3xl border border-zinc-200 bg-white" data-caso-caderno>
              <div className="grid gap-0 lg:grid-cols-[1fr_1.4fr]">
                <figcaption className="flex flex-col justify-center gap-4 p-8 sm:p-10">
                  <span className="text-sm font-bold uppercase tracking-wider text-[#1F8F66]">Caso real, de uma oficina</span>
                  <p className="text-2xl font-extrabold tracking-tight sm:text-3xl">O mecânico anota no caderno. O Sócio emite as notas.</p>
                  <p className="text-[15px] leading-relaxed text-zinc-600">
                    Uma foto e uma frase: "faz as notas desse carro". O Sócio leu a letra, separou 5 serviços de 6 peças, viu que o torneiro tinha ficado fora da soma e emitiu a nota de serviço e a nota de produto com um "sim". Em menos de um minuto.
                  </p>
                </figcaption>
                <img src="/site/c/socio_caderno.webp" alt="Foto do caderno da oficina ao lado da conversa em que o Sócio separa serviços e peças e emite as duas notas" loading="lazy" className="h-full w-full border-t border-zinc-200 object-cover object-left-top lg:border-l lg:border-t-0" />
              </div>
            </figure>
          </Revelar>
          <ChamadaCompra titulo="Quanto custa um funcionário para fazer tudo isso? O Sócio vem no plano." />
        </div>
      </section>

      {/* PROBLEMAS: o dono se reconhece na dor e vê o Sócio resolvendo (spec 89 §4.3) */}
      <section id="problemas" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <Revelar className="mx-auto max-w-3xl text-center">
          <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">O que tira o seu sono</span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">Os problemas da loja. E como o Sócio resolve.</h2>
        </Revelar>
        <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {PROBLEMAS.map((p, k) => (
            <Revelar key={p.dor} atraso={(k % 3) * 90}>
              <article className="flex h-full flex-col rounded-3xl border border-zinc-200 bg-white p-7">
                <p className="text-xl font-extrabold leading-snug tracking-tight">{p.dor}</p>
                <p className="mt-4 flex-1 text-[15px] leading-relaxed text-zinc-600">{p.como}</p>
                <p className="mt-6 flex items-center gap-2 text-sm font-bold text-[#111113]">
                  <CircleCheck className="size-4 text-[#2ECF94]" aria-hidden /> {p.fim}
                </p>
              </article>
            </Revelar>
          ))}
        </div>
        <div className="mt-12 text-center">
          <a href="#/comecar" className={cn("inline-flex items-center justify-center gap-2 rounded-2xl px-7 py-4 text-[15px] font-bold shadow-lg shadow-[#2ECF94]/25 transition", LARANJA)}>
            Testar 3 dias grátis <ArrowRight className="size-4" aria-hidden />
          </a>
        </div>
      </section>

      {/* RAMOS: o cliente se encontra */}
      {/* NOVO E MEDIDO (spec 93): cases com número, print real e o caminho para ver mais */}
      <section id="novidades" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-24">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-bold uppercase tracking-widest text-[#2ECF94]">Novo no Gesthor</p>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">Medido na tela, não prometido.</h2>
          <p className="mt-4 text-lg text-zinc-600">Os números abaixo saíram dos nossos testes nas telas de verdade. Clique e veja o passo a passo.</p>
        </div>
        <div className="mt-12 grid gap-6 md:grid-cols-2 xl:grid-cols-4">
          {CASES_MEDIDOS.map((x) => (
            <a key={x.titulo} href={`#/solucoes/${x.ramo}`} className="group flex flex-col overflow-hidden rounded-3xl border border-zinc-200 bg-white transition hover:-translate-y-0.5 hover:shadow-lg" data-case-medido={x.ramo}>
              <div className="aspect-[4/3] overflow-hidden bg-zinc-100">
                <img src={x.img} alt={x.titulo} loading="lazy" className={cn("h-full w-full transition group-hover:scale-[1.02]", x.cel ? "object-contain p-3" : "object-cover object-top")} />
              </div>
              <div className="flex flex-1 flex-col gap-2 p-6">
                <p className="text-3xl font-extrabold tracking-tight text-[#111113]">{x.numero}</p>
                <p className="text-[15px] font-semibold">{x.titulo}</p>
                <p className="text-sm text-zinc-600">{x.texto}</p>
                <span className="mt-auto inline-flex items-center gap-1 pt-2 text-sm font-bold text-[#2ECF94]">Ver como funciona <ArrowRight className="size-4" aria-hidden /></span>
              </div>
            </a>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <Revelar className="mx-auto max-w-3xl text-center">
          <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Feito para o seu negócio</span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">Qual é o seu negócio?</h2>
          <p className="mt-4 text-lg text-zinc-600">Cada ramo tem uma página com o dia de cada pessoa da sua equipe, em telas reais do sistema.</p>
        </Revelar>
        <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {RAMOS.map((r, k) => (
            <Revelar key={r.id} atraso={(k % 3) * 90} de="zoom" className={cn(k === 0 && "lg:col-span-2")}>
            <a href={`#/solucoes/${r.id}`} className="group relative block overflow-hidden rounded-3xl bg-[#111113] text-white transition duration-300 hover:-translate-y-1 hover:shadow-[0_30px_60px_-30px_rgba(4,22,30,0.6)]">
              <img src={r.fotos[0]} alt="" loading="lazy" className="absolute inset-0 size-full object-cover opacity-45 transition duration-500 group-hover:scale-105 group-hover:opacity-55" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0C] via-[#0A0A0C]/60 to-transparent" />
              <div className="relative flex min-h-[300px] flex-col justify-end p-7">
                <span className="grid size-11 place-items-center rounded-xl bg-[#2ECF94]">
                  <r.icone className="size-5" aria-hidden />
                </span>
                <div className="mt-4 text-2xl font-extrabold tracking-tight">{r.nome}</div>
                <p className="mt-2 text-sm leading-relaxed text-zinc-300">{r.destaques.slice(0, 4).join(" · ")}</p>
                <span className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-[#8EEBC4]">
                  Ver a jornada <ArrowRight className="size-4 transition group-hover:translate-x-1" aria-hidden />
                </span>
              </div>
            </a>
            </Revelar>
          ))}
        </div>
      </section>

      {/* SEM GESTÃO x COM GESTÃO */}
      <section className="bg-[#F4F4F5]">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <Revelar className="mx-auto max-w-3xl text-center">
            <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Sem gestão, você não sai do lugar</span>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">O mesmo negócio. Outro dono.</h2>
          </Revelar>
          <Revelar atraso={120} className="mt-14 overflow-hidden rounded-3xl border border-zinc-200 bg-white">
            <div className="grid grid-cols-2 bg-zinc-50 text-sm font-bold">
              <div className="flex items-center gap-2 px-5 py-4 text-zinc-500 sm:px-8">
                <X className="size-4" aria-hidden /> Sem gestão
              </div>
              <div className="flex items-center gap-2 border-l border-zinc-200 bg-[#111113] px-5 py-4 text-white sm:px-8">
                <Check className="size-4 text-[#2ECF94]" aria-hidden /> Com o Gesthor
              </div>
            </div>
            {SEM_COM.map(([sem, com]) => (
              <div key={sem} className="grid grid-cols-2 border-t border-zinc-200 text-[15px]">
                <div className="px-5 py-5 text-zinc-500 sm:px-8">{sem}</div>
                <div className="border-l border-zinc-200 px-5 py-5 font-medium sm:px-8">{com}</div>
              </div>
            ))}
          </Revelar>
        </div>
      </section>

      {/* JORNADA */}
      <ChamadaCompra />
      <section id="jornadas" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <Revelar className="mx-auto max-w-3xl text-center">
          <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Telas reais do sistema</span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">O dia de quem trabalha com você.</h2>
          <p className="mt-4 text-lg text-zinc-600">Do caixa ao vendedor na rua, do garçom ao mecânico: veja o que cada pessoa faz no Gesthor.</p>
        </Revelar>
        <div className="mt-12">
          <JornadaHome />
        </div>
      </section>

      <SecaoIa />
      <div className="bg-[#0A0A0C]"><ChamadaCompra escuro /></div>

      <SecaoBancos />
      <div className="bg-[#F4F4F5]"><ChamadaCompra /></div>

      <SecaoMaquininhas />
      <div className="bg-[#0A0A0C]"><ChamadaCompra escuro /></div>

      {/* FISCAL */}
      <ChamadaCompra />
      <section id="fiscal" className="bg-[#F4F4F5]">
        <div className="mx-auto grid max-w-7xl items-center gap-14 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.15fr] lg:py-28">
          <div>
            <span className="flex w-fit items-center gap-2 rounded-full bg-[#111113] px-3.5 py-1.5 text-xs font-semibold text-white">
              <FileCheck2 className="size-3.5 text-[#2ECF94]" aria-hidden /> 100% preparado para a nova legislação
            </span>
            <h2 className="mt-5 text-3xl font-extrabold tracking-tight sm:text-5xl">Reforma tributária? Já está aqui dentro.</h2>
            <p className="mt-4 text-lg text-zinc-600">Nota fiscal de produto, de serviço e cupom fiscal direto na SEFAZ, sem pagar emissor à parte e sem cobrança por nota.</p>
            <div className="mt-8 grid gap-x-8 gap-y-6 sm:grid-cols-2">
              {FISCAL.map(([t, d]) => (
                <div key={t} className="flex gap-3">
                  <CircleCheck className="mt-0.5 size-5 shrink-0 text-[#2ECF94]" aria-hidden />
                  <div>
                    <div className="font-bold">{t}</div>
                    <p className="mt-0.5 text-sm leading-relaxed text-zinc-600">{d}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="grid gap-4">
            <Tela src="/site/j/fiscal_reforma.webp" alt="Ficha do produto com a tributação da reforma sugerida pelo NCM" />
            <Tela src="/site/c/distribuidora/escritorio_notas.webp" alt="Notas fiscais emitidas" className="hidden sm:block" />
          </div>
        </div>
      </section>

      {/* CANAIS */}
      <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-3xl text-center">
          <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Venda onde o cliente estiver</span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">Um estoque. Todos os canais.</h2>
        </div>
        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CANAIS.map((x) => (
            <div key={x.titulo} className="flex gap-4 rounded-3xl border border-zinc-200 p-6">
              <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[#111113]">
                <x.icone className="size-5 text-white" aria-hidden />
              </div>
              <div>
                <div className="font-bold">{x.titulo}</div>
                <p className="mt-1 text-sm leading-relaxed text-zinc-600">{x.texto}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* PLANOS */}
      <section id="planos" className="bg-[#0A0A0C] text-white">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <div className="flex flex-col items-center gap-4 text-center">
            <span className="text-sm font-bold uppercase tracking-wider text-[#2ECF94]">Aqui não tem módulo</span>
            <h2 className="text-3xl font-extrabold tracking-tight sm:text-5xl">Todo plano vem com tudo.</h2>
            <p className="max-w-3xl text-lg text-zinc-300">Caixa, nota fiscal, estoque, financeiro, delivery, mesas, força de vendas, OS, agenda, loja online e IA estão em todos os planos. O que muda é o tamanho da sua operação (lojas, caixas e usuários) e o suporte que uma empresa desse porte precisa.</p>
            <div className="flex rounded-2xl border border-white/10 bg-white/5 p-1" role="group" aria-label="Período">
              {[true, false].map((a) => (
                <button key={String(a)} type="button" onClick={() => setAnual(a)} className={cn("rounded-xl px-5 py-2 text-sm font-semibold transition", anual === a ? "bg-white text-[#111113]" : "text-zinc-400 hover:text-white")}>
                  {a ? "Anual · 2 meses grátis" : "Mensal"}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-12 grid items-start gap-6 sm:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
            {PLANOS.map((p) => (
              <div key={p.id} className={cn("flex flex-col rounded-3xl border p-7", p.destaque ? "border-[#2ECF94] bg-[#2ECF94]/[0.07] shadow-xl shadow-[#2ECF94]/10" : "border-white/10 bg-white/[0.03]")}>
                {p.destaque && <span className="mb-4 w-fit rounded-full bg-[#2ECF94] px-3 py-1 text-xs font-bold text-[#0A0A0C]">Mais escolhido</span>}
                <div className="text-xl font-bold">{p.nome}</div>
                <div className="text-sm text-zinc-400">{p.para}</div>
                <div className="mt-6 flex items-baseline gap-1">
                  <span className="text-4xl font-extrabold tracking-tight">{reais(anual ? Math.round(p.anual / 12) : p.mensal)}</span>
                  <span className="text-zinc-400">/mês</span>
                </div>
                <div className="mt-1 h-5 text-sm text-zinc-500">{anual ? `${reais(p.anual)} por ano, em até 12x` : ""}</div>
                <a href={`#/checkout/${p.id}?periodo=${anual ? "anual" : "mensal"}`} className={cn("mt-6 rounded-2xl px-5 py-3.5 text-center text-[15px] font-bold transition", p.destaque ? LARANJA : "bg-white text-[#111113] hover:bg-zinc-200")}>
                  {`Assinar o ${p.nome}`}
                </a>
                <a href={`#/checkout/${p.id}?periodo=${anual ? "anual" : "mensal"}&servidor=1`} className="mt-3 text-center text-[13px] text-zinc-400 underline-offset-4 hover:text-white hover:underline">
                  ou com servidor exclusivo por <span className="whitespace-nowrap font-semibold text-zinc-200">+ {reaisCurto(adicionalServidor(p.id, anual))}/mês</span>
                </a>
                <div className="mt-6 grid grid-cols-3 gap-2 rounded-2xl bg-white/5 p-3 text-center">
                  {p.capacidade.map((x) => (
                    <div key={x} className="text-[12px] font-semibold leading-tight text-zinc-200">
                      {x}
                    </div>
                  ))}
                </div>
                <div className="mt-6 text-xs font-bold uppercase tracking-wider text-[#8EEBC4]">{p.suporte.titulo}</div>
                <ul className="mt-3 flex flex-col gap-2.5 text-[14px] text-zinc-300">
                  {p.itens.map((i) => (
                    <li key={i} className="flex items-start gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-[#2ECF94]" aria-hidden /> {i}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          {/* extras: loja a mais fica fora do card; 80% sobre o que ele assina (no anual, sobre o anual: desconto sobre desconto) */}
          <div className="mx-auto mt-10 max-w-5xl rounded-3xl border border-white/10 bg-white/[0.03] p-6 sm:p-8">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
              <div className="text-xs font-bold uppercase tracking-wider text-[#8EEBC4]">Extra · cresceu, abriu outra loja?</div>
              <div className="text-sm text-zinc-400">{anual ? "Preços no anual, por mês" : "Preços no mensal"}</div>
            </div>
            <p className="mt-2 text-[15px] text-zinc-300">
              Cada loja a mais custa <span className="font-semibold text-white">80% do plano que você assina</span>, já com os caixas dela. {anual ? "No anual, os 80% saem do preço anual: desconto em cima do desconto." : "No anual, os 80% saem do preço anual, com 2 meses grátis."} Da 10ª loja em diante, 60% de desconto.
            </p>
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {PLANOS.map((p) => (
                <div key={p.id} className="rounded-2xl bg-white/5 px-4 py-3">
                  <div className="text-xs text-zinc-400">{p.nome}</div>
                  <div className="text-lg font-bold">
                    {reais(anual ? Math.round(LOJA_ADICIONAL[p.id].anual / 12) : LOJA_ADICIONAL[p.id].mensal)}
                    <span className="text-xs font-normal text-zinc-400">/mês por loja</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-8 flex flex-col items-center gap-3 text-center">
            <p className="flex flex-wrap items-center justify-center gap-2 text-sm text-zinc-400">
              <ShieldCheck className="size-4" aria-hidden /> Pague com Pix ou cartão aqui mesmo, sem sair da página. Quer uma instalação só sua?
              <a href="#exclusivo" onClick={irPara("exclusivo")} className="font-medium text-white underline-offset-4 hover:underline">
                Servidor exclusivo
              </a>
            </p>
            <p className="max-w-3xl text-xs leading-relaxed text-zinc-500">
              Pix pela sua chave e pelo Mercado Pago não têm limite. Pix e boleto pela API do seu banco têm uma franquia mensal inclusa em cada plano (Essencial 550 Pix e 150 boletos; Pro 1.100 e 300; Avançado 2.800 e 750; Empresa 5.600 e 1.500); acima disso, pacotes extra. A assinatura renova sozinha até o cancelamento. Depois de assinar, crie a conta com o mesmo e-mail do pagamento.
            </p>
          </div>
        </div>
      </section>

      <SecaoServidorExclusivo />

      <SecaoSuporte />

      {/* SOB MEDIDA + RANGEL TECH */}
      <section className="bg-[#111113] text-white">
        <div className="mx-auto grid max-w-7xl gap-12 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-28">
          <div>
            <span className="flex w-fit items-center gap-2 rounded-full bg-[#2ECF94]/15 px-3.5 py-1.5 text-xs font-semibold text-[#8EEBC4]">
              <Code2 className="size-3.5" aria-hidden /> Gesthor Sob Medida
            </span>
            <h2 className="mt-5 text-3xl font-extrabold tracking-tight sm:text-5xl">Precisa de algo só seu? A gente desenvolve.</h2>
            <p className="mt-5 text-lg leading-relaxed text-zinc-300">Somos uma software house. Quando a sua operação precisa de uma regra, um relatório, uma integração ou um módulo que é só da sua empresa, nossa equipe desenvolve para você, integrado ao Gesthor ou fora dele, com orçamento à parte.</p>
            <ul className="mt-6 grid gap-3 sm:grid-cols-2">
              {["Integração com ERP, e-commerce e marketplaces", "Relatórios e painéis exclusivos", "Regras de preço e comissão específicas", "Aplicativos e automações para a sua equipe"].map((t) => (
                <li key={t} className="flex items-start gap-2 text-[15px] text-zinc-200">
                  <Check className="mt-0.5 size-4 shrink-0 text-[#2ECF94]" aria-hidden /> {t}
                </li>
              ))}
            </ul>
            <BotaoDemo className="mt-8">Falar sobre o meu projeto</BotaoDemo>
          </div>
          <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-8">
            <span className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[#8EEBC4]">
              <Users className="size-4" aria-hidden /> Rangel Tech
            </span>
            <h3 className="mt-4 text-2xl font-extrabold">12 anos de mercado.</h3>
            <p className="mt-4 leading-relaxed text-zinc-300">O Gesthor é feito pela Rangel Tech, empresa de tecnologia com 12 anos de mercado em sistemas de gestão, dados e inteligência artificial para empresas de todos os tamanhos. Quem desenvolve é quem atende: você fala com quem conhece o sistema por dentro.</p>
            <div className="mt-6 grid grid-cols-2 gap-4">
              {[
                ["12 anos", "de mercado"],
                ["Equipe própria", "de desenvolvimento"],
                ["Suporte humano", "do WhatsApp ao presencial"],
                ["IA", "aplicada a negócios"],
              ].map(([n, t]) => (
                <div key={n} className="rounded-2xl bg-white/5 p-4">
                  <div className="text-xl font-extrabold">{n}</div>
                  <div className="text-sm text-zinc-400">{t}</div>
                </div>
              ))}
            </div>
            <div className="mt-6 flex items-center gap-2 text-sm text-zinc-400">
              <Headphones className="size-4" aria-hidden /> Atendimento em português, por gente que entende de comércio.
            </div>
          </div>
        </div>
      </section>

      <SecaoSobre />

      {/* COMPARATIVO */}
      <section className="bg-[#F4F4F5]">
        <div className="mx-auto max-w-5xl px-4 py-20 sm:px-6 lg:py-24">
          <h2 className="text-center text-3xl font-extrabold tracking-tight sm:text-4xl">O que os outros vendem à parte, aqui já vem junto.</h2>
          <div className="mt-10 overflow-hidden rounded-3xl border border-zinc-200 bg-white">
            <div className="grid grid-cols-[1.1fr_1fr_1fr] bg-zinc-50 px-4 py-3 text-xs font-bold uppercase tracking-wide text-zinc-500 sm:px-6">
              <span />
              <span>Sistema comum</span>
              <span className="text-[#2ECF94]">Gesthor</span>
            </div>
            {COMPARATIVO.map(([item, comum, nos]) => (
              <div key={item} className="grid grid-cols-[1.1fr_1fr_1fr] items-start gap-3 border-t border-zinc-100 px-4 py-4 text-sm sm:px-6 [&>*]:min-w-0">
                <span className="font-semibold">{item}</span>
                <span className="flex items-start gap-1.5 text-zinc-500">
                  <Minus className="mt-0.5 size-4 shrink-0" aria-hidden /> {comum}
                </span>
                <span className="flex items-start gap-1.5 font-medium">
                  <Check className="mt-0.5 size-4 shrink-0 text-[#2ECF94]" aria-hidden /> {nos}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* DÚVIDAS */}
      <ChamadaCompra />
      <section id="duvidas" className="mx-auto max-w-3xl px-4 py-20 sm:px-6 lg:py-28">
        <h2 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Dúvidas</h2>
        <div className="mt-8 flex flex-col divide-y divide-zinc-200">
          {FAQ.map(([p, r]) => (
            <details key={p} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-semibold marker:hidden">
                {p}
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#F4F4F5] text-lg text-[#111113] transition group-open:rotate-45 group-open:bg-[#2ECF94] group-open:text-[#0A0A0C]" aria-hidden>
                  +
                </span>
              </summary>
              <p className="mt-3 leading-relaxed text-zinc-600">{r}</p>
            </details>
          ))}
        </div>
      </section>

      {/* CTA FINAL */}
      <section className="px-4 pb-20 sm:px-6">
        <div className="relative mx-auto max-w-7xl overflow-hidden rounded-[32px] bg-[#111113] px-6 py-16 text-center text-white sm:px-12 sm:py-20">
          <div className="pointer-events-none absolute -right-20 -top-20 size-80 rounded-full bg-[#2ECF94]/25 blur-3xl" />
          <h2 className="relative text-3xl font-extrabold tracking-tight sm:text-5xl">
            Seu negócio já tem um dono.
            <br />
            <span className="text-[#2ECF94]">Agora tem um sócio.</span>
          </h2>
          <p className="relative mx-auto mt-5 max-w-xl text-lg text-zinc-300">Teste 3 dias grátis. O Sócio arruma tudo com você no primeiro dia, e você cancela quando quiser.</p>
          <div className="relative mt-8 flex flex-wrap justify-center gap-3">
            <a href="#/comecar" className={cn("inline-flex items-center justify-center gap-2 rounded-2xl px-7 py-4 text-[15px] font-bold transition", LARANJA)}>
              Testar 3 dias grátis <ArrowRight className="size-4" aria-hidden />
            </a>

          </div>
        </div>
      </section>
      <Rodape />
    </div>
  );
}
