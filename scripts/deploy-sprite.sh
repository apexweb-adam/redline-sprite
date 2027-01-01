#!/usr/bin/env bash
# Puts RedlineSprite on a Fly.io Sprite. Needs flyctl 0.5.34 or later, signed in.
#
#   ORG=personal BOX_INBOX_FOLDER=123 BOX_REVIEWED_FOLDER=456 scripts/deploy-sprite.sh
#   ORG=personal GITHUB_REPO=owner/repo GITHUB_INBOX_PATH=live-demo/inbox GITHUB_REVIEWED_PATH=live-demo/reviewed scripts/deploy-sprite.sh
#   ORG=personal scripts/deploy-sprite.sh --public
set -euo pipefail
cd "$(dirname "$0")/.."

public=0
for arg in "$@"; do
  case "$arg" in
    --public) public=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done
: "${ORG:?Set ORG to your Fly.io organization}"
name="${SPRITE_NAME:-redline}"
inbox="${BOX_INBOX_FOLDER:-}"
reviewed="${BOX_REVIEWED_FOLDER:-}"
gh_repo="${GITHUB_REPO:-}"
gh_inbox="${GITHUB_INBOX_PATH:-}"
gh_reviewed="${GITHUB_REVIEWED_PATH:-}"
gh_branch="${GITHUB_BRANCH:-main}"
home=/home/sprite/redline

for id in "$inbox" "$reviewed"; do
  [[ "$id" =~ ^[0-9]*$ ]] || { echo "Box folder IDs are digits only: $id" >&2; exit 2; }
done
if [[ -n "${BOX_ACCESS_TOKEN:-}" || -n "${GITHUB_TOKEN:-}" || -n "${GH_TOKEN:-}" ]]; then
  echo "A provider token is set in this shell. RedlineSprite never uses one. Unset it and try again." >&2
  exit 2
fi
FLY="${FLY_BIN:-fly}"
inside() { "$FLY" sprites exec -o "$ORG" -s "$name" "$@"; }

echo "1/6 Build"
npm ci --ignore-scripts --silent
npm run --silent build

echo "2/6 Sprite $name"
"$FLY" sprites info -o "$ORG" -s "$name" >/dev/null 2>&1 ||
  "$FLY" sprites create -o "$ORG" "$name" --label redline --skip-console
new_enough='const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)'
inside -- node -e "$new_enough" || inside -- mise use --global node@24
inside -- node -e "$new_enough"

echo "3/6 Copy the app"
tar czf - package.json dist server src |
  inside --stdin -- sh -c "rm -rf $home.new && mkdir -p $home.new && tar xzf - -C $home.new && rm -rf $home.old && { [ ! -d $home ] || mv $home $home.old; } && mv $home.new $home"

echo "4/6 Block outbound traffic"
"$FLY" sprites network-policy set -o "$ORG" -s "$name" --yes --file sprite/network-policy.json

echo "5/6 Start the service"
"$FLY" sprites config update -o "$ORG" -s "$name" --url-auth sprite
"$FLY" sprites services register -o "$ORG" -s "$name" http --port 8080 --protocol http --restart always \
  -e HOST=0.0.0.0 -e PORT=8080 -e DATA_DIR=/home/sprite/redline-data -e "REDLINE_PUBLIC=$public" \
  -e "BOX_INBOX_FOLDER=$inbox" -e "BOX_REVIEWED_FOLDER=$reviewed" \
  -e "GITHUB_REPO=$gh_repo" -e "GITHUB_INBOX_PATH=$gh_inbox" -e "GITHUB_REVIEWED_PATH=$gh_reviewed" -e "GITHUB_BRANCH=$gh_branch" \
  -- node "$home/server/main.ts"
if [[ $public = 1 ]]; then
  "$FLY" sprites config update -o "$ORG" -s "$name" --url-auth public
else
  "$FLY" sprites automations update -o "$ORG" -s "$name" inbox --cron '*/15 * * * *' >/dev/null 2>&1 ||
    "$FLY" sprites automations create -o "$ORG" -s "$name" inbox --cron '*/15 * * * *' --timezone UTC \
      --exec --after sleep_if_woken --timeout 10m -- \
      /bin/sh -c 'curl -sS --retry 10 --retry-connrefused -X POST -H "x-redline: 1" http://127.0.0.1:8080/api/tick'
fi

echo "6/6 Check, with the block in place"
ask='curl -sS --retry 10 --retry-connrefused -X'
inside -- sh -c "$ask GET -H 'x-redline: 1' http://127.0.0.1:8080/api/status; echo"
echo "Provider credentials found on the Sprite:"
inside -- sh -c "$ask POST -H 'x-redline: 1' http://127.0.0.1:8080/api/surface; echo"
if inside -- curl -sS -m 10 -o /dev/null https://example.com 2>/dev/null; then
  echo "The Sprite can still reach the internet. The network policy is not working." >&2
  exit 1
fi
echo "Outbound traffic is blocked."
"$FLY" sprites connectors find github -o "$ORG" -s "$name" --json || true
"$FLY" sprites url -o "$ORG" -s "$name"
