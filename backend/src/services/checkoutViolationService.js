const Violation = require('../models/Violation');
const Incident = require('../models/ParkingViolationIncident');
const Revenue = require('../models/Revenue');
const fail = message => Object.assign(new Error(message), { statusCode: 409 });

async function canPaySessionViolationsWithWallet(sessionId, quote, userId) {
  if (!userId) return false;
  if (!quote.items.length) return true;
  if (quote.items.some(item => !Number.isInteger(item.amount) || item.amount < 1000)) return false;
  const count = await Violation.countDocuments({ _id: { $in: quote.items.map(item => item.violationId) },
    parkingSessionId: sessionId, userId, status: 'PENDING', paymentPausedAt: null, checkoutReservation: null });
  if (count !== quote.items.length) return false;
  return !await require('../models/CheckoutAttempt').exists({ sessionId, status: { $in: ['pending', 'paid'] } })
    && !await require('../models/PaymentIntent').exists({ sessionId, purpose: 'KIOSK_CHECKOUT', status: { $in: ['CREATED', 'PENDING', 'PAID'] } });
}

async function quoteSessionViolations(sessionId, options = {}) {
  const rows = await Violation.find({ parkingSessionId: sessionId, status: 'PENDING', paymentPausedAt: null }).session(options.session || null).sort({ _id: 1 }).lean();
  const items = [];
  for (const row of rows) {
    if (row.incidentId) {
      const incident = await Incident.findById(row.incidentId).session(options.session || null).lean();
      if (!incident || incident.dispute?.status === 'open') continue;
    }
    items.push({ violationId: String(row._id), amount: row.fineAmount, title: row.title });
  }
  return { total: items.reduce((sum, item) => sum + item.amount, 0), items };
}

async function reserveSessionViolations({ sessionId, quote, reservation, session }) {
  if (!session?.inTransaction()) throw new Error('Violation reservation requires an active transaction');
  for (const item of quote.items) {
    const result = await Violation.updateOne({ _id: item.violationId, parkingSessionId: sessionId, fineAmount: item.amount, status: 'PENDING', paymentPausedAt: null, $or: [{ checkoutReservation: null }, { 'checkoutReservation.kind': reservation.kind, 'checkoutReservation.id': reservation.id }] }, { $set: { checkoutReservation: reservation } }, { session });
    if (!result.matchedCount) throw fail('A violation payment is already in progress or changed');
    const row = await Violation.findById(item.violationId).session(session);
    if (row.incidentId && !await Incident.findOneAndUpdate({ _id: row.incidentId, 'dispute.status': { $ne: 'open' } }, { $inc: { revision: 1 } }, { session })) throw fail('Violation is disputed');
  }
}

// Call only after the provider confirms the old order is terminal and fully unpaid.
async function releaseSessionViolations({ reservation, session }) {
  return Violation.updateMany({ status: 'PENDING', 'checkoutReservation.kind': reservation.kind, 'checkoutReservation.id': reservation.id }, { $unset: { checkoutReservation: 1 } }, { session });
}

async function settleSessionViolations({ sessionId, quote, paymentMethod, paymentIntentId, checkoutAttemptId, confirmedBy, walletOwnerId, session }) {
  if (!session?.inTransaction()) throw new Error('Violation checkout requires an active transaction');
  if (!quote || !Array.isArray(quote.items) || quote.total !== quote.items.reduce((sum, item) => sum + item.amount, 0)) throw fail('Invalid violation payment snapshot');
  if (paymentMethod === 'wallet' && quote.items.length) {
    if (!walletOwnerId) throw fail('A verified session wallet owner is required');
    if (paymentIntentId || checkoutAttemptId) throw fail('Wallet checkout cannot also settle a bank or cash receipt');
    const current = await quoteSessionViolations(sessionId, { session });
    const signature = items => items.map(item => `${item.violationId}:${item.amount}`).sort().join('|');
    if (current.total !== quote.total || signature(current.items) !== signature(quote.items))
      throw fail('The issued charges changed. Refresh the invoice before paying with the wallet');
    if (await require('../models/CheckoutAttempt').exists({ sessionId, status: { $in: ['pending', 'paid'] } }).session(session)
      || await require('../models/PaymentIntent').exists({ sessionId, purpose: 'KIOSK_CHECKOUT', status: { $in: ['CREATED', 'PENDING', 'PAID'] } }).session(session))
      throw fail('A checkout payment is already in progress. Complete or cancel it before paying with the wallet');
  }
  const seen = new Set();
  for (const item of quote.items) {
    if (seen.has(String(item.violationId))) throw fail('Duplicate violation in payment snapshot');
    seen.add(String(item.violationId));
    const reservation = checkoutAttemptId ? { kind: 'attempt', id: checkoutAttemptId } : paymentIntentId ? { kind: 'intent', id: paymentIntentId } : null;
    const row = await Violation.findOneAndUpdate({ _id: item.violationId, parkingSessionId: sessionId, fineAmount: item.amount, status: 'PENDING', paymentPausedAt: null, ...(paymentMethod === 'wallet' ? { userId: walletOwnerId } : {}), ...(reservation ? { $or: [{ checkoutReservation: null }, { 'checkoutReservation.kind': reservation.kind, 'checkoutReservation.id': reservation.id }] } : { checkoutReservation: null }) }, { $set: { status: 'PAID', paidAt: new Date(), paymentMethod, paymentIntentId: paymentIntentId || null, checkoutAttemptId: checkoutAttemptId || null }, $unset: { checkoutReservation: 1 } }, { new: true, session });
    if (!row) throw fail('A violation changed after quoting; reconcile payment before checkout');
    if (row.incidentId) {
      const incident = await Incident.findOneAndUpdate({ _id: row.incidentId, 'dispute.status': { $ne: 'open' } }, { $inc: { revision: 1 }, $push: { audit: { action: 'COUNTER_PAYMENT', actor: confirmedBy, note: `Paid via ${paymentMethod}`, at: new Date() } } }, { new: true, session });
      if (!incident) throw fail('Violation payment is paused for review');
    }
    if (paymentMethod === 'wallet') {
      const debit = await require('./walletService').debitWallet(walletOwnerId, row.fineAmount, `Violation checkout ${row._id}`, {
        refSource: 'violation', refSourceId: row._id, idempotencyKey: `violation:${row._id}:checkout`, session,
      });
      row.walletTransactionId = debit.transaction._id;
      await row.save({ session });
    }
    await Revenue.create([{ type: 'VIOLATION', amount: row.fineAmount, sourceId: row._id, sourceModel: 'Violation', userId: row.userId || undefined, createdBy: confirmedBy || row.createdBy, paymentIntentId: paymentIntentId || undefined, walletTransactionId: row.walletTransactionId || undefined, metadata: { paymentMethod, parkingSessionId: sessionId, checkoutAttemptId: checkoutAttemptId || null } }], { session });
  }
}
module.exports = { quoteSessionViolations, canPaySessionViolationsWithWallet, reserveSessionViolations, releaseSessionViolations, settleSessionViolations };
