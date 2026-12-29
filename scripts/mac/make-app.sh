#!/bin/bash
# Laver Finstate.app – et ikon, der starter Finstate ved dobbeltklik, uden terminal – og "Opdater Finstate.app",
# der henter den nyeste version og bygger den.  Kør på din Mac:
#
#   npm run mac:app                 # lægger appen i ~/Applications
#   npm run mac:app -- /Applications
#
# Appen er lille: den bruger Finstate-mappen her og Node på din Mac (ingen Electron). Opdatering: git pull og
# npm run build – appen bruger altid det nyeste (eller dobbeltklik på "Opdater Finstate").
# Flytter du projektmappen, så kør npm run mac:app igen.
set -euo pipefail

[ "$(uname)" = "Darwin" ] || { echo "Kør scriptet på en Mac."; exit 1; }
DIR="$(cd "$(dirname "$0")/../.." && pwd)"
DEST="${1:-$HOME/Applications}"
APP="$DEST/Finstate.app"
UPD="$DEST/Opdater Finstate.app"
STATE="$HOME/Library/Application Support/Finstate"
LAUNCH="$DIR/scripts/mac/finstate-launch.sh"
UPDATE="$DIR/scripts/mac/update.sh"

NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "Node blev ikke fundet. Installér Node 22 (fx 'brew install node')."; exit 1; }
mkdir -p "$STATE" "$DEST"
# Appen startes fra Finder uden terminalens PATH – husk, hvor Node ligger.
echo "$NODE" >"$STATE/node-path"
echo "$DEST" >"$STATE/app-dir"   # så "Opdater Finstate" kan lave appen igen samme sted
chmod +x "$LAUNCH" "$UPDATE"

if [ -z "${FINSTATE_SKIP_BUILD:-}" ]; then
  echo "Bygger Finstate …"
  (cd "$DIR" && npm run build >/dev/null)
fi

# En lille AppleScript-app, der bliver åben (ikon i Dock), og som stopper Finstate, når du vælger "Afslut".
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
q() { local s="${1//\\/\\\\}"; echo "${s//\"/\\\"}"; }   # til en AppleScript-streng
ESC="$(q "$LAUNCH")"
cat >"$TMP/Finstate.applescript" <<APPLESCRIPT
property launcher : "$ESC"

on run
	try
		do shell script quoted form of launcher & " start"
	on error errMsg
		if errMsg is not "Annulleret" then display dialog "Finstate kunne ikke starte." & return & return & errMsg buttons {"OK"} default button 1 with icon stop with title "Finstate"
		quit
	end try
end run

on reopen
	try
		do shell script quoted form of launcher & " open"
	on error errMsg
		if errMsg is not "Annulleret" then display dialog errMsg buttons {"OK"} default button 1 with icon stop with title "Finstate"
	end try
end reopen

on quit
	try
		do shell script quoted form of launcher & " stop"
	end try
	continue quit
end quit
APPLESCRIPT

UESC="$(q "$UPDATE")"
cat >"$TMP/Opdater.applescript" <<APPLESCRIPT
property updater : "$UESC"

on run
	display notification "Henter den nyeste version og bygger Finstate …" with title "Opdater Finstate"
	try
		set msg to do shell script quoted form of updater
		display dialog msg buttons {"OK"} default button 1 with icon note with title "Opdater Finstate"
	on error errMsg
		display dialog "Opdateringen lykkedes ikke." & return & return & errMsg buttons {"OK"} default button 1 with icon stop with title "Opdater Finstate"
	end try
end run
APPLESCRIPT

# Ikon, navn og id på en app, der er lavet med osacompile – og ad hoc-signatur, så macOS vil åbne den.
finish_app() { # app png navn id
  local app="$1" png="$2" set="$TMP/$4.iconset"
  mkdir -p "$set"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$png" --out "$set/icon_${s}x${s}.png" >/dev/null
    sips -z $((s * 2)) $((s * 2)) "$png" --out "$set/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$set" -o "$app/Contents/Resources/applet.icns"
  rm -f "$app/Contents/Resources/Assets.car"   # nyere macOS: ellers vises standardikonet for scripts
  local plist="$app/Contents/Info.plist"
  plutil -replace CFBundleName -string "$3" "$plist"
  plutil -replace CFBundleIdentifier -string "$4" "$plist"
  plutil -replace CFBundleIconFile -string "applet" "$plist"
  plutil -remove CFBundleIconName "$plist" 2>/dev/null || true
  codesign --force --deep --sign - "$app" >/dev/null 2>&1 || true
  touch "$app"
}

