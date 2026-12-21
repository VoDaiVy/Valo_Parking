export function parkingSlotKey(slot) {
  return `${slot.floorId}:${String(slot.slotCode || slot.id || '').trim().toUpperCase()}`;
}

// Holds are already filtered to the selected time range by the caller.
export function projectScheduledParkingMap(liveSlots, availableSlots, activeHolds) {
  if (!liveSlots) return null;
  const available = availableSlots && new Set(availableSlots.map(parkingSlotKey));
  const held = new Set(activeHolds.map(parkingSlotKey));
  return liveSlots.map((slot) => {
    const key = parkingSlotKey(slot);
    const liveReason = slot.availabilityReason;
    if (slot.retired || slot.acceptsBookings === false
      || ['maintenance', 'dedicated', 'closed', 'unknown'].includes(liveReason)) return slot;

    let availabilityReason = liveReason;
    if (held.has(key)) availabilityReason = 'held';
    else if (available?.has(key)) availabilityReason = 'available';
    else if (available && liveReason === 'available') availabilityReason = 'booked';
    return availabilityReason === liveReason ? slot : { ...slot, availabilityReason };
  });
}
