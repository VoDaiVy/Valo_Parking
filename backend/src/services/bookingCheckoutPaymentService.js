const BookingHold = require('../models/BookingHold');
const WalletTransaction = require('../models/WalletTransaction');
const payos = require('../config/payos');
const walletService = require('./walletService');
const mongoose = require('mongoose');
const paymentNotification = require('./bookingPaymentNotification');
const { hasFullPayment, receivedAfterDeadline } = require('./payosPaymentEvidence');

const PAYMENT_WINDOW_MS = 5 * 60_000;
const CONFIRMATION_GRACE_MS = 90_000;
const CLOSED_RECHECK_INTERVAL_MS = 2 * 60_000;
const CLOSED_RECHECK_WINDOW_MS = 24 * 60 * 60_000;
const unavailable = (message) => Object.assign(new Error(message), { statusCode: 409 });
const executeBooking = (request, options) =>
  require('../controllers/bookingController').executeBulkBooking(request, options);

function emitHoldChanges(app, holds, active) {
  const io = app?.get?.('io');
  if (!io) return;
  for (const hold of holds) {
    const { _id: holdId, floorId, slotCode, startTime, endTime, expiresAt, bookingSource } = hold;
    if (active) io.emit('booking:hold_created', { holdId, floorId, slotCode, startTime, endTime, expiresAt, bookingSource });
    else io.emit('booking:hold_released', { holdId, floorId, slotCode });
  }
  io.emit('parking:slots_updated');
}

async function reserve(req, orderCode) {
  const { items, expectedTotal, bookingSource } = req.body.checkout;
  const payment = await executeBooking({
    user: req.user,
    app: req.app,
    body: { items, expectedTotal, bookingSource },
  }, {
    preparePayment: async ({ bookingsToCreate, grandTotal, wallet, session }) => {
      if (wallet.status === 'frozen') throw unavailable('Wallet is frozen.');
      if (Number(expectedTotal) !== grandTotal) throw unavailable('The booking price changed. Please review the new price.');
      const shortfall = Math.ceil(grandTotal - wallet.balance);
      if (shortfall <= 0) throw unavailable('Your wallet already has sufficient funds. Please retry checkout.');
      const amount = Math.max(shortfall, 2000);
      if (amount > 10_000_000) throw unavailable('The remaining amount exceeds the top-up limit.');
      const expiresAt = new Date(Math.floor((Date.now() + PAYMENT_WINDOW_MS) / 1000) * 1000);
      const holdUntil = new Date(expiresAt.getTime() + CONFIRMATION_GRACE_MS);
      const holdIds = bookingsToCreate.map(item => item.holdId);
      const holdFilter = {
        _id: { $in: holdIds }, userId: req.user._id, status: 'active',
        paymentOrderCode: { $exists: false }, expiresAt: { $gt: new Date() },
      };
      const updated = await BookingHold.updateMany(holdFilter, {
        $set: { paymentOrderCode: orderCode, expiresAt: holdUntil },
      }, { session });
      if (updated.modifiedCount !== holdIds.length) throw unavailable('The parking hold expired or changed. Please select a parking space again.');
      const [transaction] = await WalletTransaction.create([{
        userId: req.user._id, walletId: wallet._id, type: 'TOP_UP', amount,
        balanceBefore: wallet.balance, balanceAfter: wallet.balance, status: 'PENDING',
        description: 'VALO wallet top-up for parking', payosOrderCode: orderCode,
        bookingCheckout: {
          state: 'waiting', expiresAt, holdUntil, expectedTotal: grandTotal, bookingSource,
          items: items.map(item => ({
            holdId: item.holdId, vehicleId: item.vehicleId, licensePlate: item.licensePlate,
            floorId: item.floorId, slotCode: item.parkingSlot || item.slotCode,
            startTime: item.scheduledStart || item.startTime, endTime: item.scheduledEnd || item.endTime,
            serviceIds: item.services || item.serviceIds, voucherId: item.voucherId,
          })),
        },
      }], { session });
      const holds = await BookingHold.find({ _id: { $in: holdIds } }).session(session).lean();
      return { transaction, holds };
    },
  });
  emitHoldChanges(req.app, payment.holds, true);
  return payment.transaction;
}

async function release(transaction, app) {
  const holds = await BookingHold.find({ paymentOrderCode: transaction.payosOrderCode, status: 'active' }).lean();
  if (!holds.length) return;
  await BookingHold.updateMany(
    { _id: { $in: holds.map(hold => hold._id) }, status: 'active', paymentOrderCode: transaction.payosOrderCode },
    { $set: { status: 'released' } },
  );
  emitHoldChanges(app, holds, false);
}

async function close(transaction, app, reason = 'failed') {
  const closed = await WalletTransaction.findOneAndUpdate(
    { _id: transaction._id, status: 'PENDING', 'bookingCheckout.state': 'waiting' },
    { $set: { status: 'CANCELLED', 'bookingCheckout.state': 'closed', 'bookingCheckout.closeReason': reason } },
    { new: true },
  );
  if (closed) await release(closed, app);
  return closed || WalletTransaction.findById(transaction._id);
}

