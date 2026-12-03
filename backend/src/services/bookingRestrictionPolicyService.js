const mongoose = require('mongoose');
const Policy = require('../models/Policy');

const DEFAULT_DAILY_CANCELLATION_LIMIT = 5;
const DEFAULT_BOOKING_RESTRICTION_RULES = {
  cancellationLimit: DEFAULT_DAILY_CANCELLATION_LIMIT,
  banDays: null,
};

const normalizeCancellationLimit = (value, fallback = DEFAULT_DAILY_CANCELLATION_LIMIT) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 1000 ? number : fallback;
};

const getBookingRestrictionRules = async () => {
  if (mongoose.connection.readyState !== 1) {
    return DEFAULT_BOOKING_RESTRICTION_RULES;
  }
  const policy = await Policy.findOne({
    category: 'booking',
    controlsBookingRestrictions: true,
    status: 'published',
    deletedAt: null,
    currentVersionId: { $ne: null },
  })
    .populate('currentVersionId', 'bookingCancellationLimit bookingBanDays')
    .lean();

  return {
    cancellationLimit: normalizeCancellationLimit(policy?.currentVersionId?.bookingCancellationLimit),
    banDays: normalizeCancellationLimit(policy?.currentVersionId?.bookingBanDays, null),
  };
};

module.exports = {
  DEFAULT_DAILY_CANCELLATION_LIMIT,
  DEFAULT_BOOKING_RESTRICTION_RULES,
  getBookingRestrictionRules,
  normalizeCancellationLimit,
};
