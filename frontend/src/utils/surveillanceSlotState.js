/**
 * Shared classifier for camera surveillance & 3D live-grid slot statuses.
 * Enforces:
 * - Occupied slot (`occupied: true`) resolves to 1 primary vehicle status.
 * - Empty slot (`occupied: false`) in Camera AI tracks active session movement, HELD, BOOKED, or AVAILABLE
 *   (keeping VIP & Maintenance on the 3D live map only so camera overlays remain uncluttered).
 */
export function surveillanceSlotState(result) {
  const type = result?.violationType || result?.status || null;
  const isDoubleParking = type === 'DOUBLE_PARKING_VIOLATION' || Boolean(result?.occupiedByOverlap);
  const isBookingConflict = type === 'BOOKING_SLOT_CONFLICT';
  const isWrongSlot = type === 'WRONG_SLOT_VIOLATION' || isBookingConflict;
  const isUnauthorized = type === 'UNAUTHORIZED_PARKING' || type === 'UNAUTHORIZED_OCCUPANCY';
  const isOverdueTransit = type === 'OVERDUE_TRANSIT';
  const isOverdueExit = type === 'OVERDUE_EXIT';
  const isMisplacedHeld = type === 'MISPLACED_HELD';
  const isPendingPark = type === 'CHECKED_IN_PENDING_PARK';
  const isExiting = type === 'EXITING_TO_GATE';
  const isTransit = isPendingPark || isExiting || isMisplacedHeld;

  const isHeldSlot = type === 'HELD';
  const isBookedSlot = type === 'BOOKED';
  const isReservedEmpty = isHeldSlot || isBookedSlot;

  const isViolation =
    isDoubleParking ||
    isWrongSlot ||
    isUnauthorized ||
    isOverdueTransit ||
    isOverdueExit ||
    (Boolean(result?.isViolation) && !isTransit && !isReservedEmpty);

  const isOccupied =
    !isOverdueTransit &&
    !isOverdueExit &&
    !isMisplacedHeld &&
    !isReservedEmpty &&
    Boolean(result?.occupied || result?.status === 'OCCUPIED_VALID' || isViolation);

  const isValidParked = isOccupied && !isViolation;
  const isTrulyAvailable = !isOccupied && !isViolation && !isTransit && !isOverdueTransit && !isOverdueExit && !isReservedEmpty;

  const slotConflict = result?.slotConflict || null;

  return {
    type,
    isDoubleParking,
    isBookingConflict,
    isWrongSlot,
    isUnauthorized,
    isOverdueTransit,
    isOverdueExit,
    isMisplacedHeld,
    isPendingPark,
    isExiting,
    isTransit,
    isHeldSlot,
    isBookedSlot,
    isReservedEmpty,
    isViolation,
    isOccupied,
    isValidParked,
    isTrulyAvailable,
    slotConflict,
  };
}

export function formatConflictSummary(conflict) {
  if (!conflict || !conflict.type) return '';
  if (conflict.type === 'BOOKED') {
    return `Booked by ${conflict.conflictingPlate || 'reservation'}`;
  }
  if (conflict.type === 'HELD') {
    return `Held${conflict.conflictingPlate ? ` for ${conflict.conflictingPlate}` : ''}`;
  }
  if (conflict.type === 'VIP') {
    return `VIP slot (${conflict.ownerName || 'VIP member'})`;
  }
  if (conflict.type === 'SESSION_OVERLAP') {
    return `Shared active session (${conflict.conflictingPlate || 'conflict'})`;
  }
  if (conflict.type === 'BOOKED_NOT_CHECKED_IN') {
    return 'Booked vehicle — gate check-in missing';
  }
  if (conflict.type === 'BOOKED_OUT_OF_WINDOW') {
    return 'Reservation outside active window';
  }
  return conflict.message || 'Slot conflict';
}
