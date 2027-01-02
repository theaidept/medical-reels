#!/bin/bash
# Runs the video engine on the server. The server calls it `engine`, and starts it at every boot.
#   engine start                     start
#   engine update                    fetch the newest code, build it, start
#   engine app https://YOUR.base44.app [OTHER-ADDRESS...]    connect the Base44 app, and its preview addresses
#   engine site on                   open the engine's own website to your team, until the Base44 app is ready. Signing up needs a code
#   engine site off                  close it again. Accounts and videos are kept
#   engine address engine.company.com    change the engine's own web address
#   engine test                      make a real reel from a test clip, then delete it
#   engine backup                    save the database now (also runs every day)
#   engine restore FILE              put a saved database back
#   engine logs                      what the engine is doing
set -euo pipefail
CONF=${ENGINE_CONF:-/etc/medical-reels.conf}
. "$CONF"                  # ENGINE_DOMAIN, ENGINE_DATA, SECRET, REGION, REPO, BRANCH, APP_URL, APP_ORIGINS
CODE=${ENGINE_CODE:-/opt/medical-reels}
DIR=$CODE/deploy
secret() { aws secretsmanager get-secret-value --region "$REGION" --secret-id "$SECRET" --query SecretString --output text | jq -r --arg k "$1" '.[$k] // empty'; }
save() { sed -i "/^$1=/d" "$CONF"; printf '%s=%q\n' "$1" "$2" >> "$CONF"; }
dc() { docker compose -f "$DIR/compose.yml" "$@"; }

fetch() {
  local token; token=$(secret GITHUB_TOKEN)
  if [ -n "$token" ]; then # only when the repository is private. It goes through the environment, never into a process list or the git settings
    export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
    export GIT_CONFIG_VALUE_0="Authorization: Basic $(printf 'x-access-token:%s' "$token" | base64 -w0)"
  fi
  git -C "$CODE" fetch -q --depth 1 origin "$BRANCH" && git -C "$CODE" reset -q --hard FETCH_HEAD
  unset GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0
}
# The database password and the key for video links are made here once, and live only on the data disk.
settings() {
  install -d -m 755 "$ENGINE_DATA"
  [ -s "$ENGINE_DATA/keys" ] || (umask 077; printf 'DB_PASSWORD=%s\nMEDIA_SECRET=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > "$ENGINE_DATA/keys")
  . "$ENGINE_DATA/keys"
  ENGINE_SECRET=$(secret ENGINE_SECRET)
  [ -n "$ENGINE_SECRET" ] || { echo "ENGINE_SECRET is missing in the secret $SECRET"; exit 1; }
  # Until the app is connected no website may call the engine. It must never fall back to its own open sign-up.
  APP_URL=${APP_URL:-https://not-connected.invalid}
  case $APP_URL in *.invalid) EVENTS_URL= ;; *) EVENTS_URL=${EVENTS_URL:-$APP_URL/functions/engineEvents} ;; esac
  TEAM_CODE=
  if [ "${SITE:-off}" = on ]; then # never open to everyone: signing up needs the code, which is made once and kept on the data disk
    [ -s "$ENGINE_DATA/team-code" ] || (umask 077; openssl rand -hex 6 > "$ENGINE_DATA/team-code")
    TEAM_CODE=$(cat "$ENGINE_DATA/team-code"); [ -n "$TEAM_CODE" ] || { echo "The team code is missing"; exit 1; }
    APP_URL= EVENTS_URL=
  fi
  export TEAM_CODE ENGINE_DOMAIN ENGINE_DATA DB_PASSWORD MEDIA_SECRET ENGINE_SECRET APP_URL APP_ORIGINS=${APP_ORIGINS:-} EVENTS_URL
}
site() { [[ "$1" =~ ^https://[a-z0-9.-]+$ ]] || { echo "Give the full address, such as https://your-app.base44.app"; exit 1; }; }

case "${1:-start}" in
start) ;;
update) fetch ;;
app)
  shift; [ $# -gt 0 ] || { echo "Give the app's address"; exit 1; }
  for a; do site "$a"; done
  APP_URL=$1; shift; APP_ORIGINS=$(IFS=,; echo "$*")
  SITE=off; save SITE off
  save APP_URL "$APP_URL"; save APP_ORIGINS "$APP_ORIGINS" ;;
site)
  case "${2:-}" in on | off) SITE=$2; save SITE "$2" ;; *) echo "Say on or off"; exit 1 ;; esac ;;
address)
  site "https://${2:-}"; ENGINE_DOMAIN=$2; save ENGINE_DOMAIN "$2" ;;
test) settings; exec docker compose -f "$DIR/compose.yml" exec -T engine node scripts/check-engine.mjs "https://$ENGINE_DOMAIN" ;;
logs) settings; exec docker compose -f "$DIR/compose.yml" logs --tail 100 -f engine ;;
backup)
  settings; install -d -m 700 "$ENGINE_DATA/backups"
  f=$ENGINE_DATA/backups/database-$(date -u +%Y%m%d-%H%M%S).dump
  dc exec -T db pg_dump -U reels --format=custom reels > "$f.part" && mv "$f.part" "$f"
  ls -1t "$ENGINE_DATA"/backups/*.dump | tail -n +8 | xargs -r rm --
  echo "Saved $f"; exit ;;
restore)
  settings; [ -s "${2:-}" ] || { echo "Give one of these files:"; ls -1 "$ENGINE_DATA"/backups/*.dump; exit 1; }
  dc stop engine
  dc exec -T db pg_restore -U reels -d reels --clean --if-exists --single-transaction < "$2" || { dc start engine; echo "Nothing was changed"; exit 1; }
  dc start engine; echo "Restored $2"; exit ;;
*) sed -n '3,12p' "$0"; exit 1 ;;
esac

settings
install -d -m 755 "$ENGINE_DATA/caddy"
install -d -o 1000 -g 1000 -m 700 "$ENGINE_DATA/files" "$ENGINE_DATA/files/models"
MODEL_DIR=$ENGINE_DATA/files/models/small.en bash "$CODE/scripts/get-speech-model.sh"
chown -R 1000:1000 "$ENGINE_DATA/files/models"
if [ "${1:-start}" = update ] || ! docker image inspect medical-reels >/dev/null 2>&1; then
  docker build -t medical-reels "$CODE"
  docker image prune -f >/dev/null
fi
dc up -d --remove-orphans
if [ -n "$TEAM_CODE" ]; then
  echo "The team website is starting at https://$ENGINE_DOMAIN. Signing up needs the team code in $ENGINE_DATA/team-code"
else
  echo "The engine is starting at https://$ENGINE_DOMAIN for the app at $APP_URL"
fi
