const mongoose = require('mongoose');
const Session = require('../models/Session');
const Booking = require('../models/Booking');
const notifTriggers = require('./notificationTriggers');
const contractService = require('./contractService');
const bookingRefundService = require('./bookingRefundService');
const { emitToUser } = require('../sockets/notificationSocket');
const voucherService = require('./voucherService');

const CHECK_INTERVAL_MS = 60 * 1000; // 1 minute
const CONTRACT_EXPIRATION_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours
const LOW_BALANCE_THRESHOLD = 30000; // 30,000 VND
const NO_SHOW_GRACE_MS = 15 * 60 * 1000;
const CHECKIN_REMINDER_MINUTES = [15, 30];
const BOOKING_END_REMINDER_MINUTES = [5, 15, 30];

let schedulerInterval = null;
let contractSchedulerInterval = null;
function getUpcomingMilestone(targetTime, now = new Date(), milestones = []) {
  const target = new Date(targetTime);
  const current = new Date(now);
  const remainingMs = target.getTime() - current.getTime();

  if (
    Number.isNaN(target.getTime()) ||
    Number.isNaN(current.getTime()) ||
    remainingMs <= 0
  ) {
    return null;
  }

  return [...milestones]
    .sort((left, right) => left - right)
    .find((minutes) => remainingMs <= minutes * 60 * 1000) || null;
}

function toBookingNotificationDetails(booking) {
  return {
    bookingId: String(booking._id),
    slotInfo: booking.parkingSlot,
    scheduledStart: booking.scheduledStart,
    scheduledEnd: booking.scheduledEnd,
  };
}

function emitBookingChanged(app, booking) {
  if (!app || !booking?.userId) return;

  try {
    const io = app.get('io');
    if (!io) return;

    emitToUser(io, booking.userId, 'booking:changed', {
      bookingId: String(booking._id),
      status: booking.status,
      slotCode: booking.parkingSlot,
      floorId: booking.floorId ? String(booking.floorId) : null,
    });
  } catch (error) {
    console.error(
      `[ParkingScheduler] Failed to emit booking change ${booking._id}:`,
      error.message
    );
  }
}

async function isBookingScheduleCurrent(booking, status, scheduleField) {
  return Boolean(
    await Booking.exists({
      _id: booking._id,
      status,
      [scheduleField]: booking[scheduleField],
    })
  );
}

/**
 * Kiểm tra các phiên đặt chỗ (Booking) ngầm để hủy, hết hạn hoặc hoàn tất sớm
 */
