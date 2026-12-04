// The Estate dashboard: draws /data/status.json and /data/history.json. No cookies, no tracking, no other host.
// Every value from the data goes in as text (textContent), never as markup. Written by estate.b@SovereignWebsite.dinis.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) { if (attrs[k] == null) continue; if (k === 'text') e.textContent = attrs[k]; else if (k === 'cls') e.className = attrs[k]; else e.setAttribute(k, attrs[k]); }
    (kids || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function safeUrl(u) { return typeof u === 'string' && /^https:\/\//.test(u) ? u : null; }
  function link(text, url) { var u = safeUrl(url); return u ? el('a', { href: u, text: text }) : document.createTextNode(text || ''); }
  function ago(t) {
    if (!t) return 'unknown';
    var h = (Date.now() - new Date(t).getTime()) / 3600e3;
    if (h < 1) return Math.max(1, Math.round(h * 60)) + ' min ago';
    if (h < 48) return Math.round(h) + ' h ago';
    return Math.round(h / 24) + ' days ago';
  }
  function when(t) { return t ? t.replace('T', ' ').replace(/:\d\dZ$/, ' UTC').replace(/Z$/, ' UTC') : 'unknown'; }
  function timeEl(t) { return t ? el('time', { datetime: t, title: when(t), text: ago(t) }) : document.createTextNode('unknown'); }
  function table(caption, heads, rows) {
    var t = el('table', null, [el('caption', { text: caption })]);
    t.appendChild(el('thead', null, [el('tr', null, heads.map(function (h) { return el('th', { scope: 'col', text: h }); }))]));
    var b = el('tbody'); rows.forEach(function (r) { b.appendChild(el('tr', null, r.map(function (c) { return c instanceof Node ? (c.tagName === 'TD' ? c : el('td', null, [c])) : el('td', { text: c == null ? '' : String(c) }); }))); });
    t.appendChild(b);
    return el('div', { cls: 'tw', tabindex: '0', role: 'region', 'aria-label': caption }, [t]);
  }
  function td(text, cls) { return el('td', { cls: cls, text: text == null ? '' : String(text) }); }
  function since(r) { return el('span', null, [timeEl(r.failing_since), r.since_is_lower_bound ? ' or earlier' : '']); }
  function status(w) {
    var c = w.conclusion;
    return el('span', { cls: 'pill ' + (c === 'success' ? 'ok' : c === 'running' ? 'warn' : 'bad'), text: c === 'success' ? 'passed' : c === 'running' ? 'running' : c === 'failure' ? 'failed' : c });
  }

  function drawSelf(d) {
    var me = (d.repos || []).find(function (r) { return r.full === d.self; });
    var box = $('est-self');
    if (!me) { box.appendChild(el('p', { cls: 'bad', text: 'This cell\'s own repository is not in the data: the collector did not read it.' })); return; }
    var rows = (me.workflows || []).map(function (w) { return [link(w.name, w.url), status(w), timeEl(w.at), w.failing_since ? since(w) : '', td(w.step ? w.step + ': ' + (w.error || '') : '', 'err')]; });
    box.appendChild(table(d.self, ['Workflow', 'Last run', 'When', 'Failing since', 'Failing step'], rows));
    var https = me.https ? (me.https.ok ? 'answers ' + me.https.status : (me.https.status ? 'answers ' + me.https.status : 'no answer (' + (me.https.error || 'error') + ')')) : 'not probed';
    box.appendChild(el('p', null, ['Last deploy ', timeEl(me.deploy && me.deploy.at), '. Address ', link(me.address || 'none', me.address), ' ', el('span', { cls: me.https && me.https.ok ? 'ok' : 'bad', text: https }), '. Collector: ' + d.collector.api_calls + ' API calls this run, ' + d.collector.seconds + ' s.']));
  }
  function drawRed(d) {
    var box = $('est-red'); var red = d.red || [];
    if (!red.length) { box.appendChild(el('p', { cls: 'ok', text: 'Nothing failing in the repositories read.' })); return; }
    box.appendChild(table(red.length + ' failing workflows, oldest first', ['Failing since', 'Repository', 'Workflow', 'Runs failed', 'Failing step and first error', 'Keeper'], red.map(function (r) {
      var cause = td([r.step, r.error].filter(Boolean).join(': ') || '(no step or annotation)', 'err');
      if (r.broken_by) {
        cause.insertBefore(el('strong', { cls: 'bad', text: 'Broken by another repository. ' }), cause.firstChild);
        r.broken_by.forEach(function (g) {
          cause.appendChild(el('div', null, [g.links + ' dead link' + (g.links > 1 ? 's' : '') + ' to ' + g.target + (g.target_repo && g.target_repo !== g.target ? ' (' + g.target_repo + ')' : '') + (g.missing ? ': ' + g.missing : '') + '. ', g.likely_cause ? link('Its changes before the failure', g.likely_cause) : null]));
        });
      }
      return [since(r), link(r.full, 'https://github.com/' + r.full), link(r.workflow, r.url), String(r.failing_runs || ''), cause, r.keeper || el('span', { cls: 'warn', text: 'none' })];
    })));
  }
  function drawBlind(d) {
    var box = $('est-blind'); var groups = {};
    (d.blind_spots || []).forEach(function (b) { (groups[b.kind] = groups[b.kind] || []).push(b); });
    var order = ['account silent', 'state older than wake', 'session with no repository', 'no stop runbook', 'account feed', 'stale now.md', 'no keeper', 'organisation not visible', 'collector limit', 'private repositories', 'work outside repositories'];
    Object.keys(groups).sort(function (a, b) { return (order.indexOf(a) + 99) % 99 - (order.indexOf(b) + 99) % 99; }).forEach(function (k) {
      var items = groups[k];
      var list = el('ul', { cls: 'blind' }, items.map(function (b) { return el('li', null, [b.where ? link(b.what, b.where) : b.what]); }));
      if (items.length > 8) box.appendChild(el('details', null, [el('summary', { text: k + ' (' + items.length + ')' }), list]));
      else { box.appendChild(el('h3', { text: k + ' (' + items.length + ')' })); box.appendChild(list); }
    });
  }
  function drawStop(d) {
    var rows = (d.accounts || []).map(function (a) {
      var wakes = (a.wakes || []).filter(function (w) { return w.enabled !== false; }).map(function (w) { return (w.agent ? w.agent + ' ' : '') + (w.cron || '') + (w.trigger ? ' (' + w.trigger + ')' : ''); });
      if (a.stop_wakes && a.stop_wakes.length) wakes.push('runbook lists ' + a.stop_wakes.length + ': ' + a.stop_wakes.join(', '));
      if (!wakes.length && a.wakes_text) wakes.push(a.wakes_text);
      if (typeof a.wakes_enabled === 'number') wakes.push(a.wakes_enabled + ' enabled (report)');
      var running = a.running && a.running.length ? a.running.map(function (r) { return r.agent; }).join(', ') : (a.sessions_total != null ? 'not stated (' + a.sessions_total + ' sessions listed)' : 'not stated');
      return [a.account + ' (' + a.maestro + ')', el('span', { cls: a.silent_hours > 24 ? 'bad' : '' }, [timeEl(a.updated)]), td(wakes.join('; ') || 'none stated'), td(running), a.stop_runbook ? link('runbook', a.stop_runbook) : el('span', { cls: 'warn', text: 'none' })];
    });
    $('est-stop').appendChild(table('Per account: what a stop would hit', ['Account', 'Newest state', 'Scheduled wakes', 'Running sessions', 'Stop runbook'], rows));
  }
  function drawOrgs(d) {
    var box = el('div', { cls: 'cards' });
    Object.keys(d.counts || {}).forEach(function (o) {
      var c = d.counts[o];
      var pairs = [['Repositories', c.repositories], ['Archived', c.archived], ['Failing', c.failing, c.failing], ['Pushed, not deployed', c.pushed_not_deployed, c.pushed_not_deployed], ['Address down', c.address_down, c.address_down], ['Certificate errors', c.certificate_errors, c.certificate_errors], ['No keeper', c.no_keeper], ['Failed runs, 24 h', c.failed_runs_24h, c.failed_runs_24h]];
      var dl = el('dl'); pairs.forEach(function (p) { dl.appendChild(el('dt', { text: p[0] })); dl.appendChild(el('dd', { cls: p[2] ? 'bad' : '', text: String(p[1]) })); });
      box.appendChild(el('div', { cls: 'card' }, [el('h3', { text: o }), dl]));
    });
    $('est-orgs').appendChild(box);
  }
  function drawTrend(h) {
    var box = $('est-trend'); var rows = (h && !h.placeholder && h.rows) || [];
    if (rows.length < 2) { box.appendChild(el('p', { text: 'The trend starts with the second hourly collection (' + rows.length + ' so far).' })); return; }
    rows = rows.slice(-24 * 14);
    var W = 760, H = 180, P = 30, max = Math.max.apply(null, rows.map(function (r) { return Math.max(r.failing, r.failed_runs_24h); }).concat([1]));
    var x = function (i) { return P + i * (W - 2 * P) / (rows.length - 1); }, y = function (v) { return H - P + 6 - v * (H - 2 * P) / max; };
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('class', 'trend'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Failing workflows now ' + rows[rows.length - 1].failing + ', failed runs in the last 24 hours ' + rows[rows.length - 1].failed_runs_24h + ', over ' + rows.length + ' collections');
    function line(key, color) { var p = document.createElementNS(ns, 'polyline'); p.setAttribute('fill', 'none'); p.setAttribute('stroke', color); p.setAttribute('stroke-width', '2'); p.setAttribute('points', rows.map(function (r, i) { return x(i).toFixed(1) + ',' + y(r[key]).toFixed(1); }).join(' ')); svg.appendChild(p); }
    var ax = document.createElementNS(ns, 'line'); ax.setAttribute('x1', P); ax.setAttribute('x2', W - P); ax.setAttribute('y1', y(0)); ax.setAttribute('y2', y(0)); ax.setAttribute('stroke', 'currentColor'); ax.setAttribute('stroke-opacity', '.3'); svg.appendChild(ax);
    line('failing', 'var(--bad)'); line('failed_runs_24h', 'var(--warnc)');
    box.appendChild(svg);
    box.appendChild(el('p', { cls: 'hint' }, [el('span', { cls: 'bad', text: 'Failing workflows' }), ' and ', el('span', { cls: 'warn', text: 'failed runs in the previous 24 hours' }), ', from ' + when(rows[0].at) + ' to ' + when(rows[rows.length - 1].at) + '. Peak ' + max + '.']));
  }
  function drawRoutes(d) {
    var box = $('est-routes'); var routes = d.routes || [];
    if (!routes.length) { box.appendChild(el('p', { cls: 'ok', text: 'No failure to route.' })); return; }
    routes.forEach(function (r) {
      box.appendChild(el('h3', { text: r.keeper + ' (' + r.items.length + ')' }));
      box.appendChild(el('ul', { cls: 'blind' }, r.items.map(function (i) { return el('li', null, [link(i.repo + ': ' + i.workflow, i.url), ', failing ', timeEl(i.failing_since)]); })));
    });
  }
  function drawAll(d) {
    var rows = (d.repos || []).map(function (r) {
      var bad = (r.workflows || []).filter(function (w) { return w.conclusion !== 'success' && w.conclusion !== 'running'; }).length;
      var https = r.https ? (r.https.ok ? el('span', { cls: 'ok', text: String(r.https.status) }) : el('span', { cls: 'bad', text: r.https.status ? String(r.https.status) : (r.https.error || 'no answer') })) : '';
      return [link(r.full, r.url), r.archived ? 'archived' : (r.skipped ? 'not read' : (bad ? el('span', { cls: 'bad', text: bad + ' failing' }) : el('span', { cls: 'ok', text: (r.workflows || []).length ? 'all passed' : 'no runs' }))), r.deploy && r.deploy.at ? timeEl(r.deploy.at) : (r.has_pages ? el('span', { cls: 'warn', text: 'none seen' }) : ''), r.address ? link(r.address.replace(/^https:\/\//, '').replace(/\/$/, ''), r.address) : '', https, r.keeper || '', timeEl(r.pushed_at)];
    });
    $('est-all').appendChild(el('details', null, [el('summary', { text: 'All ' + rows.length + ' repositories read' }), table('Every repository read, most recently pushed first', ['Repository', 'Workflows', 'Last deploy', 'Address', 'HTTPS', 'Keeper', 'Last push'], rows)]));
  }

  function drawOpen(o) {
    var box = $('est-open'); var items = (o && Array.isArray(o.open)) ? o.open.slice() : null;
    if (!items) { box.appendChild(el('p', { text: 'No session records yet.' })); return; }
    items.sort(function (a, b) { return new Date(a.ts) - new Date(b.ts); });
    var byNeeds = {}; items.forEach(function (i) { var k = i.needs || 'none'; byNeeds[k] = (byNeeds[k] || 0) + 1; });
    var noRepo = items.filter(function (i) { return !(i.refs && i.refs.repo); }).length;
    box.appendChild(el('p', null, [items.length + ' open (account ' + (o.account || '?') + ', recorded ', timeEl(o.generated), '): ' + Object.keys(byNeeds).sort(function (a, b) { return byNeeds[b] - byNeeds[a]; }).map(function (k) { return byNeeds[k] + ' need ' + k.replace(/^agent:/, ''); }).join(', ') + '. ', el('span', { cls: noRepo ? 'warn' : 'ok', text: noRepo + ' name no repository.' })]));
    var rows = items.map(function (i) { var repo = i.refs && i.refs.repo; return [timeEl(i.ts), i.kind || '', i.agent || '', td(i.summary || '', 'err'), repo ? link(repo, 'https://github.com/' + repo) : el('span', { cls: 'warn', text: 'none' }), (i.needs || '').replace(/^agent:/, '')]; });
    box.appendChild(el('details', null, [el('summary', { text: 'All ' + items.length + ' open items' }), table('Open questions and blockers, oldest first', ['Since', 'Kind', 'Agent', 'What', 'Repository', 'Needs'], rows)]));
  }
  get('/reports/open.json').then(drawOpen, function () { drawOpen(null); });

  function get(u) { return fetch(u, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(u + ' answers ' + r.status); return r.json(); }); }
  get('/data/status.json').then(function (d) {
    if (d.placeholder) throw new Error('placeholder');
    var w = $('est-when'); w.textContent = '';
    var stale = (Date.now() - new Date(d.generated_at).getTime()) / 3600e3 > 2;
    w.appendChild(el('span', { cls: stale ? 'bad' : '' }, ['Collected ', timeEl(d.generated_at), ' (' + when(d.generated_at) + ')' + (stale ? ': older than two hours, the collector may have stopped.' : '.')]));
    if (d.run) { w.appendChild(document.createTextNode(' ')); w.appendChild(link('The run', d.run)); w.appendChild(document.createTextNode('.')); }
    w.appendChild(document.createTextNode(' ' + (d.repos || []).length + ' repositories, ' + (d.red || []).length + ' failing workflows, ' + (d.blind_spots || []).length + ' blind spots.'));
    [drawSelf, drawRed, drawBlind, drawStop, drawOrgs, drawRoutes, drawAll].forEach(function (f) { try { f(d); } catch (e) { /* one section failing must not hide the others */ } });
    return get('/data/history.json').then(drawTrend, function () { drawTrend(null); });
  }).catch(function () {
    $('est-when').textContent = 'No collection on this build yet: the hourly collector puts its data back within minutes of every deploy. The data file is /data/status.json.';
  });
})();
