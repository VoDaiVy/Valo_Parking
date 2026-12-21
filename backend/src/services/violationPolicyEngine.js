const { normalizeViolationRule } = require("../utils/parkingViolationPolicy");
function quoteViolation(ruleInput, code, priorOccurrences = 0) {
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
  const occurrence = priorOccurrences + 1;
  const tier = [...type.tiers]
    .reverse()
    .find((item) => item.fromOccurrence <= occurrence);
  return {
    code,
    occurrence,
    amount: tier.amount,
    warningOnly: tier.amount === 0,
    paymentWindowHours: rule.paymentWindowHours,
    correctionWindowMinutes: type.correctionWindowMinutes,
    gracePeriodMinutes: type.gracePeriodMinutes,
    evidenceMaxAgeMinutes: rule.evidenceMaxAgeMinutes,
    ruleSnapshot: rule,
  };
}
module.exports = { quoteViolation };
