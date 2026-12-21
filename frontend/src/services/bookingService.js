import { apiFetch } from './api';

const authHeader = () => ({
  Authorization: `Bearer ${localStorage.getItem('accessToken')}`,
});

export const getAllBookings = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return apiFetch(`/bookings/all${query ? `?${query}` : ''}`, {
    method: 'GET',
    headers: authHeader(),
  });
};

export const getActiveMapBookings = () => {
  return apiFetch(`/bookings/active-for-map`, {
    method: 'GET',
    headers: authHeader(),
  });
};

export const getAvailableBookingSlots = ({ startTime, endTime, bookingSource }) => {
  const query = new URLSearchParams({
    startTime,
    endTime,
    ...(bookingSource ? { bookingSource } : {}),
  }).toString();

  return apiFetch(`/bookings/available-slots?${query}`, {
    method: 'GET',
    headers: authHeader(),
  });
};

export const getPricingConfig = () =>
  apiFetch('/bookings/pricing-config', {
    method: 'GET',
    headers: authHeader(),
  });

export const getActiveHolds = () => {
  return apiFetch(`/bookings/active-holds`, {
    method: 'GET',
    headers: authHeader(),
  });
};

export const validateBookingVehicleAvailability = (payload) =>
  apiFetch('/bookings/validate-vehicle', {
    method: 'POST',
    headers: authHeader(),
    body: JSON.stringify(payload),
  });

export const createBooking = (payload) => {
  const idempotencyKey = payload.idempotencyKey || globalThis.crypto?.randomUUID?.();
  return apiFetch('/bookings', {
    method: 'POST',
    headers: {
      ...authHeader(),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify(payload),
  });
};

export const quoteBooking = (payload, { signal } = {}) =>
  apiFetch('/bookings/quote', {
    method: 'POST',
    headers: authHeader(),
    body: JSON.stringify(payload),
    signal,
  });

export const createBookingHold = (payload, { anonymous = false } = {}) =>
  apiFetch('/bookings/hold', {
    method: 'POST',
    headers: anonymous ? {} : authHeader(),
    body: JSON.stringify(payload),
  });

export const releaseBookingHold = (holdId, payload = {}) =>
  apiFetch(`/bookings/holds/${holdId}`, {
    method: 'DELETE',
    headers: authHeader(),
    body: JSON.stringify(payload),
  });

export const quoteBulkBooking = (payload) =>
  apiFetch('/bookings/bulk/quote', {
    method: 'POST',
    headers: authHeader(),
    body: JSON.stringify(payload),
  });

export const createBulkBookingHolds = (payload) =>
  apiFetch('/bookings/bulk/holds', {
    method: 'POST',
    headers: authHeader(),
    body: JSON.stringify(payload),
  });

export const releaseBulkBookingHolds = (holdIds) =>
  apiFetch('/bookings/bulk/holds', {
    method: 'DELETE',
    headers: authHeader(),
    body: JSON.stringify({ holdIds }),
  });

export const createBulkBooking = (payload) =>
  apiFetch('/bookings/bulk', {
    method: 'POST',
    headers: authHeader(),
    body: JSON.stringify(payload),
  });

export const getBookingOrder = (orderId) =>
  apiFetch(`/bookings/orders/${orderId}`, {
    method: 'GET',
    headers: authHeader(),
  });

export const getMyBookings = ({ includeParkingStatus = false } = {}) =>
  apiFetch(`/bookings/my${includeParkingStatus ? '?includeParkingStatus=true' : ''}`, {
    method: 'GET',
    headers: authHeader(),
  });

export const addServicesToBooking = (bookingId, serviceIds) =>
  apiFetch(`/bookings/${bookingId}/services`, {
    method: 'POST',
    headers: authHeader(),
    body: JSON.stringify({ serviceIds }),
  });

export const createAdditionalServicesQrPayment = (bookingId, serviceIds) =>
  apiFetch(`/bookings/${bookingId}/services/qr`, {
    method: 'POST',
    headers: authHeader(),
    body: JSON.stringify({ serviceIds }),
  });

export const getAdditionalServicesQrStatus = (orderCode) =>
  apiFetch(`/bookings/service-payments/status/${encodeURIComponent(orderCode)}`, {
    method: 'GET',
    headers: authHeader(),
  });

export const getServiceRequests = ({ status } = {}) => {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  return apiFetch(`/bookings/service-requests${query}`, {
    method: 'GET',
    headers: authHeader(),
  });
};

export const updateServiceRequest = (requestId, payload) => {
  const isFormData = typeof FormData !== 'undefined' && payload instanceof FormData;
  return apiFetch(`/bookings/service-requests/${requestId}`, {
    method: 'PATCH',
    headers: authHeader(),
    body: isFormData ? payload : JSON.stringify(payload),
  });
};

export const getBookingQr = (bookingId) =>
  apiFetch(`/bookings/${bookingId}/qr`, {
    method: 'GET',
    headers: authHeader(),
  });

export const getBookingCancellationQuote = (bookingId) =>
  apiFetch(`/bookings/${bookingId}/cancel-quote`, {
    method: 'GET',
    headers: authHeader(),
  });

export const checkInBooking = (bookingId) =>
  apiFetch(`/bookings/${bookingId}/check-in`, {
    method: 'POST',
    headers: authHeader(),
  });

export const checkOutBooking = (bookingId) =>
  apiFetch(`/bookings/${bookingId}/check-out`, {
    method: 'POST',
    headers: authHeader(),
  });

export const cancelBooking = (bookingId) =>
  apiFetch(`/bookings/${bookingId}/cancel`, {
    method: 'POST',
    headers: authHeader(),
  });

export const updateBookingVehicle = (bookingId, payload) =>
  apiFetch(`/bookings/${bookingId}/vehicle`, {
    method: 'PUT',
    headers: authHeader(),
    body: JSON.stringify(payload),
  });

export const extendBooking = (bookingId, payload) =>
  apiFetch(`/bookings/${bookingId}/extension`, {
    method: 'PUT',
    headers: authHeader(),
    body: JSON.stringify(payload),
  });

export const quoteBookingExtension = (bookingId, payload) =>
  apiFetch(`/bookings/${bookingId}/extension/quote`, {
    method: 'POST',
    headers: authHeader(),
    body: JSON.stringify(payload),
  });

export const quoteBookingTimeModification = (bookingId, payload) =>
  apiFetch(`/bookings/${bookingId}/ai-time/quote`, {
    method: 'POST',
    headers: authHeader(),
    body: JSON.stringify(payload),
  });

// Older servers expose the same continuation quote under the original source.
// Retry only the read-only quote and carry its accepted source into confirmation.
export async function quoteManualBookingContinuation(bookingId, times) {
  const payload = {
    newEnd: times.newEnd,
    expectedPreviousEnd: times.expectedPreviousEnd,
    idempotencyKey: globalThis.crypto?.randomUUID?.()
      || `extension-${bookingId}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  };
  const response = await quoteBookingExtension(bookingId, payload);
  return { payload, response };
}

export const modifyAiBookingTime = (bookingId, payload) =>
  apiFetch(`/bookings/${bookingId}/ai-time`, {
    method: 'PUT',
    headers: authHeader(),
    body: JSON.stringify(payload),
  });
