/* Read-only by default. --apply-indexes creates indexes only; never alters charges. */
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

async function duplicateGroups(collection, field, match) {
  return collection.aggregate([
    { $match: match }, { $group: { _id: `$${field}`, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } }, { $count: 'groups' },
  ]).toArray().then(rows => rows[0]?.groups || 0);
}

async function run() {
  const applyIndexes = process.argv.includes('--apply-indexes');
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  // Disable automatic collection/index creation even in development for dry-run safety.
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  const Policy = require('../models/Policy');
  const Incident = require('../models/ParkingViolationIncident');
  const Violation = require('../models/Violation');
  const Outbox = require('../models/ViolationOutbox');
  const violations = mongoose.connection.db.collection(Violation.collection.collectionName);
  const incidents = mongoose.connection.db.collection(Incident.collection.collectionName);
  const policies = mongoose.connection.db.collection(Policy.collection.collectionName);
  const report = {
    mode: applyIndexes ? 'apply-indexes-only' : 'dry-run',
    legacyCharges: await violations.countDocuments({ incidentId: null }),
    paidWithoutWalletReference: await violations.countDocuments({ status: 'PAID', walletTransactionId: null, paymentMethod: { $nin: ['cash', 'qr'] } }),
    externalPaidCharges: await violations.countDocuments({ status: 'PAID', paymentMethod: { $in: ['cash', 'qr'] } }),
    guestCharges: await violations.countDocuments({ guestCharge: true }),
    missingUser: await violations.countDocuments({ userId: null, guestCharge: { $ne: true } }),
    missingVehicle: await violations.countDocuments({ vehicleId: null, guestCharge: { $ne: true } }),
    missingPolicySnapshot: await violations.countDocuments({ incidentId: { $type: 'objectId' }, policySnapshot: null }),
    duplicateIncidentCharges: await duplicateGroups(violations, 'incidentId', { incidentId: { $type: 'objectId' } }),
    duplicateOpenEpisodes: await duplicateGroups(incidents, 'episodeKey', { active: true }),
    duplicatePublishedPolicies: await duplicateGroups(policies, 'category', { category: 'parking_violation', status: 'published', deletedAt: null }),
    indexesCreated: false,
  };
  if (applyIndexes) {
    if (report.duplicateIncidentCharges || report.duplicateOpenEpisodes || report.duplicatePublishedPolicies) {
      throw new Error('Duplicate keys detected; rerun dry-run and resolve before creating indexes');
    }
    // createIndexes is additive. Never syncIndexes/drop indexes or backfill financial data.
    for (const model of [Policy, Incident, Violation, Outbox, require('../models/ViolationRefund'), require('../models/Revenue'), require('../models/SlotAuditLog'), require('../models/CheckoutAttempt'), require('../models/PaymentIntent')]) await model.createIndexes();
    report.indexesCreated = true;
  }
  console.log(JSON.stringify(report, null, 2));
  return report;
}

if (require.main === module) {
  run().catch(error => { console.error('Violation migration failed:', error.message); process.exitCode = 1; })
    .finally(() => mongoose.disconnect());
}
module.exports = { run, duplicateGroups };
