#!/bin/bash
# Monta a pilha completa do servidor exclusivo (spec 80): gera os segredos locais (uma vez só), renderiza o Synapse, a
# ponte do WhatsApp, o gateway e o Shape, completa o caixai.env com o que vem da central (e-mail, IA, proxy SP) e
# escreve o Caddyfile. Idempotente: rodar de novo não troca segredo nem apaga dado.
#   uso: pilha.sh <host do caixai> <host do shape ou vazio>
set -euo pipefail
cd /opt/caixai
HOST="$1"; SHAPE_HOST="${2:-}"
umask 077
command -v envsubst >/dev/null || { apt-get update -q && apt-get install -y -q gettext-base; }

gera() { openssl rand -hex "${1:-32}"; }
if [ ! -f pilha.env ]; then
  {
    echo "MATRIX_SERVER_NAME=caixai.local"
    echo "MATRIX_POSTGRES_PASSWORD=$(gera 24)"
    echo "SYNAPSE_REGISTRATION_SHARED_SECRET=$(gera)"
    echo "SYNAPSE_MACAROON_SECRET_KEY=$(gera)"
    echo "SYNAPSE_FORM_SECRET=$(gera)"
    echo "GATEWAY_AS_ID=rt-gateway"
    echo "GATEWAY_AS_URL=http://rt-gateway:8100"
    echo "GATEWAY_AS_TOKEN=$(gera)"
    echo "GATEWAY_HS_TOKEN=$(gera)"
    echo "GATEWAY_SENDER_LOCALPART=rt_gateway"
    echo "WHATSAPP_AS_TOKEN=$(gera)"
    echo "WHATSAPP_HS_TOKEN=$(gera)"
    echo "BRIDGE_PROVISIONING_SECRET=$(gera)"
    echo "BRIDGE_ADMIN_MXID=@rt_admin:caixai.local"
    echo "BACKFILL_DAYS=60"
    echo "CHANNELS_GATEWAY_TOKEN=$(gera)"
    echo "ENCRYPTION_KEY=$(openssl rand -base64 32 | tr '+/' '-_')"
    echo "SHAPE_TOKEN=$(gera)"
    echo "SHAPE_SEGREDO=$(gera)"
    echo "SHAPE_ADMIN=$(gera 16)"
  } > pilha.env
fi
# agente de IA (spec 86 §8, 97 §1.6): token próprio da máquina, acrescentado também em pilha.env antiga
grep -q '^AGENTE_TOKEN=' pilha.env || echo "AGENTE_TOKEN=$(gera)" >> pilha.env
# o que vem da central (e-mail, IA da casa, proxy SP): sobrescreve a cada atualização
[ -f central.env ] || : > central.env
set -a; . ./pilha.env; . ./central.env; set +a
export MATRIX_SERVER_NAME_RE="${MATRIX_SERVER_NAME//./\\.}"
export SP_PROXY_URL="${SP_PROXY_URL:-}"

mkdir -p render/synapse render/registrations render/bridges matrix/pg matrix/synapse matrix/whatsapp matrix/gateway shape
# pilha.sh vem novo da central a cada rodada (até pelo atualizador antigo), então é ele que renova as cópias que os timers rodam.
# Os timers rodam as cópias em /usr/local/bin: trocar por rename (o processo em execução segue com o arquivo antigo)
for s in backup atualizar; do
  [ -s "pilha/$s.sh" ] && install -m 755 "pilha/$s.sh" "/usr/local/bin/caixai-$s.novo" && mv -f "/usr/local/bin/caixai-$s.novo" "/usr/local/bin/caixai-$s"
