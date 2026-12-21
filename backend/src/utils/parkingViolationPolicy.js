const PARKING_VIOLATION_CATEGORY = "parking_violation";
const TYPES = [
  "WRONG_SLOT",
  "RESTRICTED_SLOT",
  "DOUBLE_PARKING",
  "BLOCKED_ACCESS",
];
const createDefaultViolationRule = () => ({
  paymentWindowHours: 72,
  repeatLookbackDays: 30,
  evidenceMaxAgeMinutes: 5,
  types: TYPES.map((code) => ({
    code,
    gracePeriodMinutes: 5,
    correctionWindowMinutes: 10,
    tiers: [{ fromOccurrence: 1, amount: 0 }],
  })),
});
function normalizeViolationRule(input = createDefaultViolationRule()) {
  const fail = (message) => {
    throw Object.assign(new Error(message), { statusCode: 400 });
  };
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail("Violation rule is required");
  const integer = (v, min, max, label) => {
    if (!Number.isInteger(v) || v < min || v > max) fail(label + " is invalid");
    return v;
  };
  const paymentWindowHours = integer(
    input.paymentWindowHours,
    1,
    8760,
    "Payment window",
  );
  const repeatLookbackDays = integer(
    input.repeatLookbackDays,
    1,
    3650,
    "Repeat window",
  );
  const evidenceMaxAgeMinutes = integer(
    input.evidenceMaxAgeMinutes,
    1,
    60,
    "Evidence freshness",
  );
  if (
    !Array.isArray(input.types) ||
    !input.types.length ||
    input.types.length > TYPES.length
  )
    fail("Provide supported violation types");
  const seen = new Set();
  const types = input.types.map((type) => {
    if (!type || !TYPES.includes(type.code) || seen.has(type.code))
      fail("Invalid or duplicate violation type");
    seen.add(type.code);
    const gracePeriodMinutes = integer(
      type.gracePeriodMinutes,
      0,
      1440,
      "Grace period",
    );
    const correctionWindowMinutes = integer(
      type.correctionWindowMinutes,
      0,
      1440,
      "Correction window",
    );
    if (
      !Array.isArray(type.tiers) ||
      !type.tiers.length ||
      type.tiers.length > 20
    )
      fail("Provide 1 to 20 recurrence tiers");
    let previous = 0;
    const tiers = type.tiers.map((tier, index) => {
      const fromOccurrence = integer(
        tier.fromOccurrence,
        1,
        10000,
        "Occurrence",
      );
      if (fromOccurrence <= previous || (index === 0 && fromOccurrence !== 1))
        fail("Recurrence tiers must start at 1 and increase");
      previous = fromOccurrence;
      const amount = integer(tier.amount, 0, 50000000, "Amount");
      if (amount !== 0 && amount < 10000)
        fail("Positive amount must be at least 10000 VND");
      return { fromOccurrence, amount };
    });
    return {
      code: type.code,
      gracePeriodMinutes,
      correctionWindowMinutes,
      tiers,
    };
  });
  return {
    paymentWindowHours,
    repeatLookbackDays,
    evidenceMaxAgeMinutes,
    types,
  };
}
module.exports = {
  PARKING_VIOLATION_CATEGORY,
  TYPES,
  createDefaultViolationRule,
  normalizeViolationRule,
};
