const Session = require('../models/Session');
const Booking = require('../models/Booking');
const BookingHold = require('../models/BookingHold');
const Slot = require('../models/Slot');
const ParkingFloor = require('../models/ParkingFloor');
const pricingEngine = require('./pricingEngine');

const { DEFAULT_EARLY_ARRIVAL_RULE, normalizeEarlyArrivalRule } = require('../utils/earlyArrivalPolicy');
const { getEffectiveEarlyArrivalPolicy } = require('./earlyArrivalPolicyService');
const EARLY_GRACE_MINUTES = 15;

const normalizeSlotCode = (value) => String(value || '').trim().toUpperCase();

function classifyEarlyArrival(scheduledStart, now = new Date(), rule = DEFAULT_EARLY_ARRIVAL_RULE) {
  rule = normalizeEarlyArrivalRule(rule);
  const startMs = new Date(scheduledStart).getTime();
  const earlyMinutes = Math.max(0, Math.ceil((startMs - new Date(now).getTime()) / 60000)) || 0;
  const common = { isEarly: earlyMinutes > 0, earlyMinutes, graceMinutes: rule.graceMinutes,
    graceEntryTime: Number.isFinite(startMs) ? new Date(startMs - rule.graceMinutes * 60000) : null };
  if (earlyMinutes <= rule.graceMinutes) {
    return { ...common, tier: earlyMinutes ? 'GRACE_15M' : 'ON_TIME', feeType: 'free', feeValue: 0,
      surchargePercent: 0, requiresConfirmation: false };
  }
  const index = rule.tiers.findIndex(t => t.upToMinutes == null || earlyMinutes <= t.upToMinutes);
  const tier = rule.tiers[index];
  return { ...common, tier: 'CUSTOM', tierIndex: index, feeType: tier.feeType, feeValue: tier.value,
    surchargePercent: tier.feeType === 'percent' ? tier.value : 0, requiresConfirmation: true };
}

async function quoteEarlyArrivalFee(scheduledStart, now = new Date(), config = null) {
  const { rule, policyVersionId } = await getEffectiveEarlyArrivalPolicy(now);
  const classification = classifyEarlyArrival(scheduledStart, now, rule);
  let baseBlockPrice = 0;
  if (classification.feeType === 'percent') {
    const pricing = await pricingEngine.calculatePrice(now, scheduledStart, true, config);
    baseBlockPrice = Number(pricing?.finalTotal || 0);
  }
  const rawFee = classification.feeType === 'fixed' ? classification.feeValue
    : classification.feeType === 'percent' ? baseBlockPrice * classification.feeValue / 100 : 0;
  const earlyFeeAmount = Math.round(rawFee / rule.roundingStep) * rule.roundingStep;
  return { ...classification, baseBlockPrice, earlyFeeAmount, policyVersionId, policyRuleSnapshot: rule };
}

async function checkSlotAvailabilityForWindow(floorId, slotCode, startTime, endTime, excludeBookingId = null, excludeHoldId = null) {
  const normSlot = normalizeSlotCode(slotCode);
  if (!floorId || !normSlot) {
    return { available: false, reason: 'INVALID_SLOT' };
  }

  const now = new Date();
  const [activeSession, slotDoc, overlappingBooking, activeHold] = await Promise.all([
    Session.findOne({
      floorId,
      parkingSlot: normSlot,
      status: 'active',
    }).select('_id').lean(),
    Slot.findOne({
      floorID: floorId,
      slotNumber: normSlot,
    }).select('status aiObservation').lean(),
    Booking.findOne({
      ...(excludeBookingId ? { _id: { $ne: excludeBookingId } } : {}),
      floorId,
      parkingSlot: normSlot,
      status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
      scheduledStart: { $lt: endTime },
      scheduledEnd: { $gt: startTime },
    }).select('_id scheduledStart scheduledEnd').lean(),
    BookingHold.findOne({
      ...(excludeHoldId ? { _id: { $ne: excludeHoldId } } : {}),
      floorId,
      slotCode: normSlot,
      status: 'active',
      expiresAt: { $gt: now },
      startTime: { $lt: endTime },
      endTime: { $gt: startTime },
    }).select('_id').lean(),
  ]);

  if (activeSession) return { available: false, reason: 'OCCUPIED_SESSION' };
  if (slotDoc && (['maintenance', 'occupied'].includes(slotDoc.status) || slotDoc.aiObservation?.occupied)) {
    return { available: false, reason: 'OCCUPIED_PHYSICAL' };
  }
  if (overlappingBooking) return { available: false, reason: 'OVERLAPPING_BOOKING' };
  if (activeHold) return { available: false, reason: 'ACTIVE_HOLD' };

  return { available: true, reason: null };
}

