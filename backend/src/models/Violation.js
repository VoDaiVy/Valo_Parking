const mongoose = require('mongoose');

const violationSchema = new mongoose.Schema(
  {
    incidentId: { type: mongoose.Schema.Types.ObjectId, ref: 'ParkingViolationIncident' },
    policySnapshot: mongoose.Schema.Types.Mixed,
    chargeContext: { type: mongoose.Schema.Types.Mixed, immutable: true },
    percentageBase: { type: String, enum: ['NET_PARKING_FEE', 'NORMAL_TARIFF_PRE_PACKAGE'], immutable: true },
    paymentDueAt: Date,
    paymentPausedAt: Date,
    guestCharge: { type: Boolean, default: false, immutable: true },
    identityBasis: { type: String, enum: ['REGISTERED_VEHICLE', 'PARKING_SESSION'], default: 'REGISTERED_VEHICLE', immutable: true },
    licensePlate: { type: String, trim: true, uppercase: true, immutable: true,
      required: function () { return this.identityBasis === 'PARKING_SESSION'; } },
    sessionSnapshot: { type: mongoose.Schema.Types.Mixed, immutable: true },
    paymentMethod: { type: String, enum: ['wallet', 'cash', 'qr'] },
    paymentIntentId: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentIntent' },
    checkoutAttemptId: { type: mongoose.Schema.Types.ObjectId, ref: 'CheckoutAttempt' },
    checkoutReservation: {
      type: new mongoose.Schema({ kind: { type: String, enum: ['attempt', 'intent'], required: true }, id: { type: mongoose.Schema.Types.ObjectId, required: true } }, { _id: false }),
      default: null,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: function () { return !this.guestCharge && this.identityBasis !== 'PARKING_SESSION'; },
      index: true,
    },
    vehicleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Vehicle',
      required: function () { return !this.guestCharge && this.identityBasis !== 'PARKING_SESSION'; },
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Violation title is required'],
      trim: true,
      maxlength: [200, 'Title must not exceed 200 characters'],
    },
    description: {
      type: String,
      trim: true,
      maxlength: [1000, 'Description must not exceed 1000 characters'],
      default: '',
    },
    tierMode: { type: String, enum: ['recurrence', 'elapsed_time'] },
    tierIndex: { type: Number, min: 0 },
    tierAfterMinutes: { type: Number, min: 0 },
    nextEscalationAt: Date,
    escalationHistory: [mongoose.Schema.Types.Mixed],
    chargeType: { type: String, enum: ['fixed', 'percentage'], default: 'fixed', immutable: true },
    rateBasisPoints: { type: Number, min: 1, max: 10000, required: function () { return this.chargeType === 'percentage'; }, validate: { validator: value => value == null || Number.isInteger(value), message: 'Percentage rate must use integer basis points' } },
    occurrence: { type: Number, immutable: true },
    assessmentStatus: { type: String, enum: ['pending_checkout', 'finalized'], default: 'finalized' },
    calculationSnapshot: mongoose.Schema.Types.Mixed,
    finalizedAt: Date,
    fineAmount: {
      type: Number,
      required: function () { return this.assessmentStatus !== 'pending_checkout'; },
      validate: { validator: function (value) {
        if (this.chargeType === 'percentage' && this.assessmentStatus === 'pending_checkout') return value == null;
        return Number.isInteger(value) && value >= (this.chargeType === 'percentage' ? 0 : 10000) && value <= 50000000;
      }, message: 'Invalid violation amount' },
      index: true,
    },
    status: {
      type: String,
      enum: ['PENDING', 'PAID', 'CANCELLED'],
      default: 'PENDING',
      index: true,
    },
    paidAt: {
      type: Date,
      default: null,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      default: null,
      index: true,
    },
    parkingSessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Session',
      required: function () { return this.guestCharge || this.identityBasis === 'PARKING_SESSION'; },
      default: null,
      index: true,
    },
    evidenceImages: {
      type: [String],
      default: [],
    },
    walletTransactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WalletTransaction',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

violationSchema.virtual('isOverdue').get(function isOverdue() {
  if (this.tierMode === 'elapsed_time' || this.assessmentStatus === 'pending_checkout' || this.status !== 'PENDING' || !this.createdAt || this.paymentPausedAt) return false;
  const paymentWindow = 72 * 60 * 60 * 1000;
  return Date.now() > (this.paymentDueAt ? this.paymentDueAt.getTime() : this.createdAt.getTime() + paymentWindow);
});

violationSchema.virtual('daysLeftInPaymentWindow').get(function daysLeftInPaymentWindow() {
  if (this.tierMode === 'elapsed_time' || this.assessmentStatus === 'pending_checkout' || this.status !== 'PENDING' || !this.createdAt || this.paymentPausedAt) return 0;
  const paymentWindow = 72 * 60 * 60 * 1000;
  const remaining = (this.paymentDueAt ? this.paymentDueAt.getTime() : this.createdAt.getTime() + paymentWindow) - Date.now();
  return remaining > 0 ? Math.ceil(remaining / (24 * 60 * 60 * 1000)) : 0;
});

violationSchema.set('toJSON', { virtuals: true });
violationSchema.set('toObject', { virtuals: true });

violationSchema.index({ incidentId: 1 }, { unique: true, partialFilterExpression: { incidentId: { $type: 'objectId' } } });
violationSchema.index({ userId: 1, createdAt: -1 });
violationSchema.index({ status: 1, createdAt: -1 });
violationSchema.index({ createdBy: 1, createdAt: -1 });

module.exports = mongoose.model('Violation', violationSchema);
