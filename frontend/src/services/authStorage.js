const AUTH_CHANGE_EVENT = "valo_auth_change";
const USER_STORAGE_KEY = "valo_user";

const parseStoredUser = (raw) => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && Object.keys(parsed).length > 0
      ? parsed
      : null;
  } catch {
    return null;
  }
};

const getUserIdentity = (user) => String(user?.id ?? user?._id ?? "");

export const hasAuthTokens = () =>
  Boolean(localStorage.getItem("accessToken") || localStorage.getItem("refreshToken"));

/**
 * Resolve the cached user across tabs; localStorage wins if another tab switched accounts.
 */
export const getStoredUser = () => {
  if (!hasAuthTokens()) {
    sessionStorage.removeItem(USER_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
    return null;
  }

  const sessionUser = parseStoredUser(sessionStorage.getItem(USER_STORAGE_KEY));
  const sharedUser = parseStoredUser(localStorage.getItem(USER_STORAGE_KEY));

  if (
    sharedUser &&
    (!sessionUser || getUserIdentity(sharedUser) !== getUserIdentity(sessionUser))
  ) {
    sessionStorage.setItem(USER_STORAGE_KEY, JSON.stringify(sharedUser));
    return sharedUser;
  }

  return sessionUser || sharedUser || null;
};

export const setStoredUser = (user, { emit = true } = {}) => {
  if (!user || typeof user !== "object") return;
  const serialized = JSON.stringify(user);
  sessionStorage.setItem(USER_STORAGE_KEY, serialized);
  localStorage.setItem(USER_STORAGE_KEY, serialized);
  if (emit) {
    notifyAuthChange();
  }
};

export const saveAuthSession = ({ accessToken, refreshToken, user }) => {
  if (accessToken) localStorage.setItem("accessToken", accessToken);
  if (refreshToken) localStorage.setItem("refreshToken", refreshToken);
  setStoredUser(user, { emit: true });
};

export const clearAuthSession = ({ emit = true } = {}) => {
  localStorage.removeItem("accessToken");
  localStorage.removeItem("refreshToken");
  localStorage.removeItem(USER_STORAGE_KEY);
  sessionStorage.removeItem(USER_STORAGE_KEY);
  if (emit) {
    window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
  }
};

export const notifyAuthChange = () => {
  window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
};

export const getStoredRefreshToken = () => localStorage.getItem("refreshToken");
