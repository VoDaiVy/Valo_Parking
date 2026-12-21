const { normalizeLicensePlate } = require('./licensePlateUtils');

const informationalTypes = ['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE', 'UNIDENTIFIED_OCCUPANCY'];
const wrongSlotTypes = ['WRONG_SLOT_VIOLATION', 'WRONG_SLOT'];
const clean = value => normalizeLicensePlate(String(value || ''));

function isViolationDetection(log) {
  if (log.changeType !== 'VIOLATION_DETECTED' || !clean(log.detectedPlate)
    || informationalTypes.includes(log.violationType)) return false;
  // An owner mismatch is still a real alert even when the vehicle's assigned slot matches.
  const differentExpectedVehicle = clean(log.expectedPlate) && clean(log.expectedPlate) !== clean(log.detectedPlate);
  return !(wrongSlotTypes.includes(log.violationType) && clean(log.expectedSlot)
    && clean(log.expectedSlot) === clean(log.slotCode) && !differentExpectedVehicle);
}

const normalizedField = field => ['-', '.', ' '].reduce((input, find) => ({
  $replaceAll: { input, find, replacement: '' },
}), { $toUpper: { $ifNull: [`$${field}`, ''] } });

// Apply before pagination/counting, without deleting historical audit documents.
function violationLogFilter() {
  return {
    changeType: 'VIOLATION_DETECTED',
    detectedPlate: { $nin: [null, ''] },
    violationType: { $nin: informationalTypes },
    $nor: [{
      violationType: { $in: wrongSlotTypes },
      $expr: { $and: [
        { $ne: [normalizedField('expectedSlot'), ''] },
        { $eq: [normalizedField('expectedSlot'), normalizedField('slotCode')] },
        { $or: [
          { $eq: [normalizedField('expectedPlate'), ''] },
          { $eq: [normalizedField('expectedPlate'), normalizedField('detectedPlate')] },
        ] },
      ] },
    }],
  };
}

module.exports = { isViolationDetection, violationLogFilter };
