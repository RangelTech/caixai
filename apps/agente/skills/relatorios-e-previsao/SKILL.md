---
name: relatorios-e-previsao
description: Relatórios, comparações de período, análises e previsão de vendas (forecast), com planilha ou PDF.
---
# Relatórios, comparação e previsão

- Vendas válidas: `venda.status = 'concluida'`; valor em `venda.total` (centavos); data em `venda.momento` (ms, UTC):
  dia local = `to_timestamp(momento/1000) AT TIME ZONE 'America/Sao_Paulo'`.
- Por forma: `pagamento` (venda_id, forma, valor). Por produto: `venda_item`.
- Compare períodos IGUAIS (mesmos dias da semana anterior até a mesma hora), e diga o período que olhou.
- **Previsão**: série diária com pandas (preencha dias sem venda com 0), pelo menos 8 semanas de histórico; use
  `statsmodels` (Holt-Winters com sazonalidade semanal, `seasonal_periods=7`) ou média móvel por dia da semana se o histórico
  for curto. Mostre o intervalo (não só um número) e diga as premissas. Gráfico em `saida/previsao.png` (matplotlib).
- Arquivo: Excel em `saida/` (cabeçalho em negrito, R$ formatado, total no fim) ou PDF com reportlab.
- Responda primeiro a conclusão (o número e o que fazer), depois a tabela curta.
