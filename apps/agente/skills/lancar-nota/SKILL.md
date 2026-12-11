---
name: lancar-nota
description: Lançar a nota de compra do fornecedor (foto, PDF ou XML da NF-e/DANFE) - estoque, custo, fornecedor e contas a pagar.
---
# Lançar nota de compra (arquivo em entrada/)

"Lança essa nota" = **entrada da mercadoria**: estoque + custo + fornecedor + conta a pagar, tudo junto. Lançar só a conta em
Contas a pagar está ERRADO (a mercadoria não entra no estoque). Só faça isso se for conta de consumo (luz, água, serviço).

**XML da NF-e**
1. `POST /v1/entradas/xml` com `{ "xml": "<conteúdo do arquivo>" }` abre a conferência (não mexe no estoque). Guarde o `id`.
2. Prévia: fornecedor, itens (casados e novos), total e vencimentos. Pergunte o preço de venda dos novos ou proponha custo + 30%.
   Item em caixa/fardo (`unidade` CX, FD, PCT) com `fator` 1000: pergunte quantas unidades vêm em cada um. Não chute.
3. Depois do sim: `POST /v1/entradas/:id/lancar` com `itens: [{ n, produto_id, fator } ou { n, novo: { descricao, preco, unidade }, fator }]`
   e `contas: "duplicatas"`.

**Foto ou PDF (sem XML)**
1. Leia da imagem: fornecedor, CNPJ, número, série, data, cada item (descrição, quantidade, valor unitário, total) e as duplicatas.
   **Confira a conta**: soma dos itens + frete/IPI/ST = total da nota; soma das duplicatas = total. Não bateu ou está ilegível: diga o
   que não deu para ler e pergunte. Nunca complete número de cabeça.
2. Fornecedor: procure pelo CNPJ (`GET /v1/fornecedores?q=<cnpj só números>`) e pelo nome. Produtos: `GET /v1/produtos?q=<palavra>`.
3. Prévia única: o que vai ser cadastrado (fornecedor e produtos novos, com preço de venda proposto = custo + 30%), o que entra no estoque
   e as contas. Termine com "Posso fazer?".
4. Depois do sim, nesta ordem, com `confirmado: true`:
   a. fornecedor novo: `POST /v1/fornecedores` `{ nome, documento }`;
   b. produto novo: `POST /v1/produtos` `{ descricao, preco, controla_estoque: true }`;
   c. `POST /v1/entradas/manual` `{ fornecedor_id, numero, serie, emissao: "AAAA-MM-DD", itens: [{ produto_id, quantidade, custo_unitario }],
      acrescimos, parcelas: [{ vencimento, valor }] }`. Quantidade em **milésimos** (48 un = 48000); custo e parcela em centavos; a soma das
      parcelas tem de dar o total (itens + `acrescimos`).
5. Confira: leia o estoque dos itens e a conta criada, e diga os dois no resultado. A entrada manual já cria as contas: **não** lance outra
   em Contas a pagar.
