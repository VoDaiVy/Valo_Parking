const { normalizeViolationRule } = require("../utils/parkingViolationPolicy");
function quoteViolation(ruleInput, code, priorOccurrences = 0, elapsedMinutes = 0) {
  const rule = normalizeViolationRule(ruleInput);
  if (!Number.isInteger(priorOccurrences) || priorOccurrences < 0)
    throw Object.assign(new Error("Invalid recurrence count"), {
      statusCode: 400,
    });
  const type = rule.types.find((item) => item.code === code);
  if (!type)
    throw Object.assign(new Error("No applicable violation rule"), {
      statusCode: 409,
    });
  if (!Number.isFinite(elapsedMinutes) || elapsedMinutes < 0) throw Object.assign(new Error('Invalid elapsed minutes'), { statusCode: 400 });
  const timed = type.tierMode === 'elapsed_time';
  const occurrence = priorOccurrences + 1;
  const tier = [...type.tiers]
    .reverse()
    .find((item) => timed ? item.afterMinutes <= elapsedMinutes : item.fromOccurrence <= occurrence);
  const tierIndex = type.tiers.indexOf(tier);
  return {
    code,
    ...(timed ? { tierMode: type.tierMode, tierIndex, afterMinutes: tier.afterMinutes, nextAfterMinutes: type.tiers[tierIndex + 1]?.afterMinutes ?? null } : {}),
    occurrence,
    amount: tier.chargeType === "percentage" ? null : tier.amount,
    ...(tier.chargeType === "percentage" ? { chargeType: "percentage", rateBasisPoints: tier.rateBasisPoints, deferred: true } : {}),
    warningOnly: tier.amount === 0,
    paymentWindowHours: rule.paymentWindowHours,
    correctionWindowMinutes: type.correctionWindowMinutes,
    gracePeriodMinutes: type.gracePeriodMinutes,
    evidenceMaxAgeMinutes: rule.evidenceMaxAgeMinutes,
    ruleSnapshot: rule,
  };
}
module.exports = { quoteViolation };
