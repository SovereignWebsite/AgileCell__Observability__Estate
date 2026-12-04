#!/usr/bin/env bash
# Run every check the deploy runs (.github/workflows/pages.yml), here, before you push:
# signers, build, link previews (share-check), quality, HTML validity and accessibility (axe-core).
#   bash tools/check.sh          all checks
#   bash tools/check.sh --fast   skip accessibility (no browser)
# Every new page needs its 14 Open Graph and Twitter tags (copy the <head> of an existing page), or share-check fails.
# Seeded by SovereignWebsite__IaC. Uses the Playwright Chromium already in the container when there is one.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
wf=.github/workflows/pages.yml
grep -q "SWS_GATE: '1'" "$wf" && export SWS_GATE=1
grep -q "SWS_OWN_SITE: '1'" "$wf" && export SWS_OWN_SITE=1
step() { printf '\n== %s\n' "$1"; }
# Signers first: the same rule the deploy runs on every commit not yet on origin/dev (one Agent: trailer, the full
# agent id, signed by that agent's live key, with its Claude-Session). A refused commit cannot be cleared by a later
# one, and dev cannot be rewritten, so catch it here before it is pushed. Without a GitHub token a person's own
# GitHub-verified commit cannot be confirmed here; the deploy still checks it.
step signers
base=$(git rev-parse -q --verify '@{upstream}' 2>/dev/null || git rev-parse -q --verify origin/dev 2>/dev/null || true)
if [ -n "$base" ]; then env -u GH_TOKEN -u REPO SIGNERS_LOCAL=1 node .github/ci/signers.mjs "$(git merge-base "$base" HEAD)" HEAD
else echo "No origin/dev here: signers skipped (the deploy still checks every commit)."; fi
step size;             node .github/ci/size-check.mjs
step build;            node .github/ci/build.mjs
step "link previews";  node .github/ci/share-check.mjs _site
step quality;          node .github/ci/quality.mjs _site
step "html validity";  npx --yes html-validate@8.24.0 --config .github/ci/htmlvalidate.json "_site/**/*.html"
if [ "${1:-}" = --fast ]; then printf '\nAll checks passed except accessibility (skipped).\n'; exit 0; fi
step accessibility
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
pw=$(node -p 'require("path").dirname(require.resolve("playwright/package.json"))' 2>/dev/null || true)
(cd "$t" && npm init -y >/dev/null && npm install --no-save --no-audit --no-fund --loglevel=error @axe-core/playwright@4.10.1 $([ -n "$pw" ] || echo playwright@1.49.1))
if [ -n "$pw" ]; then rm -rf "$t/node_modules/playwright"; ln -s "$pw" "$t/node_modules/playwright"; fi
cp .github/ci/axe.mjs "$t/axe.mjs"; node "$t/axe.mjs" "$PWD/_site"
printf '\nAll checks passed. Safe to push.\n'
