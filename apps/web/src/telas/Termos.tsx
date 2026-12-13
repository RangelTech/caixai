/**
 * Termos de Uso e Política de Privacidade do Gesthor (spec 67 §27.6). Páginas públicas (/#/termos e /#/privacidade),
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
          <img src="./icone.svg" alt="" className="size-8" />
          <img src="./marca/gesthor-nome.svg" alt="Gesthor" className="h-6 w-auto" />
          <a href="#/" className="ml-auto text-sm text-zinc-600 underline-offset-4 hover:underline">
            Voltar
          </a>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="text-3xl font-bold tracking-tight">{titulo}</h1>
        <p className="mt-2 text-sm text-zinc-500">Versão de {dataVersao}. Rangel Tech, fornecedora do Gesthor.</p>
        <div className="mt-8 flex flex-col gap-6 text-[15px] leading-relaxed text-zinc-800 [&_h2]:mt-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-zinc-950 [&_li]:ml-5 [&_li]:list-disc [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-1.5">{children}</div>
      </main>
    </div>
  );
}

export function TermosUso() {
  return (
    <Pagina titulo="Termos de Uso">
      <p>Estes termos valem entre a Rangel Tech (a fornecedora) e a empresa que assina o Gesthor (o cliente). Ao criar a conta, quem cadastra declara que representa a empresa e que aceita estes termos em nome dela.</p>
      <section>
        <h2>1. O que é o Gesthor</h2>
        <p>Sistema de gestão para comércio e serviços: frente de caixa, estoque, pedidos, ordens de serviço, agenda, financeiro, notas fiscais, loja online, atendimento por WhatsApp e assistente de inteligência artificial. Funciona pela internet e, no computador do caixa, também sem internet, sincronizando quando a conexão volta.</p>
      </section>
      <section>
        <h2>2. Licença de uso</h2>
        <p>O cliente recebe o direito de usar o Gesthor enquanto a assinatura estiver em dia. O software, as marcas e os conteúdos são da fornecedora. Não é permitido copiar, revender, fazer engenharia reversa ou tentar acessar o que não é da própria conta.</p>
      </section>
      <section>
        <h2>3. Planos e cobrança</h2>
        <ul>
          <li>O plano escolhido limita o porte (lojas e computadores de caixa); todas as funções estão em todos os planos.</li>
          <li>Teste grátis de 3 dias, uma vez por pessoa e por negócio (CPF/CNPJ, e-mail, WhatsApp e computador). Sem cartão: no fim dos 3 dias o sistema fica só para consulta até a assinatura. Com cartão: no 4º dia o plano é cobrado automaticamente, sem novo pedido, salvo se o teste for cancelado antes (botão "Cancelar teste" ou pelo suporte); avisamos 24 horas antes. No teste, a nota fiscal sai só em demonstração e o Sócio tem uma cota diária.</li>
          <li>Para evitar fraude, guardamos um código embaralhado (hash) do documento, do e-mail, do telefone e do computador de quem fez o teste, mesmo depois de apagados os dados pessoais.</li>
          <li>Quem assina sem teste paga na contratação e o acesso é liberado assim que o pagamento é confirmado.</li>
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
          <li>O dono pode encerrar a conta pelo botão "Encerrar conta". Encerrar deixa a conta inativa (exclusão lógica): ninguém entra, a loja online sai do ar e as assinaturas são canceladas. Nada é apagado do banco ao encerrar; a conta pode ser reativada dentro dos prazos da Política de Privacidade.</li>
          <li>Pedido de exclusão de dados pessoais: os dados sem motivo legal para ficar são apagados ou anonimizados; os que a lei manda guardar ou que servem à defesa em processo ficam bloqueados (ninguém usa) pelos prazos da Política de Privacidade.</li>
        </ul>
      </section>
      <section>
        <h2>5. Responsabilidades do cliente</h2>
        <ul>
          <li>Cadastrar dados verdadeiros e manter senhas e PINs em sigilo. O que é feito com o usuário e a senha é responsabilidade de quem os recebeu.</li>
          <li>Nota fiscal: o Gesthor emite e transmite as notas, mas o conteúdo fiscal (tributação, NCM, CFOP, regime, alíquotas, inscrições) é responsabilidade do cliente e do contador dele. A fornecedora não presta consultoria contábil nem tributária.</li>
          <li>O certificado digital e as credenciais da SEFAZ, do banco e do Mercado Pago são do cliente; o Gesthor só os usa para as funções pedidas.</li>
          <li>Loja online: o cliente é o vendedor perante o consumidor, responde pela entrega, trocas, devoluções, estornos e pelo cumprimento do Código de Defesa do Consumidor e do Decreto 7.962/2013.</li>
          <li>WhatsApp e e-mail: o cliente só manda mensagem para quem autorizou ou já é cliente dele (base legal da LGPD), e segue as regras do WhatsApp.</li>
          <li>Usar o sistema dentro da lei: não usar para fraude, sonegação, envio de mensagens não autorizadas (spam) ou venda de produtos proibidos. Nesses casos a fornecedora pode suspender a conta, avisando o cliente.</li>
        </ul>
      </section>
      <section>
        <h2>6. O Sócio (inteligência artificial)</h2>
        <ul>
          <li>O Sócio é um assistente automático do sistema, não uma pessoa. As respostas são sugestões para ajudar o trabalho: podem conter erros e não substituem a conferência humana, o contador, o advogado ou o profissional de saúde. Decisões fiscais, de crédito, de preço e clínicas são do cliente ou do profissional.</li>
          <li>Vai para a IA só o necessário para responder ao pedido. Dados de pacientes vão sem nome e sem documento.</li>
          <li>Provedor próprio: se o cliente ligar uma conta dele (por exemplo ChatGPT ou Claude), os dados enviados a esse provedor seguem o contrato do cliente com ele; a escolha e a responsabilidade por esse provedor são do cliente.</li>
          <li>Não usamos os dados do cliente para treinar modelos de terceiros. Melhorias do produto usam só dados anonimizados.</li>
          <li>Atendimento automático aos clientes da loja (WhatsApp/Instagram): a loja avisa os clientes dela que o atendimento é automático; o sistema informa isso na primeira resposta e o cliente pode pedir uma pessoa a qualquer momento.</li>
          <li>Áudio: gravações e mensagens de voz são transcritas e o áudio não é guardado; fica só o texto.</li>
          <li>Qualquer pessoa pode pedir a revisão de uma decisão tomada só por meio automático (art. 20 da LGPD).</li>
        </ul>
      </section>
      <section>
        <h2>7. Disponibilidade</h2>
        <ul>
          <li>A fornecedora busca manter o serviço no ar o tempo todo, com cópias de segurança diárias. Pode haver paradas para manutenção, preferencialmente de madrugada. Isso é uma meta: não há garantia de percentual de disponibilidade nem multa ou desconto por parada.</li>
          <li>Ficam fora do controle da fornecedora: internet e equipamentos do cliente, SEFAZ e prefeituras, bancos, plataforma de pagamento, Mercado Pago, WhatsApp/Meta e casos de força maior (falta de energia, desastres, ataques em massa, decisões de governo).</li>
          <li>Área do cliente: a loja pode dar aos clientes dela um acesso com login e senha para ver documentos, orçamentos e horários publicados pela loja. A loja decide o que publica e pode bloquear o acesso.</li>
          <li>O caixa instalado continua vendendo sem internet e emite a nota em contingência quando a lei permite. O caixa instalado no Windows baixa a versão nova sozinho e só instala com o caixa daquele computador fechado e sem ninguém usando; nada é atualizado no meio de uma venda. O cliente também pode atualizar na hora pelo botão "Atualizar sistema".</li>
        </ul>
      </section>
      <section>
        <h2>8. Suporte e prazo de atendimento</h2>
        <ul>
          <li>Canais: WhatsApp (62) 99967-1998 e e-mail comercial@rangeltech.net. O primeiro atendimento pode ser feito pelo parceiro autorizado que vendeu o Gesthor ao cliente.</li>
          <li>Horário: dias úteis, em horário comercial de Brasília.</li>
          <li>Começamos a tratar o pedido em até 24 horas úteis a partir do registro. O prazo de solução depende do caso e não é garantido; problemas que param a venda têm prioridade.</li>
          <li>O suporte não inclui consultoria contábil ou tributária, configuração de equipamentos de terceiros fora do combinado nem visita à loja (contratável à parte).</li>
          <li>Servidor exclusivo: a instalação e a manutenção ficam com a fornecedora; as horas de ajuste incluídas no plano são as informadas na contratação.</li>
        </ul>
      </section>
      <section>
        <h2>9. Parceiros autorizados</h2>
        <p>O Gesthor pode ser vendido e implantado por parceiros autorizados, que acompanham o cliente no dia a dia. O parceiro só acessa os dados do cliente que atende, para dar suporte, e guarda sigilo.</p>
      </section>
      <section>
        <h2>10. Dados do cliente</h2>
        <p>Os dados cadastrados (produtos, clientes, vendas, notas) são do cliente. A qualquer momento o dono pode baixar os dados (botão "Baixar meus dados"). Depois de encerrada, a conta fica guardada pelos prazos da Política de Privacidade (item 5), definidos por tipo de dado e pela base legal de cada um; passado o prazo, os dados são anonimizados. O tratamento de dados pessoais segue a Política de Privacidade.</p>
      </section>
      <section>
        <h2>10-A. Tratamento dos dados dos clientes da loja (acordo de operador)</h2>
        <p>Para os dados pessoais dos clientes, pacientes, alunos e funcionários da loja, o cliente é o controlador e a Rangel Tech é a operadora (LGPD, art. 39). Por isso a fornecedora:</p>
        <ul>
          <li>trata esses dados só para prestar o Gesthor e conforme as instruções do cliente dadas pelo próprio sistema;</li>
          <li>mantém sigilo e só dá acesso a quem precisa (equipe técnica e o parceiro que atende o cliente), registrando acessos e alterações;</li>
          <li>usa estes suboperadores, que podem mudar com aviso no sistema: Contabo (servidores), Hostinger (domínio e e-mail), Cakto (assinatura), Mercado Pago, ConnectTEF e os bancos que o cliente ligar (pagamentos), Meta/WhatsApp e iFood (quando o cliente ligar), SEFAZ e prefeituras (notas), Anthropic e servidores de inteligência artificial em GPU alugada (o Sócio, só o necessário para responder);</li>
          <li>ajuda o cliente a responder pedidos dos titulares (acesso, correção, exclusão) e avisa o cliente sobre incidente de segurança que envolva os dados dele, em até 3 dias úteis;</li>
          <li>no fim do contrato, entrega os dados pelo "Baixar meus dados" e depois os apaga ou anonimiza, guardando só o que a lei manda (Política de Privacidade, item 5).</li>
        </ul>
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
      <p>Esta política explica como o Gesthor trata dados pessoais, de acordo com a Lei Geral de Proteção de Dados (Lei 13.709/2018).</p>
      <section>
        <h2>1. Dois papéis</h2>
        <ul>
          <li>
            <strong>Dados de quem assina o Gesthor</strong> (nome, e-mail, telefone, CPF/CNPJ, dados de pagamento da assinatura): a Rangel Tech é a controladora.
          </li>
          <li>
            <strong>Dados dos clientes da loja</strong> (cadastro de clientes, vendas, pedidos, notas, conversas do WhatsApp, cadastro na loja online): a empresa que usa o Gesthor é a controladora, e a Rangel Tech é a operadora, tratando os dados só para prestar o serviço, conforme as instruções do cliente.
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
          <li>Prevenção a fraude no teste grátis (códigos embaralhados de documento, e-mail, telefone e computador).</li>
          <li>Defesa em processo judicial, administrativo ou arbitral (art. 7º, VI, da LGPD).</li>
        </ul>
        <p>Base legal: execução do contrato, cumprimento de obrigação legal (fiscal), exercício regular de direitos em processo e legítimo interesse na segurança, na prevenção a fraude e na melhoria do serviço. Dados de saúde (clínicas): a clínica é a controladora e trata com a base da tutela da saúde por profissional de saúde (art. 11, II, "f").</p>
      </section>
      <section>
        <h2>3. Com quem compartilhamos</h2>
        <p>Só com quem é necessário para o serviço funcionar (suboperadores): provedor de servidores (nuvem), Cakto (assinatura), Mercado Pago e bancos conectados pelo cliente (pagamentos e boletos), SEFAZ e prefeituras (notas fiscais), provedor de e-mail, WhatsApp/Meta (mensagens enviadas pela loja), provedores de inteligência artificial (somente o necessário para responder à pergunta feita; o provedor próprio que o cliente ligar segue o contrato do cliente) e o parceiro autorizado que atende o cliente (só para o suporte, com sigilo). Não vendemos dados.</p>
      </section>
      <section>
        <h2>4. Transferência internacional</h2>
        <p>Parte dos servidores e dos provedores (por exemplo, de nuvem e de inteligência artificial) pode ficar fora do Brasil. Nesses casos, a transferência acontece para prestar o serviço contratado e com provedores que oferecem proteção adequada, conforme o art. 33 da LGPD e com as cláusulas-padrão da ANPD (Resolução CD/ANPD nº 19/2024) nos contratos com esses provedores.</p>
      </section>
      <section>
        <h2>5. Por quanto tempo</h2>
        <p>Enquanto a conta existir. Encerrar a conta não apaga os dados (exclusão lógica). Depois de encerrada, cada tipo de dado fica pelo prazo e pela base legal abaixo e, passado o prazo, é anonimizado:</p>
        <ul>
          <li>Documentos fiscais e o que está ligado a eles: 5 anos (mais, se houver processo aberto). Obrigação legal.</li>
          <li>Contrato, aceites, cobranças, pagamentos, conversas com o suporte e registros de auditoria: 10 anos. Defesa em processo (art. 7º, VI).</li>
          <li>Registros de acesso (login e IP): 5 anos (o mínimo legal é 6 meses, art. 15 do Marco Civil da Internet). Obrigação legal e defesa.</li>
          <li>Prontuário e ficha de paciente (clínicas): 20 anos (Lei 13.787/2018), guardados por nós como operadora da clínica.</li>
          <li>Trava do teste grátis (códigos embaralhados): enquanto o produto existir. Prevenção a fraude.</li>
          <li>Dados dos clientes de uma loja: conforme as instruções da loja, que é a controladora, respeitados os prazos acima.</li>
        </ul>
        <p>Pedido de exclusão: apagamos ou anonimizamos o que não tem base para ficar; o que a lei manda guardar ou serve à defesa fica bloqueado (art. 18, IV) até o fim do prazo.</p>
      </section>
      <section>
        <h2>6. Segurança</h2>
        <p>Conexão criptografada, senhas guardadas com hash, certificados digitais e chaves de pagamento cifrados, separação dos dados de cada empresa no banco e cópias de segurança diárias. Se houver um incidente de segurança que possa trazer risco aos titulares, avisamos o cliente e a Autoridade Nacional de Proteção de Dados (ANPD) em até 3 dias úteis quando houver risco relevante (art. 48 e Resolução CD/ANPD nº 15/2024).</p>
      </section>
      <section>
        <h2>7. Direitos do titular</h2>
        <p>Qualquer pessoa pode pedir para saber quais dados temos, corrigir, apagar (quando a lei permitir), ou levar os dados para outro serviço. Respondemos em até 15 dias (art. 19). Pedidos sobre dados de clientes de uma loja são encaminhados à loja, que é a controladora.</p>
      </section>
      <section>
        <h2>8. Contato do encarregado</h2>
        <p>Rangel Tech, pelo e-mail comercial@rangeltech.net ou pelo WhatsApp (62) 99967-1998.</p>
      </section>
    </Pagina>
  );
}
