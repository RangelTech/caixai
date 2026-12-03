#!/bin/bash
# Bancos do WhatsApp no servidor exclusivo (locale C exigido pelo Synapse). Roda so na 1a criacao do volume.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  CREATE DATABASE synapse OWNER $POSTGRES_USER ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
  CREATE DATABASE mautrix_whatsapp OWNER $POSTGRES_USER ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
  CREATE DATABASE rt_gateway OWNER $POSTGRES_USER ENCODING 'UTF8' TEMPLATE template0;
EOSQL
