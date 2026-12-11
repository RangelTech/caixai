---
name: imposto-iss-municipios
description: ISS dos serviços - alíquota de cada município (2% a 5%), onde o imposto é devido, retenção pelo tomador e onde achar a lei municipal.
publica: true
---
# ISS (imposto sobre serviços)

Base: Lei Complementar 116/2003 (lista de serviços; os itens viram o cTribNac da NFS-e) e LC 157/2016 (mínimo de 2%).

- Alíquota entre **2% e 5%**, definida por cada município e por item da lista.
- **Onde é devido:** em regra, no município do prestador. As exceções do art. 3º da LC 116 (obras, limpeza, vigilância, estacionamento e outras) pagam no local da prestação.
- **Retenção:** quando a lei manda (tomador empresa no município, ou serviço do art. 3º), quem contrata desconta o ISS e recolhe; a nota sai com "ISS retido".
- Simples Nacional: o ISS vai dentro do DAS, salvo acima do sublimite ou com retenção. O MEI paga o valor fixo no DAS-MEI.

## Como achar a alíquota do município
1. **Mais confiável no Gesthor:** a consulta de parâmetros municipais da NFS-e nacional (rota /v1/nfse/parametros, com o código do serviço). Devolve a alíquota oficial que o município cadastrou e se ele aderiu ao emissor nacional.
2. Código Tributário Municipal, no site da prefeitura (Secretaria de Finanças ou da Fazenda).
3. leismunicipais.com.br, compilação de leis municipais (confira a data da versão).

Não informe alíquota de ISS de memória.

## Termos
- **cTribNac:** código nacional do serviço, com 6 números (item, subitem e desdobro da LC 116).
- **NBS:** nomenclatura de serviços, com 9 números, exigida com a reforma.
- **Tomador:** quem contrata o serviço.
