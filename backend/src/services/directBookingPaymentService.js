const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const BookingHold = require('../models/BookingHold');
const payos = require('../config/payos');
const walletService = require('./walletService');
const voucherService = require('./voucherService');
const paymentNotification = require('./bookingPaymentNotification');
const { transitionPendingBookingToPaid } = require('./paidBookingPolicyService');
const { generateOrderCode } = require('./payosOrderService');
const { hasFullPayment, receivedAfterDeadline } = require('./payosPaymentEvidence');

const SLOT_CONFLICTS = new Set([
  'BOOKING_SLOT_CONFLICT', 'BOOKING_SLOT_HELD', 'SLOT_PAYMENT_IN_PROGRESS', 'BOOKING_HOLD_EXPIRED',
  'RESERVATION_SLOT_NOT_FOUND', 'SLOT_RESERVATION_OWNER_MISMATCH', 'SLOT_RESERVATION_VEHICLE_MISMATCH',
  'MEMBERSHIP_CHECK_IN_REQUIRED',
  'VEHICLE_BOOKING_OVERLAP',
]);

async function reserveHold(booking, session) {
  const expiredAt = Math.floor((Date.now() + 5 * 60_000) / 1000);
  booking.vietqrOrderCode = generateOrderCode('booking');
  booking.vietqrExpiresAt = new Date(expiredAt * 1000);
  booking.vietqrHoldUntil = new Date(expiredAt * 1000 + 90_000);
  const [hold] = await BookingHold.create([{
    userId: booking.userId, floorId: booking.floorId, slotCode: booking.parkingSlot,
    licensePlate: booking.licensePlate, startTime: booking.scheduledStart, endTime: booking.scheduledEnd,
    expiresAt: booking.vietqrHoldUntil, paymentBookingId: booking._id, bookingSource: 'WEB_BOOKING',
  }], { session });
  booking.vietqrHoldId = hold._id;
}

async function releaseHold(booking, session) {
  if (!booking.vietqrHoldId) return;
  await BookingHold.updateOne(
    { _id: booking.vietqrHoldId, paymentBookingId: booking._id, status: 'active' },
    { $set: { status: 'released' } }, { session },
  );
}

async function close(bookingId, app, reason = 'failed') {
  const result = await mongoose.connection.transaction(async (session) => {
    const booking = await Booking.findOneAndUpdate(
      { _id: bookingId, status: 'PENDING' },
      { $set: { status: 'CANCELLED', vietqrClosedReason: reason } }, { new: true, session },
    );
    if (!booking) return { booking: await Booking.findById(bookingId).session(session) };
    await releaseHold(booking, session);
    await voucherService.releaseVoucherReservation({ bookingId, session });
    return { booking, changed: true };
  });
  if (result.changed) app?.get?.('io')?.emit('parking:slots_updated');
  return result.booking;
}

async function settle(snapshot, payment, app) {
  if (Number(payment.orderCode) !== snapshot.vietqrOrderCode
    || Number(payment.amount) !== snapshot.prepaidAmount || !hasFullPayment(payment, snapshot.prepaidAmount)
    || (snapshot.vietqrPaymentLinkId && payment.id !== snapshot.vietqrPaymentLinkId)) {
    throw Object.assign(new Error('PayOS has not confirmed the expected booking payment.'), { statusCode: 409 });
  }
  const result = await mongoose.connection.transaction(async (session) => {
    const booking = await Booking.findById(snapshot._id).session(session);
    if (!booking || booking.paidAt || booking.vietqrWalletCreditId
      || !['PENDING', 'CANCELLED'].includes(booking.status) || booking.refundSettlements?.length) {
      return { booking, transitioned: false };
    }
    let expired = booking.vietqrClosedReason === 'expired' || receivedAfterDeadline(payment, booking.vietqrExpiresAt)
      || Boolean(booking.vietqrHoldUntil && booking.vietqrHoldUntil <= new Date());
    if (booking.status === 'PENDING' && !expired) {
      try {
        return await transitionPendingBookingToPaid(booking, {
          session, parkingAmount: booking.paymentBreakdownSnapshot?.parkingAmount ?? booking.prepaidAmount,
          serviceAmount: booking.paymentBreakdownSnapshot?.serviceAmount ?? 0, source: 'calculated',
        });
      } catch (error) {
        if (!SLOT_CONFLICTS.has(error.code)) throw error;
        expired = error.code === 'BOOKING_HOLD_EXPIRED';
      }
    }
    // The booking row, ledger entry, voucher and notification commit together.
    const { transaction, alreadyProcessed } = await walletService.creditWallet(
      booking.userId, booking.prepaidAmount, 'REFUND', 'PayOS booking payment credited to VALO wallet', {
        session, refSource: 'booking_vietqr_credit', refSourceId: booking._id,
        payosPaymentLinkId: payment.id, payosReference: payment.transactions?.[0]?.reference,
        idempotencyKey: `booking:${booking._id}:vietqr-wallet-credit`,
      },
    );
    booking.status = 'CANCELLED';
    booking.vietqrWalletCreditId = transaction._id;
    await booking.save({ session });
    await releaseHold(booking, session);
    await voucherService.releaseVoucherReservation({ bookingId: booking._id, session });
    const notification = alreadyProcessed ? null
      : await paymentNotification.recordWalletCredit(transaction, session, expired);
    return { booking, transitioned: false, credited: true, notification };
  });
  if (result.transitioned || result.credited) app?.get?.('io')?.emit('parking:slots_updated');
  await paymentNotification.publish(app, result.notification);
  return result;
}

async function refresh(booking, app) {
  if (!['PENDING', 'CANCELLED'].includes(booking.status) || booking.paidAt
    || booking.vietqrWalletCreditId || !booking.vietqrOrderCode) return { booking };
  const payment = await payos.paymentRequests.get(booking.vietqrOrderCode);
  if (hasFullPayment(payment, booking.prepaidAmount)) return settle(booking, payment, app);
  const expired = payment.status === 'EXPIRED' || (booking.vietqrHoldUntil && booking.vietqrHoldUntil <= new Date());
  if (expired || ['CANCELLED', 'FAILED'].includes(payment.status)) {
    return { booking: await close(booking._id, app, expired ? 'expired' : payment.status.toLowerCase()) };
  }
  return { booking };
}

async function reconcile(app, onPaid) {
  const due = await Booking.find({
    status: 'PENDING', paymentMethod: 'vietqr', vietqrExpiresAt: { $lte: new Date() },
  }).sort({ vietqrExpiresAt: 1 }).limit(50);
  for (const booking of due) {
    try {
      const result = await refresh(booking, app);
      if (result.transitioned) onPaid(result.booking, app);
    } catch (error) {
      // The hold itself still expires at its recorded deadline. Leave the
      // payment eligible for a later retry when the provider is unreachable.
      console.error('[Direct VietQR] Reconciliation failed:', error.message);
    }
  }
}

module.exports = { reserveHold, close, settle, refresh, reconcile };
