const mongoose = require('mongoose');
const { BOOKING_LIMIT_CATEGORY } = require('../utils/bookingCreationLimits');

const POLICY_CATEGORIES = ['terms', 'privacy', 'refund', 'booking', BOOKING_LIMIT_CATEGORY, 'early_arrival', 'parking_violation', 'parking_rules', 'safety', 'other'];
const POLICY_STATUSES = ['draft', 'published', 'archived'];
const POLICY_TYPES = ['general', 'violation'];
const VIOLATION_CATEGORIES = ['late_checkout', 'no_show', 'damage', 'unsafe_behavior', 'payment_abuse', 'other'];
const VIOLATION_SEVERITIES = ['low', 'medium', 'high', 'critical'];

const normalizeSlug = (value = '') =>
  String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const policySchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Policy title is required'],
      trim: true,
      maxlength: [180, 'Policy title must not exceed 180 characters'],
    },
    slug: {
      type: String,
      required: [true, 'Policy slug is required'],
      unique: true,
      trim: true,
      lowercase: true,
      match: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Policy slug must be URL friendly'],
    },
    category: {
      type: String,
      enum: POLICY_CATEGORIES,
      default: 'other',
    },
    policyType: { type: String, enum: POLICY_TYPES, default: 'general' },
    violationCategory: { type: String, enum: VIOLATION_CATEGORIES, default: null },
    violationSeverity: { type: String, enum: VIOLATION_SEVERITIES, default: null },
    description: {
      type: String,
      trim: true,
      maxlength: [500, 'Policy description must not exceed 500 characters'],
      default: '',
    },
    status: {
      type: String,
      enum: POLICY_STATUSES,
      default: 'draft',
    },
    requiresAcceptance: {
      type: Boolean,
      default: false,
    },
    controlsBookingRefunds: {
      type: Boolean,
      default: false,
    },
    controlsBookingRestrictions: {
      type: Boolean,
      default: false,
    },
    currentVersionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PolicyVersion',
      default: null,
    },
    currentVersionNumber: {
      type: Number,
      default: 0,
      min: 0,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    archivedAt: {
      type: Date,
      default: null,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

policySchema.pre('validate', function normalizePolicySlug(next) {
  if (!this.slug && this.title) {
    this.slug = normalizeSlug(this.title);
  } else if (this.slug) {
    this.slug = normalizeSlug(this.slug);
  }
  next();
});

policySchema.index({ status: 1, requiresAcceptance: 1 });
policySchema.index({ deletedAt: 1 });
policySchema.index(
  { category: 1 },
  { name: 'one_published_parking_violation_policy', unique: true, partialFilterExpression: { category: 'parking_violation', status: 'published', deletedAt: null } }
);
policySchema.index(
  { category: 1 },
  { name: 'one_published_early_arrival_policy', unique: true, partialFilterExpression: { category: 'early_arrival', status: 'published', deletedAt: null } }
);
policySchema.index(
  { category: 1 },
  {
    unique: true,
    partialFilterExpression: { category: BOOKING_LIMIT_CATEGORY, status: 'published', deletedAt: null },
  }
);
policySchema.index(
  { controlsBookingRefunds: 1 },
  {
    unique: true,
    partialFilterExpression: { controlsBookingRefunds: true, deletedAt: null },
  }
);
policySchema.index(
  { controlsBookingRestrictions: 1 },
  {
    unique: true,
    partialFilterExpression: { controlsBookingRestrictions: true, deletedAt: null },
  }
);

module.exports = mongoose.model('Policy', policySchema);
module.exports.POLICY_CATEGORIES = POLICY_CATEGORIES;
module.exports.POLICY_STATUSES = POLICY_STATUSES;
module.exports.POLICY_TYPES = POLICY_TYPES;
module.exports.VIOLATION_CATEGORIES = VIOLATION_CATEGORIES;
module.exports.VIOLATION_SEVERITIES = VIOLATION_SEVERITIES;
module.exports.normalizeSlug = normalizeSlug;
