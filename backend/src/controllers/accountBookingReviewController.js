const mongoose = require('mongoose');
const User = require('../models/User');
const AIAuditLog = require('../models/AIAuditLog');
const review = require('../services/accountBookingReview');
const notificationService = require('../services/notificationService');
const { emitNotification, emitToUser } = require('../sockets/notificationSocket');

exports.list = async (req, res, next) => {
  try {
    const abuseDetectionService = require('../services/abuseDetectionService');
    await abuseDetectionService.scanAndAutoBlockAbuse(req.app).catch(err => console.error('[ReviewList] Scan error:', err.message));
    const rows = await review.getBookingReviews();
    res.json({ success: true, data: rows });
  } catch (error) { next(error); }
};

exports.detail = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Customer not found.' });
    const abuseDetectionService = require('../services/abuseDetectionService');
    await abuseDetectionService.scanAndAutoBlockAbuse(req.app).catch(err => console.error('[ReviewDetail] Scan error:', err.message));
    const user = await User.findOne({ _id: req.params.id, role: 'customer' }).select('bookingRestriction').lean();
    if (!user) return res.status(404).json({ success: false, message: 'Customer not found.' });
    const [activity] = await review.getBookingReviews(user._id);
    res.json({
      success: true, data: {
        ...(activity || {
          cancelledOrders: 0, nearCutoffOrders: 0, flagged: false,
          totalCancelledOrders: 0, totalNearCutoffOrders: 0, lastFlaggedAt: null, samples: [],
        }),
        restriction: user.bookingRestriction,
        days: review.REVIEW_DAYS, nearCutoffMinutes: review.NEAR_CUTOFF_MINUTES,
        nearCutoffThreshold: review.NEAR_CUTOFF_ORDERS, repeatedThreshold: review.REPEATED_CANCELLATIONS,
      },
    });
  } catch (error) { next(error); }
};

exports.clearBookingCreationCooldown = async (req, res, next) => {
  try {
    const { id } = req.params;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!mongoose.isValidObjectId(id)) return res.status(404).json({ success: false, message: 'Customer not found.' });
    if (!reason || reason.length > 500) {
      return res.status(400).json({ success: false, message: 'Enter a reason of 1 to 500 characters.' });
    }

    const cleared = await mongoose.connection.transaction(async session => {
      const previous = await User.findOneAndUpdate(
        { _id: id, role: 'customer', 'bookingCreationState.blockedUntil': { $gt: Date.now() } },
        { $unset: { bookingCreationState: 1 } },
        { session, returnDocument: 'before', timestamps: false },
      ).select('+bookingCreationState').lean();
      if (!previous) return false;

      await AIAuditLog.create([{
        actorId: req.user._id,
        subjectId: previous._id,
        action: 'BOOKING_CREATION_COOLDOWN_CLEARED',
        metadata: {
          reason,
          previousBlockedAt: previous.bookingCreationState.blockedAt,
          previousBlockedUntil: previous.bookingCreationState.blockedUntil,
        },
      }], { session });
      return true;
    });
    if (!cleared) {
      return res.status(409).json({ success: false, code: 'BOOKING_COOLDOWN_NOT_ACTIVE', message: 'This customer has no active booking cooldown.' });
    }
    res.json({ success: true });
  } catch (error) { next(error); }
};

exports.setRestriction = async (req, res, next) => {
  try {
    const { blocked, reason, durationDays } = req.body || {};
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Customer not found.' });
    if (typeof blocked !== 'boolean' || typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500) {
      return res.status(400).json({ success: false, message: 'Enter a reason of 1 to 500 characters.' });
    }
    let bannedUntil = null;
    if (blocked && durationDays && Number(durationDays) > 0) {
      bannedUntil = new Date(Date.now() + Number(durationDays) * 24 * 60 * 60 * 1000);
    }
    const restriction = {
      blocked,
      reason: reason.trim(),
      changedAt: new Date(),
      changedBy: req.user._id,
      bannedUntil,
    };
    const user = await User.findOneAndUpdate({ _id: req.params.id, role: 'customer' },
      { $set: { bookingRestriction: restriction } }, { new: true, runValidators: true }).select('bookingRestriction').lean();
    if (!user) return res.status(404).json({ success: false, message: 'Customer not found.' });

    // Send in-app & socket notification to customer
    try {
      const io = req.app ? req.app.get('io') : null;
      const targetUserId = req.params.id;
      if (blocked) {
        let durationText = 'Duration: Permanent (until unlocked by Administrator).';
        if (durationDays && Number(durationDays) > 0 && bannedUntil) {
          const formattedDate = bannedUntil.toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' });
          durationText = `Duration: Temporary restriction for ${durationDays} days (until ${formattedDate}).`;
        }
        const notif = await notificationService.createForUser(
          targetUserId,
          {
            title: 'Booking Restricted',
            content: `Your booking privileges have been restricted by an administrator. Reason: ${reason.trim()}. ${durationText} Please contact support if you need assistance.`,
            type: 'ACCOUNT',
            priority: 'ERROR',
            metadata: {
              eventType: 'BOOKING_RESTRICTION_APPLIED',
              blocked: true,
              reason: reason.trim(),
              durationDays: Number(durationDays) || 0,
              bannedUntil,
            },
          },
          req.user._id
        );
        if (io && notif) {
          await emitNotification(io, targetUserId, notif);
          emitToUser(io, targetUserId, 'user:bookingRestriction', restriction);
        }

        // Send Email (Gmail) and Telegram alert to user
        const { notifyUserBan } = require('../services/userBanNotificationService');
        notifyUserBan({
          userId: targetUserId,
          reason: reason.trim(),
          durationDays: Number(durationDays) || 0,
          bannedUntil,
          banType: 'BOOKING_RESTRICTION',
        }).catch(err => console.error('[AccountBookingReview] Ban email/telegram error:', err.message));
      } else {
        const notif = await notificationService.createForUser(
          targetUserId,
          {
            title: 'Booking Restored',
            content: `Your booking privileges have been restored by an administrator. You can now create new bookings normally. Reason: ${reason.trim()}.`,
            type: 'ACCOUNT',
            priority: 'SUCCESS',
            metadata: {
              eventType: 'BOOKING_RESTRICTION_REMOVED',
              blocked: false,
              reason: reason.trim(),
            },
          },
          req.user._id
        );
        if (io && notif) {
          await emitNotification(io, targetUserId, notif);
          emitToUser(io, targetUserId, 'user:bookingRestriction', restriction);
        }

        // Send Email (Gmail) and Telegram unban notification to user
        const { notifyUserUnban } = require('../services/userBanNotificationService');
        notifyUserUnban({
          userId: targetUserId,
          reason: reason.trim(),
          unbanType: 'ADMIN_UNBLOCK_BOOKING',
        }).catch(err => console.error('[AccountBookingReview] Unban email/telegram error:', err.message));
      }
    } catch (notifErr) {
      console.error('[AccountBookingReview] Failed to deliver user notification:', notifErr.message);
    }

    res.json({ success: true, data: user.bookingRestriction });
  } catch (error) { next(error); }
};
