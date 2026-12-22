const fail = message => Object.assign(new Error(message), { statusCode: 409, code: 'VIOLATION_PACKAGE_CONTEXT_REQUIRED' });

function classifySession(session) {
  if (!session?._id || !session.checkInTime) throw fail('The original parking session must be verified before assessing a charge.');
  if (session.type === 'SUBSCRIPTION' && !session.packageContext && !session.subscriptionId && !session.entitlementId)
    throw fail('The original package source is unavailable. Staff review is required.');
  return { version: 1, vehicleGroup: session.type === 'SUBSCRIPTION' ? 'PACKAGE' : 'STANDARD',
    sessionId: String(session._id), sessionType: session.type || 'WALK_IN',
    userId: session.userId ? String(session.userId) : null, checkInTime: session.checkInTime,
    subscriptionId: session.subscriptionId || null, entitlementId: session.entitlementId || null,
    packageContext: session.packageContext || null };
}
function effectiveCharge(rule, type, tier, context) {
  if (rule.schemaVersion !== 2 || type.packageVehicleMode !== 'custom') return tier;
  if (!context || !['PACKAGE', 'STANDARD'].includes(context.vehicleGroup)) throw fail('Verify the original session before calculating this policy.');
  return context.vehicleGroup === 'PACKAGE' ? tier.packageCharge : tier;
}
function bindChargeContext(item, session) {
  if (item.policySnapshot?.rule?.schemaVersion !== 2) return;
  if (item.chargeContext) {
    if (String(item.chargeContext.sessionId) !== String(session._id)) throw fail('The incident belongs to a different parking session.');
    return;
  }
  item.chargeContext = classifySession(session);
}
module.exports = { classifySession, effectiveCharge, bindChargeContext };
