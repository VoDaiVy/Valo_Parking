import { Fragment, useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { buildLoginUrl } from '../utils/bookingNavigation';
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
  const [user, setUser] = useState(() => getStoredUser());
  const [restoring, setRestoring] = useState(() => !getStoredUser() && hasAuthTokens());

  useEffect(() => {
    let active = true;

    const syncAuth = () => {
      const stored = getStoredUser();
      if (stored) {
        if (active) {
          setUser(stored);
          setRestoring(false);
        }
        return;
      }

      if (!hasAuthTokens()) {
        if (active) {
          setUser(null);
          setRestoring(false);
        }
        return;
      }

      if (active) setRestoring(true);
      restoreAuthSession().then((restored) => {
        if (!active) return;
        setUser(restored);
        setRestoring(false);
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
    return <Navigate to="/unauthorized" replace />;
  }

  const sessionKey = `${user.id ?? user._id ?? 'user'}:${user.role ?? ''}`;
  return <Fragment key={sessionKey}>{children}</Fragment>;
}
