'use strict';

/**
 * Kept for anything pointing at the old endpoint: the segment list for one
 * profile, defaulting to the first saved profile.
 */

const { listProfiles, getProfile, describeProfile } = require('../lib/profile');

module.exports = async function handler(req, res) {
  const id = String(req.query.profile || '');
  const profile = (id && getProfile(id)) || listProfiles()[0];
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).json({
    profile: describeProfile(profile),
    segments: profile.segments,
  });
};
