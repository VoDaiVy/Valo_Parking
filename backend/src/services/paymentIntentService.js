const PaymentIntent = require('../models/PaymentIntent');
const mongoose = require('mongoose');
const violationCheckout = require('./checkoutViolationService');

const normalizeIdempotencyKey = (value, fallback) => {
  const key = String(value || fallback || '').trim();
  if (!key) {
    throw Object.assign(new Error('Idempotency-Key is required'), {
      statusCode: 400,
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    });
  }
  if (key.length > 128) {
    throw Object.assign(new Error('Idempotency-Key is too long'), {
      statusCode: 400,
      code: 'IDEMPOTENCY_KEY_TOO_LONG',
    });
  }
  return key;
};

const generateProviderOrderCode = () => {
  const timestampPart = Date.now().toString().slice(-8);
  const randomPart = Math.floor(Math.random() * 100).toString().padStart(2, '0');
  return Number(`${timestampPart}${randomPart}`);
};

// Keep the cancelled receipt for audit. Only a provider-confirmed, wholly unpaid
// order may release its calculation and give the original request key a new order.
async function replaceTerminalVariableViolationIntent(existing, { session, provider, metadata, cashReceivedAmount, changeAmount, confirmedBy }) {
  if (['PAID', 'SETTLED'].includes(existing.status)) return null;
  if (provider !== 'PAYOS' || !existing.providerOrderCode || !existing.metadata?.violationQuote?.items?.some(item => item.chargeType === 'percentage' || item.tierMode === 'elapsed_time')) return null;
  if (!['EXPIRED', 'CANCELLED', 'FAILED'].includes(existing.status) && !(existing.expiresAt <= new Date())) return null;
  const proof = await require('../config/payos').paymentRequests.get(existing.providerOrderCode);
  if (!proof || Number(proof.orderCode) !== existing.providerOrderCode || Number(proof.amount) !== existing.amount)
    throw Object.assign(new Error('The old checkout payment cannot be verified; retry or request staff reconciliation.'), { statusCode: 503 });
  if (!['CANCELLED', 'EXPIRED', 'FAILED'].includes(proof.status) || Number(proof.amountPaid) !== 0) return null;
  const transaction = await mongoose.startSession();
  let replacement;
  try {
    await transaction.withTransaction(async () => {
      const active = await require('../models/Session').findOneAndUpdate({ _id: session._id, status: 'active' }, { $inc: { violationEnforcementRevision: 1 } }, { new: true, session: transaction });
      if (!active) throw Object.assign(new Error('Parking session is no longer active'), { statusCode: 409 });
      const closed = await PaymentIntent.updateOne({ _id: existing._id, idempotencyKey: existing.idempotencyKey, status: { $in: ['CREATED', 'PENDING', 'CANCELLED', 'EXPIRED', 'FAILED'] } },
        { $set: { status: 'CANCELLED', idempotencyKey: `closed:${existing._id}`, 'metadata.replacedAt': new Date() } }, { session: transaction });
      if (!closed.modifiedCount) throw Object.assign(new Error('The old checkout changed concurrently; refresh before paying.'), { statusCode: 409 });
      await violationCheckout.releaseSessionViolations({ reservation: { kind: 'intent', id: existing._id }, session: transaction });
      const base = metadata?.pricing?.parkingFeeBase || metadata?.violationQuote?.parkingFeeBase;
      const quote = await violationCheckout.quoteSessionViolations(session._id, { parkingFeeBase: base, session: transaction });
      const parking = metadata?.parkingAmountToPay;
      if (!Number.isSafeInteger(parking) || parking < 0) throw Object.assign(new Error('A fresh parking quote is required'), { statusCode: 409 });
      const amount = parking + quote.total;
      if (amount === 0) { replacement = { requoteOnly: true }; return; }
      const pinned = { ...metadata, violationQuote: quote, quotedAmount: amount,
        pricing: { ...metadata.pricing, violationQuote: quote } };
      [replacement] = await PaymentIntent.create([{ purpose: 'KIOSK_CHECKOUT', sessionId: session._id, userId: session.userId || null,
        provider, amount, status: 'CREATED', idempotencyKey: existing.idempotencyKey,
        expiresAt: new Date(Date.now() + 15 * 60000), providerOrderCode: generateProviderOrderCode(), metadata: pinned,
        cashReceivedAmount, changeAmount, confirmedBy }], { session: transaction });
      await violationCheckout.reserveSessionViolations({ sessionId: session._id, quote, reservation: { kind: 'intent', id: replacement._id }, session: transaction });
    });
    if (replacement?.requoteOnly) throw Object.assign(new Error('The old unpaid QR was closed. Refresh the checkout invoice; no payment is now due.'),
      { statusCode: 409, code: 'CHECKOUT_REQUOTE_REQUIRED' });
    return replacement;
  } finally { await transaction.endSession(); }
}

