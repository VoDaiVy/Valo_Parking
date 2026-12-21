const ParkingFloor = require('../models/ParkingFloor');
const Slot = require('../models/Slot');
const MembershipSlotEntitlement = require('../models/MembershipSlotEntitlement');
const SlotMaintenanceLog = require('../models/SlotMaintenanceLog');
const Session = require('../models/Session');
const Booking = require('../models/Booking');
const {
  resolveVietnamCalendarDay,
  buildBookingDayOverlapMatch,
} = require('../utils/bookingDateRange');

/**
 * Extract only parking-slot metadata needed by the Staff Overview mini-grid,
 * dropping non-slot CAD/3D map geometry to keep the payload minimal.
 */
function slimFloorForOverview(floor) {
  const rawElements = Array.isArray(floor?.layoutData?.elements)
    ? floor.layoutData.elements
    : [];
  const slotElements = rawElements
    .filter((el) => el && typeof el.type === 'string' && el.type.startsWith('slot'))
    .map((el) => ({
      id: el.id,
      name: el.name || '',
      type: el.type,
    }));
  return {
    _id: floor._id,
    name: floor.name,
    floorNumber: floor.floorNumber,
    layoutData: {
      elements: slotElements,
    },
  };
}

/**
 * Build a single lightweight operational snapshot for the Staff Overview screen.
 * Avoids all historical revenue scans, image base64 snapshots, and heavy joins.
 */
async function buildStaffOverviewSummary({ now = new Date() } = {}) {
  const rawFloors = await ParkingFloor.find({ status: { $ne: 'deleted' } })
    .select('name floorNumber layoutData.elements')
    .sort({ floorNumber: 1, _id: 1 })
    .lean();

  const floors = rawFloors.map(slimFloorForOverview);
  const activeFloor = floors[0] || null;
  const activeFloorId = activeFloor?._id || null;

  const dayRange = resolveVietnamCalendarDay(null, now);
  const dayBookingFilter = buildBookingDayOverlapMatch(dayRange);
  const cancellationDayFilter = {
    status: 'CANCELLED',
    $or: [
      { updatedAt: { $gte: dayRange.startDate, $lte: dayRange.endDate } },
      { createdAt: { $gte: dayRange.startDate, $lte: dayRange.endDate } },
    ],
  };

  const activeFloorSlotFilter = activeFloorId ? { floorID: activeFloorId } : null;

  const [
    rawActiveFloorSlots,
    activeEntitlements,
    activeSessions,
    todayBookingsCount,
    cancellationsToday,
    recentBookings,
    activeFloorBookings,
    aiAlertsCount,
    maintenanceCount,
  ] = await Promise.all([
    activeFloorSlotFilter
      ? Slot.find(activeFloorSlotFilter)
          .select(
            'slotNumber status floorID subscriptionType maintenanceReason aiObservation.occupied aiObservation.isViolation aiObservation.violationType aiObservation.detectedPlate'
          )
          .lean()
      : Promise.resolve([]),
    activeFloorId
      ? MembershipSlotEntitlement.find({
          floorId: activeFloorId,
          status: { $in: ['active', 'transfer_locked'] },
          validFrom: { $lte: now },
          expireAt: { $gt: now },
        })
          .select('slotCode packageId')
          .populate('packageId', 'type')
          .lean()
      : Promise.resolve([]),
    Session.find({ status: 'active' })
      .select('licensePlate parkingSlot floorId checkInTime expectedDurationHours status')
      .lean(),
    Booking.countDocuments(dayBookingFilter),
    Booking.countDocuments(cancellationDayFilter),
    Booking.find(dayBookingFilter)
      .select('licensePlate parkingSlot floorId status scheduledStart createdAt updatedAt')
      .sort({ createdAt: -1, scheduledStart: -1 })
      .limit(5)
      .lean(),
    activeFloorId
      ? Booking.find({
          ...dayBookingFilter,
          floorId: activeFloorId,
          status: { $in: ['ACTIVE', 'PENDING'] },
        })
          .select('licensePlate parkingSlot floorId status')
          .lean()
      : Promise.resolve([]),
    Slot.countDocuments({
      'aiObservation.isViolation': true,
      'aiObservation.violationType': { $nin: ['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE', 'MISPLACED_HELD'] },
    }),
    Slot.countDocuments({ status: 'maintenance' }),
  ]);

  let maintenanceSlotSet = new Set();
  if (rawActiveFloorSlots.length > 0) {
    const activeMaintLogs = await SlotMaintenanceLog.find({
      slotID: { $in: rawActiveFloorSlots.map((s) => s._id) },
      $or: [{ endTime: { $gte: now } }, { endTime: null }],
    })
      .select('slotID')
      .lean();
    maintenanceSlotSet = new Set(activeMaintLogs.map((m) => String(m.slotID)));
  }

  const vipPackageByCode = new Map();
  activeEntitlements.forEach((ent) => {
    if (ent.slotCode) {
      vipPackageByCode.set(String(ent.slotCode).trim().toUpperCase(), ent.packageId?.type || 'reserved');
    }
  });

  const dbSlots = rawActiveFloorSlots.map((slot) => {
    const codeUpper = String(slot.slotNumber || '').trim().toUpperCase();
    const isMaint = slot.status === 'maintenance' || maintenanceSlotSet.has(String(slot._id));
    const subscriptionType = slot.subscriptionType || vipPackageByCode.get(codeUpper) || null;
    return {
      ...slot,
      status: isMaint ? 'maintenance' : slot.status,
      subscriptionType,
    };
  });

  return {
    floors,
    dbSlots,
    sessions: activeSessions,
    recentBookings,
    activeFloorBookings,
    summary: {
      todayBookingsCount: Number(todayBookingsCount || 0),
      cancellationsToday: Number(cancellationsToday || 0),
      aiAlertsCount: Number(aiAlertsCount || 0),
      maintenanceCount: Number(maintenanceCount || 0),
      activeAlertsTotal: Number(aiAlertsCount || 0) + Number(maintenanceCount || 0),
    },
  };
}

module.exports = {
  slimFloorForOverview,
  buildStaffOverviewSummary,
};
