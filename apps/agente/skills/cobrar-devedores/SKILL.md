---
name: cobrar-devedores
description: Cobrar clientes com conta vencida (fiado, crediário, mensalidade) - quem deve, quanto, mensagem com Pix ou link, e envio.
---
# Cobrar quem está devendo

1. Quem deve: `GET /v1/receber/clientes` (saldo e vencido por cliente; saldo = valor menos baixas). Mostre nome, total vencido, dias de atraso.
2. Canal: `GET /v1/canais`. Só existe envio pelo WhatsApp se houver canal conectado. **Sem canal conectado, nada é enviado**: diga isso com
   todas as letras, entregue o texto pronto de cada cliente para a pessoa copiar e explique que em Canais ela conecta o WhatsApp.
3. Sem conta vencida: diga que ninguém está devendo hoje e o que vence nos próximos 7 dias. Não cobre quem não venceu.
4. Com canal: prévia com quantos clientes, total e um exemplo de mensagem. Depois do "sim", envie um por um pela rota de aviso/cobrança do
   ROTAS.md (grep `receber` e `canais`) e conte só os que voltaram 2xx.
5. A régua automática (Contas a receber, "Avisar os clientes sozinho") manda lembrete antes e depois do vencimento. Se estiver desligada, ofereça ligar.
6. Tom: cordial, curto, com valor, vencimento e como pagar. Nunca ameace nem cite outra pessoa.
