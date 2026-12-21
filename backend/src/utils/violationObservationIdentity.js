const { normalizeLicensePlate } = require('./licensePlateUtils');

function observationIdentity(plate, session, booking) {
  const detected = normalizeLicensePlate(plate);
  const actual = session && normalizeLicensePlate(session.licensePlate) === detected ? session : null;
  const reservation = booking && normalizeLicensePlate(booking.licensePlate) === detected ? booking : null;
  return { session: actual, expectedSlot: actual?.parkingSlot || reservation?.parkingSlot || null };
}
module.exports = { observationIdentity };
