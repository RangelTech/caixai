#!/bin/bash
# Atualiza o servidor exclusivo (spec 74 e 80): baixa da central a pilha, o ambiente e as imagens novas (Caixaí,
# gateway do WhatsApp, Shape), renderiza as configs e sobe. Avisa a central quando o Caixaí responde em HTTPS.
set -euo pipefail
cd /opt/caixai
C=$(cat central); T=$(cat token); E=$(cat endereco); HOST=${E#https://}; SHAPE_HOST=$(cat shape-host 2>/dev/null || true)
H="Authorization: Bearer $T"

# 1) pilha (compose, templates, scripts) e ambiente da central
mkdir -p pilha
for a in $(curl -fsS --retry 5 -H "$H" "$C/v1/exclusivo/pilha" | tr -d '[]{}"' | sed 's/arquivos://' | tr ',' ' '); do
  mkdir -p "pilha/$(dirname "$a")"
  curl -fsS --retry 5 -H "$H" "$C/v1/exclusivo/pilha?a=$a" -o "pilha/$a.novo" && mv "pilha/$a.novo" "pilha/$a"
done
cp pilha/compose.yml compose.yml
# os timers rodam as cópias em /usr/local/bin: trocar por rename (o processo em execução segue com o arquivo antigo)
for s in backup atualizar; do
  [ -s "pilha/$s.sh" ] && install -m 755 "pilha/$s.sh" "/usr/local/bin/caixai-$s.novo" && mv -f "/usr/local/bin/caixai-$s.novo" "/usr/local/bin/caixai-$s"
done
curl -fsS --retry 5 -H "$H" "$C/v1/exclusivo/ambiente" -o central.env.novo && mv central.env.novo central.env && chmod 600 central.env
RESERVA="$(cat reserva 2>/dev/null || true)" bash pilha/pilha.sh "$HOST" "$SHAPE_HOST"

# 2) perfis pela memória da máquina: WhatsApp a partir de ~7 GB; Shape se a central deu o endereço
MEM=$(awk '/MemTotal/{print $2}' /proc/meminfo)
PERFIS=""
[ "$MEM" -ge 7000000 ] && PERFIS="$PERFIS --profile canais"
[ -n "$SHAPE_HOST" ] && PERFIS="$PERFIS --profile shape"

# 3) imagens servidas pela central (só baixa quando muda)
carrega() {
  local nome="$1" tag="$2"
  local V; V=$(curl -fsS --retry 5 -H "$H" "$C/v1/exclusivo/versao?nome=$nome" | sed -n 's/.*"versao":"\([^"]*\)".*/\1/p')
  [ -n "$V" ] || { echo "sem versao de $nome na central"; return 1; }
  if [ "$(cat "versao-$nome" 2>/dev/null || true)" != "$V" ] || ! docker image inspect "$tag:atual" >/dev/null 2>&1; then
    curl -fsS --retry 5 -H "$H" "$C/v1/exclusivo/imagem?nome=$nome" -o "/tmp/$nome.tar.gz"
    local L; L=$(gunzip -c "/tmp/$nome.tar.gz" | docker load | sed -n 's/^Loaded image: //p' | head -n1)
    if [ -z "$L" ]; then L=$(gunzip -c "/tmp/$nome.tar.gz" | docker load 2>&1 | sed -n 's/^Loaded image ID: //p' | head -n1); fi
    rm -f "/tmp/$nome.tar.gz"
    [ -n "$L" ] || { echo "docker load nao informou a imagem de $nome"; return 1; }
    docker tag "$L" "$tag:atual"
    printf '%s' "$V" > "versao-$nome"
  fi
  [ "$nome" = caixai ] && printf '%s' "$V" > versao
  return 0
}
carrega caixai caixai
case "$PERFIS" in *canais*) carrega rt-gateway rt-gateway || PERFIS="${PERFIS/--profile canais/}";; esac
case "$PERFIS" in *shape*) carrega shapeai shapeai || PERFIS="${PERFIS/--profile shape/}";; esac
V=$(cat versao)

# 4) sobe
docker compose --env-file pilha.env --env-file pilha/versoes.env $PERFIS up -d --remove-orphans

# 5) avisa a central quando responde
for i in $(seq 1 90); do
  if curl -fsS --max-time 10 "$E/v1/saude" >/dev/null 2>&1; then
    curl -fsS --retry 5 -X POST -H "$H" -H 'content-type: application/json' -d "{\"versao\":\"$V\",\"endereco\":\"$E\"}" "$C/v1/exclusivo/pronto" >/dev/null || true
    echo "pronto: $E ($V) perfis:${PERFIS:- base}"; exit 0
  fi
  sleep 10
done
echo 'o Caixai nao respondeu em HTTPS em 15 min'; exit 1
