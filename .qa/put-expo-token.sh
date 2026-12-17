#!/usr/bin/env bash
# Reads EXPO_PUSH_TOKEN out of the off-chat secrets file and writes it into the
# VPS env without ever putting the value on a command line.
set -euo pipefail

SECRETS="$HOME/.config/neptech/secrets.md"
TOKEN_LINE=$(grep -m1 '^EXPO_PUSH_TOKEN=' "$SECRETS")
TOKEN=${TOKEN_LINE#EXPO_PUSH_TOKEN=}

if [ ${#TOKEN} -lt 20 ]; then
  echo "token looks wrong (length ${#TOKEN})" >&2
  exit 1
fi

printf '%s\n' "$TOKEN" | ssh -i ~/.ssh/id_ed25519_neptech -o IdentitiesOnly=yes -o BatchMode=yes \
  root@172.255.213.86 '
    set -eu
    read -r T
    cd /srv/exposing/deploy
    cp -p .env ".env.pre-expo-token-$(date +%Y%m%d-%H%M)"
    sed -i "s|^EXPO_PUSH_TOKEN=.*|EXPO_PUSH_TOKEN=${T}|" .env
    chmod 600 .env
    echo "rows named EXPO_PUSH_TOKEN: $(grep -c "^EXPO_PUSH_TOKEN=" .env)"
    echo "non-empty: $(grep -c "^EXPO_PUSH_TOKEN=[A-Za-z0-9]" .env)"
    echo "token length on disk: $(grep -m1 "^EXPO_PUSH_TOKEN=" .env | cut -d= -f2- | tr -d "\n" | wc -c)"
  ' 2>&1 | tr -d '\r'
