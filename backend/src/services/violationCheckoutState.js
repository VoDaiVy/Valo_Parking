const Attempt = require('../models/CheckoutAttempt');
const Intent = require('../models/PaymentIntent');

async function violationCheckoutState(sessionId, staffId = null, transaction = null) {
  if (!sessionId) return null;
  const attempts = await Attempt.find({ sessionId, status: { $in: ['pending', 'paid'] } })
    .select('_id amountDue status createdAt').session(transaction).lean();
  const intents = await Intent.find({ sessionId, purpose: 'KIOSK_CHECKOUT', status: { $in: ['CREATED', 'PENDING', 'PAID'] } })
    .select('_id provider amount status createdAt metadata.staffId metadata.cashPreparedAt cashReceivedAmount').session(transaction).lean();
  const receipts = [...attempts.map(row => ({ id: String(row._id), method: 'BANK_QR', amount: row.amountDue,
    status: row.status, createdAt: row.createdAt, canCloseUnpaid: row.status === 'pending' })),
  ...intents.map(row => ({ id: String(row._id), method: row.provider === 'CASH' ? 'CASH' : 'BANK_QR', amount: row.amount,
    status: row.status, createdAt: row.createdAt, canCloseUnpaid: row.provider === 'PAYOS' && ['CREATED', 'PENDING'].includes(row.status),
    canCancelCash: row.provider === 'CASH' && row.status === 'CREATED' && row.cashReceivedAmount == null
      && Boolean(row.metadata?.cashPreparedAt) && String(row.metadata.staffId) === String(staffId) }))];
  return receipts.length ? { sessionId: String(sessionId), receipts,
    canCloseUnpaidQr: receipts.every(row => row.method === 'BANK_QR' && row.canCloseUnpaid) } : null;
}
module.exports = { violationCheckoutState };
