const BOOKING_LIMIT_CATEGORY = 'booking_limits';
const BOOKING_LIMIT_FIELDS = {
  maxRequests: { defaultValue: 10, max: 1000 },
  windowMinutes: { defaultValue: 120, max: 10080 },
  cooldownMinutes: { defaultValue: 30, max: 10080 },
};

function normalizeBookingCreationLimits(input = {}) {
  return Object.fromEntries(Object.entries(BOOKING_LIMIT_FIELDS).map(([key, { defaultValue, max }]) => {
    const raw = input[key];
    const value = raw === undefined ? defaultValue : Number(raw);
    if ((raw !== undefined && !['string', 'number'].includes(typeof raw)) ||
        !Number.isInteger(value) || value < 1 || value > max) {
      throw Object.assign(new Error(`${key} must be a whole number between 1 and ${max}`), { statusCode: 400 });
    }
    return [key, value];
  }));
}

const MINUTE_MS = 60_000;

function evaluateBookingCreation(limits, state, now) {
  if (state.blockedUntil > now) return { blockedUntil: state.blockedUntil };

  const cutoff = now - limits.windowMinutes * MINUTE_MS;
  const acceptedAt = state.acceptedAt || [];
  if (acceptedAt.filter((timestamp) => timestamp > cutoff).length >= limits.maxRequests) {
    const blockedUntil = now + limits.cooldownMinutes * MINUTE_MS;
    return { blockedUntil, update: { blockedAt: now, blockedUntil } };
  }

  const retentionCutoff = now - BOOKING_LIMIT_FIELDS.windowMinutes.max * MINUTE_MS;
  return {
    update: {
      blockedAt: null,
      blockedUntil: null,
      acceptedAt: [...acceptedAt.filter((timestamp) => timestamp > retentionCutoff), now]
        .slice(-BOOKING_LIMIT_FIELDS.maxRequests.max),
    },
  };
}

module.exports = { BOOKING_LIMIT_CATEGORY, BOOKING_LIMIT_FIELDS, normalizeBookingCreationLimits, evaluateBookingCreation };
