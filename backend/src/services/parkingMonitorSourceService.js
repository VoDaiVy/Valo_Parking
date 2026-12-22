const Source = require("../models/ParkingMonitorSource");
const Request = require("../models/ParkingMonitorScanRequest");
const User = require("../models/User");
const fail = (message, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode });
const enabled = () => process.env.STAFF_PARKING_MONITOR_ENABLED !== "false";
const validKey = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{8,100}$/.test(value);
function emit(io, floorId) {
  // Invalidation only: no image, plate, source identifier or customer data.
  io?.to("valo-ai-staffs")
    .to("valo-ai-admins")
    .emit("parking-monitor:updated", {
      floorId: String(floorId),
      changedAt: new Date().toISOString(),
    });
}
function health(source, now = new Date()) {
  if (!source)
    return {
      status: "offline",
      cameraStatus: "stopped",
      lastScanAt: null,
      lastPreviewAt: null,
      autoScan: false,
      ownerRole: null,
      ownerName: "",
      cameraLabel: "",
    };
  const online =
    new Date(source.leaseUntil) > now && source.cameraStatus === "running";
  return {
    status: !online
      ? "offline"
      : source.mode === "calibrate"
        ? "calibrating"
        : !source.lastScanAt || now - source.lastScanAt > 30000
          ? "stale"
          : "online",
    cameraStatus: source.cameraStatus,
    autoScan: source.autoScan,
    mode: source.mode,
    ownerRole: source.ownerRole || null,
    ownerName: source.ownerName || "",
    cameraLabel: source.cameraLabel || "",
    lastScanAt: source.lastScanAt || null,
    lastPreviewAt: source.previewUpdatedAt || source.lastScanAt || null,
    lastError: source.lastError || "",
    canRequestScan: online && source.mode === "monitor",
  };
}
async function expire() {
  await Request.updateMany(
    {
      status: { $in: ["requested", "scanning"] },
      expiresAt: { $lte: new Date() },
    },
    {
      $set: { status: "expired", message: "The scan request timed out." },
      $unset: { activeKey: 1 },
    },
  );
}
async function heartbeat(
  {
    floorId,
    sourceId,
    ownerId,
    ownerRole = "staff",
    ownerName = "",
    cameraLabel = "",
    cameraStatus,
    autoScan,
    mode,
    busy,
    forceClaim,
    previewImage,
  },
  io,
) {
  if (!validKey(sourceId)) throw fail("Invalid camera source.", 400);
  await Promise.all([Source.init(), Request.init()]);
  const now = new Date();
  const normalizedRole =
    String(ownerRole || "").toLowerCase() === "admin" ? "admin" : "staff";
  const normalizedOwnerName = String(ownerName || "").trim().slice(0, 80);
  const normalizedCamLabel = String(cameraLabel || "").trim().slice(0, 140);
  const notActivelyScanning = {
    $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }],
  };
  // Symmetric lease: whichever operator (Staff or Admin) connects the camera first owns it
  // until offline, released, or explicitly claimed via forceClaim ("Take Over Camera").
  const claimFilter =
    forceClaim === true
      ? [{ sourceId, ownerId }, notActivelyScanning]
      : [
          { sourceId, ownerId },
          { ownerId, ...notActivelyScanning },
          { leaseUntil: { $lte: now }, ...notActivelyScanning },
        ];
  const validPreview =
    cameraStatus === "running" &&
    typeof previewImage === "string" &&
    previewImage.length <= 350000 &&
    /^data:image\/(jpeg|png);base64,/.test(previewImage)
      ? previewImage
      : null;

  let source;
  try {
    source = await Source.findOneAndUpdate(
      {
        floorId,
        $or: claimFilter,
      },
      {
        $set: {
          sourceId,
          ownerId,
          ownerRole: normalizedRole,
          ...(normalizedOwnerName ? { ownerName: normalizedOwnerName } : {}),
          ...(normalizedCamLabel ? { cameraLabel: normalizedCamLabel } : {}),
          leaseUntil: cameraStatus === "running" ? new Date(+now + 20000) : now,
          cameraStatus: ["running", "stopped", "error"].includes(cameraStatus)
            ? cameraStatus
            : "stopped",
          autoScan: autoScan === true,
          mode: mode === "calibrate" ? "calibrate" : "monitor",
          ...(validPreview
            ? { latestImage: validPreview, previewUpdatedAt: now }
            : {}),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error.code === 11000) {
      const activeSource = await Source.findOne({ floorId })
        .select("ownerRole ownerName cameraLabel")
        .lean()
        .catch(() => null);
      const roleTitle = activeSource?.ownerRole === "admin" ? "Admin" : "Staff";
      const who = activeSource?.ownerName ? ` (${activeSource.ownerName})` : "";
      throw fail(`${roleTitle} camera${who} is currently monitoring this floor.`);
    }
    throw error;
  }
  await expire();
  const command =
    !busy && source.cameraStatus === "running" && source.mode === "monitor"
      ? await Request.findOneAndUpdate(
          { floorId, sourceId, status: "requested", expiresAt: { $gt: now } },
          { $set: { status: "scanning" } },
          { new: true },
        ).lean()
      : null;
  emit(io, floorId);
  return {
    ...health(source),
    command: command
      ? {
          requestId: command.requestId,
          floorId: String(floorId),
          expiresAt: command.expiresAt,
        }
      : null,
  };
}
async function release(floorId, sourceId, ownerId, io) {
  const released = await Source.updateOne(
    { floorId, sourceId, ownerId },
    { $set: { leaseUntil: new Date(0), cameraStatus: "stopped" } },
  );
  if (!released.matchedCount) return;
  await Request.updateMany(
    { floorId, sourceId, status: { $in: ["requested", "scanning"] } },
    {
      $set: { status: "cancelled", message: "Camera stopped." },
      $unset: { activeKey: 1 },
    },
  );
  emit(io, floorId);
}
async function requestScan(floorId, requestId, userId, io) {
  if (!validKey(requestId)) throw fail("Invalid scan request identifier.", 400);
  await Request.init();
  await expire();
  const previous = await Request.findOne({ requestId }).lean();
  if (previous) {
    if (String(previous.floorId) !== String(floorId))
      throw fail("Request belongs to another floor.");
    return previous;
  }
  const source = await Source.findOne({ floorId }).lean();
  if (!health(source).canRequestScan)
    throw fail("The desktop parking camera is offline or calibrating.");
  try {
    const command = await Request.create({
      floorId,
      sourceId: source.sourceId,
      requestId,
      requestedBy: userId,
      activeKey: String(floorId),
      expiresAt: new Date(Date.now() + 30000),
    });
    emit(io, floorId);
    io?.to("valo-ai-staffs")
      .to("valo-ai-admins")
      .emit("parking-monitor:scan_requested", {
        floorId: String(floorId),
        sourceId: source.sourceId,
        requestId: command.requestId,
        expiresAt: command.expiresAt,
      });
    return command.toObject();
  } catch (error) {
    if (error.code !== 11000) throw error;
    const command = await Request.findOne({
      $or: [{ activeKey: String(floorId) }, { requestId }],
    }).lean();
    if (!command || String(command.floorId) !== String(floorId))
      throw fail("A conflicting scan request already exists.");
    return command;
  }
}
async function beginScan(req) {
  if (!enabled()) return null;
  const floorId = req.body.currentFloor?.id;
  const sourceId = req.body.monitorSourceId;
  const now = new Date();
  if (!sourceId) {
    if (
      floorId &&
      (await Source.exists({
        floorId,
        leaseUntil: { $gt: now },
        cameraStatus: "running",
      }))
    )
      throw fail(
        "An active camera source owns this floor. Refresh the camera page.",
      );
    return null; // Older web publishers remain compatible without an active lease.
  }
  if (!validKey(sourceId) || !validKey(req.body.monitorScanId))
    throw fail("Invalid monitor scan identifiers.", 400);
  if (
    req.body.monitorRequestId &&
    !(await Request.exists({
      requestId: req.body.monitorRequestId,
      floorId,
      sourceId,
      status: "scanning",
      expiresAt: { $gt: now },
    }))
  )
    throw fail("The remote scan request expired or changed.");
  const source = await Source.findOneAndUpdate(
    {
      floorId,
      sourceId,
      ownerId: req.user._id,
      leaseUntil: { $gt: now },
      cameraStatus: "running",
      mode: "monitor",
      $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }],
    },
    {
      $set: {
        lockUntil: new Date(+now + 120000),
        scanId: req.body.monitorScanId,
      },
    },
    { new: true },
  ).lean();
  if (!source)
    throw fail("Camera source changed, stopped or is already scanning.");
  return {
    floorId,
    sourceId,
    scanId: req.body.monitorScanId,
    ownerId: req.user._id,
    requestId: req.body.monitorRequestId,
  };
}
async function assertScan(scan) {
  if (
    scan &&
    !(await User.exists({
      _id: scan.ownerId,
      status: true,
      role: { $in: ["staff", "admin"] },
    }))
  )
    throw fail("The camera staff account is no longer active.", 403);
  if (
    scan &&
    !(await Source.exists({
      floorId: scan.floorId,
      sourceId: scan.sourceId,
      scanId: scan.scanId,
      ownerId: scan.ownerId,
      cameraStatus: "running",
      mode: "monitor",
      leaseUntil: { $gt: new Date() },
      lockUntil: { $gt: new Date() },
    }))
  )
    throw fail("Camera lease expired before the scan could be saved.");
}
async function finishScan(scan, persisted, image, io, message = "") {
  if (!scan) return;
  const values = {
    lockUntil: null,
    lastError: persisted
      ? ""
      : (message || "Scan was not saved.").slice(0, 300),
  };
  if (persisted) {
    values.lastScanAt = new Date();
    values.latestImage =
      typeof image === "string" &&
      image.length <= 500000 &&
      /^data:image\/(jpeg|png);base64,/.test(image)
        ? image
        : null;
  }
  const result = await Source.updateOne(
    {
      floorId: scan.floorId,
      sourceId: scan.sourceId,
      scanId: scan.scanId,
      ownerId: scan.ownerId,
    },
    { $set: values },
  );
  if (scan.requestId)
    await Request.updateOne(
      {
        requestId: scan.requestId,
        sourceId: scan.sourceId,
        floorId: scan.floorId,
        status: "scanning",
        expiresAt: { $gt: new Date() },
      },
      {
        $set: {
          status: persisted && result.matchedCount ? "completed" : "failed",
          scanId: scan.scanId,
          completedAt: new Date(),
          message: values.lastError,
        },
        $unset: { activeKey: 1 },
      },
    );
  if (persisted) emit(io, scan.floorId);
  if (persisted && !result.matchedCount)
    throw fail("Camera source changed before scan completion was recorded.");
}
module.exports = {
  enabled,
  health,
  heartbeat,
  release,
  requestScan,
  expire,
  beginScan,
  assertScan,
  finishScan,
  emit,
};
