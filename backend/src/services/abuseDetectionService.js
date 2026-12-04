const User = require('../models/User');
const Booking = require('../models/Booking');
const AIAuditLog = require('../models/AIAuditLog');
const Notification = require('../models/Notification');
const notificationService = require('./notificationService');
const bookingRestrictionPolicyService = require('./bookingRestrictionPolicyService');
const { emitToAdmins, emitNotification, emitToUser } = require('../sockets/notificationSocket');

const DAILY_CANCELLATION_LIMIT = bookingRestrictionPolicyService.DEFAULT_DAILY_CANCELLATION_LIMIT;
const UNPAID_ABANDONED_LIMIT = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

async function getBookingRestrictionRules() {
  try {
    return await bookingRestrictionPolicyService.getBookingRestrictionRules();
  } catch (error) {
    console.error('[AbuseDetection] Error loading booking cancellation policy, using default:', error.message);
    return bookingRestrictionPolicyService.DEFAULT_BOOKING_RESTRICTION_RULES;
  }
}

/**
 * Record an abuse incident, auto-block if required, log to AIAuditLog and alert admins.
 */
async function recordAbuseIncident({
  type,
  userId = null,
  ip = null,
  licensePlate = null,
  slotCode = null,
  reason,
  forceBlock = false,
  banDays = null,
  app = null,
  metadata = {},
}) {
  let user = null;
  let blocked = false;

  if (userId) {
    user = await User.findById(userId);
  }

  // Auto-block the account if forceBlock is true and user not yet blocked
  if (user && forceBlock && !user.bookingRestriction?.blocked) {
    const changedAt = new Date();
    user.bookingRestriction = {
      blocked: true,
      reason,
      changedAt,
      bannedUntil: banDays ? new Date(changedAt.getTime() + banDays * DAY_MS) : null,
    };
    await user.save();
    blocked = true;
  } else if (user?.bookingRestriction?.blocked) {
    blocked = true;
  }

  // 1. Record into AIAuditLog
  try {
    await AIAuditLog.create({
      actorId: userId || undefined,
      action: blocked ? `AUTO_BLOCK_${type}` : `ALERT_${type}`,
      subjectId: userId || undefined,
      toolName: 'AutoAbuseDetection',
      metadata: {
        type,
        reason,
        ip,
        licensePlate,
        slotCode,
        blocked,
        ...metadata,
      },
    });
  } catch (err) {
    console.error('[AbuseDetection] Error creating AIAuditLog:', err.message);
  }

  // 2. Create in-app Notification for Admin
  try {
    const adminNotification = await Notification.create({
      title: blocked ? '🚨 Tự động khóa tài khoản vi phạm' : '⚠️ Cảnh báo hành vi bất thường',
      content: `${reason}${licensePlate ? ` (Biển số: ${licensePlate})` : ''}${slotCode ? ` (Ô đỗ: ${slotCode})` : ''}`,
      type: 'VIOLATION',
      priority: blocked ? 'ERROR' : 'WARNING',
      targetType: 'ROLE_BASED',
      targetRoles: ['admin'],
      recipientCount: 1,
      metadata: {
        userId: userId ? String(userId) : null,
        userEmail: user?.email || null,
        type,
        licensePlate,
        slotCode,
        blocked,
      },
    });

    const io = app ? app.get('io') : null;
    if (io) {
      emitToAdmins(io, 'notification:admin:new', adminNotification);
    }
  } catch (err) {
    console.error('[AbuseDetection] Error creating Admin Notification:', err.message);
  }

  // 2b. Create in-app Notification and deliver to User if they were blocked
  if (userId && blocked) {
    try {
      const { bannedUntil, changedAt } = user.bookingRestriction;
      const durationDays = bannedUntil && changedAt
        ? Math.ceil((new Date(bannedUntil) - new Date(changedAt)) / DAY_MS)
        : null;
      const userNotification = await notificationService.createForUser(
        userId,
        {
          title: 'Booking Restricted',
          content: `${reason} Please contact support if you need assistance or wish to appeal.`,
          type: 'ACCOUNT',
          priority: 'ERROR',
          metadata: {
            eventType: 'AUTO_BOOKING_RESTRICTION',
            reason,
            type,
            blocked: true,
            bannedUntil,
          },
        }
      );
      const io = app ? app.get('io') : null;
      if (io && userNotification) {
        await emitNotification(io, userId, userNotification);
        emitToUser(io, userId, 'user:bookingRestriction', {
          blocked: true,
          reason,
          changedAt,
          bannedUntil,
        });
      }

      // Send Email (Gmail) and Telegram alert to user
      const { notifyUserBan } = require('./userBanNotificationService');
      notifyUserBan({
        userId,
        reason,
        durationDays,
        bannedUntil,
        banType: 'AUTO_BOOKING_RESTRICTION',
      }).catch(err => console.error('[AbuseDetection] Ban email/telegram error:', err.message));
    } catch (userNotifErr) {
      console.error('[AbuseDetection] Error creating User Notification:', userNotifErr.message);
    }
  }

  // 3. Emit real-time abuseAlert event directly to all online Admins
  const io = app ? app.get('io') : null;
  if (io) {
    emitToAdmins(io, 'admin:abuseAlert', {
      type,
      userId: userId ? String(userId) : null,
      userName: user?.username || user?.email || (ip ? `IP: ${ip}` : 'Unknown'),
      email: user?.email || null,
      licensePlate,
      slotCode,
      reason,
      blocked,
      timestamp: new Date(),
    });
  }

  return { blocked, user };
}

