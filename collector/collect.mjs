// The Estate collector: one picture of every repository in the team's GitHub organisations, written as public data.
// Run hourly by .github/workflows/estate-collect.yml with the Action's own GITHUB_TOKEN (read only).
//   node collector/collect.mjs <out-dir> [state-dir]
// Writes <out-dir>/status.json, <out-dir>/history.json and <out-dir>/routes.json, and <state-dir>/state.json (the
// cache between runs: failing-step details by run id, keepers and addresses, so most runs spend few API calls).
// Only public facts: names, times, run links, step names and the first error line GitHub shows for a failed job.
// No token is ever written; the token is only sent to api.github.com.
// Written by estate.b@SovereignWebsite.dinis, 4 Dec 2026, from conductor.b's brief 2026-12-04__estate-dashboard.md.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = process.argv[2] || 'site/data';
const STATE_DIR = process.argv[3] || '.estate-state';
const config = JSON.parse(readFileSync(join(here, 'config.json'), 'utf8'));
const TOKEN = process.env.GH_TOKEN || '';
const SELF = process.env.GITHUB_REPOSITORY || config.self;
const RUN_URL = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${SELF}/actions/runs/${process.env.GITHUB_RUN_ID}` : '';
const BUDGET = Number(process.env.ESTATE_API_BUDGET || config.api_budget || 700);
const ONLY = process.env.ESTATE_ONLY ? process.env.ESTATE_ONLY.split(',') : null; // for a local test: owner/repo,...
const started = Date.now();
const now = new Date();
const iso = (d) => (d ? new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z') : null);
const hoursSince = (d) => (d ? (now - new Date(d)) / 3600e3 : null);
const limits = [];

// ---- state between runs
mkdirSync(STATE_DIR, { recursive: true });
const statePath = join(STATE_DIR, 'state.json');
let state = { failures: {}, repo_info: {}, deploys: {} };
try { state = { ...state, ...JSON.parse(readFileSync(statePath, 'utf8')) }; } catch {}

// ---- GitHub API, counted
let calls = 0, rate = { remaining: null, reset: null };
async function gh(path, { allow404 = false } = {}) {
  if (calls >= BUDGET) { const e = new Error('budget'); e.budget = true; throw e; }
  calls++;
  if (process.env.ESTATE_GH_CLI) { // a local test through the gh CLI (its own credentials); never used in the Action
    const { execFileSync } = await import('node:child_process');
    try { return { body: JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })), link: '' }; }
    catch (e) { if (allow404) return null; throw new Error(`gh api failed for ${path.split('?')[0]}`); }
  }
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`https://api.github.com/${path}`, {
        headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'estate-collector', ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) },
        signal: AbortSignal.timeout(20000),
      });
      rate = { remaining: Number(r.headers.get('x-ratelimit-remaining')), reset: Number(r.headers.get('x-ratelimit-reset')) };
      if (r.status === 404 && allow404) return null;
      if (r.status === 403 || r.status === 429) { if (rate.remaining === 0) { const e = new Error('rate limited'); e.budget = true; throw e; } }
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${path.split('?')[0]}`);
      return { body: await r.json(), link: r.headers.get('link') || '' };
    } catch (e) { if (e.budget) throw e; last = e; await new Promise((s) => setTimeout(s, 800 * (i + 1))); }
  }
  throw last;
}
// raw.githubusercontent.com: public files, not counted against the API budget.
async function raw(full, branch, path) {
  try {
    const r = await fetch(`https://raw.githubusercontent.com/${full}/${branch}/${path}`, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'estate-collector' } });
    return r.ok ? await r.text() : null;
  } catch { return null; }
}
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}
const clean = (s, n = 240) => (s == null ? null : String(s).replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').replace(/—/g, '-').trim().slice(0, n));
const AGENT_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*(?:@[a-z0-9.-]+)?$/i;
const asAgent = (v) => (typeof v === 'string' && AGENT_ID.test(v.trim()) && /[.@-]/.test(v) ? v.trim() : null);

// ---- 1. every repository in each organisation
const repos = [];
for (const org of config.orgs) {
  if (ONLY) { for (const f of ONLY.filter((x) => x.startsWith(org + '/'))) { const r = await gh(`repos/${f}`).catch(() => null); if (r) repos.push(r.body); } continue; }
  try {
    for (let page = 1; page < 20; page++) {
      const r = await gh(`orgs/${org}/repos?per_page=100&page=${page}&sort=pushed`);
      repos.push(...r.body);
      if (r.body.length < 100) break;
    }
  } catch (e) { limits.push(`${org}: could not list repositories (${clean(e.message, 80)})`); }
}
// This cell first: it observes itself before anything else.
repos.sort((a, b) => (b.full_name === SELF) - (a.full_name === SELF) || new Date(b.pushed_at) - new Date(a.pushed_at));

// ---- 2. per repository: runs, failing step, deploy, address, keeper, now.md
const PAGES = /^(pages|pages build and deployment|deploy|deploy site|github pages)$/i;
function streaks(runs) {
  // Group by workflow; newest first. For each: the latest completed run and, when it failed, since when.
  const by = new Map();
  for (const r of runs) { if (!by.has(r.workflow_id)) by.set(r.workflow_id, []); by.get(r.workflow_id).push(r); }
  const out = [];
  for (const [, list] of by) {
    list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const done = list.filter((r) => r.status === 'completed' && !['cancelled', 'skipped', 'neutral'].includes(r.conclusion));
    const last = done[0]; const running = list.find((r) => r.status !== 'completed');
    if (!last) { if (running) out.push({ name: running.name, path: running.path, conclusion: 'running', at: iso(running.created_at), url: running.html_url }); continue; }
    const w = { name: last.name, path: last.path, conclusion: last.conclusion, at: iso(last.updated_at || last.created_at), url: last.html_url, branch: last.head_branch, event: last.event, run_id: last.id };
    if (last.conclusion !== 'success') {
      let k = 0; while (k < done.length && done[k].conclusion !== 'success') k++;
      const first = done[k - 1];
      w.failing_since = iso(first.created_at); w.failing_runs = k; w.since_is_lower_bound = k === done.length && done.length >= 10;
      w.last_success = done[k] ? iso(done[k].created_at) : null;
    }
    if (running) w.running = true;
    out.push(w);
  }
  return out.sort((a, b) => (a.conclusion === 'success') - (b.conclusion === 'success') || a.name.localeCompare(b.name));
}
async function failingStep(full, w) {
  const key = `${full}#${w.run_id}`;
  if (state.failures[key]?.v === 2) return state.failures[key];
  const jobs = await gh(`repos/${full}/actions/runs/${w.run_id}/jobs?filter=latest&per_page=50`);
  const job = jobs.body.jobs.find((j) => j.conclusion === 'failure') || jobs.body.jobs.find((j) => j.conclusion && j.conclusion !== 'success' && j.conclusion !== 'skipped');
  const info = { job: clean(job?.name, 80), step: clean(job?.steps?.find((s) => s.conclusion === 'failure')?.name, 120), error: null };
  if (job) {
    const ann = await gh(`repos/${full}/check-runs/${job.id}/annotations?per_page=20`, { allow404: true }).catch(() => null);
    const list = (ann?.body || []).filter((a) => a.annotation_level === 'failure' || a.annotation_level === 'warning');
    const best = list.find((a) => a.annotation_level === 'failure' && !/^Process completed with exit code/.test(a.message)) || list.find((a) => a.annotation_level === 'failure') || list[0];
    info.error = clean(best?.message?.split('\n').find((l) => l.trim()), 240);
    // Dead external links the link check names ("<url> answers 404"), from every failure annotation, at most 200.
    const dead = new Set();
    for (const a of list) for (const m of (a.message || '').matchAll(/(https?:\/\/[^\s"'<>)]+) answers (404|410)/g)) if (dead.size < 200) dead.add(m[1].replace(/[.,;:]+$/, ''));
    if (dead.size) info.dead_links = [...dead];
  }
  state.failures[key] = { ...info, v: 2, seen: iso(now) };
  return info;
}
function newestDate(text) {
  if (!text) return null;
  const ds = [];
  for (const m of text.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d))?/g)) ds.push(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)));
  const mon = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  for (const m of text.matchAll(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (20\d\d)\b/gi)) ds.push(Date.UTC(+m[3], mon[m[2].toLowerCase().slice(0, 3)], +m[1]));
  const ok = ds.filter((d) => d <= now.getTime() + 864e5);
  return ok.length ? iso(Math.max(...ok)) : null;
}
async function repoInfo(r) {
  // Keeper, address and now.md: read from the repository's files, refreshed every few hours (raw reads, no API calls).
  const full = r.full_name; const old = state.repo_info[full];
  if (old && hoursSince(old.read_at) < config.refresh_files_hours && old.pushed_at === r.pushed_at) return old;
  const b = r.default_branch;
  const [cellT, agentT, nowT, cname1, cname2] = await Promise.all([raw(full, b, 'cell.json'), raw(full, b, 'agent.json'), raw(full, b, 'now.md'), raw(full, b, 'site/CNAME'), raw(full, b, 'CNAME')]);
  const j = (t) => { try { return JSON.parse(t); } catch { return null; } };
  const cell = j(cellT), agent = j(agentT);
  const keeper = asAgent(cell?.lead) || asAgent(agent?.keeper) || asAgent(agent?.lead) || asAgent(agent?.agent) || asAgent(agent?.name) || asAgent(agent?.signs_as) || null;
  const keeperFrom = keeper ? (asAgent(cell?.lead) ? 'cell.json' : 'agent.json') : null;
  const cname = clean((cname1 || cname2 || '').split('\n')[0], 120);
  const info = { read_at: iso(now), pushed_at: r.pushed_at, keeper, keeper_from: keeperFrom, has_now_md: nowT != null, now_md_latest: newestDate(nowT), cname: cname && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(cname) ? cname : null, is_cell: !!cell };
  state.repo_info[full] = info;
  return info;
}
async function probe(url) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(12000), headers: { 'user-agent': 'estate-collector (status probe)' } });
    return { status: r.status, ok: r.ok, ms: Date.now() - t0 };
  } catch (e) {
    const code = e?.cause?.code || e?.name || 'error';
    return { status: null, ok: false, error: clean(code, 60), tls: /CERT|TLS|SSL|ALTNAME/i.test(code), ms: Date.now() - t0 };
  }
}

