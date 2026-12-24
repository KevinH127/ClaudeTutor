#!/bin/zsh -l
# Double-click to start ClaudeTutor. Closing this window stops it.
cd "${0:A:h}" || exit 1

fail() {
  echo "\n$1"
  read -k 1 "?Press any key to close."
  exit 1
}

# Node installed with nvm isn't always on the path here.
command -v node >/dev/null || { [[ -s ~/.nvm/nvm.sh ]] && source ~/.nvm/nvm.sh; }
command -v node >/dev/null || fail "Node.js isn't installed. Get it from https://nodejs.org, then try again."
port=$(node -p 'JSON.parse(require("fs").readFileSync("settings.json", "utf8")).port') || fail "settings.json has a problem."
url="http://127.0.0.1:$port"

if curl -sf "$url/api/status" >/dev/null; then
  open "$url"
  exit
fi

if [[ ! -d node_modules || package-lock.json -nt node_modules/.package-lock.json ]]; then
  npm install || fail "Installing didn't work. Check your internet connection and try again."
fi
if [[ ! -f dist/index.html || -n $(find web shared index.html -newer dist/index.html -type f 2>/dev/null | head -1) ]]; then
  npm run build || fail "Building the app didn't work."
fi

(
  for _ in {1..60}; do
    curl -sf "$url/api/status" >/dev/null && open "$url" && break
    sleep 0.5
  done
) &
npm start || fail "ClaudeTutor stopped because of the problem above."
