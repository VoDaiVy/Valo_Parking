const User = require("../models/User");
const Log = require("../models/SlotAuditLog");
const Slot = require("../models/Slot");
const Floor = require("../models/ParkingFloor");
const notifications = require("./notificationService");
const { emitNotification } = require("../sockets/notificationSocket");
const { isViolationDetection } = require("../utils/violationLogEligibility");

// Call only after the scan writes have committed. An unchanged scan creates no
// log and therefore no alert. The existing event log deduplicates retries.
async function notifyStaffParkingAlerts(app, logIds) {
  if (!logIds.length) return;
  try {
    const logs = await Log.find({
      _id: { $in: logIds },
      status: "PENDING",
    }).lean();
    const users = await User.find({ role: "staff", status: true })
      .select("_id")
      .lean();
    if (!users.length) return;
    const userIds = users.map((user) => String(user._id));
    for (const log of logs.filter(isViolationDetection)) {
      const slot = await Slot.findById(log.slotId)
        .select("floorID aiObservation")
        .lean();
      const clean = (value) =>
        String(value || "")
          .replace(/[^A-Z0-9]/gi, "")
          .toUpperCase();
      if (
        !slot?.aiObservation?.isViolation ||
        String(slot.floorID) !== String(log.floorId) ||
        clean(slot.aiObservation.detectedPlate) !== clean(log.detectedPlate)
      )
        continue;
      const floor = await Floor.findById(log.floorId).select("name").lean();
      const result = await notifications.createForUsersAutoNotification(
        "STAFF_PARKING_VIOLATION",
        String(log._id),
        userIds,
        "STAFF_PARKING_VIOLATION",
        {
          logId: String(log._id),
          floorId: String(log.floorId),
          slotCode: log.slotCode,
          plate: log.detectedPlate,
          floorName: floor?.name || String(log.floorId),
          source: "staff-parking-monitor",
        },
      );
      const io = app?.get("io");
      if (result && io)
        await Promise.all(
          result.userIds.map((userId) =>
            emitNotification(io, userId, result.notification, {
              notifyAdmins: false,
              includeAudience: false,
            }),
          ),
        );
    }
  } catch (error) {
    // Notification delivery must not turn a persisted AI result into a failed scan.
    console.error("[StaffParkingAlert] Delivery failed:", error.message);
  }
}
module.exports = { notifyStaffParkingAlerts };
