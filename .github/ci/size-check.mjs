// No file over 2 MB in git (Dinis, 29 Nov 2026, relayed by c.maestro: above that needs a decision record with his
// sign-off, "almost a bug"). Final videos go on GitHub Releases; working media in a vault. An allowed exception is listed
// in decisions/large-files.json as { "path": "...", "record": "<link to the signed decision record>" }.
// node .github/ci/size-check.mjs   (checks every file git tracks). Seeded by SovereignWebsite__IaC.
import { execFileSync } from 'node:child_process';
import { statSync, existsSync, readFileSync } from 'node:fs';
const LIMIT = 2 * 1024 * 1024;
const allowed = new Set(existsSync('decisions/large-files.json') ? JSON.parse(readFileSync('decisions/large-files.json', 'utf8')).filter((x) => x.path && x.record).map((x) => x.path) : []);
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const big = files.filter((f) => existsSync(f) && statSync(f).size > LIMIT && !allowed.has(f));
if (big.length) { console.error(`FAILED: over 2 MB without a decision record: ${big.join(', ')}`); process.exit(1); }
console.log(`OK (${files.length} files, none over 2 MB without a record)`);
