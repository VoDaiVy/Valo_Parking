import { apiClient } from '@/services/api/client';
import type { APIResponse } from '@/types/api';
import type {
  AvailableSlotsData,
  BookingHoldResponse,
  BookingMutationResponse,
  BulkBookingItem,
  BulkBookingQuoteResponse,
  BulkBookingResponse,
  CheckInBookingResponse,
  CheckOutBookingResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  GetAvailableSlotsResponse,
  GetMyBookingsResponse,
  BookingExtensionConfirmRequest,
  BookingExtensionQuoteRequest,
  BookingExtensionQuoteResponse,
} from '@/types/api.types';
import type {
  AvailableSlot,
  Booking,
  BookingServiceItem,
  BookingStatus,
  PaymentStatus,
  Service,
} from '@/types/booking.types';

type UnknownRecord = Record<string, unknown>;

export interface AdjacentBookingNotice {
  existingBookingId: string;
  existingSlot: string;
  existingFloorId: string;
  existingStart: string;
  existingEnd: string;
  relation: 'BEFORE_EXISTING' | 'AFTER_EXISTING';
  gapMinutes: number;
  isSameSlotAvailable: boolean;
  graceEntryTime?: string | null;
  requiresMoveConfirmation: boolean;
  requiresGraceMoveNotice: boolean;
}

export interface BookingVehiclePreflightData {
  available: boolean;
  adjacentBookingNotice: AdjacentBookingNotice | null;
  earlyArrivalPolicy: { minutesUntilStart: number } | null;
}

export interface BookingQrData {
  available: boolean;
  bookingStatus: string;
  payload: string | null;
  reason: string | null;
}

export interface AdditionalServicesQrData {
  qrCode?: string;
  checkoutUrl?: string;
  orderCode?: string | number;
  amount?: number;
}

export interface AdditionalServicesQrStatus {
  status?: string;
  data?: { status?: string };
}

export interface ServiceRequest {
  _id: string;
  status: 'pending' | 'in_progress' | 'done' | 'rejected' | 'cancelled' | string;
  bookingId?: string | {
    _id?: string;
    licensePlate?: string;
    parkingSlot?: string;
    slotCode?: string;
    scheduledStart?: string;
    scheduledEnd?: string;
    status?: string;
    userId?: string | { username?: string; email?: string };
  };
  serviceId?: string | { _id?: string; name?: string; price?: number; timeCost?: number };
  serviceName?: string;
  price?: number;
  timeCost?: number;
  requestedAt?: string;
  startedAt?: string;
  completedAt?: string;
  estimatedCompletionAt?: string;
  preServicePhoto?: unknown;
  afterServicePhoto?: unknown;
}

const asRecord = (value: unknown): UnknownRecord | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined;

const firstString = (record: UnknownRecord, keys: string[], fallback = '') => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string') return value;
    if (value instanceof Date) return value.toISOString();
  }
  return fallback;
};

const firstNumber = (record: UnknownRecord, keys: string[], fallback = 0) => {
  for (const key of keys) {
    const value = Number(record[key]);
    if (Number.isFinite(value)) return value;
  }
  return fallback;
};

const normalizeStatus = (value: unknown): BookingStatus => {
  const status = typeof value === 'string' ? value.toUpperCase() : '';
  const statuses: Record<string, BookingStatus> = {
    PENDING: 'pending',
    PAID: 'confirmed',
    CONFIRMED: 'confirmed',
    ACTIVE: 'active',
    PAUSED: 'paused',
    COMPLETED: 'completed',
    CANCELLED: 'cancelled',
    EXPIRED: 'expired',
  };
  return statuses[status] ?? 'pending';
};

const normalizePaymentStatus = (value: unknown, status: BookingStatus): PaymentStatus => {
  if (typeof value === 'string') {
    const normalized = value.toLowerCase();
    if (
      normalized === 'pending' ||
      normalized === 'paid' ||
      normalized === 'failed' ||
      normalized === 'refunded' ||
      normalized === 'partially_refunded'
    ) {
      return normalized;
    }
  }

  if (status === 'pending') return 'pending';
  if (status === 'cancelled') return 'refunded';
  if (status === 'expired') return 'failed';
  return 'paid';
};

const normalizeServices = (value: unknown): BookingServiceItem[] => {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    const service = asRecord(item);
    if (!service) return [];

    const name = firstString(service, ['name', 'serviceName']);
    if (!name) return [];

    return [{
      _id: firstString(service, ['_id']) || undefined,
      serviceId: firstString(service, ['serviceId']) || undefined,
      name,
      price: firstNumber(service, ['price']),
      timeCost: firstNumber(service, ['timeCost', 'durationMinutes', 'estimatedTimeMinutes'], 0) || undefined,
      status: firstString(service, ['status'], 'pending'),
      startedAt: firstString(service, ['startedAt']) || undefined,
      processedAt: firstString(service, ['processedAt']) || undefined,
      estimatedCompletionAt: firstString(service, ['estimatedCompletionAt']) || undefined,
      completedAt: firstString(service, ['completedAt']) || undefined,
    }];
  });
};

