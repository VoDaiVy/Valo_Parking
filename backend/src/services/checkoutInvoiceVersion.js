const { createHash } = require('node:crypto');
// A version identifies the displayed monetary terms; elapsed milliseconds alone
// do not invalidate an otherwise identical invoice. This is not authorization.
function checkoutInvoiceVersion(sessionId, parkingAmount, quote, pricing) {
  return createHash('sha256').update(JSON.stringify({ sessionId: String(sessionId), parkingAmount,
    pricingVersion: pricing?.pricingVersion || null,
    items: quote.items.map(item => ({ id: item.violationId, amount: item.amount, rate: item.rateBasisPoints,
      tier: item.tierIndex, basis: item.percentageBase, baseAmount: item.calculationSnapshot?.parkingFeeBase?.amount }))
      .sort((a, b) => a.id.localeCompare(b.id)) })).digest('hex');
}
module.exports = { checkoutInvoiceVersion };
