const Booking = require('../models/Booking');
const Session = require('../models/Session');
const { assertVehicleBookingAvailable } = require('./bookingSlotCommitService');
const pricingEngine = require('./pricingEngine');
const walletService = require('./walletService');
const { findActiveSlotOwnership } = require('./membershipSlotOwnershipService');

const fail = (message, statusCode = 400, code = 'BOOKING_MODIFICATION_INVALID') => {
  throw Object.assign(new Error(message), { statusCode, code });
};

const supportsBookingTimeModification = (source, expectedPreviousEnd) =>
  source === 'AI_QUICK' || (source === 'MANUAL_CONTINUATION' && typeof expectedPreviousEnd === 'string');

const BOOKING_LATE_CHECK_IN_MS = 15 * 60 * 1000;

async function assertBookingContinuation(booking, expectedPreviousEnd, end, now = new Date(), session = null) {
  const previousEnd = new Date(expectedPreviousEnd);
  if (+previousEnd !== +booking.scheduledEnd || end <= previousEnd) {
    fail('The original booking time changed. Please check it again.', 409, 'BOOKING_CONTINUATION_CHANGED');
  }
  if (now >= previousEnd) {
    fail('The original booking has ended. Please make a separate booking.', 409, 'BOOKING_CONTINUATION_ENDED');
  }
  if (booking.status === 'PAID') {
    if (+now > +booking.scheduledStart + BOOKING_LATE_CHECK_IN_MS) {
      fail('The check-in window for the original booking has ended.', 409, 'BOOKING_CONTINUATION_CHECK_IN_EXPIRED');
    }
  } else if (!await Session.exists({ bookingId: booking._id, status: 'active', checkOutTime: null }).session(session)) {
    fail('The vehicle is no longer in an active parking session.', 409, 'BOOKING_CONTINUATION_CHANGED');
  }
  return previousEnd;
}

const calculateModifiedBookingPrice = ({ booking, parkingPrice }) => {
  const newParkingAmount = Math.max(0, Number(parkingPrice) || 0);
  const capturedParkingAmount = booking?.paymentBreakdownSnapshot?.parkingAmount;
  const hasCapturedBreakdown = capturedParkingAmount !== null
    && capturedParkingAmount !== undefined
    && Number.isFinite(Number(capturedParkingAmount));

  // Only the parking component changes with the time range. Keep already-paid
  // services and the captured voucher benefit intact instead of repricing the
  // whole booking as if it contained parking only.
  const preservedNonParkingAmount = hasCapturedBreakdown
    ? Number(booking.prepaidAmount || 0) - Number(capturedParkingAmount)
    : 0;

  return {
    newParkingAmount,
    preservedNonParkingAmount,
    newPrice: Math.max(0, newParkingAmount + preservedNonParkingAmount),
  };
};

const quoteBookingTimeModification = async ({
  booking,
  userId,
  newStart,
  newEnd,
  expectedPreviousEnd,
  now = new Date(),
  bookingSource,
}) => {
  if (!supportsBookingTimeModification(bookingSource, expectedPreviousEnd)) {
    fail('Not found', 404, 'AI_QUICK_BOOKING_ONLY');
  }
  if (!booking) fail('Booking not found', 404, 'BOOKING_NOT_FOUND');
  if (!['PAID', 'ACTIVE', 'PAUSED'].includes(booking.status)) {
    fail('Booking can only be modified in PAID, ACTIVE, or PAUSED status');
  }
  if (booking.modificationCount >= 3) {
    fail('You have reached the limit of 3 modifications for this booking', 400, 'BOOKING_MODIFICATION_LIMIT');
  }
  const isContinuation = expectedPreviousEnd !== undefined;
  if (!isContinuation && booking.status === 'PAID'
    && booking.scheduledStart.getTime() - now.getTime() < 30 * 60 * 1000) {
    fail('Booking can only be modified at least 30 minutes before the original start time');
  }

  const start = booking.status === 'PAID' && !isContinuation ? new Date(newStart) : booking.scheduledStart;
  const end = new Date(newEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) fail('Invalid booking time');
  if (!isContinuation && booking.status === 'PAID' && start <= now) fail('New time must be in the future');

  const availabilityStart = isContinuation ? await assertBookingContinuation(booking, expectedPreviousEnd, end, now) : start;

  const durationMs = end.getTime() - start.getTime();
  if (durationMs <= 0 || end <= now) fail('Invalid new end time');
  if (durationMs < 30 * 60 * 1000) fail('Thời gian đặt chỗ phải tối thiểu 30 phút.');

  if (isContinuation) {
    await assertVehicleBookingAvailable({
      bookingId: booking._id, vehicleId: booking.vehicleId, licensePlate: booking.licensePlate,
      start: availabilityStart, end,
    });
  }

  const subscriptionInfo = await findActiveSlotOwnership({
    floorId: booking.floorId,
    slotCode: booking.parkingSlot,
    at: start,
  });
  if (subscriptionInfo && String(subscriptionInfo.ownerId) !== String(booking.userId)) {
    fail('This slot is registered under a fixed subscription, cannot change to this time.');
  }

  const slotOverlap = await Booking.findOne({
    _id: { $ne: booking._id },
    floorId: booking.floorId,
    parkingSlot: booking.parkingSlot,
    status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
    scheduledStart: { $lt: end },
    scheduledEnd: { $gt: availabilityStart },
  });
  if (slotOverlap) fail(
    'This slot already has another booking during the new time frame',
    409,
    'BOOKING_SLOT_CONFLICT'
  );

  const pricing = await pricingEngine.calculatePrice(start, end);
  if (subscriptionInfo && String(subscriptionInfo.ownerId) === String(booking.userId)) {
    pricing.finalTotal = 0;
  }
  const capturedDynamicMultiplier = Number(booking.paymentBreakdownSnapshot?.dynamicMultiplier || 1);
  const repricedParkingAmount = Math.ceil(
    (pricing.finalTotal * capturedDynamicMultiplier) / 1000
  ) * 1000;
  const {
    newParkingAmount,
    preservedNonParkingAmount,
    newPrice,
  } = calculateModifiedBookingPrice({ booking, parkingPrice: repricedParkingAmount });
  const difference = newPrice - Number(booking.prepaidAmount || 0);
  const wallet = difference > 0 ? await walletService.getOrCreateWallet(userId) : null;

  return {
    start,
    end,
    availabilityStart,
    durationHours: pricing.durationHours,
    newParkingAmount,
    preservedNonParkingAmount,
    newPrice,
    difference,
    extraAmount: Math.max(difference, 0),
    refundAmount: Math.max(-difference, 0),
    walletBalance: Number(wallet?.balance || 0),
    hasEnoughBalance: difference <= 0 || Number(wallet?.balance || 0) >= difference,
  };
};

module.exports = {
  calculateModifiedBookingPrice, quoteBookingTimeModification, supportsBookingTimeModification,
  assertBookingContinuation, BOOKING_LATE_CHECK_IN_MS,
};
