const mongoose = require("mongoose");
const Incident = require("../models/ParkingViolationIncident");
const Violation = require("../models/Violation");
const Refund = require("../models/ViolationRefund");
const Revenue = require("../models/Revenue");
const Transaction = require("../models/WalletTransaction");
const walletService = require("./walletService");

const fail = (message, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode });

// A full reversal keeps the original payment and revenue records intact.
async function refundIncident(incidentId, actor, reason) {
  if (actor?.role !== "admin")
    throw fail("Administrator permission required", 403);
  if (!mongoose.isValidObjectId(incidentId))
    throw fail("Invalid incident id", 400);
  if (typeof reason !== "string" || !reason.trim() || reason.length > 1000)
    throw fail("A refund reason of 1–1000 characters is required", 400);
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const incident = await Incident.findById(incidentId).session(session);
      if (!incident?.violationId) throw fail("Issued incident not found", 404);
      const existing = await Refund.findOne({
        violationId: incident.violationId,
      }).session(session);
      if (existing) {
        result = existing;
        return;
      }
      // The same incident document is written by payment/dispute/issue operations.
      incident.revision += 1;
      const violation = await Violation.findById(incident.violationId).session(
        session,
      );
      if (!violation || violation.status !== "PAID")
        throw fail("Only paid charges can be refunded");
      const payment = await Transaction.findOne({
        _id: violation.walletTransactionId,
        userId: violation.userId,
        status: "COMPLETED",
        type: "PAYMENT",
        amount: violation.fineAmount,
      }).session(session);
      if (
        !payment ||
        payment.refSource !== "violation" ||
        String(payment.refSourceId) !== String(violation._id)
      )
        throw fail("Verified wallet payment is required for a refund");
      const original = await Revenue.findOne({
        sourceId: violation._id,
        sourceModel: "Violation",
        type: "VIOLATION",
        amount: violation.fineAmount,
        "metadata.violationRefund": { $ne: true },
      }).session(session);
      if (!original)
        throw fail("Original violation revenue record is required");
      const { transaction } = await walletService.creditWallet(
        violation.userId,
        violation.fineAmount,
        "REFUND",
        `Violation refund ${violation._id}`,
        {
          session,
          refSource: "violation_refund",
          refSourceId: violation._id,
          idempotencyKey: `violation-refund:${violation._id}`,
        },
      );
      const [reversal] = await Revenue.create(
        [
          {
            type: "VIOLATION",
            amount: -violation.fineAmount,
            sourceId: violation._id,
            sourceModel: "Violation",
            userId: violation.userId,
            createdBy: actor._id,
            metadata: {
              violationRefund: true,
              refundOfRevenue: original._id,
              walletTransactionId: transaction._id,
              reason: reason.trim(),
            },
          },
        ],
        { session },
      );
      const [refund] = await Refund.create(
        [
          {
            violationId: violation._id,
            incidentId: incident._id,
            userId: violation.userId,
            amount: violation.fineAmount,
            reason: reason.trim(),
            createdBy: actor._id,
            walletTransactionId: transaction._id,
            revenueReversalId: reversal._id,
          },
        ],
        { session },
      );
      incident.dispute = {
        message: incident.dispute?.message || reason.trim(),
        status: "cancelled",
        openedAt: incident.dispute?.openedAt || new Date(),
        resolvedAt: new Date(),
        note: reason.trim(),
      };
      incident.audit.push({
        action: "refund",
        actor: actor._id,
        note: reason.trim(),
        at: new Date(),
      });
      await incident.save({ session });
      await require("../models/ViolationOutbox").create(
        [
          {
            eventKey: `incident:${incident._id}:refund`,
            kind: "VIOLATION_UPDATED",
            incidentId: incident._id,
            violationId: violation._id,
            userId: violation.userId,
            title: `Your violation payment of ${violation.fineAmount} VND has been refunded to your wallet. ${reason.trim()}`,
            amount: violation.fineAmount,
          },
        ],
        { session },
      );
      result = refund;
    });
    return result;
  } finally {
    await session.endSession();
  }
}
module.exports = { refundIncident };
