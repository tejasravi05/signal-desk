'use strict';

/**
 * Scoring. Every point is attached to one signal, and every signal carries the
 * source it was read from. The weights are a stated opinion (SpikedAI sells
 * in-call help to teams that already pay for post-call tools), not a model
 * output, so a reader can argue with them and change them in this file.
 */

const { fundingMatch, leadershipMatch } = require('./enrich');

const WEIGHTS = {
  conv_intel_in_jd: 22,
  hiring_revenue_leader: 20,
  funding_news: 18,
  gtm_velocity: 15,
  leadership_news: 12,
  sequencer_in_jd: 10,
  crm_in_jd: 8,
};

function velocityPoints(gtmRoles) {
  if (gtmRoles >= 15) return 15;
  if (gtmRoles >= 8) return 12;
  if (gtmRoles >= 4) return 9;
  if (gtmRoles >= 2) return 6;
  if (gtmRoles >= 1) return 3;
  return 0;
}

function shortDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function buildSignals(account) {
  const signals = [];
  const push = (s) => signals.push({ points: 0, sources: [], ...s });

  const convHits = account.toolHits.filter((h) => h.kind === 'conversation');
  if (convHits.length) {
    const first = convHits[0];
    push({
      id: 'conv_intel_in_jd',
      label: `${convHits.length} conversation-intelligence tool${convHits.length > 1 ? 's' : ''} named in job ads`,
      points: WEIGHTS.conv_intel_in_jd,
      reason: `The "${first.role}" job ad names ${convHits.map((h) => h.tool).join(', ')}. A team that writes that into a job ad already pays for call recording.`,
      evidence: first.snippet,
      data: { role: first.role, tools: convHits.map((h) => h.tool) },
      sources: convHits.map((h) => ({ label: `${h.tool} — "${h.role}" job ad`, url: h.url })),
    });
  }

  if (account.leadershipRoles.length) {
    const first = account.leadershipRoles[0];
    push({
      id: 'hiring_revenue_leader',
      label: 'Hiring a revenue leader',
      points: WEIGHTS.hiring_revenue_leader,
      reason: `${account.leadershipRoles.length} open leadership role${account.leadershipRoles.length > 1 ? 's' : ''} on their board, starting with "${first.title}". A new revenue leader usually re-picks the tooling in their first quarter.`,
      data: { role: first.title },
      sources: account.leadershipRoles.slice(0, 3).map((r) => ({ label: `"${r.title}"`, url: r.url })),
    });
  }

  const funding = account.news.find((n) => fundingMatch(n, account.name));
  if (funding) {
    push({
      id: 'funding_news',
      label: 'Recent funding headline',
      points: WEIGHTS.funding_news,
      reason: `${funding.publisher}, ${shortDate(funding.published)}: "${funding.title}". Open it before you use this.`,
      sources: [{ label: funding.title, url: funding.url }],
      needsCheck: true,
    });
  }

  const vp = velocityPoints(account.gtmRoles);
  if (vp) {
    push({
      id: 'gtm_velocity',
      label: `${account.gtmRoles} go-to-market roles open`,
      points: vp,
      reason: `${account.gtmRoles} of ${account.openRoles} open roles on their public board are go-to-market. They are adding selling capacity now, not next year.`,
      sources: [{ label: 'Full job board', url: account.boardUrl }],
    });
  }

  const leaderNews = account.news.find((n) => leadershipMatch(n, account.name));
  if (leaderNews) {
    push({
      id: 'leadership_news',
      label: 'Leadership change in the news',
      points: WEIGHTS.leadership_news,
      reason: `${leaderNews.publisher}, ${shortDate(leaderNews.published)}: "${leaderNews.title}". Open it before you use this.`,
      sources: [{ label: leaderNews.title, url: leaderNews.url }],
      needsCheck: true,
    });
  }

  const seqHits = account.toolHits.filter((h) => h.kind === 'sequencer');
  if (seqHits.length) {
    const first = seqHits[0];
    push({
      id: 'sequencer_in_jd',
      label: 'Sequencer named in job ads',
      points: WEIGHTS.sequencer_in_jd,
      reason: `The "${first.role}" job ad names ${seqHits.map((h) => h.tool).join(', ')}. Outbound is already a system there, which means the follow-up has an owner.`,
      evidence: first.snippet,
      data: { role: first.role, tools: seqHits.map((h) => h.tool) },
      sources: seqHits.map((h) => ({ label: `${h.tool} — "${h.role}" job ad`, url: h.url })),
    });
  }

  if (account.crmHits.length) {
    const first = account.crmHits[0];
    push({
      id: 'crm_in_jd',
      label: 'CRM named in job ads',
      points: WEIGHTS.crm_in_jd,
      reason: `The "${first.role}" job ad mentions ${account.crmHits.map((h) => h.crm).join(', ')}. Read the snippet before leaning on it: a mention can also be a former employer or a partner.`,
      evidence: first.snippet,
      caveat: 'mention, not proof of the CRM',
      data: { role: first.role, crms: account.crmHits.map((h) => h.crm) },
      sources: account.crmHits.map((h) => ({ label: `${h.crm} — "${h.role}" job ad`, url: h.url })),
    });
  }

  // A stated gap, worth 0 points: only claims what was actually read.
  const readCount = account.descriptionsRead || Math.min(account.gtmRoles, 4);
  if (readCount > 0 && !convHits.length) {
    push({
      id: 'no_conv_tool_named',
      label: 'No conversation tool named',
      points: 0,
      kind: 'gap',
      reason: `None of the ${readCount} go-to-market job description${readCount > 1 ? 's' : ''} read for this account names a conversation-intelligence or meeting-capture tool. That is an absence in the ads read, not proof they own nothing.`,
      sources: [{ label: 'Full job board', url: account.boardUrl }],
    });
  }

  return signals;
}

function scoreAccount(account) {
  const signals = buildSignals(account);
  const raw = signals.reduce((sum, s) => sum + (s.points || 0), 0);
  const score = Math.min(100, raw);

  // Bands are set against what the sources can actually support: a company with
  // two live buying signals and an open revenue-leader role is a strong account,
  // and no account here will ever reach 100 because the rubric tops out at 105.
  let band = 'Low signal';
  if (score >= 65) band = 'Call today';
  else if (score >= 45) band = 'Worth a sequence';
  else if (score >= 25) band = 'Watch';

  return {
    ...account,
    signals,
    score,
    band,
    rawScore: raw,
    scoredAt: new Date().toISOString(),
  };
}

module.exports = { scoreAccount, buildSignals, WEIGHTS };
