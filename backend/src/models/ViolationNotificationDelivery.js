const mongoose = require('mongoose');

const channelSchema = new mongoose.Schema({
  status: { type: String, enum: ['pending', 'processing', 'sent', 'failed', 'skipped', 'uncertain'], default: 'pending' },
  reason: { type: String, default: null },
  sentAt: { type: Date, default: null },
}, { _id: false });

// One warning per audit event. A different request key cannot send the same
// event twice; only explicitly failed channels can be retried.
const schema = new mongoose.Schema({
  logId: { type: mongoose.Schema.Types.ObjectId, ref: 'SlotAuditLog', required: true, unique: true },
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  idempotencyKey: { type: String, required: true },
  message: { type: String, maxlength: 1500, default: null },
  selectedChannels: { type: [{ type: String, enum: ['app', 'email', 'telegram'] }], default: undefined },
  channels: {
    app: { type: channelSchema, default: () => ({}) },
    email: { type: channelSchema, default: () => ({}) },
    telegram: { type: channelSchema, default: () => ({}) },
  },
  notificationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Notification', default: null },
  leaseId: { type: String, default: null },
  leaseUntil: { type: Date, default: null },
  notifiedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.model('ViolationNotificationDelivery', schema);
