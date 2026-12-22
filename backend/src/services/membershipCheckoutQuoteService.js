const packageParking = require("./packageParkingService");
const violations = require("./checkoutViolationService");
const { buildParkingFeeBase } = require("./violationParkingBaseService");
async function quoteMembershipCheckout(session, now = new Date()) {
  const parking = await packageParking.quoteParking(session, now);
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
      violationId: item.violationId,
      title: item.title,
      amount: item.amount,
    })),
    amountToPay,
    canUseWallet,
  };
}
module.exports = { quoteMembershipCheckout };
