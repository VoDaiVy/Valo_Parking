import type { ParkingIncident } from '@/services/api/violationIncidents';

export function staffViolationWorkflow(incident: ParkingIncident, now = Date.now()) {
  const server = Date.parse(incident.serverNow || '');
  if (Number.isFinite(server) && Number.isFinite(incident.receivedAt)) now = server + now - incident.receivedAt!;
  const allowed = incident.allowedActions || [];
  const closed = incident.active === false || ['corrected', 'dismissed'].includes(incident.status);
  const issued = Boolean(incident.violationId);
  const hasPolicy = Boolean(incident.policySnapshot?.rule);
  const warned = Boolean(incident.warnedAt || incident.correctionDeadline || ['warned', 'awaiting_recheck'].includes(incident.status));
  // An elapsed-time policy already contains a next tier before the first
  // recheck. The first assessment must still use the correction deadline.
  const assessed = issued || Boolean(incident.recheckedAt && incident.stillViolating);
  const deadline = !closed && hasPolicy
    ? assessed && incident.escalation ? incident.escalation.nextTierAt || null : incident.correctionDeadline || null
    : null;
  const expired = Boolean(deadline && new Date(deadline).getTime() <= now);
  const blocked = Boolean(incident.paymentInProgress || incident.dispute?.status === 'open');
  const canRecheck = !closed && !blocked && hasPolicy && expired && allowed.includes('recheck');
  const stage: 'closed' | 'blocked' | 'notify' | 'reminder' | 'recheck' | 'recorded' | 'waiting' = closed ? 'closed' : blocked ? 'blocked' : !warned ? 'notify'
    : !hasPolicy && !issued ? 'reminder' : canRecheck || (!assessed && expired) ? 'recheck'
    : assessed ? 'recorded' : 'waiting';
  return { allowed, closed, issued, hasPolicy, warned, assessed, deadline, expired, blocked, canRecheck, stage };
}