/**
 * Check if user exceeded cancellations in the same calendar day (> 5).
 * If yes -> auto-block account and alert admin.
 * If user was recently unblocked today by Admin, only count cancellations AFTER that unblock timestamp.
 */
async function checkCancellationAbuse(userId, app = null) {
  if (!userId) return false;
  const { cancellationLimit, banDays } = await getBookingRestrictionRules();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const user = await User.findById(userId).select('bookingRestriction').lean();
  let effectiveSince = startOfDay;
  if (user?.bookingRestriction && !user.bookingRestriction.blocked && user.bookingRestriction.changedAt) {
    const unblockTime = new Date(user.bookingRestriction.changedAt);
    if (unblockTime > startOfDay) {
      effectiveSince = unblockTime;
    }
  }

  const cancellationsCount = await Booking.countDocuments({
    userId,
    status: 'CANCELLED',
    cancelledAt: { $gte: effectiveSince },
  });

  if (cancellationsCount >= cancellationLimit) {
    await recordAbuseIncident({
      type: 'EXCESSIVE_CANCELLATIONS',
      userId,
      reason: `System auto-restriction: User repeatedly cancelled bookings >= ${cancellationLimit} times today (${cancellationsCount} times).`,
      forceBlock: true,
      banDays,
      app,
      metadata: { cancellationsCount, cancellationLimit, banDays },
    });
    return true;
  }
  return false;
}

/**
 * Check if user created multiple unpaid orders that expired / were cancelled.
 * If yes -> auto-block account and alert admin.
 * If user was recently unblocked by Admin within 24h, only count orders created AFTER unblock.
 */
