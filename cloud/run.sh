#!/usr/bin/env bash
# One scheduled cloud run (Claude Code cloud scheduled task):
#   1. get the last state from the branch claude/webuntis-state (only keys + hashes, no school text)
#   2. run notify.js -> prints the report
#   3. save the new state back to that branch
# Every run starts from a fresh clone, so the state has to live in the repo.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

BRANCH="${WEBUNTIS_STATE_BRANCH:-claude/webuntis-state}"
STATE=".webuntis-state.json"
export WEBUNTIS_TZ="${WEBUNTIS_TZ:-Europe/Berlin}"

if [ ! -d node_modules/@modelcontextprotocol/sdk ]; then
  npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1 || npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1
fi

parent=""
if git fetch -q origin "$BRANCH" 2>/dev/null; then
  parent="$(git rev-parse -q --verify FETCH_HEAD)"
  git show "$parent:webuntis-state.json" > "$STATE" 2>/dev/null || rm -f "$STATE"
else
  rm -f "$STATE"   # first run: no branch yet -> baseline
fi

node notify.js --state "$STATE"
rc=$?
# 1 = settings problem, 2 = WebUntis not readable: state untouched, nothing to save.
# 3 = a webhook message failed: the state already keeps that part for a retry, so save it.
if [ $rc -eq 1 ] || [ $rc -eq 2 ]; then exit $rc; fi

blob="$(git hash-object -w "$STATE")"
tree="$(printf '100644 blob %s\twebuntis-state.json\n' "$blob" | git mktree)"
export GIT_AUTHOR_NAME="webuntis-notify" GIT_AUTHOR_EMAIL="webuntis-notify@users.noreply.github.com"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
commit="$(git commit-tree "$tree" ${parent:+-p "$parent"} -m "webuntis state $(date -u +%Y-%m-%dT%H:%MZ)")"
if git push -q origin "$commit:refs/heads/$BRANCH" 2>/dev/null; then
  echo "_State saved._"
else
  echo "**State NOT saved** (git push to $BRANCH failed) - the next run may report and send the same news again."
fi
exit $rc
