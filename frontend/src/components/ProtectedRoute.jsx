import { Fragment, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { buildLoginUrl, resolvePostLoginDestination } from '../utils/bookingNavigation';
import { getStoredUser, hasAuthTokens } from '../services/authStorage';
import { restoreAuthSession } from '../services/authService';

/**
 * ProtectedRoute
 * @param {string[]} allowedRoles - array of roles allowed to access this route, e.g. ['admin'] or ['admin','manager']
 * @param {React.ReactNode} children
 *
 * Logic:
 *  - Not logged in          → redirect /login
 *  - Logged in with the wrong role → redirect /unauthorized
 *  - Correct role           → render children
 */
export default function ProtectedRoute({ allowedRoles = [], children }) {
  const location = useLocation();
  const [authState, setAuthState] = useState(() => {
    const stored = getStoredUser();
    return {
      user: stored,
      restoring: !stored && hasAuthTokens(),
      roleChangedMidSession: false,
    };
  });
  const previousRoleRef = useRef(authState.user?.role ?? null);

  useEffect(() => {
    let active = true;

    const syncAuth = () => {
      const stored = getStoredUser();
      if (stored) {
        if (active) {
          const roleChanged = Boolean(
            previousRoleRef.current && previousRoleRef.current !== stored.role,
          );
          previousRoleRef.current = stored.role ?? null;
          setAuthState((prev) => ({
            user: stored,
            restoring: false,
            roleChangedMidSession: prev.roleChangedMidSession || roleChanged,
          }));
        }
        return;
      }

      if (!hasAuthTokens()) {
        if (active) {
          previousRoleRef.current = null;
          setAuthState({ user: null, restoring: false, roleChangedMidSession: false });
        }
        return;
      }

      if (active) {
        setAuthState((prev) => ({ ...prev, restoring: true }));
      }
      restoreAuthSession().then((restored) => {
        if (!active) return;
        const roleChanged = Boolean(
          restored && previousRoleRef.current && previousRoleRef.current !== restored.role,
        );
        previousRoleRef.current = restored?.role ?? null;
        setAuthState((prev) => ({
          user: restored,
          restoring: false,
          roleChangedMidSession: Boolean(restored) && (prev.roleChangedMidSession || roleChanged),
        }));
      });
    };

    syncAuth();
    window.addEventListener('valo_auth_change', syncAuth);
    window.addEventListener('storage', syncAuth);
    return () => {
      active = false;
      window.removeEventListener('valo_auth_change', syncAuth);
      window.removeEventListener('storage', syncAuth);
    };
  }, []);

  const { user, restoring, roleChangedMidSession } = authState;

  if (restoring) {
    return (
      <div className="min-h-screen bg-charcoal flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-gold border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) {
    const returnUrl = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={buildLoginUrl(returnUrl)} replace />;
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    if (roleChangedMidSession) {
      return <Navigate to={resolvePostLoginDestination(user.role)} replace />;
    }
    return <Navigate to="/unauthorized" replace />;
  }

  const sessionKey = `${user.id ?? user._id ?? 'user'}:${user.role ?? ''}`;
  return <Fragment key={sessionKey}>{children}</Fragment>;
}
