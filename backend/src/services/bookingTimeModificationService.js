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
  source === 'AI_QUICK' && expectedPreviousEnd === undefined;

const BOOKING_LATE_CHECK_IN_MS = 15 * 60 * 1000;
const EXTENSION_MINUTES = 30;
const EXTENSION_STEP_MINUTES = 15;
const EXTENSION_MAX_TOTAL_HOURS = 24;
const EXTENSION_SLOT_BUFFER_MINUTES = 10;
const ADJACENT_MERGE_OPERATION = 'ADJACENT_MERGE';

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

const validateExtensionWindow = ({
  booking, newStart, newEnd, expectedPreviousStart, expectedPreviousEnd,
  operation, adjacentStart, adjacentEnd, now = new Date(),
}) => {
  if (!booking) fail('Booking not found', 404, 'BOOKING_NOT_FOUND');
  if (!['PAID', 'ACTIVE', 'PAUSED'].includes(booking.status)) {
    fail('This booking can no longer be extended.', 409, 'BOOKING_EXTENSION_STATUS_INVALID');
  }
  const previousStart = new Date(booking.scheduledStart);
  const previousEnd = new Date(expectedPreviousEnd);
  const start = newStart === undefined ? previousStart : new Date(newStart);
  const end = new Date(newEnd);
  if ([previousStart, previousEnd, start, end].some((value) => Number.isNaN(+value))) {
    fail('Invalid extension time.', 400, 'BOOKING_EXTENSION_TIME_INVALID');
  }
  if (expectedPreviousStart !== undefined
    && +new Date(expectedPreviousStart) !== +previousStart) {
    fail('The booking start time changed. Please request a new quote.', 409, 'BOOKING_CONTINUATION_CHANGED');
  }
  if (+previousEnd !== +booking.scheduledEnd) {
    fail('The booking end time changed. Please request a new quote.', 409, 'BOOKING_CONTINUATION_CHANGED');
  }
  const append = +start === +previousStart && end > previousEnd;
  const prepend = start < previousStart && +end === +previousEnd;
  if (!append && !prepend) {
    fail('The requested time must extend exactly one side of the booking.', 400, 'BOOKING_EXTENSION_TIME_INVALID');
  }
  const direction = prepend ? 'PREPEND' : 'APPEND';
  const isAdjacentMerge = operation === ADJACENT_MERGE_OPERATION;
  if (isAdjacentMerge) {
    const requestedStart = new Date(adjacentStart);
    const requestedEnd = new Date(adjacentEnd);
    const validAdjacentRange = !Number.isNaN(+requestedStart) && !Number.isNaN(+requestedEnd)
      && requestedStart < requestedEnd
      && (prepend
        ? +requestedStart === +start && +requestedEnd === +previousStart
        : +requestedStart === +previousEnd && +requestedEnd === +end);
    if (!validAdjacentRange) {
      fail('The booking ranges must touch exactly to be merged.', 400, 'ADJACENT_MERGE_NOT_CONTIGUOUS');
    }
  }
  if (prepend && booking.status !== 'PAID') {
    fail('Only a paid booking that has not started can be extended earlier.', 409, 'BOOKING_EXTENSION_STATUS_INVALID');
  }
  if (prepend && start <= now) {
    fail('The earlier start time must still be in the future.', 409, 'BOOKING_CONTINUATION_STARTED');
  }
  if (append && now >= previousEnd) fail('The booking has already ended.', 409, 'BOOKING_CONTINUATION_ENDED');
  const addedMilliseconds = prepend ? +previousStart - +start : +end - +previousEnd;
  const minimumAddedMinutes = isAdjacentMerge ? EXTENSION_MINUTES
    : prepend ? EXTENSION_STEP_MINUTES : EXTENSION_MINUTES;
  if (addedMilliseconds < minimumAddedMinutes * 60000) {
    fail(`The added time must be at least ${minimumAddedMinutes} minutes.`, 400, 'BOOKING_EXTENSION_TOO_SHORT');
  }
  const changedBoundary = prepend ? start : end;
  if ((changedBoundary.getTime() / 60000) % EXTENSION_STEP_MINUTES !== 0) {
    fail(`The new time must use ${EXTENSION_STEP_MINUTES}-minute intervals.`, 400, 'BOOKING_EXTENSION_STEP_INVALID');
  }
  if (+end - +start > EXTENSION_MAX_TOTAL_HOURS * 3600000) {
    fail(`A booking may not exceed ${EXTENSION_MAX_TOTAL_HOURS} hours.`, 400, 'BOOKING_EXTENSION_TOO_LONG');
  }
  if (append && booking.status === 'PAID' && now > new Date(+previousStart + BOOKING_LATE_CHECK_IN_MS)) {
    fail('The check-in window for the booking has ended.', 409, 'BOOKING_CONTINUATION_CHECK_IN_EXPIRED');
  }
  return { previousStart, previousEnd, start, end, direction, operation: isAdjacentMerge ? operation : null };
};

const assertExtensionState = async (
  booking, expectedPreviousEnd, end, now = new Date(), session = null,
  { newStart, expectedPreviousStart, operation, adjacentStart, adjacentEnd } = {},
) => {
  const window = validateExtensionWindow({
    booking, newStart, newEnd: end, expectedPreviousStart, expectedPreviousEnd,
    operation, adjacentStart, adjacentEnd, now,
  });
  if (booking.status === 'ACTIVE' && !await Session.exists({
    bookingId: booking._id, status: 'active', checkOutTime: null,
  }).session(session)) {
    fail('The vehicle is no longer in an active parking session.', 409, 'BOOKING_CONTINUATION_CHANGED');
  }
  // PAUSED intentionally has no active Session: checkout completed the previous
  // visit while the paid booking continues to reserve the space.
  return window;
};

