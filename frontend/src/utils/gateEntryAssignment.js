import { normalizeLicensePlate } from './licensePlate';

// Keep the original observation time across Socket.IO and BroadcastChannel.
export function acceptEntrySync(previous, payload, gate) {
  if (!payload?.licensePlate || String(payload.gate || 'ENTRY_1').toUpperCase() !== String(gate).toUpperCase()) return null;
  const plate = normalizeLicensePlate(payload.licensePlate);
  const committed = payload.mode === 'checked_in' || payload.entryStage === 'checked_in';
  const stage = committed ? 'checked_in' : payload.entryStage || 'verified';
  const data = committed ? payload.session : payload.verifyData;
  if (!data || (data.licensePlate && normalizeLicensePlate(data.licensePlate) !== plate)) return null;
  const assignment = entryAssignment(committed ? { ...data, isActive: true } : data);
  const at = Number(payload.assignmentAt || data.verifiedAt || payload.timestamp || payload.syncedAt || 0);
  if (!Number.isFinite(at) || !at || (previous && at < previous.at)) return null;
  if (previous?.plate === plate && previous.committed && !committed) return null;
  if (previous?.plate === plate && previous.stage === 'held' && previous.holdExpiresAt > Date.now()
    && stage === 'verified' && !data.isActive) return null;
  const key = [stage, plate, assignment.floorId, assignment.slotCode, data._id || ''].join(':');
  if (previous?.key === key && at <= previous.at) return null;
  return { ...assignment, at, key, plate, committed, stage, holdExpiresAt: new Date(payload.hold?.expiresAt || 0).getTime() };
}

export function entryAssignment(verification) {
  if (!verification) return { slotCode: '', floorId: '' };
  if (verification.isActive) return {
    slotCode: verification.parkingSlot || verification.assignedSlot || '',
    floorId: verification.floorId?._id || verification.floorId || verification.assignedFloorId?._id || verification.assignedFloorId || '',
  };
  const early = verification.upcomingBookingTooEarly;
  const earlySlotAvailable = Boolean(early?.requiresConfirmation && early.bookedSlotAvailableNow);
  if (verification.requiresSlotReallocation && !verification.slotAutoReallocated && !earlySlotAvailable) return { slotCode: '', floorId: '' };
  return { slotCode: verification.assignedSlot || verification.suggestedSlot || (earlySlotAvailable ? early.parkingSlot : '') || '',
    floorId: verification.assignedFloorId?._id || verification.assignedFloorId || verification.suggestedFloorId?._id || verification.suggestedFloorId
      || (earlySlotAvailable ? early.floorId?._id || early.floorId : '') || '' };
}

export function activeEntryAssignment(plate, sessions = []) {
  const key = normalizeLicensePlate(plate);
  if (!key) return null;
  const matches = sessions.filter(session => session.status === 'active' && !session.checkOutTime && normalizeLicensePlate(session.licensePlate) === key);
  return matches.length === 1 ? entryAssignment({ ...matches[0], isActive: true }) : null;
}
