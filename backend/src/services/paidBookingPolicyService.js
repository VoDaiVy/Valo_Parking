const { authorizeSlotReservation } = require('./slotReservationAuthorizationService');
const Booking = require('../models/Booking');
const Policy = require('../models/Policy');
const RefundRuleVersion = require('../models/RefundRuleVersion');
const { cloneLegacyRefundRule } = require('./refundLegacyDefaults');
const { normalizeRule } = require('./refundEngine');
const voucherService = require('./voucherService');
const BookingHold = require('../models/BookingHold');
const { assertBookingSlotAvailable } = require('./bookingSlotCommitService');

const withSession = (query, session) => (session ? query.session(session) : query);

const getEffectiveRefundPolicySnapshot = async ({ session } = {}) => {
  const policy = await withSession(
    Policy.findOne({
      controlsBookingRefunds: true,
      category: 'refund',
      status: 'published',
      deletedAt: null,
      currentVersionId: { $ne: null },
    }).lean(),
    session
  );

  if (!policy) {
    return {
      source: 'legacy-v1',
      policyId: null,
      policyVersionId: null,
      policyVersionNumber: null,
      refundRuleVersionId: null,
      capturedAt: new Date(),
      rule: normalizeRule(cloneLegacyRefundRule()),
    };
  }

  const refundRule = await withSession(
    RefundRuleVersion.findOne({
      policyId: policy._id,
      policyVersionId: policy.currentVersionId,
      status: 'published',
    }).lean(),
    session
  );

  if (!refundRule) {
    return {
      source: 'legacy-v1',
      policyId: policy._id,
      policyVersionId: policy.currentVersionId,
      policyVersionNumber: policy.currentVersionNumber,
      refundRuleVersionId: null,
      capturedAt: new Date(),
      rule: normalizeRule(cloneLegacyRefundRule()),
    };
  }

  return {
    source: 'published-rule',
    policyId: policy._id,
    policyVersionId: policy.currentVersionId,
    policyVersionNumber: policy.currentVersionNumber,
    refundRuleVersionId: refundRule._id,
    capturedAt: new Date(),
    rule: normalizeRule(refundRule),
  };
};

const buildPaymentBreakdown = (booking, input = {}) => {
  const totalAmount = Math.max(0, Math.floor(Number(booking.prepaidAmount) || 0));
  const explicitServiceAmount = Math.max(0, Math.floor(Number(input.serviceAmount) || 0));
  const serviceAmount = Math.min(explicitServiceAmount, totalAmount);
  const explicitParkingAmount =
    input.parkingAmount === undefined
      ? totalAmount - serviceAmount
      : Math.max(0, Math.floor(Number(input.parkingAmount) || 0));
  const parkingAmount = Math.min(explicitParkingAmount, totalAmount - serviceAmount);

  return {
    parkingAmount,
    serviceAmount,
    totalAmount,
    source: input.source || 'calculated',
    dynamicMultiplier: Number(input.dynamicMultiplier
      ?? booking.paymentBreakdownSnapshot?.dynamicMultiplier
      ?? 1),
    busynessScore: input.busynessScore
      ?? booking.paymentBreakdownSnapshot?.busynessScore
      ?? null,
    adjustedTotal: Number(input.adjustedTotal
      ?? booking.paymentBreakdownSnapshot?.adjustedTotal
      ?? totalAmount),
    voucherId: input.voucherId
      ?? booking.paymentBreakdownSnapshot?.voucherId
      ?? null,
    voucherDiscount: input.voucherDiscount
      ?? booking.paymentBreakdownSnapshot?.voucherDiscount
      ?? null,
    discountedTotal: input.discountedTotal
      ?? booking.paymentBreakdownSnapshot?.discountedTotal
      ?? null,
  };
};