class BookingService {
  validateVehicleAvailability(data: { vehicleId?: string; licensePlate?: string; startTime: string; endTime: string }) {
    return apiClient.post<APIResponse<BookingVehiclePreflightData>>('/bookings/validate-vehicle', data);
  }

  getAvailableSlots(startTime: Date, endTime: Date) {
    return apiClient.get<GetAvailableSlotsResponse>('/bookings/available-slots', {
      params: {
        startTime: startTime.toISOString(),
        endTime: endTime.toISOString(),
      },
    });
  }

  createBooking(data: CreateBookingRequest) {
    const idempotencyKey = data.idempotencyKey || globalThis.crypto?.randomUUID?.();
    return apiClient.post<CreateBookingResponse>('/bookings', {
      vehicleId: data.vehicleId,
      floorId: data.floorId,
      parkingSlot: data.slotCode,
      scheduledStart: data.startTime,
      scheduledEnd: data.endTime,
      paymentMethod: data.paymentMethod ?? 'wallet',
      services: data.services ?? [],
    }, {
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
    });
  }

  quoteBulkBooking(items: BulkBookingItem[]) {
    return apiClient.post<BulkBookingQuoteResponse>('/bookings/bulk/quote', { items });
  }

  createBookingHold(data: {
    floorId: string;
    slotCode: string;
    licensePlate: string;
    startTime: string;
    endTime: string;
  }) {
    return apiClient.post<BookingHoldResponse>('/bookings/hold', data);
  }

  releaseBookingHold(holdId: string) {
    return apiClient.delete<APIResponse>(`/bookings/holds/${holdId}`);
  }

  createBulkBooking(data: { idempotencyKey: string; items: BulkBookingItem[]; expectedTotal?: number }) {
    return apiClient.post<BulkBookingResponse>('/bookings/bulk', data);
  }

  getActiveSessions() {
    return apiClient.get<any>('/sessions/active-status');
  }

  getActiveHolds() {
    return apiClient.get<any>('/bookings/active-holds');
  }

  getMyBookings() {
    return apiClient.get<GetMyBookingsResponse>('/bookings/my');
  }

  getBookingQr(bookingId: string) {
    return apiClient.get<APIResponse<BookingQrData>>(`/bookings/${bookingId}/qr`);
  }

  getServicesForBooking(bookingId: string) {
    return apiClient.get<APIResponse<Service[]>>(`/bookings/${bookingId}/services`);
  }

  addServicesToBooking(bookingId: string, serviceIds: string[]) {
    return apiClient.post<APIResponse<unknown>>(`/bookings/${bookingId}/services`, { serviceIds });
  }

  createAdditionalServicesQrPayment(bookingId: string, serviceIds: string[]) {
    return apiClient.post<APIResponse<AdditionalServicesQrData>>(`/bookings/${bookingId}/services/qr`, { serviceIds });
  }

  getAdditionalServicesQrStatus(orderCode: string | number) {
    return apiClient.get<APIResponse<AdditionalServicesQrStatus>>(`/bookings/service-payments/status/${encodeURIComponent(String(orderCode))}`);
  }

  getServiceRequests(params?: { status?: string }) {
    const query = params?.status ? `?status=${encodeURIComponent(params.status)}` : '';
    return apiClient.get<APIResponse<ServiceRequest[]>>(`/bookings/service-requests${query}`);
  }

  updateServiceRequest(id: string, payload: FormData | { action: string; reason?: string }) {
    return apiClient.patch<APIResponse<ServiceRequest>>(
      `/bookings/service-requests/${id}`,
      payload,
      payload instanceof FormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : undefined,
    );
  }

  getCancellationQuote(bookingId: string) {
    return apiClient.get<APIResponse<{
      bookingId: string;
      paidAmount: number;
      refundAmount: number;
    }>>(`/bookings/${bookingId}/cancel-quote`);
  }

  checkInBooking(bookingId: string) {
    return apiClient.post<CheckInBookingResponse>(`/bookings/${bookingId}/check-in`);
  }

  checkOutBooking(bookingId: string) {
    return apiClient.post<CheckOutBookingResponse>(`/bookings/${bookingId}/check-out`);
  }

  cancelBooking(bookingId: string) {
    return apiClient.post<BookingMutationResponse>(`/bookings/${bookingId}/cancel`);
  }

  quoteBookingExtension(bookingId: string, data: BookingExtensionQuoteRequest) {
    return apiClient.post<BookingExtensionQuoteResponse>(`/bookings/${bookingId}/extension/quote`, data);
  }

