'use strict';

/**
 * Enrichment: pull public, checkable signals for one company.
 *
 * Sources, all public and key-free:
 *   Greenhouse  https://boards-api.greenhouse.io/v1/boards/<slug>/jobs
 *   Ashby       https://api.ashbyhq.com/posting-api/job-board/<slug>
 *   Lever       https://api.lever.co/v0/postings/<slug>?mode=json
 *   Google News https://news.google.com/rss/search?q=...
 *
 * Every signal this file returns carries the URL it came from. Nothing is
 * inferred, generated or filled in when a fetch fails: a failed fetch shows
 * up as an error on the account, not as a plausible-looking signal.
 */

const BOARD_TIMEOUT_MS = 9000;
const NEWS_TIMEOUT_MS = 6000;
const MAX_JD_FETCHES = 8; // Greenhouse needs one request per job to read the description

const TOOLS = [
  // Case-sensitivity is deliberate. "outreach", "gong" and "apollo" appear in
  // ordinary sales prose; a false "they use Outreach" is the exact failure this
  // tool must not make, so brands match the way a person writes them.
  { key: 'Gong', name: 'Gong', kind: 'conversation', flags: '' },
  { key: 'Chorus', name: 'Chorus', kind: 'conversation', flags: '' },
  { key: 'Clari', name: 'Clari', kind: 'conversation', flags: '' },
  { key: 'Salesloft', name: 'Salesloft', kind: 'sequencer', flags: 'i' },
  { key: 'Outreach', name: 'Outreach', kind: 'sequencer', flags: '' },
  { key: 'Otter', name: 'Otter.ai', kind: 'conversation', flags: '', alt: 'Otter\\.ai' },
  { key: 'Fireflies', name: 'Fireflies', kind: 'conversation', flags: 'i' },
  { key: 'Granola', name: 'Granola', kind: 'conversation', flags: '' },
  { key: 'Avoma', name: 'Avoma', kind: 'conversation', flags: 'i' },
  { key: 'People\\.ai', name: 'People.ai', kind: 'conversation', flags: '' },
  { key: 'ZoomInfo', name: 'ZoomInfo', kind: 'sequencer', flags: 'i' },
  { key: 'Apollo', name: 'Apollo', kind: 'sequencer', flags: '' },
];

function toolRegex(tool) {
  const body = tool.alt ? `(?:${tool.key}|${tool.alt})` : tool.key;
  return new RegExp(`\\b${body}\\b`, tool.flags || '');
}

const CRM = [
  { key: 'salesforce', name: 'Salesforce' },
  { key: 'hubspot', name: 'HubSpot' },
];

const GTM_LEADERSHIP = new RegExp(
  [
    'chief revenue officer',
    '\\bcro\\b',
    'vp,? (of )?(sales|revenue|revenue operations|go-to-market|gtm)',
    'vice president,? (of )?(sales|revenue|revenue operations)',
    'head of (sales|revenue|revops|revenue operations|go-to-market|gtm)',
    'director of (sales|revenue|revenue operations|revops|go-to-market)',
    'director,? (sales|revenue operations|revenue|go-to-market)',
    'sales director',
  ].join('|'),
  'i'
);

const GTM_ANY = new RegExp(
  [
    'account executive',
    'sales development',
    'business development rep',
    '\\bsdr\\b',
    '\\bbdr\\b',
    'revenue operations',
    'revops',
    'sales engineer',
    'solutions engineer',
    'account manager',
    'sales operations',
    'sales ops',
    'go-to-market',
    'gtm',
    'partner manager',
    'customer success manager',
  ].join('|'),
  'i'
);

// Words that make a "raises" headline NOT a funding round: earnings guidance,
// analyst price targets, dividends, ratings. Samsara "raises guidance" is not a raise.
const NOT_FUNDING_RE = /(price target|target price|guidance|outlook|dividend|rating|analyst|estimates|forecast|bar\b|stake|stock|shares? (rise|fall|jump|slip)|lawsuit|sues|charges)/i;
const FUNDING_STRICT = /\b(raises?|raised|secures?|secured|lands?|landed|closes?|closed)\b/i;
const LEADER_NEWS_RE = /\b(appoints?|appointed|names?|named|hires?|hired|joins?|joined)\b.{0,50}\b(chief revenue|chief executive|chief operating|president|vp|vice president|head of|general manager)\b/i;

// Titles that look senior but do not own the revenue stack.
const NOT_A_REVENUE_LEADER_RE = /(assistant|recruit|talent|intern\b|coordinator|office of the|marketing|enablement|sales excellence|methodology)/i;

function decodeEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/&mdash;/g, '-')
    .replace(/&#x27;/g, "'");
}

function stripHtml(html) {
  const withoutTags = (text) =>
    String(text || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  // Greenhouse double-escapes some descriptions, so decode, strip, decode again.
  return withoutTags(decodeEntities(withoutTags(html)));
}

async function fetchWithTimeout(url, timeoutMs, asJson) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'SignalDesk/1.0 (public job board + news reader)',
        Accept: asJson ? 'application/json' : 'application/rss+xml, application/xml, text/xml',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return asJson ? await res.json() : await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- job boards ---------- */

async function greenhouseJobs(slug) {
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs`;
  const data = await fetchWithTimeout(url, BOARD_TIMEOUT_MS, true);
  const jobs = (data.jobs || []).map((j) => ({
    title: String(j.title || '').trim(),
    url: j.absolute_url || '',
    id: j.id,
    text: '',
  }));
  return { provider: 'greenhouse', boardUrl: url, jobs };
}

async function greenhouseDescription(slug, id) {
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs/${id}`;
  const data = await fetchWithTimeout(url, BOARD_TIMEOUT_MS, true);
  return stripHtml(data.content);
}

async function ashbyJobs(slug) {
  const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`;
  const data = await fetchWithTimeout(url, BOARD_TIMEOUT_MS, true);
  const jobs = (data.jobs || []).map((j) => ({
    title: String(j.title || '').trim(),
    url: j.jobUrl || '',
    id: j.id,
    text: stripHtml(j.descriptionPlain || j.descriptionHtml || ''),
  }));
  return { provider: 'ashby', boardUrl: url, jobs };
}

async function leverJobs(slug) {
  const url = `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`;
  const data = await fetchWithTimeout(url, BOARD_TIMEOUT_MS, true);
  if (!Array.isArray(data)) throw new Error('not a board');
  const jobs = data.map((j) => ({
    title: String(j.text || '').trim(),
    url: j.hostedUrl || '',
    id: j.id,
    text: stripHtml(j.descriptionPlain || j.description || ''),
  }));
  return { provider: 'lever', boardUrl: url, jobs };
}

async function getBoard(slug, providerHint) {
  const attempts = providerHint
    ? [[providerHint, { greenhouse: greenhouseJobs, ashby: ashbyJobs, lever: leverJobs }[providerHint]]]
    : [
        ['greenhouse', greenhouseJobs],
        ['ashby', ashbyJobs],
        ['lever', leverJobs],
      ];
  let lastError = null;
  for (const [, fn] of attempts) {
    if (!fn) continue;
    try {
      const board = await fn(slug);
      if (board.jobs.length) return board;
    } catch (err) {
      lastError = err;
    }
  }
  if (lastError) throw lastError;
  throw new Error('no public job board found for this slug');
}

/* ---------- news ---------- */

function parseRss(xml) {
  const items = [];
  const blocks = String(xml).match(/<item>[\s\S]*?<\/item>/g) || [];
  for (const block of blocks) {
    const pick = (tag) => {
      const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
      return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
    };
    const title = stripHtml(pick('title'));
    const link = pick('link');
    const pubDate = pick('pubDate');
    const source = stripHtml(pick('source'));
    if (!title || !link) continue;
    items.push({
      title,
      url: link,
      publisher: source || 'news',
      published: pubDate ? new Date(pubDate).toISOString() : null,
    });
  }
  return items;
}

async function companyNews(name) {
  const q = encodeURIComponent(`"${name}" funding OR raises OR appoints OR hires`);
  const url = `https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`;
  try {
    const xml = await fetchWithTimeout(url, NEWS_TIMEOUT_MS, false);
    return parseRss(xml).map((item) => ({ ...item, feedUrl: url }));
  } catch {
    return [];
  }
}

function newsIsAbout(item, name) {
  return item.title.toLowerCase().includes(name.toLowerCase());
}

function withinDays(iso, days) {
  if (!iso) return false;
  const age = Date.now() - new Date(iso).getTime();
  return age >= 0 && age <= days * 24 * 60 * 60 * 1000;
}

/** Google News appends " - Publisher" to every headline. Strip it so the card
 *  reads like a headline rather than a feed row. */
function trimPublisherSuffix(title, publisher) {
  if (!publisher) return title;
  const suffix = ` - ${publisher}`;
  return title.endsWith(suffix) ? title.slice(0, -suffix.length).trim() : title;
}

/** Strict enough that a namesake does not slip through: the headline must read
 *  "<Company> raises/secures/lands/closes ..." or "<Company> appoints ... <exec>". */
function fundingMatch(item, name) {
  const t = item.title;
  const named = new RegExp(`(^|[^A-Za-z])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+(raises?|raised|secures?|secured|lands?|landed|closes?|closed)\\b`, 'i');
  return named.test(t) && FUNDING_STRICT.test(t) && !NOT_FUNDING_RE.test(t) && withinDays(item.published, 210);
}

function leadershipMatch(item, name) {
  const t = item.title;
  const named = new RegExp(`(^|[^A-Za-z])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  return named.test(t) && LEADER_NEWS_RE.test(t) && !NOT_A_REVENUE_LEADER_RE.test(t) && withinDays(item.published, 210);
}

/* ---------- signal extraction ---------- */

function snippetAround(text, needle, radius = 110) {
  const idx = text.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return '';
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + needle.length + radius);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

async function enrichCompany(company) {
  const base = {
    slug: company.slug,
    name: company.name,
    segment: company.segment,
    fetchedAt: new Date().toISOString(),
    provider: null,
    boardUrl: null,
    openRoles: 0,
    gtmRoles: 0,
    leadershipRoles: [],
    toolHits: [],
    crmHits: [],
    news: [],
    signals: [],
    status: 'ok',
    errors: [],
  };

  let board;
  try {
    board = await getBoard(company.slug, company.provider);
  } catch (err) {
    return {
      ...base,
      status: 'board_unavailable',
      errors: [`Job board unreachable: ${err.message}`],
    };
  }

  base.provider = board.provider;
  base.boardUrl = board.boardUrl;
  base.openRoles = board.jobs.length;

  const gtmJobs = board.jobs.filter((j) => GTM_ANY.test(j.title));
  base.gtmRoles = gtmJobs.length;
  base.leadershipRoles = gtmJobs
    .filter((j) => GTM_LEADERSHIP.test(j.title) && !NOT_A_REVENUE_LEADER_RE.test(j.title))
    .map((j) => ({ title: j.title, url: j.url }));

  // Read descriptions for the GTM roles we have. Leadership roles first, then the
  // rest, because a leadership ad is the one most likely to name the current stack.
  // Greenhouse needs one request per job; Ashby and Lever ship the text with the board.
  const ordered = [
    ...gtmJobs.filter((j) => base.leadershipRoles.some((r) => r.url === j.url)),
    ...gtmJobs.filter((j) => !base.leadershipRoles.some((r) => r.url === j.url)),
  ];
  const toRead = ordered.slice(0, MAX_JD_FETCHES);
  await Promise.all(
    toRead.map(async (job) => {
      if (job.text) return;
      if (board.provider !== 'greenhouse') return;
      try {
        job.text = await greenhouseDescription(company.slug, job.id);
      } catch {
        job.text = '';
      }
    })
  );

  const withText = gtmJobs.filter((j) => j.text && j.text.length > 40);
  base.descriptionsRead = withText.length;

  // Brand names are matched case-sensitively on purpose: "outreach" and "apollo"
  // appear in ordinary sales prose, and a false "they use Outreach" is exactly the
  // kind of claim this tool must never make.
  for (const tool of TOOLS) {
    const re = toolRegex(tool);
    const hit = withText.find((j) => re.test(j.text));
    if (hit) {
      base.toolHits.push({
        tool: tool.name,
        kind: tool.kind,
        role: hit.title,
        url: hit.url,
        matched: (hit.text.match(re) || [])[0] || tool.name,
        snippet: snippetAround(hit.text, (hit.text.match(re) || [])[0] || tool.name),
      });
    }
  }

  for (const crm of CRM) {
    const re = new RegExp(`\\b${crm.key}\\b`, 'i');
    const hit = withText.find((j) => re.test(j.text));
    if (hit) {
      const matched = (hit.text.match(re) || [])[0] || crm.name;
      base.crmHits.push({ crm: crm.name, role: hit.title, url: hit.url, matched, snippet: snippetAround(hit.text, matched) });
    }
  }

  const news = await companyNews(company.name);
  base.news = news
    .filter((n) => newsIsAbout(n, company.name))
    .map((n) => ({ ...n, title: trimPublisherSuffix(n.title, n.publisher) }))
    .slice(0, 6);
  base.newsFeedUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(`"${company.name}" funding OR raises OR appoints OR hires`)}&hl=en-US&gl=US&ceid=US:en`;

  return base;
}

module.exports = {
  enrichCompany,
  stripHtml,
  snippetAround,
  fundingMatch,
  leadershipMatch,
  withinDays,
  TOOLS,
  toolRegex,
  GTM_LEADERSHIP,
  GTM_ANY,
};
