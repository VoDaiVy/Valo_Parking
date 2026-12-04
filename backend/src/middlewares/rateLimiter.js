const crypto = require('crypto');
const rateLimit = require('express-rate-limit');

const normalizeApiPath = (req = {}) => {
  const rawPath = String(req.path || req.originalUrl || req.url || '').split('?')[0];
  if (rawPath.startsWith('/api/')) return rawPath.slice(4);
  if (rawPath === '/api') return '/';
  return rawPath || '/';
};

const shouldSkipGeneralApiLimiter = (req = {}) => {
  if (String(req.method || '').toUpperCase() === 'OPTIONS') return true;
  if (req.headers?.['x-bridge-token']) return true;

  const method = String(req.method || 'GET').toUpperCase();
  const path = normalizeApiPath(req);

  if (path === '/health') return true;

  // Real-time IoT barrier hardware polling & commands
  if (path === '/iot' || path.startsWith('/iot/')) return true;

  // Real-time gate & slot camera AI scanning
  if (path === '/ai/scan-plate' || path === '/ai/scan-slots') return true;

  // Kiosk device pairing/session checks
  if (path === '/kiosk-devices' || path.startsWith('/kiosk-devices/')) return true;

  // High-frequency Kiosk & Staff Gate polling endpoints
  if (
    method === 'GET' &&
    (path === '/sessions' ||
      path === '/sessions/active-status' ||
      path === '/sessions/check-full' ||
      path.startsWith('/sessions/check-payos/') ||
      path === '/bookings/active-holds' ||
      path.startsWith('/bookings/status/'))
  ) {
    return true;
  }

  // Third-party payment & Telegram webhooks
  if (
    path === '/payments/payos/webhook' ||
    path === '/wallet/webhook' ||
    path === '/bookings/webhook' ||
    path === '/sessions/kiosk-payment-webhook' ||
    path === '/telegram/webhook'
  ) {
    return true;
  }

  return false;
};

const getGeneralApiRateLimitKey = (req = {}) => {
  const authHeader = String(req.headers?.authorization || '');
  if (authHeader.startsWith('Bearer ') && authHeader.length > 16) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const digest = crypto.createHash('sha256').update(token).digest('hex').slice(0, 24);
      return `auth:${digest}`;
    }
  }
  return `ip:${req.ip || 'anonymous'}`;
};

const configuredGeneralMax = Number(process.env.API_RATE_LIMIT_MAX);
const GENERAL_API_MAX =
  Number.isFinite(configuredGeneralMax) && configuredGeneralMax >= 100
    ? configuredGeneralMax
    : 1000;

// Limiter chung cho API (1000 requests / phút mỗi phiên đăng nhập hoặc IP; bỏ qua polling IoT/Camera/Kiosk/Webhook)
const generalApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: GENERAL_API_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  validate: {
    keyGeneratorIpFallback: false,
  },
  skip: shouldSkipGeneralApiLimiter,
  keyGenerator: getGeneralApiRateLimitKey,
  message: {
    success: false,
    code: 'RATE_LIMIT_EXCEEDED',
    message: 'Quá nhiều yêu cầu từ thiết bị của bạn. Vui lòng thử lại sau ít phút.',
  },
});

const shouldSkipBookingCreationLimiter = (req = {}) => {
  const path = normalizeApiPath(req);
  if (path !== '/hold' && path !== '/bookings/hold') return false;
  const source = String(req.body?.bookingSource || '').trim().toUpperCase();
  return source === 'KIOSK_WALK_IN' || source === 'KIOSK_REALLOCATION';
};

// Limiter chuyên biệt cho các thao tác tạo booking và hold chỗ (15 requests / phút)
const bookingCreationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  validate: {
    keyGeneratorIpFallback: false,
  },
  skip: shouldSkipBookingCreationLimiter,
  keyGenerator: (req) => {
    return req.user?._id ? `user:${req.user._id}` : (req.ip || 'anonymous');
  },
  handler: (req, res, _next, options) => {
    try {
      const abuseDetectionService = require('../services/abuseDetectionService');
      abuseDetectionService.recordAbnormalOrderRate({
        userId: req.user?._id || null,
        ip: req.ip || null,
        app: req.app,
        max: options.max,
      }).catch(() => {});
    } catch {
      // safe fallback
    }
    res.status(options.statusCode).json(options.message);
  },
  message: {
    success: false,
    code: 'BOOKING_RATE_LIMIT_EXCEEDED',
    message: 'Bạn đang thao tác quá nhanh. Vui lòng đợi 1 phút trước khi tiếp tục tạo đơn đặt chỗ mới.',
  },
});

module.exports = {
  generalApiLimiter,
  bookingCreationLimiter,
  normalizeApiPath,
  shouldSkipGeneralApiLimiter,
  shouldSkipBookingCreationLimiter,
  getGeneralApiRateLimitKey,
};
