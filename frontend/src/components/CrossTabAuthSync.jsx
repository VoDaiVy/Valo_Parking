import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getStoredUser, hasAuthTokens, notifyAuthChange } from '../services/authStorage';
import { restoreAuthSession } from '../services/authService';
import { resolveCrossTabRoute } from '../utils/bookingNavigation';

const AUTH_STORAGE_KEYS = new Set(['accessToken', 'refreshToken', 'valo_user']);
const ISOLATED_ROUTE_PATTERN = /^\/(?:kiosk|kiosk-out|kiost|kiost-out|oauth\/callback)(?:\/|$)/i;
const PROTECTED_ROUTE_PATTERN = /^\/(?:admin|staff|customer|profile|booking|membership|wallet)(?:\/|$)/i;

const isIsolatedRoute = (pathname = '') => ISOLATED_ROUTE_PATTERN.test(pathname);
const isProtectedRoute = (pathname = '') => PROTECTED_ROUTE_PATTERN.test(pathname);

const readSessionSnapshot = () => {
  const user = getStoredUser();
  if (!user) return null;
  return {
    id: String(user.id ?? user._id ?? ''),
    role: String(user.role ?? ''),
  };
};

/**
 * Synchronizes cross-tab account/role switches so background tabs move to the active role's screen.
 */
export default function CrossTabAuthSync() {
  const location = useLocation();
  const navigate = useNavigate();
  const locationRef = useRef(location);
  const navigateRef = useRef(navigate);
  const prevSessionRef = useRef(readSessionSnapshot());

  useEffect(() => {
    locationRef.current = location;
    navigateRef.current = navigate;
  }, [location, navigate]);

  useEffect(() => {
    let active = true;
    let timerId = null;

    const handleSameTabChange = () => {
      prevSessionRef.current = readSessionSnapshot();
    };

    const syncFromOtherTab = async (fromStorageEvent = false) => {
      if (!active) return;
      const { pathname, search } = locationRef.current;
      if (isIsolatedRoute(pathname)) {
        prevSessionRef.current = readSessionSnapshot();
        return;
      }

      let next = readSessionSnapshot();
      if (!next && hasAuthTokens()) {
        const restored = await restoreAuthSession();
        if (!active) return;
        next = restored
          ? { id: String(restored.id ?? restored._id ?? ''), role: String(restored.role ?? '') }
          : null;
      }

      const prev = prevSessionRef.current;
      const sessionChanged =
        Boolean(prev) !== Boolean(next) ||
        (prev && next && (prev.id !== next.id || prev.role !== next.role));

      prevSessionRef.current = next;

      if (!sessionChanged) {
        if (fromStorageEvent) notifyAuthChange();
        return;
      }

      notifyAuthChange();

      if (!next) {
        if (isProtectedRoute(pathname)) {
          navigateRef.current('/login', { replace: true });
        }
        return;
      }

      const targetRoute = resolveCrossTabRoute({
        role: next.role,
        pathname,
        search,
      });

      if (targetRoute && targetRoute !== `${pathname}${search}`) {
        navigateRef.current(targetRoute, { replace: true });
      }
    };

    const scheduleSync = (fromStorageEvent = false) => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        timerId = null;
        syncFromOtherTab(fromStorageEvent);
      }, 0);
    };

    const handleStorage = (event) => {
      if (event.key && !AUTH_STORAGE_KEYS.has(event.key)) return;
      scheduleSync(true);
    };

    const handleFocus = () => scheduleSync(false);
    const handleVisibility = () => {
      if (!document.hidden) scheduleSync(false);
    };

    window.addEventListener('valo_auth_change', handleSameTabChange);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      if (timerId !== null) window.clearTimeout(timerId);
      window.removeEventListener('valo_auth_change', handleSameTabChange);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return null;
}
