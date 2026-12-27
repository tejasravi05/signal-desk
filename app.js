'use strict';

const state = {
  segments: [],
  activeSegment: null,
  payload: null,
  loading: false,
  expanded: new Set(),
  minScore: 0,
  search: '',
};

const el = (id) => document.getElementById(id);

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function scoreClass(score) {
  if (score >= 80) return 's-high';
  if (score >= 55) return 's-mid';
  return 's-low';
}

/* ---------- segments ---------- */

async function loadSegments() {
  const res = await fetch('/api/segments');
  const data = await res.json();
  state.segments = data.segments || [];
  renderSegments();
}

function renderSegments() {
  const wrap = el('segments');
  wrap.innerHTML = state.segments
    .map(
      (s) => `<button class="seg ${state.activeSegment === s.id ? 'active' : ''}" data-seg="${esc(s.id)}" title="${esc(s.blurb)}" role="tab">${esc(s.name)}</button>`
    )
    .join('');
  wrap.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.loading) return;
      build(btn.dataset.seg);
    });
  });
}

/* ---------- build ---------- */

async function build(segmentId) {
  state.activeSegment = segmentId;
  state.expanded.clear();
  state.loading = true;
  renderSegments();
  el('buildBtn').disabled = true;
  const seg = state.segments.find((s) => s.id === segmentId);
  el('statusbar').innerHTML = `<span class="pill"><span class="spinner"></span>Fetching public job boards and news for ${esc(seg ? seg.name : segmentId)}…</span><span class="status-idle">First run takes a few seconds. Repeat runs come from a 10 minute cache.</span>`;
  renderSkeleton();

  try {
    const res = await fetch(`/api/accounts?segment=${encodeURIComponent(segmentId)}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    state.payload = data;
    state.loading = false;
    el('buildBtn').disabled = false;
    renderStatus();
    render();
  } catch (err) {
    state.loading = false;
    el('buildBtn').disabled = false;
    el('statusbar').innerHTML = `<span class="pill warn">Build failed: ${esc(err.message)}</span>`;
    el('board').innerHTML = '';
  }
}

async function buildFromList(names) {
  state.activeSegment = 'pasted';
  state.expanded.clear();
  state.loading = true;
  renderSegments();
  el('buildBtn').disabled = true;
  el('statusbar').innerHTML = `<span class="pill"><span class="spinner"></span>Resolving ${names.length} company name${names.length === 1 ? '' : 's'} against public job boards…</span>`;
  renderSkeleton();
  try {
    const res = await fetch('/api/accounts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ companies: names }),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    state.payload = data;
    state.loading = false;
    el('buildBtn').disabled = false;
    renderStatus();
    render();
  } catch (err) {
    state.loading = false;
    el('buildBtn').disabled = false;
    el('statusbar').innerHTML = `<span class="pill warn">Build failed: ${esc(err.message)}</span>`;
  }
}

function renderSkeleton() {
  const rows = Array.from({ length: 6 })
    .map(
      () => `<tr class="skeleton-row"><td><div class="sk" style="width:20px"></div></td><td><div class="sk" style="width:120px"></div></td><td><div class="sk" style="width:60px"></div></td><td><div class="sk" style="width:220px"></div></td><td><div class="sk" style="width:320px"></div></td></tr>`
    )
    .join('');
  el('board').innerHTML = `<table><tbody>${rows}</tbody></table>`;
}

function renderStatus() {
  const p = state.payload;
  if (!p) return;
  const seg = p.segment;
  const parts = [
    `<span class="pill">built ${esc(stamp(p.generatedAt))}</span>`,
    `<span class="pill">${p.counts.scored} scored · ${p.counts.requested} asked for</span>`,
    `<span class="pill">openers: ${esc(p.openerMode)}</span>`,
  ];
  if (p.counts.unavailable) {
    parts.push(`<span class="pill warn">${p.counts.unavailable} account${p.counts.unavailable === 1 ? '' : 's'} had no reachable public board</span>`);
  }
  if (seg) parts.push(`<span>${esc(seg.blurb || '')}</span>`);
  el('statusbar').innerHTML = parts.join('');
  el('stamp').textContent = `built ${stamp(p.generatedAt)}`;
}

/* ---------- render ---------- */

function visibleAccounts() {
  const p = state.payload;
  if (!p) return [];
  const q = state.search.toLowerCase().trim();
  return p.accounts.filter((a) => {
    if ((a.score || 0) < state.minScore) return false;
    if (!q) return true;
    const hay = [
      a.name,
      a.band,
      ...(a.signals || []).map((s) => `${s.label} ${s.reason}`),
      a.opener,
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

function render() {
  const accounts = visibleAccounts();
  if (!accounts.length) {
    el('board').innerHTML = `<div class="empty"><h2>Nothing above that filter</h2><p>Lower the minimum score or clear the filter. Accounts with an unreachable job board are kept in the payload but never given a score.</p></div>`;
    return;
  }

  const rows = accounts
    .map((a, i) => {
      const isOpen = state.expanded.has(a.slug);
      const chips = (a.signals || [])
        .filter((s) => s.points > 0)
        .slice(0, 4)
        .map((s) => `<span class="chip">+${s.points} ${esc(s.label)}</span>`)
        .join('');
      const gap = (a.signals || []).find((s) => s.id === 'no_conv_tool_named');
      const gapChip = gap ? `<span class="chip gap">no conversation tool named</span>` : '';
      const topReason = (a.signals || []).find((s) => s.points > 0);
      const statusNote =
        a.status !== 'ok'
          ? `<div class="meta" style="color:#f0b429">${esc((a.errors || [])[0] || 'not scored')}</div>`
          : '';

      return `
      <tr class="row ${isOpen ? 'open' : ''}" data-slug="${esc(a.slug)}">
        <td class="rank">${i + 1}</td>
        <td class="acct">
          <div class="name">${esc(a.name)}</div>
          <div class="meta">${esc(a.provider || '—')} · ${a.gtmRoles || 0} gtm / ${a.openRoles || 0} roles${a.boardUrl ? ` · <a href="${esc(a.boardUrl)}" target="_blank" rel="noopener">board</a>` : ''}</div>
          ${statusNote}
        </td>
        <td class="score ${scoreClass(a.score || 0)}">
          <div class="num">${a.status === 'ok' ? a.score : '—'}</div>
          <div class="band">${esc(a.band)}</div>
          <div class="bar"><i style="width:${Math.min(100, a.score || 0)}%"></i></div>
        </td>
        <td class="signals">
          <div class="chips">${chips}${gapChip}</div>
          <div class="reason">${topReason ? esc(topReason.reason) : '<span style="color:#5e6b7d">No scored signal found for this account today.</span>'}</div>
        </td>
        <td class="opener">
          <div class="line">${a.opener ? esc(a.opener) : '<span style="color:#5e6b7d">—</span>'}</div>
          <div class="row2">
            ${a.opener ? `<button class="mini copy" data-copy="${esc(a.opener)}" type="button">copy line</button>` : ''}
            <span class="tmpl-note">${esc(a.openerMode || '')}</span>
            <button class="mini toggle" type="button">${isOpen ? 'hide' : 'reasons, sources, sequence'}</button>
          </div>
        </td>
      </tr>
      ${isOpen ? detailRow(a) : ''}`;
    })
    .join('');

  el('board').innerHTML = `<table><thead><tr><th></th><th>account</th><th>score</th><th>why</th><th>opening line</th></tr></thead><tbody>${rows}</tbody></table>`;

  el('board').querySelectorAll('.toggle').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const slug = btn.closest('tr').dataset.slug;
      if (state.expanded.has(slug)) state.expanded.delete(slug);
      else state.expanded.add(slug);
      render();
    });
  });
  el('board').querySelectorAll('.copy').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        const old = btn.textContent;
        btn.textContent = 'copied';
        setTimeout(() => { btn.textContent = old; }, 1200);
      } catch {
        btn.textContent = 'select manually';
      }
    });
  });
  el('board').querySelectorAll('tr.row').forEach((row) => {
    row.addEventListener('click', () => {
      const slug = row.dataset.slug;
      if (state.expanded.has(slug)) state.expanded.delete(slug);
      else state.expanded.add(slug);
      render();
    });
  });
}

function detailRow(a) {
  const signals = (a.signals || [])
    .map((s) => {
      const srcs = (s.sources || [])
        .map((src) => `<a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.label)} ↗</a>`)
        .join('');
      return `
        <div class="sig ${s.points > 0 ? 'pts' : 'gap'}">
          <div class="sig-top">
            <span class="sig-name">${esc(s.label)}</span>
            <span class="pts-badge">${s.points > 0 ? `+${s.points}` : '0 · note'}</span>
            ${s.needsCheck ? '<span class="check">open before using</span>' : ''}
            ${s.caveat ? `<span class="check">${esc(s.caveat)}</span>` : ''}
          </div>
          <p>${esc(s.reason)}</p>
          ${s.evidence ? `<div class="ev">${esc(s.evidence)}</div>` : ''}
          <div class="src">${srcs}</div>
        </div>`;
    })
    .join('');

  const touches = (a.touches || [])
    .map(
      (t) => `<div class="touch"><div class="tt"><span>touch · day ${t.day}</span><span>${esc(t.channel)}</span></div><p>${esc(t.text)}</p></div>`
    )
    .join('');

  const news = (a.news || [])
    .slice(0, 4)
    .map(
      (n) => `<div class="sig"><p style="margin:0"><a href="${esc(n.url)}" target="_blank" rel="noopener" style="color:#7aa7ff;text-decoration:none">${esc(n.title)}</a></p><p style="color:#5e6b7d;font-family:var(--mono);font-size:10.5px">${esc(n.publisher)} · ${esc(stamp(n.published))}</p></div>`
    )
    .join('');

  return `
    <tr class="detail"><td colspan="5">
      <div class="detail-grid">
        <div>
          <h4>signals, with the receipt</h4>
          ${signals || '<p class="reason">No signals could be read for this account.</p>'}
        </div>
        <div>
          <h4>three touches</h4>
          ${touches || '<p class="reason">No sequence generated.</p>'}
          <h4 style="margin-top:16px">news the matcher returned</h4>
          ${news || '<p class="reason">Nothing matched for this company in the news feed.</p>'}
          <h4 style="margin-top:16px">fetched</h4>
          <p class="reason" style="font-family:var(--mono);font-size:11px">${esc(stamp(a.fetchedAt))} · ${esc(a.provider || 'no board')}${a.newsFeedUrl ? ` · <a href="${esc(a.newsFeedUrl)}" target="_blank" rel="noopener" style="color:#7aa7ff">news query</a>` : ''}</p>
        </div>
      </div>
    </td></tr>`;
}

/* ---------- csv ---------- */

function toCsv() {
  const accounts = visibleAccounts();
  const header = [
    'rank', 'account', 'segment', 'score', 'band', 'signals', 'top_reason',
    'opening_line', 'touch_2_day3', 'touch_3_day8', 'board_url', 'sources',
  ];
  const rows = accounts.map((a, i) => {
    const sigs = (a.signals || []).map((s) => `${s.label} (+${s.points})`).join(' | ');
    const top = (a.signals || []).find((s) => s.points > 0);
    const srcs = (a.signals || []).flatMap((s) => (s.sources || []).map((x) => x.url)).join(' ');
    return [
      i + 1, a.name, a.segment, a.score, a.band, sigs, top ? top.reason : '',
      a.opener || '',
      (a.touches && a.touches[1] ? a.touches[1].text : ''),
      (a.touches && a.touches[2] ? a.touches[2].text : ''),
      a.boardUrl || '', srcs,
    ];
  });
  const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

function downloadCsv() {
  const csv = toCsv();
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const seg = state.payload?.segment?.id || 'segment';
  a.href = url;
  a.download = `signal-desk-${seg}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ---------- wire up ---------- */

el('buildBtn').addEventListener('click', () => {
  if (state.loading) return;
  build(state.activeSegment || (state.segments[0] && state.segments[0].id) || 'enterprise');
});

el('minScore').addEventListener('input', (e) => {
  state.minScore = Number(e.target.value) || 0;
  render();
});

el('search').addEventListener('input', (e) => {
  state.search = e.target.value;
  render();
});

el('exportBtn').addEventListener('click', downloadCsv);

el('pasteBtn').addEventListener('click', () => {
  el('modal').hidden = false;
  el('pasteArea').focus();
});
el('pasteCancel').addEventListener('click', () => { el('modal').hidden = true; });
el('pasteRun').addEventListener('click', () => {
  const names = el('pasteArea').value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (!names.length) return;
  el('modal').hidden = true;
  buildFromList(names);
});

(async function init() {
  try {
    await loadSegments();
    if (state.segments.length) build(state.segments[0].id);
  } catch (err) {
    el('statusbar').innerHTML = `<span class="pill warn">Could not load segments: ${esc(err.message)}</span>`;
  }
})();
