const express = require("express");
const mongoose = require("mongoose");
const Incident = require("../models/ParkingViolationIncident");
const Log = require("../models/SlotAuditLog");
const Session = require("../models/Session");
const Policy = require("../models/Policy");
const Version = require("../models/PolicyVersion");
const Violation = require("../models/Violation");
const ViolationOutbox = require("../models/ViolationOutbox");
const Refund = require("../models/ViolationRefund");
const Slot = require("../models/Slot");
const notifications = require("../services/violationNotificationService");
const { quoteViolation } = require("../services/violationPolicyEngine");
const { assertIssueReady } = require("../utils/violationIncidentGuards");
const { resolveIncidentSession } = require("../services/violationSessionIdentity");
const { protect, authorize } = require("../middlewares/authMiddleware");
const router = express.Router();
router.use(protect, authorize("staff", "admin", "customer"));
router.use((req, res, next) => {
  req.body ||= {};
  if (Array.isArray(req.body) || typeof req.body !== "object")
    return res
      .status(400)
      .json({ success: false, message: "Expected an object payload" });
  if (
    req.body.note !== undefined &&
    (typeof req.body.note !== "string" || req.body.note.length > 1000)
  )
    return res
      .status(400)
      .json({
        success: false,
        message: "Note must be text of at most 1000 characters",
      });
  if (
    req.body.message !== undefined &&
    (typeof req.body.message !== "string" || req.body.message.length > 2000)
  )
    return res
      .status(400)
      .json({
        success: false,
        message: "Message must be text of at most 2000 characters",
      });
  if (
    req.body.idempotencyKey !== undefined &&
    (typeof req.body.idempotencyKey !== "string" ||
      !req.body.idempotencyKey.trim() ||
      req.body.idempotencyKey.length > 128)
  )
    return res
      .status(400)
      .json({ success: false, message: "Invalid idempotency key" });
  next();
});
const fail = (message, statusCode = 400) =>
  Object.assign(new Error(message), { statusCode });
