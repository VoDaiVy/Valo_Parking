const mongoose = require('mongoose');

const bookingServicePaymentSchema = new mongoose.Schema(
  {
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    items: [{
      serviceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Service', required: true },
      serviceName: { type: String, required: true },
      price: { type: Number, required: true, min: 1000 },
      timeCost: { type: Number, required: true, min: 1 },
    }],
    amount: { type: Number, required: true, min: 1000 },
    status: { type: String, enum: ['PENDING', 'PAID', 'CANCELLED', 'EXPIRED'], default: 'PENDING', index: true },
    orderCode: { type: Number, unique: true, sparse: true, index: true },
    paymentLinkId: { type: String, default: null },
    checkoutUrl: { type: String, default: null },
    qrCode: { type: String, default: null },
    paidAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

bookingServicePaymentSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('BookingServicePayment', bookingServicePaymentSchema);
