const DEFAULT_CLIENT_URL = 'http://localhost:5173';

/**
 * Parse comma-separated CLIENT_URL origins into normalized base URLs without trailing slashes.
 */
const getAllowedClientUrls = (env = process.env) => {
  const urls = String(env.CLIENT_URL || DEFAULT_CLIENT_URL)
    .split(',')
    .map((u) => u.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return urls.length ? urls : [DEFAULT_CLIENT_URL];
};

const isLocalClientUrl = (value) => {
  try {
    const { hostname } = new URL(value);
    return ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  } catch {
    return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(String(value || '').trim());
  }
};

/**
 * Resolve a single primary frontend URL (safe for payment returnUrl/cancelUrl and email links).
 */
const getPrimaryClientUrl = (env = process.env) => {
  const explicit = String(env.FRONTEND_URL || env.PUBLIC_CLIENT_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (explicit) return explicit;
  const allowed = getAllowedClientUrls(env);
  return allowed.find((url) => !isLocalClientUrl(url)) || allowed[0];
};

module.exports = {
  DEFAULT_CLIENT_URL,
  getAllowedClientUrls,
  getPrimaryClientUrl,
};