async function finishBooking(transaction, app) {
  const { bookingCheckout, payosOrderCode, userId } = transaction;
  if (bookingCheckout?.state !== 'waiting' || transaction.status !== 'COMPLETED') return transaction;
  let data;
  try {
    data = await executeBooking({
      user: { _id: userId }, app,
      body: { ...bookingCheckout, idempotencyKey: `payos-booking:${payosOrderCode}` },
    }, { paymentOrderCode: payosOrderCode });
  } catch (error) {
    if (error.hasErrorLabel?.('TransientTransactionError')
      || error.hasErrorLabel?.('UnknownTransactionCommitResult') || error.code === 11000) {
      return WalletTransaction.findById(transaction._id);
    }
    // Database or infrastructure failures are retried by the reconciler.
    if (!error.statusCode && error.name !== 'Error') throw error;
  }
  const condition = { _id: transaction._id, 'bookingCheckout.state': 'waiting' };
  const expired = !data && new Date() >= bookingCheckout.holdUntil;
  const update = { $set: data
    ? { 'bookingCheckout.state': 'booked', 'bookingCheckout.result': data }
    : { 'bookingCheckout.state': 'wallet_only', ...(expired ? { 'bookingCheckout.walletOnlyReason': 'expired' } : {}) } };
  const { updated, notification } = !data
    ? await mongoose.connection.transaction(async (session) => {
      const saved = await WalletTransaction.findOneAndUpdate(condition, update, { new: true, session });
      return { updated: saved, notification: saved ? await paymentNotification.recordWalletCredit(saved, session, expired) : null };
    })
    : { updated: await WalletTransaction.findOneAndUpdate(condition, update, { new: true }) };
  await paymentNotification.publish(app, notification);
  if (updated && !data) await release(updated, app);
  return updated || WalletTransaction.findById(transaction._id);
}

async function confirm(transaction, provider, app) {
  if (Number(provider.orderCode) !== transaction.payosOrderCode
    || Number(provider.amount) !== transaction.amount
    || !hasFullPayment(provider, transaction.amount)
    || (transaction.payosPaymentLinkId && provider.id !== transaction.payosPaymentLinkId)) return transaction;
  const bookingExpired = receivedAfterDeadline(provider, transaction.bookingCheckout.expiresAt)
    || new Date() >= transaction.bookingCheckout.holdUntil;
  const result = await walletService.completePendingTopUp(
    transaction.payosOrderCode, provider.transactions?.[0]?.reference || null,
    { bookingExpired },
  );
  await paymentNotification.publish(app, result.notification);
  if (!result.alreadyProcessed && result.transaction.bookingCheckout.state === 'wallet_only') {
    await release(result.transaction, app);
  }
  return finishBooking(result.transaction, app);
}

async function refresh(transaction, app, { cancel = false } = {}) {
  if (transaction.status === 'COMPLETED') return finishBooking(transaction, app);
  const provider = await payos.paymentRequests.get(transaction.payosOrderCode);
  if (hasFullPayment(provider, transaction.amount)) {
    const confirmed = await confirm(transaction, provider, app);
    if (confirmed.status === 'COMPLETED') return confirmed;
  }
  if (transaction.status === 'CANCELLED') return transaction;
  if (provider.status === 'EXPIRED') return close(transaction, app, 'expired');
  if (['CANCELLED', 'FAILED'].includes(provider.status)) {
    return close(transaction, app, provider.status === 'CANCELLED' ? 'cancelled' : 'failed');
  }
  if (cancel && provider.status === 'PENDING' && !Number(provider.amountPaid)) {
    const cancelled = await payos.paymentRequests.cancel(transaction.payosOrderCode);
    if (cancelled.status === 'CANCELLED') return close(transaction, app, 'cancelled');
  }
  if (new Date() >= transaction.bookingCheckout.holdUntil) return close(transaction, app, 'expired');
  return transaction;
}

let reconciliationRunning = false;
async function reconcile(app) {
  if (reconciliationRunning) return;
  reconciliationRunning = true;
  try {
    await reconcilePayments(app);
  } finally {
    reconciliationRunning = false;
  }
}

async function reconcilePayments(app) {
  const due = await WalletTransaction.find({
    'bookingCheckout.state': 'waiting',
    $or: [{ status: 'COMPLETED' }, { 'bookingCheckout.expiresAt': { $lte: new Date() } }],
  }).sort({ 'bookingCheckout.expiresAt': 1 }).limit(50);
  for (const transaction of due) {
    try {
      await refresh(transaction, app);
    } catch (error) {
      if (transaction.status === 'PENDING' && new Date() >= transaction.bookingCheckout.holdUntil) {
        await close(transaction, app, 'expired');
      } else {
        console.error('[Booking checkout] Reconciliation failed:', error.message);
      }
    }
  }
  const now = new Date();
  const recentlyClosed = await WalletTransaction.find({
    status: 'CANCELLED', 'bookingCheckout.state': 'closed',
    createdAt: { $gte: new Date(now.getTime() - CLOSED_RECHECK_WINDOW_MS) },
    $or: [
      { 'bookingCheckout.nextCheckAt': { $exists: false } },
      { 'bookingCheckout.nextCheckAt': { $lte: now } },
    ],
  }).sort({ 'bookingCheckout.nextCheckAt': 1 }).limit(30);
  for (const transaction of recentlyClosed) {
    const claimed = await WalletTransaction.updateOne({
      _id: transaction._id, status: 'CANCELLED',
      'bookingCheckout.nextCheckAt': transaction.bookingCheckout.nextCheckAt ?? { $exists: false },
    }, { $set: { 'bookingCheckout.nextCheckAt': new Date(Date.now() + CLOSED_RECHECK_INTERVAL_MS) } });
    if (!claimed.modifiedCount) continue;
    try {
      await refresh(transaction, app);
    } catch (error) {
      console.error('[Booking checkout] Closed payment reconciliation failed:', error.message);
    }
  }
}

module.exports = { reserve, close, refresh, confirm, reconcile };
