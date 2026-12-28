'use strict';

/**
 * Profiles: the one thing this tool used to hardcode.
 *
 * A profile describes what you sell, who buys it, which companies you want, and
 * which signals mean a company is in the market for it. Everything downstream —
 * the target list, the rubric, the opening lines — reads from the profile, so a
 * different product is a different JSON file, not a different codebase.
 *
 * Two ways in:
 *   - a saved profile in data/profiles/*.json (required explicitly below so the
 *     bundle always carries them)
 *   - a profile typed into the app, validated and clamped here before it is used
 */

const aiAssistants = require('../data/profiles/ai-assistants.json');
const developerTooling = require('../data/profiles/developer-tooling.json');
const cloudInfrastructure = require('../data/profiles/cloud-infrastructure.json');

const BUILT_IN = [aiAssistants, developerTooling, cloudInfrastructure];

const SIZES = ['enterprise', 'mid-market', 'startup'];
const KINDS = ['incumbent', 'complement', 'system'];

const DEFAULT_WEIGHTS = {
  incumbent: 22,
  complement: 10,
  system: 8,
  leadership_role: 20,
  funding_news: 18,
  demand_velocity: 15,
  leadership_news: 12,
};

const DEFAULT_BANDS = [
  { min: 65, label: 'Call today' },
  { min: 45, label: 'Worth a sequence' },
  { min: 25, label: 'Watch' },
  { min: 0, label: 'Low signal' },
];

const DEFAULT_COPY = {
  incumbent: {
    label: 'A tool your buyer already runs, named in job ads',
    why: 'A team that writes that into a job ad already buys tooling in this space, so the budget line exists.',
    gap: 'No tool from your category named',
  },
  complement: {
    label: 'An adjacent tool named in job ads',
    why: 'The workflow next to yours is already a system there, which means the follow-up has an owner.',
  },
  system: {
    label: 'A system of record named in job ads',
    why: 'Records already have somewhere to land. Read the snippet before leaning on it: a mention can also be a former employer or a partner.',
    caveat: 'mention, not proof of the system',
  },
};

const DEFAULT_MESSAGING = {
  noun: 'the teams you sell to',
  demandLabel: 'roles matching this profile',
  leadership: 'A new leader in that seat usually re-picks the stack in their first quarter. {what}',
  funding: 'You raised, and the deals that come with it are bigger, which usually means more people in the room. {what}',
  leadershipNews: 'New leadership usually means a fresh look at the stack. {what}',
  fallback: '{demandPhrase} open on your board. {what}',
  touch2: 'Following up on {hook}. {offerSentence} Want me to send it?',
  touch3: 'Last note from me. {closer}',
  noSignal: 'No public signal found for {account} today: nothing on their board matches this profile and no headline matched. Nothing to open with yet.',
  closer: 'Happy to show what we do in 15 minutes.',
};

/* ---------- small helpers ---------- */

function text(value, max, fallback) {
  const s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (!s) return fallback || '';
  return s.slice(0, max);
}

