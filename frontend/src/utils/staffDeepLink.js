import { MEMBERSHIP_SERVICES_ENABLED } from '../config/features.js';
export const getIssueReportLink = (notification, role) => {
  const { eventType, incidentId } = notification?.metadata || {};
  if (!['admin', 'staff'].includes(role) || eventType !== 'STAFF_INCIDENT'
    || !/^[a-f0-9]{24}$/i.test(incidentId || '')) return null;
  return `/${role}/notifications?incident=${incidentId}`;
};

export const getSafeStaffDeepLink = (notification) => {
  if (!notification) return null;
  if (!MEMBERSHIP_SERVICES_ENABLED && (String(notification.metadata?.eventType || '').startsWith('MEMBERSHIP_SERVICE_') || notification.metadata?.deepLink?.split('?')[0] === '/staff/membership-services')) return null;
  if (notification.metadata?.eventType === 'MEMBERSHIP_SERVICE_REQUESTED') {
    const { sessionId, serviceRequestId } = notification.metadata;
    return /^[a-f\d]{24}$/i.test(sessionId || '') && /^[a-f\d]{24}$/i.test(serviceRequestId || '')
      ? `/staff/membership-services?sessionId=${sessionId}&requestId=${serviceRequestId}` : null;
  }
  const rawLink = notification?.metadata?.deepLink;
  if (typeof rawLink === 'string' && rawLink.startsWith('/') && !rawLink.startsWith('//')) {
    try {
      const parsed = new URL(rawLink, window.location.origin);
      if (parsed.origin === window.location.origin && parsed.pathname.startsWith('/staff/')) {
        // Exclude gate control from notifications
        if (!parsed.pathname.startsWith('/staff/gate')) {
          return `${parsed.pathname}${parsed.search}`;
        }
      }
    } catch {
      // Fall through
    }
  }

  const eventType = String(notification?.metadata?.eventType || '');
  const type = notification?.type || '';

  // Booking
  if (type === 'BOOKING' || eventType.includes('BOOKING')) {
    const bookingId = notification?.metadata?.bookingId;
    return bookingId
      ? `/staff/bookings?bookingId=${encodeURIComponent(bookingId)}`
      : '/staff/bookings';
  }

  // Session
  if (type === 'PARKING' || eventType.includes('SESSION')) {
    const sessionId = notification?.metadata?.sessionId;
    if (sessionId) {
      return `/staff/sessions?sessionId=${encodeURIComponent(sessionId)}`;
    }
  }

  // Customer/Account
  if (type === 'ACCOUNT' || eventType.includes('CUSTOMER') || eventType.includes('USER')) {
    const userId = notification?.metadata?.userId || notification?.metadata?.customerId;
    if (userId) {
      return `/staff/accounts?userId=${encodeURIComponent(userId)}`;
    }
  }

  // Live Grid
  if (eventType.includes('FLOOR') || eventType.includes('OCCUPANCY')) {
    const floorId = notification?.metadata?.floorId;
    return floorId
      ? `/staff/live-grid?floorId=${encodeURIComponent(floorId)}`
      : '/staff/live-grid';
  }

  // Tickets
  if (eventType.includes('PACKAGE') || eventType.includes('TICKET')) {
    const packageId = notification?.metadata?.packageId;
    return packageId
      ? `/staff/tickets?packageId=${encodeURIComponent(packageId)}`
      : '/staff/tickets';
  }

  // Subscriptions
  if (eventType.includes('SUBSCRIPTION')) {
    const subscriptionId = notification?.metadata?.subscriptionId;
    const memberId = notification?.metadata?.memberId;
    if (subscriptionId) {
      return `/staff/subscriptions?subscriptionId=${encodeURIComponent(subscriptionId)}`;
    }
    if (memberId) {
      return `/staff/subscriptions?memberId=${encodeURIComponent(memberId)}`;
    }
    return '/staff/subscriptions';
  }

  // General notifications
  if (eventType === 'GENERAL' || type === 'SYSTEM' || eventType.includes('ALERT')) {
    return '/staff/notifications';
  }

  // Fallback to inbox if nothing matches
  return '/staff/notification-inbox';
};
