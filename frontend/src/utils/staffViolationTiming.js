export function staffViolationTiming(incident, localNow = Date.now()) {
  const server = Date.parse(incident?.serverNow);
  const now = Number.isFinite(server) && Number.isFinite(incident?.receivedAt)
    ? server + localNow - incident.receivedAt : localNow;
  const assessed = Boolean(incident?.violationId || (incident?.recheckedAt && incident?.stillViolating));
  const closed = incident?.active === false || ['corrected', 'dismissed'].includes(incident?.status);
  const deadline = !closed && incident?.policySnapshot?.rule
    ? assessed && incident.escalation ? incident.escalation.nextTierAt || null : incident.correctionDeadline || null : null;
  const seconds = deadline ? Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000)) : 0;
  return { assessed, closed, now, deadline, seconds, kind: assessed ? 'escalation' : 'correction', expired: Boolean(deadline && Date.parse(deadline) <= now) };
}