async function checkBookings(app) {
  try {
    const now = new Date();

    // 1. Tự động hủy các booking PENDING VietQR quá 15 phút chưa thanh toán
    const fifteenMinsAgo = new Date(now.getTime() - 15 * 60 * 1000);
    const staleUsers = await Booking.find({
      status: 'PENDING',
      paymentMethod: 'vietqr',
      vietqrHoldId: { $exists: false },
      createdAt: { $lt: fifteenMinsAgo },
      userId: { $ne: null }
    }).distinct('userId');

    let pendingVoucherBookings = [];
    try {
      pendingVoucherBookings = await Booking.find({
        status: 'PENDING',
        paymentMethod: 'vietqr',
        vietqrHoldId: { $exists: false },
        createdAt: { $lt: fifteenMinsAgo },
        'paymentBreakdownSnapshot.voucherId': { $ne: null },
      }).select('_id').lean();
    } catch (error) {
      console.error('[Loyalty] Could not load stale voucher reservations:', error.message);
    }
    const pendingCancelResult = await Booking.updateMany(
      {
        status: 'PENDING',
        paymentMethod: 'vietqr',
        vietqrHoldId: { $exists: false },
        createdAt: { $lt: fifteenMinsAgo }
      },
      { status: 'CANCELLED' }
    );
    await Promise.all(pendingVoucherBookings.map(({ _id }) => (
      voucherService.releaseVoucherReservation({ bookingId: _id })
    )));
    if (pendingCancelResult.modifiedCount > 0) {
      console.log(`[ParkingScheduler] Đã tự động hủy ${pendingCancelResult.modifiedCount} đặt chỗ chờ thanh toán VietQR.`);
      // Kiểm tra hành vi tạo nhiều đơn ảo không thanh toán
      if (staleUsers.length > 0) {
        const abuseDetectionService = require('./abuseDetectionService');
        for (const uid of staleUsers) {
          abuseDetectionService.checkUnpaidOrdersAbuse(uid, app).catch(err => {
            console.error('[AbuseDetection] Error checking unpaid orders abuse:', err.message);
          });
        }
      }
    }

    // 2. Nhắc check-in trước giờ bắt đầu (30/15 phút).
    // Dedup key của notification có cả bookingId, milestone và scheduledStart,
    // nên scheduler chạy mỗi phút vẫn chỉ gửi một lần cho mỗi mốc/lịch đặt.
    const upcomingCheckins = await Booking.find({
      status: 'PAID',
      userId: { $ne: null },
      scheduledStart: {
        $gt: now,
        $lte: new Date(now.getTime() + 30 * 60 * 1000),
      },
    }).lean();

    for (const booking of upcomingCheckins) {
      const milestone = getUpcomingMilestone(
        booking.scheduledStart,
        now,
        CHECKIN_REMINDER_MINUTES
      );

      if (
        milestone &&
        await isBookingScheduleCurrent(booking, 'PAID', 'scheduledStart')
      ) {
        await notifTriggers.notifyBookingCheckinReminder(
          app,
          booking.userId,
          toBookingNotificationDetails(booking),
          milestone
        );
      }
    }

    // 3. PAID -> EXPIRED khi trễ check-in từ 15 đến dưới 30 phút.
    // findOneAndUpdate kèm status guard đảm bảo chỉ một scheduler đổi trạng thái.
    const gracePeriodLimit = new Date(now.getTime() - 15 * 60 * 1000);
    const cancelPeriodLimit = new Date(now.getTime() - 30 * 60 * 1000);
    const expiredBookingCandidates = await Booking.find({
      status: 'PAID',
      scheduledStart: { $gt: cancelPeriodLimit, $lte: gracePeriodLimit }
    }).select('_id').lean();

    for (const candidate of expiredBookingCandidates) {
      const booking = await Booking.findOneAndUpdate(
        {
          _id: candidate._id,
          status: 'PAID',
          scheduledStart: { $gt: cancelPeriodLimit, $lte: gracePeriodLimit },
        },
        { $set: { status: 'EXPIRED' } },
        { new: true }
      );
      if (!booking) continue;

      console.log(`[ParkingScheduler] Đặt chỗ ${booking._id} của xe ${booking.licensePlate} đã hết hạn check-in (15 phút).`);

      if (booking.userId) {
        await notifTriggers.notifyBookingCheckinExpired(
          app,
          booking.userId,
          toBookingNotificationDetails(booking)
        );
      }
      emitBookingChanged(app, booking);
    }

    // 4. PAID/EXPIRED -> CANCELLED khi no-show từ 30 phút.
    // Cho phép PAID để tự phục hồi nếu scheduler từng dừng qua mốc EXPIRED.
    // Refund và đổi trạng thái cùng nằm trong transaction/idempotency settlement.
    const noShowBookingCandidates = await Booking.find({
      status: { $in: ['PAID', 'EXPIRED'] },
      scheduledStart: { $lte: cancelPeriodLimit }
    }).lean();

    for (const candidate of noShowBookingCandidates) {
      try {
        const refundBreakdown = await bookingRefundService.quoteNoShow(candidate);
        const result = await bookingRefundService.settleBookingEvent({
          app,
          bookingId: candidate._id,
          eventKey: `booking:${candidate._id}:no-show`,
          eventType: 'no_show',
          calculation: refundBreakdown,
          description: `Settle no-show booking ${candidate._id}`,
          applyState: async ({ booking: currentBooking }) => {
            const isStillNoShow =
              ['PAID', 'EXPIRED'].includes(currentBooking.status) &&
              new Date(currentBooking.scheduledStart).getTime() <= cancelPeriodLimit.getTime();

            if (!isStillNoShow) {
              throw Object.assign(new Error('Booking is no longer eligible for no-show cancellation'), {
                statusCode: 409,
              });
            }
            currentBooking.status = 'CANCELLED';
          },
        });
        const booking = result.booking;


        console.log(`[ParkingScheduler] Đặt chỗ ${booking._id} của xe ${booking.licensePlate} bị hủy hoàn toàn do trễ quá 30 phút.`);

        if (booking.userId) {
          await notifTriggers.notifyBookingNoShowCancelled(
            app,
            booking.userId,
            toBookingNotificationDetails(booking)
          );
        }
        emitBookingChanged(app, booking);
      } catch (error) {
        console.error(`[ParkingScheduler] Failed to settle no-show booking ${candidate._id}:`, error);
      }
    }

    // 5. Nhắc booking ACTIVE trước scheduledEnd (30/15/5 phút) và khi hết giờ.
    const activeBookingsEndingSoon = await Booking.find({
      status: 'ACTIVE',
      userId: { $ne: null },
      scheduledEnd: {
        $gt: now,
        $lte: new Date(now.getTime() + 30 * 60 * 1000),
      },
    }).lean();

    for (const booking of activeBookingsEndingSoon) {
      const milestone = getUpcomingMilestone(
        booking.scheduledEnd,
        now,
        BOOKING_END_REMINDER_MINUTES
      );

      if (
        milestone &&
        await isBookingScheduleCurrent(booking, 'ACTIVE', 'scheduledEnd')
      ) {
        await notifTriggers.notifyBookingEndingSoon(
          app,
          booking.userId,
          toBookingNotificationDetails(booking),
          milestone
        );
      }
    }

    const activeBookingsPastEnd = await Booking.find({
      status: 'ACTIVE',
      userId: { $ne: null },
      scheduledEnd: { $lte: now },
    }).lean();

    for (const booking of activeBookingsPastEnd) {
      if (await isBookingScheduleCurrent(booking, 'ACTIVE', 'scheduledEnd')) {
        await notifTriggers.notifyBookingTimeExpired(
          app,
          booking.userId,
          toBookingNotificationDetails(booking)
        );
      }
    }

    // 6. Hoàn tất Booking PAUSED nếu còn ít hơn 30 phút để quay lại.
    // Giữ nguyên refund engine/policy mới nhất của TrainAI_Vy.
    const limitTimeForPaused = new Date(now.getTime() + 30 * 60 * 1000);
    const pausedBookingsToComplete = await Booking.find({
      status: 'PAUSED',
      scheduledEnd: { $lt: limitTimeForPaused }
    }).lean();

    for (const candidate of pausedBookingsToComplete) {
      try {
        const refundBreakdown = await bookingRefundService.quoteEarlyCheckout(
          candidate,
          null,
          now
        );
        const result = await bookingRefundService.settleBookingEvent({
          app,
          bookingId: candidate._id,
          eventKey: `booking:${candidate._id}:early-checkout`,
          eventType: 'paused_completion',
          calculation: refundBreakdown,
          description: `Settle paused booking ${candidate._id}`,
          applyState: async ({ booking: currentBooking }) => {
            const isStillCompletable =
              currentBooking.status === 'PAUSED' &&
              new Date(currentBooking.scheduledEnd).getTime() < limitTimeForPaused.getTime();

            if (!isStillCompletable) {
              throw Object.assign(new Error('Booking is no longer eligible for paused completion'), {
                statusCode: 409,
              });
            }
            currentBooking.status = 'COMPLETED';
          },
        });
        const booking = result.booking;


        emitBookingChanged(app, booking);
        console.log(`[ParkingScheduler] Booking PAUSED ${booking._id} tự động chuyển sang COMPLETED do hết thời gian chờ quay lại.`);
      } catch (refundErr) {
        console.error(`[ParkingScheduler] Lỗi hoàn phí tự động cho booking PAUSED ${candidate._id}:`, refundErr.message);
      }
    }
  } catch (err) {
    console.error('[ParkingScheduler] Lỗi checkBookings:', err.message);
  }
}

