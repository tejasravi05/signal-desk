'use strict';

const catalog = require('../data/companies.json');
const { enrichCompany } = require('../lib/enrich');
const { scoreAccount } = require('../lib/score');
const { writeSequence } = require('../lib/openers');
const { getProfile, normalizeProfile, listProfiles, describeProfile, SIZES } = require('../lib/profile');

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // profile fingerprint + slug -> { at, account }

function cacheGet(key) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.account;
  return null;
}

function cacheSet(key, account) {
  cache.set(key, { at: Date.now(), account });
  if (cache.size > 500) cache.clear();
}

/** A profile arrives either as a saved id or as a typed-in object. */
function resolveProfile(body, query) {
  const id = String((body && body.profileId) || (query && query.profile) || '');
  if (id) {
    const profile = getProfile(id);
    if (!profile) {
      const known = listProfiles().map((p) => p.id);
      throw Object.assign(new Error(`Unknown profile "${id}".`), { status: 400, extra: { profiles: known } });
    }
    return profile;
  }
  if (body && body.profile && typeof body.profile === 'object') {
    try {
      return normalizeProfile(body.profile);
    } catch (err) {
      throw Object.assign(new Error(err.message), { status: 400 });
    }
  }
  return listProfiles()[0];
}

function segmentOf(profile, segmentId) {
  const id = String(segmentId || '');
  if (!id) return profile.segments[0];
  return profile.segments.find((s) => s.id === id) || null;
}

function companiesForSegment(segment) {
  return catalog.companies
    .filter((c) => segment.sizes.includes(c.size))
    .map((c) => ({ ...c, segment: segment.id }));
}

async function getAccount(company, profile) {
  const key = `${profile.fingerprint}|${company.slug}`;
  const hit = cacheGet(key);
  if (hit) return hit;

  const enriched = await enrichCompany(company, profile);
  const scored = scoreAccount(enriched, profile);
  const { touches, openerMode } = await writeSequence(scored, profile);
  const account = {
    ...scored,
    opener: touches[0] ? touches[0].text : '',
    touches,
    openerMode,
  };
  cacheSet(key, account);
  return account;
}

function slugify(name) {
  return String(name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 40);
}

async function buildFor(companies, segmentMeta, profile) {
  const results = await Promise.all(
    companies.map(async (company) => {
      try {
        return await getAccount(company, profile);
      } catch (err) {
        return {
          slug: company.slug,
          name: company.name,
          segment: company.segment,
          status: 'error',
          score: 0,
          band: 'Not scored',
          signals: [],
          errors: [err.message],
          opener: '',
          touches: [],
        };
      }
    })
  );

  results.sort((a, b) => (b.score || 0) - (a.score || 0));

  const scored = results.filter((r) => r.status === 'ok').length;
  const unavailable = results.length - scored;

  return {
    generatedAt: new Date().toISOString(),
    profile: describeProfile(profile),
    segment: segmentMeta || null,
    openerMode: results.find((r) => r.openerMode)?.openerMode || 'template',
    counts: { requested: results.length, scored, unavailable },
    accounts: results,
  };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  try {
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const profile = resolveProfile(body, req.query);
      const segment = segmentOf(profile, body.segment) || profile.segments[0];

      const names = (body.companies || []).map((n) => String(n).trim()).filter(Boolean).slice(0, 12);
      if (names.length) {
        const known = new Map(catalog.companies.map((c) => [c.name.toLowerCase(), c]));
        const companies = names.map((name) => {
          const match = known.get(name.toLowerCase());
          if (match) return { ...match, segment: 'pasted' };
          return { slug: slugify(name), name, segment: 'pasted', size: null };
        });
        const payload = await buildFor(
          companies,
          {
            id: 'pasted',
            name: 'Pasted list',
            blurb: 'Companies you typed in. Each one is resolved against public job boards by slug.',
          },
          profile
        );
        res.status(200).json(payload);
        return;
      }

      const companies = companiesForSegment(segment);
      const payload = await buildFor(companies, segment, profile);
      res.status(200).json(payload);
      return;
    }

    const profile = resolveProfile(null, req.query);
    const segment = segmentOf(profile, req.query.segment);
    if (!segment) {
      res.status(400).json({
        error: `Unknown segment "${req.query.segment}" for this profile.`,
        segments: profile.segments,
      });
      return;
    }
    const companies = companiesForSegment(segment);
    const payload = await buildFor(companies, segment, profile);
    res.status(200).json(payload);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'enrichment failed', ...(err.extra || {}) });
  }
};

module.exports.SIZES = SIZES;
