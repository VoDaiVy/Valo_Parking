const mongoose = require("mongoose");
const Incident = require("../models/ParkingViolationIncident");
const Log = require("../models/SlotAuditLog");
const Session = require("../models/Session");
const Vehicle = require("../models/Vehicle");
const { isViolationDetection } = require('../utils/violationLogEligibility');
const {
  plateRegex,
  normalizePlate,
} = require("./violationNotificationService");
const fail = (message, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode });

async function ingestViolationLog(logId) {
  if (!mongoose.isValidObjectId(logId))
    throw fail("Invalid violation log id", 400);
  const log = await Log.findById(logId);
  if (!log) throw fail("Log not found", 404);
  const previous = await Incident.findOne({
    $or: [{ logId: log._id }, { logIds: log._id }],
  });
  if (previous) {
    if (!log.incidentId)
      await Log.updateOne(
        { _id: log._id },
        { $set: { incidentId: previous._id } },
      );
    return previous;
  }
  if (log.status !== "PENDING" || log.changeType !== "VIOLATION_DETECTED")
    throw fail("Only pending violation detections can create incidents");
  if (!isViolationDetection(log))
    throw fail('This observation needs vehicle verification and is not an actionable violation');
  const plate = normalizePlate(log.detectedPlate);
  if (!plate) throw fail("Detected plate is required", 400);
  let session = log.sessionId ? await Session.findById(log.sessionId) : null;
  if (
    !session ||
    normalizePlate(session.licensePlate) !== plate ||
    session.status !== "active" ||
    session.checkOutTime
  ) {
    const candidates = await Session.find({
      licensePlate: plateRegex(plate),
      status: "active",
      checkOutTime: null,
    }).limit(2);
    if (candidates.length > 1)
      throw fail("Ambiguous active sessions; verify identity first");
    session = candidates[0] || null;
  }
  if (session && session.checkInTime > log.createdAt)
    throw fail("Log belongs to an earlier parking episode");
  let vehicleId = session?.vehicleId;
  if (!vehicleId && session?.userId) {
    const vehicles = await Vehicle.find({
      licensePlate: plateRegex(plate),
      owner: session.userId,
      status: "approved",
    }).limit(2);
    if (vehicles.length === 1) vehicleId = vehicles[0]._id;
  }
  const episodeKey = session
    ? `${session._id}:${plate}`
    : `${log.floorId}:${plate}`;
  const type = /DOUBLE_PARKING/.test(log.violationType || "")
    ? "DOUBLE_PARKING"
    : "WRONG_SLOT";
  let item;
  try {
    item = await Incident.findOneAndUpdate(
      { episodeKey, active: true },
      {
        $setOnInsert: {
          episodeKey,
          active: true,
          logId: log._id,
          logIds: [],
          sessionId: session?._id,
          floorId: log.floorId,
          userId: session?.userId,
          vehicleId,
          normalizedPlate: plate,
          actualSlot: log.slotCode,
          expectedSlot: session?.parkingSlot || null,
          type,
          evidenceImages: [log.evidenceSnapshot, log.fullSnapshot].filter(
            Boolean,
          ),
        },
      },
      { upsert: true, new: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    item = await Incident.findOne({ episodeKey, active: true });
    if (!item) throw error;
  }
  // Retry optimistic conflicts from concurrent camera observations without erasing Staff transitions.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (item.logIds.some((value) => String(value) === String(log._id))) break;
    const newer = !item.lastObservedAt || log.createdAt >= item.lastObservedAt;
    item.logIds.push(log._id);
    if (newer && item.actualSlot !== log.slotCode) {
      item.actualSlot = log.slotCode;
      item.floorId = log.floorId;
      item.stillViolating = false;
      item.recheckedAt = undefined;
    }
    if (newer) item.lastObservedAt = log.createdAt;
    item.evidenceImages = [
      ...new Set(
        [...item.evidenceImages, log.evidenceSnapshot, log.fullSnapshot].filter(
          Boolean,
        ),
      ),
    ].slice(-20);
    item.revision++;
    try {
      await item.save();
      break;
    } catch (error) {
      if (error.name !== "VersionError" || attempt === 2) throw error;
      item = await Incident.findById(item._id);
    }
  }
  await Log.updateOne(
    { _id: log._id },
    { $set: { incidentId: item._id }, $unset: { incidentRetryAt: 1 } },
  );
  return item;
}
module.exports = { ingestViolationLog };
