const AUTH_CHANGE_EVENT = "valo_auth_change";
const USER_STORAGE_KEY = "valo_user";
const TAB_ID_STORAGE_KEY = "valo_tab_id";
const ACTIVE_TABS_STORAGE_KEY = "valo_active_tabs";
const BROWSER_SESSION_COOKIE = "valo_browser_session";
const ISOLATED_TAB_ROUTE_PATTERN = /^\/(?:kiosk|kiosk-out|kiost|kiost-out|oauth\/callback)(?:\/|$)/i;

const readActiveTabsMap = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(ACTIVE_TABS_STORAGE_KEY) || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const writeActiveTabsMap = (tabsMap) => {
  const keys = Object.keys(tabsMap);
  if (keys.length === 0) {
    localStorage.removeItem(ACTIVE_TABS_STORAGE_KEY);
  } else {
    localStorage.setItem(ACTIVE_TABS_STORAGE_KEY, JSON.stringify(tabsMap));
  }
};

const hasBrowserSessionCookie = () =>
  typeof document !== "undefined" &&
  document.cookie.split(";").some((entry) => entry.trim().startsWith(`${BROWSER_SESSION_COOKIE}=`));

const touchBrowserSessionCookie = () => {
  if (typeof document === "undefined") return;
  document.cookie = `${BROWSER_SESSION_COOKIE}=1; path=/; SameSite=Lax`;
};

const createTabId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `tab_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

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

/**
 * Keep auth valid across currently open tabs and F5 reloads, but clear stale tokens
 * once all app tabs (or the browser) were closed before reopening the site.
 */
export const syncBrowserTabSession = (pathname = typeof window !== "undefined" ? window.location.pathname : "/") => {
  if (ISOLATED_TAB_ROUTE_PATTERN.test(String(pathname || ""))) {
    return null;
  }

  const existingTabId = sessionStorage.getItem(TAB_ID_STORAGE_KEY);
  const activeTabs = readActiveTabsMap();
  const browserSessionAlive = hasBrowserSessionCookie();

  if (!existingTabId && (Object.keys(activeTabs).length === 0 || !browserSessionAlive)) {
    if (!browserSessionAlive) {
      localStorage.removeItem(ACTIVE_TABS_STORAGE_KEY);
    }
    localStorage.removeItem("accessToken");
    localStorage.removeItem("refreshToken");
    localStorage.removeItem(USER_STORAGE_KEY);
    sessionStorage.removeItem(USER_STORAGE_KEY);
  }

  const tabId = existingTabId || createTabId();
  sessionStorage.setItem(TAB_ID_STORAGE_KEY, tabId);
  touchBrowserSessionCookie();

  const nextTabs = browserSessionAlive ? readActiveTabsMap() : {};
  nextTabs[tabId] = Date.now();
  writeActiveTabsMap(nextTabs);
  return tabId;
};

let tabLifecycleInitialized = false;

export const initTabSessionLifecycle = () => {
  if (typeof window === "undefined") return;
  const pathname = window.location.pathname;
  if (ISOLATED_TAB_ROUTE_PATTERN.test(pathname)) return;

  const tabId = syncBrowserTabSession(pathname);
  if (!tabId || tabLifecycleInitialized) return;
  tabLifecycleInitialized = true;

  const registerTab = () => {
    const currentId = sessionStorage.getItem(TAB_ID_STORAGE_KEY) || tabId;
    touchBrowserSessionCookie();
    const tabs = readActiveTabsMap();
    tabs[currentId] = Date.now();
    writeActiveTabsMap(tabs);
  };

  const unregisterTab = () => {
    const currentId = sessionStorage.getItem(TAB_ID_STORAGE_KEY);
    if (!currentId) return;
    const tabs = readActiveTabsMap();
    if (currentId in tabs) {
      delete tabs[currentId];
      writeActiveTabsMap(tabs);
    }
  };

  window.addEventListener("pagehide", unregisterTab);
  window.addEventListener("beforeunload", unregisterTab);
  window.addEventListener("pageshow", registerTab);
};