const staff = authorize("staff", "admin");
const id = (value) => {
  if (!mongoose.isValidObjectId(value)) throw fail("Invalid incident id");
  return value;
};
const audit = (req, action) => ({
  action,
  actor: req.user._id,
  note: String(req.body.note || "").slice(0, 1000),
  at: new Date(),
});
const wrap = (fn) => async (req, res, next) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (e) {
    next(e);
  }
};
async function load(req) {
  const incident = await Incident.findById(id(req.params.id));
  if (!incident) throw fail("Incident not found", 404);
  if (
    req.user.role === "customer" &&
    String(incident.userId) !== String(req.user._id)
  )
    throw fail("Forbidden", 403);
  return incident;
}
async function pinWarningPolicy(item) {
  if (item.policySnapshot || item.verifiedAt || item.policyEvaluatedAt || item.warnedAt
    || item.audit?.some(entry => ['notify', 'direct_contact'].includes(entry.action))) return;
  const policy = await Policy.findOne({ category: "parking_violation", status: "published", deletedAt: null });
  if (!policy) return;
  const version = await Version.findOne({ policyId: policy._id, status: "published",
    $or: [{ effectiveDate: { $lte: new Date() } }, { effectiveDate: null }] }).sort({ versionNumber: -1 });
  if (!version?.violationRule?.types?.some(type => type.code === item.type)) return;
  item.policySnapshot = { policyId: policy._id, versionId: version._id, versionNumber: version.versionNumber,
    title: version.title, requiresAcceptance: policy.requiresAcceptance === true, rule: version.violationRule };
}
async function view(incident, role) {
  const data = incident.toObject();
  data.warningOnly = !incident.policySnapshot?.rule;
  data.warnedAt = incident.warnedAt || incident.audit?.find(entry => ['notify', 'direct_contact'].includes(entry.action))?.at;
  if (data.warningOnly) delete data.correctionDeadline;
  data.violation = incident.violationId
    ? await Violation.findById(incident.violationId).lean()
    : null;
  data.fineAmount = data.violation?.fineAmount || 0;
  data.financialStatus = data.violation?.status || "NONE";
  data.paymentDueAt = data.violation?.paymentDueAt;
  data.refund = incident.violationId
    ? await Refund.findOne({ violationId: incident.violationId })
        .select("amount reason createdAt")
        .lean()
    : null;
  data.allowedActions = [];
  if (role !== "customer" && incident.active) {
    if (incident.status === "detected") data.allowedActions.push("verify");
    if (["detected", "verified", "warned", "awaiting_recheck"].includes(incident.status))
      data.allowedActions.push("notify", "contact");
    if (
      incident.policySnapshot?.rule && incident.correctionDeadline &&
      incident.correctionDeadline <= new Date()
    )
      data.allowedActions.push("recheck");
    if (incident.policySnapshot && !incident.violationId && incident.stillViolating
      && incident.correctionDeadline && incident.correctionDeadline <= new Date()
      && incident.recheckedAt && incident.recheckedAt >= incident.correctionDeadline) {
      data.allowedActions.push("quote", "issue");
    }
    data.allowedActions.push("correct");
    if (!incident.violationId) data.allowedActions.push("dismiss");
  }
  data.paymentInProgress = Boolean(data.violation?.checkoutReservation);
  if (incident.violationId && role === "customer" && !data.paymentInProgress) {
    if (
      data.financialStatus !== "CANCELLED" &&
      !data.refund &&
      incident.dispute?.status !== "open"
    )
      data.allowedActions.push("disputes", "dispute");
    if (
      data.financialStatus === "PENDING" &&
      incident.dispute?.status !== "open"
    )
      data.allowedActions.push("pay");
  }
  if (incident.violationId && role === "admin" && !data.paymentInProgress)
    data.allowedActions.push("exception");
  data.refundRequiresReconciliation = data.financialStatus === "PAID" && !data.refund && !data.violation?.walletTransactionId;
  if (role === "admin" && data.financialStatus === "PAID" && !data.refund && !data.refundRequiresReconciliation)
    data.allowedActions.push("refund");
  if (role === "customer") {
    delete data.audit;
    delete data.episodeKey;
    delete data.issueKey;
  }
  return data;
}
async function quote(incident, transaction = null) {
  if (!incident.policySnapshot?.rule)
    throw fail("No applicable published violation policy; warning only", 409);
  const rule = incident.policySnapshot.rule;
  const since = new Date(
    incident.verifiedAt.getTime() - rule.repeatLookbackDays * 86400000,
  );
  const countQuery = Incident.countDocuments({
    normalizedPlate: incident.normalizedPlate,
    _id: { $ne: incident._id },
    verifiedAt: { $gte: since, $lt: incident.verifiedAt },
    $or: [
      { correctionDeadline: { $type: "date" } },
      { violationId: { $type: "objectId" } },
    ],
    status: { $ne: "dismissed" },
    "dispute.status": { $ne: "cancelled" },
  });
  if (transaction) countQuery.session(transaction);
  const count = await countQuery;
  return {
    ...quoteViolation(rule, incident.type, count),
    fineAmount: quoteViolation(rule, incident.type, count).amount,
    revision: String(incident.revision) + ":" + count,
  };
}
async function freshObservation(item, transaction = null) {
  let query = require("../models/Slot").findOne({
    floorID: item.floorId,
    slotNumber: item.actualSlot,
  });
  if (transaction) query.session(transaction);
  const slot = await query;
  const observation = slot?.aiObservation;
  const maxAge = item.policySnapshot
    ? quoteViolation(item.policySnapshot.rule, item.type, 0)
        .evidenceMaxAgeMinutes
    : 5;
  if (
    !observation?.occupied ||
    !observation.isViolation ||
    String(observation.detectedPlate || "")
      .replace(/[^A-Z0-9]/gi, "")
      .toUpperCase() !== item.normalizedPlate
  )
    throw fail(
      "Vehicle moved or camera observation changed; refresh incident",
      409,
    );
  if (
    !observation.lastScannedAt ||
    Date.now() - new Date(observation.lastScannedAt) > maxAge * 60000
  )
    throw fail(
      "Camera observation is stale; scan again before confirming",
      409,
    );
  return observation;
}
router.get(
  "/",
  wrap(async (req) => {
    const scope = req.user.role === "customer" ? { userId: req.user._id } : {};
    const filter = { ...scope };
    if (req.query.exceptions === "true" && req.user.role === "admin")
      filter["dispute.status"] = "open";
    if (req.query.search) {
      const plate = String(req.query.search).slice(0, 40).toUpperCase().replace(/[^A-Z0-9]/g, '');
      filter.normalizedPlate = plate ? { $regex: plate } : '__NO_MATCH__';
    }
    if (req.query.status && req.query.status !== 'all') {
      if (req.query.status === 'active') filter.active = true;
      else if (['detected', 'verified', 'warned', 'awaiting_recheck', 'corrected', 'dismissed'].includes(req.query.status)) filter.status = req.query.status;
      else throw fail('Invalid incident status', 400);
    }
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 20),
    );
    const items = await Incident.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);
    const records = await Promise.all(items.map((item) => view(item, req.user.role)));
    if (req.query.includeMeta !== 'true') return records;
    const [total, summaries] = await Promise.all([
      Incident.countDocuments(filter),
      Incident.aggregate([
        { $match: scope },
        { $lookup: { from: Violation.collection.name, localField: 'violationId', foreignField: '_id', as: 'charge' } },
        { $unwind: { path: '$charge', preserveNullAndEmptyArrays: true } },
        { $group: { _id: null, total: { $sum: 1 }, active: { $sum: { $cond: ['$active', 1, 0] } },
          review: { $sum: { $cond: [{ $eq: ['$dispute.status', 'open'] }, 1, 0] } },
          pendingAmount: { $sum: { $cond: [{ $eq: ['$charge.status', 'PENDING'] }, '$charge.fineAmount', 0] } } } },
      ]),
    ]);
    const summary = summaries[0] || { total: 0, active: 0, review: 0, pendingAmount: 0 };
    delete summary._id;
    return { items: records, page, limit, total, pages: Math.max(1, Math.ceil(total / limit)), summary };
  }),
);
router.post(
  "/from-log",
  staff,
  wrap(async (req) =>
    view(
      await require("../services/violationIncidentIngestion").ingestViolationLog(
        req.body.logId,
      ),
      req.user.role,
    ),
  ),
);
router.get(
  "/:id",
  wrap(async (req) => view(await load(req), req.user.role)),
);
router.post(
  "/:id/verify",
  staff,
  wrap(async (req) => {
    const item = await load(req);
    if (item.status !== "detected") return view(item, req.user.role);
    if (
      ![
        "WRONG_SLOT",
        "RESTRICTED_SLOT",
        "DOUBLE_PARKING",
        "BLOCKED_ACCESS",
      ].includes(req.body.type)
    )
      throw fail("Invalid violation type");
    const now = new Date();
    await freshObservation(item);
    const policy = await Policy.findOne({
      category: "parking_violation",
      status: "published",
      deletedAt: null,
    });
    const version = policy
      ? await Version.findOne({
          policyId: policy._id,
          status: "published",
          $or: [{ effectiveDate: { $lte: now } }, { effectiveDate: null }],
        }).sort({ versionNumber: -1 })
      : null;
    if (!item.evidenceImages.length)
      throw fail("Evidence is required to verify an incident", 409);
    if (
      version?.violationRule &&
      (!version.effectiveDate || version.effectiveDate <= now)
    ) {
      const applicable = quoteViolation(
        version.violationRule,
        req.body.type,
        0,
      );
      const source = await Log.findById(item.logId).select("createdAt");
      if (
        !source ||
        now - source.createdAt < applicable.gracePeriodMinutes * 60000
      )
        throw fail("Observation grace period has not elapsed", 409);
    }
    item.type = req.body.type;
    item.status = "verified";
    item.verifiedAt = now;
    item.verifiedBy = req.user._id;
    if (
      version?.violationRule &&
      (!version.effectiveDate || version.effectiveDate <= now)
    )
      item.policySnapshot = {
        policyId: policy._id,
        versionId: version._id,
        versionNumber: version.versionNumber,
        title: version.title,
        requiresAcceptance: policy.requiresAcceptance === true,
        rule: version.violationRule,
      };
    item.audit.push(audit(req, "verify"));
    item.revision++;
    await item.save();
    return view(item, req.user.role);
  }),
);
router.post(
  "/:id/notify",
  staff,
  wrap(async (req) => {
    const item = await load(req);
    if (!item.active || !["detected", "verified", "warned", "awaiting_recheck"].includes(item.status))
      throw fail("This incident is no longer awaiting driver notification", 409);
    await pinWarningPolicy(item);
    const currentLog = await Log.findOne({
      _id: { $in: [...item.logIds, item.logId] },
      slotCode: item.actualSlot,
    }).sort({ createdAt: -1, _id: -1 }).select("_id");
    const delivery = await notifications.notify(currentLog?._id || item.logId, {
      channels: req.body.channels,
      message: req.body.message?.trim() || undefined,
      idempotencyKey: req.body.idempotencyKey,
      incidentId: String(item._id),
      staffId: req.user._id,
      staffName: req.user.username,
      io: req.app.get("io"),
      correctionWindowMinutes: item.policySnapshot?.rule
        ? quoteViolation(item.policySnapshot.rule, item.type, 0).correctionWindowMinutes : null,
    });
    const sent = Object.values(delivery.channels || {}).some(
      (c) => c.status === "sent",
    );
    if (sent && !item.warnedAt) {
      const notifiedAt = delivery.notifiedAt
        ? new Date(delivery.notifiedAt).getTime()
        : Date.now();
      item.warnedAt = new Date(notifiedAt);
      item.policyEvaluatedAt = new Date();
      if (item.policySnapshot?.rule && !item.correctionDeadline) {
        item.correctionDeadline = new Date(notifiedAt + quoteViolation(item.policySnapshot.rule, item.type, 0).correctionWindowMinutes * 60000);
      } else if (!item.policySnapshot?.rule) item.correctionDeadline = undefined;
      item.status = "warned";
      item.audit.push(audit(req, "notify"));
      item.revision++;
      await item.save();
    }
    return { ...(await view(item, req.user.role)), delivery };
  }),
);
router.post(
  "/:id/contact",
  staff,
  wrap(async (req) => {
    const item = await load(req);
    if (
      !item.active ||
      !["detected", "verified", "warned", "awaiting_recheck"].includes(item.status)
    )
      throw fail("Verify the incident first", 409);
    if (
      typeof req.body.note !== "string" ||
      req.body.note.trim().length < 5 ||
      req.body.note.length > 1000
    )
      throw fail("Record how and when you contacted the driver", 400);
    if (!item.warnedAt) {
      await pinWarningPolicy(item);
      item.warnedAt = new Date();
      item.policyEvaluatedAt = new Date();
      if (item.policySnapshot?.rule && !item.correctionDeadline) item.correctionDeadline = new Date(Date.now() + quoteViolation(item.policySnapshot.rule, item.type, 0).correctionWindowMinutes * 60000);
      else if (!item.policySnapshot?.rule) item.correctionDeadline = undefined;
      item.status = "warned";
      item.revision++;
      item.audit.push(audit(req, "direct_contact"));
      await item.save();
    }
    return view(item, req.user.role);
  }),
);
router.post(
  "/:id/recheck",
  staff,
  wrap(async (req) => {
    const item = await load(req);
    if (!item.active || item.violationId)
      throw fail("Incident is no longer awaiting a citation", 409);
    if (!item.policySnapshot?.rule) throw fail("No published policy applied to this warning; reminder only", 409);
    if (typeof req.body.stillViolating !== "boolean")
      throw fail("stillViolating must be a boolean");
    if (!item.correctionDeadline || item.correctionDeadline > new Date())
      throw fail("Correction deadline has not elapsed", 409);
    if (req.body.stillViolating) {
      if (!item.verifiedAt && item.policySnapshot) {
        const rule = quoteViolation(item.policySnapshot.rule, item.type, 0);
        const source = await Log.findById(item.logId).select("createdAt");
        if (!source || Date.now() - source.createdAt < rule.gracePeriodMinutes * 60000)
          throw fail("Observation grace period has not elapsed", 409);
      }
      const observation = await freshObservation(item);
      const images = [
        observation.evidenceSnapshot,
        observation.fullSnapshot,
      ].filter(Boolean);
      if (!images.length) throw fail("Fresh photo evidence required");
      item.evidenceImages = images;
      await resolveIncidentSession(item);
      if (!item.verifiedAt) { item.verifiedAt = new Date(); item.verifiedBy = req.user._id; }
    }
    item.recheckedAt = new Date();
    item.stillViolating = req.body.stillViolating;
    item.status = req.body.stillViolating ? "awaiting_recheck" : "corrected";
    item.active = req.body.stillViolating;
    item.audit.push(audit(req, "recheck"));
    item.revision++;
    await item.save();
    if (!req.body.stillViolating)
      await Log.updateMany(
        { _id: { $in: [...item.logIds, item.logId] }, status: "PENDING" },
        {
          $set: {
            status: "RESOLVED",
            resolutionAction: "SELF_CORRECTED",
            resolutionNote: String(
              req.body.note ||
                "Staff verified the vehicle corrected its parking",
            ),
            resolvedBy: req.user._id,
            resolverName: req.user.username,
            resolvedAt: new Date(),
          },
        },
      );
    return view(item, req.user.role);
  }),
);
router.post(
  "/:id/quote",
  staff,
  wrap(async (req) => {
    const item = await load(req);
    if (!item.active || !item.correctionDeadline || item.correctionDeadline > new Date()
      || !item.recheckedAt || item.recheckedAt < item.correctionDeadline || !item.stillViolating || item.violationId) {
      throw fail("Notify the driver, wait for the correction deadline and recheck before calculating a charge", 409);
    }
    return quote(item);
  }),
);
router.post(
  "/:id/issue",
  staff,
  wrap(async (req) => {
    const transaction = await mongoose.startSession();
    try {
      let result;
      await transaction.withTransaction(async () => {
        const item = await Incident.findById(id(req.params.id)).session(
          transaction,
        );
        if (!item) throw fail("Incident not found", 404);
        if (item.violationId) {
          if (item.issueKey !== req.body.idempotencyKey)
            throw fail("Incident already charged", 409);
          result = await Violation.findById(item.violationId).session(
            transaction,
          );
          return;
        }
        if (
          !req.body.idempotencyKey ||
          typeof req.body.idempotencyKey !== "string"
        )
          throw fail("Idempotency key required");
        if (
          !item.active ||
          !item.stillViolating ||
          !item.recheckedAt ||
          !item.correctionDeadline ||
          item.correctionDeadline > new Date()
        )
          throw fail("Recheck after correction deadline is required", 409);
        const identity = await resolveIncidentSession(item, transaction);
        const guestCharge = !identity.userId;
        if (!item.evidenceImages.length) throw fail("Photo evidence of this parking violation is required");
        await require("../models/ViolationEnforcementLock").updateOne(
          { _id: item.normalizedPlate },
          { $inc: { revision: 1 } },
          { upsert: true, session: transaction },
        );
        const q = await quote(item, transaction);
        if (q.revision !== req.body.revision)
          throw fail("Quote changed; request a new quote", 409);
        assertIssueReady(item, q, item.revision);
        if (
          Date.now() - item.recheckedAt.getTime() >
          q.evidenceMaxAgeMinutes * 60000
        )
          throw fail("Recheck is stale", 409);
        if (q.amount < 10000)
          throw fail(
            "Warning-only policy does not create a monetary charge",
            409,
          );
        await freshObservation(item, transaction);
        const session = await Session.findOneAndUpdate(
          {
            _id: item.sessionId,
            userId: identity.parkingSession.userId || null,
            bookingId: identity.parkingSession.bookingId || null,
            checkInTime: identity.parkingSession.checkInTime,
            status: "active",
            checkOutTime: null,
            licensePlate: notifications.plateRegex(item.normalizedPlate),
          },
          { $inc: { violationEnforcementRevision: 1 } },
          { session: transaction, new: true },
        );
        if (!session) throw fail("Parking session is no longer active", 409);
        if (await require("../models/CheckoutAttempt").exists({ sessionId: item.sessionId, status: { $in: ["pending", "paid"] } }).session(transaction)
          || await require("../models/PaymentIntent").exists({ sessionId: item.sessionId, purpose: "KIOSK_CHECKOUT", status: { $in: ["CREATED", "PENDING", "PAID"] } }).session(transaction)) {
          throw fail("A checkout payment is already in progress. Resolve that payment before issuing another charge", 409);
        }
        if (item.policySnapshot.requiresAcceptance) {
          if (guestCharge) throw fail("Guest policy acceptance proof is required before issuing this charge", 409);
          const acceptance = await require("../models/PolicyAcceptance")
            .findOne({
              userId: item.userId,
              policyVersionId: item.policySnapshot.versionId,
              acceptedAt: { $lte: item.verifiedAt },
            })
            .session(transaction);
          if (!acceptance)
            throw fail(
              "The driver had not accepted this policy version before the incident was verified",
              409,
            );
        }
        const [charge] = await Violation.create(
          [
            {
              userId: item.userId,
              vehicleId: item.vehicleId,
              guestCharge,
              identityBasis: "PARKING_SESSION",
              licensePlate: item.normalizedPlate,
              sessionSnapshot: identity.snapshot,
              bookingId: identity.bookingId,
              title: item.type,
              description: "Policy-based parking violation",
              fineAmount: q.amount,
              createdBy: req.user._id,
              parkingSessionId: item.sessionId,
              evidenceImages: item.evidenceImages,
              incidentId: item._id,
              policySnapshot: item.policySnapshot,
              paymentDueAt: new Date(
                Date.now() + q.paymentWindowHours * 3600000,
              ),
            },
          ],
          { session: transaction },
        );
        if (charge.userId) await ViolationOutbox.create(
          [
            {
              eventKey: "violation:" + charge._id + ":created",
              violationId: charge._id,
              incidentId: item._id,
              userId: charge.userId,
              title: charge.title,
              amount: charge.fineAmount,
            },
          ],
          { session: transaction },
        );
        item.violationId = charge._id;
        item.issueKey = req.body.idempotencyKey;
        item.audit.push(audit(req, "issue"));
        item.revision++;
        await item.save({ session: transaction });
        result = charge;
      });
      return view(
        await Incident.findOne({ violationId: result._id }),
        req.user.role,
      );
    } finally {
      await transaction.endSession();
    }
  }),
);
for (const action of ["correct", "dismiss"])
  router.post(
    `/:id/${action}`,
    staff,
    wrap(async (req) => {
      const item = await load(req);
      if (!req.body.note?.trim()) throw fail("Reason required");
      if (action === "dismiss" && item.violationId)
        throw fail(
          "Use the administrator exception workflow for an issued charge",
          409,
        );
      item.status = action === "correct" ? "corrected" : "dismissed";
      item.active = false;
      item.audit.push(audit(req, action));
      item.revision++;
      await item.save();
      await Log.updateMany(
        { _id: { $in: [...item.logIds, item.logId] }, status: "PENDING" },
        {
          $set: {
            status: action === "dismiss" ? "DISMISSED" : "RESOLVED",
            resolutionAction:
              action === "dismiss" ? "MANUAL_RESOLVE" : "SELF_CORRECTED",
            resolutionNote: req.body.note,
            resolvedBy: req.user._id,
            resolverName: req.user.username,
            resolvedAt: new Date(),
          },
        },
      );
      return view(item, req.user.role);
    }),
  );
