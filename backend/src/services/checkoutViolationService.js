const Violation = require('../models/Violation');
const Incident = require('../models/ParkingViolationIncident');
const Revenue = require('../models/Revenue');
const { percentageAmount } = require('./violationParkingBaseService');
const fail = message => Object.assign(new Error(message), { statusCode: 409 });

async function assertNoUnverifiedViolations(sessionId, session = null) {
  const cases = await Incident.find({ sessionId, active: true, correctionDeadline: { $lte: new Date() }, 'policySnapshot.rule': { $exists: true } }).session(session).lean();
  for (const item of cases) {
    const current = await require('./violationResolutionSync').synchronizeIncidentResolution(item, session);
    if (!current.active) continue;
    const rule = item.policySnapshot.rule;
    const type = rule.types?.find(type => type.code === item.type);
    if (!type) continue;
    const elapsed = Math.max(0, (Date.now() - new Date(item.correctionDeadline)) / 60000);
    let context = item.chargeContext;
    if (rule.schemaVersion === 2 && !context) {
      const original = await require('../models/Session').findById(sessionId).session(session).lean();
      context = require('./violationChargeContextService').classifySession(original);
    }
    const q = require('./violationPolicyEngine').quoteViolation(rule, item.type, 0, elapsed, context);
    if (q.warningOnly) continue;
    const charge = item.violationId ? await Violation.findById(item.violationId).session(session).lean() : null;
    if (!charge || (q.tierMode === 'elapsed_time' && charge.status === 'PENDING' && !charge.checkoutReservation && q.tierIndex > (charge.tierIndex ?? -1))) {
      const error = fail('Parking violation awaiting staff verification. Confirm continued violation or record correction before checkout.');
      error.code = 'VIOLATION_VERIFICATION_REQUIRED';
      error.logId = item.logId ? String(item.logId) : null;
      error.incidentId = String(item._id);
      throw error;
    }
  }
}

async function canPaySessionViolationsWithWallet(sessionId, quote, userId) {
  if (!userId) return false;
  if (!quote.items.length) return true;
  if (quote.items.some(item => !Number.isInteger(item.amount) || (item.amount > 0 && item.amount < 1000))) return false;
  const count = await Violation.countDocuments({ _id: { $in: quote.items.map(item => item.violationId) },
    parkingSessionId: sessionId, userId, status: 'PENDING', paymentPausedAt: null, checkoutReservation: null });
  if (count !== quote.items.length) return false;
  return !await require('../models/CheckoutAttempt').exists({ sessionId, status: { $in: ['pending', 'paid'] } })
    && !await require('../models/PaymentIntent').exists({ sessionId, purpose: 'KIOSK_CHECKOUT', status: { $in: ['CREATED', 'PENDING', 'PAID'] } });
}

function assertQuote(quote) {
  if (!quote || !Array.isArray(quote.items) || quote.items.some(item => !Number.isSafeInteger(item.amount) || item.amount < 0)
    || new Set(quote.items.map(item => String(item.violationId))).size !== quote.items.length
    || quote.total !== quote.items.reduce((sum, item) => sum + item.amount, 0)) throw fail('Invalid violation payment snapshot');
}
const signature = quote => quote.items.map(item => `${item.violationId}:${item.amount}:${JSON.stringify(item.calculationSnapshot || null)}${item.tierMode === 'elapsed_time' ? `:tier:${item.tierIndex}` : ''}`).sort().join('|');

