---
name: cadastro-em-lote
description: Cadastrar ou atualizar muitos produtos de uma planilha (Excel/CSV) com NCM, preço e código de barras.
---
# Cadastro de produtos em lote (planilha da pessoa em entrada/)

1. Leia o arquivo inteiro com pandas (`pd.read_excel` / `pd.read_csv(sep=None, engine="python")`). Ache as colunas de nome,
   preço, código de barras, custo, NCM, unidade, estoque. Preço "18,90" → 1890 centavos.
2. **Duplicados**: compare com o cadastro (`SELECT id, descricao, preco, ncm FROM produto WHERE ativo = 1`) por código de barras
   e por nome parecido (ignore acento, caixa e gramatura diferente). Duplicado = pergunte se atualiza o existente ou cria novo.
3. **Código de barras (EAN-13/EAN-8)**: confira o dígito verificador antes de mandar (pesos 1,3 alternados da esquerda no EAN-13).
   Dígito errado = não invente: liste e pergunte (cadastrar sem código ou corrigir a planilha).
4. **NCM**: `GET /v1/fiscal/ncm?q=<palavra do produto>`; escolha o código de 8 dígitos mais específico. Dúvida = marque
   "revisar com o contador". NCM que não existe mais na tabela vigente: avise.
5. Prévia: um "sim" para o lote. Gere `saida/previa-cadastro.xlsx` (linha a linha: o que vai fazer, NCM, observação) e mostre
   o resumo + 5 exemplos.
6. Depois do sim: `POST /v1/produtos` (campos em ROTAS.md: `descricao`, `preco` em centavos, `ncm`, `codigos: [ean]`,
   `controla_estoque`, `categoria_id`...) um por um com `confirmado: true`; para atualizar, `PATCH /v1/produtos/:id`.
   Se um falhar (422 diz o campo), siga com os outros.
7. Estoque inicial, se a planilha tiver: depois do cadastro, `POST /v1/estoque/inventario` com `contado` em **milésimos**.
8. No fim: `saida/resultado-cadastro.xlsx` com o resultado de cada linha e o resumo (criados, atualizados, falharam e por quê).
