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
  let incident = await Incident.findById(id(req.params.id));
  if (!incident) throw fail("Incident not found", 404);
  if (
    req.user.role === "customer" &&
    String(incident.userId) !== String(req.user._id)
  )
    throw fail("Forbidden", 403);
  incident = await require('../services/violationResolutionSync').synchronizeIncidentResolution(incident);
  return incident;
}
// Timing is shared by both vehicle groups; this helper never assesses money.
const timingQuote = (rule, type) => quoteViolation(rule, type, 0, 0, { vehicleGroup: 'STANDARD' });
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
async function view(incident, role, staffId = null) {
  incident = await require('../services/violationResolutionSync').synchronizeIncidentResolution(incident);
  const data = incident.toObject();
  data.serverNow = new Date().toISOString();
  data.warningOnly = !incident.policySnapshot?.rule;
  data.warnedAt = incident.warnedAt || incident.audit?.find(entry => ['notify', 'direct_contact'].includes(entry.action))?.at;
  if (data.warningOnly) delete data.correctionDeadline;
  data.violation = incident.violationId
    ? await Violation.findById(incident.violationId).lean()
    : null;
  data.fineAmount = data.violation?.assessmentStatus === 'pending_checkout' ? null : (data.violation?.fineAmount || 0);
  data.assessmentStatus = data.violation?.assessmentStatus;
  data.chargeType = data.violation?.chargeType;
  data.rateBasisPoints = data.violation?.rateBasisPoints;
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
      !incident.violationId && incident.policySnapshot?.rule && incident.correctionDeadline &&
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
  if (role !== 'customer' && incident.active && incident.sessionId) {
    data.checkoutPayment = await require('../services/violationCheckoutState').violationCheckoutState(incident.sessionId, staffId);
    data.paymentInProgress ||= Boolean(data.checkoutPayment);
    if (data.checkoutPayment) {
      data.allowedActions = data.allowedActions.filter(action => !['recheck', 'quote', 'issue', 'escalate'].includes(action));
    }
  }
  if (incident.active && incident.policySnapshot?.rule) {
    try {
      const rule = incident.policySnapshot.rule;
      const elapsed = incident.correctionDeadline ? Math.max(0, (Date.now() - new Date(incident.correctionDeadline)) / 60000) : 0;
      let context = incident.chargeContext;
      if (rule.schemaVersion === 2 && !context && incident.sessionId) {
        context = require('../services/violationChargeContextService').classifySession(await Session.findById(incident.sessionId).lean());
      }
      const preview = incident.verifiedAt && incident.correctionDeadline && rule.types.find(type => type.code === incident.type)?.tierMode !== 'elapsed_time'
        ? await quote(incident) : quoteViolation(rule, incident.type, 0, elapsed, context);
      data.applicableCharge = { warningOnly: preview.warningOnly, amount: preview.amount, rateBasisPoints: preview.rateBasisPoints,
        percentageBase: preview.percentageBase, tierIndex: preview.tierIndex, previewOnly: true };
    } catch (error) {
      if (error.code !== 'VIOLATION_PACKAGE_CONTEXT_REQUIRED') throw error;
      data.chargeReviewRequired = true;
    }
  }
  if (incident.policySnapshot?.rule?.types?.find(type => type.code === incident.type)?.tierMode === 'elapsed_time' && incident.correctionDeadline) {
    const tiers = incident.policySnapshot.rule.types.find(type => type.code === incident.type).tiers;
    const elapsed = Math.max(0, (new Date(incident.recheckedAt || incident.correctionDeadline) - new Date(incident.correctionDeadline)) / 60000);
    const confirmedIndex = data.violation?.tierIndex ?? incident.tierIndex ?? Math.max(0, tiers.findLastIndex(tier => tier.afterMinutes <= elapsed));
    const next = tiers[confirmedIndex + 1];
    const nextTierAt = next ? new Date(+new Date(incident.correctionDeadline) + next.afterMinutes * 60000) : null;
    const eligible = Boolean(role !== 'customer' && incident.active && data.violation?.status === 'PENDING' && !data.paymentInProgress && incident.dispute?.status !== 'open');
    data.escalation = { tierIndex: confirmedIndex, afterMinutes: data.violation?.tierAfterMinutes ?? incident.tierAfterMinutes,
      nextAfterMinutes: next?.afterMinutes ?? null, nextTierAt, canEscalate: Boolean(eligible && nextTierAt && nextTierAt <= new Date() && incident.stillViolating && incident.recheckedAt && new Date(incident.recheckedAt) >= nextTierAt) };
    if (eligible && nextTierAt && nextTierAt <= new Date()) {
      if (!data.allowedActions.includes('recheck')) data.allowedActions.push('recheck');
      if (data.escalation.canEscalate) data.allowedActions.push('quote', 'escalate');
    }
  }
  if (incident.violationId && role === "customer" && !data.paymentInProgress) {
    if (
      data.financialStatus !== "CANCELLED" &&
      !data.refund &&
      incident.dispute?.status !== "open"
    )
      data.allowedActions.push("disputes", "dispute");
    if (
      data.violation?.tierMode !== "elapsed_time" && data.violation?.chargeContext?.vehicleGroup !== 'PACKAGE' && data.financialStatus === "PENDING" && data.assessmentStatus !== "pending_checkout" &&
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
    delete data.confirmationKeys;
  }
  return data;
}
async function quote(incident, transaction = null) {
  if (incident.policySnapshot?.rule?.schemaVersion === 2) await resolveIncidentSession(incident, transaction);
  if (!incident.policySnapshot?.rule)
    throw fail("No applicable published violation policy; warning only", 409);
  const rule = incident.policySnapshot.rule;
  if (rule.types.find(type => type.code === incident.type)?.tierMode === 'elapsed_time') {
    const elapsed = Math.max(0, (new Date(incident.recheckedAt || incident.correctionDeadline) - new Date(incident.correctionDeadline)) / 60000);
    const timed = quoteViolation(rule, incident.type, 0, elapsed, incident.chargeContext);
    return { ...timed, fineAmount: timed.amount, revision: String(incident.revision) + ':tier:' + timed.tierIndex };
  }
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
    ...quoteViolation(rule, incident.type, count, Math.max(0, (new Date(incident.recheckedAt || incident.correctionDeadline) - new Date(incident.correctionDeadline)) / 60000), incident.chargeContext),
    fineAmount: quoteViolation(rule, incident.type, count, Math.max(0, (new Date(incident.recheckedAt || incident.correctionDeadline) - new Date(incident.correctionDeadline)) / 60000), incident.chargeContext).amount,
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
    ? timingQuote(item.policySnapshot.rule, item.type)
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
    const records = await Promise.all(items.map((item) => view(item, req.user.role, req.user._id)));
    if (req.query.includeMeta !== 'true') return records;
    const [total, summaries] = await Promise.all([
      Incident.countDocuments(filter),
      Incident.aggregate([
        { $match: scope },
        { $lookup: { from: Violation.collection.name, localField: 'violationId', foreignField: '_id', as: 'charge' } },
        { $unwind: { path: '$charge', preserveNullAndEmptyArrays: true } },
        { $group: { _id: null, total: { $sum: 1 }, active: { $sum: { $cond: ['$active', 1, 0] } },
          review: { $sum: { $cond: [{ $eq: ['$dispute.status', 'open'] }, 1, 0] } },
          pendingCalculationCount: { $sum: { $cond: [{ $and: [{ $eq: ['$charge.status', 'PENDING'] }, { $eq: ['$charge.assessmentStatus', 'pending_checkout'] }] }, 1, 0] } },
          pendingAmount: { $sum: { $cond: [{ $eq: ['$charge.status', 'PENDING'] }, '$charge.fineAmount', 0] } } } },
      ]),
    ]);
    const summary = summaries[0] || { total: 0, active: 0, review: 0, pendingAmount: 0, pendingCalculationCount: 0 };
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
  wrap(async (req) => view(await load(req), req.user.role, req.user._id)),
);
router.post('/:id/reconcile-checkout', staff, wrap(async req => {
  const item = await load(req);
  if (!item.active) throw fail('This case is already closed.', 409);
  const identity = await resolveIncidentSession(item);
  const payment = await require('../services/violationCheckoutState').violationCheckoutState(identity.parkingSession._id, req.user._id);
  if (!payment) return view(item, req.user.role, req.user._id);
  if (req.body.noCashReceived === true && req.body.cashPreparationId) {
    if (!payment.receipts.some(row => row.id === String(req.body.cashPreparationId) && row.canCancelCash))
      throw fail('The cash receipt has received money or belongs to another staff member. Reconcile it before proceeding.', 409);
    await require('../services/checkoutCashSwitchService').cancelPreparedCash(identity.parkingSession._id, req.user._id,
      { ...req.body, note: 'Staff confirmed no cash received; invoice refresh before violation assessment.' });
  } else {
    if (req.body.confirmCloseUnpaidQr !== true || !payment.canCloseUnpaidQr)
      throw fail('A received or cash payment needs its original checkout receipt. Do not collect or cancel it again.', 409);
    // Existing provider integration verifies amountPaid === 0 and confirms a
    // terminal bank state before it releases any receipt or charge reservation.
    await require('../services/checkoutCashSwitchService').prepareCashCheckout(identity.parkingSession._id, req.user._id);
  }
  await Incident.updateOne({ _id: item._id }, { $inc: { revision: 1 }, $push: { audit: audit(req, 'CHECKOUT_RECEIPT_RECONCILED') } });
  return view(await Incident.findById(item._id), req.user.role, req.user._id);
}));
router.post(
  "/:id/verify",
  staff,
  wrap(async (req) => {
    const item = await load(req);
    if (item.status !== "detected") return view(item, req.user.role, req.user._id);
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
    const version = item.policySnapshot ? { ...item.policySnapshot, _id: item.policySnapshot.versionId,
      violationRule: item.policySnapshot.rule } : policy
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
      const applicable = timingQuote(version.violationRule, req.body.type);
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
      !item.policySnapshot && version?.violationRule &&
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
    if (item.policySnapshot?.rule?.schemaVersion === 2) await resolveIncidentSession(item);
    item.audit.push(audit(req, "verify"));
    item.revision++;
    await item.save();
    return view(item, req.user.role, req.user._id);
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
        ? timingQuote(item.policySnapshot.rule, item.type).correctionWindowMinutes : null,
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
        item.correctionDeadline = new Date(notifiedAt + timingQuote(item.policySnapshot.rule, item.type).correctionWindowMinutes * 60000);
      } else if (!item.policySnapshot?.rule) item.correctionDeadline = undefined;
      item.status = "warned";
      item.audit.push(audit(req, "notify"));
      item.revision++;
      await item.save();
    }
    return { ...(await view(item, req.user.role, req.user._id)), delivery };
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
      if (item.policySnapshot?.rule && !item.correctionDeadline) item.correctionDeadline = new Date(Date.now() + timingQuote(item.policySnapshot.rule, item.type).correctionWindowMinutes * 60000);
      else if (!item.policySnapshot?.rule) item.correctionDeadline = undefined;
      item.status = "warned";
      item.revision++;
      item.audit.push(audit(req, "direct_contact"));
      await item.save();
    }
    return view(item, req.user.role, req.user._id);
  }),
);
router.post('/:id/confirm-continued', staff, wrap(async req => {
  if (!req.body.idempotencyKey) throw fail('Idempotency key required');
  const tx = await mongoose.startSession();
  try {
    await tx.withTransaction(async () => {
      let item = await Incident.findById(id(req.params.id)).session(tx);
      if (!item) throw fail('Incident not found', 404);
      if (item.confirmationKeys?.includes(req.body.idempotencyKey)) return;
      item = await require('../services/violationResolutionSync').synchronizeIncidentResolution(item, tx);
      if (!item.active) throw fail('This violation has been resolved. Refresh the record; no new charge can be recorded.', 409);
      if (!item.active || item.dispute?.status === 'open' || !item.policySnapshot?.rule || !item.correctionDeadline || item.correctionDeadline > new Date())
        throw fail('Wait for the correction deadline before confirming', 409);
      const source = await Log.findById(item.logId).session(tx);
      const applicable = timingQuote(item.policySnapshot.rule, item.type);
      if (!item.verifiedAt && (!source || Date.now() - source.createdAt < applicable.gracePeriodMinutes * 60000))
        throw fail('Observation grace period has not elapsed', 409);
      const observation = await freshObservation(item, tx);
      const images = [observation.evidenceSnapshot, observation.fullSnapshot].filter(Boolean);
      if (!images.length) throw fail('Fresh photo evidence required', 409);
      await resolveIncidentSession(item, tx);
      const active = await Session.findOneAndUpdate({ _id: item.sessionId, status: 'active', checkOutTime: null },
        { $inc: { violationEnforcementRevision: 1 } }, { session: tx, new: true });
      if (!active) throw fail('Parking session is no longer active', 409);
      if (await require('../models/CheckoutAttempt').exists({ sessionId: item.sessionId, status: { $in: ['pending', 'paid'] } }).session(tx)
        || await require('../models/PaymentIntent').exists({ sessionId: item.sessionId, purpose: 'KIOSK_CHECKOUT', status: { $in: ['CREATED', 'PENDING', 'PAID'] } }).session(tx))
        throw fail('Checkout is in progress; reconcile the existing receipt first', 409);
      item.verifiedAt ||= new Date(); item.verifiedBy ||= req.user._id;
      item.recheckedAt = new Date(); item.stillViolating = true; item.status = 'awaiting_recheck';
      item.evidenceImages = images; item.audit.push(audit(req, 'recheck')); item.revision++;
      const q = await quote(item, tx);
      const threshold = new Date(+item.correctionDeadline + (q.afterMinutes || 0) * 60000);
      if (new Date(observation.lastScannedAt) < threshold) throw fail('Fresh evidence after the selected tier threshold is required', 409);
      item.confirmationKeys.push(req.body.idempotencyKey);
      await item.save({ session: tx });
      const operation = { ...req, body: { ...req.body, revision: q.revision } };
      if (item.violationId) await escalateInTransaction(operation, tx);
      else if (!q.warningOnly) await issueInTransaction(operation, tx);
    });
    return view(await Incident.findById(id(req.params.id)), req.user.role, req.user._id);
  } finally { await tx.endSession(); }
}));
router.post(
  "/:id/recheck",
  staff,
  wrap(async (req) => {
    const item = await load(req);
    if (!item.active || (item.violationId && item.policySnapshot?.rule?.types?.find(type => type.code === item.type)?.tierMode !== 'elapsed_time'))
      throw fail("Incident is no longer awaiting a citation", 409);
    if (!item.policySnapshot?.rule) throw fail("No published policy applied to this warning; reminder only", 409);
    if (item.violationId) {
      const charge = await Violation.findById(item.violationId);
      if (charge?.status !== 'PENDING' || charge.checkoutReservation || charge.paymentPausedAt || item.dispute?.status === 'open') throw fail('This citation cannot be rechecked for escalation',409);
      if (req.body.stillViolating) {
        const tiers = item.policySnapshot.rule.types.find(type => type.code === item.type).tiers;
        const next = tiers[(charge.tierIndex ?? 0) + 1];
        if (!next || Date.now() < +item.correctionDeadline + next.afterMinutes * 60000) throw fail('The next time tier is not due', 409);
      }
    }
    if (typeof req.body.stillViolating !== "boolean")
      throw fail("stillViolating must be a boolean");
    if (!item.correctionDeadline || item.correctionDeadline > new Date())
      throw fail("Correction deadline has not elapsed", 409);
    if (req.body.stillViolating) {
      if (!item.verifiedAt && item.policySnapshot) {
        const rule = timingQuote(item.policySnapshot.rule, item.type);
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
    return view(item, req.user.role, req.user._id);
  }),
);
router.post(
  "/:id/quote",
  staff,
  wrap(async (req) => {
    const item = await load(req);
    if (!item.active || !item.correctionDeadline || item.correctionDeadline > new Date()
      || !item.recheckedAt || item.recheckedAt < item.correctionDeadline || !item.stillViolating || (item.violationId && item.policySnapshot?.rule?.types?.find(type => type.code === item.type)?.tierMode !== 'elapsed_time')) {
      throw fail("Notify the driver, wait for the correction deadline and recheck before calculating a charge", 409);
    }
    const quoted = await quote(item);
    if (item.violationId) {
      const charge = await Violation.findById(item.violationId);
      if (charge?.status !== 'PENDING' || charge.checkoutReservation || charge.paymentPausedAt || item.dispute?.status === 'open'
        || quoted.tierIndex <= charge.tierIndex) throw fail('Recheck the next eligible tier before quoting', 409);
    }
    return quoted;
  }),
);
async function escalateInTransaction(req, tx) {
      let item = await Incident.findById(id(req.params.id)).session(tx);
      if (!item?.violationId) throw fail('Issue a citation first', 409);
      item = await require('../services/violationResolutionSync').synchronizeIncidentResolution(item, tx);
      if (item.policySnapshot?.rule?.schemaVersion === 2 && process.env.PACKAGE_VIOLATION_POLICY_V2_ENABLED !== 'true') throw fail('New package policy assessments are disabled. Existing receipts remain payable.', 409);
      const charge = await Violation.findById(item.violationId).session(tx);
      if (charge?.escalationHistory?.some(entry => entry.idempotencyKey === req.body.idempotencyKey)) return;
      if (!item.active || !item.stillViolating || item.dispute?.status === 'open' || charge?.status !== 'PENDING' || charge.checkoutReservation || charge.paymentPausedAt)
        throw fail('This citation cannot escalate', 409);
      const q = await quote(item, tx);
      if (charge.tierMode !== 'elapsed_time' || q.tierMode !== 'elapsed_time' || (q.deferred ? 'percentage' : 'fixed') !== charge.chargeType || !(q.tierIndex > (charge.tierIndex ?? 0)) || q.revision !== req.body.revision || q.warningOnly) throw fail('Recheck the next timed tier before escalating', 409);
      if (!item.recheckedAt || Date.now() - new Date(item.recheckedAt) > q.evidenceMaxAgeMinutes * 60000) throw fail('Recheck is stale',409);
      await resolveIncidentSession(item, tx);
      const threshold = new Date(+item.correctionDeadline + q.afterMinutes * 60000);
      const obs = await freshObservation(item, tx);
      if (!item.recheckedAt || item.recheckedAt < threshold || new Date(obs.lastScannedAt) < threshold || ![obs.evidenceSnapshot, obs.fullSnapshot].some(Boolean)) throw fail('Fresh evidence after the escalation threshold is required', 409);
      const active = await Session.findOneAndUpdate({ _id: item.sessionId, status: 'active', checkOutTime: null }, { $inc: { violationEnforcementRevision: 1 } }, { new: true, session: tx });
      if (!active) throw fail('Parking session is no longer active', 409);
      if (await require('../models/CheckoutAttempt').exists({ sessionId: item.sessionId, status: { $in: ['pending','paid'] } }).session(tx) || await require('../models/PaymentIntent').exists({ sessionId: item.sessionId, purpose: 'KIOSK_CHECKOUT', status: { $in: ['CREATED','PENDING','PAID'] } }).session(tx)) throw fail('Checkout is in progress', 409);
      const nextEscalationAt = q.nextAfterMinutes == null ? null : new Date(+item.correctionDeadline + q.nextAfterMinutes * 60000);
      const history = { idempotencyKey: req.body.idempotencyKey, actor: req.user._id, at: new Date(), previousTierIndex: charge.tierIndex, tierIndex: q.tierIndex, previousAmount: charge.fineAmount, amount: q.amount, previousRateBasisPoints: charge.rateBasisPoints, rateBasisPoints: q.rateBasisPoints, evidenceImages: [obs.evidenceSnapshot,obs.fullSnapshot].filter(Boolean) };
      const changed = await Violation.updateOne({ _id: charge._id, status: 'PENDING', checkoutReservation: null, tierIndex: charge.tierIndex }, { $set: { tierIndex: q.tierIndex, tierAfterMinutes: q.afterMinutes, nextEscalationAt, fineAmount: q.amount, ...(q.deferred ? { rateBasisPoints: q.rateBasisPoints, assessmentStatus: 'pending_checkout' } : {}) }, $push: { escalationHistory: history } }, { session: tx });
      if (changed.modifiedCount !== 1) throw fail('Citation changed concurrently', 409);
      if (charge.userId) await ViolationOutbox.create([{ eventKey: `violation:${charge._id}:tier:${q.tierIndex}`, violationId: charge._id, incidentId: item._id, userId: charge.userId, kind: 'VIOLATION_UPDATED', title: charge.title, amount: q.amount, deferredRateBasisPoints: q.deferred ? q.rateBasisPoints : undefined }], { session: tx });
      item.tierIndex = q.tierIndex; item.tierAfterMinutes = q.afterMinutes; item.nextEscalationAt = nextEscalationAt;
      item.escalationHistory = [...(item.escalationHistory || []), history]; item.audit.push(audit(req,'escalate')); item.revision++; await item.save({ session: tx });
}
router.post('/:id/escalate', staff, wrap(async req => {
  if (!req.body.idempotencyKey || typeof req.body.idempotencyKey !== 'string') throw fail('Idempotency key required');
  const tx = await mongoose.startSession();
  try {
    await tx.withTransaction(async () => {
      await escalateInTransaction(req, tx);
    });
    return view(await Incident.findById(id(req.params.id)),req.user.role, req.user._id);
  } finally { await tx.endSession(); }
}));
async function issueInTransaction(req, transaction) {
        let item = await Incident.findById(id(req.params.id)).session(
          transaction,
        );
        if (!item) throw fail("Incident not found", 404);
        if (item.violationId) {
          if (item.issueKey !== req.body.idempotencyKey)
            throw fail("Incident already charged", 409);
          return Violation.findById(item.violationId).session(transaction);
        }
        item = await require('../services/violationResolutionSync').synchronizeIncidentResolution(item, transaction);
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
        if (item.policySnapshot?.rule?.schemaVersion === 2 && process.env.PACKAGE_VIOLATION_POLICY_V2_ENABLED !== 'true') throw fail('New package policy assessments are disabled. Existing receipts remain payable.', 409);
        if (q.revision !== req.body.revision)
          throw fail("Quote changed; request a new quote", 409);
        assertIssueReady(item, q, item.revision);
        if (
          Date.now() - item.recheckedAt.getTime() >
          q.evidenceMaxAgeMinutes * 60000
        )
          throw fail("Recheck is stale", 409);
        if (!q.deferred && q.amount < 10000)
          throw fail(
            "Warning-only policy does not create a monetary charge",
            409,
          );
        const issueObservation = await freshObservation(item, transaction);
        if (q.tierMode === 'elapsed_time' && new Date(issueObservation.lastScannedAt) < new Date(+item.correctionDeadline + q.afterMinutes * 60000)) throw fail('Fresh evidence after the selected tier threshold is required',409);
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
              tierMode: q.tierMode || 'recurrence', tierIndex: q.tierIndex, tierAfterMinutes: q.afterMinutes,
              nextEscalationAt: q.nextAfterMinutes == null ? null : new Date(+item.correctionDeadline + q.nextAfterMinutes * 60000),
              fineAmount: q.amount,
              chargeType: q.deferred ? 'percentage' : 'fixed',
              rateBasisPoints: q.rateBasisPoints,
              percentageBase: q.percentageBase,
              chargeContext: item.chargeContext,
              occurrence: q.occurrence,
              assessmentStatus: q.deferred ? 'pending_checkout' : 'finalized',
              createdBy: req.user._id,
              parkingSessionId: item.sessionId,
              evidenceImages: item.evidenceImages,
              incidentId: item._id,
              policySnapshot: item.policySnapshot,
              paymentDueAt: (q.deferred || q.tierMode === 'elapsed_time') ? null : new Date(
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
              deferredRateBasisPoints: charge.rateBasisPoints,
            },
          ],
          { session: transaction },
        );
        item.tierMode = q.tierMode || 'recurrence'; item.tierIndex = q.tierIndex; item.tierAfterMinutes = q.afterMinutes;
        item.nextEscalationAt = q.nextAfterMinutes == null ? null : new Date(+item.correctionDeadline + q.nextAfterMinutes * 60000);
        item.violationId = charge._id;
        item.issueKey = req.body.idempotencyKey;
        item.audit.push(audit(req, "issue"));
        item.revision++;
        await item.save({ session: transaction });
        return charge;
}
router.post(
  "/:id/issue",
  staff,
  wrap(async (req) => {
    const transaction = await mongoose.startSession();
    try {
      let result;
      await transaction.withTransaction(async () => {
        result = await issueInTransaction(req, transaction);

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
      return view(item, req.user.role, req.user._id);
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
              deferredRateBasisPoints: charge.rateBasisPoints,
            },
          ],
          { session: tx },
        );
      });
      return view(await load(req), req.user.role, req.user._id);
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
      return view(await load(req), req.user.role, req.user._id);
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
          if (charge.status === "PENDING" && charge.assessmentStatus !== "pending_checkout")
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
              deferredRateBasisPoints: charge.rateBasisPoints,
            },
          ],
          { session: tx },
        );
      });
      return view(await load(req), req.user.role, req.user._id);
    } finally {
      await tx.endSession();
    }
  }),
);
module.exports = router;
