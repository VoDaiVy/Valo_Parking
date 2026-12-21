const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  eventKey: { type: String, required: true, unique: true },
  violationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Violation', required: true },
  incidentId: { type: mongoose.Schema.Types.ObjectId, ref: 'ParkingViolationIncident' },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true },
  kind: { type: String, enum: ['VIOLATION_CREATED', 'VIOLATION_UPDATED'], default: 'VIOLATION_CREATED' },
  amount: { type: Number, required: function () { return !this.deferredRateBasisPoints; }, min: 0 },
  deferredRateBasisPoints: Number,
  status: { type: String, enum: ['pending', 'processing', 'sent'], default: 'pending' },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  leaseId: String,
  leaseUntil: Date,
  lastError: String,
  sentAt: Date,
}, { timestamps: true });
schema.index({ status: 1, nextAttemptAt: 1, leaseUntil: 1 });
module.exports = mongoose.model('ViolationOutbox', schema);
