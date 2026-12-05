---
name: dar-baixa-titulo
description: Dar baixa (receber) num título de contas a receber: cliente pagou, quitar parcela, boleto ou crediário pago fora do sistema.
---
# Dar baixa num título (contas a receber)

1. Ache o cliente: `GET /v1/clientes?busca=<nome>` (ou `ler_banco` em `cliente`). Se houver dois parecidos, pergunte qual.
2. Liste os títulos em aberto dele com o **saldo**:
   `SELECT t.id, t.vencimento, t.valor, t.valor - coalesce((SELECT sum(b.valor) FROM baixa b WHERE b.titulo_id = t.id),0) AS saldo
    FROM titulo_receber t WHERE t.cliente_id = '<id>' AND t.status <> 'pago' ORDER BY t.vencimento`
   Título "aberto" pode ter baixa parcial: o que falta é o **saldo**, nunca o `valor` original.
3. Identifique o título pelo vencimento/valor que a pessoa disse. Se ela não disse qual e houver mais de um, pergunte.
4. Prévia: `POST /v1/receber/recebimentos` SEM `confirmado`, corpo
   `{ "cliente_id", "valor": <saldo ou o que ela disse que recebeu>, "forma": "dinheiro|pix|cartao_debito|cartao_credito|...",
      "titulos": ["<id do título>"], "cobrar_encargos": <true|false> }`.
   **Sempre** mande `titulos`: sem ele a rota quita do mais antigo para o mais novo (mexe em outros títulos).
   Atrasado: diga quanto dá de multa e juros e pergunte se cobra (`cobrar_encargos`).
5. Diga na prévia: título, saldo, forma, encargos e se há caixa aberto (sem caixa aberto o dinheiro não entra no caixa do dia).
6. Depois do sim, grave com `confirmado: true` e releia o título (status `pago` e saldo 0). Avise se veio `no_caixa: false`.