async function checkActiveSessions(app) {
  try {
    const activeSessions = await Session.find({
      status: 'active',
      userId: { $ne: null }, // Only notify registered users
      expectedDurationHours: { $gt: 0 },
      type: { $ne: 'BOOKING' },
    }).lean();

    if (activeSessions.length === 0) return;

    const now = new Date();

    for (const session of activeSessions) {
      try {
        const checkInTime = new Date(session.checkInTime);
        const expectedEndTime = new Date(
          checkInTime.getTime() + session.expectedDurationHours * 60 * 60 * 1000
        );
        const remainingMs = expectedEndTime.getTime() - now.getTime();
        const remainingMinutes = Math.ceil(remainingMs / (60 * 1000));

        const userId = session.userId.toString();
        const sessionId = session._id.toString();

        // ── Expired ──
        if (remainingMinutes <= 0) {
          await notifTriggers.notifyParkingExpired(app, userId, sessionId);
          continue;
        }

        // ── 5 minutes warning ──
        if (remainingMinutes === 5) {
          await notifTriggers.notifyParkingTimeWarning(app, userId, sessionId, 5);
          continue;
        }

        // ── 15 minutes warning ──
        if (remainingMinutes === 15) {
          await notifTriggers.notifyParkingTimeWarning(app, userId, sessionId, 15);
          continue;
        }

        // ── 30 minutes warning ──
        if (remainingMinutes === 30) {
          await notifTriggers.notifyParkingTimeWarning(app, userId, sessionId, 30);
          continue;
        }
      } catch (sessionErr) {
        console.error(
          `[ParkingScheduler] Error processing session ${session._id}:`,
          sessionErr.message
        );
      }
    }
  } catch (err) {
    console.error('[ParkingScheduler] Error checking active sessions:', err.message);
  }
}

