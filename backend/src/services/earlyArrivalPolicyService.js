const Policy = require('../models/Policy');
const PolicyVersion = require('../models/PolicyVersion');
const { EARLY_ARRIVAL_CATEGORY, normalizeEarlyArrivalRule } = require('../utils/earlyArrivalPolicy');

async function getEffectiveEarlyArrivalPolicy(now = new Date()) {
  const policy = await Policy.findOne({ category: EARLY_ARRIVAL_CATEGORY, status: 'published', deletedAt: null }).select('_id').lean();
  const version = policy ? await PolicyVersion.findOne({
    policyId: policy._id,
    status: 'published',
    effectiveDate: { $lte: now },
  }).sort({ effectiveDate: -1, versionNumber: -1 }).lean() : null;
  return {
    rule: normalizeEarlyArrivalRule(version?.earlyArrivalRule || undefined),
    policyVersionId: version?._id || null,
  };
}

module.exports = { getEffectiveEarlyArrivalPolicy };
