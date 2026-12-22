import { apiFetch } from './api.js';

const authHeader = () => ({
  Authorization: `Bearer ${localStorage.getItem('accessToken')}`,
});

export const getAllSessions = ({ cache, excludeImages = false, date = '', summary = false, activeOnly = false, signal } = {}) => {
  const params = new URLSearchParams();
  if (excludeImages) params.set('excludeImages', 'true');
  if (date) params.set('date', date);
  if (summary) params.set('summary', 'true');
  if (activeOnly) params.set('activeOnly', 'true');
  const qs = params.toString();
  const query = qs ? `?${qs}` : '';
  return apiFetch(`/sessions${query}`, {
    method: 'GET',
    headers: authHeader(),
    ...(cache ? { cache } : {}),
    ...(signal ? { signal } : {}),
  });
};
export const getActiveSessions = ({ cache, signal } = {}) => apiFetch('/sessions/active-status', {
  method: 'GET',
  headers: authHeader(),
  ...(cache ? { cache } : {}),
  ...(signal ? { signal } : {}),
});
export const getMyParkingHistory = () => apiFetch('/sessions/my-history', { method: 'GET', headers: authHeader() });
export const reassignSessionSlot = (sessionId, data) =>
  apiFetch(`/sessions/${sessionId}/reassign-slot`, {
    method: 'POST',
    headers: { ...authHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });

export const getSessionResponseState = (response) => {
  const isAvailable = Boolean(response?.ok && response.data?.success);

  return {
    isAvailable,
    sessions: isAvailable ? (response.data.data || []) : [],
    error: isAvailable ? '' : (response?.data?.message || 'Live session data is unavailable.'),
  };
};
