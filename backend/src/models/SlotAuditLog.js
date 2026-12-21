const mongoose = require('mongoose');

const slotAuditLogSchema = new mongoose.Schema(
  {
    incidentId: { type: mongoose.Schema.Types.ObjectId, ref: 'ParkingViolationIncident', default: null },
    incidentRetryAt: Date,
    slotId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Slot',
      required: true,
      index: true,
    },
    slotCode: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    floorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ParkingFloor',
      required: true,
      index: true,
    },
    changeType: {
      type: String,
      enum: [
        'VIOLATION_DETECTED',
        'VIOLATION_RESOLVED',
        'OCCUPANCY_CHANGED',
        'SLOT_REASSIGNED',
        'WARNING_ISSUED',
        'MAINTENANCE',
      ],
      required: true,
      index: true,
    },
    violationType: {
      type: String,
      default: null,
      index: true,
    },
    detectedPlate: {
      type: String,
      default: null,
      trim: true,
    },
    expectedSlot: {
      type: String,
      default: null,
      trim: true,
    },
    expectedPlate: {
      type: String,
      default: null,
      trim: true,
    },
    evidenceSnapshot: {
      type: String,
      default: null,
    },
    evidencePublicId: {
      type: String,
      default: null,
    },
    fullSnapshot: {
      type: String,
      default: null,
    },
    fullSnapshotPublicId: {
      type: String,
      default: null,
    },
    violationMessage: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: ['PENDING', 'RESOLVED', 'DISMISSED'],
      default: 'PENDING',
      index: true,
    },
    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    resolverName: {
      type: String,
      default: null,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
    resolutionAction: {
      type: String,
      default: null,
    },
    resolutionNote: {
      type: String,
      default: null,
    },
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Session',
      default: null,
    },
    notificationSummary: {
      notifiedAt: { type: Date, default: null },
      notifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      notifierName: { type: String, default: null },
      channels: { type: mongoose.Schema.Types.Mixed, default: null },
    },
  },
  {
    timestamps: true,
  }
);

slotAuditLogSchema.index({ floorId: 1, createdAt: -1 });
slotAuditLogSchema.index({ slotCode: 1, createdAt: -1 });
slotAuditLogSchema.index({ slotCode: 1, floorId: 1, createdAt: -1 });
slotAuditLogSchema.index({ status: 1, createdAt: -1 });
slotAuditLogSchema.index({ incidentId: 1, status: 1, incidentRetryAt: 1 });
slotAuditLogSchema.index({ changeType: 1, createdAt: -1 });
slotAuditLogSchema.index({ floorId: 1, changeType: 1, createdAt: -1 });
slotAuditLogSchema.index({ changeType: 1, status: 1, createdAt: -1 });
slotAuditLogSchema.index({ floorId: 1, changeType: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('SlotAuditLog', slotAuditLogSchema);
