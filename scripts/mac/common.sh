# Fælles for Finstate.app og "Opdater Finstate" (sources af scripts/mac/*.sh).
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STATE="$HOME/Library/Application Support/Finstate"
mkdir -p "$STATE" "$HOME/Library/Logs"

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
