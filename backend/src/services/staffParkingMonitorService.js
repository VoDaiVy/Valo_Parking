const Floor = require("../models/ParkingFloor");
const Slot = require("../models/Slot");
const Session = require("../models/Session");
const Hold = require("../models/BookingHold");
const Booking = require("../models/Booking");
const Incident = require("../models/ParkingViolationIncident");
const Maintenance = require("../models/SlotMaintenanceLog");
const Source = require("../models/ParkingMonitorSource");
const Request = require("../models/ParkingMonitorScanRequest");
require("../models/MembershipSlotEntitlement");
const { project } = require("../utils/staffParkingMonitorProjection");
const camera = require("./parkingMonitorSourceService");
async function snapshot(floorId) {
  const now = new Date(),
    until = new Date(+now + 60000);
  const filter = floorId ? { floorId } : {};
  await camera.expire();
  const [
    floors,
    slots,
    sessions,
    holds,
    bookings,
    incidents,
    maintenance,
    sources,
    requests,
  ] = await Promise.all([
    Floor.find(floorId ? { _id: floorId } : {}).lean(),
    Slot.find(floorId ? { floorID: floorId } : {})
      .select("-aiObservation.evidenceSnapshot -aiObservation.fullSnapshot")
      .populate("reservedByEntitlementId", "ownerId status expireAt")
      .lean(),
    Session.find({ ...filter, status: "active", checkOutTime: null })
      .select(
        "_id licensePlate parkingSlot floorId checkInTime status vehicleType expectedDurationHours paymentStatus bookingId subscriptionId type",
      )
      .lean(),
    Hold.find({
      ...filter,
      status: "active",
      expiresAt: { $gt: now },
      startTime: { $lt: until },
      endTime: { $gt: now },
    }).lean(),
    Booking.find({
      ...filter,
      status: { $in: ["PAID", "ACTIVE", "PAUSED"] },
      scheduledStart: { $lt: until },
      scheduledEnd: { $gt: now },
    })
      .select("_id floorId parkingSlot scheduledStart scheduledEnd status")
      .lean(),
    Incident.find({ ...filter, active: true })
      .select("_id floorId actualSlot normalizedPlate sessionId logId")
      .lean(),
    Maintenance.find({
      startTime: { $lte: now },
      $or: [{ endTime: null }, { endTime: { $gte: now } }],
    })
      .select("slotID")
      .lean(),
    Source.find(filter).lean(),
    Request.find(filter)
      .sort({ createdAt: -1 })
      .limit(50)
      .select("floorId requestId status expiresAt message completedAt scanId")
      .lean(),
  ]);
  const result = project({
    floors,
    slots,
    sessions,
    holds,
    bookings,
    incidents,
    maintenance,
    now,
  });
  result.sourceHealth = floors.map((floor) => ({
    floorId: String(floor._id),
    ...camera.health(
      sources.find((s) => String(s.floorId) === String(floor._id)),
      now,
    ),
    request:
      requests.find((r) => String(r.floorId) === String(floor._id)) || null,
  }));
  // Safe DB slot metadata is retained for existing floor layout renderers.
  result.dbSlots = slots.map((s) => ({
    _id: s._id,
    floorID: s.floorID,
    slotNumber: s.slotNumber,
    slotType: s.slotType,
    status: s.status,
    retired: s.retired,
    zoneID: s.zoneID,
    reservedFor: Boolean(s.reservedFor),
    aiObservation: {
      occupied: s.aiObservation?.occupied,
      detectedPlate: s.aiObservation?.detectedPlate,
      expectedSlot: s.aiObservation?.expectedSlot,
      violationType: s.aiObservation?.violationType,
      isViolation: s.aiObservation?.isViolation,
      lastScannedAt: s.aiObservation?.lastScannedAt,
    },
  }));
  result.sessions = sessions;
  return result;
}
module.exports = { snapshot };
