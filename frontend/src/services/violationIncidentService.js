import { apiFetch } from './api';
export async function violationRequest(path = '', payload) {
  const response = await apiFetch('/violation-incidents' + path, { headers: { Authorization: `Bearer ${localStorage.getItem('accessToken')}` }, ...(payload === undefined ? {} : { method: 'POST', body: JSON.stringify(payload) }) });
  if (!response.ok || !response.data?.success) throw new Error(response.data?.message || 'Unable to load violation');
  const data = response.data.data;
  return data?.serverNow ? { ...data, receivedAt: Date.now() } : data;
}
