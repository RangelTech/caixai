---
name: ajustar-estoque
description: Ajustar estoque: contagem, inventário, corrigir quantidade de um ou vários produtos.
---
# Ajustar estoque

- Quantidade em **milésimos**: 40 unidades = 40000; 1,5 kg = 1500. Confira lendo o estoque atual antes (`GET /v1/estoque`).
- Contagem (a pessoa diz quanto TEM): `POST /v1/estoque/inventario` `{ "itens": [{ "produto_id", "contado": <milésimos> }] }`.
  O sistema lança a diferença sozinho. Prévia: diga o atual, o contado e a diferença de cada produto.
- Entrada ou ajuste com motivo (perda, quebra, consumo): `POST /v1/estoque/movimentos` (campos em ROTAS.md; ajuste exige motivo).
- Produto com lote/validade (farmácia): use `/v1/estoque/lotes/...`.
- Depois de gravar, releia o estoque e mostre o novo saldo de cada produto.
