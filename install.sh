#!/bin/sh
# Installs Karouser on Linux or macOS.
#   curl -fsSL https://raw.githubusercontent.com/kenrsx/karouser/main/install.sh | sh
# or, inside a clone:  sh install.sh
set -eu

# Wrapped in a function so a half-downloaded script runs nothing.
main() {
  repo="https://github.com/kenrsx/karouser.git"
  dir="${KAROUSER_DIR:-$HOME/.karouser}"

  command -v node >/dev/null 2>&1 || fail "Node 24 or newer is needed: https://nodejs.org"
  command -v npm >/dev/null 2>&1 || fail "npm is needed; it comes with Node: https://nodejs.org"

  # Run from a clone: install that clone. Piped from the web: clone first.
  here="$(cd "$(dirname "$0")" 2>/dev/null && pwd || true)"
  if [ -f "$0" ] && [ -f "$here/scripts/install.mjs" ]; then
    dir="$here"
  else
    command -v git >/dev/null 2>&1 || fail "Git is needed: https://git-scm.com"
    if [ -d "$dir/.git" ]; then
      git -C "$dir" pull --ff-only
    else
      git clone --depth 1 "$repo" "$dir"
    fi
  fi

  node "$dir/scripts/install.mjs"
}

fail() {
  echo "$1" >&2
  exit 1
}

main
