import { apiClient } from './client';
import type { APIResponse } from '@/types/api';

export type IncidentAction =
  | 'verify'
  | 'notify'
  | 'contact'
  | 'confirm-continued'
  | 'recheck'
  | 'quote'
  | 'issue'
  | 'escalate'
  | 'correct'
  | 'dismiss'
  | 'disputes';
export interface ParkingIncident {
  _id: string;
  normalizedPlate: string;
  type?: string;
  status: string;
  logIds?: string[];
  sourceLogId?: string;
  actualSlot?: string;
  expectedSlot?: string;
  correctionDeadline?: string | null;
  policySnapshot?: {
    policyId?: string;
    policyVersionId?: string;
    versionNumber?: number;
    title?: string;
    rule?: unknown;
  } | null;
  fineAmount?: number | null;
  violationId?:
    | string
    | {
        _id: string;
        status?: string;
        calculationSnapshot?: { rateBasisPoints?: number; amount: number; parkingFeeBase: { amount: number } };
    assessmentStatus?: string;
        rateBasisPoints?: number;
        fineAmount?: number | null;
        paymentDueAt?: string;
        evidenceImages?: string[];
      }
    | null;
  violation?: {
    _id: string;
    status: string;
    calculationSnapshot?: { rateBasisPoints?: number; amount: number; parkingFeeBase: { amount: number } };
    assessmentStatus?: string;
    rateBasisPoints?: number;
    fineAmount: number | null;
    paymentDueAt?: string;
    evidenceImages?: string[];
  } | null;
  assessmentStatus?: string;
  rateBasisPoints?: number;
  escalation?: { tierIndex: number; nextAfterMinutes?: number; nextTierAt?: string; canEscalate?: boolean };
  financialStatus?: string;
  paymentDueAt?: string;
  allowedActions?: string[];
  evidenceImages?: string[];
  evidenceSnapshot?: string;
  createdAt?: string;
  dispute?: { status?: string; message?: string } | null;
  refund?: { amount: number; reason: string; createdAt?: string } | null;
}
export interface IncidentQuote {
  deferred?: boolean;
  rateBasisPoints?: number;
  fineAmount: number | null;
  revision: string | number;
  reason?: string;
}
const base = '/violation-incidents';
const path = (id: string) => `${base}/${encodeURIComponent(id)}`;

export const violationIncidents = {
  list: (page = 1) =>
    apiClient.get<
      APIResponse<ParkingIncident[]> & { pagination?: { totalPages?: number }; totalPages?: number }
    >(base, { params: { page, limit: 20 } }),
  get: (id: string) => apiClient.get<APIResponse<ParkingIncident>>(path(id)),
  fromLog: (logId: string) =>
    apiClient.post<APIResponse<ParkingIncident>>(`${base}/from-log`, { logId }),
  act: (id: string, action: IncidentAction, payload: Record<string, unknown> = {}) =>
    apiClient.post<APIResponse<ParkingIncident>>(`${path(id)}/${action}`, payload),
  quote: (id: string) => apiClient.post<APIResponse<IncidentQuote>>(`${path(id)}/quote`, {}),
  pay: (violationId: string) =>
    apiClient.post<APIResponse>(`/violations/${encodeURIComponent(violationId)}/pay`, {}),
};