async function quoteSessionViolations(sessionId, options = {}) {
  await assertNoUnverifiedViolations(sessionId, options.session || null);
  const rows = await Violation.find({ parkingSessionId: sessionId, status: 'PENDING', paymentPausedAt: null }).session(options.session || null).sort({ _id: 1 }).lean();
  const items = [];
  for (const row of rows) {
    if (row.incidentId) {
      const incident = await Incident.findById(row.incidentId).session(options.session || null).lean();
      if (!incident || incident.dispute?.status === 'open') continue;
    }
    if (row.chargeType === 'percentage') {
      const frozen = row.assessmentStatus === 'finalized' && row.calculationSnapshot;
      const baseType = row.percentageBase || 'NET_PARKING_FEE';
      const base = frozen ? row.calculationSnapshot.parkingFeeBase :
        (options.parkingFeeBases?.[baseType] || (baseType === 'NORMAL_TARIFF_PRE_PACKAGE' ? options.parkingFeeBase?.normalTariffBeforePackage : options.parkingFeeBase));
      if (baseType === 'NORMAL_TARIFF_PRE_PACKAGE' && (base?.baseType !== baseType || row.chargeContext?.vehicleGroup !== 'PACKAGE'
        || String(row.chargeContext.sessionId) !== String(sessionId))) throw fail('The original package charge basis is unavailable. Staff review is required.');
      const amount = percentageAmount(base, row.rateBasisPoints, sessionId);
      if (frozen && row.fineAmount !== amount) throw fail('Stored percentage calculation is inconsistent');
      items.push({ violationId: String(row._id), amount, title: row.title, chargeType: 'percentage', percentageBase: baseType, rateBasisPoints: row.rateBasisPoints,
        calculationSnapshot: frozen || { parkingFeeBase: base, rateBasisPoints: row.rateBasisPoints, amount } });
    } else items.push({ violationId: String(row._id), amount: row.fineAmount, title: row.title });
    if (row.chargeContext?.vehicleGroup) items[items.length - 1].vehicleGroup = row.chargeContext.vehicleGroup;
    // Pin the confirmed tier even if adjacent tiers happen to have the same price.
    if (row.tierMode === 'elapsed_time') Object.assign(items[items.length - 1], {
      tierMode: row.tierMode, tierIndex: row.tierIndex, tierAfterMinutes: row.tierAfterMinutes,
    });
  }
  const result = { total: items.reduce((sum, item) => sum + item.amount, 0), items };
  if (items.some(item => item.chargeType === 'percentage')) {
    result.parkingFeeBases = Object.fromEntries(items.filter(item => item.chargeType === 'percentage').map(item => [item.percentageBase, item.calculationSnapshot.parkingFeeBase]));
    result.parkingFeeBase = options.parkingFeeBase || result.parkingFeeBases.NET_PARKING_FEE || items.find(item => item.calculationSnapshot)?.calculationSnapshot.parkingFeeBase;
  }
  return result;
}

async function assertCurrentQuote(sessionId, quote, session) {
  assertQuote(quote);
  const current = await quoteSessionViolations(sessionId, { session, parkingFeeBase: quote.parkingFeeBase, parkingFeeBases: quote.parkingFeeBases });
  if (signature(current) !== signature(quote)) throw fail('The issued charges changed. Refresh the checkout invoice');
}

async function finalizePercentage(sessionId, item, session) {
  if (item.chargeType !== 'percentage') return;
  const calculation = item.calculationSnapshot;
  if (!calculation || percentageAmount(calculation.parkingFeeBase, item.rateBasisPoints, sessionId) !== item.amount
    || calculation.amount !== item.amount || calculation.rateBasisPoints !== item.rateBasisPoints) throw fail('Invalid percentage calculation snapshot');
  const row = await Violation.findById(item.violationId).session(session).lean();
  if (!row || String(row.parkingSessionId) !== String(sessionId) || row.chargeType !== 'percentage' || row.rateBasisPoints !== item.rateBasisPoints) throw fail('Percentage formula changed');
  if ((row.percentageBase || 'NET_PARKING_FEE') !== (item.percentageBase || 'NET_PARKING_FEE')
    || (row.percentageBase === 'NORMAL_TARIFF_PRE_PACKAGE' && calculation.parkingFeeBase.baseType !== row.percentageBase)) throw fail('Percentage basis changed');
  if (row.assessmentStatus === 'finalized') {
    if (row.fineAmount !== item.amount || JSON.stringify(row.calculationSnapshot) !== JSON.stringify(calculation)) throw fail('Percentage quote is already locked by a different calculation');
    return;
  }
  const hours = row.policySnapshot?.rule?.paymentWindowHours || 72;
  const result = await Violation.updateOne({ _id: row._id, status: 'PENDING', chargeType: 'percentage', assessmentStatus: 'pending_checkout',
    fineAmount: null, checkoutReservation: null, paymentPausedAt: null }, { $set: { fineAmount: item.amount,
    calculationSnapshot: calculation, assessmentStatus: 'finalized', finalizedAt: new Date(), paymentDueAt: new Date(Date.now() + hours * 3600000) } }, { session });
  if (result.modifiedCount !== 1) throw fail('A violation calculation was reserved concurrently');
}

async function reserveSessionViolations({ sessionId, quote, reservation, session }) {
  if (!session?.inTransaction()) throw new Error('Violation reservation requires an active transaction');
  await assertCurrentQuote(sessionId, quote, session);
  for (const item of quote.items) {
    await finalizePercentage(sessionId, item, session);
    const result = await Violation.updateOne({ _id: item.violationId, parkingSessionId: sessionId, fineAmount: item.amount, status: 'PENDING', paymentPausedAt: null, ...(item.tierMode === 'elapsed_time' ? { tierMode: item.tierMode, tierIndex: item.tierIndex } : {}), $or: [{ checkoutReservation: null }, { 'checkoutReservation.kind': reservation.kind, 'checkoutReservation.id': reservation.id }] }, { $set: { checkoutReservation: reservation } }, { session });
    if (!result.matchedCount) throw fail('A violation payment is already in progress or changed');
    const row = await Violation.findById(item.violationId).session(session);
    if (row.incidentId && !await Incident.findOneAndUpdate({ _id: row.incidentId, 'dispute.status': { $ne: 'open' } }, { $inc: { revision: 1 } }, { session })) throw fail('Violation is disputed');
  }
}

