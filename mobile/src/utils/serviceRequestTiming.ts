import type { ServiceRequest } from '@/services/BookingService';

export function hasServiceBookingEnded(request: ServiceRequest, now = Date.now()): boolean {
  if (request.status !== 'pending') return false;
  const booking = request.bookingId;
  const end = booking && typeof booking === 'object' && booking.scheduledEnd
    ? new Date(booking.scheduledEnd).getTime()
    : NaN;
  return !Number.isFinite(end) || end <= now;
}
