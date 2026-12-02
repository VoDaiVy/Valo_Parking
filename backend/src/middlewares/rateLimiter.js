const rateLimit = require('express-rate-limit');

// Limiter chung cho toàn bộ API (150 requests / phút / IP)
const generalApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 150,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'RATE_LIMIT_EXCEEDED',
    message: 'Quá nhiều yêu cầu từ thiết bị của bạn. Vui lòng thử lại sau ít phút.',
  },
});

// Limiter chuyên biệt cho các thao tác tạo booking và hold chỗ (15 requests / phút)
const bookingCreationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  validate: {
    keyGeneratorIpFallback: false,
  },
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
};
