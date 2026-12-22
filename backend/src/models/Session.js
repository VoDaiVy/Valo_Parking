const mongoose = require('mongoose');
const { normalizeLicensePlate } = require('../utils/licensePlateUtils');

const sessionSchema = new mongoose.Schema(
  {
    violationParkingFeeBase: mongoose.Schema.Types.Mixed,
    licensePlate: {
      type: String,
      required: true,
      trim: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    subscriptionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subscription',
      default: null,
      index: true,
    },
    vehicleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle' },
    packageContext: mongoose.Schema.Types.Mixed,
    entitlementId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MembershipSlotEntitlement',
      default: null,
      index: true,
    },
    type: {
      type: String,
      enum: ['BOOKING', 'WALK_IN', 'SUBSCRIPTION'],
      default: 'WALK_IN',
    },
    phone: {
      type: String,
      trim: true,
      default: null,
    },
    source: {
      type: String,
      enum: ['kiosk', 'app_booking', 'booking', 'walk_in', 'staff_manual'],
      default: 'kiosk',
    },
    entryIdempotencyKey: {
      type: String,
      trim: true,
      default: undefined,
    },
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      default: null,
    },
    vehicleType: {
      type: String,
      enum: ['car', 'electric_car', 'motorcycle'],
      default: 'car',
    },
    status: {
      type: String,
      enum: ['active', 'completed', 'cancelled'],
      default: 'active',
    },
    // Changed in the same transaction as membership service jobs. Checkout
    // matches zero atomically so it cannot race a service being started.
    activeServiceJobs: { type: Number, min: 0, default: 0 },
    serviceSelectionRevision: { type: Number, min: 0, default: 0 },
    violationEnforcementRevision: { type: Number, min: 0, default: 0 },
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'paid', 'refunded'],
      default: 'unpaid',
    },
    parkingSlot: {
      type: String,
      trim: true,
      default: null,
    },
    floorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ParkingFloor',
      default: null,
    },
    checkInTime: {
      type: Date,
      default: Date.now,
    },
    checkOutTime: {
      type: Date,
      default: null,
    },
    expectedDurationHours: {
      type: Number,
      default: 1,
    },
    entryImage_url: {
      type: String,
      default: null,
    },
    exitImage_url: {
      type: String,
      default: null,
    },
    entryCamera: {
      type: String,
      default: null,
    },
    exitCamera: {
      type: String,
      default: null,
    },
    confidence: {
      type: Number,
      default: 100,
    },
    aiRecognitionResult: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    entryGate: {
      type: String,
      default: null,
    },
    exitGate: {
      type: String,
      default: null,
    },
    totalPrice: {
      type: Number,
      default: 0,
    },
    settledPaidAmount: { type: Number, min: 0, default: null },
    checkoutQuoteVersion: { type: Number, default: 0 },
    pricingBreakdown: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    earlyCheckIn: {
      isEarlyCheckIn: { type: Boolean, default: false },
      tier: {
        type: String,
        enum: ['NONE', 'GRACE', 'GRACE_15M', 'TIER_16_30', 'TIER_31_60', 'OVER_60M', 'CUSTOM'],
        default: 'NONE',
      },
      earlyMinutes: { type: Number, default: 0 },
      surchargePercent: { type: Number, default: 0 },
      earlyFeeAmount: { type: Number, default: 0 },
      graceMinutes: { type: Number, default: 15 },
      feeType: { type: String, enum: ['free', 'percent', 'fixed'], default: 'free' },
      feeValue: { type: Number, default: 0 },
      policyVersionId: { type: mongoose.Schema.Types.ObjectId, ref: 'PolicyVersion', default: null },
      policyRuleSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
      scheduledStartAtEntry: { type: Date, default: null },
      pendingMoveToSlot: { type: String, trim: true, uppercase: true, default: null },
      pendingMoveToFloorId: { type: mongoose.Schema.Types.ObjectId, ref: 'ParkingFloor', default: null },
      pendingMoveAt: { type: Date, default: null },
      movedFromTempSlot: { type: String, trim: true, uppercase: true, default: null },
      moveNotifiedAt: { type: Date, default: null },
    },
  },
  { timestamps: true }
);

sessionSchema.pre('validate', function normalizePlate(next) {
  if (this.licensePlate) {
    this.licensePlate = normalizeLicensePlate(this.licensePlate);
  }
  next();
});

sessionSchema.index({ licensePlate: 1, status: 1, checkInTime: 1 });
sessionSchema.index({ licensePlate: 1 }, { name: 'one_active_session_per_vehicle', unique: true, partialFilterExpression: { status: 'active' } });
sessionSchema.index({ floorId: 1, parkingSlot: 1 }, { name: 'one_active_session_per_slot', unique: true, partialFilterExpression: { status: 'active', floorId: { $type: 'objectId' }, parkingSlot: { $type: 'string' } } });
sessionSchema.index({ checkOutTime: 1, bookingId: 1, userId: 1 });
sessionSchema.index({ checkInTime: -1 });
sessionSchema.index(
  { licensePlate: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: 'active' } }
);
sessionSchema.index(
  { floorId: 1, parkingSlot: 1, status: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'active', parkingSlot: { $type: 'string' } },
  }
);
sessionSchema.index(
  { entryIdempotencyKey: 1 },
  { unique: true, partialFilterExpression: { entryIdempotencyKey: { $type: 'string' } } }
);

sessionSchema.statics.checkoutFilter = function checkoutFilter(id) {
  return {
    _id: id,
    status: 'active',
    $or: [{ activeServiceJobs: 0 }, { activeServiceJobs: { $exists: false } }],
  };
};

// All membership checkout paths share this hook, including staff manual exit.
sessionSchema.pre('findOneAndUpdate', async function () {
  const update = this.getUpdate();
  if (['completed', 'cancelled'].includes(update?.$set?.status || update?.status)) {
    const current = await this.model.findOne(this.getFilter()).session(this.getOptions().session);
    if (current?.type === 'SUBSCRIPTION') {
      if (!this.getOptions().session?.inTransaction()) throw Object.assign(new Error('Membership checkout requires a transaction.'), { statusCode: 409 });
      this.setQuery({ $and: [this.getFilter(), this.model.checkoutFilter(current._id)] });
      this.setOptions({ new: true });
    }
  }
});
sessionSchema.post('findOneAndUpdate', async function (doc) {
  if (doc?.type === 'SUBSCRIPTION' && ['completed', 'cancelled'].includes(doc.status)) {
    await require('../services/membershipServiceSelectionService').cancelForCheckout(doc, this.getOptions().session);
  }
});

sessionSchema.statics.assertNoActiveServiceJobs = function assertNoActiveServiceJobs(parkingSession) {
  if (parkingSession.activeServiceJobs > 0) {
    throw Object.assign(new Error('Complete or cancel all services in progress before checking out.'), {
      statusCode: 409,
      code: 'MEMBERSHIP_SERVICES_IN_PROGRESS',
    });
  }
};
module.exports = mongoose.model('Session', sessionSchema);