async function checkExpiredContracts(app) {
  try {
    const expiredCount = await contractService.expireContracts(app);
    if (expiredCount > 0) {
      console.log(`[ParkingScheduler] Expired ${expiredCount} contracts.`);
    }
  } catch (err) {
    console.error('[ParkingScheduler] Error expiring contracts:', err.message);
  }
}

async function checkExpiredMembershipTransfers() {
  try {
    const {
      releaseExpiredTransferLocks,
    } = require('./membershipEntitlementTransferService');
    const releasedCount = await releaseExpiredTransferLocks(new Date());
    if (releasedCount > 0) {
      console.log(
        `[ParkingScheduler] Released ${releasedCount} expired membership transfer holds.`
      );
    }
  } catch (err) {
    console.error(
      '[ParkingScheduler] Error releasing membership transfer holds:',
      err.message
    );
  }
}

let membershipCheckRunning = false;
async function checkVIPSubscriptions(app) {
  if (membershipCheckRunning) return;
  membershipCheckRunning = true;
  try {
    const Subscription = require('../models/Subscription');
    const MembershipSlotEntitlement = require('../models/MembershipSlotEntitlement');
    const {
      recomputeUserMembership,
    } = require('./membershipProjectionService');
    const membershipNotifications = require('./membershipNotifications');
    const now = new Date();
    const Slot = require('../models/Slot');
    const entitlementSubscriptions = await MembershipSlotEntitlement.distinct(
      'sourceSubscriptionId'
    );
    const expiringEntitlements = await MembershipSlotEntitlement.find({
      status: { $in: ['active', 'transfer_locked'] },
      expireAt: { $gt: now },
    });
    for (const entitlement of expiringEntitlements) {
      if (!await membershipNotifications.hasValidExpiryNotification(entitlement) && await membershipNotifications.notifyExpiry(app, entitlement)) {
        await MembershipSlotEntitlement.updateOne(
          { _id: entitlement._id, ownerId: entitlement.ownerId, status: 'active', expireAt: entitlement.expireAt },
          { $set: { expireWarningSentAt: now } }
        );
      }
    }

    const expiredEntitlements = await MembershipSlotEntitlement.find({
      status: { $in: ['active', 'transfer_locked'] },
      expireAt: { $lte: now },
    });
    for (const entitlement of expiredEntitlements) {
      const transaction = await mongoose.startSession();
      try {
        await transaction.withTransaction(async () => {
          // Renewals and transfers acquire this same owner guard. Expiry and
          // reservation cleanup must commit together, never from a stale read.
          await require('./legacyEntitlementCompatibilityService').lockOwner(entitlement.ownerId, transaction);
          const updated = await MembershipSlotEntitlement.findOneAndUpdate({
            _id: entitlement._id, ownerId: entitlement.ownerId,
            status: { $in: ['active', 'transfer_locked'] },
            expireAt: { $eq: entitlement.expireAt, $lte: now },
          }, { $set: { status: 'expired', expiryNotificationPending: true } }, { new: true, session: transaction });
          if (!updated) return;
          await Slot.updateOne({
            _id: updated.slotId, reservedFor: updated.ownerId,
            reservedByEntitlementId: updated._id,
            reservedBySubscriptionId: updated.sourceSubscriptionId,
            $or: [{ reservedUntil: { $lte: now } }, { reservedUntil: null }],
          }, { $unset: { reservedFor: '', reservedBySubscriptionId: '', reservedByEntitlementId: '', reservedUntil: '' } }, { session: transaction });
          const remaining = await MembershipSlotEntitlement.exists({
            sourceSubscriptionId: updated.sourceSubscriptionId,
            status: { $in: ['active', 'transfer_locked'] }, expireAt: { $gt: now },
          }).session(transaction);
          if (!remaining) {
            await Subscription.updateOne({
              _id: updated.sourceSubscriptionId,
              status: 'active', expireAt: { $lte: now },
            }, { $set: { status: 'expired' } }, { session: transaction });
          }
          await recomputeUserMembership(updated.ownerId, { session: transaction, rotateQr: true, now });
        });
      } finally { await transaction.endSession(); }
    }

    // Renewal-window catch-up: persisted flags alone do not prove delivery.
    const expiringSubscriptions = await Subscription.find({
      _id: { $nin: entitlementSubscriptions },
      status: 'active',
      expireAt: { $gt: now }
    });

    for (const sub of expiringSubscriptions) {
      if (sub.user && !await membershipNotifications.hasValidExpiryNotification(sub, false, 'subscription') && await membershipNotifications.notifyExpiry(app, sub, false, 'subscription')) {
        await Subscription.updateOne(
          { _id: sub._id, user: sub.user, status: 'active', expireAt: sub.expireAt },
          { $set: { expireWarningSent: true } }
        );
      }
    }
    for (const entitlement of await MembershipSlotEntitlement.find({ status: 'expired', expiryNotificationPending: true })) {
      if (await membershipNotifications.notifyExpiry(app, entitlement, true)) {
        await MembershipSlotEntitlement.updateOne({ _id: entitlement._id, expireAt: entitlement.expireAt }, { $set: { expiryNotificationPending: false } });
      }
    }

    for (const sub of await Subscription.find({ _id: { $nin: entitlementSubscriptions }, status: 'expired', expiryNotificationPending: true })) {
      if (await membershipNotifications.notifyExpiry(app, sub, true, 'subscription')) {
        await Subscription.updateOne({ _id: sub._id, expireAt: sub.expireAt }, { $set: { expiryNotificationPending: false } });
      }
    }
    // 2. Mark expired subscriptions
    const expiredSubscriptions = await Subscription.find({
      _id: { $nin: entitlementSubscriptions },
      status: 'active',
      expireAt: { $lte: now }
    });

    const User = require('../models/User');
    for (const sub of expiredSubscriptions) {
      const transaction = await mongoose.startSession();
      let expiringSubscription;
      try {
        await transaction.withTransaction(async () => {
          expiringSubscription = null;
          await require('./legacyEntitlementCompatibilityService').lockOwner(sub.user, transaction);
          // A subscription migrated since the scan is governed by its entitlements.
          if (await MembershipSlotEntitlement.exists({ sourceSubscriptionId: sub._id }).session(transaction)) return;
          expiringSubscription = await Subscription.findOneAndUpdate({
            _id: sub._id, user: sub.user, status: 'active',
            expireAt: { $eq: sub.expireAt, $lte: now },
          }, { $set: { status: 'expired', expiryNotificationPending: true } }, { new: true, session: transaction });
          if (!expiringSubscription) return;

          for (const selected of expiringSubscription.slots) {
            const slotCode = String(selected.slotCode).trim().toUpperCase();
            const slot = await Slot.findOne({
              floorID: selected.floorId, slotNumber: slotCode,
              reservedFor: expiringSubscription.user, reservedByEntitlementId: null,
              $or: [{ reservedBySubscriptionId: expiringSubscription._id }, { reservedBySubscriptionId: null }],
            }).session(transaction);
            if (!slot) continue;
            if (!slot.reservedBySubscriptionId) {
              // Historical shared slots may lack a subscription reference. Only
              // infer ownership from this source's slot list when no live right
              // claims it; never clear a newer same-owner reservation.
              const entitlementClaim = await MembershipSlotEntitlement.exists({
                floorId: selected.floorId, slotCode,
                status: { $in: ['active', 'transfer_locked'] }, expireAt: { $gt: now },
              }).session(transaction);
              const subscriptionClaim = await Subscription.exists({
                _id: { $ne: sub._id },
                status: 'active', paymentStatus: 'paid', expireAt: { $gt: now },
                slots: { $elemMatch: { floorId: selected.floorId, slotCode } },
              }).session(transaction);
              if (entitlementClaim || subscriptionClaim) continue;
            }
            await Slot.updateOne({
              _id: slot._id, reservedFor: expiringSubscription.user,
              reservedByEntitlementId: null,
              reservedBySubscriptionId: slot.reservedBySubscriptionId || null,
              $or: [{ reservedUntil: { $lte: now } }, { reservedUntil: null }],
            }, { $unset: { reservedFor: '', reservedBySubscriptionId: '', reservedByEntitlementId: '', reservedUntil: '' } }, { session: transaction });
          }
          await User.updateOne({ _id: expiringSubscription.user, 'membership.expireAt': { $lte: now } }, {
            $set: { 'membership.isVip': false, 'membership.expireAt': null, 'membership.packageId': null },
          }, { session: transaction });
        });
      } finally { await transaction.endSession(); }
      if (!expiringSubscription) continue;
      if (await membershipNotifications.notifyExpiry(app, expiringSubscription, true, 'subscription')) {
        await Subscription.updateOne({ _id: expiringSubscription._id, status: 'expired', expireAt: expiringSubscription.expireAt },
          { $set: { expiryNotificationPending: false } });
      }
      console.log(`[ParkingScheduler] Marked subscription ${expiringSubscription._id} as expired and released owned slots.`);
    }

  } catch (err) {
    console.error('[ParkingScheduler] Error checking VIP subscriptions:', err.message);
  } finally { membershipCheckRunning = false; }
}

