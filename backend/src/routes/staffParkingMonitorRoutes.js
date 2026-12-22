const router = require("express").Router();
const mongoose = require("mongoose");
const { protect, authorize } = require("../middlewares/authMiddleware");
const Floor = require("../models/ParkingFloor");
const Source = require("../models/ParkingMonitorSource");
const camera = require("../services/parkingMonitorSourceService");
const { snapshot } = require("../services/staffParkingMonitorService");
router.use(protect, authorize("staff", "admin"));
router.use((req, res, next) =>
  camera.enabled()
    ? next()
    : res
        .status(503)
        .json({ success: false, message: "Parking monitor is disabled." }),
);
const wrap = (fn) => async (req, res, next) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (error) {
    next(error);
  }
};
async function floor(value) {
  if (
    !mongoose.isObjectIdOrHexString(value) ||
    !(await Floor.exists({ _id: value }))
  )
    throw Object.assign(new Error("Parking floor not found."), {
      statusCode: 404,
    });
  return value;
}
router.get(
  "/",
  wrap(async (req) =>
    snapshot(req.query.floorId ? await floor(req.query.floorId) : undefined),
  ),
);
router.get(
  "/sessions/:id",
  wrap(async (req) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id))
      throw Object.assign(new Error("Invalid session."), { statusCode: 400 });
    const session = await require("../models/Session")
      .findById(req.params.id)
      .populate("userId", "username email")
      .lean();
    if (!session)
      throw Object.assign(new Error("Session not found."), { statusCode: 404 });
    const detail = session.userId?._id
      ? await require("../models/UserDetail")
          .findOne({ userId: session.userId._id })
          .select("firstName lastName phone")
          .lean()
      : null;
    const owner = {
      name:
        [detail?.firstName, detail?.lastName].filter(Boolean).join(" ") ||
        session.userId?.username ||
        "",
      phone: session.phone || detail?.phone || "",
      email: session.userId?.email || "",
    };
    return {
      session: {
        ...session,
        phone: owner.phone,
        userId: session.userId?._id || session.userId,
      },
      owner,
    };
  }),
);
router.get(
  "/slots/:id/violation",
  wrap(async (req) => {
    if (
      !mongoose.isObjectIdOrHexString(req.params.id) ||
      !mongoose.isObjectIdOrHexString(req.query.incidentId)
    )
      throw Object.assign(new Error("Invalid incident."), { statusCode: 400 });
    const slot = await require("../models/Slot").findById(req.params.id).lean();
    const normalized = String(slot?.aiObservation?.detectedPlate || "")
      .replace(/[^A-Z0-9]/gi, "")
      .toUpperCase();
    const incident =
      slot?.aiObservation?.isViolation && normalized
        ? await require("../models/ParkingViolationIncident")
            .findOne({
              _id: req.query.incidentId,
              floorId: slot.floorID,
              actualSlot: slot.slotNumber,
              normalizedPlate: normalized,
              active: true,
              ...(slot.aiObservation.sessionId
                ? { sessionId: slot.aiObservation.sessionId }
                : {}),
            })
            .lean()
        : null;
    if (!incident)
      throw Object.assign(
        new Error("The vehicle or incident changed. Refresh the monitor."),
        { statusCode: 409 },
      );
    if (incident.sessionId) {
      const session = await require('../models/Session').findOne({ _id: incident.sessionId, status: 'active', checkOutTime: null }).select('licensePlate').lean();
      if (!session || String(session.licensePlate).replace(/[^A-Z0-9]/gi, '').toUpperCase() !== normalized)
        throw Object.assign(new Error('The parking visit has ended or changed.'), { statusCode: 409 });
    }
    const log = await require("../models/SlotAuditLog")
      .findOne({
        _id: { $in: [incident.logId, ...(incident.logIds || [])] },
        status: "PENDING",
        floorId: slot.floorID,
        slotCode: slot.slotNumber,
        detectedPlate: new RegExp('^' + normalized.split('').join('[-.\\s]*') + '$', 'i'),
      })
      .select("-evidenceSnapshot -fullSnapshot")
      .populate("sessionId", "licensePlate parkingSlot status checkOutTime")
      .sort({ createdAt: -1 })
      .lean();
    if (!log)
      throw Object.assign(new Error("This alert is already closed."), {
        statusCode: 409,
      });
    return { ...log, incidentId: incident._id };
  }),
);
router.post(
  "/sources/heartbeat",
  wrap(async (req) =>
    camera.heartbeat(
      {
        ...req.body,
        floorId: await floor(req.body.floorId),
        ownerId: req.user._id,
        ownerRole: req.user.role,
        ownerName: req.user.fullName || req.user.username || req.user.email || "",
      },
      req.app.get("io"),
    ),
  ),
);
router.post(
  "/sources/release",
  wrap(async (req) => {
    await camera.release(
      await floor(req.body.floorId),
      req.body.sourceId,
      req.user._id,
      req.app.get("io"),
    );
    return { released: true };
  }),
);
router.get(
  "/camera/:floorId",
  wrap(async (req) => {
    const floorId = await floor(req.params.floorId);
    const source = await Source.findOne({ floorId })
      .select("+latestImage")
      .lean();
    return {
      floorId,
      ...camera.health(source),
      isSelf: Boolean(source && String(source.ownerId) === String(req.user._id)),
      image: source?.latestImage || null,
    };
  }),
);
router.post(
  "/scan-requests",
  wrap(async (req) =>
    camera.requestScan(
      await floor(req.body.floorId),
      req.body.requestId,
      req.user._id,
      req.app.get("io"),
    ),
  ),
);
router.post("/slots/:id/actions/:action", async (req, res, next) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id))
      return res.status(400).json({ success: false, message: "Invalid slot." });
    const slot = await require("../models/Slot").findById(req.params.id).lean();
    const view = slot ? await snapshot(slot.floorID) : null;
    const item = view?.slots.find((s) => s.slotId === req.params.id);
    const action = req.params.action;
    if (
      !item?.allowedActions.includes(action) ||
      ![
        "confirm-parked",
        "cancel-hanging",
        "still-parked",
        "force-checkout",
        "release-hold",
      ].includes(action)
    )
      return res
        .status(409)
        .json({
          success: false,
          message: "This action is no longer available. Refresh the monitor.",
        });
    const reason =
      typeof req.body.reason === "string" ? req.body.reason.trim() : "";
    if (!reason || reason.length > 1000)
      return res
        .status(400)
        .json({
          success: false,
          message: "Enter a reason of at most 1000 characters.",
        });
    if (["cancel-hanging", "force-checkout"].includes(action)) {
      const sessionId = item.assignment?.sessionId || item.session?._id;
      await require("../services/checkoutViolationService").assertNoUnverifiedViolations(
        sessionId,
      );
      const [charge, attempt, payment] = await Promise.all([
        require("../models/Violation").exists({
          parkingSessionId: sessionId,
          status: "PENDING",
        }),
        require("../models/CheckoutAttempt").exists({
          sessionId,
          status: { $in: ["pending", "paid"] },
        }),
        require("../models/PaymentIntent").exists({
          sessionId,
          purpose: "KIOSK_CHECKOUT",
          status: { $in: ["CREATED", "PENDING", "PAID"] },
        }),
      ]);
      if (charge || attempt || payment)
        return res
          .status(409)
          .json({
            success: false,
            message:
              "Resolve the existing charges or checkout payment before closing this session.",
          });
    }
    req.body = {
      reason,
      sessionId: item.assignment?.sessionId || item.session?._id,
      slotCode: item.slotCode,
      assignedSlotCode: item.slotCode,
      actualSlotCode:
        action === "confirm-parked"
          ? String(req.body.actualSlotCode || "")
              .trim()
              .toUpperCase()
          : item.slotCode,
      floorId: item.floorId,
      resolutionType:
        action === "still-parked" ? "STILL_PARKED" : "FORCE_CHECKOUT",
    };
    if (
      action === "confirm-parked" &&
      !/^[A-Z0-9-]{1,20}$/.test(req.body.actualSlotCode)
    )
      return res
        .status(400)
        .json({ success: false, message: "Enter the actual parking space." });
    if (action === "confirm-parked") {
      const target = view.slots.find(s => s.slotCode === req.body.actualSlotCode);
      const licensePlate = item.assignment?.licensePlate;
      if (!target || target.operationalStatus === 'maintenance'
        || (target.assignment && target.assignment.sessionId !== req.body.sessionId)
        || (target.physicallyOccupied && target.observation.detectedPlate !== licensePlate)
        || (target.slotId !== item.slotId && (target.hold || target.booking || target.availabilityReason === 'dedicated'))) {
        return res.status(409).json({ success: false, message: 'The actual space is unavailable or belongs to another vehicle.' });
      }
    }
    // Record the requested reason before invoking existing mutation handlers.
    // If audit storage is unavailable, no operational mutation is attempted.
    const actionLog = await require("../models/SlotAuditLog").create({
      slotId: item.slotId, slotCode: item.slotCode, floorId: item.floorId,
      changeType: "OCCUPANCY_CHANGED", status: "PENDING",
      detectedPlate: item.observation.detectedPlate || item.assignment?.licensePlate || null,
      sessionId: req.body.sessionId || null, resolvedBy: req.user._id,
      resolverName: req.user.username || "Staff", resolutionAction: `MONITOR_${action.toUpperCase().replace(/-/g, '_')}`,
      resolutionNote: reason,
    });
    const json = res.json.bind(res);
    res.json = async (data) => {
      try {
        await require("../models/SlotAuditLog").updateOne({ _id: actionLog._id }, {
          $set: { status: data.success ? "RESOLVED" : "DISMISSED", resolvedAt: new Date(),
            resolutionNote: reason, resolutionAction: `MONITOR_${action.toUpperCase().replace(/-/g, '_')}` },
        });
      } catch (error) {
        console.error('[ParkingMonitor] Audit completion:', error.message);
        data.auditWarning = 'The action was recorded, but the audit completion could not be confirmed.';
      }
      if (data.success) camera.emit(req.app.get("io"), item.floorId);
      return json(data);
    };
    if (action === "release-hold") {
      req.params.holdId = item.hold.holdId;
      return require("../controllers/bookingController").releaseBookingHold(
        req,
        res,
        next,
      );
    }
    const controller = require("../controllers/aiController");
    return (
      action === "confirm-parked"
        ? controller.confirmSlotParked
        : action === "cancel-hanging"
          ? controller.cancelHangingSession
          : controller.resolveOverdueExit
    )(req, res);
  } catch (error) {
    next(error);
  }
});
module.exports = router;
