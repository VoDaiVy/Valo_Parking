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
  if (input.schemaVersion !== undefined && ![1, 2].includes(input.schemaVersion)) fail('Unsupported violation rule version');
  const packageRules = input.schemaVersion === 2;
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
    if (type.tierMode && !['elapsed_time', 'recurrence'].includes(type.tierMode)) fail('Invalid tier mode');
    const timed = type.tierMode === 'elapsed_time';
    let previous = timed ? -1 : 0;
    let monetaryKind = null, previousValue = 0;
    const tiers = type.tiers.map((tier, index) => {
      const threshold = timed
        ? integer(tier.afterMinutes, 0, 525600, 'Elapsed minutes')
        : integer(tier.fromOccurrence, 1, 10000, 'Occurrence');
      if (threshold <= previous || (index === 0 && threshold !== (timed ? 0 : 1)))
        fail(timed ? 'Time tiers must start at 0 and increase' : 'Recurrence tiers must start at 1 and increase');
      previous = threshold;
      const boundary = timed ? { afterMinutes: threshold } : { fromOccurrence: threshold };
      let result, kind, value;
      if (tier.chargeType === 'percentage') {
        value = integer(tier.rateBasisPoints, 1, 10000, 'Percentage rate'); kind = 'percentage';
        result = { ...boundary, chargeType: 'percentage', rateBasisPoints: value };
      } else {
        if (tier.chargeType && !['fixed', 'warning'].includes(tier.chargeType)) fail('Invalid charge type');
        value = integer(tier.amount, 0, 50000000, 'Amount');
        if (tier.chargeType === 'warning' && value !== 0) fail('Warning tiers cannot charge money');
        if (tier.chargeType === 'fixed' && value === 0) fail('Fixed tiers must charge a positive amount');
        if (value !== 0 && value < 10000) fail('Positive amount must be at least 10000 VND');
        kind = value === 0 ? 'warning' : 'fixed'; result = { ...boundary, amount: value };
      }
      if (timed) {
        if (kind === 'warning' && monetaryKind) fail('Warnings must precede monetary tiers');
        if (kind !== 'warning') {
          if (monetaryKind && monetaryKind !== kind) fail('Time tiers must use one monetary charge type');
          if (value < previousValue) fail('Time tier charges must not decrease');
          monetaryKind = kind; previousValue = value;
        }
      }
      return result;
    });
    let packageFields = {};
    if (packageRules) {
      const mode = type.packageVehicleMode || 'inherit';
      if (!['inherit', 'custom'].includes(mode)) fail('Invalid package vehicle mode');
      packageFields = { packageVehicleMode: mode };
      if (mode === 'custom') {
        if (type.tiers.some(tier => !tier.packageCharge || typeof tier.packageCharge !== 'object')) fail('Every package tier needs a charge');
        const normalized = normalizeViolationRule({ paymentWindowHours, repeatLookbackDays, evidenceMaxAgeMinutes,
          types: [{ code: type.code, tierMode: type.tierMode, gracePeriodMinutes, correctionWindowMinutes,
            tiers: type.tiers.map(tier => ({ ...tier.packageCharge,
            ...(timed ? { afterMinutes: tier.afterMinutes } : { fromOccurrence: tier.fromOccurrence }) })) }] });
        normalized.types[0].tiers.forEach((charge, index) => {
          const { afterMinutes, fromOccurrence, ...formula } = charge;
          void afterMinutes; void fromOccurrence;
          if (formula.chargeType === 'percentage') formula.percentageBase = 'NORMAL_TARIFF_PRE_PACKAGE';
          if (type.tiers[index].packageCharge.percentageBase && type.tiers[index].packageCharge.percentageBase !== 'NORMAL_TARIFF_PRE_PACKAGE') fail('Invalid package percentage base');
          tiers[index].packageCharge = formula;
        });
      } else if (type.tiers.some(tier => tier.packageCharge != null)) fail('Inherited package tiers cannot contain custom charges');
    } else if (type.packageVehicleMode !== undefined || type.tiers.some(tier => tier.packageCharge !== undefined)) fail('Package charges require schema version 2');
    return {
      code: type.code,
      ...packageFields,
      ...(type.tierMode ? { tierMode: type.tierMode } : {}),
      gracePeriodMinutes,
      correctionWindowMinutes,
      tiers,
    };
  });
  return {
    ...(input.schemaVersion !== undefined ? { schemaVersion: input.schemaVersion } : {}),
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
