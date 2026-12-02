export type ParkingSlotVisualStatus =
  | 'available'
  | 'occupied'
  | 'reserved'
  | 'held'
  | 'maintenance';

interface ResolveParkingSlotStatusInput {
  hasAvailableSlot: boolean;
  isMaintenance: boolean;
  isOccupied: boolean;
  isHeld: boolean;
  isReserved: boolean;
}

export const resolveParkingSlotStatus = ({
  hasAvailableSlot,
  isMaintenance,
  isOccupied,
  isHeld,
  isReserved,
}: ResolveParkingSlotStatusInput): ParkingSlotVisualStatus => {
  if (isMaintenance) return 'maintenance';
  if (isOccupied) return 'occupied';
  if (isReserved) return 'reserved';
  if (isHeld) return 'held';
  return hasAvailableSlot ? 'available' : 'held';
};

export function parkingStatusFromLiveReason(reason: string): ParkingSlotVisualStatus {
  if (reason === 'maintenance' || reason === 'occupied' || reason === 'available') return reason;
  return reason === 'dedicated' ? 'reserved' : 'held';
}

export function parkingSlotAppearance(status: ParkingSlotVisualStatus, type: string, selected = false) {
  if (status === 'maintenance') return { background: '#fee2e2', border: '#ef4444', text: '#b91c1c' };
  if (selected) return { background: '#cffafe', border: '#06b6d4', text: '#06b6d4' };
  if (status === 'occupied') return { background: '#fecdd3', border: '#e11d48', text: '#e11d48' };
  if (status === 'reserved') return { background: '#fef08a', border: '#eab308', text: '#ca8a04' };
  if (status === 'held') return { background: '#ffedd5', border: '#f97316', text: '#c2410c' };
  if (type === 'slot-ev') return { background: '#ecfdf5', border: '#10b981', text: '#10b981' };
  if (type === 'slot-handicap') return { background: '#eff6ff', border: '#3b82f6', text: '#3b82f6' };
  if (type === 'slot-moto') return { background: '#fffbeb', border: '#f59e0b', text: '#f59e0b' };
  return { background: '#ffffff', border: '#94a3b8', text: '#64748b' };
}

export const isParkingSlotSelectable = (
  status: ParkingSlotVisualStatus,
  hasAvailableSlot: boolean,
) => hasAvailableSlot && status === 'available';

// Parking layout convention: lowercase slot codes belong to the VIP-only zone.
export const isVipParkingSlotLayoutName = (slotName: unknown) => {
  const value = String(slotName ?? '').trim();
  return value.length > 0 && value !== value.toUpperCase();
};
