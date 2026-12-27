'use strict';

const catalog = require('../data/companies.json');
const { enrichCompany } = require('../lib/enrich');
const { scoreAccount } = require('../lib/score');
const { writeSequence } = require('../lib/openers');

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // slug -> { at, account }

function segmentById(id) {
  return catalog.segments.find((s) => s.id === id);
}

async function getAccount(company) {
  const hit = cache.get(company.slug);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.account;

  const enriched = await enrichCompany(company);
  const scored = scoreAccount(enriched);
  const { touches, openerMode } = await writeSequence(scored);
  const account = {
    ...scored,
    opener: touches[0] ? touches[0].text : '',
    touches,
    openerMode,
  };
  cache.set(company.slug, { at: Date.now(), account });
  return account;
}

function slugify(name) {
  return String(name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 40);
}

async function buildFor(companies, segmentMeta) {
  const results = await Promise.all(
    companies.map(async (company) => {
      try {
        return await getAccount(company);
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
      const names = (body.companies || []).map((n) => String(n).trim()).filter(Boolean).slice(0, 12);
      if (!names.length) {
        res.status(400).json({ error: 'Send { "companies": ["name", ...] } with at least one company.' });
        return;
      }
      const known = new Map(catalog.companies.map((c) => [c.name.toLowerCase(), c]));
      const companies = names.map((name) => {
        const match = known.get(name.toLowerCase());
        if (match) return match;
        return { slug: slugify(name), name, segment: 'pasted' };
      });
      const payload = await buildFor(companies, {
        id: 'pasted',
        name: 'Pasted list',
        blurb: 'Companies you typed in. Each one is resolved against public job boards by slug.',
      });
      res.status(200).json(payload);
      return;
    }

    const segmentId = String(req.query.segment || 'enterprise');
    const segment = segmentById(segmentId);
    if (!segment) {
      res.status(400).json({ error: `Unknown segment "${segmentId}".`, segments: catalog.segments });
      return;
    }
    const companies = catalog.companies.filter((c) => c.segment === segmentId);
    const payload = await buildFor(companies, segment);
    res.status(200).json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message || 'enrichment failed' });
  }
};