let budgetHit = false;
const rows = await pool(repos, 6, async (r) => {
  const full = r.full_name; const org = r.owner.login;
  const row = { org, name: r.name, full, archived: r.archived, fork: r.fork, private: r.private, pushed_at: iso(r.pushed_at), url: r.html_url, default_branch: r.default_branch };
  try {
    const info = await repoInfo(r);
    row.keeper = info.keeper; row.keeper_from = info.keeper_from; row.is_cell = info.is_cell;
    row.now_md = info.has_now_md ? { latest: info.now_md_latest } : null;
    const home = r.homepage && /^https:\/\//.test(r.homepage) ? r.homepage.trim() : info.cname ? `https://${info.cname}/` : null;
    row.address = home;
  } catch {}
  if (r.archived) { row.workflows = []; return row; }
  try {
    const runs = await gh(`repos/${full}/actions/runs?per_page=${config.runs_per_repo}&exclude_pull_requests=true`);
    const list = runs.body.workflow_runs || [];
    row.workflows = streaks(list);
    row.failed_runs_24h = list.filter((x) => x.conclusion === 'failure' && hoursSince(x.created_at) <= 24).length;
    row.runs_24h = list.filter((x) => hoursSince(x.created_at) <= 24).length;
    for (const w of row.workflows) if (w.conclusion === 'failure' || w.conclusion === 'timed_out' || w.conclusion === 'startup_failure') Object.assign(w, await failingStep(full, w).catch((e) => { if (e.budget) throw e; return {}; }));
    // Last deploy: the newest successful Pages run seen; else the newest github-pages deployment (cached a few hours).
    const pagesOk = list.filter((x) => PAGES.test(x.name || '') && x.conclusion === 'success').sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
    const hasPages = r.has_pages || list.some((x) => PAGES.test(x.name || ''));
    if (pagesOk) row.deploy = { at: iso(pagesOk.updated_at), url: pagesOk.html_url, from: 'pages run' };
    else if (hasPages) {
      const c = state.deploys[full];
      if (c && hoursSince(c.read_at) < config.refresh_files_hours) row.deploy = c.deploy;
      else {
        const d = await gh(`repos/${full}/deployments?environment=github-pages&per_page=1`, { allow404: true }).catch((e) => { if (e.budget) throw e; return null; });
        const dep = d?.body?.[0];
        row.deploy = dep ? { at: iso(dep.created_at), from: 'github-pages deployment' } : { at: null, from: 'none found' };
        state.deploys[full] = { read_at: iso(now), deploy: row.deploy };
      }
    }
    row.has_pages = hasPages;
  } catch (e) {
    if (e.budget) { budgetHit = true; row.skipped = 'API budget for this run used up'; }
    else row.error = clean(e.message, 120);
  }
  return row;
});
if (budgetHit) limits.push(`The API budget for one run (${BUDGET} calls) was used up: ${rows.filter((x) => x.skipped).length} repositories were not read this hour. They are read first next hour.`);

