#!/usr/bin/env bash
# Publishes to the gh-pages branch, which GitHub Pages serves (source: "Deploy from a branch").
#
#   pages-branch.sh publish <dist-dir>
#       Replaces the site at the root of gh-pages with <dist-dir>, keeping pr-preview/.
#   pages-branch.sh add-preview <stage-dir> <token>
#       Copies <stage-dir>/pr-preview/<token> to gh-pages/pr-preview/<token>.
#   pages-branch.sh remove-preview <token>
#       Deletes gh-pages/pr-preview/<token>. Does nothing if it is already gone.
#
# Run from the root of a git checkout whose "origin" is the repository. Needs push access.
set -euo pipefail

action="${1:-}"
arg1="${2:-}"
arg2="${3:-}"
remote="$(git remote get-url origin)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# In CI, pass the workflow token as an HTTP header through the environment. This keeps
# it out of the remote URL and the command line. Locally, GITHUB_TOKEN is unset and git uses its own auth.
if [ -n "${GITHUB_TOKEN:-}" ]; then
  export GIT_CONFIG_COUNT=1
  export GIT_CONFIG_KEY_0="http.https://github.com/.extraheader"
  export GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GITHUB_TOKEN" | base64 | tr -d '\n')"
fi

if git ls-remote --exit-code --heads "$remote" gh-pages >/dev/null 2>&1; then
  git clone -q --depth 1 --branch gh-pages --single-branch "$remote" "$work"
else
  git init -q -b gh-pages "$work"
  git -C "$work" remote add origin "$remote"
fi
git -C "$work" config user.name "github-actions[bot]"
git -C "$work" config user.email "41898282+github-actions[bot]@users.noreply.github.com"

case "$action" in
  publish)
    dist="$arg1"
    test -f "$dist/index.html" || { echo "no index.html in $dist" >&2; exit 1; }
    rsync -a --delete --exclude='/.git/' --exclude='/pr-preview/' "$dist/" "$work/"
    touch "$work/.nojekyll"
    message="Publish site from ${GITHUB_SHA:-local}"
    ;;
  add-preview)
    stage="$arg1"
    token="$arg2"
    test -f "$stage/pr-preview/$token/index.html" || { echo "no preview at $stage/pr-preview/$token" >&2; exit 1; }
    mkdir -p "$work/pr-preview"
    rm -rf "$work/pr-preview/$token"
    cp -R "$stage/pr-preview/$token" "$work/pr-preview/$token"
    touch "$work/.nojekyll"
    message="Preview $token"
    ;;
  remove-preview)
    token="$arg1"
    rm -rf "$work/pr-preview/$token"
    message="Remove preview $token"
    ;;
  *)
    echo "usage: pages-branch.sh <publish|add-preview|remove-preview> ..." >&2
    exit 2
    ;;
esac

git -C "$work" add -A
if git -C "$work" diff --cached --quiet; then
  echo "gh-pages: no changes"
  exit 0
fi
git -C "$work" -c commit.gpgsign=false commit -q -m "$message"
git -C "$work" push -q origin HEAD:gh-pages
echo "gh-pages: pushed ($message)"
