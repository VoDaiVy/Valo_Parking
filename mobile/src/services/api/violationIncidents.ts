import { apiClient } from './client';
import type { APIResponse } from '@/types/api';
import type { ViolationDelivery } from './operations';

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
  | 'reconcile-checkout'
  | 'disputes';
export interface ParkingIncident {
  serverNow?: string;
  receivedAt?: number;
  _id: string;
  normalizedPlate: string;
  type?: string;
  status: string;
  active?: boolean;
  userId?: string | null;
  warnedAt?: string | null;
  recheckedAt?: string | null;
  stillViolating?: boolean;
  tierIndex?: number;
  paymentInProgress?: boolean;
  checkoutPayment?: { sessionId: string; canCloseUnpaidQr: boolean; receipts: {
    id: string; method: 'CASH' | 'BANK_QR'; amount: number; status: string; createdAt?: string;
    canCloseUnpaid?: boolean; canCancelCash?: boolean;
  }[] } | null;
  audit?: { action: string; note?: string; at: string }[];
  warningOnly?: boolean;
  applicableCharge?: { warningOnly: boolean; amount?: number | null; rateBasisPoints?: number; percentageBase?: string; tierIndex?: number; previewOnly: true };
  delivery?: ViolationDelivery;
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
    chargeType?: 'fixed' | 'percentage';
        rateBasisPoints?: number;
        percentageBase?: string;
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
    percentageBase?: string;
    fineAmount: number | null;
    paymentDueAt?: string;
    evidenceImages?: string[];
  } | null;
  assessmentStatus?: string;
  rateBasisPoints?: number;
  escalation?: { tierIndex: number; nextAfterMinutes?: number; nextTierAt?: string; canEscalate?: boolean };
  escalationHistory?: { at: string; previousAmount?: number; amount?: number; previousRateBasisPoints?: number; rateBasisPoints?: number }[];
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
