const codes = ['WRONG_SLOT', 'RESTRICTED_SLOT', 'DOUBLE_PARKING', 'BLOCKED_ACCESS'];
export const defaultViolationRule = () => ({ paymentWindowHours: 72, repeatLookbackDays: 30, evidenceMaxAgeMinutes: 5, types: codes.map(code => ({ code, gracePeriodMinutes: 5, correctionWindowMinutes: 10, tiers: [{ fromOccurrence: 1, amount: 0 }] })) });
