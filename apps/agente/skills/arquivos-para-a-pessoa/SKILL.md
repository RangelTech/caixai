---
name: arquivos-para-a-pessoa
description: Gerar Excel, CSV, PDF ou gráfico bonito para a pessoa baixar no chat.
---
# Arquivos para a pessoa (saida/)

- Nome curto e claro, sem acento: `vendas-novembro.xlsx`, `previsao-dezembro.pdf`.
- Excel (openpyxl): cabeçalho em negrito com fundo cinza claro, colunas com largura ajustada, dinheiro `R$ #,##0.00`,
  datas `dd/mm/aaaa`, total na última linha, congelar a primeira linha, uma aba por assunto (no máximo 3).
- PDF (reportlab): título, período, data de geração, tabela com cabeçalho e total; fonte DejaVuSans (acentos).
- Gráfico (matplotlib): título claro, eixos em português, valores em R$, sem poluição; salve PNG 1600px.
- Na resposta: diga o nome do arquivo e o que tem nele em uma frase (o botão de baixar aparece sozinho).
