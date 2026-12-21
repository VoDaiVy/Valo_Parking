const { randomUUID } = require("crypto");
const Incident = require("../models/ParkingViolationIncident");
const Outbox = require("../models/ViolationOutbox");
const NotificationEventLog = require("../models/NotificationEventLog");
const notificationService = require("./notificationService");
const Log = require("../models/SlotAuditLog");
const { violationLogFilter } = require('../utils/violationLogEligibility');
const { emitNotification } = require("../sockets/notificationSocket");

let interval = null;
let running = false;

async function processViolationWork(app) {
  const now = new Date();
  const observations = await Log.find({
    ...violationLogFilter(),
    status: "PENDING",
    incidentId: null,
    $or: [
      { incidentRetryAt: { $exists: false } },
      { incidentRetryAt: { $lte: now } },
    ],
    createdAt: { $gte: new Date(now.getTime() - 48 * 3600000) },
  })
    .sort({ createdAt: 1 })
    .limit(25)
    .select("_id");
  for (const observation of observations) {
    try {
      await require("./violationIncidentIngestion").ingestViolationLog(
        observation._id,
      );
    } catch (error) {
      // Ambiguous identity or stale historical data needs Staff review, not a charge.
      await Log.updateOne(
        { _id: observation._id },
        { $set: { incidentRetryAt: new Date(Date.now() + 300000) } },
      );
    }
  }
  const openIncidents = await Incident.find({ active: true })
    .sort({ updatedAt: 1 })
    .limit(100);
  for (const incident of openIncidents) {
    const latest = await Log.findOne({
      _id: { $in: [...incident.logIds, incident.logId] },
    })
      .sort({ createdAt: -1, _id: -1 })
      .lean();
    if (!latest || !["RESOLVED", "DISMISSED"].includes(latest.status)) continue;
    const dismissed = latest.status === "DISMISSED" && !incident.violationId;
    await Incident.updateOne(
      { _id: incident._id, active: true, revision: incident.revision },
      {
        $set: { active: false, status: dismissed ? "dismissed" : "corrected" },
        $inc: { revision: 1 },
        $push: {
          audit: {
            action: "LEGACY_RESOLUTION_SYNC",
            actor: latest.resolvedBy,
            note: latest.resolutionNote || "Camera alert resolved by Staff",
            at: now,
          },
        },
      },
    );
  }
  // Expiry only asks Staff to recheck; it must never create a financial charge.
  await Incident.updateMany(
    { status: "warned", active: true, "policySnapshot.rule": { $exists: true }, correctionDeadline: { $lte: now } },
    {
      $set: { status: "awaiting_recheck" },
      $inc: { revision: 1 },
      $push: {
        audit: {
          action: "DEADLINE_ELAPSED",
          note: "Staff must recheck before issuing a charge",
          at: now,
        },
      },
    },
  );

  for (let count = 0; count < 25; count++) {
    const leaseId = randomUUID();
    const job = await Outbox.findOneAndUpdate(
      {
        $or: [
          { status: "pending", nextAttemptAt: { $lte: now } },
          { status: "processing", leaseUntil: { $lt: now } },
        ],
      },
      {
        $set: {
          status: "processing",
          leaseId,
          leaseUntil: new Date(Date.now() + 120000),
        },
        $inc: { attempts: 1 },
      },
      { new: true },
    );
    if (!job) break;
    try {
      const kind = job.kind || "VIOLATION_CREATED";
      const referenceId = job.eventKey;
      const notification = await notificationService.createAutoNotification(
        kind,
        referenceId,
        job.userId,
        job.deferredRateBasisPoints ? `${kind}_PERCENTAGE` : kind,
        {
          title: job.title,
          rate: job.deferredRateBasisPoints ? job.deferredRateBasisPoints / 100 : undefined,
          amount: job.deferredRateBasisPoints ? `${job.deferredRateBasisPoints / 100}% - calculated at checkout` : Number(job.amount).toLocaleString("vi-VN"),
          violationId: job.violationId,
          incidentId: job.incidentId,
          deepLink: job.incidentId
            ? `/customer/violations?incidentId=${job.incidentId}`
            : "/customer/violations",
        },
      );
      if (!notification) {
        const existing = await NotificationEventLog.findOne({
          eventType: kind,
          referenceId,
        }).lean();
        // An incomplete provider/persistence claim is uncertain, not permission to duplicate.
        if (!existing?.notificationId)
          throw new Error(
            "Notification persistence uncertain; inspect event log before retrying",
          );
      }
      const io = app?.get?.("io");
      if (notification && io)
        await emitNotification(io, job.userId, notification);
      await Outbox.updateOne(
        { _id: job._id, leaseId },
        {
          $set: { status: "sent", sentAt: new Date(), lastError: null },
          $unset: { leaseUntil: 1, leaseId: 1 },
        },
      );
    } catch (error) {
      await Outbox.updateOne(
        { _id: job._id, leaseId },
        {
          $set: {
            status: "pending",
            nextAttemptAt: new Date(
              Date.now() +
                Math.min(3600000, 30000 * 2 ** Math.min(job.attempts, 6)),
            ),
            lastError: String(error.message || "Delivery failed").slice(0, 500),
          },
          $unset: { leaseUntil: 1, leaseId: 1 },
        },
      );
    }
  }
}

function startViolationIncidentWorker(app) {
  if (interval) return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processViolationWork(app);
    } catch (error) {
      console.error("[ViolationWorker] Failed:", error.message);
    } finally {
      running = false;
    }
  };
  interval = setInterval(tick, 30000);
  interval.unref?.();
  void tick();
}
function stopViolationIncidentWorker() {
  clearInterval(interval);
  interval = null;
}
module.exports = {
  processViolationWork,
  startViolationIncidentWorker,
  stopViolationIncidentWorker,
};