const createKioskPaymentIntent = async ({
  session,
  amount,
  idempotencyKey,
  provider = 'PAYOS',
  metadata = null,
  cashReceivedAmount = null,
  changeAmount = null,
  confirmedBy = null,
}) => {
  const key = normalizeIdempotencyKey(
    idempotencyKey,
    `kiosk-checkout:${session._id}:${amount}`
  );

  const existing = await PaymentIntent.findOne({
    purpose: 'KIOSK_CHECKOUT',
    idempotencyKey: key,
  });

  if (existing) {
    if (existing.provider === 'CASH' && existing.metadata?.cashPreparedAt) {
      if (existing.sessionId?.toString() !== session._id.toString() || provider !== 'CASH' || existing.amount !== amount
        || !['CREATED', 'PAID', 'SETTLED'].includes(existing.status)
        || String(existing.metadata.staffId) !== String(confirmedBy)) throw Object.assign(new Error('The cash preparation changed. Reconcile the existing receipt.'), { statusCode: 409 });
      if (cashReceivedAmount !== null) {
        const updated = await PaymentIntent.findOneAndUpdate({ _id: existing._id, status: 'CREATED',
          $or: [{ cashReceivedAmount: null }, { cashReceivedAmount, changeAmount }] },
          { $set: { cashReceivedAmount, changeAmount, confirmedBy } }, { new: true });
        if (updated) return updated;
        if (existing.cashReceivedAmount !== cashReceivedAmount || existing.changeAmount !== changeAmount)
          throw Object.assign(new Error('Cash confirmation differs from the recorded receipt.'), { statusCode: 409 });
      }
      return existing;
    }
    if (existing.metadata?.violationQuote?.items?.length || metadata?.violationQuote?.items?.length) {
      // A local timeout is not evidence that the bank order is unpaid. Retain
      // its immutable snapshot and reservation for verification/reconciliation.
      if (existing.sessionId?.toString() !== session._id.toString() || existing.provider !== provider) throw Object.assign(new Error('Payment intent belongs to another checkout'), { statusCode: 409 });
      const replacement = await replaceTerminalVariableViolationIntent(existing, { session, provider, metadata, cashReceivedAmount, changeAmount, confirmedBy });
      if (replacement) return replacement;
      return existing;
    }
    const isExpired = Boolean(
      ['EXPIRED', 'CANCELLED'].includes(existing.status)
      || (provider === 'PAYOS'
          && ['CREATED', 'PENDING'].includes(existing.status)
          && existing.expiresAt
          && existing.expiresAt <= new Date())
    );

    if (isExpired) {
      existing.status = 'CREATED';
      existing.provider = provider;
      existing.amount = amount;
      existing.providerOrderCode = provider === 'PAYOS' ? generateProviderOrderCode() : null;
      existing.providerPaymentLinkId = null;
      existing.checkoutUrl = null;
      existing.qrCode = null;
      existing.expiresAt = new Date(Date.now() + 15 * 60 * 1000);
      existing.metadata = metadata || existing.metadata;
      existing.cashReceivedAmount = cashReceivedAmount;
      existing.changeAmount = changeAmount;
      existing.confirmedBy = confirmedBy;
      await existing.save();
      return existing;
    }

    if (
      existing.sessionId?.toString() !== session._id.toString()
      || existing.amount !== amount
      || existing.provider !== provider
      || (provider === 'CASH' && cashReceivedAmount !== null && existing.cashReceivedAmount !== cashReceivedAmount)
    ) {
      throw Object.assign(new Error('Idempotency key is already used for another payment'), {
        statusCode: 409,
        code: 'IDEMPOTENCY_KEY_REUSED',
      });
    }
    return existing;
  }

  try {
    if (metadata?.violationQuote?.items?.length || metadata?.cashPreparedAt) {
      const transaction = await mongoose.startSession();
      let intent;
      try {
        await transaction.withTransaction(async () => {
          const active = await require('../models/Session').findOneAndUpdate({ _id: session._id, status: 'active' }, { $inc: { violationEnforcementRevision: 1 } }, { new: true, session: transaction });
          if (!active) throw Object.assign(new Error('Parking session is no longer active'), { statusCode: 409 });
          if (await require('../models/CheckoutAttempt').exists({ sessionId: session._id, status: { $in: ['pending', 'paid'] } }).session(transaction)
            || await PaymentIntent.exists({ sessionId: session._id, purpose: 'KIOSK_CHECKOUT', status: { $in: ['CREATED', 'PENDING', 'PAID'] } }).session(transaction)) {
            throw Object.assign(new Error('Another checkout payment is in progress. Verify it before collecting cash.'), { statusCode: 409 });
          }
          [intent] = await PaymentIntent.create([{ purpose: 'KIOSK_CHECKOUT', sessionId: session._id, userId: session.userId || null, provider, amount, status: 'CREATED', idempotencyKey: key, expiresAt: new Date(Date.now() + 15 * 60 * 1000), providerOrderCode: provider === 'PAYOS' ? generateProviderOrderCode() : null, metadata, cashReceivedAmount, changeAmount, confirmedBy }], { session: transaction });
          await violationCheckout.reserveSessionViolations({ sessionId: session._id, quote: metadata.violationQuote, reservation: { kind: 'intent', id: intent._id }, session: transaction });
        });
      } finally { await transaction.endSession(); }
      return intent;
    }
    return await PaymentIntent.create({
      purpose: 'KIOSK_CHECKOUT',
      sessionId: session._id,
      userId: session.userId || null,
      provider,
      amount,
      status: 'CREATED',
      idempotencyKey: key,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      providerOrderCode: provider === 'PAYOS' ? generateProviderOrderCode() : null,
      metadata,
      cashReceivedAmount,
      changeAmount,
      confirmedBy,
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const concurrentIntent = await PaymentIntent.findOne({
      purpose: 'KIOSK_CHECKOUT',
      idempotencyKey: key,
    });
    if (!concurrentIntent) throw error;
    return concurrentIntent;
  }
};

const attachProviderPayment = async (intent, paymentLink) => {
  intent.status = 'PENDING';
  intent.providerPaymentLinkId = paymentLink.paymentLinkId || null;
  intent.checkoutUrl = paymentLink.checkoutUrl || null;
  intent.qrCode = paymentLink.qrCode || null;
  await intent.save();
  return intent;
};

const markPaymentIntentPaid = async ({ orderCode, amount, reference = null }) => {
  const intent = await PaymentIntent.findOne({
    purpose: 'KIOSK_CHECKOUT',
    provider: 'PAYOS',
    providerOrderCode: Number(orderCode),
  });

  if (!intent) return null;
  if (Number(intent.amount) !== Number(amount)) {
    throw Object.assign(new Error('Payment amount does not match the payment intent'), {
      statusCode: 400,
      code: 'PAYMENT_AMOUNT_MISMATCH',
    });
  }

  if (['PAID', 'SETTLED'].includes(intent.status)) return intent;

  intent.status = 'PAID';
  intent.paidAt = intent.paidAt || new Date();
  intent.providerReference = reference || intent.providerReference;
  await intent.save();
  return intent;
};

const markPaymentIntentPaidById = async ({ intentId, amount, reference = null, confirmedBy = null }) => {
  const intent = await PaymentIntent.findOne({
    _id: intentId,
    purpose: 'KIOSK_CHECKOUT',
  });

  if (!intent) return null;
  if (Number(intent.amount) !== Number(amount)) {
    throw Object.assign(new Error('Payment amount does not match the payment intent'), {
      statusCode: 400,
      code: 'PAYMENT_AMOUNT_MISMATCH',
    });
  }
  if (['PAID', 'SETTLED'].includes(intent.status)) return intent;

  intent.status = 'PAID';
  intent.paidAt = intent.paidAt || new Date();
  intent.providerReference = reference || intent.providerReference;
  if (confirmedBy) intent.confirmedBy = confirmedBy;
  if (intent.provider === 'CASH') intent.confirmedAt = intent.confirmedAt || new Date();
  await intent.save();
  return intent;
};

const markPaymentIntentSettled = async (intentId) => {
  return PaymentIntent.findOneAndUpdate(
    { _id: intentId, status: 'PAID' },
    { $set: { status: 'SETTLED', settledAt: new Date() } },
    { new: true }
  );
};

module.exports = {
  normalizeIdempotencyKey,
  createKioskPaymentIntent,
  attachProviderPayment,
  markPaymentIntentPaid,
  markPaymentIntentPaidById,
  markPaymentIntentSettled,
};
