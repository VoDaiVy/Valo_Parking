import { useState, useEffect, useCallback, useRef } from 'react';
import { apiFetch } from '../services/api';
import { useSocket } from './useSocket';

const BADGE_CHANGE_EVENT = 'valo_violation_badge_changed';
const STORAGE_KEY_SIDEBAR = 'valo_dismissed_violation_sidebar_at';
const STORAGE_KEY_REVIEW = 'valo_dismissed_violation_review_at';

export function useViolationBadge(role) {
  const socket = useSocket();
  const [sidebarCount, setSidebarCount] = useState(0);
  const [reviewCount, setReviewCount] = useState(0);
  const realtimeAlertsRef = useRef([]);

  const computeCounts = useCallback((flaggedRows = [], realtimeAlerts = []) => {
    const dismissedSidebarAt = Number(sessionStorage.getItem(STORAGE_KEY_SIDEBAR) || 0);
    const dismissedReviewAt = Number(sessionStorage.getItem(STORAGE_KEY_REVIEW) || 0);

    let unreadSidebar = 0;
    let unreadReview = 0;

    flaggedRows.forEach((row) => {
      const rowTime = row.lastFlaggedAt ? new Date(row.lastFlaggedAt).getTime() : 1;
      if (!dismissedSidebarAt || rowTime > dismissedSidebarAt) {
        unreadSidebar += 1;
      }
      if (!dismissedReviewAt || rowTime > dismissedReviewAt) {
        unreadReview += 1;
      }
    });

    realtimeAlerts.forEach((alert) => {
      const alertTime = alert.timestamp ? new Date(alert.timestamp).getTime() : Date.now();
      if (!dismissedSidebarAt || alertTime > dismissedSidebarAt) {
        unreadSidebar += 1;
      }
      if (!dismissedReviewAt || alertTime > dismissedReviewAt) {
        unreadReview += 1;
      }
    });

    setSidebarCount(unreadSidebar);
    setReviewCount(unreadReview);
  }, []);

  const fetchViolations = useCallback(async () => {
    if (role !== 'admin') return;
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) return;
      const res = await apiFetch('/admin/users/booking-review', {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok && Array.isArray(res.data?.data)) {
        const flagged = res.data.data.filter((r) => r.flagged);
        computeCounts(flagged, realtimeAlertsRef.current);
      }
    } catch {
      // silent
    }
  }, [role, computeCounts]);

  useEffect(() => {
    fetchViolations();
  }, [fetchViolations]);

  useEffect(() => {
    if (!socket || role !== 'admin') return;
    const handleAbuse = (alertData) => {
      const alertWithTime = {
        ...alertData,
        timestamp: alertData?.timestamp || new Date().toISOString(),
      };
      realtimeAlertsRef.current = [alertWithTime, ...realtimeAlertsRef.current];
      fetchViolations();
    };
    socket.on('admin:abuseAlert', handleAbuse);
    return () => socket.off('admin:abuseAlert', handleAbuse);
  }, [socket, role, fetchViolations]);

  useEffect(() => {
    const handleSync = () => fetchViolations();
    window.addEventListener(BADGE_CHANGE_EVENT, handleSync);
    return () => window.removeEventListener(BADGE_CHANGE_EVENT, handleSync);
  }, [fetchViolations]);

  const dismissSidebar = useCallback(() => {
    sessionStorage.setItem(STORAGE_KEY_SIDEBAR, Date.now().toString());
    setSidebarCount(0);
    window.dispatchEvent(new Event(BADGE_CHANGE_EVENT));
  }, []);

  const dismissReview = useCallback(() => {
    sessionStorage.setItem(STORAGE_KEY_REVIEW, Date.now().toString());
    setReviewCount(0);
    window.dispatchEvent(new Event(BADGE_CHANGE_EVENT));
  }, []);

  return {
    sidebarCount,
    reviewCount,
    dismissSidebar,
    dismissReview,
    refresh: fetchViolations,
  };
}