async function checkPendingSubscriptions() {
  try {
    const Subscription = require('../models/Subscription');
    const now = new Date();

    // Tự động hủy các subscription PENDING quá 30 phút chưa thanh toán
    const thirtyMinsAgo = new Date(now.getTime() - 30 * 60 * 1000);
    const pendingCancelResult = await Subscription.updateMany(
      {
        status: 'pending',
        createdAt: { $lt: thirtyMinsAgo }
      },
      {
        $set: {
          status: 'cancelled',
          paymentStatus: 'cancelled'
        }
      }
    );
    if (pendingCancelResult.modifiedCount > 0) {
      console.log(`[ParkingScheduler] Đã tự động hủy ${pendingCancelResult.modifiedCount} gói đăng ký (Subscription) chờ thanh toán quá 30 phút.`);
    }
  } catch (err) {
    console.error('[ParkingScheduler] Lỗi checkPendingSubscriptions:', err.message);
  }
}

let directBookingPaymentCheckRunning = false;
async function checkDirectBookingPayments(app) {
  if (directBookingPaymentCheckRunning) return;
  directBookingPaymentCheckRunning = true;
  try {
    await require('../controllers/bookingController').reconcileDirectBookingPayments(app);
  } catch (error) {
    console.error('[ParkingScheduler] VietQR booking payment check failed:', error.message);
  } finally {
    directBookingPaymentCheckRunning = false;
  }
}