router.post(
  "/:id/disputes",
  authorize("customer"),
  wrap(async (req) => {
    if (
      typeof req.body.message !== "string" ||
      !req.body.message.trim() ||
      req.body.message.length > 2000
    )
      throw fail("Explanation must contain 1–2000 characters");
    const tx = await mongoose.startSession();
    try {
      await tx.withTransaction(async () => {
        const item = await Incident.findOne({
          _id: id(req.params.id),
          userId: req.user._id,
        }).session(tx);
        if (!item) throw fail("Incident not found", 404);
        if (!item.violationId) throw fail("No charge to dispute");
        if (item.dispute?.status === "open") return;
        const charge = await Violation.findById(item.violationId).session(tx);
        if (charge?.checkoutReservation) throw fail("Checkout payment is in progress; reconcile it first", 409);
        if (!charge || charge.status === "CANCELLED")
          throw fail("Charge is cancelled");
        if (await Refund.findOne({ violationId: charge._id }).session(tx))
          throw fail("Charge has been refunded", 409);
        if (
          item.dispute?.status === "upheld" ||
          item.dispute?.status === "cancelled"
        )
          throw fail("This explanation has already been decided", 409);
        item.dispute = {
          message: req.body.message.trim(),
          status: "open",
          openedAt: new Date(),
          remainingPaymentMs: Math.max(
            0,
            new Date(
              charge.paymentDueAt ||
                new Date(charge.createdAt.getTime() + 72 * 3600000),
            ).getTime() - Date.now(),
          ),
        };
        charge.paymentPausedAt = new Date();
        await charge.save({ session: tx });
        item.revision++;
        item.audit.push(audit(req, "dispute"));
        await item.save({ session: tx });
        await ViolationOutbox.create(
          [
            {
              eventKey: `incident:${item._id}:dispute`,
              incidentId: item._id,
              violationId: item.violationId,
              userId: item.userId,
              kind: "VIOLATION_UPDATED",
              title:
                "Your explanation has been received. Payment reminders are paused while it is reviewed.",
              amount: charge.fineAmount,
            },
          ],
          { session: tx },
        );
      });
      return view(await load(req), req.user.role);
    } finally {
      await tx.endSession();
    }
  }),
);
router.post(
  "/:id/exception",
  authorize("admin"),
  wrap(async (req) => {
    if (
      !["uphold", "cancel", "refund"].includes(req.body.decision) ||
      typeof req.body.note !== "string" ||
      !req.body.note.trim() ||
      req.body.note.length > 1000
    )
      throw fail("Decision and reason required");
    if (req.body.decision === "refund") {
      await require("../services/violationRefundService").refundIncident(
        id(req.params.id),
        req.user,
        req.body.note,
      );
      return view(await load(req), req.user.role);
    }
    const tx = await mongoose.startSession();
    try {
      await tx.withTransaction(async () => {
        const item = await Incident.findById(id(req.params.id)).session(tx);
        if (!item?.violationId) throw fail("No issued charge", 404);
        const charge = await Violation.findById(item.violationId).session(tx);
        if (!charge) throw fail("Charge not found", 404);
        if (charge.checkoutReservation) throw fail("Checkout payment is in progress; reconcile it first", 409);
        if (await Refund.findOne({ violationId: charge._id }).session(tx))
          throw fail("Charge already refunded", 409);
        if (req.body.decision === "cancel") {
          if (charge.status === "CANCELLED") return;
          if (charge.status !== "PENDING")
            throw fail("Paid charges require an audited refund", 409);
          charge.status = "CANCELLED";
        } else {
          if (item.dispute?.status !== "open")
            throw fail("No open dispute to uphold", 409);
          if (charge.status === "CANCELLED")
            throw fail("Charge was cancelled", 409);
          if (charge.status === "PENDING")
            charge.paymentDueAt = new Date(
              Date.now() + Math.max(0, item.dispute.remainingPaymentMs || 0),
            );
        }
        charge.paymentPausedAt = undefined;
        await charge.save({ session: tx });
        item.dispute = {
          message: item.dispute?.message || req.body.note,
          status: req.body.decision === "cancel" ? "cancelled" : "upheld",
          openedAt: item.dispute?.openedAt,
          resolvedAt: new Date(),
          note: req.body.note.trim(),
        };
        item.audit.push(audit(req, "exception:" + req.body.decision));
        item.revision++;
        await item.save({ session: tx });
        await ViolationOutbox.create(
          [
            {
              eventKey: `incident:${item._id}:exception:${req.body.decision}`,
              incidentId: item._id,
              violationId: item.violationId,
              userId: item.userId,
              kind: "VIOLATION_UPDATED",
              title: `Review result: ${req.body.decision === "cancel" ? "charge cancelled" : "charge upheld"}. ${req.body.note.trim()}`,
              amount: charge.fineAmount,
            },
          ],
          { session: tx },
        );
      });
      return view(await load(req), req.user.role);
    } finally {
      await tx.endSession();
    }
  }),
);
module.exports = router;
