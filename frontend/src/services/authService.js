/**
 * Authentication service — all API calls related to auth.
 * Import individual functions instead of pasting fetch() everywhere in components.
 */

import { apiFetch } from './api';
import {
  clearAuthSession,
  getStoredRefreshToken,
  getStoredUser,
  hasAuthTokens,
  setStoredUser,
} from './authStorage';

/** POST /api/auth/login */
export const loginUser = (email, password) =>
  apiFetch('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });

/** POST /api/auth/register */
export const registerUser = (username, email, password, confirmPassword) =>
  apiFetch('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, email, password, confirmPassword }),
  });

/** POST /api/auth/google  (expects Google ID token) */
export const loginWithGoogle = (idToken) =>
  apiFetch('/auth/google', {
    method: 'POST',
    body: JSON.stringify({ idToken }),
  });

/** POST /api/auth/send-otp */
export const sendOTP = (email) =>
  apiFetch('/auth/send-otp', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });

/** POST /api/auth/verify-otp */
export const verifyOTP = (email, otp) =>
  apiFetch('/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify({ email, otp }),
  });

/** POST /api/auth/refresh-token */
export const refreshAccessToken = (refreshToken) =>
  apiFetch('/auth/refresh-token', {
    method: 'POST',
    body: JSON.stringify({ refreshToken }),
  });

/** POST /api/auth/logout  (protected — reads token from localStorage) */
export const logoutUser = () =>
  apiFetch('/auth/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${localStorage.getItem('accessToken')}` },
    body: JSON.stringify({ refreshToken: getStoredRefreshToken() }),
  });

/** GET /api/auth/me  (protected) */
export const getMe = () =>
  apiFetch('/auth/me', {
    method: 'GET',
    headers: { Authorization: `Bearer ${localStorage.getItem('accessToken')}` },
  });

let restoreSessionPromise = null;

/**
 * Restore user session for newly opened tabs when tokens exist in localStorage.
 */
export const restoreAuthSession = async () => {
  const existing = getStoredUser();
  if (existing) return existing;
  if (!hasAuthTokens()) return null;
  if (restoreSessionPromise) return restoreSessionPromise;

  restoreSessionPromise = (async () => {
    try {
      const { ok, status, data } = await getMe();
      if (ok && data?.success && data?.data?.user) {
        const serverUser = data.data.user;
        const profile = data.data.profile || null;
        const fullName = profile
          ? `${profile.firstName || ''} ${profile.lastName || ''}`.trim()
          : '';
        const restoredUser = {
          id: serverUser.id,
          username: serverUser.username,
          name: fullName || serverUser.username,
          fullName: fullName || serverUser.username,
          email: serverUser.email,
          role: serverUser.role,
          status: serverUser.status,
          membership: serverUser.membership,
          profile,
          avatar: profile?.avatar || '',
        };
        setStoredUser(restoredUser);
        return restoredUser;
      }
      if (status === 401 || status === 403) {
        clearAuthSession();
      }
      return null;
    } catch {
      return null;
    } finally {
      restoreSessionPromise = null;
    }
  })();

  return restoreSessionPromise;
};

/** POST /api/auth/forgot-password — send reset OTP to email */
export const forgotPassword = (email) =>
  apiFetch('/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });

/** POST /api/auth/verify-reset-otp — verify OTP before showing new password form */
export const verifyResetPasswordOTP = (email, otp) =>
  apiFetch('/auth/verify-reset-otp', {
    method: 'POST',
    body: JSON.stringify({ email, otp }),
  });

/** POST /api/auth/reset-password — verify OTP + set new password */
export const resetPassword = (email, otp, newPassword) =>
  apiFetch('/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ email, otp, newPassword }),
  });
