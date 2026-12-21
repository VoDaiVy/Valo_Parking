import { apiClient } from './client';
import type { APIResponse } from '@/types/api';

export type IncidentAction =
  | 'verify'
  | 'notify'
  | 'contact'
  | 'recheck'
  | 'quote'
  | 'issue'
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
  fineAmount?: number;
  violationId?:
    | string
    | {
        _id: string;
        status?: string;
        fineAmount?: number;
        paymentDueAt?: string;
        evidenceImages?: string[];
      }
    | null;
  violation?: {
    _id: string;
    status: string;
    fineAmount: number;
    paymentDueAt?: string;
    evidenceImages?: string[];
  } | null;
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
  fineAmount: number;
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