async function findEarlyCheckInContext(booking, now = new Date()) {
  if (!booking) return null;
  const scheduledStart = new Date(booking.scheduledStart);
  const scheduledEnd = new Date(booking.scheduledEnd);
  const quote = await quoteEarlyArrivalFee(scheduledStart, now);
  if (!quote.isEarly) return null;

  const slotFloorId = booking.floorId?._id || booking.floorId;
  const slotCode = normalizeSlotCode(booking.parkingSlot);
  const slotCheck = await checkSlotAvailabilityForWindow(
    slotFloorId,
    slotCode,
    now,
    scheduledStart,
    booking._id
  );

  let canSwapFullWindow = false;
  if (!slotCheck.available) {
    const publishedFloors = await ParkingFloor.find({
      status: { $nin: ['draft', 'archived'] },
      acceptsBookings: { $ne: false },
    }).select('_id layoutData').lean();

    for (const floor of publishedFloors) {
      const elements = floor.layoutData?.elements || [];
      for (const el of elements) {
        if (!el?.type || !String(el.type).startsWith('slot') || el.type === 'slot-moto') continue;
        const candidateCode = normalizeSlotCode(el.name);
        if (!candidateCode) continue;
        const checkFull = await checkSlotAvailabilityForWindow(
          floor._id,
          candidateCode,
          now,
          scheduledEnd,
          booking._id
        );
        if (checkFull.available) {
          canSwapFullWindow = true;
          break;
        }
      }
      if (canSwapFullWindow) break;
    }
  }

  return {
    bookingId: booking._id,
    floorId: slotFloorId,
    floorName: booking.floorId?.name || null,
    parkingSlot: slotCode,
    scheduledStart: booking.scheduledStart,
    scheduledEnd: booking.scheduledEnd,
    ...quote,
    bookedSlotAvailableNow: slotCheck.available,
    bookedSlotConflictReason: slotCheck.reason,
    canSwapFullWindow,
  };
}

async function quoteBookingSessionSettlement(booking, currentSession, asOf = new Date()) {
  const bookingRefundService = require('./bookingRefundService');
  const earlyInfo = currentSession?.earlyCheckIn;
  if (!earlyInfo?.isEarlyCheckIn) {
    return bookingRefundService.quoteEarlyCheckout(booking, currentSession, asOf);
  }

  const scheduledStart = new Date(earlyInfo.scheduledStartAtEntry || booking.scheduledStart);
  const earlyFee = earlyInfo.tier === 'GRACE_15M' ? 0 : Number(earlyInfo.earlyFeeAmount || 0);

  // Within <= 15m grace window: anchor check-in to scheduledStart so grace entry is 0 VND
  if (earlyInfo.tier === 'GRACE_15M') {
    const anchoredSession = {
      ...(currentSession.toObject ? currentSession.toObject() : currentSession),
      checkInTime: asOf >= scheduledStart ? scheduledStart : asOf,
    };
    return bookingRefundService.quoteEarlyCheckout(booking, anchoredSession, asOf);
  }

  // Departed after booking window began: settle [scheduledStart -> asOf] + early arrival fee
  if (asOf >= scheduledStart) {
    const anchoredSession = {
      ...(currentSession.toObject ? currentSession.toObject() : currentSession),
      checkInTime: scheduledStart,
    };
    const baseSettlement = await bookingRefundService.quoteEarlyCheckout(booking, anchoredSession, asOf);
    return {
      ...baseSettlement,
      earlyCheckInFee: earlyFee,
      extraAmount: Number(baseSettlement.extraAmount || 0) + earlyFee,
    };
  }

  // New policy sessions settle the accepted fee even when leaving before the booking starts.
  // Legacy sessions retain their original actual-usage settlement.
  if (earlyInfo.policyRuleSnapshot) {
    const anchoredSession = {
      ...(currentSession.toObject ? currentSession.toObject() : currentSession),
      checkInTime: asOf,
    };
    const baseSettlement = await bookingRefundService.quoteEarlyCheckout(booking, anchoredSession, asOf);
    return { ...baseSettlement, earlyCheckInFee: earlyFee,
      extraAmount: Number(baseSettlement.extraAmount || 0) + earlyFee };
  }

  const baseSettlement = await bookingRefundService.quoteEarlyCheckout(booking, currentSession, asOf);
  return {
    ...baseSettlement,
    earlyCheckInFee: earlyFee,
  };
}

module.exports = {
  EARLY_GRACE_MINUTES,
  classifyEarlyArrival,
  quoteEarlyArrivalFee,
  checkSlotAvailabilityForWindow,
  findEarlyCheckInContext,
  quoteBookingSessionSettlement,
};
