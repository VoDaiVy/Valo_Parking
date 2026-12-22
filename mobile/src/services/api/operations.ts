import { apiClient } from './client';
import type { APIResponse } from '@/types/api';

export interface SlotAuditLog {
  _id: string;
  slotCode: string;
  detectedPlate?: string;
  expectedPlate?: string;
  expectedSlot?: string;
  status: string;
  changeType: string;
  incidentId?: string | { _id: string } | null;
  violationMessage?: string;
  resolutionNote?: string;
  createdAt: string;
  sessionId?: string | { _id: string; status?: string; checkOutTime?: string | null; parkingSlot?: string; licensePlate?: string };
  isVehicleGone?: boolean;
  isSlotEmpty?: boolean;
  isNowInCorrectSlot?: boolean;
  isRoamingMismatch?: boolean;
  currentVehicleSlot?: string;
  plateViolationCount?: number;
  vehicleCurrentStatus?: { status: string; message?: string; slotNumber?: string };
  resolutionAction?: string;
  resolverName?: string;
  resolvedAt?: string;
  notificationSummary?: { notifiedAt?: string; notifierName?: string; channels?: Partial<Record<ViolationChannel, ViolationChannelResult>> };
  floorId?: string | { _id: string; name?: string };
}

export type ViolationChannel = 'app' | 'email' | 'telegram';
export interface ViolationChannelResult {
  status: 'pending' | 'processing' | 'sent' | 'failed' | 'skipped' | 'uncertain' | 'stored' | 'queued';
  reason?: string | null;
  sentAt?: string | null;
}
export interface ViolationDelivery {
  id: string;
  notifiedAt?: string | null;
  message?: string | null;
  selectedChannels?: ViolationChannel[];
  channels: Record<ViolationChannel, ViolationChannelResult>;
}
export interface ViolationRecipientDetails {
  logId: string;
  recipient: { id: string | null; kind?: 'WALK_IN' | 'UNIDENTIFIED'; name?: string | null; email?: string; phone?: string; matchedBy?: string };
  vehicle: { plate: string; actualSlot: string; expectedSlot?: string | null; floorName?: string; checkInTime?: string | null };
  content: string;
  channels: Record<ViolationChannel, { available: boolean; reason?: string | null }>;
  delivery?: ViolationDelivery | null;
}

export interface NotificationRule {
  eventKey: string;
  name: string;
  group: string;
  enabled: boolean;
  channels: string[];
  throttleMinutes: number;
}

export const operationsService = {
  getViolation: (id: string) => apiClient.get<APIResponse<SlotAuditLog>>(`/ai/violation-logs/${encodeURIComponent(id)}`),
  getViolations: (params: { page: number; status?: string; search?: string; floorId?: string; quickRange?: string; startDate?: string; endDate?: string }) =>
    apiClient.get<APIResponse<SlotAuditLog[]> & { total?: number; totalPages?: number; hasMore?: boolean; page?: number; limit?: number }>('/ai/violation-logs', {
      params: { ...params, limit: 20 },
    }),
  getViolationEvidence: (id: string) => apiClient.get<APIResponse<{ evidenceSnapshot?: string | null; fullSnapshot?: string | null }>>(`/ai/violation-logs/${encodeURIComponent(id)}/evidence`),
  getViolationRecipient: (id: string) => apiClient.get<APIResponse<ViolationRecipientDetails>>(`/ai/violation-logs/${encodeURIComponent(id)}/recipient`),
  notifyViolation: (id: string, payload: { idempotencyKey: string; message: string; channels: ViolationChannel[] }) =>
    apiClient.post<APIResponse<ViolationDelivery>>(`/ai/violation-logs/${encodeURIComponent(id)}/notify`, payload),
  getSlotLogs: (slotCode: string, floorId: string) =>
    apiClient.get<APIResponse<SlotAuditLog[]>>(`/ai/slot-logs/${encodeURIComponent(slotCode)}`, {
      params: { floorId },
    }),
  resolveViolation: (data: {
    logId: string;
    slotCode: string;
    floorId?: string;
    action: 'ISSUE_WARNING' | 'REASSIGN_SLOT' | 'MANUAL_RESOLVE' | 'SELF_CORRECTED' | 'DISMISS';
    note: string;
    newSlotCode?: string;
    sessionId?: string;
  }) => apiClient.post<APIResponse>('/ai/resolve-violation', data),
  startMaintenance: (slotID: string, reason: string) =>
    apiClient.post<APIResponse>('/maintenance/start', { slotID, reason }),
  endMaintenance: (slotID: string) => apiClient.post<APIResponse>('/maintenance/end', { slotID }),
  getRules: () => apiClient.get<APIResponse<NotificationRule[]>>('/notifications/admin/rules'),
  updateRule: (
    eventKey: string,
    data: Pick<NotificationRule, 'enabled' | 'channels' | 'throttleMinutes'>,
  ) =>
    apiClient.put<APIResponse<NotificationRule>>(
      `/notifications/admin/rules/${encodeURIComponent(eventKey)}`,
      data,
    ),
};
