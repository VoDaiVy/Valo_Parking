const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    tierMode: { type: String, enum: ['recurrence', 'elapsed_time'] },
    tierIndex: { type: Number, min: 0 },
    tierAfterMinutes: { type: Number, min: 0 },
    nextEscalationAt: Date,
    escalationHistory: [mongoose.Schema.Types.Mixed],
    episodeKey: { type: String, required: true },
    active: { type: Boolean, default: true },
    logId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SlotAuditLog",
      required: true,
    },
    logIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'SlotAuditLog' }],
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: "Session" },
    floorId: { type: mongoose.Schema.Types.ObjectId, ref: "ParkingFloor" },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    vehicleId: { type: mongoose.Schema.Types.ObjectId, ref: "Vehicle" },
    normalizedPlate: String,
    actualSlot: String,
    expectedSlot: String,
    evidenceImages: [String],
    lastObservedAt: Date,
    type: {
      type: String,
      enum: [
        "WRONG_SLOT",
        "RESTRICTED_SLOT",
        "DOUBLE_PARKING",
        "BLOCKED_ACCESS",
      ],
      default: "WRONG_SLOT",
    },
    status: {
      type: String,
      enum: [
        "detected",
        "verified",
        "warned",
        "awaiting_recheck",
        "corrected",
        "dismissed",
      ],
      default: "detected",
    },
    verifiedAt: Date,
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    policySnapshot: mongoose.Schema.Types.Mixed,
    chargeContext: mongoose.Schema.Types.Mixed,
    warnedAt: Date,
    policyEvaluatedAt: Date,
    correctionDeadline: Date,
    recheckedAt: Date,
    stillViolating: Boolean,
    revision: { type: Number, default: 0 },
    violationId: { type: mongoose.Schema.Types.ObjectId, ref: "Violation" },
    issueKey: String,
    confirmationKeys: [String],
    dispute: {
      message: String,
      status: { type: String, enum: ["open", "upheld", "cancelled"] },
      openedAt: Date,
      resolvedAt: Date,
      note: String,
      remainingPaymentMs: Number,
    },
    audit: [
      {
        action: String,
        actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        note: String,
        at: Date,
      },
    ],
  },
  { timestamps: true, optimisticConcurrency: true },
);
schema.index(
  { episodeKey: 1 },
  { unique: true, partialFilterExpression: { active: true } },
);
schema.index({ userId: 1, createdAt: -1 });
schema.index({ status: 1, active: 1, correctionDeadline: 1 });
module.exports = mongoose.model("ParkingViolationIncident", schema);
