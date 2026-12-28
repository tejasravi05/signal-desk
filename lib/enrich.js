'use strict';

/**
 * Enrichment: pull public, checkable signals for one company.
 *
 * Nothing in this file knows what the product is. Every name it looks for comes
 * from the profile passed in (see lib/profile.js): the tools to spot in job ads,
 * the job titles that mean the company is hiring for this problem, and the words
 * the news query uses.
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

function escapeRe(value) {
  return String(value == null ? '' : value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Build one regex from a list of plain phrases. Everything is escaped, so a
 *  name from a typed-in profile can never act as a pattern. */
function phrasesRe(phrases, options) {
  const opts = options || {};
  const parts = (phrases || [])
    .map((p) => escapeRe(String(p == null ? '' : p).trim()))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  if (!parts.length) return null;
  const flags = opts.caseSensitive ? '' : 'i';
  const body = parts.join('|');
  return opts.noBoundary ? new RegExp(`(?:${body})`, flags) : new RegExp(`\\b(?:${body})\\b`, flags);
}

/** One matcher per product name in the profile. Case sensitivity is per product
 *  and deliberate: "outreach" and "apollo" appear in ordinary sales prose, and a
 *  false "they use Outreach" is the exact claim this tool must never make. */
function productMatchers(profile) {
  return profile.signals.products.map((product) => ({
    name: product.name,
    kind: product.kind,
    re: phrasesRe(product.aliases && product.aliases.length ? product.aliases : [product.name], {
      caseSensitive: product.caseSensitive,
    }),
  }));
}

const NOT_FUNDING_RE = /(price target|target price|guidance|outlook|dividend|rating|analyst|estimates|forecast|bar\b|stake|stock|shares? (rise|fall|jump|slip)|lawsuit|sues|charges)/i;
const FUNDING_STRICT = /\b(raises?|raised|secures?|secured|lands?|landed|closes?|closed)\b/i;
const APPOINTMENT_RE = /\b(appoints?|appointed|names?|named|hires?|hired|joins?|joined)\b/i;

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
        'User-Agent': 'SignalDesk/1.1 (public job board + news reader)',
        Accept: asJson ? 'application/json' : 'application/rss+xml, application/xml, text/xml',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return asJson ? await res.json() : await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/** "roles that match this profile" -> "role that matches this profile" is out of
 *  scope; this only fixes the count-noun agreement the cards need. */
function demandNoun(label, count) {
  const text = String(label || 'roles');
  if (count !== 1) return text;
  if (/^roles?\b/i.test(text)) return text.replace(/^roles\b/i, 'role');
  return text.replace(/([^s])s$/i, '$1');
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

function newsQueryUrl(companyName, profile) {
  const words = profile.signals.news.query || 'funding OR raises OR appoints OR hires';
  const q = encodeURIComponent(`"${companyName}" ${words}`);
  return `https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`;
}

async function companyNews(name, profile) {
  const url = newsQueryUrl(name, profile);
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
 *  "<Company> raises/secures/lands/closes ...". */
function fundingMatch(item, name) {
  const t = item.title;
  const named = new RegExp(`(^|[^A-Za-z])${escapeRe(name)}\\s+(raises?|raised|secures?|secured|lands?|landed|closes?|closed)\\b`, 'i');
  return named.test(t) && FUNDING_STRICT.test(t) && !NOT_FUNDING_RE.test(t) && withinDays(item.published, 210);
}

function leadershipMatch(item, name, profile) {
  const titles = profile.signals.news.leadershipTitles;
  const t = item.title;
  const named = new RegExp(`(^|[^A-Za-z])${escapeRe(name)}\\b`, 'i');
  const titleRe = phrasesRe(titles);
  if (!titleRe) return false;
  return named.test(t) && APPOINTMENT_RE.test(t) && titleRe.test(t) && withinDays(item.published, 210);
}

/* ---------- signal extraction ---------- */

function snippetAround(text, needle, radius = 110) {
  const idx = String(text || '').toLowerCase().indexOf(String(needle || '').toLowerCase());
  if (idx < 0) return '';
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + needle.length + radius);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

async function enrichCompany(company, profile) {
  const base = {
    slug: company.slug,
    name: company.name,
    segment: company.segment,
    size: company.size || null,
    fetchedAt: new Date().toISOString(),
    provider: null,
    boardUrl: null,
    openRoles: 0,
    demandRoles: 0,
    gtmRoles: 0,
    leadershipRoles: [],
    productHits: [],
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

  const demandRe = phrasesRe(profile.signals.roles.demand);
  const leadershipRe = phrasesRe(profile.signals.roles.leadership);
  const excludeRe = phrasesRe(profile.signals.roles.exclude);

  const demandJobs = demandRe ? board.jobs.filter((j) => demandRe.test(j.title)) : [];
  base.demandRoles = demandJobs.length;
  base.gtmRoles = demandJobs.length; // kept for older readers of the payload
  base.leadershipRoles = (leadershipRe ? demandJobs : [])
    .filter((j) => leadershipRe.test(j.title) && !(excludeRe && excludeRe.test(j.title)))
    .map((j) => ({ title: j.title, url: j.url }));

  // Read descriptions for the roles we have. Leadership roles first, then the
  // rest, because a leadership ad is the one most likely to name the current stack.
  // Greenhouse needs one request per job; Ashby and Lever ship the text with the board.
  const isLeader = (j) => base.leadershipRoles.some((r) => r.url === j.url);
  const ordered = [...demandJobs.filter(isLeader), ...demandJobs.filter((j) => !isLeader(j))];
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

  const withText = demandJobs.filter((j) => j.text && j.text.length > 40);
  base.descriptionsRead = withText.length;

  for (const matcher of productMatchers(profile)) {
    const hit = withText.find((j) => matcher.re.test(j.text));
    if (!hit) continue;
    const matched = (hit.text.match(matcher.re) || [])[0] || matcher.name;
    base.productHits.push({
      tool: matcher.name,
      kind: matcher.kind,
      role: hit.title,
      url: hit.url,
      matched,
      snippet: snippetAround(hit.text, matched),
    });
  }

  const news = await companyNews(company.name, profile);
  base.news = news
    .filter((n) => newsIsAbout(n, company.name))
    .map((n) => ({ ...n, title: trimPublisherSuffix(n.title, n.publisher) }))
    .slice(0, 6);
  base.newsFeedUrl = newsQueryUrl(company.name, profile);

  return base;
}

module.exports = {
  enrichCompany,
  stripHtml,
  snippetAround,
  phrasesRe,
  escapeRe,
  demandNoun,
  fundingMatch,
  leadershipMatch,
  withinDays,
  newsQueryUrl,
  MAX_JD_FETCHES,
};
