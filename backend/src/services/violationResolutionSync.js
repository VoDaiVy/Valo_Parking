const Incident = require('../models/ParkingViolationIncident');
const Log = require('../models/SlotAuditLog');

// Resolve the episode from its latest observation, not an older resolved slot
// log when the same vehicle has since moved to another incorrect space.
async function synchronizeIncidentResolution(item, transaction = null) {
  if (!item?.active) return item;
  const latest = await Log.findOne({ $or: [
    { _id: { $in: [...(item.logIds || []), item.logId].filter(Boolean) } }, { incidentId: item._id },
  ] }).sort({ createdAt: -1, _id: -1 }).session(transaction).lean();
  if (!latest || !['RESOLVED', 'DISMISSED'].includes(latest.status)) return item;
  const updated = await Incident.findOneAndUpdate({ _id: item._id, active: true, revision: item.revision }, {
    $set: { active: false, stillViolating: false, status: latest.status === 'DISMISSED' && !item.violationId ? 'dismissed' : 'corrected' },
    $inc: { revision: 1 }, $push: { audit: { action: 'LOG_RESOLUTION_SYNC', actor: latest.resolvedBy,
      note: latest.resolutionNote || 'Latest camera alert resolved; existing financial records retained.', at: new Date() } },
  }, { session: transaction, new: true });
  return updated || await Incident.findById(item._id).session(transaction);
}
module.exports = { synchronizeIncidentResolution };
