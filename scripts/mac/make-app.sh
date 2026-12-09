#!/bin/bash
# Laver Finstate.app – et ikon, der starter Finstate ved dobbeltklik, uden terminal.  Kør på din Mac:
#
#   npm run mac:app                 # lægger appen i ~/Applications
#   npm run mac:app -- /Applications
#
# Appen er lille: den bruger Finstate-mappen her og Node på din Mac (ingen Electron). Opdatering: git pull og
# npm run build – appen bruger altid det nyeste. Flytter du projektmappen, så kør npm run mac:app igen.
set -euo pipefail

[ "$(uname)" = "Darwin" ] || { echo "Kør scriptet på en Mac."; exit 1; }
DIR="$(cd "$(dirname "$0")/../.." && pwd)"
DEST="${1:-$HOME/Applications}"
APP="$DEST/Finstate.app"
STATE="$HOME/Library/Application Support/Finstate"
LAUNCH="$DIR/scripts/mac/finstate-launch.sh"

NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "Node blev ikke fundet. Installér Node 22 (fx 'brew install node')."; exit 1; }
mkdir -p "$STATE" "$DEST"
# Appen startes fra Finder uden terminalens PATH – husk, hvor Node ligger.
echo "$NODE" >"$STATE/node-path"
chmod +x "$LAUNCH"

echo "Bygger Finstate …"
(cd "$DIR" && npm run build >/dev/null)

# En lille AppleScript-app, der bliver åben (ikon i Dock), og som stopper Finstate, når du vælger "Afslut".
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ESC="${LAUNCH//\\/\\\\}"; ESC="${ESC//\"/\\\"}"
cat >"$TMP/Finstate.applescript" <<EOF
property launcher : "$ESC"

on run
	try
		do shell script quoted form of launcher & " start"
	on error errMsg
		display dialog "Finstate kunne ikke starte." & return & return & errMsg buttons {"OK"} default button 1 with icon stop with title "Finstate"
		quit
	end try
end run

on reopen
	try
		do shell script quoted form of launcher & " open"
	on error errMsg
		display dialog errMsg buttons {"OK"} default button 1 with icon stop with title "Finstate"
	end try
end reopen

on quit
	try
		do shell script quoted form of launcher & " stop"
	end try
	continue quit
end quit
EOF

rm -rf "$APP"
osacompile -s -o "$APP" "$TMP/Finstate.applescript"

# Ikon: PNG → .icns med macOS' egne værktøjer.
SET="$TMP/Finstate.iconset"
mkdir -p "$SET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$DIR/scripts/mac/icon-1024.png" --out "$SET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$DIR/scripts/mac/icon-1024.png" --out "$SET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$SET" -o "$APP/Contents/Resources/applet.icns"
rm -f "$APP/Contents/Resources/Assets.car"   # nyere macOS: ellers vises standardikonet for scripts

PLIST="$APP/Contents/Info.plist"
plutil -replace CFBundleName -string "Finstate" "$PLIST"
plutil -replace CFBundleIdentifier -string "dk.finstate.launcher" "$PLIST"
plutil -replace CFBundleIconFile -string "applet" "$PLIST"
plutil -remove CFBundleIconName "$PLIST" 2>/dev/null || true

# Appen er ændret efter osacompile – signér den igen lokalt (ad hoc), så macOS vil åbne den.
codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || true
touch "$APP"

echo
echo "✓ $APP"
echo "  Dobbeltklik på Finstate i $DEST – eller træk ikonet til Dock."
echo "  Afslut via Dock (højreklik → Afslut). Log: ~/Library/Logs/Finstate.log"
