const parkingId = value => String(value?._id || value || '');
const normalizeSlotCode = value => String(value || '').trim().toUpperCase();
const parkingSlotKey = (floorId, code) => {
  const floor = parkingId(floorId);
  const slot = normalizeSlotCode(code);
  return floor && slot ? `${floor}:${slot}` : null;
};

// Never guess a floor from a display code shared by multiple floors.
function requireFloorScope(...values) {
  const floors = [...new Set(values.map(parkingId).filter(Boolean))];
  if (floors.length !== 1) {
    throw Object.assign(new Error(floors.length ? 'Parking floor does not match this record.' : 'Parking floor ID is required.'), {
      statusCode: floors.length ? 409 : 400,
    });
  }
  return floors[0];
}

module.exports = { parkingId, normalizeSlotCode, parkingSlotKey, requireFloorScope };
