#!/bin/bash
# Double-click to set up the WebUntis MCP server on macOS.
cd "$(dirname "$0")" || exit 1
# Finder does not always load the shell PATH: add the usual Node.js places
for p in /opt/homebrew/bin /usr/local/bin; do [ -x "$p/node" ] && export PATH="$p:$PATH"; done
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Opening https://nodejs.org - install the LTS version, then double-click this file again."
  open https://nodejs.org
  read -n 1 -s -r -p "Press any key to close"
  exit 1
fi
node setup.js
echo
read -n 1 -s -r -p "Press any key to close"