// HTTPS probes, in parallel (no API calls).
await pool(rows.filter((x) => x.address && !x.archived), 12, async (x) => { x.https = await probe(x.address); });

// ---- 3. the maestros' feeds: accounts, wakes, sessions, stop runbooks
async function feed(u) {
  try { const r = await fetch(u, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'estate-collector' } }); return r.ok ? await r.text() : null; } catch { return null; }
}
const tsIn = (o) => { const out = []; const walk = (v, k) => { if (v && typeof v === 'object') { for (const [kk, vv] of Object.entries(v)) walk(vv, kk); } else if (typeof v === 'string' && /^(updated|as_of|at|since|last_run|generated)$/i.test(k || '') && /^20\d\d-\d\d-\d\dT\d\d:\d\d/.test(v)) out.push(new Date(v.length === 16 ? v + ':00Z' : v).getTime()); }; walk(o); return out.filter((x) => !isNaN(x) && x <= now.getTime() + 36e5); };
const accounts = [];
for (const a of config.accounts) {
  const acc = { account: a.account, maestro: a.maestro, files: {}, wakes: [], running: [], sessions_total: null, sessions_without_repository: null, stop_runbook: a.stop_runbook || null, notes: [] };
  const times = [];
  for (const [kind, url] of Object.entries(a.feeds || {})) {
    const t = await feed(url);
    acc.files[kind] = { url, found: t != null };
    if (t == null) continue;
    if (url.endsWith('.txt')) {
      const c = { ok: 0, warn: 0, fail: 0 }; for (const l of t.split('\n')) { const w = l.split(/\s+/)[0]; if (w in c) c[w]++; }
      acc.checks = c; continue;
    }
    if (url.endsWith('.jsonl')) { for (const l of t.split('\n')) { try { times.push(...tsIn(JSON.parse(l))); } catch {} } continue; }
    if (url.endsWith('.md')) { const d = newestDate(t); if (d) times.push(new Date(d).getTime()); if (kind === 'stop') acc.stop_wakes = [...new Set(t.match(/trig_[A-Za-z0-9]+/g) || [])]; continue; }
    let j; try { j = JSON.parse(t); } catch { acc.notes.push(`${kind}: not valid JSON`); continue; }
    times.push(...tsIn(j));
    if (kind === 'report' && j.next_by) { acc.report_next_by = j.next_by; if (new Date(j.next_by.length === 16 ? j.next_by + ':00Z' : j.next_by) < now) acc.notes.push(`report overdue: next due by ${j.next_by}`); }
    if (kind === 'report' && typeof j.running === 'string') acc.running_text = clean(j.running, 300);
    if (kind === 'report' && typeof j.scheduled_tasks_enabled === 'number') acc.wakes_enabled = j.scheduled_tasks_enabled;
    if (kind === 'agent' || kind === 'status') {
      const w = j.wake; if (w && typeof w === 'object' && w.trigger) acc.wakes.push({ trigger: w.trigger, cron: w.cron, enabled: w.enabled, agent: a.maestro, last_run: w.last_run || null });
      if (typeof j.wakes === 'string') acc.wakes_text = clean(j.wakes, 200); else if (typeof j.wake === 'string') acc.wakes_text = clean(j.wake, 200);
    }
    if (kind === 'sessions' && Array.isArray(j.sessions)) {
      acc.sessions_total = j.sessions.length;
      const withRepoField = j.sessions.some((s) => 'repositories' in s || 'repository' in s);
      if (withRepoField) {
        const live = j.sessions.filter((s) => !/archived|ended|stopped/i.test(s.status || ''));
        acc.running = live.filter((s) => /running|working/i.test(s.status || '')).map((s) => ({ agent: clean(s.agent || s.title || s.name, 80), id: s.id || null }));
        acc.sessions_without_repository = live.filter((s) => !(s.repositories || s.repository) || (Array.isArray(s.repositories) && !s.repositories.length)).map((s) => clean(s.agent || s.title || s.name, 80));
      } else acc.notes.push('sessions.json does not say which repository each session works in');
      if (Array.isArray(j.scheduled_tasks)) acc.wakes.push(...j.scheduled_tasks.map((s) => ({ trigger: s.id || s.trigger || null, cron: s.cron || s.cron_expression || null, enabled: s.enabled ?? null, agent: clean(s.name || s.agent, 80) })));
    }
  }
  acc.updated = times.length ? iso(Math.max(...times)) : null;
  acc.silent_hours = acc.updated ? Math.round(hoursSince(acc.updated)) : null;
  accounts.push(acc);
}

