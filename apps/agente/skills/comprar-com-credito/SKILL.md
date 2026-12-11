---
name: comprar-com-credito
description: De qual fornecedor comprar para gastar menos no total, contando o crédito de ICMS (e PIS/COFINS) de cada um. Comparar fornecedores e custo real.
---
# De quem comprar: custo real = preço + o que a nota cobra a mais - crédito que a empresa aproveita

1. **Regime da SUA empresa** (`GET /v1/fiscal/config`, campo `regime`). Define tudo:
   - **Simples Nacional ou MEI: não aproveita crédito** de ICMS nem de PIS/COFINS. Diga isso na primeira linha e compare só o preço final
     (com frete, IPI e ST). Não mostre crédito como economia.
   - Lucro Presumido: crédito de ICMS sim; PIS/COFINS não (cumulativo).
   - Lucro Real: crédito de ICMS e, no produto tributado, de PIS/COFINS (1,65% + 7,6%).
2. **As notas de compra do produto**, as mais novas de cada fornecedor:
   `SELECT f.nome, e.numero, e.emissao, e.xml FROM entrada_nota e JOIN fornecedor f ON f.id = e.fornecedor_id WHERE e.xml ILIKE '%<produto>%' ORDER BY e.emissao DESC LIMIT 6`
   (sem apagadas). No XML, em cada `<det>` do produto: `vUnCom`, `qCom`, `vICMS`, `pICMS`, `CST`/`CSOSN`, `vCredICMSSN`, `vIPI`, `vICMSST`, `vFrete`.
   O crédito é o **destacado na nota**: `vICMS` (fornecedor do regime normal) ou `vCredICMSSN` (fornecedor do Simples que concede). ST, isento e CST 40/41/60:
   sem crédito. Não presuma alíquota que a nota não traz.
3. **Conta por unidade**: custo real = preço + IPI + ST + frete da unidade - créditos. Faça em Python, não de cabeça.
4. Responda curto: quem ganha e por quê, uma tabela (fornecedor, preço, crédito, custo real) e a economia no volume que a empresa compra por mês
   (some das entradas dos últimos 30 a 90 dias; diga o período). Se só há nota de um fornecedor, diga que não dá para comparar ainda e peça a
   cotação ou a nota do outro.
5. Sempre avise: o crédito vale quando a saída é tributada e o contador confirma. Cesta básica e isenções mudam por estado.
