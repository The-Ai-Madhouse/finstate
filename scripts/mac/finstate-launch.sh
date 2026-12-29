#!/bin/bash
# Finstate.app (macOS) kalder dette script – ingen terminal vises.
#
#   finstate-launch.sh start   start Finstate i baggrunden (hvis den ikke allerede kører) og åbn vinduet
#   finstate-launch.sh open    åbn vinduet igen (klik på ikonet, mens appen kører)
#   finstate-launch.sh stop    stop Finstate (når du vælger "Afslut" i Dock)
#   finstate-launch.sh status  kører Finstate? (exit 0 = ja)
#   finstate-launch.sh server  start kun serveren (efter en opdatering) – vinduet låses op fra Dock
#   finstate-launch.sh unlock-url  (bruges af Finstate.app) start serveren om nødvendigt, godkend med Touch ID og udskriv
#                                  en engangsadresse, der låser appens vindue op
#
# Finstate kører kun på din egen computer (127.0.0.1). Data ligger krypteret i ~/Documents/Finstate – samme mappe som
# "npm start". Applås: Finstate åbnes kun efter Touch ID eller din Mac-adgangskode, og låses igen efter et kvarter uden
# aktivitet (se server/applock.ts). Slå den fra ved at lave filen ~/Library/Application Support/Finstate/no-lock
# – og et andet antal minutter kan skrives i filen lock-minutes samme sted.
# Fejl skrives til stderr, så appen kan vise dem i en dialog. Serverens log: ~/Library/Logs/Finstate.log
set -u

source "$(dirname "$0")/common.sh"
# Port: 5180 (ikke 5173, så "npm start" kan køre samtidig). En anden port kan skrives i filen "port" i $STATE.
PORT="${FINSTATE_PORT:-$(cat "$STATE/port" 2>/dev/null || echo 5180)}"
URL="http://127.0.0.1:$PORT"
LOG="$HOME/Library/Logs/Finstate.log"
PIDFILE="$STATE/server.pid"
TOKENFILE="$STATE/app-token"
LOCK=yes; [ -f "$STATE/no-lock" ] && LOCK=no

ping() { curl -sS -m 1 "$URL/api/app/ping" 2>/dev/null; }
# Svarer Finstate allerede på porten? (også en ældre version uden applås)
running() { [ "$(curl -s -o /dev/null -m 1 -w '%{http_code}' "$URL/api/app/ping" 2>/dev/null)" != "000" ]; }

# Åbn Finstate i sit eget vindue (som en app) i Chrome, Edge eller Brave – ellers i standardbrowseren.
open_ui() {
  local u="${1:-$URL}" b
  for b in "Google Chrome" "Microsoft Edge" "Brave Browser"; do
    if [ -d "/Applications/$b.app" ] || [ -d "$HOME/Applications/$b.app" ]; then
      open -na "$b" --args --app="$u" && return 0
    fi
  done
  open "$u"
}

cancelled() { echo "Annulleret" >&2; exit 1; }

# Touch ID (eller Mac-adgangskoden) – præcis som andre apps. Hjælperen bygges af make-app.sh.
authenticate() {
  local helper="$STATE/bin/Finstate" rc pw i
  if [ -x "$helper" ]; then
    "$helper"; rc=$?
    [ $rc -eq 0 ] && return 0
    [ $rc -eq 1 ] && cancelled
  fi
  # Uden hjælperen: Mac-adgangskoden i en dialog – macOS tjekker den selv (dscl), Finstate gemmer den ikke.
  for i in 1 2 3; do
    pw="$(osascript -e 'text returned of (display dialog "Skriv adgangskoden til din Mac for at låse Finstate op." default answer "" with hidden answer with title "Finstate" with icon caution buttons {"Annullér", "Lås op"} default button "Lås op" cancel button "Annullér")' 2>/dev/null)" || cancelled
    dscl . -authonly "$(id -un)" "$pw" >/dev/null 2>&1 && { pw=""; return 0; }
  done
  pw=""
  fail "Forkert adgangskode."
}

# Engangsadresse, der låser et vindue op: serveren giver en engangskode (kun til den, der kender appens hemmelige token).
grant_url() {
  local code
  code="$(openssl rand -hex 32)"
  curl -fsS -m 3 -X POST "$URL/api/app/grant" -H "X-Finstate-Launcher: $(cat "$TOKENFILE" 2>/dev/null)" \
    -H 'Content-Type: application/json' -d "{\"code\":\"$code\"}" >/dev/null 2>&1 \
    || fail "Finstate kunne ikke låses op. Afslut Finstate (cmd+Q) og åbn den igen."
  echo "$URL/api/app/unlock?code=$code"
}

