#!/usr/bin/env bash
# Commits whatever a run wrote to the data checkout given as $1, and pushes it.
set -euo pipefail
cd "$1"

git config user.name 'weibo-archive-bot'
git config user.email 'github-actions[bot]@users.noreply.github.com'
# The checkout is sparse; --sparse lets us add files outside of it.
git add --sparse --all days boards runs posts comments
if git diff --cached --quiet; then
  echo 'nothing to commit'
  exit 1
fi
git commit --quiet -m "记录于 $(TZ=Asia/Shanghai date '+%Y/%m/%d %H:%M')"

for attempt in 1 2 3 4 5; do
  git push --quiet && exit 0
  sleep $((attempt * 10))
  git pull --quiet --rebase || git rebase --abort || true
done
echo 'could not push' >&2
exit 1
