const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    floorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ParkingFloor",
      required: true,
      unique: true,
    },
    sourceId: { type: String, required: true },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    ownerRole: {
      type: String,
      enum: ["staff", "admin"],
      default: "staff",
    },
    ownerName: { type: String, default: "" },
    cameraLabel: { type: String, default: "" },
    leaseUntil: { type: Date, required: true },
    cameraStatus: {
      type: String,
      enum: ["running", "stopped", "error"],
      default: "stopped",
    },
    mode: { type: String, enum: ["monitor", "calibrate"], default: "monitor" },
    autoScan: { type: Boolean, default: false },
    lockUntil: { type: Date, default: null },
    scanId: String,
    lastScanAt: Date,
    previewUpdatedAt: Date,
    latestImage: { type: String, select: false },
    lastError: { type: String, maxlength: 300, default: "" },
  },
  { timestamps: true },
);
module.exports = mongoose.model("ParkingMonitorSource", schema);
