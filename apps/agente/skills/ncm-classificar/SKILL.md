---
name: ncm-classificar
description: Achar o NCM certo de um produto pelo nome do dia a dia (peça, alimento, material) usando a tabela oficial vigente e a base aprendida com as notas de compra. Nunca inventar código.
publica: true
---
# Como achar o NCM de um produto

O NCM tem 8 números e vem da tabela oficial da Receita (Siscomex), que o Gesthor atualiza todo mês. O nome técnico quase nunca é o nome que o lojista usa ("pastilha de freio" é "guarnições de freios montadas"), então siga esta ordem:

1. **Busque pelo nome do dia a dia** com buscar_ncm (ou GET /v1/fiscal/ncm?q=nome). Os primeiros resultados com "apelido" vêm das notas de compra que outras lojas já receberam: é o NCM que o fornecedor declarou. Se aparecer, use o mais frequente.
2. **Se não aparecer, raciocine a posição** (4 números) pelas Regras Gerais de Interpretação do SH: o que o produto É e para que serve. Exemplos de posição: 8708 partes de veículos; 8421 filtros; 8481 válvulas; 8483 rolamentos e eixos; 4016 borracha; 2710 óleos; 8536 e 8544 material elétrico; 3402 limpeza; 1905 biscoitos e pães; 2202 bebidas não alcoólicas.
3. **Liste os códigos oficiais dessa posição** com buscar_ncm passando os 4 números (ex.: "8708") e escolha o mais específico. Só escolha código que veio da lista.
4. **Mostre ao usuário** o código e a descrição oficial e diga: "confira com a nota de compra do fornecedor". O NCM da nota de compra é a melhor fonte.

Cuidados:
- Nunca diga um NCM de memória sem conferir que ele existe na tabela vigente.
- Peça de veículo sem código próprio: 8708.99.90 (outras partes e acessórios). Com código próprio (freio 8708.30, amortecedor 8708.80, radiador 8708.91, embreagem 8708.93), use o próprio.
- O NCM decide imposto e substituição tributária: depois de achar, use tributacao_do_ncm para ver CEST e a reforma.