const calculateExtensionParkingQuote = async ({
  booking, start, end, direction,
  ownershipFinder = findActiveSlotOwnership,
  priceCalculator = pricingEngine.calculatePrice,
  pricingConfig,
}) => {
  const addedStart = direction === 'PREPEND' ? start : booking.scheduledEnd;
  const addedEnd = direction === 'PREPEND' ? booking.scheduledStart : end;
  const ownership = await ownershipFinder({
    floorId: booking.floorId, slotCode: booking.parkingSlot, at: addedStart,
  });
  if (ownership && String(ownership.ownerId) === String(booking.userId)) {
    const entitlementEnd = ownership.expireAt ? new Date(ownership.expireAt) : addedEnd;
    if (entitlementEnd >= addedEnd) return {
      extraAmount: 0,
      pricingBreakdown: {
        basis: 'MEMBERSHIP_COVERAGE', dynamicMultiplier: 1,
        marginalTariffPrice: 0, roundingStep: 1000, additionalCharge: 0,
      },
    };
    const effectiveConfig = pricingConfig || await pricingEngine.getActivePricingConfig();
    const pricing = await priceCalculator(
      entitlementEnd > addedStart ? entitlementEnd : addedStart,
      addedEnd,
      true,
      effectiveConfig,
    );
    const multiplier = Number(booking.paymentBreakdownSnapshot?.dynamicMultiplier || 1);
    const extraAmount = Math.max(0, Math.ceil((pricing.finalTotal * multiplier) / 1000) * 1000);
    return {
      extraAmount,
      pricingBreakdown: {
        basis: 'MEMBERSHIP_PARTIAL_COVERAGE',
        currentTariffPrice: null,
        mergedTariffPrice: null,
        marginalTariffPrice: Number(pricing.finalTotal || 0),
        dynamicMultiplier: multiplier,
        roundingStep: 1000,
        additionalCharge: extraAmount,
      },
    };
  }
  // Use the marginal price under the current tariff. Repricing both ranges with
  // the same config makes historical tariff changes cancel out, and avoids
  // charging the same time block twice when an extension stays inside it.
  const effectiveConfig = pricingConfig || await pricingEngine.getActivePricingConfig();
  const [before, after] = await Promise.all([
    priceCalculator(booking.scheduledStart, booking.scheduledEnd, true, effectiveConfig),
    priceCalculator(start, end, true, effectiveConfig),
  ]);
  const multiplier = Number(booking.paymentBreakdownSnapshot?.dynamicMultiplier || 1);
  const marginal = Math.max(0, Number(after.finalTotal || 0) - Number(before.finalTotal || 0));
  const extraAmount = Math.max(0, Math.ceil((marginal * multiplier) / 1000) * 1000);
  return {
    extraAmount,
    pricingBreakdown: {
      basis: 'MARGINAL_CURRENT_TARIFF',
      currentTariffPrice: Number(before.finalTotal || 0),
      mergedTariffPrice: Number(after.finalTotal || 0),
      marginalTariffPrice: marginal,
      dynamicMultiplier: multiplier,
      roundingStep: 1000,
      additionalCharge: extraAmount,
      voucherReapplied: false,
      servicesRepriced: false,
    },
  };
};

const calculateExtensionParkingAmount = async (options) => (
  await calculateExtensionParkingQuote(options)
).extraAmount;

const quoteBookingExtension = async ({
  booking, userId, newStart, newEnd, expectedPreviousStart, expectedPreviousEnd,
  operation, adjacentStart, adjacentEnd, now = new Date(),
}) => {
  const window = await assertExtensionState(
    booking, expectedPreviousEnd, newEnd, now, null,
    { newStart, expectedPreviousStart, operation, adjacentStart, adjacentEnd },
  );
  const { previousStart, previousEnd, start, end, direction } = window;
  const parkingQuote = await calculateExtensionParkingQuote({ booking, start, end, direction });
  const { extraAmount, pricingBreakdown } = parkingQuote;
  const wallet = extraAmount > 0 ? await walletService.getOrCreateWallet(userId) : null;
  const walletBalance = Number(wallet?.balance || 0);
  return {
    direction,
    operation: window.operation,
    previousStart,
    previousEnd,
    newStart: start,
    newEnd: end,
    extraAmount,
    refundAmount: 0,
    newPrice: Number(booking.prepaidAmount || 0) + extraAmount,
    walletBalance,
    hasEnoughBalance: walletBalance >= extraAmount,
    durationHours: (+end - +start) / 3600000,
    bufferMinutes: window.operation === ADJACENT_MERGE_OPERATION ? 0 : EXTENSION_SLOT_BUFFER_MINUTES,
    pricingBreakdown,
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
  if (booking.status !== 'PAID') {
    fail('Booking time can only be edited before check-in');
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
  validateExtensionWindow, assertExtensionState, quoteBookingExtension,
  calculateExtensionParkingAmount,
  calculateExtensionParkingQuote,
  EXTENSION_MINUTES, EXTENSION_STEP_MINUTES, EXTENSION_MAX_TOTAL_HOURS,
  EXTENSION_SLOT_BUFFER_MINUTES,
  ADJACENT_MERGE_OPERATION,
};
