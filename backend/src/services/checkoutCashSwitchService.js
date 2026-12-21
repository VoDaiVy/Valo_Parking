const mongoose = require('mongoose');
const PaymentIntent = require('../models/PaymentIntent');
const CheckoutAttempt = require('../models/CheckoutAttempt');
const Session = require('../models/Session');
const violations = require('./checkoutViolationService');
const fail = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode });

async function closeUnpaidOrder(row, attempt) {
  if (['PAID', 'SETTLED', 'paid'].includes(row.status)) throw fail('The checkout already has a confirmed payment. Verify that receipt instead of collecting cash.');
  const orderCode = attempt ? row.orderCode : row.providerOrderCode;
  const amount = attempt ? row.amountDue : row.amount;
  if (!orderCode) throw fail('The existing QR has no verifiable bank order. Request payment reconciliation.');
  const provider = require('../config/payos').paymentRequests;
  const verify = proof => {
    if (!proof || Number(proof.orderCode) !== Number(orderCode) || Number(proof.amount) !== amount || !Number.isFinite(Number(proof.amountPaid)))
      throw fail('Unable to verify the old QR. No cash payment was recorded.', 503);
    if (Number(proof.amountPaid) !== 0 || ['PAID', 'PROCESSING', 'UNDERPAID'].includes(proof.status))
      throw fail('The QR is paid or receiving money. Verify the bank payment before collecting cash.');
  };
  let proof = await provider.get(orderCode);
  verify(proof);
  if (!['CANCELLED', 'EXPIRED', 'FAILED'].includes(proof.status)) {
    await provider.cancel(orderCode);
    proof = await provider.get(orderCode);
    verify(proof);
  }
  if (!['CANCELLED', 'EXPIRED', 'FAILED'].includes(proof.status)) throw fail('QR cancellation is not confirmed. Retry before collecting cash.', 503);
}

async function prepareCashCheckout(sessionId, staffId) {
  const [attempts, intents] = await Promise.all([
    CheckoutAttempt.find({ sessionId, status: { $in: ['pending', 'paid'] } }).lean(),
    PaymentIntent.find({ sessionId, purpose: 'KIOSK_CHECKOUT', provider: 'PAYOS', status: { $in: ['CREATED', 'PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'FAILED'] } }).lean(),
  ]);
  const rows = [...attempts.map(row => ({ row, attempt: true }))];
  for (const row of intents) {
    if (['CANCELLED', 'EXPIRED', 'FAILED'].includes(row.status) && !await require('../models/Violation').exists({
      status: 'PENDING', 'checkoutReservation.kind': 'intent', 'checkoutReservation.id': row._id,
    })) continue;
    rows.push({ row, attempt: false });
  }
  // No outstanding bank receipt: preserve the original cash path.
  if (!rows.length) return;
  for (const { row, attempt } of rows) await closeUnpaidOrder(row, attempt);
  const tx = await mongoose.startSession();
  try {
    await tx.withTransaction(async () => {
      if (!await Session.findOneAndUpdate({ _id: sessionId, status: 'active', checkOutTime: null }, { $inc: { violationEnforcementRevision: 1 } }, { session: tx }))
        throw fail('Parking session is no longer active.');
      for (const { row, attempt } of rows) {
        const model = attempt ? CheckoutAttempt : PaymentIntent;
        const changed = await model.updateOne({ _id: row._id, status: row.status }, { $set: attempt
          ? { status: 'cancelled' }
          : { status: 'CANCELLED', 'metadata.cashSwitchAt': new Date(), 'metadata.cashSwitchBy': String(staffId) } }, { session: tx });
        if (changed.matchedCount !== 1) throw fail('The bank receipt changed during cash switching. Verify its latest status.');
        await violations.releaseSessionViolations({ reservation: { kind: attempt ? 'attempt' : 'intent', id: row._id }, session: tx });
      }
    });
  } finally { await tx.endSession(); }
}
module.exports = { prepareCashCheckout };
