#!/bin/zsh -l
# Makes ClaudeTutor.app, which opens this folder's copy of the app.
# Usage: scripts/mac-app/build.sh [folder to put it in, ~/Applications by default]
set -e
here="${0:A:h}"
project="${here:h:h}"
app="${1:-$HOME/Applications}/ClaudeTutor.app"
command -v node >/dev/null || source ~/.nvm/nvm.sh

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir "$work/icon.iconset"
(cd "$project" && node -e '
  const sharp = require("sharp");
  const [svg, out] = process.argv.slice(1);
  const sizes = [16, 32, 128, 256, 512].flatMap((s) => [[s, `${s}x${s}`], [s * 2, `${s}x${s}@2x`]]);
  Promise.all(sizes.map(([px, name]) => sharp(svg, { density: 144 }).resize(px, px).png().toFile(`${out}/icon_${name}.png`)))
    .catch((e) => { console.error(e); process.exit(1); });
' "$here/icon.svg" "$work/icon.iconset")
iconutil -c icns "$work/icon.iconset" -o "$work/icon.icns"

PROJECT="$project" perl -pe 's/__PROJECT__/$ENV{PROJECT}/' "$here/main.applescript" > "$work/main.applescript"
osacompile -s -o "$work/ClaudeTutor.app" "$work/main.applescript"

contents="$work/ClaudeTutor.app/Contents"
cp "$work/icon.icns" "$contents/Resources/applet.icns"
rm -f "$contents/Resources/Assets.car"
plist="$contents/Info.plist"
plutil -remove CFBundleIconName "$plist" 2>/dev/null || true
plutil -replace CFBundleIdentifier -string "local.claudetutor.app" "$plist"
plutil -replace CFBundleName -string "ClaudeTutor" "$plist"
plutil -replace NSDocumentsFolderUsageDescription -string "ClaudeTutor's courses and files are kept in your Documents folder." "$plist"
codesign --force --deep --sign - "$work/ClaudeTutor.app"

mkdir -p "${app:h}"
rm -rf "$app"
mv "$work/ClaudeTutor.app" "$app"
echo "Made $app"
