#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 || -z "${1// }" ]]; then
  echo "Usage: ./scripts/commit-task.sh \"<type>: <summary>\"" >&2
  exit 1
fi

msg="$1"
repo_root="$(git rev-parse --show-toplevel)"
cd "${repo_root}"

if [[ -d "Tests" ]] && find Tests -name "*.swift" -print -quit | grep -q .; then
  swift test
fi

git add -A

if git diff --cached --quiet; then
  echo "No staged changes to commit."
  exit 0
fi

git commit -m "${msg}"
git log -1 --format="%h %an <%ae> %s"
