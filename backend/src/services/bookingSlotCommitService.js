const Booking = require('../models/Booking');
const BookingHold = require('../models/BookingHold');
const { authorizeSlotReservation } = require('./slotReservationAuthorizationService');
const { ACTIVE_BOOKING_STATUSES } = require('../utils/bookingVehicleOverlap');

const conflict = (message, code) => Object.assign(new Error(message), { statusCode: 409, code });

async function assertBookingSlotAvailable({
  floorId, slotCode, userId, vehicleId, licensePlate, start, end, session,
  bookingId, paymentOrderCode, paymentBookingId, includePending = false,
  checkCartHolds = false, purpose = 'booking',
}) {
  // All booking writers serialize on the same physical slot document.
  await authorizeSlotReservation({
    floorId, slotCode, userId, vehicleId, licensePlate, at: start, end, purpose, session,
    paymentOrderCode, paymentBookingId,
  });
  const slot = String(slotCode).trim().toUpperCase();
  const overlapping = await Booking.exists({
    ...(bookingId ? { _id: { $ne: bookingId } } : {}),
    floorId, parkingSlot: slot,
    status: { $in: includePending ? [...ACTIVE_BOOKING_STATUSES, 'PENDING'] : ACTIVE_BOOKING_STATUSES },
    scheduledStart: { $lt: end }, scheduledEnd: { $gt: start },
  }).collation({ locale: 'en', strength: 2 }).session(session);
  if (overlapping) throw conflict('This space already has an overlapping booking.', 'BOOKING_SLOT_CONFLICT');
  if (checkCartHolds && await BookingHold.exists({
    floorId, slotCode: slot, status: 'active', expiresAt: { $gt: new Date() },
    startTime: { $lt: end }, endTime: { $gt: start },
    paymentOrderCode: { $exists: false }, paymentBookingId: { $exists: false },
  }).session(session)) {
    throw conflict('This space is temporarily held.', 'BOOKING_SLOT_HELD');
  }
}

module.exports = { assertBookingSlotAvailable };
