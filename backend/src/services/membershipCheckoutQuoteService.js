const packageParking = require("./packageParkingService");
const violations = require("./checkoutViolationService");
const { buildParkingFeeBase } = require("./violationParkingBaseService");
async function quoteMembershipCheckout(session, now = new Date(), staffId = null) {
  const cash = await require('../models/PaymentIntent').findOne({ sessionId: session._id, purpose: 'KIOSK_CHECKOUT', provider: 'CASH',
    status: { $in: ['CREATED', 'PAID'] }, 'metadata.cashPreparedAt': { $exists: true } }).lean();
  if (cash?.metadata?.quotedAt) now = new Date(cash.metadata.quotedAt);
  const parking = cash?.metadata?.pricing || await packageParking.quoteParking(session, now);
  const parkingFeeBase = await buildParkingFeeBase({
    parkingSession: session,
    pricing: parking,
    asOf: now,
  });
  const violationQuote = await violations.quoteSessionViolations(session._id, {
    parkingFeeBase,
  });
  const amountToPay = parking.amountToPay + violationQuote.total;
  const wallet = await require("../models/Wallet")
    .findOne({ userId: session.userId })
    .select("balance status")
    .lean();
  const canUseWallet =
    amountToPay === 0 ||
    Boolean(
      wallet?.status === "active" &&
      wallet.balance >= amountToPay &&
      (parking.amountToPay === 0 || parking.amountToPay >= 1000) &&
      (await violations.canPaySessionViolationsWithWallet(
        session._id,
        violationQuote,
        session.userId,
      )),
    );
  return {
    ...parking,
    parkingAmountToPay: parking.amountToPay,
    violationAmount: violationQuote.total,
    violationCharges: violationQuote.items.map((item) => ({
      ...item,
    })),
    amountToPay,
    quoteVersion: require('./checkoutInvoiceVersion').checkoutInvoiceVersion(session._id, parking.amountToPay, violationQuote, parking),
    canUseWallet,
    cashPreparation: cash ? { cashPreparationId: String(cash._id), amountToPay: cash.amount, ownedByStaff: String(cash.metadata.staffId) === String(staffId) } : null,
  };
}
module.exports = { quoteMembershipCheckout };
