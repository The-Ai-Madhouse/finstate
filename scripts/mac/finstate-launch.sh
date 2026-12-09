#!/bin/bash
# Finstate.app (macOS) kalder dette script – ingen terminal vises.
#
#   finstate-launch.sh start   start Finstate i baggrunden (hvis den ikke allerede kører) og åbn vinduet
#   finstate-launch.sh open    åbn vinduet igen (klik på ikonet, mens appen kører)
#   finstate-launch.sh stop    stop Finstate (når du vælger "Afslut" i Dock)
#
# Finstate kører kun på din egen computer (127.0.0.1) uden login. Data ligger krypteret i ~/Documents/Finstate –
# samme mappe som "npm start" og som du kan vælge fra Raspberry Pi'en.
# Fejl skrives til stderr, så appen kan vise dem i en dialog. Serverens log: ~/Library/Logs/Finstate.log
set -u

DIR="$(cd "$(dirname "$0")/../.." && pwd)"
STATE="$HOME/Library/Application Support/Finstate"
# Port: 5180 (ikke 5173, så "npm start" kan køre samtidig). En anden port kan skrives i filen "port" i $STATE.
PORT="${FINSTATE_PORT:-$(cat "$STATE/port" 2>/dev/null || echo 5180)}"
URL="http://127.0.0.1:$PORT"
LOG="$HOME/Library/Logs/Finstate.log"
PIDFILE="$STATE/server.pid"
mkdir -p "$STATE" "$(dirname "$LOG")"

fail() { echo "$*" >&2; exit 1; }

# Programmer startet fra Finder har ikke terminalens PATH (Homebrew, nvm …) – find Node selv.
find_node() {
  local n
  if [ -f "$STATE/node-path" ]; then n="$(cat "$STATE/node-path")"; [ -x "$n" ] && { echo "$n"; return 0; }; fi
  for n in "$(command -v node 2>/dev/null)" /opt/homebrew/bin/node /usr/local/bin/node "$(/bin/zsh -lic 'command -v node' 2>/dev/null | tail -1)"; do
    [ -n "$n" ] && [ -x "$n" ] && { echo "$n"; return 0; }
  done
  return 1
}

# Svarer Finstate allerede på porten?
running() { curl -fsS -m 1 "$URL/api/auth/status" >/dev/null 2>&1; }

# Åbn Finstate i sit eget vindue (som en app) i Chrome, Edge eller Brave – ellers i standardbrowseren.
open_ui() {
  local b
  for b in "Google Chrome" "Microsoft Edge" "Brave Browser"; do
    if [ -d "/Applications/$b.app" ] || [ -d "$HOME/Applications/$b.app" ]; then
      open -na "$b" --args --app="$URL" && return 0
    fi
  done
  open "$URL"
}

start() {
  if running; then open_ui; return 0; fi
  local node
  node="$(find_node)" || fail "Node blev ikke fundet. Installér Node 22 (fx 'brew install node') og byg appen igen med 'npm run mac:app'."
  export PATH="$(dirname "$node"):$PATH"
  cd "$DIR" || fail "Finstate-mappen findes ikke længere: $DIR. Byg appen igen med 'npm run mac:app' fra den nye mappe."
  if [ ! -f "$DIR/dist/index.html" ]; then
    echo "$(date '+%F %T') Bygger Finstate …" >>"$LOG"
    npm run build >>"$LOG" 2>&1 || fail "Finstate kunne ikke bygges. Se ~/Library/Logs/Finstate.log"
  fi
  echo "$(date '+%F %T') Starter Finstate på $URL" >>"$LOG"
  # Kun lokalt: uden login (FINSTATE_LOGIN=off gælder kun 127.0.0.1) og data i mappen på denne computer.
  FINSTATE_LOGIN=off HOST=127.0.0.1 PORT="$PORT" FINSTATE_DATA= \
    nohup "$node" --experimental-strip-types --no-warnings server/main.ts >>"$LOG" 2>&1 </dev/null &
  echo $! >"$PIDFILE"
  for _ in $(seq 1 60); do
    running && { open_ui; return 0; }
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
  open) running && open_ui || start ;;
  stop) stop ;;
  *) fail "Brug: $0 start|open|stop" ;;
esac
