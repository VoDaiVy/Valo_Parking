import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

type ServiceProgressNative = { setCustomerId(customerId: string | null): void };
const native = Platform.OS === 'android'
  ? requireOptionalNativeModule<ServiceProgressNative>('ValoServiceProgress')
  : null;

export const supportsServiceProgress = Boolean(native);
export function setServiceProgressCustomer(customerId: string | null) {
  native?.setCustomerId(customerId);
}

export function parseServiceProgressLink(url: string): { bookingId: string; customerId: string } | null {
  const match = /^valo:\/\/bookings\/([a-f\d]{24})\?(.+)$/i.exec(url);
  if (!match) return null;
  const params = new URLSearchParams(match[2]);
  const customerId = params.get('customerId') || '';
  if (!/^[a-f\d]{24}$/i.test(params.get('serviceRequestId') || '') || !/^[a-f\d]{24}$/i.test(customerId)) return null;
  return { bookingId: match[1], customerId };
}