const attachPaidBookingSnapshots = async (booking, input = {}) => {
  if (booking.refundPolicySnapshot?.source && booking.paymentBreakdownSnapshot?.source) {
    return booking;
  }

  if (booking.status === 'PAID') {
    if (!input.session) {
      const transaction = await require('mongoose').startSession();
      try {
        transaction.startTransaction();
        const result = await attachPaidBookingSnapshots(booking, { ...input, session: transaction });
        await transaction.commitTransaction();
        return result;
      } catch (error) {
        if (transaction.inTransaction()) await transaction.abortTransaction();
        if (error.hasErrorLabel?.('TransientTransactionError')) error.statusCode = 409;
        throw error;
      } finally { await transaction.endSession(); }
    }
    await authorizeSlotReservation({ floorId: booking.floorId, slotCode: booking.parkingSlot,
      userId: booking.userId, vehicleId: booking.vehicleId, licensePlate: booking.licensePlate,
      at: booking.scheduledStart, end: booking.scheduledEnd, purpose: 'booking', session: input.session,
      paymentOrderCode: input.paymentOrderCode });
  }

  const snapshot =
    input.refundPolicySnapshot ||
    (await getEffectiveRefundPolicySnapshot({ session: input.session }));

  booking.paymentBreakdownSnapshot = buildPaymentBreakdown(booking, input);
  booking.refundPolicySnapshot = snapshot;
  await booking.save(input.session ? { session: input.session } : undefined);
  if (booking.status === 'PAID' && require('./parkingPassService').isPassIssuanceEnabled()) {
    const pass = await require('./parkingPassService').ensureBookingPass(booking, { session: input.session });
    if (process.env.TELEGRAM_BOT_TOKEN) await require('./telegramService').enqueueBookingTicket(booking, { session: input.session, passId: pass._id });
  }
  return booking;
};

const transitionPendingBookingToPaid = async (booking, input = {}) => {
  if (!input.session) {
    const transaction = await require('mongoose').startSession();
    let result;
    try {
      await transaction.withTransaction(async () => { result = await transitionPendingBookingToPaid(booking, { ...input, session: transaction }); });
      return result;
    } finally { await transaction.endSession(); }
  }
  if (booking.status === 'PAID') {
    return { booking, transitioned: false };
  }

  await assertBookingSlotAvailable({
    floorId: booking.floorId, slotCode: booking.parkingSlot, userId: booking.userId,
    vehicleId: booking.vehicleId, licensePlate: booking.licensePlate,
    start: booking.scheduledStart, end: booking.scheduledEnd, bookingId: booking._id,
    paymentBookingId: booking._id, checkCartHolds: true, session: input.session,
  });
  if (booking.vietqrHoldId) {
    const consumed = await BookingHold.updateOne({
      _id: booking.vietqrHoldId, paymentBookingId: booking._id, userId: booking.userId,
      floorId: booking.floorId, slotCode: booking.parkingSlot, startTime: booking.scheduledStart,
      endTime: booking.scheduledEnd, status: 'active', expiresAt: { $gt: new Date() },
    }, { $set: { status: 'consumed' } }, { session: input.session });
    if (!consumed.modifiedCount) {
      throw Object.assign(new Error('The VietQR booking hold has expired.'), { code: 'BOOKING_HOLD_EXPIRED', statusCode: 409 });
    }
  }

  const refundPolicySnapshot =
    input.refundPolicySnapshot ||
    (await getEffectiveRefundPolicySnapshot({ session: input.session }));
  const paymentBreakdownSnapshot = buildPaymentBreakdown(booking, input);
  const query = Booking.findOneAndUpdate(
    { _id: booking._id, status: 'PENDING' },
    {
      $set: {
        status: 'PAID',
        paymentBreakdownSnapshot,
        refundPolicySnapshot,
      },
    },
    { new: true, runValidators: true }
  );
  if (input.session) query.session(input.session);

  const updated = await query;
  if (updated) {
    if (require('./parkingPassService').isPassIssuanceEnabled()) {
      const pass = await require('./parkingPassService').ensureBookingPass(updated, { session: input.session });
      if (process.env.TELEGRAM_BOT_TOKEN) await require('./telegramService').enqueueBookingTicket(updated, { session: input.session, passId: pass._id });
    }
    await voucherService.markVoucherUsed({ bookingId: updated._id, session: input.session });
    return { booking: updated, transitioned: true };
  }

  const currentQuery = Booking.findById(booking._id);
  if (input.session) currentQuery.session(input.session);
  const current = await currentQuery;
  if (!current) {
    throw Object.assign(new Error('Booking not found'), { statusCode: 404 });
  }
  return { booking: current, transitioned: false };
};

module.exports = {
  attachPaidBookingSnapshots,
  buildPaymentBreakdown,
  getEffectiveRefundPolicySnapshot,
  transitionPendingBookingToPaid,
};
