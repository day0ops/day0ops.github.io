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
# Each attempt re-fetches gh-pages and re-applies the change, so a push that loses a race
# with another run (non-fast-forward) is retried on top of the new history.
set -euo pipefail

action="${1:-}"
arg1="${2:-}"
arg2="${3:-}"
remote="$(git remote get-url origin)"

# In CI, pass the workflow token as an HTTP header through the environment. This keeps
# it out of the remote URL and the command line. Locally, GITHUB_TOKEN is unset and git uses its own auth.
if [ -n "${GITHUB_TOKEN:-}" ]; then
  export GIT_CONFIG_COUNT=1
  export GIT_CONFIG_KEY_0="http.https://github.com/.extraheader"
  export GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GITHUB_TOKEN" | base64 | tr -d '\n')"
fi

case "$action" in
  publish)
    test -f "$arg1/index.html" || { echo "no index.html in $arg1" >&2; exit 1; }
    ;;
  add-preview)
    test -f "$arg1/pr-preview/$arg2/index.html" || { echo "no preview at $arg1/pr-preview/$arg2" >&2; exit 1; }
    ;;
  remove-preview)
    ;;
  *)
    echo "usage: pages-branch.sh <publish|add-preview|remove-preview> ..." >&2
    exit 2
    ;;
esac

# One attempt: fetch the current gh-pages (or start one), apply the change, push.
# Returns 0 when done, non-zero when the push was rejected and a retry is worth trying.
attempt() {
  local work message
  work="$(mktemp -d)"
  # shellcheck disable=SC2064
  trap "rm -rf '$work'" RETURN

  # Start a new history only when git says the branch does not exist. Any other failure
  # (auth, network) must stop here: a new history would be rejected on every retry.
  local err
  err="$(mktemp)"
  if git clone -q --depth 1 --branch gh-pages --single-branch "$remote" "$work" 2>"$err"; then
    :
  elif grep -q "Remote branch gh-pages not found" "$err"; then
    git init -q -b gh-pages "$work" || return 1
    git -C "$work" remote add origin "$remote" || return 1
  else
    echo "gh-pages: clone failed: $(cat "$err")" >&2
    rm -f "$err"
    return 1
  fi
  rm -f "$err"
  git -C "$work" config user.name "github-actions[bot]"
  git -C "$work" config user.email "41898282+github-actions[bot]@users.noreply.github.com"

  case "$action" in
    publish)
      rsync -a --delete --exclude='/.git/' --exclude='/pr-preview/' "$arg1/" "$work/" || return 1
      touch "$work/.nojekyll"
      message="Publish site from ${GITHUB_SHA:-local}"
      ;;
    add-preview)
      mkdir -p "$work/pr-preview" || return 1
      rm -rf "$work/pr-preview/$arg2"
      cp -R "$arg1/pr-preview/$arg2" "$work/pr-preview/$arg2" || return 1
      touch "$work/.nojekyll"
      message="Preview $arg2"
      ;;
    remove-preview)
      rm -rf "$work/pr-preview/$arg1"
      message="Remove preview $arg1"
      ;;
  esac

  git -C "$work" add -A || return 1
  if git -C "$work" diff --cached --quiet; then
    echo "gh-pages: no changes"
    return 0
  fi
  git -C "$work" -c commit.gpgsign=false commit -q -m "$message" || return 1
  if git -C "$work" push -q origin HEAD:gh-pages; then
    echo "gh-pages: pushed ($message)"
    return 0
  fi
  echo "gh-pages: push rejected, will retry" >&2
  return 1
}

for try in 1 2 3; do
  if attempt; then
    exit 0
  fi
  sleep $((try * 3))
done
echo "gh-pages: push failed after 3 attempts" >&2
exit 1