function checkBookingWalletPayments(app) {
  require('./bookingCheckoutPaymentService').reconcile(app).catch(error =>
    console.error('[ParkingScheduler] Booking wallet payment check failed:', error.message));
}

async function checkPendingEarlyMoves(app) {
  try {
    const now = new Date();
    const pendingSessions = await Session.find({
      status: 'active',
      'earlyCheckIn.pendingMoveToSlot': { $ne: null },
      'earlyCheckIn.pendingMoveAt': { $lte: now },
      'earlyCheckIn.moveNotifiedAt': null,
    }).lean();

    for (const sess of pendingSessions) {
      await Session.updateOne(
        { _id: sess._id, 'earlyCheckIn.moveNotifiedAt': null },
        { $set: { 'earlyCheckIn.moveNotifiedAt': now } }
      );
      if (sess.userId) {
        const moveMsg = `Đã đến giờ mở phiên Booking! Vui lòng di chuyển xe ${sess.licensePlate} từ ô tạm ${sess.parkingSlot} sang ô Booking ${sess.earlyCheckIn.pendingMoveToSlot} để tránh vi phạm.`;
        notifTriggers.sendDirectUserNotification?.(app, sess.userId, {
          title: 'Đến giờ dời xe sang ô Booking',
          message: moveMsg,
          type: 'BOOKING_MOVE_NOW',
        }).catch(() => { });
      }
    }
  } catch (err) {
    console.error('[ParkingScheduler] Lỗi checkPendingEarlyMoves:', err.message);
  }
}

async function checkExpiredHolds(app) {
  try {
    const BookingHold = require('../models/BookingHold');
    const now = new Date();
    const expiredHolds = await BookingHold.find({
      status: 'active',
      expiresAt: { $lte: now },
    })
      .select('_id floorId slotCode')
      .lean();

    if (expiredHolds.length === 0) return;

    const expiredIds = expiredHolds.map((hold) => hold._id);
    const updateResult = await BookingHold.updateMany(
      { _id: { $in: expiredIds }, status: 'active', expiresAt: { $lte: now } },
      { $set: { status: 'expired' } }
    );

    if (updateResult.modifiedCount > 0) {
      const io = app?.get?.('io');
      if (io) {
        expiredHolds.forEach((hold) => {
          io.emit('booking:hold_released', {
            holdId: hold._id,
            floorId: hold.floorId,
            slotCode: hold.slotCode,
            reason: 'expired',
          });
        });
        io.emit('parking:slots_updated');
      }
      console.log(`[ParkingScheduler] Đã giải phóng ${updateResult.modifiedCount} BookingHold hết hạn.`);
    }
  } catch (err) {
    console.error('[ParkingScheduler] Lỗi checkExpiredHolds:', err.message);
  }
}

/**
 * Watchdog: Upgrade stale CHECKED_IN_PENDING_PARK -> OVERDUE_TRANSIT
 * and stale EXITING_TO_GATE -> OVERDUE_EXIT every scheduler tick (30-60s),
 * emitting Socket.IO updates even when the AI Camera modal is closed.
 */
