module.exports = function requireBookingAccess(req, res, next) {
  if (req.user?.role === 'customer' && req.user.bookingRestriction?.blocked === true) {
    if (req.user.bookingRestriction.bannedUntil && new Date() >= new Date(req.user.bookingRestriction.bannedUntil)) {
      req.user.bookingRestriction.blocked = false;
      req.user.bookingRestriction.bannedUntil = null;
      req.user.bookingRestriction.changedAt = new Date();
      req.user.save().catch(err => console.error('[requireBookingAccess] Error unblocking expired ban:', err.message));

      const { notifyUserUnban } = require('../services/userBanNotificationService');
      notifyUserUnban({
        userId: req.user._id,
        reason: 'Temporary booking restriction expired',
        unbanType: 'EXPIRED_TEMPORARY_BAN',
      }).catch(err => console.error('[requireBookingAccess] Unban email/telegram error:', err.message));

      return next();
    }
    return res.status(403).json({
      success: false, code: 'ACCOUNT_BOOKING_RESTRICTED',
      message: 'New bookings are restricted for this account. Please contact support.',
    });
  }
  return next();
};
