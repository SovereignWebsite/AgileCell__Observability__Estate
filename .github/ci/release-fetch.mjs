// Download the files a release manifest names, checking each one's size and SHA-256 before anything is published.
// node .github/ci/release-fetch.mjs releases/<tag>.json <out-dir>. Each file comes from its https "url", or from an sgit
// vault ("vault": { id, path, read_key }) with sgit-ai 0.27.0: `sgit clone <id> <dir> --read-key <key>` (run by c.productions on
// 29 Nov 2026), which fetches the whole vault, so one clone per vault. Seeded by SovereignWebsite__IaC.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
const [manifestPath, out] = process.argv.slice(2);
const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
const fail = (msg) => { console.error(`FAILED: ${msg}`); process.exit(1); };
if (!m.title || !Array.isArray(m.files) || !m.files.length) fail(`${manifestPath} needs a title and at least one file`);
mkdirSync(out, { recursive: true });
for (const f of m.files) {
  const name = basename(f.name || '');
  if (!name || name !== f.name) fail(`file name "${f.name}" must be a plain file name`);
  const v = f.vault && f.vault.read_key ? f.vault : null;
  if (!v && !/^https:\/\//.test(f.url || '')) fail(`${name}: needs an https url, or a vault with id, path and read_key`);
  if (v && (!/^[A-Za-z0-9]+$/.test(v.id || '') || !/^[0-9a-f]{64}$/.test(v.read_key) || !v.path || v.path.split('/').includes('..'))) fail(`${name}: vault needs an id, a 64-hex read_key and a path inside the vault`);
  if (!/^[0-9a-f]{64}$/.test(f.sha256 || '')) fail(`${name}: sha256 must be 64 hex characters`);
  if (!Number.isInteger(f.size) || f.size <= 0) fail(`${name}: size must be the file's size in bytes`);
  let buf;
  if (v) {
    const dir = join('.sgit-vaults', v.id);
    if (!existsSync(dir)) execFileSync('sgit', ['clone', v.id, dir, '--read-key', v.read_key], { stdio: ['ignore', 'inherit', 'inherit'] });
    const p = join(dir, v.path);
    if (!existsSync(p)) fail(`${name}: ${v.path} is not in vault ${v.id}`);
    buf = readFileSync(p);
  } else {
    const r = await fetch(f.url);
    if (!r.ok) fail(`${name}: ${f.url} answered ${r.status}`);
    buf = Buffer.from(await r.arrayBuffer());
  }
  if (buf.length !== f.size) fail(`${name}: size ${buf.length}, manifest says ${f.size}`);
  const sha = createHash('sha256').update(buf).digest('hex');
  if (sha !== f.sha256) fail(`${name}: sha256 ${sha}, manifest says ${f.sha256}`);
  writeFileSync(join(out, name), buf);
  console.log(`OK ${name} (${buf.length} bytes, sha256 ${sha.slice(0, 12)}...)`);
}