done
# o Shape roda como o usuário app (uid 10001) e grava o SQLite em ./shape
chown 10001:999 shape 2>/dev/null || true
# agente: pasta de trabalho por empresa e o token dele
mkdir -p agente; printf 'AGENTE_TOKEN=%s
' "$AGENTE_TOKEN" > render/agente.env
VARS='${MATRIX_SERVER_NAME} ${MATRIX_SERVER_NAME_RE} ${MATRIX_POSTGRES_PASSWORD} ${SYNAPSE_REGISTRATION_SHARED_SECRET} ${SYNAPSE_MACAROON_SECRET_KEY} ${SYNAPSE_FORM_SECRET} ${GATEWAY_AS_ID} ${GATEWAY_AS_URL} ${GATEWAY_AS_TOKEN} ${GATEWAY_HS_TOKEN} ${GATEWAY_SENDER_LOCALPART} ${WHATSAPP_AS_TOKEN} ${WHATSAPP_HS_TOKEN} ${BRIDGE_PROVISIONING_SECRET} ${BRIDGE_ADMIN_MXID} ${BACKFILL_DAYS} ${SP_PROXY_URL}'
r() { envsubst "$VARS" < "pilha/$1" > "render/$2"; }
r synapse/homeserver.yaml.tmpl synapse/homeserver.yaml
r registrations/gateway.yaml.tmpl registrations/gateway.yaml
r registrations/whatsapp.yaml.tmpl registrations/whatsapp.yaml
r bridges/whatsapp.yaml.tmpl bridges/whatsapp.yaml
if grep -rn '\${' render/synapse render/registrations render/bridges >/dev/null 2>&1; then echo "variavel nao resolvida em render/" >&2; exit 3; fi

# gateway: banco próprio, tokens do appservice, proxy SP no contêiner inteiro (regra: rede social sai por SP)
{
  echo "DATABASE_URL=postgresql://matrix_admin:${MATRIX_POSTGRES_PASSWORD}@matrix-postgres:5432/rt_gateway"
  echo "MATRIX_SERVER_NAME=${MATRIX_SERVER_NAME}"
  echo "MATRIX_AS_TOKEN=${GATEWAY_AS_TOKEN}"
  echo "MATRIX_HS_TOKEN=${GATEWAY_HS_TOKEN}"
  echo "BRIDGE_PROVISIONING_SECRET=${BRIDGE_PROVISIONING_SECRET}"
  echo "CHANNELS_GATEWAY_TOKEN=${CHANNELS_GATEWAY_TOKEN}"
  echo "ENCRYPTION_KEY=${ENCRYPTION_KEY}"
  if [ -n "$SP_PROXY_URL" ]; then
    echo "HTTP_PROXY=${SP_PROXY_URL}"; echo "HTTPS_PROXY=${SP_PROXY_URL}"; echo "http_proxy=${SP_PROXY_URL}"; echo "https_proxy=${SP_PROXY_URL}"
    echo "NO_PROXY=localhost,127.0.0.1,synapse,mautrix-whatsapp,matrix-postgres,web"; echo "no_proxy=localhost,127.0.0.1,synapse,mautrix-whatsapp,matrix-postgres,web"
  fi
} > render/gateway.env

# Shape: IA da casa, parceiro "caixai" com o token local
{
  echo "SHAPEAI_BASE_URL=https://${SHAPE_HOST:-$HOST}"
  echo "SHAPEAI_LLM_BASE=${CAIXAI_IA_CASA_URL:-https://qwen.rangeltech.net/v1}"
  echo "SHAPEAI_LLM_KEY=${CAIXAI_IA_CASA_CHAVE:-}"
  echo "SHAPEAI_LLM_MODELO=${CAIXAI_IA_CASA_MODELO:-rt-geral}"
  echo "SHAPEAI_VISAO_KEY=${CAIXAI_IA_CASA_CHAVE:-}"
  echo "SHAPEAI_SEGREDO_SESSAO=${SHAPE_SEGREDO}"
  echo "SHAPEAI_ADMIN_KEY=${SHAPE_ADMIN}"
  echo "SHAPEAI_PARCEIROS={\"caixai\":\"${SHAPE_TOKEN}\"}"
  echo "SMTP_HOST=${CAIXAI_SMTP_HOST:-}"; echo "SMTP_PORT=${CAIXAI_SMTP_PORTA:-587}"; echo "SMTP_USER=${CAIXAI_SMTP_USUARIO:-}"; echo "SMTP_PASSWORD=${CAIXAI_SMTP_SENHA:-}"
} > render/shape.env