// ---- 4. red list, counts, blind spots, routes
const failing = (w) => ['failure', 'timed_out', 'startup_failure'].includes(w.conclusion);
const red = [];
for (const x of rows) for (const w of x.workflows || []) if (failing(w)) red.push({ org: x.org, repo: x.name, full: x.full, workflow: w.name, failing_since: w.failing_since, since_is_lower_bound: !!w.since_is_lower_bound, failing_runs: w.failing_runs, last_run: w.at, url: w.url, job: w.job || null, step: w.step || null, error: w.error || null, keeper: x.keeper || null, self: x.full === SELF });
// Broken by another repository: dead links that point at one of our own sites or repositories. Each is matched to
// the repository that serves the address (or named in a github.com link); a name not among the organisations'
// repositories is reported as renamed or deleted. The likely cause is that repository's last change before the
// failure started: its commits up to then are linked. Dead-link sightings are kept in the state, so a link that
// answered before and fails now is dated from the first hour it was seen dead.
const byHost = new Map();
for (const x of rows) for (const a of [x.address]) { try { if (a) byHost.set(new URL(a).host.toLowerCase(), x); } catch {} }
const byName = new Map(rows.map((x) => [x.full.toLowerCase(), x]));
const ourOrgs = new Set(config.orgs.map((o) => o.toLowerCase()));
state.dead_seen = state.dead_seen || {};
function targetOf(u) {
  let url; try { url = new URL(u); } catch { return null; }
  const host = url.host.toLowerCase(); const parts = url.pathname.split('/').filter(Boolean);
  if (['github.com', 'raw.githubusercontent.com'].includes(host) && parts.length >= 2 && ourOrgs.has(parts[0].toLowerCase())) {
    const full = `${parts[0]}/${parts[1]}`; const repo = byName.get(full.toLowerCase());
    return repo ? { target: full, repo } : { target: full, missing: 'not among the organisations\' repositories: renamed, deleted or private' };
  }
  if (host.endsWith('.github.io') && ourOrgs.has(host.split('.')[0]) && parts[0]) { const repo = byName.get(`${host.split('.')[0]}/${parts[0]}`.toLowerCase()); return repo ? { target: host + '/' + parts[0], repo } : null; }
  const repo = byHost.get(host); return repo ? { target: host, repo } : null;
}
for (const r of red) {
  const w = rows.find((x) => x.full === r.full)?.workflows?.find((y) => y.name === r.workflow);
  const dead = w?.dead_links || []; if (!dead.length) continue;
  const groups = new Map();
  for (const u of dead) {
    const t = targetOf(u); if (!t) continue;
    if (!state.dead_seen[u]) state.dead_seen[u] = iso(now);
    if (!groups.has(t.target)) groups.set(t.target, { target: t.target, target_repo: t.repo?.full || null, missing: t.missing || null, links: 0, examples: [], first_seen_dead: state.dead_seen[u] });
    const g = groups.get(t.target); g.links++; if (g.examples.length < 3) g.examples.push(u);
    if (state.dead_seen[u] < g.first_seen_dead) g.first_seen_dead = state.dead_seen[u];
  }
  if (!groups.size) continue;
  r.kind = 'broken by another repository';
  r.dead_links = dead.length;
  r.broken_by = [...groups.values()].map((g) => {
    const t = g.target_repo && rows.find((x) => x.full === g.target_repo);
    if (t) { g.target_pushed_at = t.pushed_at; g.likely_cause = `https://github.com/${t.full}/commits/${t.default_branch}?until=${encodeURIComponent(r.failing_since)}`; }
    return g;
  }).sort((a, b) => b.links - a.links);
}
for (const [u, t] of Object.entries(state.dead_seen)) if (hoursSince(t) > 24 * 30) delete state.dead_seen[u];
red.sort((a, b) => (b.self - a.self) || new Date(a.failing_since) - new Date(b.failing_since));

