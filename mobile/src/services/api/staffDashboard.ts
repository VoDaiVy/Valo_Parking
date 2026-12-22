import { apiClient } from './client';
import type { APIResponse } from '@/types/api';
import type { StaffBooking } from './staff';
export interface StaffDashboard {
  generatedAt: string;
  timeZone: string;
  day: { start: string; end: string };
  metrics: {
    vehicles: number;
    completedToday: number;
    avgMinutes: number;
    active: number;
    capacity: number;
    available: number;
    occupied: number;
    maintenance: number;
    reserved: number;
    held: number;
    occupancy: number;
    bookings: number;
    waiting: number;
    blocked: number;
  };
  recentBookings: StaffBooking[];
}
export const staffDashboardApi = {
  get: () => apiClient.get<APIResponse<StaffDashboard>>('/staff/dashboard'),
};
