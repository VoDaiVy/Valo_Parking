const Session = require('../models/Session');
const Booking = require('../models/Booking');
const Vehicle = require('../models/Vehicle');
const Log = require('../models/SlotAuditLog');
const Incident = require('../models/ParkingViolationIncident');
const { normalizeLicensePlate } = require('../utils/licensePlateUtils');
const fail = message => Object.assign(new Error(message), { statusCode: 409 });
const sameId = (left, right) => String(left || '') === String(right || '');
const plateQuery = plate => new RegExp('^' + [...plate].join('[^A-Z0-9]*') + '$', 'i');

// A checked-in session identifies this parking visit. Vehicle registration is
// optional metadata; its owner is never used to decide who booked the visit.
async function resolveIncidentSession(item, transaction = null) {
  const plate = normalizeLicensePlate(item.normalizedPlate || '');
  if (!plate) throw fail('A detected license plate is required to match the parking session');
  const source = await Log.findById(item.logId).select('sessionId detectedPlate createdAt').session(transaction).lean();
  if (!source?.createdAt || normalizeLicensePlate(source.detectedPlate || '') !== plate)
    throw fail('The original observation cannot be matched to this plate; review the current camera log');
  let parkingSession = item.sessionId
    ? await Session.findById(item.sessionId).session(transaction).lean() : null;
  if (item.sessionId && !parkingSession) throw fail('The linked parking session no longer exists');
  if (!parkingSession && source.sessionId) {
    const original = await Session.findById(source.sessionId).session(transaction).lean();
    // Camera alerts can reference the innocent holder of the occupied slot.
    if (original && normalizeLicensePlate(original.licensePlate || '') === plate) parkingSession = original;
  }
  if (!parkingSession) {
    const candidates = await Session.find({ licensePlate: plateQuery(plate), status: 'active', checkOutTime: null })
      .limit(2).session(transaction).lean();
    if (candidates.length > 1) throw fail('Multiple active sessions match this plate; Staff must resolve the session ambiguity');
    parkingSession = candidates[0];
  }
  if (!parkingSession) throw fail('No checked-in parking session matches this plate; verify the entry ticket or booking first');
  if (normalizeLicensePlate(parkingSession.licensePlate || '') !== plate)
    throw fail('The parking session plate does not match the violation evidence');
  if (parkingSession.status !== 'active' || parkingSession.checkOutTime)
    throw fail('This parking visit has already ended; an old warning cannot be charged to another visit');
  if (!parkingSession.checkInTime || new Date(parkingSession.checkInTime) > new Date(source.createdAt))
    throw fail('This observation belongs to an earlier parking visit; use a log from the current check-in');
  const booking = parkingSession.bookingId
    ? await Booking.findById(parkingSession.bookingId).select('userId licensePlate').session(transaction).lean() : null;
  if (parkingSession.bookingId && !booking) throw fail('The booking linked to this parking session cannot be verified');
  if (booking && normalizeLicensePlate(booking.licensePlate || '') !== plate)
    throw fail('The booking plate does not match this parking session');
  const userId = parkingSession.userId || booking?.userId || null;
  if (item.userId && !sameId(item.userId, userId))
    throw fail('The session contact account changed; Staff must review the incident before assigning the charge');
  if (!item.sessionId && await Incident.exists({ _id: { $ne: item._id }, sessionId: parkingSession._id,
    normalizedPlate: plate, $or: [{ active: true }, { violationId: { $type: 'objectId' }, recheckedAt: { $gte: source.createdAt } }] }).session(transaction))
    throw fail('Another incident already tracks this parking visit; open that incident instead of issuing a duplicate charge');
  const vehicleReference = parkingSession.vehicleId || item.vehicleId;
  const vehicle = vehicleReference
    ? await Vehicle.findOne({ _id: vehicleReference, licensePlate: plateQuery(plate), status: 'approved' }).select('_id').session(transaction).lean()
    : null;
  if (!item.sessionId) item.episodeKey = `${parkingSession._id}:${plate}`;
  item.sessionId = parkingSession._id;
  item.userId = userId || undefined;
  item.vehicleId = vehicle?._id;
  require('./violationChargeContextService').bindChargeContext(item, parkingSession);
  return { parkingSession, userId, vehicleId: vehicle?._id, bookingId: parkingSession.bookingId || null,
    snapshot: { sessionId: parkingSession._id, licensePlate: plate, type: parkingSession.type,
      checkInTime: parkingSession.checkInTime, bookingId: parkingSession.bookingId || null,
      contactRole: userId ? (parkingSession.bookingId ? 'BOOKING_CONTACT' : 'SESSION_CONTACT') : 'GUEST',
      verifiedAt: new Date() } };
}
module.exports = { resolveIncidentSession };
