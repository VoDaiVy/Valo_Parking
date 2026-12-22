const express = require('express');
const router = express.Router();
const sessionController = require('../controllers/sessionController');

const { protect, authorize, softProtect } = require('../middlewares/authMiddleware');

// GET /api/sessions/active-status
router.get('/active-status', softProtect, sessionController.getActiveParkingStatus);

// POST /api/sessions/verify-plate
router.post('/verify-plate', sessionController.verifyPlate);

// POST /api/sessions/verify-phone
router.post('/verify-phone', sessionController.verifyPhone);

// GET /api/sessions/check-full
router.get('/check-full', sessionController.checkParkingFull);

// POST /api/sessions/kiosk-verify-qr
router.post('/kiosk-verify-qr', sessionController.kioskVerifyQr);

// POST /api/sessions/kiosk-entry
router.post('/kiosk-entry', sessionController.createKioskSession);

// GET /api/sessions/my-history
router.get('/my-history', protect, authorize('customer', 'admin'), sessionController.getMyHistory);

// GET /api/sessions
router.get('/', protect, authorize('staff', 'admin'), sessionController.getAllSessions);

// POST /api/sessions/kiosk-exit-scan
router.post('/kiosk-exit-scan', softProtect, sessionController.kioskExitScan);

// POST /api/sessions/kiosk-checkout
router.post('/kiosk-checkout', softProtect, sessionController.kioskCheckout);

// GET /api/sessions/check-payos/:orderCode
router.get('/check-payos/:orderCode', sessionController.checkPayosStatus);

// POST /api/sessions/kiosk-payment-webhook
router.post('/kiosk-payment-webhook', sessionController.handleKioskPaymentWebhook);

// POST /api/sessions/:id/reassign-slot
router.post('/:id/reassign-slot', protect, authorize('staff', 'admin'), sessionController.reassignSlot);

router.get('/:id', protect, authorize('staff', 'admin'), sessionController.getSessionById);

module.exports = router;
