const fail = () => Object.assign(new Error('The net parking fee for this visit is unavailable. Staff must review the parking settlement before charging a percentage.'), { statusCode: 409, code: 'VIOLATION_PARKING_BASE_UNAVAILABLE' });
const money = value => Number.isSafeInteger(value) && value >= 0;

async function buildParkingFeeBase({ parkingSession, booking, pricing, settlement, asOf = new Date(), keepPaused = false, transaction, strict = true }) {
  try {
    const base = { version: 1, sessionId: String(parkingSession._id), quoteTime: new Date(asOf).toISOString(), source: parkingSession.type || 'WALK_IN' };
    if (parkingSession.type !== 'BOOKING') {
      const amount = parkingSession.type === 'SUBSCRIPTION' ? (pricing?.amountToPay ?? pricing?.finalTotal) : pricing?.finalTotal;
      if (!money(amount)) throw fail();
      const result = { ...base, amount };
      if (parkingSession.type === 'SUBSCRIPTION' && pricing?.pricingConfigSnapshot) {
        const normal = await require('./pricingEngine').calculatePrice(parkingSession.checkInTime, asOf, true, pricing.pricingConfigSnapshot);
        if (!money(normal.finalTotal)) throw fail();
        result.normalTariffBeforePackage = { ...base, amount: normal.finalTotal,
          baseType: 'NORMAL_TARIFF_PRE_PACKAGE', pricingVersion: pricing.pricingVersion,
          pricingConfigSnapshot: pricing.pricingConfigSnapshot };
      }
      return result;
    }
    if (!booking || !money(booking.prepaidAmount) || !money(settlement?.actualParkingCharge)) throw fail();
    const breakdown = require('./bookingRefundService').getPaymentBreakdown(booking);
    const previous = await require('../models/Session').find({ bookingId: booking._id, _id: { $ne: parkingSession._id }, status: 'completed' })
      .select('violationParkingFeeBase').session(transaction || null).lean();
    // Old visits have no trustworthy allocation receipt. Never guess their share.
    if (previous.some(visit => !money(visit.violationParkingFeeBase?.amount))) throw fail();
    const allocatedBefore = previous.reduce((sum, visit) => sum + visit.violationParkingFeeBase.amount, 0);
    const usage = settlement.actualParkingCharge;
    const retained = keepPaused ? Math.min(breakdown.parkingAmount, usage)
      : breakdown.parkingAmount - Number(settlement.parkingRefund ?? settlement.refundAmount ?? 0) - Number(settlement.feeAmount || 0);
    const totalParkingAmount = retained + Math.max(usage - breakdown.parkingAmount, 0);
    if (!money(totalParkingAmount) || !money(allocatedBefore) || totalParkingAmount < allocatedBefore) throw fail();
    return { ...base, bookingId: String(booking._id), amount: totalParkingAmount - allocatedBefore, totalParkingAmount, allocatedBefore };
  } catch (error) { if (strict) throw error; return null; }
}

function percentageAmount(base, rateBasisPoints, sessionId) {
  if (!base || base.version !== 1 || String(base.sessionId) !== String(sessionId) || !money(base.amount)
    || !Number.isInteger(rateBasisPoints) || rateBasisPoints < 1 || rateBasisPoints > 10000
    || !Number.isFinite(new Date(base.quoteTime).getTime())) throw fail();
  const result = (BigInt(base.amount) * BigInt(rateBasisPoints) + 5000n) / 10000n;
  if (result > 50000000n) throw Object.assign(new Error('Calculated violation charge exceeds the supported maximum; staff review is required.'), { statusCode: 409 });
  return Number(result);
}

module.exports = { buildParkingFeeBase, percentageAmount };
