/**
 * Termos de Uso e Política de Privacidade do Caixaí (spec 67 §27.6). Páginas públicas (/#/termos e /#/privacidade),
 * aceitas no cadastro; a versão aceita fica gravada. Texto-base para o advogado revisar antes do primeiro cliente grande.
 */
import { TERMOS_VERSAO } from "@caixai/core";
import type { ReactNode } from "react";

const dataVersao = new Date(`${TERMOS_VERSAO}T12:00:00Z`).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });

function Pagina({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-zinc-50">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex h-16 max-w-3xl items-center gap-3 px-4">
          <img src="./icone-256.png" alt="" className="size-8 rounded-lg" />
          <span className="font-semibold">Caixaí</span>
          <a href="#/" className="ml-auto text-sm text-zinc-600 underline-offset-4 hover:underline">
            Voltar
          </a>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="text-3xl font-bold tracking-tight">{titulo}</h1>
        <p className="mt-2 text-sm text-zinc-500">Versão de {dataVersao}. Rangel Tech, fornecedora do Caixaí.</p>
        <div className="mt-8 flex flex-col gap-6 text-[15px] leading-relaxed text-zinc-800 [&_h2]:mt-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-zinc-950 [&_li]:ml-5 [&_li]:list-disc [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-1.5">{children}</div>
      </main>
    </div>
  );
}

