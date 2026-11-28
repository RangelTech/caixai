# QA de ponta a ponta

Roteiros em Python que sobem a nuvem de desenvolvimento (PGlite novo), semeiam pela API e usam o Edge headless via CDP,
como uma pessoa usando a tela. Cada um termina com `FALHAS: nenhuma` ou a lista do que quebrou, e salva prints na pasta
temporária (`%TEMP%\caixai_qa_<nome>`).

Antes de rodar: `pnpm -r build` (ou `npx tsc -p .` em `apps/api` e `apps/local`, e `npx vite build` em `apps/web`).

## Roteiros que sobem tudo sozinhos

| Roteiro | Porta | O que testa |
|---|---|---|
| `qa_food.py` | 8099 | QR da mesa no celular (pede, adicional, chama garçom), garçom no tablet (lança, entrega, divide a conta, passa itens de mesa), cozinha, folha de QR, totem (paga no caixa e no Pix) |
| `qa_delivery.py` | 8092 | entregador e bairros, novo delivery por toque, quadro por etapa, cliente acompanhando no celular, acerto, cardápio de delivery pelo link com combo |
| `qa_pagamentos.py` | 8098 | Pagamentos online em modo teste, Pix no caixa (venda fecha sozinha), maquininha, link de parcela que baixa o crediário, Pix no garçom |
| `qa_canais.py` | 8093 | gateway de canais e IA falsos: QR do WhatsApp, perfil, testar atendimento, IA anotando pedido, pessoa assumindo |
| `qa_perifericos.py` | 8096 + 4596 | nuvem + caixa instalado: balança Toledo emulada, peso automático no PDV, impressoras do Windows, USB inexistente |
| `qa_os.py` | — | ordens de serviço, orçamento pelo link e assinatura |
| `qa_ia.py` | 8099 + 8197 | gaveta "Pergunte à IA" com modelo falso |
| `qa_inicio.py` | 8091 | tela Início: resumo de hoje e primeiros passos |
| `qa_vendedor.py` | 8088 | força de vendas no tablet e no celular (carteira, cliente, pedir de novo) |
| `qa_landing.py` | 8089 | página de venda e checkout da Cakto |
| `qa_pdv_combo.py` | 8090 | combo na frente de caixa pelo teclado (números marcam, Enter lança) |
| `qa_v46.py` | 8099 | compras recebidas, devolução ao fornecedor, NFS-e |

Rodar todos: `for q in qa_food qa_delivery qa_pagamentos qa_canais qa_perifericos qa_os qa_ia qa_inicio qa_pdv_combo qa_v46; do python infra/$q.py; done`

## Roteiros antigos (precisam da nuvem já de pé em 8099 e de `infra/tk.txt`)

- `qa_ponta.py`: nuvem + caixa instalado ativado + impressora emulada (TCP 9105) + venda pelo teclado + cupom conferido + sincronização.
- `qa_pdv.py`: frente de caixa pelo teclado.
- `qa_telas.py`, `qa_mobile.py`, `qa_v13.py`, `qa_v16.py`, `qa_v22.py`: prints de telas.

## Subir para testar à mão

```bash
# nuvem de desenvolvimento com as telas (http://127.0.0.1:8099)
cd apps/api
CAIXAI_PGLITE=../../dados-dev CAIXAI_PORTA=8099 CAIXAI_WEB=../web/dist \
CAIXAI_CHAVE_FISCAL=<64 hex> CAIXAI_URL_PUBLICA=http://127.0.0.1:8099 node dist/main.js
```

- Crie a empresa em `#/criar-empresa`. A tela Início mostra os primeiros passos.
- Sem conta Mercado Pago, Pix, link e maquininha ficam em **modo teste** (botão "Confirmar pagamento (teste)").
- WhatsApp/Instagram precisam de `CAIXAI_CANAIS_URL` e `CAIXAI_CANAIS_TOKEN` (gateway rt-canais); sem eles, o perfil e o "Testar o atendimento" funcionam.
- IA: `CAIXAI_IA_URL` + `CAIXAI_IA_CHAVE` (ou o 9Router com `CAIXAI_ROTEADOR_URL`).
- Caixa instalado (balança, impressora USB/serial): `apps/local` com `CAIXAI_DADOS`, `CAIXAI_PORTA` e `CAIXAI_WEB`; ative em `/local/ativar`.

## Velocidade (spec 67 §12)

`pnpm --filter @caixai/api test:desempenho`: 50 mil produtos no SQLite do caixa; código < 100 ms, busca < 200 ms, venda < 1 s
(p95). Roda sozinho: junto com as outras suítes a CPU disputada distorce os tempos.
