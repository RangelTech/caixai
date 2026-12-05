---
name: contas-a-pagar
description: Lançar, pagar ou cancelar contas a pagar (luz, aluguel, fornecedor, parcelado, todo mês).
---
# Contas a pagar

- Lançar: `POST /v1/pagar` `{ "descricao", "valor": <centavos>, "vencimento": "AAAA-MM-DD", "fornecedor_id"?, "categoria_id"?,
  "repetir_meses"?, "parcelas"? }`. Fornecedor: procure antes (`GET /v1/fornecedores?busca=`); dois parecidos = pergunte.
- Pagar: `POST /v1/pagar/:id/pagar` `{ "forma", "valor"?, "juros"?, "desconto"? }`.
- Cancelar: `POST /v1/pagar/:id/cancelar`.
- Prévia com descrição, valor em reais, vencimento (dd/mm/aaaa), fornecedor e repetição. Depois do sim, grave e confira.
