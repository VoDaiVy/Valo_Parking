import { MEMBERSHIP_SERVICES_ENABLED } from '@/constants/featureFlags';
import { createNavigationContainerRef, type ParamListBase } from '@react-navigation/native';
import type { UserNotification } from '@/types/models';
import { getNotificationNavigationTarget, isMembershipServiceNotification, getMembershipServiceNotificationParams } from '@/utils/notifications';

export const navigationRef = createNavigationContainerRef<ParamListBase>();
let pending: { item: UserNotification; role?: string } | null = null;
export function clearPendingNotification() { pending = null; }

export function flushPendingNotification() {
  if (!pending || !navigationRef.isReady()) return;
  const next = pending;
  pending = null;
  openNotification(next.item, next.role);
}

export function openNotification(item: UserNotification, role?: string) {
  if (!navigationRef.isReady()) { pending = { item, role }; return; }
  if (role === 'staff') {
    if (item.type === 'VIOLATION' && typeof item.metadata?.logId === 'string') {
      navigationRef.navigate('Manage', { screen: 'ParkingOperations', params: { logId: item.metadata.logId } });
      return;
    }
    if (isMembershipServiceNotification(item)) {
      navigationRef.navigate('Manage', MEMBERSHIP_SERVICES_ENABLED
        ? { screen: 'MembershipServices', params: getMembershipServiceNotificationParams(item) }
        : { screen: 'ManagementHome' });
      return;
    }
    const screen =
      item.type === 'BOOKING'
        ? 'Bookings'
        : item.type === 'VIOLATION' || item.type === 'CAMERA'
          ? 'ParkingOperations'
          : 'Inbox';
    navigationRef.navigate('Manage', { screen });
    return;
  }
  const target = getNotificationNavigationTarget(item);
  if (item.type === 'VIOLATION' && typeof item.metadata?.incidentId === 'string') {
    navigationRef.navigate('ProfileTab', { screen: 'Violations', params: { incidentId: item.metadata.incidentId } });
    return;
  }
  if (!target) {
    navigationRef.navigate('NotificationsTab', { screen: 'Notifications' });
    return;
  }
  navigationRef.navigate(target.tab, {
    screen: target.screen,
    params: 'params' in target ? target.params : undefined,
  });
}
