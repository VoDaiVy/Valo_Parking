export const createDefaultEarlyArrivalRule = () => ({
  graceMinutes: 15,
  roundingStep: 1000,
  tiers: [
    { upToMinutes: 30, feeType: 'percent', value: 10 },
    { upToMinutes: 60, feeType: 'percent', value: 30 },
    { upToMinutes: null, feeType: 'percent', value: 100 },
  ],
});

export function validateEarlyArrivalRule(rule) {
  if (!rule || rule.graceMinutes === '' || !Number.isInteger(Number(rule.graceMinutes)) || Number(rule.graceMinutes) < 0 || Number(rule.graceMinutes) > 1440) return false;
  if (rule.roundingStep === '' || !Number.isInteger(Number(rule.roundingStep)) || Number(rule.roundingStep) < 1 || Number(rule.roundingStep) > 100000) return false;
  if (!Array.isArray(rule.tiers) || !rule.tiers.length || rule.tiers.length > 20) return false;
  let previous = Number(rule.graceMinutes);
  return rule.tiers.every((tier, index) => {
    const last = index === rule.tiers.length - 1;
    if (last ? tier.upToMinutes !== null : tier.upToMinutes === '' || tier.upToMinutes === null || !Number.isInteger(Number(tier.upToMinutes)) || Number(tier.upToMinutes) <= previous || Number(tier.upToMinutes) > 10080) return false;
    previous = Number(tier.upToMinutes);
    return ['free', 'percent', 'fixed'].includes(tier.feeType) && tier.value !== '' && Number.isFinite(Number(tier.value)) && Number(tier.value) >= 0 && Number(tier.value) <= (tier.feeType === 'percent' ? 100 : 100000000) && (tier.feeType !== 'fixed' || Number.isInteger(Number(tier.value))) && (tier.feeType !== 'free' || Number(tier.value) === 0);
  });
}

