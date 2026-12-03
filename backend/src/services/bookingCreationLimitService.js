const Policy = require('../models/Policy');
const PolicyVersion = require('../models/PolicyVersion');
const User = require('../models/User');
const { BOOKING_LIMIT_CATEGORY, evaluateBookingCreation } = require('../utils/bookingCreationLimits');

async function getPublishedBookingCreationLimits(session = null) {
  const policy = await Policy.findOne({
    category: BOOKING_LIMIT_CATEGORY,
    status: 'published',
    deletedAt: null,
  }).select('currentVersionId').session(session).lean();
  if (!policy?.currentVersionId) return null;
  const version = await PolicyVersion.findById(policy.currentVersionId)
    .select('bookingCreationLimits').session(session).lean();
  return version?.bookingCreationLimits || null;
}

// Use the same transaction as the hold or booking so a failed creation doesn't spend quota.
// The user document serializes competing creations across all slots and server instances.
async function reserveBookingCreation(user, session) {
  if (user?.role !== 'customer') return null;
  const limits = await getPublishedBookingCreationLimits(session);
  if (!limits) return null;

  const account = await User.findById(user._id).select('+bookingCreationState').session(session).lean();
  if (!account) throw Object.assign(new Error('Account not found'), { statusCode: 404 });

  const state = account.bookingCreationState || {};
  const { blockedUntil, update } = evaluateBookingCreation(limits, state, Date.now());
  if (update) {
    await User.updateOne(
      { _id: user._id },
      { $set: { bookingCreationState: { ...state, ...update } } },
      { session, timestamps: false }
    );
  }
  return blockedUntil || null;
}

function sendBookingCreationLimit(res, blockedUntil) {
  const retryAt = new Date(blockedUntil);
  const displayTime = new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
  }).format(retryAt);
  res.set('Retry-After', String(Math.max(1, Math.ceil((blockedUntil - Date.now()) / 1000))));
  return res.status(429).json({
    success: false,
    code: 'BOOKING_CREATION_LIMIT_EXCEEDED',
    message: `Bạn đã đạt giới hạn tạo lượt đặt chỗ. Vui lòng thử lại sau ${displayTime} (giờ Việt Nam).`,
    data: { retryAt },
  });
}

module.exports = { getPublishedBookingCreationLimits, reserveBookingCreation, sendBookingCreationLimit };