function list(value, maxItems, maxLen) {
  const raw = Array.isArray(value) ? value : String(value == null ? '' : value).split(',');
  const out = [];
  for (const item of raw) {
    const s = text(item, maxLen);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function slugify(value, prefix) {
  const s = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return `${prefix || ''}${s || 'profile'}`;
}

function fingerprint(obj) {
  const json = JSON.stringify(obj);
  let h = 5381;
  for (let i = 0; i < json.length; i += 1) h = ((h * 33) ^ json.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function number(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/* ---------- normalisation ---------- */

function normalizeSegment(raw, index) {
  const sizes = list(raw && raw.sizes, 3, 20).filter((s) => SIZES.includes(s));
  const name = text(raw && raw.name, 40, '');
  if (!sizes.length || !name) return null;
  return {
    id: slugify((raw && raw.id) || name || `segment-${index + 1}`, ''),
    name,
    blurb: text(raw && raw.blurb, 200, ''),
    sizes,
  };
}

function normalizeProducts(raw) {
  const out = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const name = text(item && item.name, 40, '');
    if (!name) continue;
    const kind = KINDS.includes(item.kind) ? item.kind : 'incumbent';
    const aliases = list(item.aliases, 4, 40);
    out.push({
      name,
      kind,
      caseSensitive: Boolean(item.caseSensitive),
      aliases: aliases.length ? aliases : [name],
    });
    if (out.length >= 16) break;
  }
  return out;
}

/** Turn whatever was submitted into a profile the rest of the app can trust. */
function normalizeProfile(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('A profile must be an object.');

  const name = text(raw.name, 60, 'Untitled profile');
  const product = raw.product || {};
  const what = text(product.what, 400, '');
  if (!what) throw new Error('A profile needs one sentence describing what you sell.');

  const buyer = raw.buyer || {};
  const signals = raw.signals || {};
  const roles = signals.roles || {};

  const segments = (Array.isArray(raw.segments) ? raw.segments : [])
    .map(normalizeSegment)
    .filter(Boolean)
    .slice(0, 4);
  if (!segments.length) {
    segments.push({
      id: 'all',
      name: 'Everything in the catalogue',
      blurb: 'All companies in the seed list, whatever their size.',
      sizes: SIZES.slice(),
    });
  }

  const products = normalizeProducts(signals.products);
  const kinds = KINDS.filter((k) => products.some((p) => p.kind === k));

  const copy = {};
  for (const kind of KINDS) {
    const given = (raw.signalCopy && raw.signalCopy[kind]) || {};
    copy[kind] = {
      label: text(given.label, 80, DEFAULT_COPY[kind].label),
      why: text(given.why, 400, DEFAULT_COPY[kind].why),
      gap: text(given.gap, 60, DEFAULT_COPY[kind].gap || ''),
      caveat: text(given.caveat, 60, DEFAULT_COPY[kind].caveat || ''),
    };
  }

  const weights = {};
  for (const [key, fallback] of Object.entries(DEFAULT_WEIGHTS)) {
    weights[key] = number(raw.scoring && raw.scoring.weights && raw.scoring.weights[key], fallback, 0, 40);
  }

  const messaging = {};
  for (const [key, fallback] of Object.entries(DEFAULT_MESSAGING)) {
    messaging[key] = text(raw.messaging && raw.messaging[key], 500, fallback);
  }
  messaging.noun = text(raw.messaging && raw.messaging.noun, 60, DEFAULT_MESSAGING.noun);
  messaging.demandLabel = text(raw.messaging && raw.messaging.demandLabel, 60, DEFAULT_MESSAGING.demandLabel);

  const leadershipTitles = list(signals.news && signals.news.leadershipTitles, 12, 60);
  const buyerTitles = list(buyer.titles, 12, 60);

  const profile = {
    id: slugify(raw.id || name, 'custom-'),
    name,
    kind: 'custom',
    tagline: text(raw.tagline, 120, 'Your own profile'),
    product: {
      name: text(product.name, 60, name),
      what,
      contrast: text(product.contrast, 400, ''),
      offer: text(product.offer, 300, ''),
    },
    buyer: {
      summary: text(buyer.summary, 200, what),
      titles: buyerTitles,
    },
    segments,
    signals: {
      products,
      roles: {
        demand: list(roles.demand, 20, 60),
        leadership: list(roles.leadership, 20, 60),
        exclude: list(roles.exclude, 12, 40),
      },
      news: {
        query: text(signals.news && signals.news.query, 120, 'funding OR raises OR appoints OR hires'),
        leadershipTitles: leadershipTitles.length
          ? leadershipTitles
          : list(roles.leadership, 8, 60).concat(['chief executive', 'president', 'general manager']),
      },
    },
    signalCopy: copy,
    scoring: { weights, bands: DEFAULT_BANDS },
    messaging,
  };

  profile.kinds = kinds;
  profile.fingerprint = fingerprint({ ...profile, id: undefined });
  return profile;
}

function getProfile(id) {
  const found = BUILT_IN.find((p) => p.id === id);
  return found ? normalizeBuiltIn(found) : null;
}

function normalizeBuiltIn(raw) {
  const profile = normalizeProfile({ ...raw, kind: 'example' });
  // Built-in files keep their own ids and example labelling.
  profile.id = raw.id;
  profile.kind = 'example';
  profile.tagline = raw.tagline || profile.tagline;
  profile.fingerprint = fingerprint({ ...profile });
  return profile;
}

function listProfiles() {
  return BUILT_IN.map(normalizeBuiltIn);
}

function describeProfile(profile) {
  return {
    id: profile.id,
    name: profile.name,
    kind: profile.kind,
    tagline: profile.tagline,
    fingerprint: profile.fingerprint,
    product: profile.product,
    buyer: profile.buyer,
    segments: profile.segments,
    kinds: profile.kinds,
    counts: {
      products: profile.signals.products.length,
      demandRoles: profile.signals.roles.demand.length,
      leadershipRoles: profile.signals.roles.leadership.length,
    },
  };
}

module.exports = {
  SIZES,
  KINDS,
  DEFAULT_WEIGHTS,
  DEFAULT_BANDS,
  normalizeProfile,
  getProfile,
  listProfiles,
  describeProfile,
};
