#!/bin/bash
# Backup diário do servidor exclusivo (spec 80): dump do banco do Gesthor, dos bancos do WhatsApp e os dados do Shape e
# da ponte, num .tar.gz enviado para a central (que guarda 14 dias e entra no backup da VPS). Sem senha de nuvem aqui.
set -euo pipefail
cd /opt/caixai
C=$(cat central); T=$(cat token)
D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
dc() { docker compose --env-file pilha.env --env-file pilha/versoes.env "$@"; }
dc exec -T db pg_dump -U caixai -d caixai -Fc > "$D/caixai.dump"
if dc ps --status running --services 2>/dev/null | grep -qx matrix-postgres; then
  for b in synapse mautrix_whatsapp rt_gateway; do dc exec -T matrix-postgres pg_dump -U matrix_admin -d "$b" -Fc > "$D/$b.dump"; done
fi
tar -czf "$D/dados.tar.gz" --ignore-failed-read shape matrix/whatsapp matrix/gateway pilha.env caixai.env 2>/dev/null || true
tar -czf "$D/backup.tar.gz" -C "$D" $(cd "$D" && ls *.dump dados.tar.gz 2>/dev/null)
curl -fsS --retry 5 -X POST -H "Authorization: Bearer $T" -H 'content-type: application/gzip' --data-binary @"$D/backup.tar.gz" "$C/v1/exclusivo/backup"
echo