// Call only after the provider confirms the old order is terminal and fully unpaid.
async function releaseSessionViolations({ reservation, session }) {
  await Violation.updateMany({ status: 'PENDING', chargeType: 'percentage', 'checkoutReservation.kind': reservation.kind, 'checkoutReservation.id': reservation.id },
    { $set: { assessmentStatus: 'pending_checkout', fineAmount: null }, $unset: { checkoutReservation: 1, calculationSnapshot: 1, finalizedAt: 1, paymentDueAt: 1 } }, { session });
  return Violation.updateMany({ status: 'PENDING', 'checkoutReservation.kind': reservation.kind, 'checkoutReservation.id': reservation.id }, { $unset: { checkoutReservation: 1 } }, { session });
}

async function settleSessionViolations({ sessionId, quote, paymentMethod, paymentIntentId, checkoutAttemptId, confirmedBy, walletOwnerId, session }) {
  if (!session?.inTransaction()) throw new Error('Violation checkout requires an active transaction');
  await assertCurrentQuote(sessionId, quote, session);
  if (paymentMethod === 'wallet' && quote.items.length) {
    if (!walletOwnerId) throw fail('A verified session wallet owner is required');
    if (paymentIntentId || checkoutAttemptId) throw fail('Wallet checkout cannot also settle a bank or cash receipt');
    if (await require('../models/CheckoutAttempt').exists({ sessionId, status: { $in: ['pending', 'paid'] } }).session(session)
      || await require('../models/PaymentIntent').exists({ sessionId, purpose: 'KIOSK_CHECKOUT', status: { $in: ['CREATED', 'PENDING', 'PAID'] } }).session(session))
      throw fail('A checkout payment is already in progress. Complete or cancel it before paying with the wallet');
  }
  const seen = new Set();
  for (const item of quote.items) {
    if (seen.has(String(item.violationId))) throw fail('Duplicate violation in payment snapshot');
    seen.add(String(item.violationId));
    await finalizePercentage(sessionId, item, session);
    const reservation = checkoutAttemptId ? { kind: 'attempt', id: checkoutAttemptId } : paymentIntentId ? { kind: 'intent', id: paymentIntentId } : null;
    const row = await Violation.findOneAndUpdate({ _id: item.violationId, parkingSessionId: sessionId, fineAmount: item.amount, status: 'PENDING', paymentPausedAt: null, ...(paymentMethod === 'wallet' ? { userId: walletOwnerId } : {}), ...(reservation ? { $or: [{ checkoutReservation: null }, { 'checkoutReservation.kind': reservation.kind, 'checkoutReservation.id': reservation.id }] } : { checkoutReservation: null }) }, { $set: { status: 'PAID', paidAt: new Date(), paymentMethod: item.amount === 0 ? null : paymentMethod, paymentIntentId: paymentIntentId || null, checkoutAttemptId: checkoutAttemptId || null }, $unset: { checkoutReservation: 1 } }, { new: true, session });
    if (!row) throw fail('A violation changed after quoting; reconcile payment before checkout');
    if (row.incidentId) {
      const incident = await Incident.findOneAndUpdate({ _id: row.incidentId, 'dispute.status': { $ne: 'open' } }, { $inc: { revision: 1 }, $push: { audit: { action: 'COUNTER_PAYMENT', actor: confirmedBy, note: `Paid via ${paymentMethod}`, at: new Date() } } }, { new: true, session });
      if (!incident) throw fail('Violation payment is paused for review');
    }
    if (paymentMethod === 'wallet' && row.fineAmount > 0) {
      const debit = await require('./walletService').debitWallet(walletOwnerId, row.fineAmount, `Violation checkout ${row._id}`, {
        refSource: 'violation', refSourceId: row._id, idempotencyKey: `violation:${row._id}:checkout`, session,
      });
      row.walletTransactionId = debit.transaction._id;
      await row.save({ session });
    }
    if (row.fineAmount > 0) await Revenue.create([{ type: 'VIOLATION', amount: row.fineAmount, sourceId: row._id, sourceModel: 'Violation', userId: row.userId || undefined, createdBy: confirmedBy || row.createdBy, paymentIntentId: paymentIntentId || undefined, walletTransactionId: row.walletTransactionId || undefined, metadata: { paymentMethod, parkingSessionId: sessionId, checkoutAttemptId: checkoutAttemptId || null } }], { session });
  }
}
module.exports = { assertNoUnverifiedViolations, quoteSessionViolations, canPaySessionViolationsWithWallet, reserveSessionViolations, releaseSessionViolations, settleSessionViolations };