export function TermosUso() {
  return (
    <Pagina titulo="Termos de Uso">
      <p>Estes termos valem entre a Rangel Tech (a fornecedora) e a empresa que assina o Caixaí (o cliente). Ao criar a conta, quem cadastra declara que representa a empresa e que aceita estes termos em nome dela.</p>
      <section>
        <h2>1. O que é o Caixaí</h2>
        <p>Sistema de gestão para comércio e serviços: frente de caixa, estoque, pedidos, ordens de serviço, agenda, financeiro, notas fiscais, loja online, atendimento por WhatsApp e assistente de inteligência artificial. Funciona pela internet e, no computador do caixa, também sem internet, sincronizando quando a conexão volta.</p>
      </section>
      <section>
        <h2>2. Licença de uso</h2>
        <p>O cliente recebe o direito de usar o Caixaí enquanto a assinatura estiver em dia. O software, as marcas e os conteúdos são da fornecedora. Não é permitido copiar, revender, fazer engenharia reversa ou tentar acessar o que não é da própria conta.</p>
      </section>
      <section>
        <h2>3. Planos e cobrança</h2>
        <ul>
          <li>O plano escolhido limita o porte (lojas e computadores de caixa); todas as funções estão em todos os planos.</li>
          <li>Não há período de teste grátis. A primeira cobrança acontece na contratação e o acesso é liberado assim que o pagamento é confirmado.</li>
          <li>A cobrança é recorrente (mensal ou anual), feita pela plataforma de pagamento (Cakto). Cada item é uma assinatura separada: o plano, cada loja adicional, o servidor exclusivo e cada maquininha Smart POS (R$ 45 por mês por maquininha; a Point do Mercado Pago não tem custo).</li>
          <li>Os preços estão no site e podem mudar com aviso de 30 dias; a mudança vale a partir da renovação seguinte.</li>
          <li>Se a cobrança não for identificada, o sistema mostra o aviso e segue funcionando por até 5 dias. Depois disso, o acesso fica suspenso até o pagamento. Os dados não são apagados pela suspensão.</li>
        </ul>
      </section>
      <section>
        <h2>4. Cancelamento, encerramento e reembolso</h2>
        <ul>
          <li>O dono pode cancelar a assinatura quando quiser, pelo botão "Cancelar assinatura" (Empresa), pela plataforma de pagamento ou pelo suporte. O acesso vale até o fim do período já pago.</li>
          <li>Tirar uma maquininha Smart POS do sistema cancela a assinatura dela; o valor do mês já pago não é devolvido.</li>
          <li>Na primeira contratação, o cliente pode desistir em até 7 dias e receber o valor pago de volta (art. 49 do Código de Defesa do Consumidor, quando aplicável).</li>
          <li>No plano anual, o cancelamento depois dos 7 dias não gera reembolso proporcional, salvo falha grave do serviço não resolvida.</li>
          <li>O dono pode encerrar a conta pelo botão "Encerrar conta". Encerrar deixa a conta inativa: ninguém entra, a loja online sai do ar e as assinaturas são canceladas. Nada é apagado; para reativar ou pedir a exclusão dos dados, o cliente fala com o suporte.</li>
        </ul>
      </section>
      <section>
        <h2>5. Responsabilidades do cliente</h2>
        <ul>
          <li>Cadastrar dados verdadeiros e manter senhas e PINs em sigilo. O que é feito com o usuário e a senha é responsabilidade de quem os recebeu.</li>
          <li>Nota fiscal: o Caixaí emite e transmite as notas, mas o conteúdo fiscal (tributação, NCM, CFOP, regime, alíquotas, inscrições) é responsabilidade do cliente e do contador dele. A fornecedora não presta consultoria contábil nem tributária.</li>
          <li>O certificado digital e as credenciais da SEFAZ, do banco e do Mercado Pago são do cliente; o Caixaí só os usa para as funções pedidas.</li>
          <li>Loja online: o cliente é o vendedor perante o consumidor, responde pela entrega, trocas, devoluções, estornos e pelo cumprimento do Código de Defesa do Consumidor e do Decreto 7.962/2013.</li>
          <li>WhatsApp e e-mail: o cliente só manda mensagem para quem autorizou ou já é cliente dele (base legal da LGPD), e segue as regras do WhatsApp.</li>
          <li>Usar o sistema dentro da lei: não usar para fraude, sonegação, envio de mensagens não autorizadas (spam) ou venda de produtos proibidos. Nesses casos a fornecedora pode suspender a conta, avisando o cliente.</li>
        </ul>
      </section>
      <section>
        <h2>6. Inteligência artificial</h2>
        <p>As respostas da IA são sugestões para ajudar o trabalho. Podem conter erros e não substituem a conferência humana, o contador ou o advogado. Decisões fiscais, de crédito e de preço são do cliente.</p>
      </section>
      <section>
        <h2>7. Disponibilidade</h2>
        <ul>
          <li>A fornecedora busca manter o serviço no ar o tempo todo, com cópias de segurança diárias. Pode haver paradas para manutenção, preferencialmente de madrugada. Isso é uma meta: não há garantia de percentual de disponibilidade nem multa ou desconto por parada.</li>
          <li>Ficam fora do controle da fornecedora: internet e equipamentos do cliente, SEFAZ e prefeituras, bancos, plataforma de pagamento, Mercado Pago, WhatsApp/Meta e casos de força maior (falta de energia, desastres, ataques em massa, decisões de governo).</li>
          <li>O caixa instalado continua vendendo sem internet e emite a nota em contingência quando a lei permite. O caixa instalado no Windows baixa a versão nova sozinho e só instala com o caixa daquele computador fechado e sem ninguém usando; nada é atualizado no meio de uma venda. O cliente também pode atualizar na hora pelo botão "Atualizar sistema".</li>
        </ul>
      </section>
      <section>
        <h2>8. Suporte e prazo de atendimento</h2>
        <ul>
          <li>Canais: WhatsApp (62) 98561-3482 e e-mail comercial@rangeltech.net. O primeiro atendimento pode ser feito pelo parceiro autorizado que vendeu o Caixaí ao cliente.</li>
          <li>Horário: dias úteis, em horário comercial de Brasília.</li>
          <li>Começamos a tratar o pedido em até 24 horas úteis a partir do registro. O prazo de solução depende do caso e não é garantido; problemas que param a venda têm prioridade.</li>
          <li>O suporte não inclui consultoria contábil ou tributária, configuração de equipamentos de terceiros fora do combinado nem visita à loja (contratável à parte).</li>
          <li>Servidor exclusivo: a instalação e a manutenção ficam com a fornecedora; as horas de ajuste incluídas no plano são as informadas na contratação.</li>
        </ul>
      </section>
      <section>
        <h2>9. Parceiros autorizados</h2>
        <p>O Caixaí pode ser vendido e implantado por parceiros autorizados, que acompanham o cliente no dia a dia. O parceiro só acessa os dados do cliente que atende, para dar suporte, e guarda sigilo.</p>
      </section>
      <section>
        <h2>10. Dados do cliente</h2>
        <p>Os dados cadastrados (produtos, clientes, vendas, notas) são do cliente. A qualquer momento o dono pode baixar os dados (botão "Baixar meus dados"). Depois de encerrada, a conta fica guardada por até 5 anos (o mesmo prazo dos documentos fiscais, que o cliente pode precisar apresentar) ou até o cliente pedir a exclusão, o que vier primeiro; os documentos que a lei manda guardar ficam pelo prazo legal. O tratamento de dados pessoais segue a Política de Privacidade.</p>
      </section>
      <section>
        <h2>11. Limite de responsabilidade</h2>
        <p>A fornecedora responde pelos danos diretos causados por falha comprovada do serviço, limitados ao valor pago pelo cliente nos 12 meses anteriores. Não responde por lucros cessantes nem por danos causados por dados errados cadastrados pelo cliente, por uso indevido de senhas, por serviços de terceiros ou por força maior.</p>
      </section>
      <section>
        <h2>12. Mudanças nestes termos</h2>
        <p>Os termos podem mudar. A versão nova é avisada no sistema e precisa ser aceita no próximo acesso do dono da conta.</p>
      </section>
      <section>
        <h2>13. Foro</h2>
        <p>Fica eleito o foro da comarca de Goiânia (GO), sem prejuízo do direito do consumidor de escolher o foro do seu domicílio.</p>
      </section>
    </Pagina>
  );
}

