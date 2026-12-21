// Match main's distinction between physical occupancy and session movement.
export function surveillanceSlotState(result) {
  const type = result?.violationType || result?.status;
  const isDoubleParking = type === 'DOUBLE_PARKING_VIOLATION' || Boolean(result?.occupiedByOverlap);
  const isWrongSlot = type === 'WRONG_SLOT_VIOLATION';
  const isUnauthorized = type === 'UNAUTHORIZED_PARKING';
  const isOverdueTransit = type === 'OVERDUE_TRANSIT';
  const isOverdueExit = type === 'OVERDUE_EXIT';
  const isMisplacedHeld = type === 'MISPLACED_HELD';
  const isPendingPark = type === 'CHECKED_IN_PENDING_PARK';
  const isExiting = type === 'EXITING_TO_GATE';
  const isTransit = isPendingPark || isExiting || isMisplacedHeld;
  const isViolation = isDoubleParking || isWrongSlot || isUnauthorized || isOverdueTransit || isOverdueExit || (Boolean(result?.isViolation) && !isTransit);
  const isOccupied = !isOverdueTransit && !isOverdueExit && !isMisplacedHeld && Boolean(result?.occupied || result?.status === 'OCCUPIED_VALID' || isViolation);
  return { isDoubleParking, isWrongSlot, isUnauthorized, isOverdueTransit, isOverdueExit, isMisplacedHeld, isPendingPark, isExiting, isTransit, isViolation, isOccupied };
}
