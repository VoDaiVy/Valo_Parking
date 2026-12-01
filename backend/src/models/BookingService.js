const mongoose = require('mongoose');

const bookingServiceSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      required: true,
    },
    serviceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Service',
      required: true,
    },
    serviceName: {
      type: String,
      required: true,
      trim: true,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    timeCost: {
      type: Number,
      default: 30,
      min: 1,
    },
    status: {
      type: String,
      enum: ['pending', 'in_progress', 'done', 'cancelled'],
      default: 'pending',
    },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    requestedAt: { type: Date, default: Date.now },
    startedAt: { type: Date, default: null },
    estimatedCompletionAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    processedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    processedAt: { type: Date, default: null },
    cancelReason: { type: String, trim: true, default: null },
    refundStatus: {
      type: String,
      enum: ['not_required', 'pending', 'refunded', 'manual_required', 'failed'],
      default: 'not_required',
    },
    refundAmount: { type: Number, min: 0, default: 0 },
    refundedAt: { type: Date, default: null },
    refundTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: 'WalletTransaction', default: null },
    walletTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: 'WalletTransaction', default: null },
    paymentMethod: { type: String, enum: ['wallet', 'vietqr'], default: 'wallet' },
    paymentReference: { type: String, trim: true, default: null },
    preServicePhoto: {
      url: { type: String, trim: true, default: null },
      uploadedAt: { type: Date, default: null },
      uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    },
    afterServicePhoto: {
      url: { type: String, trim: true, default: null },
      uploadedAt: { type: Date, default: null },
      uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    },
  },
  { timestamps: true }
);

bookingServiceSchema.index({ bookingId: 1, serviceId: 1 }, { unique: true });

module.exports = mongoose.model('BookingService', bookingServiceSchema);