# Gesthor: liga canais e Shape locais e o que veio da central (troca só estas linhas)
tira() { sed -i "/^$1=/d" caixai.env; }
for k in CAIXAI_AGENTE_URL CAIXAI_AGENTE_TOKEN CAIXAI_AGENTE_MCP_URL CAIXAI_IFOOD_REPASSE_URL CAIXAI_IFOOD_REPASSE_CHAVE CAIXAI_CANAIS_URL CAIXAI_CANAIS_TOKEN CAIXAI_SHAPE_URL CAIXAI_SHAPE_TOKEN CAIXAI_SMTP_HOST CAIXAI_SMTP_PORTA CAIXAI_SMTP_USUARIO CAIXAI_SMTP_SENHA CAIXAI_IA_CASA_URL CAIXAI_IA_CASA_CHAVE CAIXAI_IA_CASA_MODELO; do tira "$k"; done
{
  # iFood por repasse da central (a chave do app iFood fica só na central; spec 88 §8.4)
  if [ -f central ] && [ -f token ]; then echo "CAIXAI_IFOOD_REPASSE_URL=$(cat central)"; echo "CAIXAI_IFOOD_REPASSE_CHAVE=$(cat token)"; fi
  # agente de IA local (perfil agente): sem a imagem o Gesthor só não oferece o agente
  echo "CAIXAI_AGENTE_URL=http://agente:8095"; echo "CAIXAI_AGENTE_TOKEN=${AGENTE_TOKEN}"; echo "CAIXAI_AGENTE_MCP_URL=http://web:8080/v1/ia/mcp"
  echo "CAIXAI_CANAIS_URL=http://rt-gateway:8100"
  echo "CAIXAI_CANAIS_TOKEN=${CHANNELS_GATEWAY_TOKEN}"
  if [ -n "$SHAPE_HOST" ]; then echo "CAIXAI_SHAPE_URL=https://${SHAPE_HOST}"; echo "CAIXAI_SHAPE_TOKEN=${SHAPE_TOKEN}"; fi
  for k in CAIXAI_SMTP_HOST CAIXAI_SMTP_PORTA CAIXAI_SMTP_USUARIO CAIXAI_SMTP_SENHA CAIXAI_IA_CASA_URL CAIXAI_IA_CASA_CHAVE CAIXAI_IA_CASA_MODELO; do
    v="${!k:-}"; [ -n "$v" ] && echo "$k=$v"
  done
} >> caixai.env

# HTTPS: Gesthor e, se houver, o Shape
{
  printf '%s {\n\treverse_proxy web:8080\n}\n' "$HOST"
  [ -n "$SHAPE_HOST" ] && printf '%s {\n\treverse_proxy shape:8000\n}\n' "$SHAPE_HOST"
} > Caddyfile.novo
# o endereço de reserva (sslip) continua respondendo pelo Gesthor
[ -n "${RESERVA:-}" ] && [ "$RESERVA" != "$HOST" ] && sed -i "1s#^$HOST #$HOST, $RESERVA #" Caddyfile.novo
mv Caddyfile.novo Caddyfile

# donos dos dados (contêineres sem root)
chown -R 991:991 matrix/synapse; chown 991:991 render/synapse/homeserver.yaml; chmod 0400 render/synapse/homeserver.yaml
chown -R 1337:1337 matrix/whatsapp; chown 1337:1337 render/bridges/whatsapp.yaml; chmod 0400 render/bridges/whatsapp.yaml
chmod 0711 render render/synapse render/registrations render/bridges; chmod 0644 render/registrations/*.yaml
chmod 0755 pilha pilha/*; chmod 0644 pilha/postgres/init-db.sh pilha/synapse/log.config; chmod 0755 pilha/postgres/init-db.sh
echo "pilha pronta: $HOST ${SHAPE_HOST:+e $SHAPE_HOST}"