async function checkUnpaidOrdersAbuse(userId, app = null) {
  if (!userId) return false;
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const user = await User.findById(userId).select('bookingRestriction').lean();
  let effectiveSince = since24h;
  if (user?.bookingRestriction && !user.bookingRestriction.blocked && user.bookingRestriction.changedAt) {
    const unblockTime = new Date(user.bookingRestriction.changedAt);
    if (unblockTime > since24h) {
      effectiveSince = unblockTime;
    }
  }

  const unpaidCancelledCount = await Booking.countDocuments({
    userId,
    status: 'CANCELLED',
    paymentMethod: 'vietqr',
    paidAt: null,
    createdAt: { $gte: effectiveSince },
  });

  if (unpaidCancelledCount >= UNPAID_ABANDONED_LIMIT) {
    await recordAbuseIncident({
      type: 'UNPAID_ABANDONED_ORDERS',
      userId,
      reason: `System auto-restriction: Multiple unpaid bookings created (${unpaidCancelledCount} abandoned orders in 24 hours).`,
      forceBlock: true,
      app,
      metadata: { unpaidCancelledCount },
    });
    return true;
  }
  return false;
}

/**
 * Record abnormal order creation rate.
 */
async function recordAbnormalOrderRate({ userId = null, ip = null, app = null, max = 15 }) {
  return recordAbuseIncident({
    type: 'ABNORMAL_BOOKING_RATE',
    userId,
    ip,
    reason: `Abnormal booking request frequency detected from ${userId ? 'user ' + userId : 'IP ' + ip}: excessive booking/hold requests (exceeded ${max} req/min).`,
    forceBlock: false,
    app,
  });
}

/**
 * Record deliberate wrong slot or duplicate in-lot check-in attempt.
 */
async function recordCheckInViolation({ type, userId = null, licensePlate = null, slotCode = null, reason, app = null }) {
  return recordAbuseIncident({
    type,
    userId,
    licensePlate,
    slotCode,
    reason,
    forceBlock: false,
    app,
  });
}

/**
 * Background scanner: periodically checks for abusers and expired bans.
 */
