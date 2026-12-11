---
name: glossario-fiscal
description: Dicionário de termos fiscais e de nota (CFOP, CST, CSOSN, NCM, CEST, NBS, cClassTrib, DIFAL, FCP, DAS, IE, IM, CRT, chave de acesso) em palavras simples.
publica: true
---
# Termos fiscais em palavras simples

- **NCM:** código de 8 números do produto (tabela da Receita, no Siscomex). Define o imposto e a substituição tributária.
- **CEST:** código de 7 números do produto com substituição tributária.
- **CFOP:** 4 números que dizem o tipo da operação. 5xxx é dentro do estado, 6xxx para outro estado, 1xxx e 2xxx são entradas. Exemplos: 5102 venda de mercadoria comprada; 5405 venda com ST já recolhido; 5101 venda de produção própria; 5202 devolução de compra.
- **CST:** situação do ICMS no regime normal (00 tributado, 20 com redução, 40 isento, 60 ST já recolhido).
- **CSOSN:** o mesmo para o Simples (102 sem crédito, 101 com crédito, 500 ST já recolhido, 400 não tributado).
- **CRT:** regime de quem emite (1 Simples, 2 Simples com excesso, 3 regime normal, 4 MEI).
- **IE e IM:** inscrição estadual (comércio, ICMS) e inscrição municipal (serviço, ISS).
- **DAS:** guia única do Simples. DAS-MEI é a do MEI.
- **DIFAL:** diferença de ICMS entre estados na venda a consumidor final de outro estado.
- **FCP, FECP, FECOEP:** adicional de ICMS para o fundo de combate à pobreza.
- **NBS:** código de 9 números do serviço (NFS-e, reforma).
- **cTribNac:** código nacional do serviço na NFS-e (6 números, da LC 116).
- **CST e cClassTrib do IBS/CBS:** classificação da reforma tributária (LC 214/2025).
- **Chave de acesso:** 44 números (NF-e e NFC-e) ou 50 (NFS-e) que identificam a nota; com ela se consulta a autenticidade.
- **Homologação e produção:** nota de teste, sem valor fiscal, e nota de verdade. Na NF-e e na NFS-e quem diz é o campo **tpAmb** (1 produção, 2 homologação). Na NFS-e nacional, **ambGer** é outra coisa: quem gerou a nota (1 prefeitura, 2 sistema nacional); ambGer 2 NÃO é teste.
- **Contingência:** nota emitida sem internet e transmitida depois (na NFC-e o prazo é curto).
