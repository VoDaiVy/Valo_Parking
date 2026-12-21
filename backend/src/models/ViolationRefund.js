const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  violationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Violation', required: true, unique: true },
  incidentId: { type: mongoose.Schema.Types.ObjectId, ref: 'ParkingViolationIncident', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  amount: { type: Number, min: 10000, required: true },
  reason: { type: String, trim: true, maxlength: 1000, required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  walletTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: 'WalletTransaction', required: true },
  revenueReversalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Revenue', required: true },
}, { timestamps: true });
module.exports = mongoose.model('ViolationRefund', schema);
