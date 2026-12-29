#!/bin/bash
# Opdatér Finstate på din Mac: hent den nyeste version, installér nye pakker, byg – og genstart Finstate, hvis den kørte.
#
#   Dobbeltklik på "Opdater Finstate" (ved siden af Finstate) – eller kør:  npm run mac:update
#
# Udskriver en kort opsummering (vises i en dialog af appen). Fejl går til stderr. Log: ~/Library/Logs/Finstate-update.log
set -u
source "$(dirname "$0")/common.sh"
LOG="$HOME/Library/Logs/Finstate-update.log"
LAUNCH="$DIR/scripts/mac/finstate-launch.sh"
run() { "$@" >>"$LOG" 2>&1; }
echo "=== $(date '+%F %T') Opdaterer Finstate i $DIR" >>"$LOG"

cd "$DIR" || fail "Finstate-mappen findes ikke længere: $DIR"
command -v git >/dev/null || fail "git blev ikke fundet. Installér Xcodes kommandolinjeværktøjer: xcode-select --install"
node="$(find_node)" || fail "Node blev ikke fundet. Installér Node 22 (fx 'brew install node')."
export PATH="$(dirname "$node"):$PATH"

# Egne ændringer i projektet må ikke gå tabt – så opdaterer vi ikke.
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  fail "Der er ændringer i projektet, som ikke er gemt i git, så jeg opdaterer ikke (de kunne gå tabt).
Se dem med 'git status' i $DIR."
fi

old="$(git rev-parse HEAD)"
branch="$(git rev-parse --abbrev-ref HEAD)"
run git pull --ff-only || fail "Kunne ikke hente den nyeste version (git pull på $branch). Er du på nettet? Se ~/Library/Logs/Finstate-update.log"
new="$(git rev-parse HEAD)"
changed="$(git diff --name-only "$old" "$new")"

if [ "$old" = "$new" ] && [ -f dist/index.html ]; then
  echo "Finstate er allerede den nyeste version.
$branch · $(git log -1 --format='%h – %s' | cut -c1-90)"
  exit 0
fi

# Nye eller ændrede pakker? Ellers springes den langsomme installation over.
if [ ! -d node_modules ] || grep -qx 'package-lock.json' <<<"$changed"; then
  run npm ci || fail "Pakkerne kunne ikke installeres (npm ci). Se ~/Library/Logs/Finstate-update.log"
fi
run npm run build || fail "Finstate kunne ikke bygges. Se ~/Library/Logs/Finstate-update.log"

# Genstart, så den nye version bruges.
was_running=no
if "$LAUNCH" status; then was_running=yes; "$LAUNCH" stop; sleep 0.5; fi

# Er selve Mac-appen ændret (ikon, opstart), så lav den igen – samme sted som sidst.
if grep -q '^scripts/mac/' <<<"$changed" && [ "$(uname)" = "Darwin" ]; then
  APPDIR="$(cat "$STATE/app-dir" 2>/dev/null || echo "$HOME/Applications")"
  FINSTATE_SKIP_BUILD=1 run bash "$DIR/scripts/mac/make-app.sh" "$APPDIR" || echo "(Mac-appen kunne ikke laves igen – kør 'npm run mac:app'.)" >&2
fi

# Kun serveren – vinduet låses op igen med Touch ID fra Dock.
[ "$was_running" = yes ] && "$LAUNCH" server >/dev/null

n="$(git rev-list --count "$old..$new")"
if [ "$n" = 0 ]; then
  echo "Finstate er bygget – du havde allerede den nyeste version.$( [ "$was_running" = yes ] && echo ' Finstate er genstartet.' )"
  exit 0
fi
echo "Finstate er opdateret ($n $( [ "$n" = 1 ] && echo ændring || echo ændringer )).$( [ "$was_running" = yes ] && echo ' Finstate er genstartet.' )

$(git log --format='• %s' "$old..$new" | head -6 | cut -c1-90)$( [ "$n" -gt 6 ] && echo "
• … og $((n - 6)) til" )"
