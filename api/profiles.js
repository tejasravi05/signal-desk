'use strict';

const { listProfiles, describeProfile, SIZES } = require('../lib/profile');
const catalog = require('../data/companies.json');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=300');
  const profiles = listProfiles();
  res.status(200).json({
    profiles: profiles.map((p) => ({
      ...describeProfile(p),
      messaging: p.messaging,
      signalCopy: p.signalCopy,
      scoring: p.scoring,
      signals: p.signals,
    })),
    sizes: SIZES.map((id) => {
      const meta = catalog.sizes.find((s) => s.id === id) || { id, name: id, blurb: '' };
      return {
        ...meta,
        count: catalog.companies.filter((c) => c.size === id).length,
      };
    }),
    catalogSize: catalog.companies.length,
    catalogNote: catalog.note,
  });
};
