const { normalizeLicensePlate } = require('./licensePlateUtils');

const ACTIVE_BOOKING_STATUSES = Object.freeze(['PAID', 'ACTIVE', 'PAUSED']);

const buildVehicleBookingOverlapQuery = ({ vehicleId, licensePlate, start, end }) => {
  const normalizedPlate = normalizeLicensePlate(licensePlate);
  const vehicleMatches = [];
  if (vehicleId) vehicleMatches.push({ vehicleId });
  if (normalizedPlate) vehicleMatches.push({ licensePlate: normalizedPlate });
  if (!vehicleMatches.length) throw new Error('Vehicle ID or license plate is required');

  return {
    ...(vehicleMatches.length === 1 ? vehicleMatches[0] : { $or: vehicleMatches }),
    status: { $in: ACTIVE_BOOKING_STATUSES },
    scheduledStart: { $lt: end },
    scheduledEnd: { $gt: start },
  };
};

const assertVehicleNotInLot = async ({
  Session: sessionModel,
  licensePlate,
  start,
  session = null,
}) => {
  if (!licensePlate) return;
  const normalizedPlate = normalizeLicensePlate(licensePlate);
  if (!normalizedPlate) return;

  const Session = sessionModel || require('../models/Session');
  const query = Session.findOne({
    licensePlate: normalizedPlate,
    status: 'active',
  });
  const activeSession = session ? await query.session(session) : await query;
  if (!activeSession) return;

  const checkIn = new Date(activeSession.checkInTime);
  const hours = Math.max(Number(activeSession.expectedDurationHours) || 1, 0);
  const expectedCheckoutTime = new Date(checkIn.getTime() + (hours * 60 * 60 * 1000));
  const safeExpectedCheckoutTime = Number.isNaN(expectedCheckoutTime.getTime())
    ? null
    : expectedCheckoutTime;

  // An expected checkout is only an estimate. While the session remains
  // active, every booking channel must treat the vehicle as still in the lot.
  const err = new Error(
    `Xe ${normalizedPlate} đang đỗ trong bãi và chưa ra. Chưa thể tạo lượt đặt chỗ mới.`
  );
  err.code = 'VEHICLE_CURRENTLY_PARKED';
  err.statusCode = 400;
  err.data = {
    licensePlate: normalizedPlate,
    checkInTime: activeSession.checkInTime,
    expectedCheckoutTime: safeExpectedCheckoutTime,
  };
  throw err;
};

module.exports = {
  ACTIVE_BOOKING_STATUSES,
  buildVehicleBookingOverlapQuery,
  assertVehicleNotInLot,
};

