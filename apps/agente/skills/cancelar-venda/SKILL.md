---
name: cancelar-venda
description: Cancelar uma venda do caixa (cliente desistiu, venda errada, devolução no mesmo dia).
---
# Cancelar venda

1. Ache a venda: número, valor, cliente, data (`ler_banco` em `venda`, ou `GET /v1/vendas`). "Última venda" = a mais recente
   com status `concluida` (se a última já estiver cancelada, diga e ofereça a anterior).
2. Veja se tem NFC-e/NF-e autorizada (`nota_fiscal` ligada à venda): o cancelamento da nota tem prazo na SEFAZ; diga isso.
3. Prévia: `POST /v1/vendas/:id/cancelar` SEM `confirmado`, corpo `{ "motivo": "<o que a pessoa disse>" }`.
   Diga: venda, valor, forma de pagamento e que o dinheiro precisa ser devolvido ao cliente.
4. Depois do sim: grave, releia (status `cancelada`) e diga o resultado.
- Trocar só a forma de pagamento de uma venda: o sistema não tem rota para isso. Diga e ofereça cancelar e lançar de novo.
