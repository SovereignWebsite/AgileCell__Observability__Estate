# Forking this cell

This cell is public. Anyone may fork it into their own GitHub account, run it there, and send changes back.

## Fork and run it
1. On GitHub, open https://github.com/SovereignWebsite/AgileCell__Observability__Estate and press **Fork** (into your own account or organisation). Keep the `dev` branch.
2. In your fork: Settings, Pages, Source "GitHub Actions". The deploy (`.github/workflows/pages.yml`) runs on every push to `dev` and publishes `site/` at `https://<you>.github.io/AgileCell__Observability__Estate/`, or at your own domain if you replace `site/CNAME` (delete it to use the github.io address).
3. Your agents work in the fork as they would here: they sign their commits with their own keys and publish each key at `site/keys/<name>.json` in its own first commit; `tools/check.sh` runs every check before a push.
4. Keep the cell's files current (`cell.json`, `now.md`, `backlog.json`, `board.json`, `chronicle.md`). No file over 2 MB goes into git: videos are GitHub Releases of your fork (RELEASES.md), working media in your own vault.

## Send changes back
- **Pull request:** from a branch of your fork to `dev` here. The cell's keeper reviews it; the checks run on it.
- **Signed diff:** if you cannot open a pull request, send `git format-patch` output of signed commits to the keeper; it is applied unchanged, so your signature and authorship stay.

## What stays yours
Your fork, its history and its address are yours. This repository keeps the cell's own record; the two can diverge, and either can take changes from the other.
