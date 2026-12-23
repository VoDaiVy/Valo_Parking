import type { BookingStatus, SlotStatus } from './booking.types';

export interface BookingChangedEvent {
  bookingId: string;
  status: BookingStatus;
  booking?: unknown;
  serviceRequestId?: string;
  serviceStatus?: string;
}

export interface SlotStatusChangedEvent {
  floorId: string;
  slotCode: string;
  status: SlotStatus;
}

export interface SocketEvents {
  'booking:changed': BookingChangedEvent;
  'slot:status_changed': SlotStatusChangedEvent;
}
