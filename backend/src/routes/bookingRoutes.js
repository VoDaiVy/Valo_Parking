const express = require('express');
const router = express.Router();
const bookingController = require('../controllers/bookingController');
const { protect, authorize, softProtect } = require('../middlewares/authMiddleware');
const { requirePolicyAcceptance } = require('../middlewares/policyAcceptanceMiddleware');
const requireBookingAccess = require('../middlewares/bookingRestrictionMiddleware');
const { upload } = require('../middlewares/uploadMiddleware');
const { bookingCreationLimiter } = require('../middlewares/rateLimiter');

// Route public dành cho webhook PayOS thanh toán đặt chỗ
router.post('/webhook', bookingController.handleBookingWebhook);

// Gợi ý ô đỗ thông minh
router.get('/suggest-slot', bookingController.suggestSmartSlot);

// Khóa ô đỗ tạm thời (Guest & User)
router.get('/pricing-config', softProtect, bookingController.getPricingConfig);
router.post('/quote', softProtect, bookingController.quoteBooking);
router.get('/active-holds', softProtect, bookingController.getActiveHolds);
router.post('/hold', softProtect, bookingCreationLimiter, requireBookingAccess, bookingController.createBookingHold);
router.delete('/holds/:holdId', softProtect, bookingController.releaseBookingHold);

// Route cho Staff/Admin xem toàn bộ booking
router.get('/active-for-map', protect, authorize('staff', 'admin'), bookingController.getActiveMapBookings);
router.get('/all', protect, authorize('staff', 'admin'), bookingController.getAllBookings);
router.get('/service-requests', protect, authorize('staff', 'admin'), bookingController.getServiceRequests);
router.patch('/service-requests/:id', protect, authorize('staff', 'admin'), upload.single('evidence'), bookingController.updateServiceRequest);
router.get(
  '/available-slots',
  softProtect,
  bookingController.getAvailableSlots
);

// Các route yêu cầu khách hàng đã đăng nhập
router.use(protect);
router.use(authorize('customer', 'admin'));
router.post('/validate-vehicle', requireBookingAccess, bookingController.validateBookingVehicle);

router.get('/my', bookingController.getMyBookings);
router.get('/my-history', bookingController.getMyBookings);
router.get('/service-payments/status/:orderCode', authorize('customer'), bookingController.checkAdditionalServicesQrStatus);
// Backward-compatible catalogue endpoint used by older customer bundles.
router.get('/:id/services', authorize('customer'), bookingController.getServicesForBooking);
router.post('/:id/feedback', authorize('customer'), require('../controllers/feedbackController').create);
router.post('/:id/services', authorize('customer'), bookingController.addServicesToActiveBooking);
router.post('/:id/services/qr', authorize('customer'), bookingController.createAdditionalServicesQrPayment);
router.get('/:id/feedback', authorize('customer'), require('../controllers/feedbackController').get);
router.get('/:id/qr', bookingController.getBookingQr);
router.get('/:id/cancel-quote', bookingController.quoteBookingCancellation);
router.post('/', bookingCreationLimiter, requireBookingAccess, requirePolicyAcceptance({ action: 'booking:create' }), bookingController.createBooking);
router.post('/bulk', bookingCreationLimiter, requireBookingAccess, requirePolicyAcceptance({ action: 'booking:create' }), bookingController.createBulkBooking);
router.post('/bulk/quote', requireBookingAccess, bookingController.quoteBulkBooking);
router.get('/status/:orderCode', bookingController.checkVietQRStatus);
router.post('/:id/cancel', bookingController.cancelBooking);
router.post('/:id/ai-time/quote', bookingController.quoteBookingTimeModification);
router.put('/:id/ai-time', bookingController.modifyAiBookingTime);
router.post('/:id/extension/quote', bookingController.quoteBookingExtension);
router.put('/:id/extension', bookingController.extendBooking);
router.put('/:id/time', bookingController.modifyBookingTime);
router.put('/:id/vehicle', bookingController.updateBookingVehicle);
router.post('/:id/check-in', bookingController.checkInBooking);
router.post('/:id/check-out', bookingController.checkOutBooking);

module.exports = router;
