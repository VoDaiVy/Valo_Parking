import { apiClient } from './client';
import type { APIResponse } from '@/types/api';
import type { StaffSession, PackageParkingQuote } from './staff';

export interface CheckoutBankPayment { checkoutAttemptId?: string; paymentIntentId?: string; orderCode: number; amountDue: number; amountToPay?: number; qrCode: string; checkoutUrl: string; pricingBreakdown?: PackageParkingQuote; violationCharges?: CheckoutInvoice['violationCharges']; }
export type CheckoutResponse = { success: boolean; requiresPayment: true; data: CheckoutBankPayment } | { success: boolean; requiresPayment?: false; data: StaffSession };
export interface CheckoutInvoice {
  session: StaffSession; totalPrice: number; amountToPay: number; refundAmount: number; pricingBreakdown?: PackageParkingQuote;
  canAutoPay?: boolean; parkingAmountToPay?: number; violationAmount?: number;
  quoteVersion?: string;
  violationCharges?: { violationId: string; title: string; amount: number; percentageBase?: string; rateBasisPoints?: number; calculationSnapshot?: { parkingFeeBase?: { amount: number } } }[];
  cashPreparation?: { cashPreparationId: string; amountToPay: number; ownedByStaff: boolean } | null;
}
export interface StaffCheckoutChoice {
  paymentMethod: 'cash' | 'wallet' | 'vietqr' | 'qr'; expectedAmount: number;
  cashPreparationId?: string; checkoutAttemptId?: string; paymentIntentId?: string; useCheckoutAttempt: true;
  quoteVersion?: string;
}

export const sessionsService = {
  getActiveParkingStatus: () => apiClient.get('/sessions/active-status'),
  getAllSessions: () => apiClient.get('/sessions'),
  getMyHistory: () => apiClient.get('/sessions/my-history'),
  reassignSlot: (sessionId: string, data: { newSlotCode: string; floorId: string; reason: string }) =>
    apiClient.post<APIResponse<StaffSession>>(`/sessions/${sessionId}/reassign-slot`, data),
  getExitQuote: (licensePlate: string) => apiClient.post<APIResponse<CheckoutInvoice>>('/sessions/kiosk-exit-scan', { licensePlate }),
  prepareCash: (sessionId: string, expectedAmount: number, quoteVersion?: string) => apiClient.post<APIResponse<{ cashPreparationId: string; amountToPay: number }>>(`/sessions/${sessionId}/prepare-cash-checkout`, { expectedAmount, quoteVersion, exitGate: 'EXIT_1' }),
  cancelCash: (sessionId: string, cashPreparationId: string) => apiClient.post<APIResponse<unknown>>(`/sessions/${sessionId}/cancel-cash-checkout`, { cashPreparationId, noCashReceived: true, note: 'Staff confirmed no cash received; changed payment method.' }),
  pay: (sessionId: string, exitImageBase64: string, choice: StaffCheckoutChoice) => apiClient.post<CheckoutResponse>('/sessions/kiosk-checkout', { sessionId, exitImageBase64, exitGate: 'EXIT_1', ...choice }),
  checkout: (sessionId: string, exitImageBase64: string, paymentMethod: 'CASH' | 'WALLET' | 'BANK' | 'QR', expectedAmount?: number, checkoutAttemptId?: string) =>
    apiClient.post<CheckoutResponse>('/sessions/kiosk-checkout', { sessionId, exitImageBase64, expectedAmount, checkoutAttemptId, paymentMethod: { CASH: 'cash', WALLET: 'wallet', BANK: 'vietqr', QR: 'qr' }[paymentMethod] }),
};
