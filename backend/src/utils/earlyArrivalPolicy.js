const EARLY_ARRIVAL_CATEGORY = 'early_arrival';
const DEFAULT_EARLY_ARRIVAL_RULE = Object.freeze({
  graceMinutes: 15,
  roundingStep: 1000,
  tiers: Object.freeze([
    Object.freeze({ upToMinutes: 30, feeType: 'percent', value: 10 }),
    Object.freeze({ upToMinutes: 60, feeType: 'percent', value: 30 }),
    Object.freeze({ upToMinutes: null, feeType: 'percent', value: 100 }),
  ]),
});

function normalizeEarlyArrivalRule(input = DEFAULT_EARLY_ARRIVAL_RULE) {
  const fail = (message) => { throw Object.assign(new Error(message), { statusCode: 400 }); };
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Early arrival rule is required');
  const { graceMinutes, roundingStep, tiers } = input;
  if (!Number.isInteger(graceMinutes) || graceMinutes < 0 || graceMinutes > 1440) fail('Grace minutes must be a whole number from 0 to 1440');
  if (!Number.isInteger(roundingStep) || roundingStep < 1 || roundingStep > 100000) fail('Rounding step must be a whole number from 1 to 100000');
  if (!Array.isArray(tiers) || !tiers.length || tiers.length > 20) fail('Provide between 1 and 20 early arrival tiers');
  let previous = graceMinutes;
  const normalized = tiers.map((tier, index) => {
    if (!tier || typeof tier !== 'object') fail('Invalid early arrival tier');
    const { upToMinutes, feeType, value } = tier;
    if (index === tiers.length - 1) {
      if (upToMinutes !== null) fail('The last tier must cover all remaining arrival times');
    } else if (!Number.isInteger(upToMinutes) || upToMinutes <= previous || upToMinutes > 10080) {
      fail('Tier boundaries must increase after the grace period, up to 10080 minutes');
    }
    if (!['free', 'percent', 'fixed'].includes(feeType)) fail('Invalid early arrival fee type');
    if (!Number.isFinite(value) || value < 0 || value > (feeType === 'percent' ? 100 : 100000000)) fail('Invalid early arrival fee value');
    if (feeType === 'free' && value !== 0) fail('Free tiers must have a zero fee');
    if (feeType === 'fixed' && !Number.isInteger(value)) fail('Fixed fees must be whole VND amounts');
    previous = upToMinutes;
    return { upToMinutes, feeType, value };
  });
  return { graceMinutes, roundingStep, tiers: normalized };
}

module.exports = { EARLY_ARRIVAL_CATEGORY, DEFAULT_EARLY_ARRIVAL_RULE, normalizeEarlyArrivalRule };
