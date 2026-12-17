const express = require('express');
const router = express.Router();
const {
  getWallet,
  createTopUp,
  getTopUpStatus,
  handleWebhook,
  getTransactions,
} = require('../controllers/walletController');
const { protect, authorize } = require('../middlewares/authMiddleware');
const { topUpValidator, transactionQueryValidator } = require('../validators/walletValidator');
const requireBookingAccess = require('../middlewares/bookingRestrictionMiddleware');
const { requirePolicyAcceptance } = require('../middlewares/policyAcceptanceMiddleware');
const { bookingCreationLimiter } = require('../middlewares/rateLimiter');
const bookingOnly = (middleware) => (req, res, next) =>
  req.body.checkout ? middleware(req, res, next) : next();

// Public route - payOS webhook (must be before auth middleware)
router.post('/webhook', handleWebhook);

// Protected routes - Customer only
router.use(protect);
router.use(authorize('customer'));

router.get('/', getWallet);
router.post('/top-up', topUpValidator, bookingOnly(bookingCreationLimiter), bookingOnly(requireBookingAccess),
  bookingOnly(requirePolicyAcceptance({ action: 'booking:create' })), createTopUp);
router.get('/top-up/:orderCode/status', getTopUpStatus);
router.get('/transactions', transactionQueryValidator, getTransactions);

module.exports = router;
