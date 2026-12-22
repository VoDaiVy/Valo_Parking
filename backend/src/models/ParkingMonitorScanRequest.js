const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    requestId: { type: String, required: true, unique: true },
    floorId: { type: mongoose.Schema.Types.ObjectId, required: true },
    sourceId: { type: String, required: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, required: true },
    activeKey: { type: String, unique: true, sparse: true },
    status: {
      type: String,
      enum: [
        "requested",
        "scanning",
        "completed",
        "failed",
        "expired",
        "cancelled",
      ],
      default: "requested",
    },
    expiresAt: { type: Date, required: true },
    completedAt: Date,
    scanId: String,
    message: { type: String, default: "", maxlength: 300 },
  },
  { timestamps: true },
);
module.exports = mongoose.model("ParkingMonitorScanRequest", schema);
