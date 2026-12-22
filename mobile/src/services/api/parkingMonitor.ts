import { apiClient } from './client';
import type { APIResponse } from '@/types/api';
import type { ParkingFloor } from '@/types/booking.types';
import type { StaffSession } from './staff';
import type { SlotAuditLog } from './operations';
import type { ParkingSlotVisualStatus } from '@/utils/parkingSlotStatus';
export interface MonitorSummary {
  total: number;
  available: number;
  occupied: number;
  reserved: number;
  held: number;
  maintenance: number;
  physicalOccupied: number;
  activeSessions?: number;
}
export interface MonitorScanRequest {
  requestId: string;
  status: 'requested' | 'scanning' | 'completed' | 'failed' | 'expired' | 'cancelled';
  expiresAt: string;
  message?: string;
}
export interface MonitorSource {
  floorId: string;
  status: 'offline' | 'stale' | 'online' | 'calibrating';
  cameraStatus: string;
  autoScan: boolean;
  lastScanAt: string | null;
  canRequestScan?: boolean;
  lastError?: string;
  request?: MonitorScanRequest | null;
}
export interface MonitorSlot {
  slotId: string;
  floorId: string;
  slotCode: string;
  operationalStatus: ParkingSlotVisualStatus;
  physicallyOccupied: boolean;
  availabilityReason: string;
  session: StaffSession | null;
  assignment: { sessionId: string; expectedSlot: string; licensePlate: string } | null;
  observation: {
    occupied: boolean;
    detectedPlate: string | null;
    expectedSlot: string | null;
    violationType: string | null;
    isViolation: boolean;
    observedAt: string | null;
    freshness: 'unknown' | 'stale' | 'fresh';
  };
  hold: { holdId: string; expiresAt: string; bookingSource: string } | null;
  booking: { bookingId: string; scheduledStart: string; scheduledEnd: string } | null;
  incidentId: string | null;
  logId: string | null;
  allowedActions: string[];
}
export interface MonitorSnapshot {
  schemaVersion: number;
  serverTime: string;
  generatedAt: string;
  floors: (ParkingFloor & { summary: MonitorSummary })[];
  summary: MonitorSummary;
  slots: MonitorSlot[];
  alerts: MonitorSlot[];
  sessions: StaffSession[];
  dbSlots: {
    _id: string;
    floorID: string;
    slotNumber: string;
    status: string;
    slotType?: string;
    reservedFor: boolean;
  }[];
  sourceHealth: MonitorSource[];
}
const base = '/staff/parking-monitor';
const labels: Record<string, string> = {
  available: 'Available',
  occupied: 'Occupied',
  reserved: 'Reserved',
  held: 'On hold',
  maintenance: 'Maintenance',
  fresh: 'Recent observation',
  stale: 'Last scan is old',
  unknown: 'Not yet observed',
  online: 'Connected',
  offline: 'Disconnected',
  calibrating: 'Calibrating',
  CHECKED_IN_PENDING_PARK: 'Waiting to park',
  OVERDUE_TRANSIT: 'Parking arrival overdue',
  MISPLACED_HELD: 'Assigned space held; vehicle parked elsewhere',
  EXITING_TO_GATE: 'Heading to exit gate',
  OVERDUE_EXIT: 'Exit overdue',
  WRONG_SLOT_VIOLATION: 'Parked in the wrong space',
  UNAUTHORIZED_PARKING: 'Unregistered vehicle',
  UNAUTHORIZED_OCCUPANCY: 'Unregistered vehicle',
  DOUBLE_PARKING_VIOLATION: 'Multiple spaces occupied',
};
export const monitorLabel = (value: string) => labels[value] || value;
export const parkingMonitorApi = {
  snapshot: () => apiClient.get<APIResponse<MonitorSnapshot>>(base),
  camera: (floorId: string) =>
    apiClient.get<APIResponse<MonitorSource & { image: string | null }>>(
      `${base}/camera/${encodeURIComponent(floorId)}`,
    ),
  requestScan: (floorId: string, requestId: string) =>
    apiClient.post<APIResponse<MonitorScanRequest>>(`${base}/scan-requests`, {
      floorId,
      requestId,
    }),
  session: (id: string) =>
    apiClient.get<
      APIResponse<{ session: StaffSession; owner: { name: string; phone: string; email: string } }>
    >(`${base}/sessions/${encodeURIComponent(id)}`),
  violation: (slot: MonitorSlot) =>
    apiClient.get<APIResponse<SlotAuditLog>>(
      `${base}/slots/${encodeURIComponent(slot.slotId)}/violation`,
      { params: { incidentId: slot.incidentId } },
    ),
  action: (slot: MonitorSlot, action: string, reason: string, actualSlotCode?: string) =>
    apiClient.post<APIResponse<unknown> & { auditWarning?: string }>(
      `${base}/slots/${encodeURIComponent(slot.slotId)}/actions/${encodeURIComponent(action)}`,
      { reason, actualSlotCode },
    ),
};
