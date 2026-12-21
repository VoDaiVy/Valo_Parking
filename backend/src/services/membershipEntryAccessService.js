const Vehicle = require('../models/Vehicle');
const User = require('../models/User');
const Subscription = require('../models/Subscription');
const MembershipSlotEntitlement = require('../models/MembershipSlotEntitlement');
require('../models/ParkingFloor');
const { normalizeLicensePlate } = require('../utils/licensePlateUtils');

const findActiveMembershipAccess = async (userId, now = new Date(), plate = null) => {
  const vehicle = plate
    ? await Vehicle.findOne({
      owner: userId,
      status: 'approved',
      licensePlate: normalizeLicensePlate(plate),
    }).select('_id')
    : null;
  // A contact phone or an account alone never grants another vehicle membership rights.
  if (!plate || !vehicle) return null;
  const owner = await User.findById(userId).select('_id status');
  if (!owner || owner.status === false) return null;
  const entitlements = await MembershipSlotEntitlement.find({
    ownerId: userId,
    $or: [
      { vehicleId: { $exists: false } },
      { vehicleId: null },
      ...(vehicle ? [{ vehicleId: vehicle._id }] : []),
    ],
    validFrom: { $lte: now },
    status: { $in: ['active', 'transfer_locked'] },
    expireAt: { $gt: now },
  }).sort({ vehicleId: -1, expireAt: 1 }).populate('floorId', 'name floorNumber');
  const matchingEntitlements = vehicle && entitlements.some((item) => item.vehicleId)
    ? entitlements.filter((item) => item.vehicleId)
    : entitlements;
  if (matchingEntitlements.length) {
    return {
      _id: matchingEntitlements[0].sourceSubscriptionId,
      user: userId,
      expireAt: matchingEntitlements.reduce(
        (latest, item) => (item.expireAt > latest ? item.expireAt : latest),
        matchingEntitlements[0].expireAt
      ),
      slots: matchingEntitlements.map((item) => ({
        floorId: item.floorId,
        slotCode: item.slotCode,
        entitlementId: item._id,
        sourceSubscriptionId: item.sourceSubscriptionId,
      })),
      entitlementBacked: true,
    };
  }
  const legacy = await Subscription.find({
    user: userId,
    bindingVersion: { $ne: 1 },
    $or: [{ validFrom: { $lte: now } }, { validFrom: null }],
    status: 'active',
    paymentStatus: 'paid',
    expireAt: { $gt: now },
  }).sort({ expireAt: 1 }).populate('slots.floorId');
  const migrated = await MembershipSlotEntitlement.find({ sourceSubscriptionId: { $in: legacy.map(item => item._id) } }).select('sourceSubscriptionId');
  const migratedIds = new Set(migrated.map(item => String(item.sourceSubscriptionId)));
  const matching = legacy.filter(subscription => !migratedIds.has(String(subscription._id))).map(subscription => ({
    _id: subscription._id, user: subscription.user, expireAt: subscription.expireAt,
    slots: subscription.slots.filter(slot => !slot.vehicleId || String(slot.vehicleId) === String(vehicle._id))
      .map(slot => ({ floorId: slot.floorId, slotCode: slot.slotCode, sourceSubscriptionId: subscription._id })),
  })).filter(subscription => subscription.slots.length);
  if (!matching.length) return null;
  return { ...matching[0], expireAt: new Date(Math.max(...matching.map(subscription => +subscription.expireAt))),
    slots: matching.flatMap(subscription => subscription.slots) };
};

module.exports = { findActiveMembershipAccess };
