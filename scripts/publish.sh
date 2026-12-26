#!/usr/bin/env bash
# Runs every check, then publishes dist/ to the gh-pages branch, which GitHub Pages serves.
# To go back: git push --force-with-lease origin <earlier gh-pages commit>:gh-pages
set -euo pipefail
cd "$(dirname "$0")/.."

[[ -z "$(git status --porcelain)" ]] || { echo "Commit your changes first." >&2; exit 1; }
git fetch -q origin
source=$(git rev-parse HEAD)
[[ "$source" = "$(git rev-parse origin/main)" ]] || { echo "Push main first." >&2; exit 1; }
gitleaks dir . --no-banner --redact
# Only the history that is public. Local tools keep refs of their own that are never pushed.
gitleaks git . --no-banner --redact --log-opts=origin/main
npm run verify

touch dist/.nojekyll
export GIT_INDEX_FILE="$PWD/.git/publish-index"
rm -f "$GIT_INDEX_FILE"
git --work-tree=dist add --all --force .
tree=$(git write-tree)
rm -f "$GIT_INDEX_FILE"
unset GIT_INDEX_FILE
parent=$(git ls-remote origin refs/heads/gh-pages | cut -f1)
[[ -z "$parent" ]] || git fetch -q origin gh-pages
commit=$(git commit-tree "$tree" ${parent:+-p "$parent"} -m "Publish $source")
git push -q origin "$commit:refs/heads/gh-pages"
echo "Published ${source:0:7} as $commit${parent:+, before it $parent}"
