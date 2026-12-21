const mongoose = require('mongoose');

const violationSchema = new mongoose.Schema(
  {
    incidentId: { type: mongoose.Schema.Types.ObjectId, ref: 'ParkingViolationIncident' },
    policySnapshot: mongoose.Schema.Types.Mixed,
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
    fineAmount: {
      type: Number,
      required: [true, 'Fine amount is required'],
      min: [10000, 'Minimum fine amount is 10,000 VND'],
      max: [50000000, 'Maximum fine amount is 50,000,000 VND'],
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
  if (this.status !== 'PENDING' || !this.createdAt || this.paymentPausedAt) return false;
  const paymentWindow = 72 * 60 * 60 * 1000;
  return Date.now() > (this.paymentDueAt ? this.paymentDueAt.getTime() : this.createdAt.getTime() + paymentWindow);
});

violationSchema.virtual('daysLeftInPaymentWindow').get(function daysLeftInPaymentWindow() {
  if (this.status !== 'PENDING' || !this.createdAt || this.paymentPausedAt) return 0;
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