# Lås et nyt vindue op og åbn det.
unlock_open() {
  local u
  u="$(grant_url)" || exit 1
  open_ui "$u"
}

# Til Finstate.app: start serveren om nødvendigt, godkend (Touch ID/adgangskode) og udskriv adressen, vinduet skal åbne.
unlock_url() {
  running || serve
  if [ "$LOCK" = no ]; then echo "$URL"; return 0; fi
  authenticate
  grant_url
}

# Klik på ikonet, mens Finstate kører: allerede låst op → vis vinduet; ellers Touch ID først.
show() {
  if [ "$LOCK" = no ] || ! ping | grep -q '"lock":true'; then open_ui; return 0; fi
  if ping | grep -q '"anyUnlocked":true'; then open_ui; return 0; fi
  authenticate
  unlock_open
}

# Start serveren i baggrunden (med applås, medmindre den er slået fra).
serve() {
  local node token
  node="$(find_node)" || fail "Node blev ikke fundet. Installér Node 22 (fx 'brew install node') og byg appen igen med 'npm run mac:app'."
  export PATH="$(dirname "$node"):$PATH"
  cd "$DIR" || fail "Finstate-mappen findes ikke længere: $DIR. Byg appen igen med 'npm run mac:app' fra den nye mappe."
  if [ ! -f "$DIR/dist/index.html" ]; then
    echo "$(date '+%F %T') Bygger Finstate …" >>"$LOG"
    npm run build >>"$LOG" 2>&1 || fail "Finstate kunne ikke bygges. Se ~/Library/Logs/Finstate.log"
  fi
  echo "$(date '+%F %T') Starter Finstate på $URL" >>"$LOG"
  # Ny hemmelig token hver gang serveren starter – kun din bruger kan læse filen.
  token="$(openssl rand -hex 32)"
  (umask 077; echo "$token" >"$TOKENFILE")
  # Kun lokalt: uden Finstate-login (FINSTATE_LOGIN=off gælder kun 127.0.0.1) – i stedet applåsen med Touch ID.
  FINSTATE_LOGIN=off HOST=127.0.0.1 PORT="$PORT" \
    FINSTATE_APP_LOCK="$( [ "$LOCK" = yes ] && echo 1 || echo 0 )" FINSTATE_APP_TOKEN="$token" \
    FINSTATE_LOCK_MINUTES="$(cat "$STATE/lock-minutes" 2>/dev/null || echo 15)" \
    nohup "$node" --experimental-strip-types --no-warnings server/main.ts >>"$LOG" 2>&1 </dev/null &
  echo $! >"$PIDFILE"
  for _ in $(seq 1 60); do
    running && return 0
    kill -0 "$(cat "$PIDFILE")" 2>/dev/null || break
    sleep 0.25
  done
  if tail -n 20 "$LOG" | grep -q EADDRINUSE; then
    fail "Port $PORT bruges allerede af et andet program. Skriv et andet portnummer (fx 5181) i filen:
~/Library/Application Support/Finstate/port"
  fi
  fail "Finstate startede ikke. Sidste linjer i loggen (~/Library/Logs/Finstate.log):
$(tail -n 8 "$LOG")"
}

start() {
  if running; then show; return 0; fi
  # Touch ID, før noget startes – annullerer du, starter Finstate slet ikke.
  [ "$LOCK" = yes ] && authenticate
  serve
  if [ "$LOCK" = yes ]; then unlock_open; else open_ui; fi
}

stop() {
  [ -f "$PIDFILE" ] || return 0
  local pid
  pid="$(cat "$PIDFILE")"
  # Stop kun, hvis det stadig er vores Finstate-server (pid'er genbruges).
  if ps -p "$pid" -o command= 2>/dev/null | grep -q "server/main.ts"; then kill "$pid" 2>/dev/null; fi
  rm -f "$PIDFILE"
}

case "${1:-start}" in
  start) start ;;
  open) if running; then show; else start; fi ;;
  server) running || serve ;;
  unlock-url) unlock_url ;;
  url) echo "$URL" ;;
  stop) stop ;;
  status) running ;;
  *) fail "Brug: $0 start|open|stop|status" ;;
esac