const orgs = {};
for (const org of config.orgs) {
  const rs = rows.filter((x) => x.org === org); const live = rs.filter((x) => !x.archived);
  orgs[org] = {
    repositories: rs.length, archived: rs.length - live.length,
    failing: live.filter((x) => (x.workflows || []).some(failing)).length,
    // Pushed more than an hour ago and not deployed since (a quiet repository with nothing new is not counted).
    pushed_not_deployed: live.filter((x) => x.has_pages && hoursSince(x.pushed_at) > 1 && (!x.deploy?.at || new Date(x.pushed_at) - new Date(x.deploy.at) > 3600e3)).length,
    address_down: live.filter((x) => x.https && !x.https.ok).length,
    certificate_errors: live.filter((x) => x.https?.tls).length,
    no_keeper: live.filter((x) => !x.keeper).length,
    failed_runs_24h: live.reduce((s, x) => s + (x.failed_runs_24h || 0), 0),
  };
}

const blind = [];
const add = (kind, what, where = null, since = null) => blind.push({ kind, what, where, since });
for (const a of accounts) {
  if (a.silent_hours == null) add('account silent', `${a.account} (${a.maestro}): no state found in its feeds`, a.files ? Object.values(a.files).find((f) => f.found)?.url || null : null);
  else if (a.silent_hours > config.account_silent_hours) add('account silent', `${a.account} (${a.maestro}): newest state is ${Math.round(a.silent_hours / 24 * 10) / 10} days old`, null, a.updated);
  const enabledWakes = a.wakes.filter((w) => w.enabled);
  if (enabledWakes.length && a.updated) for (const w of enabledWakes) if (/^\d+ \* \* \* \*$/.test(w.cron || '') && a.silent_hours > 2) add('state older than wake', `${a.account}: ${w.agent || 'a'} wake runs hourly (${w.cron}) but the account's newest state is ${a.silent_hours} h old`, null, a.updated);
  for (const n of a.notes) add('account feed', `${a.account}: ${n}`);
  for (const s of a.sessions_without_repository || []) add('session with no repository', `${a.account}: ${s}`);
  if (!a.stop_runbook) add('no stop runbook', `${a.account}: no stop runbook found in a repository`);
}
for (const x of rows.filter((r) => !r.archived)) {
  if (x.is_cell && !x.now_md) add('stale now.md', `${x.full}: a cell with no now.md`, x.url);
  else if (x.now_md && x.now_md.latest && hoursSince(x.now_md.latest) > config.now_md_stale_days * 24 && hoursSince(x.pushed_at) < 24 * 30) add('stale now.md', `${x.full}: now.md newest date ${x.now_md.latest.slice(0, 10)}`, x.url, x.now_md.latest);
}
const noKeeper = rows.filter((x) => !x.archived && !x.keeper && hoursSince(x.pushed_at) < 24 * 14);
for (const x of noKeeper) add('no keeper', `${x.full}: no keeper in cell.json or agent.json (pushed in the last 14 days)`, x.url, x.pushed_at);
for (const org of config.orgs) if (!rows.some((x) => x.org === org)) add('organisation not visible', `${org}: no repositories listed (none public, or the listing failed)`);
add('private repositories', 'The collector runs with this repository\'s own token, so private repositories in the four organisations are not seen at all.');
add('work outside repositories', 'Work known in one account and in no repository: not measured yet. It needs the reporter\'s session records (reporter.b) to compare against.');
for (const l of limits) add('collector limit', l);

