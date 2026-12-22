export const parkingId = (value) => String(value?._id || value || '');
export const normalizeSlotCode = (value) => String(value || '').trim().toUpperCase();

export function parkingSlotKey(floorId, slotCode) {
  const floor = parkingId(floorId);
  const code = normalizeSlotCode(slotCode);
  return floor && code ? `${floor}:${code}` : null;
}

export function indexParkingSlots(rows, codeField, floorField = 'floorId') {
  return rows.reduce((map, row) => {
    const key = parkingSlotKey(row[floorField], row[codeField]);
    if (key) map[key] = row;
    return map;
  }, Object.create(null));
}

export function mergeFloorObservations(dbStatuses, floorScans) {
  const map = new Map();
  const add = (row) => {
    const key = parkingSlotKey(row.floorId, row.slotCode);
    if (key) map.set(key, row);
  };
  dbStatuses.forEach(add);
  Object.entries(floorScans).forEach(([floorId, scans]) => {
    scans.forEach(row => add({ ...row, floorId }));
  });
  return [...map.values()];
}

export function removeFloorObservation(floorScans, floorId, slotCode) {
  const floor = parkingId(floorId);
  if (!floor) return floorScans;
  const next = { ...floorScans };
  if (!slotCode) delete next[floor];
  else next[floor] = (next[floor] || []).filter(row => normalizeSlotCode(row.slotCode) !== normalizeSlotCode(slotCode));
  return next;
}
