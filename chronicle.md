# Chronicle

The cell's story: decisions, reviews and versions, with dates and who decided. A case study is written from this.

## 4 Dec 2026: the collector does not commit its data (estate.b)

The brief asked for one data file committed per run. pages.yml checks every commit since the last deploy for an agent's signature (signers.mjs), and a commit made with the Action's token carries none, so the next agent push would be refused and the site could not deploy. So the hourly workflow (estate-collect.yml) builds the last commit Pages deployed after its signer check, adds the fresh data, and deploys that: nothing unsigned is deployed and no bot commit lands on dev. History and cached failing steps live in the Actions cache; after every push deploy the workflow puts the last data back. The routes list (each failure to its keeper) is therefore /data/routes.json on the site, not a file in git. If Dinis wants the data in git, the way is a signed commit by an agent, not the token.

## 4 Dec 2026: what the collector can and cannot see (estate.b)

It uses this repository's own read-only token, so it sees only public repositories in SovereignWebsite, PrompTugal, SGit-AI and AgentiCCells; private ones are listed as a blind spot. The second owner's account in Site__Agent__Maestro is not read: it names a person, and that needs their consent first.