const routes = new Map();
for (const r of red) { const k = r.keeper || '(no keeper: route to the organisation\'s conductor)'; if (!routes.has(k)) routes.set(k, []); routes.get(k).push({ repo: r.full, workflow: r.workflow, failing_since: r.failing_since, step: r.step, error: r.error, url: r.url }); }
const routeList = [...routes].map(([keeper, items]) => ({ keeper, items })).sort((a, b) => b.items.length - a.items.length);

// ---- 5. history (trends): one row per run, kept 60 days
let history = [];
try { history = JSON.parse(readFileSync(join(STATE_DIR, 'history.json'), 'utf8')).rows || []; } catch {}
const live = rows.filter((x) => !x.archived);
history.push({ at: iso(now), repositories: rows.length, failing: red.length, failing_repos: Object.values(orgs).reduce((s, o) => s + o.failing, 0), failed_runs_24h: Object.values(orgs).reduce((s, o) => s + o.failed_runs_24h, 0), address_down: live.filter((x) => x.https && !x.https.ok).length, by_org: Object.fromEntries(Object.entries(orgs).map(([k, v]) => [k, v.failing])) });
history = history.filter((h) => hoursSince(h.at) < 24 * 60);

for (const x of rows) for (const w of x.workflows || []) if (w.dead_links) { w.dead_links_count = w.dead_links.length; delete w.dead_links; }
const status = {
  about: 'The Estate: every repository in the team\'s GitHub organisations, its workflows, deploys and address. Collected hourly by AgileCell__Observability__Estate with its own read-only token. Public facts only.',
  generated_at: iso(now), run: RUN_URL || null, self: SELF, orgs_read: config.orgs,
  collector: { api_calls: calls, api_budget: BUDGET, rate_remaining: rate.remaining, rate_resets_at: rate.reset ? iso(rate.reset * 1000) : null, seconds: Math.round((Date.now() - started) / 1000), limits },
  counts: orgs, red, blind_spots: blind, accounts, routes: routeList, repos: rows,
};
// Trim the state: failure details for runs not seen for 3 days.
for (const [k, v] of Object.entries(state.failures)) if (hoursSince(v.seen) > 72) delete state.failures[k];
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'status.json'), JSON.stringify(status, null, 1) + '\n');
writeFileSync(join(OUT, 'history.json'), JSON.stringify({ about: 'One row per hourly collection, 60 days.', rows: history }, null, 1) + '\n');
writeFileSync(join(OUT, 'routes.json'), JSON.stringify({ about: 'Each failing workflow, routed to the keeper named in its repository (cell.json lead or agent.json).', generated_at: iso(now), routes: routeList }, null, 1) + '\n');
writeFileSync(statePath, JSON.stringify(state) + '\n');
writeFileSync(join(STATE_DIR, 'history.json'), JSON.stringify({ rows: history }) + '\n');
console.log(`estate: ${rows.length} repositories, ${red.length} failing workflows, ${blind.length} blind spots, ${accounts.length} accounts; ${calls} API calls (${rate.remaining ?? '?'} left), ${Math.round((Date.now() - started) / 1000)} s`);
if (process.env.GITHUB_STEP_SUMMARY) {
  const s = [`### Estate collection ${iso(now)}`, '', `${rows.length} repositories, ${red.length} failing workflows, ${blind.length} blind spots. ${calls} API calls.`, '', '| Organisation | Repositories | Failing | Pushed, not deployed | Address down |', '|---|---|---|---|---|', ...Object.entries(orgs).map(([k, v]) => `| ${k} | ${v.repositories} | ${v.failing} | ${v.pushed_not_deployed} | ${v.address_down} |`), ''];
  writeFileSync(process.env.GITHUB_STEP_SUMMARY, s.join('\n') + '\n', { flag: 'a' });
}