# Touch ID: et lille program, der spørger macOS (LocalAuthentication). Kræver Xcodes kommandolinjeværktøjer –
# uden dem spørger Finstate om Mac-adgangskoden i en dialog i stedet.
TOUCH="ikke bygget"
if command -v swiftc >/dev/null 2>&1; then
  mkdir -p "$STATE/bin"
  if swiftc -O -o "$STATE/bin/Finstate" "$DIR/scripts/mac/unlock.swift" >/dev/null 2>&1; then
    codesign --force --sign - "$STATE/bin/Finstate" >/dev/null 2>&1 || true
    TOUCH="klar"
  fi
fi

# Finstate.app som en rigtig Mac-app (Swift + WebKit): ejer selv sit vindue, så cmd+tab, klik i Dock og cmd+Q virker
# som i andre apps. Kræver Xcodes kommandolinjeværktøjer – uden dem laves den lille AppleScript-app (åbner Chrome) i stedet.
KIND="AppleScript (åbner et browservindue)"
build_native() { # app
  local app="$1" bin="$TMP/FinstateNative" set="$TMP/native.iconset" esc
  command -v swiftc >/dev/null 2>&1 || return 1
  swiftc -O -o "$bin" "$DIR/scripts/mac/FinstateApp.swift" >"$TMP/swiftc.log" 2>&1 || { cp "$TMP/swiftc.log" "$STATE/swiftc.log"; return 1; }
  mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$set"
  cp "$bin" "$app/Contents/MacOS/Finstate"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$DIR/scripts/mac/icon-1024.png" --out "$set/icon_${s}x${s}.png" >/dev/null
    sips -z $((s * 2)) $((s * 2)) "$DIR/scripts/mac/icon-1024.png" --out "$set/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$set" -o "$app/Contents/Resources/AppIcon.icns"
  esc="$(printf '%s' "$LAUNCH" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g')"
  cat >"$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Finstate</string>
  <key>CFBundleDisplayName</key><string>Finstate</string>
  <key>CFBundleIdentifier</key><string>dk.finstate.app</string>
  <key>CFBundleExecutable</key><string>Finstate</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleDevelopmentRegion</key><string>da</string>
  <key>LSMinimumSystemVersion</key><string>11.3</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.finance</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>FinstateLauncher</key><string>$esc</string>
</dict>
</plist>
PLIST
  codesign --force --deep --sign - "$app" >/dev/null 2>&1 || true
  touch "$app"
}

rm -rf "$APP" "$UPD"
if [ -z "${FINSTATE_APPLESCRIPT:-}" ] && build_native "$APP"; then
  KIND="rigtig Mac-app (eget vindue)"
else
  rm -rf "$APP"
  osacompile -s -o "$APP" "$TMP/Finstate.applescript"     # -s: bliver åben (ikon i Dock), stopper Finstate ved "Afslut"
  finish_app "$APP" "$DIR/scripts/mac/icon-1024.png" "Finstate" "dk.finstate.launcher"
fi
osacompile -o "$UPD" "$TMP/Opdater.applescript"
finish_app "$UPD" "$DIR/scripts/mac/icon-update-1024.png" "Opdater Finstate" "dk.finstate.updater"

echo
echo "✓ $APP"
echo "✓ $UPD"
echo "  Dobbeltklik på Finstate i $DEST – eller træk ikonet til Dock."
echo "  Finstate.app: $KIND."
if [ "$KIND" = "rigtig Mac-app (eget vindue)" ]; then
  echo "  cmd+tab og klik i Dock viser vinduet; cmd+Q afslutter Finstate helt (også serveren). Log: ~/Library/Logs/Finstate.log"
else
  echo "  Afslut via Dock (højreklik → Afslut). Log: ~/Library/Logs/Finstate.log"
  command -v swiftc >/dev/null 2>&1 \
    && echo "  (Den rigtige Mac-app kunne ikke bygges – se ~/Library/Application Support/Finstate/swiftc.log)" \
    || echo "  Vil du have Finstate som en rigtig Mac-app (cmd+tab, Dock, cmd+Q): kør 'xcode-select --install' og derefter 'npm run mac:app' igen."
fi
echo "  Ny version: dobbeltklik på \"Opdater Finstate\" (henter, bygger og genstarter)."
if [ "$TOUCH" = klar ]; then
  echo "  🔒 Finstate åbnes med Touch ID (eller din Mac-adgangskode) og låses efter 15 min. uden aktivitet."
else
  echo "  🔒 Finstate åbnes med din Mac-adgangskode. Vil du bruge Touch ID: kør 'xcode-select --install' og derefter 'npm run mac:app' igen."
fi
