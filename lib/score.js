'use strict';

/**
 * Scoring. Every point is attached to one signal, and every signal carries the
 * source it was read from.
 *
 * The rubric is the same shape for every profile — a tool your buyer already runs
 * named in a job ad, a role that owns the budget, funding, hiring velocity, a
 * leadership change — but the weights come from the profile and the wording of
 * each signal comes from the profile's signalCopy. The weights are a stated
 * opinion, written down so a reader can argue with them.
 */

const { fundingMatch, leadershipMatch } = require('./enrich');

const KINDS = ['incumbent', 'complement', 'system'];

function shortDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function velocityPoints(demandRoles, max) {
  const cap = Number.isFinite(max) ? max : 15;
  if (demandRoles >= 15) return cap;
  if (demandRoles >= 8) return Math.round(cap * 0.8);
  if (demandRoles >= 4) return Math.round(cap * 0.6);
  if (demandRoles >= 2) return Math.round(cap * 0.4);
  if (demandRoles >= 1) return Math.round(cap * 0.2);
  return 0;
}

function bandFor(score, bands) {
  const sorted = (bands || []).slice().sort((a, b) => b.min - a.min);
  const hit = sorted.find((b) => score >= b.min);
  return hit ? hit.label : 'Low signal';
}

function buildSignals(account, profile) {
  const signals = [];
  const weights = profile.scoring.weights;
  const push = (s) => signals.push({ points: 0, sources: [], ...s });

  // One signal per kind of product the profile watches for in job ads.
  for (const kind of KINDS) {
    const hits = (account.productHits || []).filter((h) => h.kind === kind);
    if (!hits.length) continue;
    const copy = profile.signalCopy[kind] || {};
    const first = hits[0];
    const tools = [...new Set(hits.map((h) => h.tool))];
    push({
      id: `${kind}_named`,
      label: copy.label || `${kind} named in job ads`,
      points: weights[kind] || 0,
      reason: `The "${first.role}" job ad names ${tools.join(', ')}. ${copy.why || ''}`.trim(),
      evidence: first.snippet,
      caveat: copy.caveat || '',
      data: { role: first.role, tools },
      sources: hits.map((h) => ({ label: `${h.tool} — "${h.role}" job ad`, url: h.url })),
    });
  }

  if (account.leadershipRoles.length) {
    const first = account.leadershipRoles[0];
    push({
      id: 'leadership_role',
      label: 'Hiring for the role that owns this budget',
      points: weights.leadership_role || 0,
      reason: `${account.leadershipRoles.length} open leadership role${account.leadershipRoles.length > 1 ? 's' : ''} on their board, starting with "${first.title}". A new leader in that seat usually re-picks the tooling in their first quarter.`,
      data: { role: first.title },
      sources: account.leadershipRoles.slice(0, 3).map((r) => ({ label: `"${r.title}"`, url: r.url })),
    });
  }

  const funding = (account.news || []).find((n) => fundingMatch(n, account.name));
  if (funding) {
    push({
      id: 'funding_news',
      label: 'Recent funding headline',
      points: weights.funding_news || 0,
      reason: `${funding.publisher}, ${shortDate(funding.published)}: "${funding.title}". New money usually means bigger deals and more people in the room. Open it before you use this.`,
      sources: [{ label: funding.title, url: funding.url }],
      needsCheck: true,
    });
  }

  const vp = velocityPoints(account.demandRoles || 0, weights.demand_velocity);
  if (vp) {
    const label = profile.messaging.demandLabel || 'roles matching this profile';
    const noun = account.demandRoles === 1 ? label.replace(/([^s])s$/i, '$1') : label;
    push({
      id: 'demand_velocity',
      label: `${account.demandRoles} ${noun} open`,
      points: vp,
      reason: `${account.demandRoles} of ${account.openRoles} open roles on their public board match the roles this profile treats as demand. They are adding that capacity now, not next year.`,
      sources: [{ label: 'Full job board', url: account.boardUrl }],
    });
  }

  const leaderNews = (account.news || []).find((n) => leadershipMatch(n, account.name, profile));
  if (leaderNews) {
    push({
      id: 'leadership_news',
      label: 'Leadership change in the news',
      points: weights.leadership_news || 0,
      reason: `${leaderNews.publisher}, ${shortDate(leaderNews.published)}: "${leaderNews.title}". Same signal as the open role, one step further along. Open it before you use this.`,
      sources: [{ label: leaderNews.title, url: leaderNews.url }],
      needsCheck: true,
    });
  }

  // A stated gap, worth 0 points: only claims what was actually read.
  const readCount = account.descriptionsRead || 0;
  const incumbentHits = (account.productHits || []).filter((h) => h.kind === 'incumbent');
  if (readCount > 0 && !incumbentHits.length) {
    const copy = profile.signalCopy.incumbent || {};
    push({
      id: 'no_incumbent_named',
      label: copy.gap || 'No incumbent tool named',
      points: 0,
      kind: 'gap',
      reason: `None of the ${readCount} job description${readCount > 1 ? 's' : ''} read for this account names a tool this profile watches for. That is an absence in the ads read, not proof they own nothing.`,
      sources: [{ label: 'Full job board', url: account.boardUrl }],
    });
  }

  return signals;
}

function scoreAccount(account, profile) {
  const signals = buildSignals(account, profile);
  const raw = signals.reduce((sum, s) => sum + (s.points || 0), 0);
  const score = Math.min(100, raw);

  // Bands are set against what the sources can actually support, and the rubric
  // tops out at 105, so a perfect 100 is not reachable by design.
  const bands = (profile.scoring && profile.scoring.bands) || [];
  return {
    ...account,
    signals,
    score,
    band: bandFor(score, bands),
    rawScore: raw,
    scoredAt: new Date().toISOString(),
  };
}

module.exports = { scoreAccount, buildSignals, velocityPoints };
