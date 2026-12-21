const { normalizeViolationRule } = require('../utils/parkingViolationPolicy');
const { body, query } = require('express-validator');
const { POLICY_CATEGORIES, POLICY_TYPES, VIOLATION_CATEGORIES, VIOLATION_SEVERITIES } = require('../models/Policy');
const { BOOKING_LIMIT_FIELDS } = require('../utils/bookingCreationLimits');

const { normalizeEarlyArrivalRule } = require('../utils/earlyArrivalPolicy');
const earlyArrivalRuleValidator = () => body('earlyArrivalRule').optional().custom((value) => { normalizeEarlyArrivalRule(value); return true; });

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const { normalizeRule } = require('../services/refundEngine');

const optionalRefundRuleValidator = () =>
  body('refundRule')
    .optional()
    .custom((value) => {
      normalizeRule(value);
      return true;
    });

const bookingBanDaysValidator = () =>
  body('bookingBanDays')
    .optional({ nullable: true })
    .isInt({ min: 1, max: 1000 })
    .withMessage('bookingBanDays must be a whole number from 1 to 1000');

const bookingCreationLimitsValidators = () => [
  body('bookingCreationLimits').optional().isObject(),
  ...Object.entries(BOOKING_LIMIT_FIELDS).map(([key, { max }]) =>
    body(`bookingCreationLimits.${key}`).optional().isInt({ min: 1, max })
      .withMessage(`${key} must be a whole number from 1 to ${max}`)
  ),
];

const policyMetadataValidator = [
  body('title')
    .optional()
    .trim()
    .isLength({ min: 1, max: 180 })
    .withMessage('Title must be between 1 and 180 characters'),
  body('slug')
    .optional({ checkFalsy: true })
    .trim()
    .matches(slugPattern)
    .withMessage('Slug must be URL friendly'),
  body('category')
    .optional()
    .isIn(POLICY_CATEGORIES)
    .withMessage('Invalid policy category'),
  body('policyType').optional().isIn(POLICY_TYPES).withMessage('Invalid policy type'),
  body('violationCategory').optional({ nullable: true }).isIn(VIOLATION_CATEGORIES).withMessage('Invalid violation category'),
  body('violationSeverity').optional({ nullable: true }).isIn(VIOLATION_SEVERITIES).withMessage('Invalid violation severity'),
  body('description')
    .optional()
    .isLength({ max: 500 })
    .withMessage('Description must not exceed 500 characters'),
  body('requiresAcceptance')
    .optional()
    .custom((value) => ['true', 'false'].includes(String(value)) || typeof value === 'boolean')
    .withMessage('requiresAcceptance must be a boolean'),
  body('controlsBookingRefunds')
    .optional()
    .custom((value) => ['true', 'false'].includes(String(value)) || typeof value === 'boolean')
    .withMessage('controlsBookingRefunds must be a boolean'),
  body('controlsBookingRestrictions')
    .optional()
    .custom((value) => ['true', 'false'].includes(String(value)) || typeof value === 'boolean')
    .withMessage('controlsBookingRestrictions must be a boolean'),
];

const policyVersionValidator = [
  body('title')
    .optional()
    .trim()
    .isLength({ min: 1, max: 180 })
    .withMessage('Version title must be between 1 and 180 characters'),
  body('summary')
    .optional()
    .isLength({ max: 1000 })
    .withMessage('Summary must not exceed 1000 characters'),
  body('content')
    .optional()
    .trim()
    .isLength({ min: 1, max: 50000 })
    .withMessage('Content must be between 1 and 50000 characters'),
  body('effectiveDate')
    .optional({ checkFalsy: true })
    .isISO8601()
    .withMessage('effectiveDate must be a valid date'),
  body('changeNote')
    .optional()
    .isLength({ max: 1000 })
    .withMessage('Change note must not exceed 1000 characters'),
  body('bookingCancellationLimit')
    .optional({ nullable: true })
    .isInt({ min: 1, max: 1000 })
    .withMessage('bookingCancellationLimit must be a whole number from 1 to 1000'),
  bookingBanDaysValidator(),
  ...bookingCreationLimitsValidators(),
  body('violationWindowMinutes').optional({ nullable: true }).isInt({ min: 1, max: 10080 }).withMessage('violationWindowMinutes must be a whole number from 1 to 10080'),
  body('penaltyType').optional({ nullable: true }).isIn(['warning', 'fee', 'suspend', 'ban', 'voucher_revoke']).withMessage('Invalid penalty type'),
  body('penaltyValue').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('penaltyValue must be zero or greater'),
  body('repeatThreshold').optional().isInt({ min: 1, max: 100 }).withMessage('repeatThreshold must be a whole number from 1 to 100'),
  body('escalationLevel').optional().isInt({ min: 1, max: 10 }).withMessage('escalationLevel must be a whole number from 1 to 10'),
  optionalRefundRuleValidator(),
  earlyArrivalRuleValidator(),
  body('violationRule').optional().custom(value => { normalizeViolationRule(value); return true; }),
];

const createPolicyValidator = [
  ...policyMetadataValidator.map((validator) => validator),
  body('title')
    .trim()
    .notEmpty()
    .withMessage('Title is required')
    .isLength({ max: 180 })
    .withMessage('Title must not exceed 180 characters'),
  body('content')
    .trim()
    .notEmpty()
    .withMessage('Content is required')
    .isLength({ max: 50000 })
    .withMessage('Content must not exceed 50000 characters'),
  body('summary')
    .optional()
    .isLength({ max: 1000 })
    .withMessage('Summary must not exceed 1000 characters'),
  body('effectiveDate')
    .optional({ checkFalsy: true })
    .isISO8601()
    .withMessage('effectiveDate must be a valid date'),
  body('changeNote')
    .optional()
    .isLength({ max: 1000 })
    .withMessage('Change note must not exceed 1000 characters'),
  body('bookingCancellationLimit')
    .optional({ nullable: true })
    .isInt({ min: 1, max: 1000 })
    .withMessage('bookingCancellationLimit must be a whole number from 1 to 1000'),
  bookingBanDaysValidator(),
  ...bookingCreationLimitsValidators(),
  body('violationWindowMinutes').optional({ nullable: true }).isInt({ min: 1, max: 10080 }).withMessage('violationWindowMinutes must be a whole number from 1 to 10080'),
  body('penaltyType').optional({ nullable: true }).isIn(['warning', 'fee', 'suspend', 'ban', 'voucher_revoke']).withMessage('Invalid penalty type'),
  body('penaltyValue').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('penaltyValue must be zero or greater'),
  body('repeatThreshold').optional().isInt({ min: 1, max: 100 }).withMessage('repeatThreshold must be a whole number from 1 to 100'),
  body('escalationLevel').optional().isInt({ min: 1, max: 10 }).withMessage('escalationLevel must be a whole number from 1 to 10'),
  optionalRefundRuleValidator(),
  earlyArrivalRuleValidator(),
  body('violationRule').optional().custom(value => { normalizeViolationRule(value); return true; }),
];

const acceptanceQueryValidator = [
  query('page').optional().isInt({ min: 1 }).withMessage('Page must be a positive integer'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100'),
];

module.exports = {
  acceptanceQueryValidator,
  createPolicyValidator,
  policyMetadataValidator,
  policyVersionValidator,
};