async function checkOverdueSlotTransits(app) {
  try {
    const Slot = require('../models/Slot');
    const SlotAuditLog = require('../models/SlotAuditLog');
    const now = new Date();
    const transitMins = Math.max(1, Number(process.env.TRANSIT_TIMEOUT_MINUTES) || 3);
    const exitMins = Math.max(1, Number(process.env.EXIT_TIMEOUT_MINUTES) || 3);
    const transitTimeoutMs = transitMins * 60 * 1000;
    const exitTimeoutMs = exitMins * 60 * 1000;

    const candidates = await Slot.find({
      'aiObservation.violationType': { $in: ['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE'] },
    }).lean();

    if (!candidates || candidates.length === 0) return;

    const sessionIds = candidates
      .map((s) => s.aiObservation?.sessionId)
      .filter(Boolean);

    const activeSessions = sessionIds.length > 0
      ? await Session.find({ _id: { $in: sessionIds } }).select('_id licensePlate parkingSlot status checkInTime').lean()
      : [];
    const sessionMap = new Map(activeSessions.map((s) => [String(s._id), s]));

    let changedCount = 0;

    for (const slot of candidates) {
      const obs = slot.aiObservation || {};
      const vType = obs.violationType;
      const sess = obs.sessionId ? sessionMap.get(String(obs.sessionId)) : null;

      // If session is no longer active (completed/cancelled), clean up stale transit state
      if (obs.sessionId && (!sess || sess.status !== 'active')) {
        await Slot.updateOne(
          { _id: slot._id },
          {
            $set: {
              status: slot.status === 'maintenance' ? 'maintenance' : 'available',
              'aiObservation.occupied': false,
              'aiObservation.violationType': null,
              'aiObservation.isViolation': false,
              'aiObservation.violationMessage': null,
              'aiObservation.sessionId': null,
              'aiObservation.exitingSince': null,
              'aiObservation.overdueSince': null,
            },
          }
        );
        changedCount += 1;
        continue;
      }

      if (vType === 'CHECKED_IN_PENDING_PARK' && sess) {
        const refTime = sess.checkInTime ? new Date(sess.checkInTime).getTime() : 0;
        if (refTime > 0 && (now.getTime() - refTime) > transitTimeoutMs) {
          const checkInStr = new Date(sess.checkInTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
          const msg = `Vehicle ${sess.licensePlate} checked in at ${checkInStr} and has not arrived at slot ${slot.slotNumber} for over ${transitMins} min!`;
          await Slot.updateOne(
            { _id: slot._id },
            {
              $set: {
                'aiObservation.violationType': 'OVERDUE_TRANSIT',
                'aiObservation.isViolation': true,
                'aiObservation.overdueSince': now,
                'aiObservation.violationMessage': msg,
              },
            }
          );
          await SlotAuditLog.create({
            slotId: slot._id,
            slotCode: slot.slotNumber,
            floorId: slot.floorID,
            changeType: 'WARNING_ISSUED',
            violationType: 'OVERDUE_TRANSIT',
            detectedPlate: sess.licensePlate,
            expectedSlot: slot.slotNumber,
            expectedPlate: sess.licensePlate,
            violationMessage: msg,
            status: 'PENDING',
            sessionId: sess._id,
          });
          changedCount += 1;
        }
      } else if (vType === 'EXITING_TO_GATE' && sess) {
        const exitRef = obs.exitingSince || obs.lastScannedAt;
        const exitMs = exitRef ? new Date(exitRef).getTime() : 0;
        if (exitMs > 0 && (now.getTime() - exitMs) > exitTimeoutMs) {
          const leftStr = new Date(exitMs).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
          const msg = `Vehicle ${sess.licensePlate} left slot ${slot.slotNumber} at ${leftStr} (over ${exitMins} min ago) and has not checked out at exit gate!`;
          await Slot.updateOne(
            { _id: slot._id },
            {
              $set: {
                'aiObservation.violationType': 'OVERDUE_EXIT',
                'aiObservation.isViolation': true,
                'aiObservation.overdueSince': now,
                'aiObservation.violationMessage': msg,
              },
            }
          );
          await SlotAuditLog.create({
            slotId: slot._id,
            slotCode: slot.slotNumber,
            floorId: slot.floorID,
            changeType: 'WARNING_ISSUED',
            violationType: 'OVERDUE_EXIT',
            detectedPlate: sess.licensePlate,
            expectedSlot: slot.slotNumber,
            expectedPlate: sess.licensePlate,
            violationMessage: msg,
            status: 'PENDING',
            sessionId: sess._id,
          });
          changedCount += 1;
        }
      }
    }

    if (changedCount > 0 && app) {
      const io = app.get('io');
      if (io) {
        io.emit('parking:slots_updated', { source: 'scheduler_overdue_watchdog', count: changedCount });
      }
      console.log(`[ParkingScheduler] Updated ${changedCount} overdue transit/exit slot(s).`);
    }
  } catch (err) {
    console.error('[ParkingScheduler] checkOverdueSlotTransits error:', err.message);
  }
}

/**
 * Start the parking session scheduler
 * @param {Express.Application} app - Express app instance (for io access)
 */
function startScheduler(app) {
  if (schedulerInterval || contractSchedulerInterval) {
    console.log('[ParkingScheduler] Scheduler already running, skipping start.');
    return;
  }

  console.log(`⏰ Parking scheduler started (interval: ${CHECK_INTERVAL_MS / 1000}s)`);
  require('./spendRewardService').tick(app).catch((error) => console.error('[SpendRewards]', error.message));
  require('./membershipServiceSelectionService').expirePending(app).catch((error) => console.error('[MembershipServices]', error.message));

  // Run immediately on start
  checkActiveSessions(app).catch((err) =>
    console.error('[ParkingScheduler] Initial check error:', err.message)
  );
  checkBookings(app).catch((err) =>
    console.error('[ParkingScheduler] Initial checkBookings error:', err.message)
  );
  checkDirectBookingPayments(app);
  checkBookingWalletPayments(app);
  checkExpiredHolds(app).catch((err) =>
    console.error('[ParkingScheduler] Initial checkExpiredHolds error:', err.message)
  );
  checkExpiredContracts(app).catch((err) =>
    console.error('[ParkingScheduler] Initial contract expiration error:', err.message)
  );
  checkVIPSubscriptions(app).catch((err) =>
    console.error('[ParkingScheduler] Initial VIP subscription check error:', err.message)
  );
  checkExpiredMembershipTransfers().catch((err) =>
    console.error('[ParkingScheduler] Initial transfer hold check error:', err.message)
  );
  checkPendingSubscriptions().catch((err) =>
    console.error('[ParkingScheduler] Initial pending subscriptions check error:', err.message)
  );

  require('./membershipNotifications').retryPending(app).catch((err) => console.error('[MembershipNotifications]', err.message));

  // Then run every interval
  schedulerInterval = setInterval(() => {
    require('./membershipServiceSelectionService').expirePending(app).catch((error) => console.error('[MembershipServices]', error.message));
    checkVIPSubscriptions(app).catch((err) => console.error('[ParkingScheduler] Membership window check:', err.message));
    require('./membershipNotifications').retryPending(app).catch((err) => console.error('[MembershipNotifications]', err.message));
    require('./spendRewardService').tick(app).catch((error) => console.error('[SpendRewards]', error.message));
    checkActiveSessions(app).catch((err) =>
      console.error('[ParkingScheduler] Interval check error:', err.message)
    );
    checkBookings(app).catch((err) =>
      console.error('[ParkingScheduler] Interval checkBookings error:', err.message)
    );
    checkDirectBookingPayments(app);
    checkBookingWalletPayments(app);
    checkExpiredHolds(app).catch((err) =>
      console.error('[ParkingScheduler] Interval checkExpiredHolds error:', err.message)
    );
    checkPendingEarlyMoves(app).catch((err) =>
      console.error('[ParkingScheduler] Interval checkPendingEarlyMoves error:', err.message)
    );
    checkExpiredMembershipTransfers().catch((err) =>
      console.error('[ParkingScheduler] Transfer hold interval error:', err.message)
    );
    checkPendingSubscriptions().catch((err) =>
      console.error('[ParkingScheduler] Pending subscriptions interval error:', err.message)
    );
    checkVIPSubscriptions(app).catch((err) =>
      console.error('[ParkingScheduler] VIP subscription interval error:', err.message)
    );
    checkOverdueSlotTransits(app).catch((err) =>
      console.error('[ParkingScheduler] Overdue transit watchdog error:', err.message)
    );
    const abuseDetectionService = require('./abuseDetectionService');
    abuseDetectionService.scanAndAutoBlockAbuse(app).catch((err) =>
      console.error('[ParkingScheduler] Abuse scan error:', err.message)
    );
  }, CHECK_INTERVAL_MS);

  contractSchedulerInterval = setInterval(() => {
    checkExpiredContracts(app).catch((err) =>
      console.error('[ParkingScheduler] Contract expiration interval error:', err.message)
    );
  }, CONTRACT_EXPIRATION_INTERVAL_MS);

}

/**
 * Stop the parking session scheduler
 */
function stopScheduler() {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
  if (contractSchedulerInterval) {
    clearInterval(contractSchedulerInterval);
    contractSchedulerInterval = null;
  }
  console.log('[ParkingScheduler] Scheduler stopped.');
}

module.exports = {
  startScheduler,
  stopScheduler,
  checkActiveSessions,
  checkBookings,
  checkExpiredHolds,
  checkPendingEarlyMoves,
  checkExpiredContracts,
  checkExpiredMembershipTransfers,
  checkVIPSubscriptions,
  checkPendingSubscriptions,
  checkOverdueSlotTransits,
  getUpcomingMilestone,
  LOW_BALANCE_THRESHOLD,
};
