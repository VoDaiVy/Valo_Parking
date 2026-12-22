const { normalizeLicensePlate } = require('../utils/licensePlateUtils');

function mayReleaseSlot(slot, session) {
  const plate = normalizeLicensePlate(session.licensePlate);
  const observation = slot.aiObservation || {};
  const detected = normalizeLicensePlate(observation.detectedPlate || '');
  // expectedPlate/sessionId may identify the innocent assigned holder, while
  // detectedPlate identifies a different vehicle physically occupying the space.
  if (detected && detected !== plate) return false;
  if (observation.sessionId && String(observation.sessionId) !== String(session._id)) return false;
  const assigned = session.parkingSlot && session.floorId
    && String(slot.floorID) === String(session.floorId)
    && slot.slotNumber === String(session.parkingSlot).trim().toUpperCase();
  return Boolean((detected && detected === plate) || observation.sessionId && String(observation.sessionId) === String(session._id)
    || (!observation.occupied && assigned)
    || (!observation.occupied && plate && normalizeLicensePlate(observation.expectedPlate || '') === plate));
}

function checkoutAlertFilter(session, endedAt = new Date()) {
  const plate = normalizeLicensePlate(session.licensePlate);
  if (!plate || !session.checkInTime || !Number.isFinite(new Date(session.checkInTime).getTime()))
    throw new Error('Verified checkout visit identity is required before closing camera alerts.');
  const plateRegex = new RegExp('^' + [...plate].join('[^A-Z0-9]*') + '$', 'i');
  return {
    status: 'PENDING',
    changeType: { $in: ['VIOLATION_DETECTED', 'WARNING_ISSUED'] },
    detectedPlate: plateRegex,
    createdAt: { $gte: new Date(session.checkInTime), $lte: new Date(endedAt) },
    // The camera sometimes binds the assigned slot holder's session instead
    // of the offending vehicle. An explicit different session is never stolen.
    $or: [{ sessionId: session._id }, { sessionId: null }],
  };
}
module.exports = { mayReleaseSlot, checkoutAlertFilter };
