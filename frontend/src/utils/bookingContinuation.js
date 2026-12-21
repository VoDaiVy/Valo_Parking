const plateKey = (plate = '') => String(plate).toUpperCase().replace(/[^A-Z0-9]/g, '');

export function findPreviousBookingForExtension(bookings, plate, requestedStart, now = Date.now()) {
  const key = plateKey(plate);
  if (!key) return undefined;
  const startMs = new Date(requestedStart).getTime();

  let nearest;
  for (const booking of bookings) {
    if (!booking._id || plateKey(booking.licensePlate) !== key) continue;
    const status = String(booking.status).toUpperCase();
    const eligible = (['PAID', 'PAUSED'].includes(status) && booking.isOwnedByRequester === true)
      || (status === 'ACTIVE' && booking.isCurrentlyParked === true);
    if (!eligible) continue;
    const previousEnd = Date.parse(booking.scheduledEnd);
    const gap = startMs - previousEnd;
    if (!(previousEnd > now && gap === 0)) continue;
    if (!nearest || previousEnd > Date.parse(nearest.scheduledEnd)) nearest = booking;
  }
  return nearest;
}

export function findNextBookingForPrepend(bookings, plate, requestedEnd, now = Date.now()) {
  const key = plateKey(plate);
  if (!key) return undefined;
  const endMs = new Date(requestedEnd).getTime();

  let nearest;
  for (const booking of bookings) {
    if (!booking._id || plateKey(booking.licensePlate) !== key) continue;
    if (String(booking.status).toUpperCase() !== 'PAID' || booking.isOwnedByRequester !== true) continue;
    const nextStart = Date.parse(booking.scheduledStart);
    const gap = nextStart - endMs;
    if (!(nextStart > now && gap === 0)) continue;
    if (!nearest || nextStart < Date.parse(nearest.scheduledStart)) nearest = booking;
  }
  return nearest;
}
