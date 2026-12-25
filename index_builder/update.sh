#!/usr/bin/env bash
# Brings the "index" branch of the data repository $1 (owner/name) up to date with
# its boards. The branch always holds a single commit and is overwritten. Needs
# TOKEN, which may write to that repository.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
url=${GIT_BASE:-https://github.com}/$1

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if ! git clone --quiet --depth 1 --branch index "$url" "$work/index"; then
  # Starting from nothing would leave the page with this year only.
  echo "::error::No index branch in $1. Copy it from the repository of the year before, see README.md."
  exit 1
fi
node "$here/build_index.mjs" "$work/index" "$url"

cd "$work/index"
git add --all
if git diff --cached --quiet; then
  echo 'Nothing new'
  exit 0
fi
export GIT_AUTHOR_NAME='weibo-archive-bot' GIT_AUTHOR_EMAIL='github-actions[bot]@users.noreply.github.com'
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL
# A commit without a parent. As it is made in a clone of the branch, only the
# changed files are sent.
commit=$(git commit-tree -m 'Update index' "$(git write-tree)")
if [ -n "${TOKEN:-}" ]; then url=${url/https:\/\//https://x-access-token:$TOKEN@}; fi
git push --quiet --force "$url" "$commit:refs/heads/index"
echo 'Index updated'