async function scanAndAutoBlockAbuse(app = null) {
  const now = new Date();
  const { cancellationLimit, banDays } = await getBookingRestrictionRules();
  const stats = {
    unblockedExpired: 0,
    blockedCancellations: 0,
    blockedUnpaid: 0,
  };

  // 1. Auto-unblock expired temporary bans
  try {
    const expiredUsers = await User.find({
      'bookingRestriction.blocked': true,
      'bookingRestriction.bannedUntil': { $ne: null, $lte: now },
    });
    for (const u of (expiredUsers || [])) {
      u.bookingRestriction.blocked = false;
      u.bookingRestriction.bannedUntil = null;
      u.bookingRestriction.changedAt = new Date();
      await u.save();
      stats.unblockedExpired++;
      try {
        await AIAuditLog.create({
          actorId: u._id,
          action: 'AUTO_UNBLOCK_EXPIRED',
          subjectId: u._id,
          toolName: 'AutoAbuseDetection',
          metadata: { reason: 'Temporary restriction expired' },
        });
      } catch {}

      // In-app Notification & Socket
      try {
        const unblockNotif = await notificationService.createForUser(
          u._id,
          {
            title: 'Booking Restriction Expired',
            content: 'Your temporary booking restriction has expired. Booking privileges have been automatically restored.',
            type: 'ACCOUNT',
            priority: 'SUCCESS',
            metadata: {
              eventType: 'BOOKING_RESTRICTION_EXPIRED',
              blocked: false,
            },
          }
        );
        const io = app ? app.get('io') : null;
        if (io && unblockNotif) {
          await emitNotification(io, u._id, unblockNotif);
          emitToUser(io, u._id, 'user:bookingRestriction', { blocked: false });
        }
      } catch (err) {
        console.error('[AbuseDetection] Error creating unblock notification:', err.message);
      }

      // Send Gmail & Telegram alert to user
      try {
        const { notifyUserUnban } = require('./userBanNotificationService');
        notifyUserUnban({
          userId: u._id,
          reason: 'Temporary booking restriction expired',
          unbanType: 'EXPIRED_TEMPORARY_BAN',
        }).catch(err => console.error('[AbuseDetection] Unban email/telegram error:', err.message));
      } catch (err) {
        console.error('[AbuseDetection] Error triggering notifyUserUnban:', err.message);
      }
    }
  } catch (err) {
    console.error('[AbuseDetection] Error unblocking expired users:', err.message);
  }

  // 2. Scan active cancellation abusers in today
  try {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const cancellationsToday = await Booking.aggregate([
      { $match: { status: 'CANCELLED', cancelledAt: { $gte: startOfToday }, userId: { $ne: null } } },
      { $group: { _id: '$userId', count: { $sum: 1 } } },
      { $match: { count: { $gte: cancellationLimit } } },
    ]);

    for (const item of (cancellationsToday || [])) {
      const user = await User.findById(item._id);
      if (user && !user.bookingRestriction?.blocked) {
        let countAfterUnblock = item.count;
        // If Admin unblocked this user today, only count cancellations that occurred AFTER unblock timestamp!
        if (user.bookingRestriction?.changedAt && new Date(user.bookingRestriction.changedAt) > startOfToday) {
          countAfterUnblock = await Booking.countDocuments({
            userId: item._id,
            status: 'CANCELLED',
            cancelledAt: { $gte: new Date(user.bookingRestriction.changedAt) },
          });
        }

        if (countAfterUnblock >= cancellationLimit) {
          await recordAbuseIncident({
            type: 'EXCESSIVE_CANCELLATIONS',
            userId: item._id,
            reason: `System auto-restriction: User repeatedly cancelled bookings >= ${cancellationLimit} times today (${countAfterUnblock} times).`,
            forceBlock: true,
            banDays,
            app,
            metadata: { cancellationsCount: countAfterUnblock, cancellationLimit, banDays },
          });
          stats.blockedCancellations++;
        }
      }
    }
  } catch (err) {
    console.error('[AbuseDetection] Error scanning cancellation abusers:', err.message);
  }

  // 3. Scan unpaid expired bookings abusers in last 24h
  try {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const unpaidOrders = await Booking.aggregate([
      {
        $match: {
          status: 'CANCELLED',
          cancelledAt: { $gte: since24h },
          userId: { $ne: null },
          paymentMethod: 'vietqr',
          paidAt: null,
        },
      },
      { $group: { _id: '$userId', count: { $sum: 1 } } },
      { $match: { count: { $gte: UNPAID_ABANDONED_LIMIT } } },
    ]);

    for (const item of (unpaidOrders || [])) {
      const user = await User.findById(item._id);
      if (user && !user.bookingRestriction?.blocked) {
        let countAfterUnblock = item.count;
        // If Admin unblocked this user within last 24h, only count unpaid orders created AFTER unblock timestamp!
        if (user.bookingRestriction?.changedAt && new Date(user.bookingRestriction.changedAt) > since24h) {
          countAfterUnblock = await Booking.countDocuments({
            userId: item._id,
            status: 'CANCELLED',
            paymentMethod: 'vietqr',
            paidAt: null,
            createdAt: { $gte: new Date(user.bookingRestriction.changedAt) },
          });
        }

        if (countAfterUnblock >= UNPAID_ABANDONED_LIMIT) {
          await recordAbuseIncident({
            type: 'UNPAID_ABANDONED_ORDERS',
            userId: item._id,
            reason: `System auto-restriction: Multiple unpaid bookings created (${countAfterUnblock} orders in 24 hours).`,
            forceBlock: true,
            app,
            metadata: { unpaidCount: countAfterUnblock },
          });
          stats.blockedUnpaid++;
        }
      }
    }
  } catch (err) {
    console.error('[AbuseDetection] Error scanning unpaid order abusers:', err.message);
  }

  return stats;
}

module.exports = {
  recordAbuseIncident,
  checkCancellationAbuse,
  checkUnpaidOrdersAbuse,
  recordAbnormalOrderRate,
  recordCheckInViolation,
  scanAndAutoBlockAbuse,
  DAILY_CANCELLATION_LIMIT,
  UNPAID_ABANDONED_LIMIT,
};
