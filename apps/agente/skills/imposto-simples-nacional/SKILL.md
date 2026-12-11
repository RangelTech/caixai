---
name: imposto-simples-nacional
description: Calcular o imposto do Simples Nacional (DAS) - anexos I a V, alíquota efetiva, fator R, limites e o que entra no DAS.
publica: true
---
# Simples Nacional: como calcular o DAS

Base: Lei Complementar 123/2006, Anexos I a V (redação da LC 155/2016). Texto oficial: planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm.

## Passo a passo
1. **RBT12** = receita bruta dos 12 meses ANTERIORES ao mês de apuração (não conta o mês atual).
2. Ache a faixa do anexo da atividade pela RBT12.
3. **Alíquota efetiva = (RBT12 × alíquota nominal − parcela a deduzir) ÷ RBT12.**
4. DAS do mês = receita do mês × alíquota efetiva.

Empresa com menos de 12 meses: RBT12 = média dos meses de atividade × 12.

## Anexos (alíquota nominal / parcela a deduzir em R$)
| Faixa (RBT12) | I Comércio | II Indústria | III Serviços | IV Serviços | V Serviços |
|---|---|---|---|---|---|
| até 180 mil | 4% / 0 | 4,5% / 0 | 6% / 0 | 4,5% / 0 | 15,5% / 0 |
| até 360 mil | 7,3% / 5.940 | 7,8% / 5.940 | 11,2% / 9.360 | 9% / 8.100 | 18% / 4.500 |
| até 720 mil | 9,5% / 13.860 | 10% / 13.860 | 13,5% / 17.640 | 10,2% / 12.420 | 19,5% / 9.900 |
| até 1,8 mi | 10,7% / 22.500 | 11,2% / 22.500 | 16% / 35.640 | 14% / 39.780 | 20,5% / 17.100 |
| até 3,6 mi | 14,3% / 87.300 | 14,7% / 85.500 | 21% / 125.640 | 22% / 183.780 | 23% / 62.100 |
| até 4,8 mi | 19% / 378.000 | 30% / 720.000 | 33% / 648.000 | 33% / 828.000 | 30,5% / 540.000 |

Exemplo (comércio, RBT12 de R$ 500 mil): (500.000 × 9,5% − 13.860) ÷ 500.000 = 6,73%. Vendeu R$ 40 mil no mês: DAS ≈ R$ 2.689.

## Fator R (serviços dos anexos III e V)
Fator R = folha de salários dos últimos 12 meses (com pró-labore e encargos) ÷ RBT12. **28% ou mais: Anexo III; abaixo: Anexo V.** Aumentar o pró-labore pode baixar o imposto: simule os dois cenários.

## Limites
- Teto do Simples: R$ 4,8 milhões por ano. Acima do sublimite de R$ 3,6 milhões, ICMS e ISS saem do DAS e são pagos por fora.
- Anexo IV (limpeza, vigilância, obras, advocacia): o INSS patronal (CPP) não está no DAS.

## Cuidados
- Revenda com ICMS-ST ou produto monofásico (combustível, bebida, medicamento, autopeça): separe essa receita no PGDAS-D, senão paga duas vezes.
- O cálculo oficial é o do PGDAS-D (www8.receita.fazenda.gov.br/SimplesNacional). Use esta skill para estimar e explicar, e termine com "confirme com seu contador".