  extendBooking(bookingId: string, data: BookingExtensionConfirmRequest) {
    return apiClient.put<BookingMutationResponse>(`/bookings/${bookingId}/extension`, data);
  }

  updateBookingVehicle(bookingId: string, vehicleId: string) {
    return apiClient.put<BookingMutationResponse>(`/bookings/${bookingId}/vehicle`, { vehicleId });
  }

  normalizeBooking(raw: unknown, responseServices?: unknown): Booking | undefined {
    const record = asRecord(raw);
    if (!record) return undefined;

    const id = firstString(record, ['_id', 'id']);
    if (!id) return undefined;

    const status = normalizeStatus(record.status);
    const paidHours = firstNumber(record, ['paidHours', 'durationHours']);
    const prepaidAmount = firstNumber(record, ['prepaidAmount']);
    const services = normalizeServices(record.services ?? responseServices);
    const serviceAmount = firstNumber(
      record,
      ['serviceAmount'],
      services.reduce((total, service) => total + service.price, 0),
    );
    const floor = asRecord(record.floorId);
    const vehicle = asRecord(record.vehicle ?? record.vehicleId);
    const rawPaymentMethod = firstString(record, ['paymentMethod']);
    const paymentMethod = rawPaymentMethod === 'vietqr' ? 'vietqr' : 'wallet';
    const feedback = asRecord(record.feedbackSummary);

    return {
      _id: id,
      canSubmitFeedback: record.canSubmitFeedback === true,
      feedbackSummary: feedback ? {
        id: firstString(feedback, ['id', '_id']),
        rating: firstNumber(feedback, ['rating']),
        hasReply: feedback.hasReply === true,
      } : null,
      userId: firstString(record, ['userId']),
      floorId: floor ? (floor as unknown as Booking['floorId']) : firstString(record, ['floorId']),
      slotCode: firstString(record, ['slotCode', 'parkingSlot']),
      zoneName: firstString(record, ['zoneName']) || undefined,
      licensePlate: firstString(record, ['licensePlate']) || firstString(vehicle ?? {}, ['licensePlate']),
      vehicle: asRecord(record.vehicle) as Booking['vehicle'] | undefined,
      vehicleId: vehicle
        ? (vehicle as unknown as Booking['vehicleId'])
        : firstString(record, ['vehicleId']) || undefined,
      startTime: firstString(record, ['startTime', 'scheduledStart']),
      endTime: firstString(record, ['endTime', 'scheduledEnd']),
      status,
      paidHours,
      hourlyRate: firstNumber(
        record,
        ['hourlyRate'],
        paidHours > 0 ? Math.max(prepaidAmount - serviceAmount, 0) / paidHours : 0,
      ),
      prepaidAmount,
      serviceAmount,
      finalAmount: firstNumber(record, ['finalAmount', 'totalAmount'], prepaidAmount),
      refundAmount: firstNumber(record, ['refundAmount']) || undefined,
      totalAmount: firstNumber(record, ['totalAmount']) || undefined,
      paymentMethod,
      paymentStatus: normalizePaymentStatus(record.paymentStatus, status),
      modificationCount: firstNumber(record, ['modificationCount']),
      services: services.length > 0 ? services : undefined,
      sessionId: record.sessionId as Booking['sessionId'],
      createdAt: firstString(record, ['createdAt']),
      updatedAt: firstString(record, ['updatedAt']) || undefined,
    };
  }

  normalizeBookingResponse(response: CreateBookingResponse): Booking | undefined {
    const data = response.data;
    const dataRecord = asRecord(data);
    const rawBooking = dataRecord?.booking ?? data;
    return this.normalizeBooking(rawBooking, dataRecord?.services);
  }

  normalizeBookings(response: GetMyBookingsResponse | { data?: unknown }) {
    const directData = response.data;
    const nestedData = asRecord(directData)?.data;
    const bookings = Array.isArray(directData)
      ? directData
      : Array.isArray(nestedData)
        ? nestedData
        : [];

    return bookings.flatMap((booking) => {
      const normalized = this.normalizeBooking(booking);
      return normalized ? [normalized] : [];
    });
  }

  normalizeAvailableSlots(response: GetAvailableSlotsResponse | { data?: AvailableSlot[] | AvailableSlotsData }) {
    const data = response.data;

    if (Array.isArray(data)) {
      return data;
    }

    if (data && typeof data === 'object' && Array.isArray(data.slots)) {
      return data.slots;
    }

    return [];
  }

  normalizeBookingPolicy(response: GetAvailableSlotsResponse) {
    const data = response.data;
    return Array.isArray(data) ? null : data?.bookingPolicy ?? null;
  }
}

export const bookingService = new BookingService();
export default bookingService;
