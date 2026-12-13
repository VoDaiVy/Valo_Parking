const Booking = require('../models/Booking');
const BookingHold = require('../models/BookingHold');
const BookingVehicleLock = require('../models/BookingVehicleLock');
const { normalizeLicensePlate } = require('../utils/licensePlateUtils');
const { authorizeSlotReservation } = require('./slotReservationAuthorizationService');
const { ACTIVE_BOOKING_STATUSES } = require('../utils/bookingVehicleOverlap');

const conflict = (message, code) => Object.assign(new Error(message), { statusCode: 409, code });

async function assertVehicleBookingAvailable({ vehicleId, licensePlate, start, end, bookingId, session }) {
  const plate = normalizeLicensePlate(licensePlate ?? '');
  if (!plate) return;
  if (session) {
    try {
      await BookingVehicleLock.updateOne({ _id: plate }, { $inc: { revision: 1 } }, { upsert: true, session });
    } catch (error) {
      if (error.hasErrorLabel?.('TransientTransactionError')) {
        error.statusCode = 409;
        error.message = 'This vehicle’s booking is being updated. Please retry.';
      } else if (error.code === 11000) {
        throw conflict('This vehicle’s booking is being updated. Please retry.', 'BOOKING_VEHICLE_CHANGED');
      }
      throw error;
    }
  }
  const plateMatch = new RegExp(`^${[...plate].join('[^A-Z0-9]*')}$`, 'i');
  const overlap = await Booking.exists({
    ...(bookingId ? { _id: { $ne: bookingId } } : {}),
    ...(vehicleId ? { $or: [{ vehicleId }, { licensePlate: plateMatch }] } : { licensePlate: plateMatch }),
    status: { $in: ACTIVE_BOOKING_STATUSES },
    scheduledStart: { $lt: end }, scheduledEnd: { $gt: start },
  }).session(session);
  if (overlap) throw conflict('This vehicle already has a booking during the requested time.', 'VEHICLE_BOOKING_OVERLAP');
}

async function assertBookingSlotAvailable({
  floorId, slotCode, userId, vehicleId, licensePlate, start, end, session,
  bookingId, paymentOrderCode, paymentBookingId, includePending = false,
  checkCartHolds = false, purpose = 'booking',
}) {
  if (session) {
    await assertVehicleBookingAvailable({ vehicleId, licensePlate, start, end, bookingId, session });
  }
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

module.exports = { assertBookingSlotAvailable, assertVehicleBookingAvailable };
