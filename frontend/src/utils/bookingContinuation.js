import { BOOKING_TIME_STEP_MINUTES } from './bookingTimePolicy.js';

const plateKey = (plate = '') => String(plate).toUpperCase().replace(/[^A-Z0-9]/g, '');

export function findPreviousBookingForExtension(bookings, plate, requestedStart, now = Date.now()) {
  const key = plateKey(plate);
  if (!key) return undefined;
  const startMs = new Date(requestedStart).getTime();

  let nearest;
  for (const booking of bookings) {
    if (!booking._id || plateKey(booking.licensePlate) !== key) continue;
    const status = String(booking.status).toUpperCase();
    const eligible = (status === 'PAID' && booking.isOwnedByRequester === true)
      || (['ACTIVE', 'PAUSED'].includes(status) && booking.isCurrentlyParked === true);
    if (!eligible) continue;
    const previousEnd = Date.parse(booking.scheduledEnd);
    const gap = startMs - previousEnd;
    if (!(previousEnd > now && gap >= 0 && gap <= BOOKING_TIME_STEP_MINUTES * 60000)) continue;
    if (!nearest || previousEnd > Date.parse(nearest.scheduledEnd)) nearest = booking;
  }
  return nearest;
}