export function PoliticaPrivacidade() {
  return (
    <Pagina titulo="Política de Privacidade">
      <p>Esta política explica como o Caixaí trata dados pessoais, de acordo com a Lei Geral de Proteção de Dados (Lei 13.709/2018).</p>
      <section>
        <h2>1. Dois papéis</h2>
        <ul>
          <li>
            <strong>Dados de quem assina o Caixaí</strong> (nome, e-mail, telefone, CPF/CNPJ, dados de pagamento da assinatura): a Rangel Tech é a controladora.
          </li>
          <li>
            <strong>Dados dos clientes da loja</strong> (cadastro de clientes, vendas, pedidos, notas, conversas do WhatsApp, cadastro na loja online): a empresa que usa o Caixaí é a controladora, e a Rangel Tech é a operadora, tratando os dados só para prestar o serviço, conforme as instruções do cliente.
          </li>
        </ul>
      </section>
      <section>
        <h2>2. Para que usamos</h2>
        <ul>
          <li>Prestar o serviço contratado: vender, emitir nota, cobrar, entregar, atender e gerar relatórios.</li>
          <li>Cobrar a assinatura e emitir os documentos da cobrança.</li>
          <li>Segurança: registrar acessos e alterações (auditoria) e evitar fraude.</li>
          <li>Suporte e avisos sobre o serviço (por exemplo, pagamento não identificado ou versão nova).</li>
          <li>Melhorar o produto com números agregados e anônimos (sem identificar ninguém).</li>
        </ul>
        <p>Base legal: execução do contrato, cumprimento de obrigação legal (fiscal) e legítimo interesse na segurança e na melhoria do serviço.</p>
      </section>
      <section>
        <h2>3. Com quem compartilhamos</h2>
        <p>Só com quem é necessário para o serviço funcionar (suboperadores): provedor de servidores (nuvem), Cakto (assinatura), Mercado Pago e bancos conectados pelo cliente (pagamentos e boletos), SEFAZ e prefeituras (notas fiscais), provedor de e-mail, WhatsApp/Meta (mensagens enviadas pela loja), provedores de inteligência artificial (somente o necessário para responder à pergunta feita) e o parceiro autorizado que atende o cliente (só para o suporte, com sigilo). Não vendemos dados.</p>
      </section>
      <section>
        <h2>4. Transferência internacional</h2>
        <p>Parte dos servidores e dos provedores (por exemplo, de nuvem e de inteligência artificial) pode ficar fora do Brasil. Nesses casos, a transferência acontece para prestar o serviço contratado e com provedores que oferecem proteção adequada, conforme o art. 33 da LGPD.</p>
      </section>
      <section>
        <h2>5. Por quanto tempo</h2>
        <p>Enquanto a conta existir. Depois de encerrada, até 5 anos ou até o titular pedir a exclusão, o que vier primeiro; documentos fiscais, pelo prazo legal (5 anos); registros de acesso, 6 meses (Marco Civil da Internet). Encerrar a conta não apaga os dados; a exclusão é feita a pedido, pelo suporte.</p>
      </section>
      <section>
        <h2>6. Segurança</h2>
        <p>Conexão criptografada, senhas guardadas com hash, certificados digitais e chaves de pagamento cifrados, separação dos dados de cada empresa no banco e cópias de segurança diárias. Se houver um incidente de segurança que possa trazer risco aos titulares, avisamos o cliente e a Autoridade Nacional de Proteção de Dados (ANPD) quando a lei exigir (art. 48).</p>
      </section>
      <section>
        <h2>7. Direitos do titular</h2>
        <p>Qualquer pessoa pode pedir para saber quais dados temos, corrigir, apagar (quando a lei permitir), ou levar os dados para outro serviço. Respondemos em até 15 dias (art. 19). Pedidos sobre dados de clientes de uma loja são encaminhados à loja, que é a controladora.</p>
      </section>
      <section>
        <h2>8. Contato do encarregado</h2>
        <p>Rangel Tech, pelo e-mail comercial@rangeltech.net ou pelo WhatsApp (62) 98561-3482.</p>
      </section>
    </Pagina>
  );
}
