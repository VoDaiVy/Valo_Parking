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

/**
 * Resolve a single primary frontend URL (safe for payment returnUrl/cancelUrl and email links).
 */
const getPrimaryClientUrl = (env = process.env) => {
  const explicit = String(env.FRONTEND_URL || env.PUBLIC_CLIENT_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (explicit) return explicit;
  return getAllowedClientUrls(env)[0];
};

module.exports = {
  DEFAULT_CLIENT_URL,
  getAllowedClientUrls,
  getPrimaryClientUrl,
};
