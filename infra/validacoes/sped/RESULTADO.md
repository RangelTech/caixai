# SPED Fiscal e Sintegra nos validadores oficiais (27/11/2026)

Amostra gerada por `infra/sped_amostra.mjs` com o gerador do Caixaí (`@caixai/fiscal`): Lucro Presumido em Goiânia, NF-e interna,
NF-e interestadual, NFC-e, compra de fornecedor, faixa de NF-e inutilizada, contador no 0100.

| Validador oficial | Versão | Arquivo | Resultado |
|---|---|---|---|
| PVA EFD ICMS/IPI (Receita Federal, SERPRO) | 6.2.0 | EFD_amostra_2026-10.txt | Arquivo validado com sucesso, sem erros nem advertências (`PVA_6.2.0_validado_2026-10.png`; novembro: `PVA_resultado_2026-11.pdf`) |
| Validador Sintegra (SEFAZ-RS) | 5.4.0 | SINTEGRA_amostra_2026-10.txt | ARQUIVO ACEITO, 13 registros, 0 advertências, 0 rejeitados (`Sintegra_5.4.0_arquivo_aceito.png`) |

Primeira rodada (`PVA_rodada1.pdf`) achou 3 defeitos do gerador, corrigidos:
- NFC-e (modelo 65) no C100 não pode levar ST, IPI, PIS e COFINS (nem zero).
- C100 com COD_SIT 05 (inutilizada) é recusado no leiaute 020: inutilização fica só na SEFAZ.
- Sintegra exige os registros agrupados por tipo (todos os 50, depois os 54, depois os 75).
