import type { BookingServiceItem } from '@/types/booking.types';

export function getBookingServiceProgress(service: BookingServiceItem, now = Date.now()) {
  if (service.status === 'done') return { stage: 3, percent: 100, eta: undefined };
  if (service.status === 'cancelled' || service.status === 'rejected') return { stage: -1, percent: 0, eta: undefined };
  if (service.status !== 'in_progress') return { stage: 1, percent: 0, eta: undefined };
  const start = Date.parse(service.startedAt || service.processedAt || '');
  const end = service.estimatedCompletionAt
    ? Date.parse(service.estimatedCompletionAt)
    : start + Math.max(1, Number(service.timeCost) || 30) * 60000;
  const valid = Number.isFinite(start) && Number.isFinite(end) && end > start;
  return {
    stage: 2,
    percent: valid ? Math.min(99, Math.max(1, Math.round((now - start) / (end - start) * 100))) : 1,
    eta: Number.isFinite(end) ? end : undefined,
  };
}
