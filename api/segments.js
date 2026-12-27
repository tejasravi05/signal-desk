'use strict';

const catalog = require('../data/companies.json');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).json({ segments: catalog.segments });
};
