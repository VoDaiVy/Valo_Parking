const { validateServiceEvidence } = require('../utils/serviceEvidence');
const Service = require('../models/Service');
const BookingServicePayment = require('../models/BookingServicePayment');
const { uploadToCloudinary } = require('../middlewares/uploadMiddleware');
const { serviceIds: normalizeServiceIds, allocateServiceCharges } = require('../utils/bookingServiceCharges');
const parkingPassService = require('../services/parkingPassService');
const mongoose = require('mongoose');
const crypto = require('crypto');
const cloudinary = require('../config/cloudinary');
const Booking = require('../models/Booking');
const BookingService = require('../models/BookingService');
const StaffBookingAction = require('../models/StaffBookingAction');
const User = require('../models/User');
const UserDetail = require('../models/UserDetail');
const Vehicle = require('../models/Vehicle');
const ParkingFloor = require('../models/ParkingFloor');
const { assertPublishedSlot } = require('../services/publishedParkingSlotService');
const { authorizeSlotReservation } = require('../services/slotReservationAuthorizationService');
const { assertBookingSlotAvailable } = require('../services/bookingSlotCommitService');
const directBookingPayment = require('../services/directBookingPaymentService');
const { ensurePaymentLink } = require('../services/payosOrderService');
const Session = require('../models/Session');
const MembershipSlotEntitlement = require('../models/MembershipSlotEntitlement');
const Slot = require('../models/Slot');
const payos = require('../config/payos');
const walletService = require('../services/walletService');
const pricingEngine = require('../services/pricingEngine');
const voucherService = require('../services/voucherService');
const { queuePaidBookingRewards } = require('../services/spendRewardService');
const notifTriggers = require('../services/notificationTriggers');
const contractService = require('../services/contractService');
const { getPrimaryClientUrl } = require('../utils/clientUrlUtils');
const bookingRefundService = require('../services/bookingRefundService');
const earlyCheckInService = require('../services/earlyCheckInService');
const { getEffectiveEarlyArrivalPolicy } = require('../services/earlyArrivalPolicyService');
const { reserveBookingCreation, sendBookingCreationLimit } = require('../services/bookingCreationLimitService');
const {
  quoteBookingTimeModification, supportsBookingTimeModification,
  assertBookingContinuation,
  quoteBookingExtension, assertExtensionState, EXTENSION_SLOT_BUFFER_MINUTES, ADJACENT_MERGE_OPERATION,
} = require('../services/bookingTimeModificationService');
const { notifyBookingPaidSafely, notifyBookingCancelledSafely, notifySessionCreatedSafely } = require('../services/aiCopilot/notificationEvents');
const {
  getBookingFinancialSummaryMap,
} = require('../services/bookingFinancialService');
const {
  attachBookingUserDetails,
} = require('../services/bookingUserProjectionService');
const {
  attachPaidBookingSnapshots,
  getEffectiveRefundPolicySnapshot,
} = require('../services/paidBookingPolicyService');
const { isValidCarLicensePlate, normalizeLicensePlate } = require('../utils/licensePlateUtils');
const { validateBookingTimeRange } = require('../utils/bookingTimeValidation');
const { roundUpToBookingStep } = require('../utils/bookingTimePolicy');
const {
  ACTIVE_BOOKING_STATUSES: BOOKING_STATUSES_THAT_BLOCK_SLOT,
  buildVehicleBookingOverlapQuery,
  assertVehicleNotInLot,
} = require('../utils/bookingVehicleOverlap');
const MAX_PENDING_BOOKINGS_PER_USER = 3;
const MAX_ACTIVE_BOOKINGS_PER_USER = 5;
const { emitToUser } = require('../sockets/notificationSocket');
const {
  buildBookingQrPayload,
  isBookingQrAvailable,
} = require('../services/bookingQrService');
const {
  findActiveSlotOwnership,
} = require('../services/membershipSlotOwnershipService');
const {
  findVipRegisteredVehicleBookingRestriction,
  findForeignVipPlateRestriction,
  vipBookingRestrictionMessage,
} = require('../services/vipBookingRestrictionService');

const normalizeSlotCode = (slotCode = '') => String(slotCode).trim().toUpperCase();

const buildSlotKey = (floorId, slotCode) => `${String(floorId)}:${normalizeSlotCode(slotCode)}`;

const sameObjectId = (a, b) => String(a || '') === String(b || '');

const buildBookingRequestHash = (body = {}) => crypto
  .createHash('sha256')
  .update(JSON.stringify({
    vehicleId: body.vehicleId || null,
    floorId: body.floorId || null,
    parkingSlot: normalizeSlotCode(body.parkingSlot),
    scheduledStart: body.scheduledStart || null,
    scheduledEnd: body.scheduledEnd || null,
    paymentMethod: body.paymentMethod || null,
    voucherId: body.voucherId || null,
    services: Array.isArray(body.services) ? body.services : [],
  }))
  .digest('hex');

const withSession = (query, session) => (session ? query.session(session) : query);

const vehicleBookingOverlapError = ({ booking, licensePlate, userId, vehicleId }) => {
  const plate = normalizeLicensePlate(licensePlate || booking?.licensePlate || '');
  const belongsToCurrentUser = sameObjectId(booking?.userId, userId)
    || (vehicleId && sameObjectId(booking?.vehicleId, vehicleId));
  const error = new Error(belongsToCurrentUser
    ? `Xe ${plate} đã có booking đang hiệu lực trùng khung giờ này. Hãy đổi thời gian hoặc sửa/hủy booking hiện tại.`
    : `Biển số ${plate} đang được dùng bởi một booking còn hiệu lực trên hệ thống. Booking đó không thuộc tài khoản của bạn nên không thể hiển thị chi tiết. Hãy chọn xe đã đăng ký trong tài khoản hoặc đăng ký/xác minh biển số này.`);

  error.code = belongsToCurrentUser
    ? 'VEHICLE_BOOKING_OVERLAP'
    : 'LICENSE_PLATE_BOOKING_CONFLICT';
  error.statusCode = 409;
  error.data = {
    licensePlate: plate,
    ownership: belongsToCurrentUser ? 'current_user' : 'other_user',
    ...(belongsToCurrentUser ? {
      conflictBooking: {
        bookingId: String(booking._id),
        scheduledStart: booking.scheduledStart,
        scheduledEnd: booking.scheduledEnd,
        parkingSlot: booking.parkingSlot,
        status: booking.status,
      },
    } : {}),
  };
  return error;
};

const resolveCheckoutVehicle = async ({ userId, vehicleId, licensePlate, session = null }) => {
  if (vehicleId) {
    const vehicle = await withSession(Vehicle.findOne({
      _id: vehicleId,
      owner: userId,
      status: 'approved',
    }), session);
    if (!vehicle) {
      throw Object.assign(new Error('Không tìm thấy xe đã duyệt hợp lệ trong tài khoản của bạn.'), {
        code: 'BOOKING_VEHICLE_NOT_OWNED',
        statusCode: 400,
      });
    }
    return vehicle;
  }

  if (!isValidCarLicensePlate(licensePlate)) {
    throw Object.assign(new Error(`Biển số ${licensePlate || ''} không hợp lệ. Vui lòng dùng biển ô tô, ví dụ 43A12345.`), {
      code: 'INVALID_LICENSE_PLATE',
      statusCode: 400,
    });
  }

  const normalized = normalizeLicensePlate(licensePlate);
  const registeredVehicle = await withSession(Vehicle.findOne({ licensePlate: normalized }), session);
  if (registeredVehicle && !sameObjectId(registeredVehicle.owner, userId)) {
    throw Object.assign(new Error(`Biển số ${normalized} đã thuộc một tài khoản khác. Vui lòng chọn xe của bạn hoặc nhập biển số chưa được đăng ký.`), {
      code: 'BOOKING_VEHICLE_OWNED_BY_ANOTHER_USER',
      statusCode: 400,
    });
  }

  if (registeredVehicle && registeredVehicle.status !== 'approved') {
    throw Object.assign(new Error(`Xe ${normalized} chưa được duyệt để đặt chỗ.`), {
      code: 'BOOKING_VEHICLE_NOT_APPROVED',
      statusCode: 400,
    });
  }

  return registeredVehicle || { _id: null, licensePlate: normalized };
};

const expectedSessionCheckout = (parkingSession, now = new Date()) => {
  const checkIn = new Date(parkingSession?.checkInTime);
  const hours = Math.max(Number(parkingSession?.expectedDurationHours) || 1, 0);
  const expected = new Date(checkIn.getTime() + (hours * 60 * 60 * 1000));
  // An overdue active session has no reliable departure time, so it must keep
  // blocking the slot until checkout. Otherwise future ranges may use the slot
  // after the declared expected checkout.
  if (Number.isNaN(expected.getTime()) || expected <= now) return null;
  return expected;
};

const uploadStaffEvidence = async (staffAction, bookingId, action) => {
  if (!staffAction) return null;

  const result = await cloudinary.uploader.upload(staffAction.evidenceImageBase64, {
    folder: `valo-parking/staff-booking-evidence/${bookingId}`,
    public_id: `${action.toLowerCase()}-${Date.now()}`,
    resource_type: 'image',
  });
  return result.secure_url;
};

const recordStaffBookingAction = async ({
  req,
  booking,
  session,
  previousStatus,
  newStatus,
  evidenceImageUrl,
}) => {
  if (!req.staffBookingAction) return;

  await StaffBookingAction.create({
    bookingId: booking._id,
    sessionId: session?._id || null,
    staffId: req.user._id,
    action: req.staffBookingAction.action,
    previousStatus,
    newStatus,
    reason: req.staffBookingAction.reason,
    evidenceImageUrl,
    idempotencyKey: req.staffBookingAction.idempotencyKey,
  });
};

exports.getPricingConfig = async (req, res, next) => {
  try {
    const config = await pricingEngine.getActivePricingConfig();
    res.status(200).json({ success: true, data: config });
  } catch (err) {
    next(err);
  }
};

exports.quoteBooking = async (req, res, next) => {
  try {
    const { startTime, endTime } = req.body || {};
    const { start, end } = validateBookingTimeRange(startTime, endTime);
    const price = await pricingEngine.calculatePrice(start, end);
    res.json({
      success: true,
      data: {
        totalAmount: price.finalTotal,
        capHours: price.capApplied === 'CAP_12H' ? 12 : price.capApplied === 'CAP_24H' ? 24 : null,
        appliedPolicies: price.appliedPolicies,
      },
    });
  } catch (error) {
    next(error);
  }
};

const isCarSlotElement = (element) => {
  if (!element?.type || !String(element.type).startsWith('slot')) return false;

  // The current parking map builder still supports moto slots, but Valo Parking is car-only.
  return element.type !== 'slot-moto';
};

const isHourlySlot = (slotElement, zoneElement) => {
  const slotMode = String(slotElement.zoneMode || slotElement.zone || '').toLowerCase();
  const zoneMode = String(zoneElement?.zoneMode || zoneElement?.zone || '').toLowerCase();
  const zoneName = String(zoneElement?.name || '').toLowerCase();

  if ([slotMode, zoneMode].includes('yearly')) return false;
  if (zoneName.includes('yearly') || zoneName.includes('fixed')) return false;

  return true;
};

const getAllBookableSlots = async () => {
  const floors = await ParkingFloor.find({ status: { $nin: ['draft', 'archived'] }, acceptsBookings: { $ne: false } }).sort({ floorNumber: 1 }).lean();

  return floors.flatMap((floor) => {
    const elements = floor.layoutData?.elements || [];
    const elementById = new Map(elements.map((element) => [element.id, element]));

    return elements
      .filter(isCarSlotElement)
      .filter(slot => slot.name && slot.name.trim() !== '') // Skip empty parking slots (ghost slots)
      .map((slot) => {
        const zone = slot.parentId ? elementById.get(slot.parentId) : null;
        return {
          floorId: floor._id,
          floorName: floor.name,
          floorNumber: floor.floorNumber,
          slotCode: normalizeSlotCode(slot.name), // Name is guaranteed because it was filtered above
          slotType: slot.type,
          zoneName: zone?.name || null,
          elementId: slot.id,
          x: slot.x,
          y: slot.y,
          isHourly: isHourlySlot(slot, zone),
        };
      })
      .filter((slot) => slot.slotCode && slot.isHourly);
  });
};

const getDedicatedSlotKeys = async (userId = null) => {
  const activeMembershipSlotsPromise = MembershipSlotEntitlement.find({
    status: { $in: ['active', 'transfer_locked'] },
    expireAt: { $gt: new Date() },
  })
    .select('floorId slotCode sourceSubscriptionId')
    .lean()
    .then(async (entitlements) => {
      const Subscription = require('../models/Subscription');
      const coveredSubscriptionIds = entitlements.map(
        (item) => item.sourceSubscriptionId
      );
      const legacySubscriptions = await Subscription.find({
        _id: { $nin: coveredSubscriptionIds },
        status: 'active',
        paymentStatus: 'paid',
        expireAt: { $gt: new Date() },
      })
        .select('slots')
        .lean();
      return [
        ...entitlements.map((item) => ({
          floorId: item.floorId,
          slotCode: item.slotCode,
        })),
        ...legacySubscriptions.flatMap((subscription) => subscription.slots || []),
      ];
    });

  const reservedSlotsQuery = { reservedFor: { $ne: null } };
  if (userId) {
    reservedSlotsQuery.reservedFor = { $nin: [null, userId] };
  }
  const reservedSlotsPromise = Slot.find(reservedSlotsQuery)
    .select('floorID slotNumber')
    .lean();

  const [reservedSlots, activeMembershipSlots] = await Promise.all([
    reservedSlotsPromise, activeMembershipSlotsPromise,
  ]);
  return new Set([
    ...reservedSlots.map((slot) => buildSlotKey(slot.floorID, slot.slotNumber)),
    ...activeMembershipSlots.map((slot) => buildSlotKey(slot.floorId, slot.slotCode)),
  ]);
};

const getAiDedicatedSlotKeys = async (userId = null, start = new Date(), end = start) => {
  const activeMembershipSlotsPromise = MembershipSlotEntitlement.find({
    status: { $in: ['active', 'transfer_locked'] },
    validFrom: { $lt: end },
    expireAt: { $gt: start },
  })
    .select('ownerId floorId slotCode sourceSubscriptionId expireAt')
    .lean()
    .then(async (entitlements) => {
      const Subscription = require('../models/Subscription');
      const coveredSubscriptionIds = entitlements.map(
        (item) => item.sourceSubscriptionId
      );
      const legacySubscriptions = await Subscription.find({
        _id: { $nin: coveredSubscriptionIds },
        status: 'active',
        paymentStatus: 'paid',
        validFrom: { $lt: end },
        expireAt: { $gt: start },
      })
        .select('user slots expireAt')
        .lean();
      return [
        ...entitlements.map((item) => ({
          ownerId: item.ownerId,
          floorId: item.floorId,
          slotCode: item.slotCode,
          expireAt: item.expireAt,
        })),
        ...legacySubscriptions.flatMap((subscription) => (subscription.slots || []).map((slot) => ({
          ...slot,
          user: subscription.user,
          expireAt: subscription.expireAt,
        }))),
      ];
    });

  const reservedSlotsQuery = { reservedFor: { $ne: null } };
  if (userId) {
    reservedSlotsQuery.reservedFor = { $nin: [null, userId] };
  }
  const reservedSlotsPromise = Slot.find(reservedSlotsQuery)
    .select('floorID slotNumber')
    .lean();

  const [reservedSlots, activeMembershipSlots] = await Promise.all([
    reservedSlotsPromise, activeMembershipSlotsPromise,
  ]);
  return new Set([
    ...reservedSlots.map((slot) => buildSlotKey(slot.floorID, slot.slotNumber)),
    ...activeMembershipSlots
      .filter((slot) => !(userId && sameObjectId(slot.ownerId || slot.user, userId)
        && new Date(slot.expireAt).getTime() >= end.getTime()))
      .map((slot) => buildSlotKey(slot.floorId, slot.slotCode)),
  ]);
};

const getOwnedDedicatedSlotKeys = async (userId, start, end) => {
  if (!userId) return new Set();
  const Subscription = require('../models/Subscription');
  const [entitlements, subscriptions, reservedSlots] = await Promise.all([
    MembershipSlotEntitlement.find({
      ownerId: userId,
      status: { $in: ['active', 'transfer_locked'] },
      validFrom: { $lte: start },
      expireAt: { $gte: end },
    }).select('floorId slotCode').lean(),
    Subscription.find({
      user: userId,
      status: 'active',
      paymentStatus: 'paid',
      validFrom: { $lte: start },
      expireAt: { $gte: end },
    }).select('slots').lean(),
    Slot.find({ reservedFor: userId }).select('floorID slotNumber').lean(),
  ]);
  return new Set([
    ...entitlements.map((slot) => buildSlotKey(slot.floorId, slot.slotCode)),
    ...subscriptions.flatMap((subscription) => subscription.slots || [])
      .map((slot) => buildSlotKey(slot.floorId, slot.slotCode)),
    ...reservedSlots.map((slot) => buildSlotKey(slot.floorID, slot.slotNumber)),
  ]);
};

const getGeneralBookableSlots = async ({ start, end, includeBreakdown = false } = {}) => {
  const [slots, dedicatedKeys] = await Promise.all([
    getAllBookableSlots(),
    start && end ? getAiDedicatedSlotKeys(null, start, end) : getDedicatedSlotKeys(),
  ]);
  const generalSlots = slots.filter((slot) => !dedicatedKeys.has(buildSlotKey(slot.floorId, slot.slotCode)));
  return includeBreakdown ? { allSlots: slots, generalSlots, dedicatedKeys } : generalSlots;
};

const getUnavailableSlotKeys = async (
  start,
  end,
  userId = null,
  { allowExpectedSessionCheckout = false, includeOwnedDedicatedSlots = false } = {}
) => {
  const now = new Date();
  const overlappingBookingsPromise = Booking.find({
    status: { $in: BOOKING_STATUSES_THAT_BLOCK_SLOT },
    scheduledStart: { $lt: end },
    scheduledEnd: { $gt: start },
    $or: [
      { status: { $in: ['ACTIVE', 'PAUSED'] } },
      {
        status: 'PAID',
        scheduledStart: { $gt: new Date(now.getTime() - 15 * 60 * 1000) }
      }
    ]
  })
    .select('floorId parkingSlot')
    .lean();

  const activeSessionsPromise = Session.find({
    status: 'active',
    floorId: { $ne: null },
    parkingSlot: { $ne: null },
  })
    .select('floorId parkingSlot checkInTime expectedDurationHours')
    .lean();

  const maintenanceSlotsPromise = Slot.find({ status: 'maintenance' })
    .select('floorID slotNumber')
    .lean();

  const isImmediate = start <= new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const physicalOccupiedSlotsPromise = isImmediate
    ? Slot.find({
      $or: [
        { status: 'occupied' },
        { 'aiObservation.occupied': true },
        { 'aiObservation.sessionId': { $ne: null } },
        { 'aiObservation.violationType': { $in: ['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE'] } },
      ]
    })
      .select('floorID slotNumber status aiObservation')
      .lean()
    : Promise.resolve([]);

  const BookingHold = require('../models/BookingHold');
  const activeHoldsPromise = BookingHold.find({
    status: 'active',
    expiresAt: { $gt: new Date() },
    endTime: { $gt: start },
    startTime: { $lt: end },
  })
    .select('floorId slotCode')
    .lean();

  const [
    overlappingBookings,
    activeSessions,
    maintenanceSlots,
    physicalOccupiedSlots,
    activeHolds,
    dedicatedKeys
  ] = await Promise.all([
    overlappingBookingsPromise,
    activeSessionsPromise,
    maintenanceSlotsPromise,
    physicalOccupiedSlotsPromise,
    activeHoldsPromise,
    includeOwnedDedicatedSlots
      ? getAiDedicatedSlotKeys(userId, start, end)
      // Hourly booking excludes every dedicated VIP space, including one
      // owned by the current account; the assigned vehicle uses it directly.
      : getDedicatedSlotKeys(),
  ]);

  const unavailable = new Set();
  const reasons = new Map();
  const block = (key, reason) => {
    unavailable.add(key);
    reasons.set(key, reason);
  };

  overlappingBookings.forEach((booking) => {
    block(buildSlotKey(booking.floorId, booking.parkingSlot), 'BOOKED');
  });

  activeSessions.forEach((parkingSession) => {
    const expectedCheckout = allowExpectedSessionCheckout
      ? expectedSessionCheckout(parkingSession, now)
      : null;
    if (!allowExpectedSessionCheckout || !expectedCheckout || expectedCheckout > start) {
      block(buildSlotKey(parkingSession.floorId, parkingSession.parkingSlot), 'OCCUPIED');
    }
  });

  // Keep physical occupancy protection unless an active session has a reliable
  // checkout before the requested range, matching the hold validation below.
  if (isImmediate && Array.isArray(physicalOccupiedSlots)) {
    const sessionsBySlot = new Map(activeSessions.map((item) => [
      buildSlotKey(item.floorId, item.parkingSlot), item,
    ]));
    physicalOccupiedSlots.forEach((slot) => {
      const parkingSession = sessionsBySlot.get(buildSlotKey(slot.floorID, slot.slotNumber));
      const expectedCheckout = allowExpectedSessionCheckout && parkingSession
        ? expectedSessionCheckout(parkingSession, now)
        : null;
      const isSlotActiveOrTransit = slot.status === 'occupied'
        || slot.aiObservation?.occupied
        || Boolean(slot.aiObservation?.sessionId)
        || ['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE'].includes(slot.aiObservation?.violationType);
      if (isSlotActiveOrTransit && (!expectedCheckout || expectedCheckout > start)) {
        block(buildSlotKey(slot.floorID, slot.slotNumber), 'OCCUPIED');
      }
    });
  }

  activeHolds.forEach((hold) => {
    const key = buildSlotKey(hold.floorId, hold.slotCode);
    if (!unavailable.has(key)) block(key, 'HELD');
  });

  maintenanceSlots.forEach((slot) => block(buildSlotKey(slot.floorID, slot.slotNumber), 'MAINTENANCE'));
  dedicatedKeys.forEach((key) => block(key, 'VIP_PACKAGE_REQUIRED'));

  return { unavailable, dedicatedKeys, reasons };
};

const getAvailableSlotsForRange = async (start, end, userId = null, options = {}) => {
  const [slots, unavailableState, ownedDedicatedSlotKeys] = await Promise.all([
    getAllBookableSlots(),
    getUnavailableSlotKeys(start, end, userId, options),
    options.includeOwnedDedicatedSlots
      ? getOwnedDedicatedSlotKeys(userId, start, end)
      : Promise.resolve(new Set()),
  ]);
  const { unavailable: unavailableSlotKeys, dedicatedKeys } = unavailableState;
  const isVipRestrictedSlot = (slot) => (
    ['slot-vip', 'vip'].includes(String(slot.slotType || '').toLowerCase())
    || dedicatedKeys.has(buildSlotKey(slot.floorId, slot.slotCode))
  );

  const availableSlots = slots
    .filter((slot) => !isVipRestrictedSlot(slot))
    .filter((slot) => !unavailableSlotKeys.has(buildSlotKey(slot.floorId, slot.slotCode)));
  const visibleSlots = !options.includeOwnedDedicatedSlots ? availableSlots : availableSlots.map((slot) => ({
    ...slot,
    isDedicatedToCurrentUser: ownedDedicatedSlotKeys.has(buildSlotKey(slot.floorId, slot.slotCode)),
  }));
  if (!options.withRestrictions) return visibleSlots;

  return {
    slots: visibleSlots,
    restrictedSlots: slots
      .filter(isVipRestrictedSlot)
      .map((slot) => ({
        floorId: slot.floorId,
        floorName: slot.floorName,
        floorNumber: slot.floorNumber,
        slotCode: slot.slotCode,
        slotType: slot.slotType,
        reason: 'VIP_PACKAGE_REQUIRED',
      })),
    ...(options.withDiagnostics ? {
      unavailableSlots: slots.flatMap(({ floorId, floorName, floorNumber, slotCode, slotType, zoneName }) => {
        const reason = unavailableState.reasons.get(buildSlotKey(floorId, slotCode));
        return reason ? [{ floorId, floorName, floorNumber, slotCode, slotType, zoneName, reason }] : [];
      }),
    } : {}),
  };
};

// Read-only availability helpers shared with the VALO AI floor monitor.
exports.getAllBookableSlots = getAllBookableSlots;
exports.getGeneralBookableSlots = getGeneralBookableSlots;
exports.getAvailableSlotsForRange = getAvailableSlotsForRange;

const resolveLicensePlate = async (userId, { vehicleId, licensePlate }) => {
  if (vehicleId) {
    const vehicle = await Vehicle.findOne({
      _id: vehicleId,
      owner: userId,
      status: 'approved',
    }).lean();
    if (!vehicle) {
      throw Object.assign(new Error('Không tìm thấy xe'), { statusCode: 404 });
    }
    return normalizeLicensePlate(vehicle.licensePlate);
  }

  const plate = normalizeLicensePlate(licensePlate);
  if (!plate) {
    throw Object.assign(new Error('Vui lòng chọn xe hoặc nhập biển số'), { statusCode: 400 });
  }
  if (!isValidCarLicensePlate(plate)) {
    throw Object.assign(new Error(`Biển số ${plate} không hợp lệ. Vui lòng dùng biển ô tô, ví dụ 43A12345.`), { statusCode: 400 });
  }
  const registeredVehicle = await Vehicle.findOne({ licensePlate: plate })
    .select('owner status')
    .lean();
  if (registeredVehicle && !sameObjectId(registeredVehicle.owner, userId)) {
    throw Object.assign(new Error(`Biển số ${plate} đã thuộc một tài khoản khác.`), {
      code: 'BOOKING_VEHICLE_OWNED_BY_ANOTHER_USER',
      statusCode: 409,
    });
  }
  if (registeredVehicle && registeredVehicle.status !== 'approved') {
    throw Object.assign(new Error(`Xe ${plate} chưa được duyệt để đặt chỗ.`), {
      code: 'BOOKING_VEHICLE_NOT_APPROVED',
      statusCode: 400,
    });
  }
  return plate;
};

const findVehicleUsageConflict = async ({ licensePlate, start, end }) => {
  const [overlappingBooking, activeSessions] = await Promise.all([
    Booking.findOne({
      licensePlate,
      status: { $in: BOOKING_STATUSES_THAT_BLOCK_SLOT },
      scheduledStart: { $lt: end },
      scheduledEnd: { $gt: start },
    })
      .select('parkingSlot scheduledStart scheduledEnd status')
      .lean(),
    Session.find({
      licensePlate,
      status: 'active',
    })
      .select('parkingSlot checkInTime expectedDurationHours')
      .lean(),
  ]);

  if (overlappingBooking) {
    return {
      type: 'booking',
      message: 'Xe này đã có lượt đặt chỗ trùng khung giờ. Mỗi biển số chỉ có thể đỗ một chỗ trong cùng thời điểm.',
      conflict: overlappingBooking,
    };
  }

  // Expected duration is only an estimate. Preflight must match final commit:
  // any active session means the vehicle has not physically checked out yet.
  if (activeSessions.length > 0) {
    return {
      type: 'session',
      message: 'Xe này đang ở trong bãi và chưa check-out. Chưa thể tạo booking mới.',
      conflict: activeSessions[0],
    };
  }

  return null;
};

const buildEarlyArrivalPolicyNotice = async (start, now = new Date()) => {
  const minutesUntilStart = Math.ceil((start.getTime() - now.getTime()) / 60000);
  if (minutesUntilStart < 0) return null;
  const { rule, policyVersionId } = await getEffectiveEarlyArrivalPolicy(now);
  let previousLimit = rule.graceMinutes;
  const tiers = [
    {
      tier: 'GRACE', minMinutes: 0, maxMinutes: rule.graceMinutes,
      feeType: 'free', feeValue: 0,
    },
    ...rule.tiers.map((tier, index) => {
      const normalized = {
        tier: 'CUSTOM', tierIndex: index,
        minMinutes: previousLimit + 1,
        maxMinutes: tier.upToMinutes,
        feeType: tier.feeType,
        feeValue: tier.value,
      };
      if (tier.upToMinutes !== null) previousLimit = tier.upToMinutes;
      return normalized;
    }),
  ];
  return {
    minutesUntilStart,
    settlementTiming: 'CHECKOUT',
    graceMinutes: rule.graceMinutes,
    roundingStep: rule.roundingStep,
    policyVersionId,
    tiers,
  };
};

const findAdjacentBookingNotice = async ({ userId, licensePlate, start, end, now = new Date() }) => {
  const candidates = await Booking.find({
    userId,
    licensePlate,
    status: { $in: BOOKING_STATUSES_THAT_BLOCK_SLOT },
    $or: [
      { scheduledEnd: start },
      { scheduledStart: end },
    ],
  })
    .select('_id floorId parkingSlot scheduledStart scheduledEnd status')
    .lean();

  const adjacent = candidates
    .map((booking) => {
      const existingStart = new Date(booking.scheduledStart);
      const existingEnd = new Date(booking.scheduledEnd);
      const relation = existingEnd <= start ? 'AFTER_EXISTING' : 'BEFORE_EXISTING';
      const gapMs = relation === 'AFTER_EXISTING'
        ? start.getTime() - existingEnd.getTime()
        : existingStart.getTime() - end.getTime();
      return { booking, relation, gapMinutes: Math.max(0, Math.ceil(gapMs / 60000)) };
    })
    .filter((item) => item.gapMinutes === 0)
    .sort((a, b) => a.gapMinutes - b.gapMinutes)[0];

  if (!adjacent) return null;
  const { booking, relation, gapMinutes } = adjacent;
  const existingStart = new Date(booking.scheduledStart);
  const existingEnd = new Date(booking.scheduledEnd);
  const { rule: earlyArrivalRule } = await getEffectiveEarlyArrivalPolicy(now);
  // Adjacent merge ranges touch exactly, so only the newly added interval must
  // be free. Unlike a standalone extension, a merge has no post-booking buffer.
  const mergeAvailabilityStart = relation === 'AFTER_EXISTING' ? existingEnd : start;
  const mergeAvailabilityEnd = relation === 'AFTER_EXISTING' ? end : existingStart;
  const slotAvailability = await earlyCheckInService.checkSlotAvailabilityForWindow(
    booking.floorId,
    booking.parkingSlot,
    mergeAvailabilityStart,
    mergeAvailabilityEnd,
    booking._id,
    { ignoreUntrackedPhysical: true },
  );

  return {
    existingBookingId: String(booking._id),
    existingSlot: normalizeSlotCode(booking.parkingSlot),
    existingFloorId: String(booking.floorId),
    existingStart: booking.scheduledStart,
    existingEnd: booking.scheduledEnd,
    relation,
    gapMinutes,
    isSameSlotAvailable: slotAvailability.available,
    sameSlotUnavailableReason: slotAvailability.reason,
    mergeAvailabilityStart,
    mergeAvailabilityEnd,
    graceEntryTime: relation === 'BEFORE_EXISTING'
      ? new Date(existingStart.getTime() - earlyArrivalRule.graceMinutes * 60 * 1000)
      : null,
    requiresMoveConfirmation: !slotAvailability.available,
    requiresGraceMoveNotice: relation === 'BEFORE_EXISTING' && gapMinutes <= earlyArrivalRule.graceMinutes,
    earlyArrivalGraceMinutes: earlyArrivalRule.graceMinutes,
  };
};

const assertAdjacentBookingAcknowledgement = async ({
  userId, licensePlate, floorId, parkingSlot, start, end, acknowledgement,
}) => {
  const notice = await findAdjacentBookingNotice({ userId, licensePlate, start, end });
  if (!notice) return null;
  const selectedSameSlot = String(floorId) === String(notice.existingFloorId)
    && normalizeSlotCode(parkingSlot) === notice.existingSlot;
  if (selectedSameSlot && notice.isSameSlotAvailable) return notice;
  if (selectedSameSlot) {
    throw Object.assign(new Error(`Ô ${notice.existingSlot} không còn trống trong khung giờ mới. Vui lòng chọn ô khác.`), {
      statusCode: 409,
      code: 'ADJACENT_BOOKING_CHANGED',
      data: { adjacentBookingNotice: notice },
    });
  }

  const acknowledgementMatches = acknowledgement
    && String(acknowledgement.existingBookingId) === String(notice.existingBookingId)
    && acknowledgement.relation === notice.relation
    && acknowledgement.acknowledgedMoveRequired === true;
  if (!acknowledgementMatches) {
    throw Object.assign(new Error(
      `Booking liền kề đang dùng ô ${notice.existingSlot}. Vui lòng xác nhận việc di chuyển xe trước khi chọn ô khác.`
    ), {
      statusCode: 409,
      code: acknowledgement ? 'ADJACENT_BOOKING_CHANGED' : 'ADJACENT_BOOKING_MOVE_CONFIRMATION_REQUIRED',
      data: { adjacentBookingNotice: notice },
    });
  }
  return notice;
};

// Read-only preflight for the time/vehicle step. Never return another booking's details.
exports.validateBookingVehicle = async (req, res, next) => {
  try {
    const { vehicleId, licensePlate, startTime, endTime } = req.body;
    const { start, end } = validateBookingTimeRange(startTime, endTime);
    const plate = await resolveLicensePlate(req.user._id, { vehicleId, licensePlate });
    const conflict = await findVehicleUsageConflict({ licensePlate: plate, start, end });
    if (conflict) {
      return res.status(409).json({ success: false, code: conflict.type === 'booking' ? 'VEHICLE_BOOKING_OVERLAP' : 'VEHICLE_SESSION_OVERLAP', message: conflict.message });
    }
    const [adjacentBookingNotice, earlyArrivalPolicy] = await Promise.all([
      findAdjacentBookingNotice({ userId: req.user._id, licensePlate: plate, start, end }),
      buildEarlyArrivalPolicyNotice(start),
    ]);
    return res.json({
      success: true,
      data: {
        available: true,
        adjacentBookingNotice,
        earlyArrivalPolicy,
      },
    });
  } catch (error) {
    next(error);
  }
};

const getBookingServices = async (bookingIds) => {
  const services = await BookingService.find({ bookingId: { $in: bookingIds } })
    .sort({ createdAt: 1 })
    .lean();

  return services.reduce((acc, service) => {
    const key = String(service.bookingId);
    acc[key] = acc[key] || [];
    acc[key].push(service);
    return acc;
  }, {});
};

const emitBookingChanged = (app, booking, extra = {}) => {
  if (!app || !booking?.userId) return;

  const io = app.get('io');
  if (!io) return;

  emitToUser(io, booking.userId, 'booking:changed', {
    bookingId: String(booking._id),
    status: booking.status,
    slotCode: booking.parkingSlot,
    floorId: booking.floorId ? String(booking.floorId) : null,
    ...extra,
  });
};

const findOwnedBooking = (bookingId, user) => {
  const query = { _id: bookingId };
  if (!['admin', 'staff'].includes(user?.role)) {
    query.userId = user?._id;
  }
  return Booking.findOne(query);
};

exports.getAvailableSlots = async (req, res, next) => {
  try {
    const { startTime, endTime } = req.query;
    // Mobile can browse without a range. Generated defaults must also follow
    // the shared 15-minute policy; explicit inputs still receive validation.
    const defaultStart = roundUpToBookingStep(new Date());
    const effectiveStart = startTime || defaultStart.toISOString();
    const effectiveEnd = endTime || new Date(new Date(effectiveStart).getTime() + 60 * 60 * 1000);
    const { start, end } = validateBookingTimeRange(effectiveStart, effectiveEnd, {
      requireFuture: false,
      minMinutes: 0,
      requireStepAlignment: false,
    });
    const availability = await getAvailableSlotsForRange(start, end, req.user?._id, {
      allowExpectedSessionCheckout: true,
      includeOwnedDedicatedSlots: false,
      withRestrictions: true,
      withDiagnostics: req.query.bookingSource === 'AI_QUICK',
    });

    res.status(200).json({
      success: true,
      data: {
        startTime: start,
        endTime: end,
        count: availability.slots.length,
        slots: availability.slots,
        restrictedSlots: availability.restrictedSlots,
        ...(availability.unavailableSlots ? { unavailableSlots: availability.unavailableSlots } : {}),
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Tạo mới đặt chỗ (Booking)
 * @route   POST /api/bookings
 * @access  Private (Customer)
 */
exports.createBooking = async (req, res, next) => {
  let idempotencyKey = '';
  let idempotencyRequestHash = null;
  try {
    const { vehicleId, floorId, scheduledStart, scheduledEnd, paymentMethod, voucherId } = req.body;
    const parkingSlot = normalizeSlotCode(req.body.parkingSlot ?? '');
    const userId = req.user._id;
    idempotencyKey = String(req.get('Idempotency-Key') || '').trim();
    idempotencyRequestHash = idempotencyKey ? buildBookingRequestHash(req.body) : null;

    if (idempotencyKey.length > 128) {
      return res.status(400).json({ success: false, message: 'Idempotency-Key is too long' });
    }

    if (idempotencyKey) {
      const existingBooking = await Booking.findOne({ userId, idempotencyKey });
      if (existingBooking) {
        if (existingBooking.idempotencyRequestHash !== idempotencyRequestHash) {
          return res.status(409).json({
            success: false,
            code: 'IDEMPOTENCY_KEY_REUSED',
            message: 'Idempotency-Key đã được dùng cho một yêu cầu khác',
          });
        }
        return res.status(200).json({
          success: true,
          replayed: true,
          message: 'Booking đã được tạo trước đó',
          data: { booking: existingBooking },
        });
      }
    }

    if (!vehicleId || !floorId || !parkingSlot || !scheduledStart || !scheduledEnd || !paymentMethod) {
      return res.status(400).json({ success: false, message: 'Thiếu thông tin bắt buộc' });
    }

    // Kiểm tra giới hạn số lượng đơn PENDING (chống spam đơn VietQR ảo)
    const pendingBookingsCount = await Booking.countDocuments({ userId, status: 'PENDING' });
    if (pendingBookingsCount >= MAX_PENDING_BOOKINGS_PER_USER) {
      return res.status(400).json({
        success: false,
        code: 'TOO_MANY_PENDING_BOOKINGS',
        message: `Bạn đang có ${pendingBookingsCount} đơn đặt chỗ chưa thanh toán. Vui lòng thanh toán hoặc hủy bớt trước khi tạo đơn mới.`,
      });
    }

    // Kiểm tra giới hạn số lượng booking đang hoạt động/sắp tới (chống ôm chỗ)
    const activeBookingsCount = await Booking.countDocuments({
      userId,
      status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
      scheduledEnd: { $gt: new Date() },
    });
    if (activeBookingsCount >= MAX_ACTIVE_BOOKINGS_PER_USER) {
      return res.status(400).json({
        success: false,
        code: 'MAX_ACTIVE_BOOKINGS_EXCEEDED',
        message: `Bạn chỉ được có tối đa ${MAX_ACTIVE_BOOKINGS_PER_USER} lượt đặt chỗ đang hoạt động hoặc sắp tới cùng một lúc.`,
      });
    }

    await assertPublishedSlot(floorId, parkingSlot);

    // 1. Kiểm tra xe đăng ký
    const vehicle = await Vehicle.findOne({ _id: vehicleId, owner: userId, status: 'approved' });
    if (!vehicle) {
      return res.status(404).json({ success: false, message: 'Your valid vehicle not found' });
    }

    // 2. Validate thời gian
    const { start, end, durationMinutes } = validateBookingTimeRange(scheduledStart, scheduledEnd);
    const durationHours = durationMinutes / 60;

    await assertAdjacentBookingAcknowledgement({
      userId,
      licensePlate: normalizeLicensePlate(vehicle.licensePlate),
      floorId,
      parkingSlot,
      start,
      end,
      acknowledgement: req.body.adjacentBookingAcknowledgement,
    });

    // 3. Kiểm tra chồng lấn Booking của chính chiếc xe này
    const overlappingBooking = await Booking.findOne(buildVehicleBookingOverlapQuery({
      vehicleId,
      licensePlate: vehicle.licensePlate,
      start,
      end,
    }));

    if (overlappingBooking) {
      const overlapError = vehicleBookingOverlapError({
        booking: overlappingBooking,
        licensePlate: vehicle.licensePlate,
        userId,
        vehicleId,
      });
      return res.status(overlapError.statusCode).json({
        success: false,
        code: overlapError.code,
        message: overlapError.message,
        data: overlapError.data,
      });
    }

    // 3.0. Kiểm tra xe có đang ở trong bãi không
    try {
      await assertVehicleNotInLot({
        Session,
        licensePlate: vehicle.licensePlate,
        start,
      });
    } catch (vehicleLotErr) {
      return res.status(vehicleLotErr.statusCode || 400).json({
        success: false,
        code: vehicleLotErr.code || 'VEHICLE_CURRENTLY_PARKED',
        message: vehicleLotErr.message,
      });
    }

    // 3.1. Kiểm tra VIP
    const restriction = await findVipRegisteredVehicleBookingRestriction({
      userId,
      licensePlate: vehicle.licensePlate,
      floorId,
      slotCode: parkingSlot,
      start,
      end
    });
    if (restriction) {
      return res.status(400).json({ success: false, code: 'VIP_BOOKING_RESTRICTED', message: vipBookingRestrictionMessage(restriction, vehicle.licensePlate) });
    }

    // 3.5. Kiểm tra ô đỗ có thuộc Subscription (Gói tháng/năm) không
    const subscriptionInfo = await findActiveSlotOwnership({
      floorId,
      slotCode: parkingSlot,
      at: start,
    });

    if (subscriptionInfo) {
      if (subscriptionInfo.ownerId.toString() !== userId.toString()) {
        return res.status(400).json({ success: false, message: 'This parking slot is registered under a fixed subscription and cannot be booked.' });
      } else if (vehicle.status !== 'approved') {
        return res.status(400).json({ success: false, message: 'Only approved vehicles can book your VIP slot.' });
      }
    }
    if (subscriptionInfo?.vehicleId) {
      return res.status(409).json({
        success: false,
        message: 'Use the vehicle-bound membership check-in for this reserved space; advance booking coverage is not supported.',
      });
    }

    // 3.6. Kiểm tra ô đỗ có bị người khác Booking trùng giờ không
    const slotOverlapBooking = await Booking.findOne({
      floorId,
      parkingSlot,
      status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
      scheduledStart: { $lt: end },
      scheduledEnd: { $gt: start }
    });
    if (slotOverlapBooking) {
      return res.status(400).json({ success: false, message: 'This slot is already booked for your selected time.' });
    }

    // 3.7. Kiểm tra ô đỗ có đang có xe thực tế đỗ và chưa rời bãi không
    const activeSlotSession = await Session.findOne({
      floorId,
      parkingSlot: normalizeSlotCode(parkingSlot),
      status: 'active',
    });
    if (activeSlotSession) {
      const slotExit = expectedSessionCheckout(activeSlotSession, new Date());
      if (!slotExit || slotExit > start) {
        return res.status(400).json({ success: false, message: 'This slot is currently occupied or unavailable.' });
      }
    }

    await authorizeSlotReservation({
      floorId,
      slotCode: parkingSlot,
      userId,
      vehicleId: vehicle._id,
      licensePlate: vehicle.licensePlate,
      at: start,
      end,
      purpose: 'booking',
    });

    // 4. Tính toán phí trước dựa trên pricingEngine
    const pricing = await pricingEngine.calculatePrice(start, end);
    let prepaidAmount = pricing.finalTotal;

    if (subscriptionInfo && !subscriptionInfo.vehicleId
      && subscriptionInfo.ownerId.toString() === userId.toString()) {
      prepaidAmount = 0;
    }


    const selectedIds = normalizeServiceIds(req.body.services || req.body.serviceIds || []);
    const selectedServices = await require('../models/Service').find({ _id: { $in: selectedIds }, isActive: true }).lean();
    if (selectedServices.length !== selectedIds.length) throw Object.assign(new Error('Selected service is unavailable'), { statusCode: 400 });
    const selectedLines = selectedServices.map(service => ({
      serviceId: service._id,
      serviceName: service.name, price: service.price, timeCost: service.timeCost || 30
    }));
    prepaidAmount += selectedLines.reduce((sum, line) => sum + line.price, 0);
    const baseTotal = prepaidAmount;
    const persistServices = async (session) => {
      const voucher = newBooking.paymentBreakdownSnapshot?.voucherId
        ? await require('../models/UserVoucher').findById(newBooking.paymentBreakdownSnapshot.voucherId).session(session).lean() : null;
      const paidLines = allocateServiceCharges(selectedLines, baseTotal, newBooking.prepaidAmount,
        voucher?.benefitSnapshot?.type === 'FREE_SERVICE' ? voucher.benefitSnapshot.serviceId : null);
      const serviceAmount = paidLines.reduce((sum, line) => sum + line.price, 0);
      newBooking.paymentBreakdownSnapshot = {
        ...(newBooking.paymentBreakdownSnapshot?.toObject?.() || newBooking.paymentBreakdownSnapshot),
        parkingAmount: newBooking.prepaidAmount - serviceAmount, serviceAmount,
        totalAmount: newBooking.prepaidAmount,
      };
      for (const line of paidLines) await BookingService.updateOne(
        { bookingId: newBooking._id, serviceId: line.serviceId },
        { $setOnInsert: { bookingId: newBooking._id, ...line } }, { upsert: true, session });
    };

    // 5. Khởi tạo đặt chỗ
    const newBooking = new Booking({
      userId,
      vehicleId,
      licensePlate: vehicle.licensePlate,
      floorId,
      parkingSlot,
      scheduledStart: start,
      scheduledEnd: end,
      durationHours: pricing.durationHours,
      prepaidAmount,
      paymentMethod,
      idempotencyKey: idempotencyKey || undefined,
      idempotencyRequestHash: idempotencyRequestHash || undefined,
      status: 'PENDING',
      paymentBreakdownSnapshot: {
        dynamicMultiplier: 1,
        promotionMultiplier: 1,
        promotion: null,
        busynessScore: null,
        pricePolicies: pricing.appliedPolicies || [],
        adjustedTotal: prepaidAmount,
      },
    });

    if (paymentMethod === 'wallet') {
      // Thanh toán qua Ví
      // Trừ tiền
      const paymentSession = await mongoose.startSession();
      try {
        paymentSession.startTransaction();
        const blockedUntil = await reserveBookingCreation(req.user, paymentSession);
        if (blockedUntil) {
          await paymentSession.commitTransaction();
          return sendBookingCreationLimit(res, blockedUntil);
        }
        await assertPublishedSlot(floorId, parkingSlot, paymentSession);
        await assertBookingSlotAvailable({
          floorId,
          slotCode: parkingSlot,
          userId,
          vehicleId: vehicle._id,
          licensePlate: vehicle.licensePlate,
          start, end, checkCartHolds: true,
          session: paymentSession,
        });
        if (voucherId) {
          await voucherService.validateAndApplyVoucher({
            voucherId,
            booking: newBooking,
            serviceIds: selectedIds,
            session: paymentSession,
          });
          prepaidAmount = newBooking.prepaidAmount;
        }
        if (prepaidAmount > 0) await walletService.debitWallet(
          userId,
          prepaidAmount,
          `Payment for Parking Slot ${parkingSlot} - Vehicle ${vehicle.licensePlate}`,
          {
            refSource: 'booking',
            refSourceId: newBooking._id,
            idempotencyKey: `booking:${newBooking._id}:initial-payment`,
            session: paymentSession,
          }
        );

        await persistServices(paymentSession);
        newBooking.status = 'PAID';
        await attachPaidBookingSnapshots(newBooking, {
          parkingAmount: newBooking.paymentBreakdownSnapshot.parkingAmount,
          serviceAmount: newBooking.paymentBreakdownSnapshot.serviceAmount,
          source: 'calculated',
          dynamicMultiplier: 1,
          busynessScore: null,
          adjustedTotal: prepaidAmount,
          session: paymentSession,
        });
        await voucherService.markVoucherUsed({
          bookingId: newBooking._id,
          session: paymentSession,
        });
        await paymentSession.commitTransaction();
        notifyBookingPaidSafely(newBooking, req.app);
        queuePaidBookingRewards(newBooking._id, req.app);
      } catch (error) {
        await paymentSession.abortTransaction();
        throw error;
      } finally {
        await paymentSession.endSession();
      }

      // Gửi thông báo
      notifTriggers.notifyBookingSuccess(req.app, userId, {
        bookingId: newBooking._id.toString(),
        slotInfo: `${parkingSlot}`
      }).catch(err => console.error('Error sending notifyBookingSuccess:', err));

    } else if (paymentMethod === 'vietqr') {
      const blockedUntil = await mongoose.connection.transaction(async (reservationSession) => {
        const retryAt = await reserveBookingCreation(req.user, reservationSession);
        if (retryAt) return retryAt;
        await assertPublishedSlot(floorId, parkingSlot, reservationSession);
        await assertBookingSlotAvailable({
          floorId,
          slotCode: parkingSlot,
          userId,
          vehicleId: vehicle._id,
          licensePlate: vehicle.licensePlate,
          start, end, includePending: true, checkCartHolds: true,
          session: reservationSession,
        });
        if (voucherId) {
          await voucherService.validateAndApplyVoucher({
            voucherId, booking: newBooking, serviceIds: selectedIds, session: reservationSession,
          });
        }
        prepaidAmount = newBooking.prepaidAmount;
        if (prepaidAmount > 0) await directBookingPayment.reserveHold(newBooking, reservationSession);
        await persistServices(reservationSession);
        if (prepaidAmount > 0) {
          await newBooking.save({ session: reservationSession });
        } else {
          newBooking.status = 'PAID';
          await attachPaidBookingSnapshots(newBooking, {
            parkingAmount: 0, serviceAmount: 0, source: 'calculated', session: reservationSession,
          });
          await voucherService.markVoucherUsed({ bookingId: newBooking._id, session: reservationSession });
        }
        return null;
      });
      if (blockedUntil) return sendBookingCreationLimit(res, blockedUntil);
      if (prepaidAmount === 0) {
        notifyDirectBookingPaid(newBooking, req.app);
      } else {
        const clientUrl = getPrimaryClientUrl();
        const paymentData = {
          orderCode: newBooking.vietqrOrderCode,
          amount: prepaidAmount,
          expiredAt: Math.floor(newBooking.vietqrExpiresAt.getTime() / 1000),
          description: `VALO Booking`,
          returnUrl: `${clientUrl}/customer/booking`,
          cancelUrl: `${clientUrl}/customer/booking?cancel=true`,
          items: [
            {
              name: `Booking Slot ${parkingSlot} Vehicle ${vehicle.licensePlate}`,
              quantity: 1,
              price: prepaidAmount,
            },
          ],
        };

        let paymentLink;
        try {
          paymentLink = await ensurePaymentLink(paymentData);
        } catch (error) {
          await directBookingPayment.close(newBooking._id, req.app);
          throw error;
        }

        newBooking.vietqrPaymentLinkId = paymentLink.paymentLinkId;
        newBooking.vietqrCheckoutUrl = paymentLink.checkoutUrl; // Store temporary for response
        newBooking.vietqrQrCode = paymentLink.qrCode; // Store temporary for response
        await newBooking.save();
        req.app.get('io')?.emit('parking:slots_updated');
      }
    } else {
      return res.status(400).json({ success: false, message: 'Invalid payment method' });
    }

    try {
      const contract = await contractService.generateContract(newBooking._id);
      if (contract) {
        newBooking.contractId = contract._id;
        await newBooking.save(); // Save again with contractId
        if (contract.status === 'DRAFT') {
          await contractService.activateContract(contract._id, req.app);
        }
      }
    } catch (contractError) {
      console.error(`[Contract] Auto-generation failed for booking ${newBooking._id}:`, contractError.message);
    }

    const bookingServices = await BookingService.find({ bookingId: newBooking._id }).lean();

    emitBookingChanged(req.app, newBooking, { action: 'created' });

    if (newBooking.status === 'PAID') {
      return res.status(201).json({
        success: true,
        message: 'Đặt chỗ thành công',
        data: {
          booking: newBooking,
          services: bookingServices
        },
      });
    } else {
      return res.status(201).json({
        success: true,
        message: 'VietQR payment request created',
        data: {
          bookingId: newBooking._id,
          orderCode: newBooking.vietqrOrderCode,
          expiresAt: newBooking.vietqrExpiresAt,
          amount: prepaidAmount,
          checkoutUrl: newBooking.vietqrCheckoutUrl,
          qrCode: newBooking.vietqrQrCode,
          services: bookingServices
        },
      });
    }
  } catch (error) {
    if (error?.code === 11000 && idempotencyKey) {
      const existingBooking = await Booking.findOne({
        userId: req.user._id,
        idempotencyKey,
      });
      if (existingBooking && existingBooking.idempotencyRequestHash === idempotencyRequestHash) {
        return res.status(200).json({
          success: true,
          replayed: true,
          message: 'Booking đã được tạo trước đó',
          data: { booking: existingBooking },
        });
      }
    }
    if (error.hasErrorLabel?.('TransientTransactionError')) {
      error.statusCode = 409;
      error.message = 'Booking availability changed concurrently. Please retry.';
    }
    console.error('Error in createBooking:', error);
    next(error);
  }
};

/**
 * @desc    Xác thực trạng thái thanh toán VietQR
 * @route   GET /api/bookings/status/:orderCode
 * @access  Private
 */
function notifyDirectBookingPaid(booking, app) {
  notifTriggers.notifyBookingSuccess(app, booking.userId, {
    bookingId: booking._id.toString(),
    slotInfo: booking.parkingSlot,
  }).catch(error => console.error('Failed to notify booking success:', error));
  notifyBookingPaidSafely(booking, app);
  queuePaidBookingRewards(booking._id, app);
  emitBookingChanged(app, booking, { action: 'paid' });
}

exports.reconcileDirectBookingPayments = (app) => directBookingPayment.reconcile(app, notifyDirectBookingPaid);

exports.checkVietQRStatus = async (req, res, next) => {
  try {
    const orderCode = Number(req.params.orderCode);
    const booking = await Booking.findOne({ vietqrOrderCode: orderCode, userId: req.user._id });
    if (!booking) {
      return res.status(404).json({ success: false, message: 'Corresponding booking not found' });
    }

    const result = await directBookingPayment.refresh(booking, req.app);
    if (result.transitioned) notifyDirectBookingPaid(result.booking, req.app);
    return res.json({
      success: true, status: result.booking.status, data: result.booking,
      ...(result.booking.vietqrWalletCreditId ? { paymentOutcome: 'WALLET_CREDITED' } : {}),
    });
  } catch (error) {
    next(error);
  }
};

exports.handleBookingWebhook = async (req, res, next) => {
  let webhookData;
  try {
    webhookData = await payos.webhooks.verify(req.body);
  } catch {
    return res.status(400).json({ message: 'Invalid signature' });
  }

  if (['Ma giao dich thu nghiem', 'VQRIO123'].includes(webhookData.description) || webhookData.code !== '00') {
    return res.json({ message: 'OK' });
  }

  try {
    const { orderCode, amount, paymentLinkId, reference } = webhookData;
    const servicePayment = await BookingServicePayment.findOne({
      orderCode: Number(orderCode), status: 'PENDING',
    });
    if (servicePayment) {
      await settleAdditionalServicesPayment(servicePayment, req.app);
      return res.json({ message: 'OK' });
    }
    const booking = await Booking.findOne({ vietqrOrderCode: Number(orderCode) });
    if (booking && !booking.paidAt && !booking.vietqrWalletCreditId && ['PENDING', 'CANCELLED'].includes(booking.status)) {
      const exactTransfer = booking.vietqrPaymentLinkId && paymentLinkId === booking.vietqrPaymentLinkId
        && Number(amount) === booking.prepaidAmount && reference;
      const payment = exactTransfer ? {
        status: 'PAID', id: paymentLinkId, orderCode, amount, amountPaid: amount,
        transactions: [{ reference, transactionDateTime: webhookData.transactionDateTime }],
      } : await payos.paymentRequests.get(Number(orderCode));
      const result = await directBookingPayment.settle(booking, payment, req.app);
      if (result.transitioned) notifyDirectBookingPaid(result.booking, req.app);
    }
    return res.json({ message: 'OK' });
  } catch (error) {
    return next(error);
  }
};

/**
 * @desc    Hủy Đặt chỗ trước giờ Check-in
 * @route   POST /api/bookings/:id/cancel
 * @access  Private (Customer)
 */
exports.cancelBooking = async (req, res, next) => {
  try {
    let booking = await Booking.findOne({ _id: req.params.id, userId: req.user._id });
    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking information not found' });
    }

    if (booking.status !== 'PAID') {
      return res.status(400).json({ success: false, message: 'Bookings can only be canceled when status is PAID' });
    }

    const now = new Date();
    if (booking.scheduledStart <= now) {
      return res.status(400).json({ success: false, message: 'Cannot cancel after the booking start time' });
    }

    // Hoàn tiền đặt chỗ vào Wallet (kể cả thanh toán trước đó bằng VietQR)
    const refundBreakdown = await bookingRefundService.quoteCancellation(booking, now);
    const settled = await bookingRefundService.settleBookingEvent({
      app: req.app,
      bookingId: booking._id,
      eventKey: `booking:${booking._id}:cancellation`,
      eventType: 'cancellation',
      calculation: refundBreakdown,
      description: `Refund cancelled booking ${booking._id}`,
      applyState: async ({ booking: currentBooking }) => {
        if (currentBooking.status !== 'PAID') {
          throw Object.assign(new Error('Booking is no longer cancellable'), {
            statusCode: 400,
          });
        }
        currentBooking.status = 'CANCELLED';
      },
    });

    booking.status = 'CANCELLED';

    // Kiểm tra lạm dụng hủy đặt chỗ liên tục (> 5 lần/ngày)
    const abuseDetectionService = require('../services/abuseDetectionService');
    abuseDetectionService.checkCancellationAbuse(req.user._id, req.app).catch(err => {
      console.error('[AbuseDetection] Error checking cancellation abuse:', err.message);
    });

    // Gửi thông báo hủy thành công
    notifTriggers.notifyBookingCancelled(req.app, req.user._id, {
      bookingId: booking._id.toString(),
      slotInfo: booking.parkingSlot,
      reason: 'Khách yêu cầu hủy đặt chỗ'
    }).catch(err => console.error('Failed to notify cancel:', err));

    notifyBookingCancelledSafely(booking, req.app);

    const payoutSuppressed = settled.settlement.payoutStatus === 'suppressed';
    res.status(200).json({
      success: true,
      message: payoutSuppressed
        ? 'Hủy đặt chỗ thành công; khoản hoàn dưới mức giao dịch tối thiểu nên chưa được cộng vào ví'
        : 'Booking canceled successfully, the prepaid amount has been refunded to your wallet',
      data: {
        ...settled.booking.toObject(),
        refundAmount: refundBreakdown.refundAmount,
        refundBreakdown: {
          ...refundBreakdown,
          payoutStatus: settled.settlement.payoutStatus,
          suppressionReason: settled.settlement.suppressionReason,
        },
      },
    });
  } catch (error) {
    console.error('Error cancelBooking:', error);
    next(error);
  }
};

exports.quoteBookingTimeModification = async (req, res, next) => {
  try {
    if (!supportsBookingTimeModification(req.body?.bookingSource, req.body?.expectedPreviousEnd)) {
      return res.status(404).json({ success: false, message: 'Not found' });
    }
    const booking = await Booking.findOne({ _id: req.params.id, userId: req.user._id });
    const quote = await quoteBookingTimeModification({
      booking,
      userId: req.user._id,
      newStart: req.body?.newStart,
      newEnd: req.body?.newEnd,
      expectedPreviousEnd: req.body?.expectedPreviousEnd,
      bookingSource: req.body.bookingSource,
    });
    if (req.body?.expectedPreviousEnd !== undefined) {
      await assertBookingTimeChangeAvailable(booking, quote.availabilityStart, quote.end, null, true);
    }
    res.status(200).json({ success: true, data: quote });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false, message: error.message, code: error.code,
      });
    }
    next(error);
  }
};

/**
 * @desc    Chỉnh sửa thời gian đặt chỗ từ Booking nhanh bằng AI
 * @route   PUT /api/bookings/:id/ai-time
 * @access  Private (Customer)
 */
async function assertBookingTimeChangeAvailable(
  booking, start, end, session, isContinuation = false, { adjacentMerge = false } = {},
) {
  await assertBookingSlotAvailable({
    floorId: booking.floorId, slotCode: booking.parkingSlot, userId: booking.userId,
    vehicleId: booking.vehicleId, licensePlate: booking.licensePlate,
    start, end, bookingId: booking._id, purpose: 'booking_time_change', checkCartHolds: true, session,
  });
  if (isContinuation) {
    await assertPublishedSlot(booking.floorId, booking.parkingSlot, session);
    const slot = await Slot.findOne({
      floorID: booking.floorId, slotNumber: booking.parkingSlot,
    }).select('status retired aiObservation').collation({ locale: 'en', strength: 2 }).session(session).lean();
    if (!slot || slot.retired || slot.status === 'maintenance') {
      throw Object.assign(new Error('The original parking space is closed or under maintenance.'), {
        statusCode: 409, code: 'BOOKING_CONTINUATION_SLOT_UNAVAILABLE',
      });
    }
    const occupants = await Session.find({
      floorId: booking.floorId, parkingSlot: booking.parkingSlot, status: 'active',
    }).select('bookingId checkInTime expectedDurationHours').collation({ locale: 'en', strength: 2 }).session(session).lean();
    const now = new Date();
    const conflictingOccupant = occupants.some((occupant) => {
      if (String(occupant.bookingId) === String(booking._id)) return false;
      const checkout = expectedSessionCheckout(occupant, now);
      return !checkout || checkout > start;
    });
    const untrackedOccupant = occupants.length === 0 && start <= new Date(+now + 2 * 3600000)
      && (slot.status === 'occupied' || slot.aiObservation?.occupied || slot.aiObservation?.sessionId
        || ['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE'].includes(slot.aiObservation?.violationType));
    if (conflictingOccupant || (!adjacentMerge && untrackedOccupant)) {
      throw Object.assign(new Error('The original parking space is occupied for the extension.'), {
        statusCode: 409, code: 'BOOKING_CONTINUATION_SLOT_UNAVAILABLE',
      });
    }
  }
}

const extensionResponseError = (res, error) => res.status(error.statusCode || 400).json({
  success: false,
  message: error.message,
  ...(error.code ? { code: error.code } : {}),
});

async function assertExtensionAvailable(booking, quote, session) {
  const availabilityStart = quote.direction === 'PREPEND' ? quote.newStart : quote.previousEnd;
  const availabilityEnd = quote.direction === 'PREPEND'
    ? quote.previousStart
    : quote.operation === ADJACENT_MERGE_OPERATION
      ? quote.newEnd
      : new Date(+quote.newEnd + EXTENSION_SLOT_BUFFER_MINUTES * 60000);
  await assertBookingTimeChangeAvailable(
    booking, availabilityStart, availabilityEnd, session, true,
    { adjacentMerge: quote.operation === ADJACENT_MERGE_OPERATION },
  );
}

exports.quoteBookingExtension = async (req, res, next) => {
  try {
    const booking = await Booking.findOne({ _id: req.params.id, userId: req.user._id });
    const quote = await quoteBookingExtension({
      booking,
      userId: req.user._id,
      newStart: req.body?.newStart,
      newEnd: req.body?.newEnd,
      expectedPreviousStart: req.body?.expectedPreviousStart,
      expectedPreviousEnd: req.body?.expectedPreviousEnd,
      operation: req.body?.operation,
      adjacentStart: req.body?.adjacentStart,
      adjacentEnd: req.body?.adjacentEnd,
    });
    await assertExtensionAvailable(booking, quote, null);
    return res.json({ success: true, data: quote });
  } catch (error) {
    if (error.statusCode) return extensionResponseError(res, error);
    return next(error);
  }
};

exports.extendBooking = async (req, res, next) => {
  const idempotencyKey = typeof req.body?.idempotencyKey === 'string'
    ? req.body.idempotencyKey.trim()
    : '';
  if (!idempotencyKey || idempotencyKey.length > 128) {
    return res.status(400).json({
      success: false, code: 'BOOKING_EXTENSION_IDEMPOTENCY_REQUIRED',
      message: 'A valid extension idempotency key is required.',
    });
  }

  let dbSession;
  try {
    let booking = await Booking.findOne({ _id: req.params.id, userId: req.user._id });
    if (!booking) return res.status(404).json({ success: false, code: 'BOOKING_NOT_FOUND', message: 'Booking not found' });

    const replay = booking.extensionHistory?.find((item) => item.idempotencyKey === idempotencyKey);
    if (replay) {
      if ((req.body?.expectedPreviousStart !== undefined && replay.previousStart
        && +new Date(replay.previousStart) !== +new Date(req.body.expectedPreviousStart))
        || (req.body?.newStart !== undefined && replay.newStart
          && +new Date(replay.newStart) !== +new Date(req.body.newStart))
        || +new Date(replay.previousEnd) !== +new Date(req.body?.expectedPreviousEnd)
        || +new Date(replay.newEnd) !== +new Date(req.body?.newEnd)
        || (req.body?.operation && replay.operation !== req.body.operation)) {
        return res.status(409).json({
          success: false, code: 'BOOKING_EXTENSION_IDEMPOTENCY_CONFLICT',
          message: 'This idempotency key was already used for a different extension.',
        });
      }
      return res.json({ success: true, replayed: true, data: booking });
    }

    const quote = await quoteBookingExtension({
      booking,
      userId: req.user._id,
      newStart: req.body?.newStart,
      newEnd: req.body?.newEnd,
      expectedPreviousStart: req.body?.expectedPreviousStart,
      expectedPreviousEnd: req.body?.expectedPreviousEnd,
      operation: req.body?.operation,
      adjacentStart: req.body?.adjacentStart,
      adjacentEnd: req.body?.adjacentEnd,
    });
    if (Number(req.body?.expectedExtraAmount) !== quote.extraAmount) {
      return res.status(409).json({
        success: false, code: 'BOOKING_EXTENSION_PRICE_CHANGED',
        message: 'The extension fee changed. Please review a new quote.', data: quote,
      });
    }
    if (!quote.hasEnoughBalance) {
      return res.status(400).json({
        success: false, code: 'INSUFFICIENT_WALLET_BALANCE',
        message: 'Your wallet balance is too low for this extension.', data: quote,
      });
    }

    const expectedRevision = Number(booking.extensionRevision || 0);
    dbSession = await mongoose.startSession();
    dbSession.startTransaction();
    await assertExtensionAvailable(booking, quote, dbSession);
    await assertExtensionState(
      booking, quote.previousEnd, quote.newEnd, new Date(), dbSession,
      {
        newStart: quote.newStart, expectedPreviousStart: quote.previousStart,
        operation: req.body?.operation,
        adjacentStart: req.body?.adjacentStart,
        adjacentEnd: req.body?.adjacentEnd,
      },
    );

    if (quote.extraAmount > 0) {
      await walletService.debitWallet(
        req.user._id,
        quote.extraAmount,
        `Extension fee for booking slot ${booking.parkingSlot} - Vehicle ${booking.licensePlate}`,
        {
          refSource: 'booking', refSourceId: booking._id,
          idempotencyKey: `booking-extension:${booking._id}:${idempotencyKey}`,
          session: dbSession,
        }
      );
    }

    const paymentSnapshot = booking.paymentBreakdownSnapshot?.source
      ? (booking.paymentBreakdownSnapshot.toObject?.() || booking.paymentBreakdownSnapshot)
      : null;
    if (paymentSnapshot) {
      paymentSnapshot.parkingAmount = Math.max(0, Number(paymentSnapshot.parkingAmount || 0) + quote.extraAmount);
      paymentSnapshot.totalAmount = quote.newPrice;
      paymentSnapshot.adjustedTotal = paymentSnapshot.parkingAmount;
      if (paymentSnapshot.voucherId) paymentSnapshot.discountedTotal = quote.newPrice;
    }

    const updated = await Booking.findOneAndUpdate(
      {
        _id: booking._id, userId: req.user._id, status: booking.status,
        scheduledStart: quote.previousStart,
        scheduledEnd: quote.previousEnd,
        ...(expectedRevision === 0
          ? { $or: [{ extensionRevision: 0 }, { extensionRevision: { $exists: false } }] }
          : { extensionRevision: expectedRevision }),
        'extensionHistory.idempotencyKey': { $ne: idempotencyKey },
      },
      {
        $set: {
          scheduledStart: quote.newStart,
          scheduledEnd: quote.newEnd,
          durationHours: quote.durationHours,
          prepaidAmount: quote.newPrice,
          ...(paymentSnapshot ? { paymentBreakdownSnapshot: paymentSnapshot } : {}),
        },
        $inc: { extensionRevision: 1 },
        $push: {
          extensionHistory: {
            idempotencyKey, direction: quote.direction,
            ...(quote.operation ? { operation: quote.operation } : {}),
            previousStart: quote.previousStart, newStart: quote.newStart,
            previousEnd: quote.previousEnd, newEnd: quote.newEnd,
            extraAmount: quote.extraAmount, extendedAt: new Date(),
          },
        },
      },
      { new: true, runValidators: true, session: dbSession }
    );
    if (!updated) {
      throw Object.assign(new Error('The booking changed while extending. Please retry.'), {
        statusCode: 409, code: 'BOOKING_CONTINUATION_CHANGED',
      });
    }

    if (booking.status === 'ACTIVE') {
      const activeSession = await Session.findOne({
        bookingId: booking._id, status: 'active', checkOutTime: null,
      }).session(dbSession);
      if (!activeSession) {
        throw Object.assign(new Error('The active parking session has ended.'), {
          statusCode: 409, code: 'BOOKING_CONTINUATION_CHANGED',
        });
      }
      activeSession.expectedDurationHours = (+quote.newEnd - +activeSession.checkInTime) / 3600000;
      await activeSession.save({ session: dbSession });
    }

    await dbSession.commitTransaction();
    booking = updated;
    emitBookingChanged(req.app, booking);
    queuePaidBookingRewards(booking._id, req.app);
    const vietnamTimeRange = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false,
    });
    notifTriggers.notifyBookingExtended(req.app, booking.userId, {
      bookingId: String(booking._id),
      slotInfo: booking.parkingSlot,
      timeRange: `${vietnamTimeRange.format(booking.scheduledStart)} - ${vietnamTimeRange.format(booking.scheduledEnd)}`,
      direction: quote.direction,
      extensionRevision: booking.extensionRevision,
    }).catch(error => console.error('Failed to notify booking extension:', error));
    return res.json({ success: true, message: 'Booking extended successfully', data: booking });
  } catch (error) {
    if (dbSession?.inTransaction()) await dbSession.abortTransaction();
    if (error.statusCode) return extensionResponseError(res, error);
    return next(error);
  } finally {
    if (dbSession) await dbSession.endSession();
  }
};

exports.modifyAiBookingTime = async (req, res, next) => {
  try {
    const { newStart, newEnd, expectedNewPrice, expectedPreviousEnd, bookingSource } = req.body;
    if (!supportsBookingTimeModification(bookingSource, expectedPreviousEnd)) {
      return res.status(404).json({ success: false, message: 'Not found' });
    }
    let booking = await Booking.findOne({ _id: req.params.id, userId: req.user._id });

    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking not found' });
    }

    let modificationQuote;
    try {
      modificationQuote = await quoteBookingTimeModification({
        booking, userId: req.user._id, newStart, newEnd, expectedPreviousEnd, bookingSource,
      });
    } catch (quoteError) {
      return res.status(quoteError.statusCode || 400).json({
        success: false,
        message: quoteError.message,
        ...(quoteError.code ? { code: quoteError.code } : {}),
      });
    }
    const {
      start, end, availabilityStart, durationHours, newParkingAmount, newPrice, difference: diff,
    } = modificationQuote;
    const isContinuation = expectedPreviousEnd !== undefined;
    if ((isContinuation || expectedNewPrice !== undefined) && Number(expectedNewPrice) !== newPrice) {
      return res.status(409).json({
        success: false,
        code: 'BOOKING_MODIFICATION_PRICE_CHANGED',
        message: 'Chi phí sửa booking đã thay đổi. Vui lòng kiểm tra và xác nhận lại.',
        data: modificationQuote,
      });
    }
    if (!modificationQuote.hasEnoughBalance) {
      return res.status(400).json({
        success: false,
        message: `The new time incurs an additional fee of ${diff.toLocaleString()} VND, insufficient wallet balance. Please top up your wallet first.`,
        code: 'INSUFFICIENT_WALLET_BALANCE',
        data: modificationQuote,
      });
    }
    const expectedModificationCount = booking.modificationCount;

    let modificationSession = null;
    try {
      modificationSession = await mongoose.startSession();
      modificationSession.startTransaction();
      await assertBookingTimeChangeAvailable(booking, availabilityStart, end, modificationSession, isContinuation);
      if (isContinuation) {
        await assertBookingContinuation(booking, expectedPreviousEnd, end, new Date(), modificationSession);
      }
      if (diff > 0) {
        await walletService.debitWallet(
          req.user._id,
          diff,
          `Additional fee for modifying booking slot ${booking.parkingSlot} - Vehicle ${booking.licensePlate}`,
          {
            refSource: 'booking',
            refSourceId: booking._id,
            idempotencyKey: `booking:${booking._id}:modification:${booking.modificationCount + 1}`,
            session: modificationSession,
          }
        );
      } else if (diff < 0) {
        // Hoàn lại tiền thừa
        const refundAmount = Math.abs(diff);
        await walletService.creditWallet(
          req.user._id,
          refundAmount,
          'REFUND',
          `Refund for modifying booking slot ${booking.parkingSlot} - Vehicle ${booking.licensePlate}`,
          {
            refSource: 'booking',
            refSourceId: booking._id,
            idempotencyKey: `booking:${booking._id}:modification:${booking.modificationCount + 1}`,
            session: modificationSession,
          }
        );
      }

      booking.scheduledStart = start;
      booking.scheduledEnd = end;
      booking.durationHours = durationHours;
      booking.prepaidAmount = newPrice;
      if (booking.paymentBreakdownSnapshot?.source) {
        const serviceAmount = Math.min(
          Math.max(0, Number(booking.paymentBreakdownSnapshot.serviceAmount) || 0),
          newPrice
        );
        const existingPaymentSnapshot = booking.paymentBreakdownSnapshot.toObject?.()
          || booking.paymentBreakdownSnapshot;
        booking.paymentBreakdownSnapshot = {
          ...existingPaymentSnapshot,
          parkingAmount: newParkingAmount,
          serviceAmount,
          totalAmount: newPrice,
          source: booking.paymentBreakdownSnapshot.source,
          adjustedTotal: newParkingAmount,
          ...(booking.paymentBreakdownSnapshot.voucherId
            ? { discountedTotal: newPrice }
            : {}),
        };
      }
      const updatedBooking = await Booking.findOneAndUpdate(
        {
          _id: booking._id,
          userId: req.user._id,
          ...(expectedPreviousEnd === undefined
            ? { status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] } }
            : {
              status: booking.status,
              scheduledEnd: { $eq: new Date(expectedPreviousEnd), $gt: new Date() },
              floorId: booking.floorId,
              parkingSlot: booking.parkingSlot,
              licensePlate: booking.licensePlate,
            }),
          modificationCount: expectedModificationCount,
        },
        {
          $set: {
            scheduledStart: booking.scheduledStart,
            scheduledEnd: booking.scheduledEnd,
            durationHours: booking.durationHours,
            prepaidAmount: booking.prepaidAmount,
            ...(booking.paymentBreakdownSnapshot?.source
              ? { paymentBreakdownSnapshot: booking.paymentBreakdownSnapshot }
              : {}),
          },
          $inc: { modificationCount: 1 },
        },
        {
          new: true,
          runValidators: true,
          ...(modificationSession ? { session: modificationSession } : {}),
        }
      );
      if (!updatedBooking) {
        throw Object.assign(new Error('Booking was modified concurrently; please retry'), {
          statusCode: 409,
        });
      }
      if (isContinuation && booking.status !== 'PAID') {
        const activeSession = await Session.findOne({
          bookingId: booking._id, status: 'active', checkOutTime: null,
        }).session(modificationSession);
        if (!activeSession) {
          throw Object.assign(new Error('The vehicle is no longer in an active parking session.'), {
            statusCode: 409, code: 'BOOKING_CONTINUATION_CHANGED',
          });
        }
        activeSession.expectedDurationHours = (+end - +activeSession.checkInTime) / 3600000;
        await activeSession.save({ session: modificationSession });
      }
      booking = updatedBooking;
      if (modificationSession) {
        await modificationSession.commitTransaction();
      }
    } catch (error) {
      if (modificationSession) {
        await modificationSession.abortTransaction();
      }
      throw error;
    } finally {
      if (modificationSession) {
        await modificationSession.endSession();
      }
    }

    emitBookingChanged(req.app, booking);
    queuePaidBookingRewards(booking._id, req.app);
    res.status(200).json({
      success: true,
      message: 'Booking time updated successfully',
      data: booking,
    });
  } catch (error) {
    console.error('Error modifyBookingTime:', error);
    next(error);
  }
};

/**
 * @desc    Chỉnh sửa thời gian đặt chỗ trước khi Check-in
 * @route   PUT /api/bookings/:id/time
 * @access  Private (Customer)
 */
exports.modifyBookingTime = async (req, res, next) => {
  try {
    const { newStart, newEnd } = req.body;
    let booking = await Booking.findOne({ _id: req.params.id, userId: req.user._id });

    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking not found' });
    }

    if (booking.status !== 'PAID') {
      return res.status(400).json({ success: false, message: 'Booking time can only be edited before check-in' });
    }

    if (booking.modificationCount >= 3) {
      return res.status(400).json({ success: false, message: 'You have reached the limit of 3 modifications for this booking' });
    }

    const now = new Date();

    if (booking.status === 'PAID') {
      const timeBeforeStartOld = booking.scheduledStart.getTime() - now.getTime();
      if (timeBeforeStartOld < 30 * 60 * 1000) {
        return res.status(400).json({ success: false, message: 'Booking can only be modified at least 30 minutes before the original start time' });
      }
    }

    const start = booking.status === 'PAID' ? new Date(newStart) : booking.scheduledStart;
    const end = new Date(newEnd);

    if (booking.status === 'PAID' && start <= now) {
      return res.status(400).json({ success: false, message: 'New time must be in the future' });
    }

    const durationMs = end.getTime() - start.getTime();
    if (durationMs <= 0 || end <= now) {
      return res.status(400).json({ success: false, message: 'Invalid new end time' });
    }

    const durationHours = durationMs / (1000 * 60 * 60);
    if (durationHours < 1) {
      return res.status(400).json({ success: false, message: 'Thời lượng tổng cộng phải tối thiểu 1 giờ' });
    }

    const subscriptionInfo = await findActiveSlotOwnership({
      floorId: booking.floorId,
      slotCode: booking.parkingSlot,
      at: start,
    });
    if (subscriptionInfo && subscriptionInfo.ownerId.toString() !== booking.userId.toString()) {
      return res.status(400).json({ success: false, message: 'This slot is registered under a fixed subscription, cannot change to this time.' });
    }
    if (subscriptionInfo?.vehicleId) {
      return res.status(409).json({
        success: false,
        message: 'Use membership check-in for this vehicle-bound reserved space.',
      });
    }

    const slotOverlap = await Booking.findOne({
      _id: { $ne: booking._id },
      floorId: booking.floorId,
      parkingSlot: booking.parkingSlot,
      status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
      scheduledStart: { $lt: end },
      scheduledEnd: { $gt: start }
    });

    if (slotOverlap) {
      return res.status(400).json({ success: false, message: 'This slot already has another booking during the new time frame' });
    }

    const pricing = await pricingEngine.calculatePrice(start, end);
    const capturedDynamicMultiplier = Number(
      booking.paymentBreakdownSnapshot?.dynamicMultiplier || 1
    );
    const newPrice = Math.ceil((pricing.finalTotal * capturedDynamicMultiplier) / 1000) * 1000;
    const diff = newPrice - booking.prepaidAmount;
    const expectedModificationCount = booking.modificationCount;

    let modificationSession = null;
    try {
      if (diff > 0) {
        const wallet = await walletService.getOrCreateWallet(req.user._id);
        if (wallet.balance < diff) {
          return res.status(400).json({ success: false, message: `The new time incurs an additional fee of ${diff.toLocaleString()} VND, insufficient wallet balance. Please top up your wallet first.` });
        }
      }
      modificationSession = await mongoose.startSession();
      modificationSession.startTransaction();
      await assertBookingTimeChangeAvailable(booking, start, end, modificationSession);
      if (diff > 0) {
        await walletService.debitWallet(
          req.user._id,
          diff,
          `Additional fee for modifying booking slot ${booking.parkingSlot} - Vehicle ${booking.licensePlate}`,
          {
            refSource: 'booking',
            refSourceId: booking._id,
            idempotencyKey: `booking:${booking._id}:modification:${booking.modificationCount + 1}`,
            session: modificationSession,
          }
        );
      } else if (diff < 0) {
        const refundAmount = Math.abs(diff);
        await walletService.creditWallet(
          req.user._id,
          refundAmount,
          'REFUND',
          `Refund for modifying booking slot ${booking.parkingSlot} - Vehicle ${booking.licensePlate}`,
          {
            refSource: 'booking',
            refSourceId: booking._id,
            idempotencyKey: `booking:${booking._id}:modification:${booking.modificationCount + 1}`,
            session: modificationSession,
          }
        );
      }

      booking.scheduledStart = start;
      booking.scheduledEnd = end;
      booking.durationHours = pricing.durationHours;
      booking.prepaidAmount = newPrice;
      if (booking.paymentBreakdownSnapshot?.source) {
        const serviceAmount = Math.min(
          Math.max(0, Number(booking.paymentBreakdownSnapshot.serviceAmount) || 0),
          newPrice
        );
        const existingPaymentSnapshot = booking.paymentBreakdownSnapshot.toObject?.()
          || booking.paymentBreakdownSnapshot;
        booking.paymentBreakdownSnapshot = {
          ...existingPaymentSnapshot,
          parkingAmount: Math.max(0, newPrice - serviceAmount),
          serviceAmount,
          totalAmount: newPrice,
          source: booking.paymentBreakdownSnapshot.source,
          adjustedTotal: newPrice,
        };
      }
      const updatedBooking = await Booking.findOneAndUpdate(
        {
          _id: booking._id,
          userId: req.user._id,
          status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
          modificationCount: expectedModificationCount,
        },
        {
          $set: {
            scheduledStart: booking.scheduledStart,
            scheduledEnd: booking.scheduledEnd,
            durationHours: booking.durationHours,
            prepaidAmount: booking.prepaidAmount,
            ...(booking.paymentBreakdownSnapshot?.source
              ? { paymentBreakdownSnapshot: booking.paymentBreakdownSnapshot }
              : {}),
          },
          $inc: { modificationCount: 1 },
        },
        {
          new: true,
          runValidators: true,
          ...(modificationSession ? { session: modificationSession } : {}),
        }
      );
      if (!updatedBooking) {
        throw Object.assign(new Error('Booking was modified concurrently; please retry'), {
          statusCode: 409,
        });
      }
      booking = updatedBooking;
      if (modificationSession) {
        await modificationSession.commitTransaction();
      }
    } catch (error) {
      if (modificationSession) {
        await modificationSession.abortTransaction();
      }
      throw error;
    } finally {
      if (modificationSession) {
        await modificationSession.endSession();
      }
    }

    res.status(200).json({
      success: true,
      message: 'Booking time updated successfully',
      data: booking,
    });
  } catch (error) {
    console.error('Error modifyBookingTime:', error);
    next(error);
  }
};

/**
 * @desc    Lấy danh sách đặt chỗ của User
 * @route   GET /api/bookings/my-history
 * @access  Private (Customer)
 */
exports.getMyBookings = async (req, res, next) => {
  try {
    const myVehicles = await Vehicle.find({ owner: req.user._id, status: 'approved' }).distinct('licensePlate');
    const bookings = await Booking.find({
      $or: [
        { userId: req.user._id },
        { licensePlate: { $in: myVehicles } }
      ]
    }).sort({ createdAt: -1 }).populate('floorId', 'name floorNumber');
    const bookingIds = bookings.map((booking) => booking._id);
    const servicesByBooking = await getBookingServices(bookingIds);
    let data = await require('../services/feedbackService').attachFeedbackSummaries(
      bookings.map((booking) => ({ ...booking.toObject(), services: servicesByBooking[String(booking._id)] || [] })),
      req.user._id
    );
    if (req.query?.includeParkingStatus === 'true') {
      const ownedActiveIds = data.filter((booking) => String(booking.userId) === String(req.user._id)
        && ['ACTIVE', 'PAUSED'].includes(booking.status)).map((booking) => booking._id);
      const parkedIds = ownedActiveIds.length ? await Session.distinct('bookingId', {
        bookingId: { $in: ownedActiveIds }, status: 'active', checkOutTime: null,
      }) : [];
      const parked = new Set(parkedIds.map(String));
      data = data.map((booking) => ({
        ...booking,
        isOwnedByRequester: String(booking.userId) === String(req.user._id),
        isCurrentlyParked: parked.has(String(booking._id)),
      }));
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Error getMyBookings:', error);
    next(error);
  }
};

/**
 * Return the active service catalogue for a customer's booking.
 *
 * Older web clients requested the catalogue through
 * GET /api/bookings/:id/services.  The canonical endpoint is
 * GET /api/services, but keeping this compatibility endpoint prevents a
 * stale client bundle from turning the bookings screen into a 404 error.
 * The booking ownership check also prevents exposing a customer's booking
 * context to another account.
 */
exports.getServicesForBooking = async (req, res, next) => {
  try {
    const booking = await Booking.findOne({
      _id: req.params.id,
      userId: req.user._id,
    }).select('_id');

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: 'Booking not found.',
        code: 'BOOKING_NOT_FOUND',
      });
    }

    const services = await Service.find({ isActive: true }).sort('-createdAt').lean();
    const data = services.map((service) => ({
      ...service,
      timeCost: Number(service.timeCost) || 30,
    }));

    return res.status(200).json({ success: true, count: data.length, data });
  } catch (error) {
    return next(error);
  }
};

const SERVICE_BOOKING_BUFFER_MINUTES = 5;

const getServiceDurationMinutes = (services = []) => services.reduce(
  (total, service) => total + Math.max(1, Number(service.timeCost) || 30),
  0
);

const ensureServiceFitsBookingWindow = (booking, services, now = new Date()) => {
  const scheduledEnd = booking?.scheduledEnd ? new Date(booking.scheduledEnd) : null;
  if (!scheduledEnd || Number.isNaN(scheduledEnd.getTime()) || scheduledEnd <= now) {
    throw Object.assign(new Error('This booking has ended and can no longer receive additional services.'), { statusCode: 409, code: 'BOOKING_ENDED' });
  }
  const remainingMinutes = Math.floor((scheduledEnd.getTime() - now.getTime()) / 60000);
  const requiredMinutes = getServiceDurationMinutes(services) + SERVICE_BOOKING_BUFFER_MINUTES;
  if (remainingMinutes < requiredMinutes) {
    throw Object.assign(new Error(`The selected services need ${requiredMinutes} minutes, but only ${Math.max(0, remainingMinutes)} minutes remain in this booking.`), {
      statusCode: 409,
      code: 'SERVICE_DURATION_EXCEEDS_BOOKING',
      details: { remainingMinutes: Math.max(0, remainingMinutes), requiredMinutes },
    });
  }
};

/** Add paid services to a booking that is currently active. */
exports.addServicesToActiveBooking = async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const serviceIds = [...new Set((Array.isArray(req.body?.serviceIds) ? req.body.serviceIds : []).map(String))];
    if (!serviceIds.length || serviceIds.length > 10 || serviceIds.some((id) => !mongoose.isValidObjectId(id))) {
      throw Object.assign(new Error('Select between 1 and 10 valid services.'), { statusCode: 400, code: 'INVALID_SERVICE_SELECTION' });
    }

    const booking = await Booking.findOne({ _id: req.params.id, userId: req.user._id, status: 'ACTIVE' }).session(session);
    if (!booking) throw Object.assign(new Error('Only an active booking can receive additional services.'), { statusCode: 409, code: 'BOOKING_NOT_ACTIVE' });
    const services = await Service.find({ _id: { $in: serviceIds }, isActive: true }).session(session).lean();
    if (services.length !== serviceIds.length) throw Object.assign(new Error('One or more selected services are unavailable.'), { statusCode: 409, code: 'SERVICE_UNAVAILABLE' });
    ensureServiceFitsBookingWindow(booking, services);

    // The booking/service pair is unique for the lifetime of a booking. A
    // cancelled request must not be re-added either; this keeps the audit
    // trail intact and avoids violating the unique index on BookingService.
    const existing = await BookingService.find({ bookingId: booking._id, serviceId: { $in: serviceIds } }).session(session).lean();
    if (existing.length) throw Object.assign(new Error('One or more selected services have already been added to this booking.'), { statusCode: 409, code: 'SERVICE_ALREADY_ADDED' });

    if (services.some((service) => (Number(service.price) || 0) < 1000)) {
      throw Object.assign(new Error('Each additional service must cost at least 1,000 VND.'), { statusCode: 400, code: 'SERVICE_PRICE_TOO_LOW' });
    }
    const total = services.reduce((sum, service) => sum + Math.max(0, Number(service.price) || 0), 0);
    if (total < 1000) throw Object.assign(new Error('The additional service total must be at least 1,000 VND.'), { statusCode: 400, code: 'SERVICE_TOTAL_TOO_LOW' });
    let debit;
    try {
      debit = await walletService.debitWallet(req.user._id, total, `Additional services for booking ${booking._id}`, {
        session,
        refSource: 'booking_service',
        refSourceId: booking._id,
        idempotencyKey: `booking-service:${booking._id}:${serviceIds.sort().join(',')}`,
      });
    } catch (error) {
      if (/insufficient wallet balance/i.test(String(error.message || ''))) error.code = 'WALLET_INSUFFICIENT_BALANCE';
      throw error;
    }

    const rows = services.map((service) => ({
      bookingId: booking._id,
      serviceId: service._id,
      serviceName: service.name,
      price: service.price,
      timeCost: service.timeCost || 30,
      status: 'pending',
      requestedBy: req.user._id,
      walletTransactionId: debit.transaction?._id || null,
    }));
    await BookingService.insertMany(rows, { session });
    const snapshot = booking.paymentBreakdownSnapshot || {};
    const previousServiceAmount = Math.max(0, Number(snapshot.serviceAmount) || 0);
    const previousTotal = Math.max(0, Number(snapshot.totalAmount) || Number(booking.prepaidAmount) || 0);
    booking.paymentBreakdownSnapshot = {
      ...snapshot,
      serviceAmount: previousServiceAmount + total,
      totalAmount: previousTotal + total,
      adjustedTotal: Math.max(0, Number(snapshot.adjustedTotal) || previousTotal) + total,
    };
    booking.prepaidAmount = Math.max(0, Number(booking.prepaidAmount) || 0) + total;
    await booking.save({ session });
    await session.commitTransaction();
    emitBookingChanged(req.app, booking, { servicesAdded: serviceIds.length });
    return res.status(201).json({ success: true, data: { bookingId: booking._id, services: rows, total, newBalance: debit.newBalance } });
  } catch (error) {
    await session.abortTransaction();
    return next(error);
  } finally {
    await session.endSession();
  }
};

const loadAdditionalServiceSelection = async ({ bookingId, userId, serviceIds }) => {
  const normalizedIds = [...new Set((Array.isArray(serviceIds) ? serviceIds : []).map(String))];
  if (!normalizedIds.length || normalizedIds.length > 10 || normalizedIds.some((id) => !mongoose.isValidObjectId(id))) {
    throw Object.assign(new Error('Select between 1 and 10 valid services.'), { statusCode: 400, code: 'INVALID_SERVICE_SELECTION' });
  }
  const booking = await Booking.findOne({ _id: bookingId, userId, status: 'ACTIVE' });
  if (!booking) throw Object.assign(new Error('Only an active booking can receive additional services.'), { statusCode: 409, code: 'BOOKING_NOT_ACTIVE' });
  const services = await Service.find({ _id: { $in: normalizedIds }, isActive: true }).lean();
  if (services.length !== normalizedIds.length) throw Object.assign(new Error('One or more selected services are unavailable.'), { statusCode: 409, code: 'SERVICE_UNAVAILABLE' });
  ensureServiceFitsBookingWindow(booking, services);
  const existing = await BookingService.find({ bookingId: booking._id, serviceId: { $in: normalizedIds } }).lean();
  if (existing.length) throw Object.assign(new Error('One or more selected services have already been added to this booking.'), { statusCode: 409, code: 'SERVICE_ALREADY_ADDED' });
  const pendingPayment = await BookingServicePayment.findOne({
    bookingId: booking._id,
    userId,
    status: 'PENDING',
    expiresAt: { $gt: new Date() },
    'items.serviceId': { $in: normalizedIds },
  }).select('_id').lean();
  if (pendingPayment) {
    throw Object.assign(new Error('A QR payment for one or more selected services is already pending.'), {
      statusCode: 409,
      code: 'SERVICE_PAYMENT_PENDING',
    });
  }
  if (services.some((service) => (Number(service.price) || 0) < 1000)) throw Object.assign(new Error('Each additional service must cost at least 1,000 VND.'), { statusCode: 400, code: 'SERVICE_PRICE_TOO_LOW' });
  const total = services.reduce((sum, service) => sum + Math.max(0, Number(service.price) || 0), 0);
  if (total < 1000) throw Object.assign(new Error('The additional service total must be at least 1,000 VND.'), { statusCode: 400, code: 'SERVICE_TOTAL_TOO_LOW' });
  return { booking, services, total };
};

/** Create a PayOS QR payment for additional services without charging the wallet. */
exports.createAdditionalServicesQrPayment = async (req, res, next) => {
  try {
    const { booking, services, total } = await loadAdditionalServiceSelection({
      bookingId: req.params.id,
      userId: req.user._id,
      serviceIds: req.body?.serviceIds,
    });
    const orderCode = Number(`${Date.now().toString().slice(-8)}${Math.floor(Math.random() * 100).toString().padStart(2, '0')}`);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const paymentData = {
      orderCode,
      amount: total,
      description: `VALO Service ${String(booking._id).slice(-6)}`,
      returnUrl: `${process.env.CLIENT_URL || 'http://localhost:5173'}/customer/bookings`,
      cancelUrl: `${process.env.CLIENT_URL || 'http://localhost:5173'}/customer/bookings`,
      items: services.map((service) => ({ name: service.name, quantity: 1, price: service.price })),
    };
    const paymentLink = await payos.paymentRequests.create(paymentData);
    const payment = await BookingServicePayment.create({
      bookingId: booking._id,
      userId: req.user._id,
      items: services.map((service) => ({ serviceId: service._id, serviceName: service.name, price: service.price, timeCost: service.timeCost || 30 })),
      amount: total,
      orderCode,
      paymentLinkId: paymentLink.paymentLinkId,
      checkoutUrl: paymentLink.checkoutUrl,
      qrCode: paymentLink.qrCode,
      expiresAt,
    });
    return res.status(201).json({ success: true, data: { paymentId: payment._id, orderCode, amount: total, expiresAt, checkoutUrl: payment.checkoutUrl, qrCode: payment.qrCode } });
  } catch (error) { return next(error); }
};

const settleAdditionalServicesPayment = async (payment, app) => {
  if (payment.status === 'PAID') return payment;
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const currentPayment = await BookingServicePayment.findById(payment._id).session(session);
    if (!currentPayment || currentPayment.status === 'PAID') {
      await session.commitTransaction();
      return currentPayment || payment;
    }
    if (currentPayment.status !== 'PENDING') {
      await session.commitTransaction();
      return currentPayment;
    }
    if (currentPayment.expiresAt <= new Date()) {
      currentPayment.status = 'EXPIRED';
      await currentPayment.save({ session });
      await session.commitTransaction();
      return currentPayment;
    }
    const booking = await Booking.findOne({ _id: currentPayment.bookingId, userId: currentPayment.userId, status: 'ACTIVE' }).session(session);
    if (!booking) throw Object.assign(new Error('The booking is no longer active.'), { statusCode: 409, code: 'BOOKING_NOT_ACTIVE' });
    // A QR can remain open while the scheduled session ends. Never attach
    // services after the booking's end time, even if PayOS reports a payment.
    try {
      ensureServiceFitsBookingWindow(booking, currentPayment.items);
    } catch (error) {
      currentPayment.status = error.code === 'BOOKING_ENDED' ? 'EXPIRED' : 'CANCELLED';
      await currentPayment.save({ session });
      await session.commitTransaction();
      return currentPayment;
    }
    const serviceIds = currentPayment.items.map((item) => item.serviceId);
    const existing = await BookingService.find({ bookingId: booking._id, serviceId: { $in: serviceIds } }).session(session);
    if (existing.length) throw Object.assign(new Error('One or more services have already been added to this booking.'), { statusCode: 409, code: 'SERVICE_ALREADY_ADDED' });
    const rows = currentPayment.items.map((item) => ({ bookingId: booking._id, serviceId: item.serviceId, serviceName: item.serviceName, price: item.price, timeCost: item.timeCost, status: 'pending', requestedBy: currentPayment.userId, paymentMethod: 'vietqr', paymentReference: String(currentPayment.orderCode) }));
    await BookingService.insertMany(rows, { session });
    const snapshot = booking.paymentBreakdownSnapshot || {};
    const previousServiceAmount = Math.max(0, Number(snapshot.serviceAmount) || 0);
    const previousTotal = Math.max(0, Number(snapshot.totalAmount) || Number(booking.prepaidAmount) || 0);
    booking.paymentBreakdownSnapshot = { ...snapshot, serviceAmount: previousServiceAmount + currentPayment.amount, totalAmount: previousTotal + currentPayment.amount, adjustedTotal: Math.max(0, Number(snapshot.adjustedTotal) || previousTotal) + currentPayment.amount };
    booking.prepaidAmount = Math.max(0, Number(booking.prepaidAmount) || 0) + currentPayment.amount;
    currentPayment.status = 'PAID';
    currentPayment.paidAt = new Date();
    await booking.save({ session });
    await currentPayment.save({ session });
    await session.commitTransaction();
    emitBookingChanged(app, booking, { servicesAdded: rows.length, paymentMethod: 'vietqr' });
    return currentPayment;
  } catch (error) { await session.abortTransaction(); throw error; }
  finally { await session.endSession(); }
};

exports.checkAdditionalServicesQrStatus = async (req, res, next) => {
  try {
    const payment = await BookingServicePayment.findOne({ orderCode: Number(req.params.orderCode), userId: req.user._id });
    if (!payment) return res.status(404).json({ success: false, message: 'Service payment not found.' });
    if (payment.status === 'PENDING' && payment.expiresAt <= new Date()) {
      payment.status = 'EXPIRED';
      await payment.save();
    }
    if (payment.status === 'PENDING') {
      const info = await payos.paymentRequests.get(Number(payment.orderCode));
      if (info.status === 'PAID') await settleAdditionalServicesPayment(payment, req.app);
      else if (['CANCELLED', 'EXPIRED'].includes(info.status)) { payment.status = info.status; await payment.save(); }
    }
    const latest = await BookingServicePayment.findById(payment._id).lean();
    return res.json({ success: true, status: latest.status, data: latest });
  } catch (error) { return next(error); }
};

exports.getServiceRequests = async (req, res, next) => {
  try {
    const allowedStatuses = new Set(['pending', 'in_progress', 'done', 'cancelled']);
    const requestedStatuses = String(req.query.status || '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => allowedStatuses.has(value));
    const filter = requestedStatuses.length ? { status: { $in: requestedStatuses } } : { status: { $in: ['pending', 'in_progress'] } };
    const requests = await BookingService.find(filter)
      .sort({ createdAt: -1 })
      .populate({ path: 'bookingId', select: 'licensePlate parkingSlot scheduledStart scheduledEnd status userId', populate: { path: 'userId', select: 'username email' } })
      .populate('serviceId', 'name price timeCost')
      .lean();
    return res.json({ success: true, data: requests });
  } catch (error) { return next(error); }
};

exports.updateServiceRequest = async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const action = String(req.body?.action || '').toLowerCase();
    const request = await BookingService.findById(req.params.id).session(session);
    if (!request) throw Object.assign(new Error('Service request not found.'), { statusCode: 404 });
    const booking = await Booking.findById(request.bookingId).session(session);
    if (!booking) throw Object.assign(new Error('Booking not found.'), { statusCode: 404 });
    const transitions = { start: ['pending', 'in_progress'], complete: ['in_progress', 'done'], reject: ['pending', 'cancelled'], cancel: ['pending', 'cancelled'] };
    const now = new Date();
    if (!transitions[action] || request.status !== transitions[action][0]) throw Object.assign(new Error('This service request cannot be changed in its current state.'), { statusCode: 409, code: 'INVALID_SERVICE_TRANSITION' });
    validateServiceEvidence(action, req.file);
    if (action === 'start' && !['ACTIVE', 'PAUSED'].includes(booking.status)) {
      throw Object.assign(new Error('Services can only be processed while the booking is active.'), { statusCode: 409, code: 'BOOKING_NOT_ACTIVE' });
    }
    if (action === 'start') {
      const scheduledEnd = booking.scheduledEnd ? new Date(booking.scheduledEnd) : null;
      if (!scheduledEnd || Number.isNaN(scheduledEnd.getTime()) || scheduledEnd <= now) {
        throw Object.assign(new Error('The booking window has ended. This service can no longer be started.'), {
          statusCode: 409,
          code: 'BOOKING_ENDED',
        });
      }
      const remainingMinutes = Math.floor((scheduledEnd.getTime() - now.getTime()) / 60000);
      const requiredMinutes = Math.max(1, Number(request.timeCost) || 30) + SERVICE_BOOKING_BUFFER_MINUTES;
      if (remainingMinutes < requiredMinutes) {
        throw Object.assign(new Error('There is not enough time left in the booking window to complete this service.'), {
          statusCode: 409,
          code: 'SERVICE_DURATION_EXCEEDS_BOOKING',
          details: { remainingMinutes, requiredMinutes },
        });
      }
      if (booking.status !== 'ACTIVE') {
        throw Object.assign(new Error('Services can only be started while the booking is active.'), {
          statusCode: 409,
          code: 'BOOKING_NOT_ACTIVE',
        });
      }
    }
    if (action === 'start' || action === 'complete') {
      const upload = await uploadToCloudinary(req.file.buffer, {
        folder: `valo-parking/booking-services/${booking._id}`,
        public_id: `${request._id}-${action}-${Date.now()}`,
        resource_type: 'image',
      });
      const evidence = {
        url: upload.secure_url,
        uploadedAt: now,
        uploadedBy: req.user._id,
      };
      if (action === 'start') request.preServicePhoto = evidence;
      if (action === 'complete') request.afterServicePhoto = evidence;
    }
    request.status = transitions[action][1];
    request.processedBy = req.user._id;
    request.processedAt = now;
    if (action === 'start') {
      request.startedAt = now;
      request.completedAt = null;
      request.estimatedCompletionAt = new Date(now.getTime() + Math.max(1, Number(request.timeCost) || 30) * 60 * 1000);
    }
    if (action === 'complete') {
      request.completedAt = now;
      request.estimatedCompletionAt = request.estimatedCompletionAt || now;
    }
    if (request.status === 'cancelled') {
      request.cancelReason = String(req.body?.reason || 'Rejected by staff').slice(0, 250);
      request.refundAmount = Math.max(0, Number(request.price) || 0);
      if (request.paymentMethod === 'vietqr') {
        // PayOS QR payments cannot be refunded by crediting the wallet implicitly.
        // Keep the rejection auditable and let staff handle the external refund.
        request.refundStatus = 'manual_required';
      } else {
        request.refundStatus = 'pending';
        const refund = await walletService.creditWallet(booking.userId, request.price, 'Refund for rejected additional service', { session, refSource: 'booking_service', refSourceId: booking._id });
        request.walletTransactionId = refund.transaction?._id || request.walletTransactionId;
        request.refundTransactionId = refund.transaction?._id || null;
        request.refundStatus = 'refunded';
        request.refundedAt = now;
      }
    }
    await request.save({ session });
    await session.commitTransaction();
    emitBookingChanged(req.app, booking, { serviceRequestId: request._id, serviceStatus: request.status });
    if (action === 'start' || action === 'complete') {
      const notify = action === 'start'
        ? notifTriggers.notifyServiceStarted
        : notifTriggers.notifyServiceCompleted;
      void notify(req.app, booking.userId, {
        serviceRequestId: request._id.toString(),
        bookingId: booking._id.toString(),
        serviceName: request.serviceName,
        slotInfo: [booking.parkingSlot, booking.floor].filter(Boolean).join(' - '),
        licensePlate: booking.licensePlate,
        amount: request.price,
        estimatedCompletionAt: request.estimatedCompletionAt,
        completedAt: request.completedAt,
      });
    }
    return res.json({ success: true, data: request });
  } catch (error) { await session.abortTransaction(); return next(error); }
  finally { await session.endSession(); }
};

/**
 * @desc    Get the signed, lifecycle-bound QR payload for one owned booking
 * @route   GET /api/bookings/:id/qr
 * @access  Private (Customer/Admin)
 */
exports.getBookingQr = async (req, res, next) => {
  try {
    const booking = await findOwnedBooking(req.params.id, req.user);
    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking not found' });
    }

    const available = isBookingQrAvailable(booking);
    return res.status(200).json({
      success: true,
      data: {
        available,
        bookingStatus: booking.status,
        payload: available && parkingPassService.isPassIssuanceEnabled() ? require('../services/parkingPassQrService').buildParkingPassQrPayload(await parkingPassService.ensureBookingPass(booking)) : available ? buildBookingQrPayload(booking) : null,
        reason: available ? null : 'BOOKING_QR_INACTIVE',
      },
    });
  } catch (error) {
    next(error);
  }
};

exports.quoteBookingCancellation = async (req, res, next) => {
  try {
    const booking = await findOwnedBooking(req.params.id, req.user);
    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking not found' });
    }

    if (booking.status !== 'PAID') {
      return res.status(400).json({
        success: false,
        message: 'Only paid bookings can be cancelled before check-in',
      });
    }

    const now = new Date();
    if (booking.scheduledStart <= now) {
      return res.status(400).json({
        success: false,
        message: 'Cannot cancel after the booking start time',
      });
    }

    const refundBreakdown = await bookingRefundService.quoteCancellation(booking, now);
    return res.status(200).json({
      success: true,
      data: {
        bookingId: booking._id,
        paidAmount: booking.prepaidAmount,
        refundAmount: refundBreakdown.refundAmount || 0,
        refundBreakdown,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Thay đổi phương tiện (Biển số xe) cho Đặt chỗ trước giờ Check-in
 * @route   PUT /api/bookings/:id/vehicle
 * @access  Private (Customer)
 */
exports.updateBookingVehicle = async (req, res, next) => {
  try {
    const { vehicleId, licensePlate } = req.body;
    const booking = await Booking.findOne({ _id: req.params.id, userId: req.user._id });

    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking not found' });
    }

    if (booking.status !== 'PAID') {
      return res.status(400).json({ success: false, message: 'Vehicle can only be changed in PAID status (before check-in)' });
    }

    const now = new Date();
    if (booking.scheduledStart <= now) {
      return res.status(400).json({ success: false, message: 'Cannot change vehicle after the booking has started' });
    }

    if (booking.modificationCount >= 3) {
      return res.status(400).json({ success: false, message: 'You have reached the limit of 3 modifications for this booking' });
    }

    let resolvedVehicleId = null;
    let resolvedLicensePlate = '';

    if (vehicleId) {
      const vehicle = await Vehicle.findOne({ _id: vehicleId, owner: req.user._id, status: 'approved' });
      if (!vehicle) {
        return res.status(404).json({ success: false, message: 'Your valid vehicle not found' });
      }
      resolvedVehicleId = vehicle._id;
      resolvedLicensePlate = vehicle.licensePlate;
    } else if (licensePlate) {
      const { normalizeLicensePlate } = require('../utils/licensePlateUtils');
      resolvedLicensePlate = normalizeLicensePlate(licensePlate);
      if (!resolvedLicensePlate) {
        return res.status(400).json({ success: false, message: 'Invalid license plate' });
      }
      // Check if this plate actually matches one of their approved vehicles
      const vehicle = await Vehicle.findOne({ licensePlate: resolvedLicensePlate, owner: req.user._id, status: 'approved' });
      if (vehicle) {
        resolvedVehicleId = vehicle._id;
      }
    } else {
      return res.status(400).json({ success: false, message: 'Please select a vehicle or enter a license plate' });
    }

    // Kiểm tra xe mới đã có booking trùng lặp không (chỉ check theo licensePlate)
    const overlappingBooking = await Booking.findOne({
      _id: { $ne: booking._id },
      licensePlate: resolvedLicensePlate,
      status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
      scheduledStart: { $lt: booking.scheduledEnd },
      scheduledEnd: { $gt: booking.scheduledStart },
    });

    if (overlappingBooking) {
      return res.status(400).json({ success: false, message: 'The new vehicle already has an overlapping booking' });
    }

    booking.vehicleId = resolvedVehicleId;
    booking.licensePlate = resolvedLicensePlate;
    booking.modificationCount += 1;
    await booking.save();

    res.status(200).json({
      success: true,
      message: 'Đổi phương tiện cho đặt chỗ thành công',
      data: booking,
    });
  } catch (error) {
    console.error('Error updateBookingVehicle:', error);
    next(error);
  }
};

/**
 * @desc    Check-in đặt chỗ từ ứng dụng khách hàng
 * @route   POST /api/bookings/:id/check-in
 * @access  Private (Customer/Admin)
 */
exports.checkInBooking = async (req, res, next) => {
  try {
    const booking = await findOwnedBooking(req.params.id, req.user);

    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking not found' });
    }

    const now = new Date();
    const latestRecoveryCheckIn = new Date(booking.scheduledStart.getTime() + 30 * 60 * 1000);
    if (!['PAID', 'EXPIRED'].includes(booking.status)) {
      return res.status(400).json({ success: false, message: 'Can only check-in for a paid or recoverable expired booking' });
    }

    if (now > latestRecoveryCheckIn || now > booking.scheduledEnd) {
      return res.status(400).json({ success: false, message: 'Đặt chỗ đã quá thời gian check-in hợp lệ' });
    }

    const earlyQuote = booking.scheduledStart > now
      ? await earlyCheckInService.quoteEarlyArrivalFee(booking.scheduledStart, now)
      : null;
    if (earlyQuote?.requiresConfirmation && req.body?.earlyCheckInAccepted !== true) {
      return res.status(409).json({
        success: false,
        code: 'EARLY_CHECKIN_CONFIRMATION_REQUIRED',
        message: 'Please confirm the early check-in charge before entering.',
        data: { earlyCheckIn: earlyQuote },
      });
    }

    const cleanPlate = normalizeLicensePlate(booking.licensePlate);
    const activeSession = await Session.findOne({ licensePlate: cleanPlate, status: 'active' });
    if (activeSession) {
      const abuseDetectionService = require('../services/abuseDetectionService');
      abuseDetectionService.recordCheckInViolation({
        type: 'DUPLICATE_CHECKIN_IN_LOT',
        userId: booking.userId,
        licensePlate: cleanPlate,
        reason: `Xe ${cleanPlate} cố tình check-in khi đang có phiên đỗ hoạt động trong bãi!`,
        app: req.app,
      }).catch(() => { });
      return res.status(400).json({ success: false, message: 'This vehicle currently has an active parking session' });
    }

    const occupiedSlot = await Session.findOne({
      floorId: booking.floorId,
      parkingSlot: normalizeSlotCode(booking.parkingSlot),
      status: 'active',
    });

    if (occupiedSlot) {
      const abuseDetectionService = require('../services/abuseDetectionService');
      abuseDetectionService.recordCheckInViolation({
        type: 'WRONG_SLOT_CHECKIN',
        userId: booking.userId,
        licensePlate: cleanPlate,
        slotCode: booking.parkingSlot,
        reason: `Xe ${cleanPlate} check-in vào ô ${booking.parkingSlot} đang bị chiếm bởi xe khác!`,
        app: req.app,
      }).catch(() => { });
      return res.status(400).json({ success: false, message: 'This slot is currently occupied by another vehicle. Vui lòng liên hệ nhân viên để đổi ô.' });
    }

    const vehicle = booking.vehicleId
      ? await Vehicle.findById(booking.vehicleId).select('vehicleType').lean()
      : null;

    const previousStatus = booking.status;
    const evidenceImageUrl = await uploadStaffEvidence(
      req.staffBookingAction,
      booking._id,
      'CHECK_IN'
    );

    const mongoSession = await mongoose.startSession();
    let session;
    try {
      await mongoSession.withTransaction(async () => {
        const updated = await Booking.updateOne(
          { _id: booking._id, status: previousStatus },
          { $set: { status: 'ACTIVE' } },
          { session: mongoSession },
        );
        if (!updated.modifiedCount) throw Object.assign(new Error('Booking already checked in'), { statusCode: 409 });
        booking.status = 'ACTIVE';

        [session] = await Session.create([{
          licensePlate: cleanPlate,
          userId: booking.userId,
          bookingId: booking._id,
          type: 'BOOKING',
          source: req.staffBookingAction ? 'staff_manual' : 'app_booking',
          vehicleType: vehicle?.vehicleType || 'car',
          parkingSlot: normalizeSlotCode(booking.parkingSlot),
          floorId: booking.floorId,
          checkInTime: now,
          expectedDurationHours: booking.durationHours || 1,
          paymentStatus: 'unpaid',
          status: 'active',
          ...(earlyQuote?.isEarly ? {
            earlyCheckIn: {
              isEarlyCheckIn: true,
              tier: earlyQuote.tier,
              earlyMinutes: earlyQuote.earlyMinutes,
              surchargePercent: earlyQuote.surchargePercent,
              earlyFeeAmount: earlyQuote.earlyFeeAmount,
              graceMinutes: earlyQuote.graceMinutes,
              feeType: earlyQuote.feeType,
              feeValue: earlyQuote.feeValue,
              policyVersionId: earlyQuote.policyVersionId,
              policyRuleSnapshot: earlyQuote.policyRuleSnapshot,
              scheduledStartAtEntry: booking.scheduledStart,
            },
          } : {}),
          ...(evidenceImageUrl
            ? {
              entryImage_url: evidenceImageUrl,
              entryCamera: 'staff_mobile',
              entryGate: 'ENTRY_1',
            }
            : {}),
        }], { session: mongoSession });
        if (parkingPassService.isPassIssuanceEnabled()) await parkingPassService.ensureSessionPass(session, { session: mongoSession });
      });
    } finally { await mongoSession.endSession(); }
    notifySessionCreatedSafely(session, req.app);

    try {
      if (typeof Slot.updateOne === 'function' && booking.floorId && session.parkingSlot) {
        await Slot.updateOne(
          { floorID: booking.floorId, slotNumber: session.parkingSlot, status: { $ne: 'maintenance' } },
          {
            $set: {
              status: 'occupied',
              'aiObservation.occupied': true,
              'aiObservation.sessionId': session._id,
              'aiObservation.expectedPlate': cleanPlate,
            },
          }
        );
      }
    } catch (slotErr) {
      console.warn('checkInBooking failed to sync Slot occupied state:', slotErr.message);
    }

    await recordStaffBookingAction({
      req,
      booking,
      session,
      previousStatus,
      newStatus: booking.status,
      evidenceImageUrl,
    });

    if (req.staffBookingAction) {
      require('../routes/iotRoutes').triggerBarrierOpen(session.licensePlate || booking.licensePlate, session.parkingSlot || 'N/A', 'ENTRY_1', req.app);
    }
    emitBookingChanged(req.app, booking, { action: 'checked-in' });
    notifTriggers.notifyVehicleEntry(
      req.app,
      booking.userId,
      cleanPlate,
      session.parkingSlot || 'N/A'
    ).catch(err => console.error('Failed to send entry notification:', err));

    res.status(200).json({
      success: true,
      message: 'Check-in đặt chỗ thành công',
      data: {
        booking,
        session,
      },
    });
  } catch (error) {
    console.error('Error checkInBooking:', error);
    next(error);
  }
};

/**
 * @desc    Check-out đặt chỗ từ ứng dụng khách hàng
 * @route   POST /api/bookings/:id/check-out
 * @access  Private (Customer/Admin)
 */
exports.checkOutBooking = async (req, res, next) => {
  try {
    const booking = await findOwnedBooking(req.params.id, req.user);

    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking not found' });
    }

    if (booking.status !== 'ACTIVE') {
      return res.status(400).json({ success: false, message: 'Can only complete ACTIVE bookings' });
    }

    const session = await Session.findOne({
      bookingId: booking._id,
      status: 'active',
    }).sort({ checkInTime: -1 });

    if (!session) {
      return res.status(404).json({ success: false, message: 'No active parking session found for this booking' });
    }
    Session.assertNoActiveServiceJobs(session);

    const now = new Date();
    const previousStatus = booking.status;
    const evidenceImageUrl = await uploadStaffEvidence(
      req.staffBookingAction,
      booking._id,
      'CHECK_OUT'
    );
    const refundBreakdown = await bookingRefundService.quoteEarlyCheckout(
      booking,
      session,
      now
    );
    const settled = await bookingRefundService.settleBookingEvent({
      app: req.app,
      bookingId: booking._id,
      eventKey: `booking:${booking._id}:early-checkout`,
      eventType: 'early_checkout',
      calculation: refundBreakdown,
      description: `Settle checkout for booking ${booking._id}`,
      applyState: async ({ booking: currentBooking, session: mongoSession }) => {
        if (currentBooking.status !== 'ACTIVE') {
          throw Object.assign(new Error('Booking is no longer active'), {
            statusCode: 409,
          });
        }
        currentBooking.status = 'COMPLETED';
        const updatedSession = await Session.findOneAndUpdate(
          Session.checkoutFilter(session._id),
          {
            status: 'completed',
            checkOutTime: now,
            totalPrice: refundBreakdown.actualParkingCharge,
            pricingBreakdown: refundBreakdown.pricingBreakdown,
            paymentStatus: 'paid',
            ...(evidenceImageUrl
              ? {
                exitImage_url: evidenceImageUrl,
                exitCamera: 'staff_mobile',
                exitGate: 'EXIT_1',
              }
              : {}),
          },
          { new: true, session: mongoSession }
        );
        if (!updatedSession) {
          throw Object.assign(new Error('Parking session changed or has services in progress. Refresh before checking out.'), {
            statusCode: 409,
          });
        }
      },
    });
    const refundAmount = refundBreakdown.refundAmount;
    const extraAmount = refundBreakdown.extraAmount;
    const pricing = refundBreakdown.pricingBreakdown;
    booking.status = 'COMPLETED';
    session.status = 'completed';
    session.checkOutTime = now;
    session.totalPrice = refundBreakdown.actualParkingCharge;
    session.pricingBreakdown = pricing;
    session.paymentStatus = 'paid';
    if (evidenceImageUrl) {
      session.exitImage_url = evidenceImageUrl;
      session.exitCamera = 'staff_mobile';
      session.exitGate = 'EXIT_1';
    }

    const { rule: handoffEarlyArrivalRule } = await getEffectiveEarlyArrivalPolicy(now);
    const handoffBoundaryMs = handoffEarlyArrivalRule.graceMinutes * 60 * 1000;
    const adjacentHandoffStart = new Date(now.getTime() - handoffBoundaryMs);
    const adjacentHandoffEnd = new Date(now.getTime() + handoffBoundaryMs);
    const nextBooking = await Booking.findOne({
      _id: { $ne: booking._id },
      userId: booking.userId,
      licensePlate: normalizeLicensePlate(booking.licensePlate),
      status: 'PAID',
      scheduledStart: { $gte: adjacentHandoffStart, $lte: adjacentHandoffEnd },
      scheduledEnd: { $gt: now },
    }).sort({ scheduledStart: 1 });
    const sameSlotHandoff = Boolean(nextBooking
      && String(nextBooking.floorId) === String(booking.floorId)
      && normalizeSlotCode(nextBooking.parkingSlot) === normalizeSlotCode(session.parkingSlot || booking.parkingSlot));
    const nextBookingHandoff = nextBooking ? {
      bookingId: String(nextBooking._id),
      scheduledStart: nextBooking.scheduledStart,
      graceEntryTime: new Date(new Date(nextBooking.scheduledStart).getTime()
        - handoffBoundaryMs),
      graceMinutes: handoffEarlyArrivalRule.graceMinutes,
      floorId: String(nextBooking.floorId),
      parkingSlot: normalizeSlotCode(nextBooking.parkingSlot),
      sameSlot: sameSlotHandoff,
      moveRequired: !sameSlotHandoff,
    } : null;

    try {
      const slotNum = normalizeSlotCode(session.parkingSlot || booking.parkingSlot);
      if (typeof Slot.updateOne === 'function' && booking.floorId && slotNum) {
        await Slot.updateOne(
          { floorID: booking.floorId, slotNumber: slotNum, status: { $ne: 'maintenance' } },
          {
            $set: {
              status: sameSlotHandoff ? 'booked' : 'available',
              'aiObservation.occupied': false,
              'aiObservation.detectedPlate': null,
              'aiObservation.sessionId': null,
              'aiObservation.isViolation': false,
              'aiObservation.violationType': null,
              'aiObservation.violationMessage': null,
              'aiObservation.expectedSlot': null,
              'aiObservation.expectedPlate': null,
              'aiObservation.evidenceSnapshot': null,
            },
          }
        );
      }
    } catch (slotErr) {
      console.warn('checkOutBooking failed to release Slot:', slotErr.message);
    }

    await recordStaffBookingAction({
      req,
      booking: settled.booking,
      session,
      previousStatus,
      newStatus: 'COMPLETED',
      evidenceImageUrl,
    });


    if (req.staffBookingAction) {
      require('../routes/iotRoutes').triggerBarrierOpen(session.licensePlate || booking.licensePlate, session.parkingSlot || 'N/A', 'EXIT_1', req.app);
    }
    emitBookingChanged(req.app, booking, { action: 'checked-out' });
    notifTriggers.notifyVehicleExit(
      req.app,
      booking.userId,
      booking.licensePlate,
      pricing.finalTotal
    ).catch(err => console.error('Failed to send exit notification:', err));

    if (extraAmount > 0) {
      notifTriggers.notifyPaymentSuccess(
        req.app,
        booking.userId,
        extraAmount,
        session._id.toString()
      ).catch(err => console.error('Failed to send payment notification:', err));
    }

    res.status(200).json({
      success: true,
      message: 'Hoàn tất đặt chỗ thành công',
      data: {
        booking: settled.booking,
        session,
        refundAmount,
        extraAmount,
        pricingBreakdown: pricing,
        nextBookingHandoff,
        refundBreakdown: {
          ...refundBreakdown,
          payoutStatus: settled.settlement.payoutStatus,
          suppressionReason: settled.settlement.suppressionReason,
        },
      },
    });
  } catch (error) {
    console.error('Error checkOutBooking:', error);
    next(error);
  }
};

/**
 * @desc    Gợi ý ô đỗ thông minh cho Kiosk / App
 * @route   GET /api/bookings/suggest-slot
 * @access  Public
 */
exports.suggestSmartSlot = async (req, res, next) => {
  try {
    const { vehicleType } = req.query; // 'car', 'electric_car', 'motorcycle'

    // Thuật toán: Lấy tất cả Slot, loại bỏ những slot đang Occupied, Reserved, Maintenance hoặc có Booking trong 2h tới.
    const Session = require('../models/Session');
    const ParkingFloor = require('../models/ParkingFloor');

    const activeSessions = await Session.find({ status: 'active', parkingSlot: { $ne: null } });
    const activeSlots = activeSessions.map(s => s.parkingSlot);

    const now = new Date();
    const next2Hours = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    const bookings = await Booking.find({
      status: { $in: ['PAID', 'PAUSED'] },
      scheduledStart: { $lt: next2Hours },
      scheduledEnd: { $gt: now }
    });
    const bookedSlots = bookings.map(b => b.parkingSlot);

    const unavailableSlots = new Set([...activeSlots, ...bookedSlots]);

    const floors = await ParkingFloor.find({ status: { $nin: ['draft', 'archived'] }, acceptsBookings: { $ne: false } });
    let suggestedSlot = null;
    let fallbackSlot = null;

    for (const f of floors) {
      if (f.layoutData && f.layoutData.elements) {
        const slots = f.layoutData.elements.filter(el => {
          if (unavailableSlots.has(el.id)) return false;
          if (vehicleType === 'electric_car' && el.type !== 'slot-ev' && el.type !== 'slot') return false;
          if (vehicleType === 'motorcycle' && el.type !== 'slot-moto') return false;
          if (vehicleType === 'car' && el.type !== 'slot' && el.type !== 'slot-vip') return false;
          return ['slot', 'slot-ev', 'slot-vip', 'slot-moto'].includes(el.type);
        });

        if (slots.length > 0) {
          // Ưu tiên slot-vip nếu là VIP, hoặc ưu tiên gần cổng (có thể mô phỏng bằng cách lấy slot đầu tiên)
          const evSlot = slots.find(s => s.type === 'slot-ev');
          if (vehicleType === 'electric_car' && evSlot) {
            suggestedSlot = evSlot;
          } else {
            suggestedSlot = slots[0];
          }

          if (suggestedSlot) {
            suggestedSlot.floorId = f._id;
            suggestedSlot.floorName = f.name;
            break;
          }
        }
      }
    }

    if (!suggestedSlot) {
      return res.status(404).json({ success: false, message: 'The parking lot is currently full or no suitable slot is available' });
    }

    res.status(200).json({
      success: true,
      message: 'Gợi ý ô đỗ thành công',
      data: suggestedSlot,
    });
  } catch (error) {
    console.error('Error suggestSmartSlot:', error);
    next(error);
  }
};

/**
 * @desc    Lấy danh sách các BookingHold đang active
 * @route   GET /api/bookings/active-holds
 * @access  Public (Guest/User/Admin)
 */
exports.getActiveHolds = async (req, res, next) => {
  try {
    const BookingHold = require('../models/BookingHold');
    const { maskLicensePlate } = require('../utils/publicParkingDto');
    const isStaffOrAdmin = Boolean(req.user && ['staff', 'admin'].includes(req.user.role));
    const activeHolds = await BookingHold.find({
      status: 'active',
      expiresAt: { $gt: new Date() },
    })
      .populate('userId', 'username fullName phone email')
      .lean();

    res.status(200).json({
      success: true,
      data: activeHolds.map((hold) => {
        const base = {
          holdId: hold._id,
          floorId: hold.floorId,
          slotCode: hold.slotCode,
          maskedPlate: maskLicensePlate(hold.licensePlate),
          expiresAt: hold.expiresAt,
          createdAt: hold.createdAt,
          startTime: hold.startTime,
          endTime: hold.endTime,
          bookingSource: hold.bookingSource || 'WEB_BOOKING',
        };
        if (isStaffOrAdmin) {
          base.licensePlate = hold.licensePlate || '';
          base.holderName =
            hold.userId?.fullName ||
            hold.userId?.username ||
            (String(hold.bookingSource || '').includes('KIOSK') ? 'Kiosk Driver' : 'Web Customer');
          base.holderPhone = hold.userId?.phone || '';
          base.holderEmail = hold.userId?.email || '';
        }
        return base;
      }),
    });
  } catch (error) {
    console.error('Error getActiveHolds:', error);
    next(error);
  }
};

/**
 * @desc    Tạo BookingHold (Khóa ô đỗ tạm thời trong 5 phút)
 * @route   POST /api/bookings/hold
 * @access  Private (Customer)
 */
exports.createBookingHold = async (req, res, next) => {
  try {
    const {
      floorId,
      slotCode,
      licensePlate,
      startTime,
      endTime,
      replaceHoldId,
      reallocateBookingId,
      bookingSource,
    } = req.body;
    if (!floorId || !slotCode || !startTime || !endTime) {
      return res.status(400).json({ success: false, message: 'Please provide floorId, slotCode, startTime, endTime' });
    }

    let start;
    let end;
    if (bookingSource === 'KIOSK_REALLOCATION') {
      start = new Date(startTime);
      end = new Date(endTime);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
        return res.status(400).json({
          success: false,
          message: 'Thời gian đặt chỗ không hợp lệ.',
          code: 'INVALID_BOOKING_RANGE',
        });
      }
    } else {
      try {
        ({ start, end } = validateBookingTimeRange(startTime, endTime, {
          requireFuture: false,
          requireStepAlignment: bookingSource !== 'KIOSK_WALK_IN',
        }));
      } catch (timeError) {
        return res.status(timeError.statusCode || 400).json({
          success: false,
          message: timeError.message,
          code: timeError.code,
        });
      }
    }

    const normalizedPlate = licensePlate ? licensePlate.replace(/[^A-Z0-9]/gi, '').toUpperCase() : '';
    const isKioskHoldRequest = /^KIOSK_/i.test(String(bookingSource || '').trim());
    const holdBlockingStatuses = isKioskHoldRequest
      ? ['PAID', 'PAUSED']
      : BOOKING_STATUSES_THAT_BLOCK_SLOT;

    // Kiosk holds retain their existing entry policy. Authenticated web and AI
    // bookings must share the same ownership/approval checks before a hold is made.
    if (req.user && !isKioskHoldRequest && normalizedPlate) {
      try {
        await resolveCheckoutVehicle({
          userId: req.user._id,
          licensePlate: normalizedPlate,
        });
      } catch (vehicleError) {
        return res.status(vehicleError.statusCode || 400).json({
          success: false,
          message: vehicleError.message,
          ...(vehicleError.code ? { code: vehicleError.code } : {}),
        });
      }
    }

    await assertPublishedSlot(floorId, slotCode);
    const BookingHold = require('../models/BookingHold');
    const Session = require('../models/Session');
    const now = new Date();
    let replacementHold = null;
    if (replaceHoldId) {
      if (req.user?._id) {
        replacementHold = await BookingHold.findOne({
          _id: replaceHoldId,
          userId: req.user._id,
          status: 'active',
          paymentOrderCode: { $exists: false },
          paymentBookingId: { $exists: false },
          expiresAt: { $gt: now },
        });
        if (!replacementHold) {
          return res.status(400).json({ success: false, message: 'The booking item being edited no longer has a valid hold.' });
        }
      } else if (isKioskHoldRequest && mongoose.isValidObjectId(replaceHoldId)) {
        const candidateHold = await BookingHold.findOne({
          _id: replaceHoldId,
          status: 'active',
          expiresAt: { $gt: now },
          bookingSource: /^KIOSK_/i,
        });
        if (
          candidateHold &&
          (!candidateHold.licensePlate || !normalizedPlate || candidateHold.licensePlate === normalizedPlate)
        ) {
          replacementHold = candidateHold;
        }
      }
    }

    // Kiểm tra xem ô có đang bị ai đó hold trong thời gian này không
    const holdOverlapQuery = {
      floorId,
      slotCode,
      status: 'active',
      expiresAt: { $gt: now },
      endTime: { $gt: start },
      startTime: { $lt: end },
    };
    if (replacementHold) holdOverlapQuery._id = { $ne: replacementHold._id };
    const existingHold = await BookingHold.findOne(holdOverlapQuery);

    if (existingHold) {
      return res.status(400).json({ success: false, message: 'This slot is temporarily held. Please select another slot.' });
    }

    // A currently occupied slot only blocks ranges that begin before its
    // expected checkout. This is shared by regular and Quick Booking.
    const slotOccupied = await Session.findOne({
      floorId,
      parkingSlot: slotCode,
      status: 'active'
    });

    const physicalSlotDoc = await Slot.findOne({
      floorID: floorId,
      slotNumber: slotCode,
      $or: [{ status: 'occupied' }, { 'aiObservation.occupied': true }, { status: 'maintenance' }]
    });

    const slotExpectedCheckout = slotOccupied ? expectedSessionCheckout(slotOccupied, now) : null;
    if (slotOccupied && (!slotExpectedCheckout || slotExpectedCheckout > start)) {
      return res.status(400).json({ success: false, message: 'This slot is currently occupied by another vehicle' });
    }
    if (physicalSlotDoc && (physicalSlotDoc.status === 'maintenance'
      || (start <= new Date(now.getTime() + 2 * 60 * 60 * 1000) && !slotExpectedCheckout))) {
      return res.status(400).json({ success: false, message: 'This slot is currently occupied or unavailable on the physical parking lot' });
    }

    const overlappingBooking = await Booking.findOne({
      floorId,
      parkingSlot: slotCode,
      status: { $in: holdBlockingStatuses },
      scheduledStart: { $lt: end },
      scheduledEnd: { $gt: start }
    });

    if (overlappingBooking) {
      return res.status(400).json({ success: false, message: 'This slot is already booked. Please select another slot.' });
    }

    if (normalizedPlate) {
      let excludedReallocateId = null;
      if (reallocateBookingId && bookingSource === 'KIOSK_REALLOCATION') {
        const reallocateBooking = await Booking.findById(reallocateBookingId).select('licensePlate status');
        const reallocatePlate = reallocateBooking?.licensePlate
          ? reallocateBooking.licensePlate.replace(/[^A-Z0-9]/gi, '').toUpperCase()
          : '';
        if (
          reallocateBooking &&
          ['PAID', 'PAUSED', 'EXPIRED'].includes(reallocateBooking.status) &&
          reallocatePlate === normalizedPlate
        ) {
          excludedReallocateId = reallocateBooking._id;
        }
      }

      const vehicleOverlapQuery = {
        licensePlate: normalizedPlate,
        status: { $in: holdBlockingStatuses },
        scheduledStart: { $lt: end },
        scheduledEnd: { $gt: start }
      };
      if (excludedReallocateId) {
        vehicleOverlapQuery._id = { $ne: excludedReallocateId };
      }

      const vehicleOverlap = await Booking.findOne(vehicleOverlapQuery);
      if (vehicleOverlap) {
        return res.status(400).json({ success: false, message: `Vehicle ${licensePlate} already has another booking overlapping with this time period` });
      }

      try {
        await assertVehicleNotInLot({
          Session,
          licensePlate: normalizedPlate,
          start,
        });
      } catch (lotErr) {
        return res.status(lotErr.statusCode || 400).json({
          success: false,
          code: lotErr.code || 'VEHICLE_CURRENTLY_PARKED',
          message: lotErr.message,
        });
      }
    }

    // Cho phép người dùng giữ nhiều ô đỗ cùng lúc (tối đa 5 ô) để hỗ trợ Bulk Booking
    if (!req.user && normalizedPlate) {
      const activeHoldsCount = await BookingHold.countDocuments({
        licensePlate: normalizedPlate,
        status: 'active',
        expiresAt: { $gt: now },
        ...(replacementHold ? { _id: { $ne: replacementHold._id } } : {}),
      });
      if (activeHoldsCount >= 5) {
        return res.status(400).json({ success: false, message: 'This license plate is holding too many slots. Please try again later.' });
      }
    }

    // Tạo hold mới
    const holdDurationMs = 5 * 60 * 1000; // 5 phút
    const { newHold, blockedUntil } = await mongoose.connection.transaction(async (holdSession) => {
      const retryAt = await reserveBookingCreation(req.user, holdSession);
      if (retryAt) return { blockedUntil: retryAt };
      await assertPublishedSlot(floorId, slotCode, holdSession);
      await authorizeSlotReservation({
        floorId,
        slotCode,
        userId: req.user?._id,
        licensePlate: normalizedPlate,
        at: start,
        end,
        purpose: 'booking',
        session: holdSession,
      });
      const booked = await Booking.exists({
        ...(reallocateBookingId ? { _id: { $ne: reallocateBookingId } } : {}),
        floorId,
        parkingSlot: slotCode,
        status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
        scheduledStart: { $lt: end },
        scheduledEnd: { $gt: start },
      }).session(holdSession);
      if (booked) {
        throw Object.assign(new Error('This slot is already booked.'), { statusCode: 409 });
      }
      const parked = await Session.findOne({ floorId, parkingSlot: slotCode, status: 'active' }).session(holdSession);
      const expectedExit = parked ? expectedSessionCheckout(parked, new Date()) : null;
      const physical = await Slot.findOne({ floorID: floorId, slotNumber: slotCode }).session(holdSession);
      if ((parked && (!expectedExit || expectedExit > start)) || physical?.status === 'maintenance'
        || ((physical?.status === 'occupied' || physical?.aiObservation?.occupied)
          && start <= new Date(Date.now() + 2 * 60 * 60 * 1000) && !expectedExit)) {
        throw Object.assign(new Error('This slot is currently occupied or unavailable.'), { statusCode: 409 });
      }
      const overlappingHold = await BookingHold.exists({
        floorId,
        slotCode,
        status: 'active',
        expiresAt: { $gt: new Date() },
        startTime: { $lt: end },
        endTime: { $gt: start },
        ...(replacementHold ? { _id: { $ne: replacementHold._id } } : {}),
      }).session(holdSession);
      if (overlappingHold) {
        throw Object.assign(new Error('This slot is temporarily held.'), { statusCode: 409 });
      }
      if (req.user && await BookingHold.countDocuments({
        userId: req.user._id,
        status: 'active',
        expiresAt: { $gt: new Date() },
        ...(replacementHold ? { _id: { $ne: replacementHold._id } } : {}),
      }).session(holdSession) >= 5) {
        throw Object.assign(
          new Error('You can only hold a maximum of 5 slots at a time. Please pay or cancel some of your selected slots.'),
          { statusCode: 400 }
        );
      }
      const [created] = await BookingHold.create([{
        userId: req.user ? req.user._id : undefined,
        floorId,
        slotCode,
        licensePlate: normalizedPlate,
        startTime: start,
        endTime: end,
        expiresAt: new Date(now.getTime() + holdDurationMs),
        status: 'active',
        bookingSource: bookingSource || 'WEB_BOOKING',
      }], { session: holdSession });
      if (replacementHold) {
        const replacementResult = await BookingHold.updateOne(
          { _id: replacementHold._id, status: 'active', paymentOrderCode: { $exists: false }, paymentBookingId: { $exists: false } },
          { $set: { status: 'released' } },
          { session: holdSession },
        );
        if (replacementResult.modifiedCount !== 1 && !isKioskHoldRequest) {
          throw Object.assign(new Error('The previous hold changed while this item was being updated. Please try again.'), { statusCode: 409 });
        }
      }
      return { newHold: created };
    });
    if (blockedUntil) return sendBookingCreationLimit(res, blockedUntil);

    // Gửi tín hiệu realtime qua Socket.IO để các màn hình Kiosk & Live Grid cập nhật ô Hold ngay lập tức
    const io = req.app.get('io');
    if (io) {
      if (replacementHold) {
        io.emit('booking:hold_released', {
          holdId: replacementHold._id,
          floorId: replacementHold.floorId,
          slotCode: replacementHold.slotCode,
        });
      }
      io.emit('booking:hold_created', {
        holdId: newHold._id,
        floorId: newHold.floorId,
        slotCode: newHold.slotCode,
        startTime: newHold.startTime,
        endTime: newHold.endTime,
        expiresAt: newHold.expiresAt,
        createdAt: newHold.createdAt,
        bookingSource: newHold.bookingSource || 'WEB_BOOKING',
        licensePlate: newHold.licensePlate || '',
        clientRequestId: typeof req.body?.clientRequestId === 'string' ? req.body.clientRequestId.slice(0, 64) : '',
        holderName: req.user?.fullName || req.user?.username || (String(newHold.bookingSource || '').includes('KIOSK') ? 'Kiosk Driver' : 'Web Customer'),
      });
      const entryGate = String(req.body?.entryGate || '').toUpperCase();
      if (String(newHold.bookingSource || '').startsWith('KIOSK_') && ['ENTRY_1', 'EXIT_1'].includes(entryGate)) {
        io.emit('gate:vehicle_detected', {
          gate: entryGate, mode: 'entry', entryStage: 'held', licensePlate: newHold.licensePlate,
          assignmentAt: new Date(newHold.createdAt).getTime(),
          verifyData: { licensePlate: newHold.licensePlate, assignedSlot: newHold.slotCode, assignedFloorId: newHold.floorId },
          hold: { _id: newHold._id, floorId: newHold.floorId, slotCode: newHold.slotCode, expiresAt: newHold.expiresAt },
        });
      }
      io.emit('parking:slots_updated');
    }

    res.status(201).json({
      success: true,
      message: 'Khóa ô đỗ tạm thời thành công (5 phút)',
      data: newHold
    });

  } catch (error) {
    console.error('Error createBookingHold:', error);
    next(error);
  }
};

/**
 * @desc    Giải phóng BookingHold trước khi hết hạn
 * @route   DELETE /api/bookings/holds/:holdId
 * @access  Optional auth (Kiosk/Guest/Customer)
 */
exports.releaseBookingHold = async (req, res, next) => {
  try {
    const BookingHold = require('../models/BookingHold');
    const { holdId } = req.params;
    const { licensePlate, floorId, slotCode } = req.body || {};

    const hold = await BookingHold.findById(holdId);
    if (!hold) {
      return res.status(404).json({ success: false, message: 'Temporary hold not found' });
    }

    if (hold.status !== 'active') {
      return res.status(200).json({
        success: true,
        message: 'Giữ chỗ tạm thời đã được xử lý trước đó',
        data: hold,
      });
    }

    const isStaffOrAdmin = Boolean(req.user && ['staff', 'admin'].includes(req.user.role));
    if (!isStaffOrAdmin) {
      if (hold.userId) {
        const isOwner = req.user && sameObjectId(hold.userId, req.user._id);
        if (!isOwner) {
          return res.status(403).json({
            success: false,
            message: 'You do not have permission to release this hold',
          });
        }
      } else if (hold.licensePlate) {
        if (!licensePlate || normalizeLicensePlate(licensePlate) !== normalizeLicensePlate(hold.licensePlate)) {
          return res.status(403).json({
            success: false,
            message: 'Thông tin biển số không khớp với giữ chỗ tạm thời',
          });
        }
      } else if (
        !floorId ||
        !slotCode ||
        !sameObjectId(hold.floorId, floorId) ||
        normalizeSlotCode(hold.slotCode) !== normalizeSlotCode(slotCode)
      ) {
        return res.status(403).json({
          success: false,
          message: 'Thông tin ô đỗ không khớp với giữ chỗ tạm thời',
        });
      }
    }

    const released = await BookingHold.updateOne(
      { _id: hold._id, status: 'active', paymentOrderCode: { $exists: false }, paymentBookingId: { $exists: false } },
      { $set: { status: 'released' } },
    );
    if (!released.modifiedCount) {
      return res.status(409).json({ success: false, message: 'This hold changed or is being used for payment.' });
    }
    hold.status = 'released';

    // Gửi tín hiệu giải phóng ô Hold realtime qua Socket.IO
    const io = req.app.get('io');
    if (io) {
      io.emit('booking:hold_released', {
        holdId: hold._id,
        floorId: hold.floorId,
        slotCode: hold.slotCode,
      });
      io.emit('parking:slots_updated');
    }

    res.status(200).json({
      success: true,
      message: 'Temporary slot hold released',
      data: hold,
    });
  } catch (error) {
    console.error('Error releaseBookingHold:', error);
    next(error);
  }
};

exports.quoteBulkBooking = async (req, res, next) => {
  try {
    const { items, bookingSource } = req.body;
    const userId = req.user._id;
    const isAiQuickRequest = bookingSource === 'AI_QUICK';

    if (!items || items.length === 0) {
      throw new Error('Giỏ hàng trống');
    }

    const Service = require('../models/Service');
    const Booking = require('../models/Booking');
    const pricingEngine = require('../services/pricingEngine');

    let grandTotal = 0;
    const quotedItems = [];
    const itemErrors = [];

    // Check items sequentially
    for (const item of items) {
      const vehicleId = item.vehicleId;
      const floorId = item.floorId;
      const parkingSlot = normalizeSlotCode(item.parkingSlot || item.slotCode);
      const scheduledStart = item.scheduledStart || item.startTime;
      const scheduledEnd = item.scheduledEnd || item.endTime;
      const services = normalizeServiceIds(item.services || item.serviceIds || []);
      const voucherId = item.voucherId || null;
      const clientItemId = item.clientItemId;
      const licensePlate = item.licensePlate;

      try {
        await assertPublishedSlot(floorId, parkingSlot);
        const { start, end } = validateBookingTimeRange(scheduledStart, scheduledEnd);
        const vehicle = await resolveCheckoutVehicle({ userId, vehicleId, licensePlate });
        if (!vehicle) throw new Error(`Không tìm thấy xe hợp lệ cho ô đỗ ${parkingSlot}`);

        await authorizeSlotReservation({
          floorId,
          slotCode: parkingSlot,
          userId,
          vehicleId: vehicle._id,
          licensePlate: vehicle.licensePlate,
          at: start,
          end,
          purpose: 'booking',
        });

        // Check VIP Restriction
        if (vehicle.licensePlate) {
          const restriction = await findVipRegisteredVehicleBookingRestriction({
            userId,
            licensePlate: vehicle.licensePlate,
            floorId,
            slotCode: parkingSlot,
            start,
            end
          });
          if (restriction) {
            throw Object.assign(new Error(vipBookingRestrictionMessage(restriction, vehicle.licensePlate)), { code: 'VIP_BOOKING_RESTRICTED' });
          }
        }

        // Check overlapping for vehicle
        const overlappingBooking = await Booking.findOne(buildVehicleBookingOverlapQuery({
          vehicleId: vehicle._id,
          licensePlate: vehicle.licensePlate,
          start,
          end,
        }));
        if (overlappingBooking) {
          throw vehicleBookingOverlapError({
            booking: overlappingBooking,
            licensePlate: vehicle.licensePlate,
            userId,
            vehicleId: vehicle._id,
          });
        }

        // Check if vehicle is currently inside the parking lot
        await assertVehicleNotInLot({
          Session: require('../models/Session'),
          licensePlate: vehicle.licensePlate || normalizeLicensePlate(licensePlate),
          start,
        });

        // Check slot occupation
        const slotOverlapBooking = await Booking.findOne({
          floorId,
          parkingSlot,
          status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
          scheduledStart: { $lt: end },
          scheduledEnd: { $gt: start }
        });
        if (slotOverlapBooking) throw new Error(`Ô đỗ ${parkingSlot} đã có người đặt trong khung giờ đã chọn.`);

        // Check subscription to waive fees if it's the user's own VIP slot
        const subscriptionInfo = await findActiveSlotOwnership({
          floorId,
          slotCode: parkingSlot,
          at: start,
        });
        if (subscriptionInfo && subscriptionInfo.ownerId.toString() !== userId.toString()) {
          throw new Error(`Ô đỗ ${parkingSlot} thuộc gói thuê cố định.`);
        }
        if (subscriptionInfo?.vehicleId) {
          throw Object.assign(
            new Error('Use membership check-in for this vehicle-bound reserved space.'),
            { statusCode: 409 },
          );
        }
        if (isAiQuickRequest && subscriptionInfo) {
          throw Object.assign(
            new Error(`Ô ${parkingSlot} là ô VIP riêng của bạn. Hãy dùng trực tiếp ô VIP, hoặc chọn ô thường khác để đặt theo giờ.`),
            { code: 'VIP_SLOT_HOURLY_BOOKING_NOT_REQUIRED' }
          );
        }

        // Pricing
        const pricing = await pricingEngine.calculatePrice(start, end);
        if (!isAiQuickRequest && subscriptionInfo && subscriptionInfo.ownerId.toString() === userId.toString()) {
          pricing.finalTotal = 0;
        }
        const adjustedParkingTotal = pricing.finalTotal;

        // Services pricing
        let servicesTotal = 0;
        if (services.length > 0) {
          const servicesData = await Service.find({ _id: { $in: services }, isActive: true });
          if (servicesData.length !== services.length) throw Object.assign(new Error('Selected service is unavailable'), { statusCode: 400 });
          for (const s of servicesData) {
            servicesTotal += s.price;
          }
        }

        const baseItemTotal = adjustedParkingTotal + servicesTotal;
        const voucherPreview = voucherId
          ? await voucherService.previewVoucher({
            voucherId,
            userId,
            amount: baseItemTotal,
            serviceIds: services,
          })
          : null;
        const itemTotal = voucherPreview?.discountedAmount ?? baseItemTotal;
        const serviceDiscount = Number(voucherPreview?.serviceDiscount || 0);
        const chargeableServicesTotal = allocateServiceCharges(
          [{ serviceId: 'subtotal', price: Math.max(0, servicesTotal - serviceDiscount) }],
          baseItemTotal - serviceDiscount, itemTotal
        )[0].price;
        grandTotal += itemTotal;

        quotedItems.push({
          clientItemId,
          parkingSlot,
          vehicleId,
          baseTotalAmount: baseItemTotal,
          totalAmount: itemTotal,
          pricingPreview: {
            ...pricing,
            dynamicMultiplier: 1,
            promotionMultiplier: 1,
            promotion: null,
            busynessScore: null,
            level: null,
            adjustedTotal: adjustedParkingTotal,
          },
          dynamicMultiplier: 1,
          servicesTotal: chargeableServicesTotal,
          voucherId,
          voucherDiscount: voucherPreview?.voucherDiscount || 0,
          voucherType: voucherPreview?.type || null,
        });
      } catch (err) {
        itemErrors.push({
          clientItemId,
          message: err.message,
          ...(typeof err.code === 'string' ? { code: err.code } : {}),
          ...(err.data ? { data: err.data } : {}),
        });
      }
    }

    res.status(200).json({
      success: true,
      data: {
        grandTotal,
        items: quotedItems,
        itemErrors
      }
    });
  } catch (error) {
    next(error);
  }
};

async function executeBulkBooking({ body, user, app }, { preparePayment, paymentOrderCode } = {}) {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const { idempotencyKey, items, expectedTotal, bookingSource } = body;
    const userId = user._id;
    const isAiQuickRequest = bookingSource === 'AI_QUICK';

    if (!items || items.length === 0) {
      throw new Error('Giỏ hàng trống');
    }

    const BookingOrder = require('../models/BookingOrder');
    const Booking = require('../models/Booking');
    const BookingService = require('../models/BookingService');
    const BookingHold = require('../models/BookingHold');
    const Service = require('../models/Service');
    const pricingEngine = require('../services/pricingEngine');
    const walletService = require('../services/walletService');
    const contractService = require('../services/contractService');
    const notifTriggers = require('../services/notificationTriggers');

    // Check idempotency
    if (idempotencyKey) {
      const existingOrder = await BookingOrder.findOne({ userId, idempotencyKey }).session(session);
      if (existingOrder) {
        if (paymentOrderCode && existingOrder.metadata?.paymentOrderCode === paymentOrderCode) {
          await session.commitTransaction();
          return { transaction: existingOrder };
        }
        throw new Error('Đơn hàng này đã được thanh toán');
      }
    }

    // Check pending bookings count
    const pendingBookingsCount = await Booking.countDocuments({ userId, status: 'PENDING' }).session(session);
    if (pendingBookingsCount >= MAX_PENDING_BOOKINGS_PER_USER) {
      throw Object.assign(new Error(`Bạn đang có ${pendingBookingsCount} đơn đặt chỗ chưa thanh toán. Vui lòng thanh toán hoặc hủy bớt trước khi tạo đơn mới.`), {
        code: 'TOO_MANY_PENDING_BOOKINGS',
        statusCode: 400,
      });
    }

    // Check active bookings count
    const activeBookingsCount = await Booking.countDocuments({
      userId,
      status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
      scheduledEnd: { $gt: new Date() },
    }).session(session);
    if (activeBookingsCount + items.length > MAX_ACTIVE_BOOKINGS_PER_USER) {
      throw Object.assign(new Error(`Số lượng đặt chỗ vượt quá giới hạn cho phép (${MAX_ACTIVE_BOOKINGS_PER_USER} đơn cùng lúc). Bạn hiện đang có ${activeBookingsCount} đơn.`), {
        code: 'MAX_ACTIVE_BOOKINGS_EXCEEDED',
        statusCode: 400,
      });
    }

    let grandTotal = 0;
    const bookingsToCreate = [];

    // Cache for checking overlaps within the same bulk request
    const internalVehicleReservations = [];
    const internalSlotReservations = [];

    // Check items sequentially
    for (const item of items) {
      const vehicleId = item.vehicleId;
      const floorId = item.floorId;
      const parkingSlot = normalizeSlotCode(item.parkingSlot || item.slotCode);
      const scheduledStart = item.scheduledStart || item.startTime;
      const scheduledEnd = item.scheduledEnd || item.endTime;
      const services = normalizeServiceIds(item.services || item.serviceIds || []);
      const voucherId = item.voucherId || null;
      const holdId = item.holdId;
      const licensePlate = item.licensePlate;

      await assertPublishedSlot(floorId, parkingSlot, session);
      const { start, end } = validateBookingTimeRange(scheduledStart, scheduledEnd);

      const vehicle = await resolveCheckoutVehicle({ userId, vehicleId, licensePlate, session });
      if (!vehicle) throw new Error(`Không tìm thấy xe hợp lệ cho ô đỗ ${parkingSlot}`);

      const normalizedItemPlate = normalizeLicensePlate(vehicle.licensePlate || licensePlate || '');
      await assertAdjacentBookingAcknowledgement({
        userId,
        licensePlate: normalizedItemPlate,
        floorId,
        parkingSlot,
        start,
        end,
        acknowledgement: item.adjacentBookingAcknowledgement,
      });
      // Check VIP Restriction
      if (vehicle.licensePlate) {
        const restriction = await findVipRegisteredVehicleBookingRestriction({
          userId,
          licensePlate: vehicle.licensePlate,
          floorId,
          slotCode: parkingSlot,
          start,
          end
        });
        if (restriction) {
          throw Object.assign(new Error(vipBookingRestrictionMessage(restriction, vehicle.licensePlate)), {
            code: 'VIP_BOOKING_RESTRICTED', statusCode: 400,
          });
        }
      }

      // Check internal overlap for vehicle within the same request
      const internalVehicleOverlap = internalVehicleReservations.find(res => {
        const isSameVehicle = (vehicle._id && res.vehicleId === vehicle._id.toString())
          || res.licensePlate === normalizeLicensePlate(vehicle.licensePlate);
        return isSameVehicle && res.start < end && res.end > start;
      });
      if (internalVehicleOverlap) throw new Error(`Xe ${vehicle.licensePlate} có nhiều lượt đặt chỗ trùng giờ trong cùng yêu cầu`);

      // Check internal overlap for slot within the same request
      const internalSlotOverlap = internalSlotReservations.find(res => {
        return String(res.floorId) === String(floorId)
          && res.parkingSlot === parkingSlot
          && res.start < end
          && res.end > start;
      });
      if (internalSlotOverlap) throw new Error(`Ô đỗ ${parkingSlot} bị chọn trùng giờ trong cùng yêu cầu`);

      // Record internal reservations
      internalVehicleReservations.push({
        vehicleId: vehicle._id ? vehicle._id.toString() : null,
        licensePlate: vehicle.licensePlate ? vehicle.licensePlate.replace(/[^A-Z0-9]/gi, '').toUpperCase() : normalizedItemPlate,
        start, end
      });
      internalSlotReservations.push({ floorId, parkingSlot, start, end });

      // Check overlapping for vehicle in Database
      const overlappingBooking = await Booking.findOne(buildVehicleBookingOverlapQuery({
        vehicleId: vehicle._id,
        licensePlate: vehicle.licensePlate,
        start,
        end,
      })).session(session);
      if (overlappingBooking) {
        throw vehicleBookingOverlapError({
          booking: overlappingBooking,
          licensePlate: vehicle.licensePlate,
          userId,
          vehicleId: vehicle._id,
        });
      }

      // Check if vehicle is currently inside the parking lot (active Session)
      await assertVehicleNotInLot({
        Session: require('../models/Session'),
        licensePlate: vehicle.licensePlate || normalizedItemPlate,
        start,
        session,
      });

      await assertBookingSlotAvailable({
        floorId,
        slotCode: parkingSlot,
        userId,
        vehicleId: vehicle._id,
        licensePlate: vehicle.licensePlate,
        start, end, includePending: Boolean(preparePayment),
        session,
        paymentOrderCode,
      });

      // Check subscription
      const subscriptionInfo = await findActiveSlotOwnership({
        floorId,
        slotCode: parkingSlot,
        at: start,
        session,
      });
      if (subscriptionInfo && subscriptionInfo.ownerId.toString() !== userId.toString()) {
        throw new Error(`Ô đỗ ${parkingSlot} thuộc gói thuê cố định.`);
      }
      if (subscriptionInfo?.vehicleId) {
        throw Object.assign(
          new Error('Use membership check-in for this vehicle-bound reserved space.'),
          { statusCode: 409 },
        );
      }
      if (isAiQuickRequest && subscriptionInfo) {
        throw Object.assign(
          new Error(`Ô ${parkingSlot} là ô VIP riêng của bạn. Hãy dùng trực tiếp ô VIP, hoặc chọn ô thường khác để đặt theo giờ.`),
          { code: 'VIP_SLOT_HOURLY_BOOKING_NOT_REQUIRED', statusCode: 400 }
        );
      }

      // Verify BookingHold to prevent stealing slots
      if (!holdId) {
        throw new Error(`Ô đỗ ${parkingSlot} chưa có phiên giữ chỗ hợp lệ.`);
      }
      const bookingHold = await BookingHold.findOne({
        _id: holdId,
        userId: userId,
        floorId,
        slotCode: parkingSlot,
        status: 'active',
        paymentBookingId: { $exists: false },
        paymentOrderCode: paymentOrderCode ?? { $exists: false },
        expiresAt: { $gt: new Date() }
      }).session(session);
      if (!bookingHold) {
        throw new Error(`Phiên giữ chỗ cho ô đỗ ${parkingSlot} không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.`);
      }
      if (bookingHold.startTime.getTime() !== start.getTime()
        || bookingHold.endTime.getTime() !== end.getTime()) {
        throw new Error(`Phiên giữ chỗ của ô ${parkingSlot} không khớp với thời gian đã chọn.`);
      }

      // Pricing
      const pricing = await pricingEngine.calculatePrice(start, end);
      if (!isAiQuickRequest && subscriptionInfo && subscriptionInfo.ownerId.toString() === userId.toString()) {
        pricing.finalTotal = 0;
      }
      const adjustedParkingTotal = pricing.finalTotal;

      // Services pricing
      let itemServices = [];
      let servicesTotal = 0;
      if (services.length > 0) {
        const servicesData = await Service.find({ _id: { $in: services }, isActive: true }).session(session);
        if (servicesData.length !== services.length) throw Object.assign(new Error('Selected service is unavailable'), { statusCode: 400 });
        for (const s of servicesData) {
          servicesTotal += s.price;
          itemServices.push({
            serviceId: s._id,
            serviceName: s.name,
            price: s.price,
            timeCost: s.timeCost || 30
          });
        }
      }

      const basePrepaidAmount = adjustedParkingTotal + servicesTotal;
      const voucherPreview = voucherId
        ? await voucherService.previewVoucher({
          voucherId,
          userId,
          amount: basePrepaidAmount,
          serviceIds: services,
          session,
        })
        : null;
      const finalPrepaidAmount = voucherPreview?.discountedAmount ?? basePrepaidAmount;
      itemServices = allocateServiceCharges(itemServices, basePrepaidAmount, finalPrepaidAmount,
        voucherPreview?.freeService?._id);
      const chargeableServicesTotal = itemServices.reduce((sum, line) => sum + line.price, 0);
      grandTotal += finalPrepaidAmount;

      bookingsToCreate.push({
        userId,
        vehicleId: vehicle._id,
        licensePlate: vehicle.licensePlate ? vehicle.licensePlate.replace(/[^A-Z0-9]/gi, '').toUpperCase() : normalizedItemPlate,
        floorId,
        parkingSlot,
        scheduledStart: start,
        scheduledEnd: end,
        durationHours: pricing.durationHours,
        prepaidAmount: finalPrepaidAmount,
        basePrepaidAmount,
        parkingAmount: adjustedParkingTotal,
        serviceAmount: chargeableServicesTotal,
        dynamicMultiplier: 1,
        promotionMultiplier: 1,
        promotion: null,
        busynessScore: null,
        adjustedTotal: adjustedParkingTotal,
        paymentMethod: 'wallet',
        status: 'PAID',
        servicesData: itemServices,
        holdId,
        voucherId,
      });
    }

    if (isAiQuickRequest) {
      const confirmedTotal = Number(expectedTotal);
      if (expectedTotal === null || expectedTotal === '' || !Number.isFinite(confirmedTotal) || confirmedTotal < 0) {
        throw Object.assign(new Error('Vui lòng kiểm tra báo giá trước khi xác nhận booking.'), {
          code: 'INVALID_EXPECTED_TOTAL',
          statusCode: 400,
        });
      }
      if (confirmedTotal !== grandTotal) {
        throw Object.assign(new Error('Giá booking đã thay đổi. Vui lòng kiểm tra và xác nhận lại tổng tiền mới.'), {
          code: 'BOOKING_PRICE_CHANGED',
          statusCode: 409,
          data: { expectedTotal: confirmedTotal, currentTotal: grandTotal },
        });
      }
    }

    // Check wallet balance
    const wallet = await walletService.getOrCreateWallet(userId, { session });
    if (preparePayment) {
      const payment = await preparePayment({ bookingsToCreate, grandTotal, wallet, session });
      await session.commitTransaction();
      return payment;
    }
    if (paymentOrderCode && Number(expectedTotal) !== grandTotal) {
      throw Object.assign(new Error('The booking price changed during payment.'), { statusCode: 409 });
    }
    if (wallet.balance < grandTotal) {
      throw new Error('Số dư ví không đủ, vui lòng nạp thêm tiền');
    }

    // Create Order
    const newOrder = await BookingOrder.create([{
      userId,
      status: 'paid',
      itemCount: bookingsToCreate.length,
      grandTotal,
      ...(paymentOrderCode ? { metadata: { paymentOrderCode } } : {}),
      idempotencyKey: idempotencyKey || new mongoose.Types.ObjectId().toString()
    }], { session });

    // Debit wallet
    if (grandTotal > 0) {
      const wt = await walletService.debitWallet(
        userId,
        grandTotal,
        `Payment for ${bookingsToCreate.length} ${bookingsToCreate.length === 1 ? 'booking' : 'bookings'}`,
        { refSource: 'booking_order', refSourceId: newOrder[0]._id, session }
      );
      newOrder[0].walletTransactionId = wt.transaction._id;
      await newOrder[0].save({ session });
    }

    const createdBookingsResponse = [];
    const paidBookings = [];
    const bulkRefundPolicySnapshot = await getEffectiveRefundPolicySnapshot({ session });

    // Create Bookings
    for (const bData of bookingsToCreate) {
      const newBooking = new Booking({
        userId: bData.userId,
        bookingOrderId: newOrder[0]._id,
        vehicleId: bData.vehicleId,
        licensePlate: bData.licensePlate,
        floorId: bData.floorId,
        parkingSlot: bData.parkingSlot,
        scheduledStart: bData.scheduledStart,
        scheduledEnd: bData.scheduledEnd,
        durationHours: bData.durationHours,
        prepaidAmount: bData.basePrepaidAmount,
        paymentMethod: bData.paymentMethod,
        status: bData.status,
        paymentBreakdownSnapshot: {
          dynamicMultiplier: bData.dynamicMultiplier,
          busynessScore: bData.busynessScore,
          adjustedTotal: bData.adjustedTotal,
        },
      });
      if (bData.voucherId) {
        await voucherService.validateAndApplyVoucher({
          voucherId: bData.voucherId,
          booking: newBooking,
          serviceIds: bData.servicesData.map((service) => service.serviceId),
          session,
        });
      }
      await newBooking.save({ session });

      if (bData.servicesData.length > 0) {
        for (const serviceData of bData.servicesData) {
          await BookingService.updateOne(
            { bookingId: newBooking._id, serviceId: serviceData.serviceId },
            { $setOnInsert: { bookingId: newBooking._id, ...serviceData } },
            { upsert: true, session }
          );
        }
      }

      await attachPaidBookingSnapshots(newBooking, {
        parkingAmount: bData.parkingAmount,
        serviceAmount: bData.serviceAmount,
        source: 'calculated',
        dynamicMultiplier: bData.dynamicMultiplier,
        busynessScore: bData.busynessScore,
        adjustedTotal: bData.adjustedTotal,
        refundPolicySnapshot: bulkRefundPolicySnapshot,
        session,
        paymentOrderCode,
      });
      await voucherService.markVoucherUsed({ bookingId: newBooking._id, session });

      // Auto-contract
      try {
        const contract = await contractService.generateContract(newBooking._id);
        if (contract) {
          newBooking.contractId = contract._id;
          await newBooking.save({ session });
          if (contract.status === 'DRAFT') {
            await contractService.activateContract(contract._id, app);
          }
        }
      } catch (err) { }

      // Release hold if any
      if (bData.holdId) {
        await BookingHold.updateOne({ _id: bData.holdId }, { status: 'consumed' }, { session });
      }

      createdBookingsResponse.push({
        bookingId: newBooking._id,
        qrCode: parkingPassService.isPassIssuanceEnabled() ? require('../services/parkingPassQrService').buildParkingPassQrPayload(await parkingPassService.ensureBookingPass(newBooking, { session })) : buildBookingQrPayload(newBooking),
        slotCode: newBooking.parkingSlot,
        licensePlate: newBooking.licensePlate,
        startTime: newBooking.scheduledStart,
        endTime: newBooking.scheduledEnd,
        totalAmount: newBooking.prepaidAmount,
        status: newBooking.status,
      });
      if (newBooking.status === 'PAID') paidBookings.push(newBooking);
    }

    await session.commitTransaction();
    paidBookings.forEach((booking) => {
      notifTriggers.notifyBookingSuccess(app, userId, {
        bookingId: booking._id.toString(),
        slotInfo: `${booking.parkingSlot}`,
      }).catch(() => { });
      emitBookingChanged(app, booking, { action: 'created' });
      notifyBookingPaidSafely(booking, app);
    });
    if (paidBookings.length) queuePaidBookingRewards(paidBookings.map((booking) => booking._id), app);
    return {
      transaction: newOrder[0],
      bookings: createdBookingsResponse,
      ...(isAiQuickRequest ? { grandTotal } : {}),
    };

  } catch (error) {
    if (session.inTransaction()) await session.abortTransaction();
    throw error;
  } finally {
    await session.endSession();
  }
}

exports.executeBulkBooking = executeBulkBooking;
exports.createBulkBooking = async (req, res) => {
  try {
    const data = await executeBulkBooking(req);
    res.status(201).json({ success: true, message: 'Đặt chỗ hàng loạt thành công', data });
  } catch (error) {
    console.error('Error createBulkBooking:', error);
    const isAiQuickRequest = req.body?.bookingSource === 'AI_QUICK';
    res.status(isAiQuickRequest ? (error.statusCode || 400) : 400).json({
      success: false,
      message: error.message || 'Lỗi xử lý đặt chỗ',
      ...(typeof error.code === 'string' ? { code: error.code } : {}),
      ...(isAiQuickRequest && error.data ? { data: error.data } : {}),
    });
  }
};

exports.getAllBookings = async (req, res, next) => {
  try {
    const { date, floorId, bookingId, search } = req.query;
    const { bookingManagementFilter, combineBookingFilters } = require('../utils/bookingManagementFilter');
    const Booking = require('../models/Booking');
    const {
      resolveVietnamCalendarDay,
      buildBookingDayOverlapMatch,
    } = require('../utils/bookingDateRange');

    let filter = {};

    if (date) {
      filter = buildBookingDayOverlapMatch(resolveVietnamCalendarDay(date));
    }

    filter = combineBookingFilters(filter, await bookingManagementFilter({ floorId, search }));

    if (bookingId) {
      filter._id = bookingId;
    }

    const isSummary = String(req.query.summary || '').toLowerCase() === 'true';
    const paginated = req.query.page !== undefined || req.query.limit !== undefined;
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 20)));

    if (isSummary) {
      let summaryQuery = Booking.find(filter)
        .select('licensePlate parkingSlot floorId status scheduledStart scheduledEnd createdAt updatedAt')
        .sort({ scheduledStart: 1, _id: 1 });
      if (paginated) summaryQuery = summaryQuery.skip((page - 1) * limit).limit(limit);
      const bookings = await summaryQuery.lean();
      return res.status(200).json({ success: true, data: bookings });
    }

    let query = Booking.find(filter)
      .populate('userId', 'username email')
      .populate('vehicleId', 'licensePlate brand color')
      .populate('floorId', 'name floorNumber')
      .sort({ scheduledStart: 1, _id: 1 });
    if (paginated) query = query.skip((page - 1) * limit).limit(limit);
    const [bookings, total] = await Promise.all([query.lean(), paginated ? Booking.countDocuments(filter) : Promise.resolve(null)]);

    const userIds = bookings
      .map((booking) => booking.userId?._id)
      .filter(Boolean);
    const userDetails = userIds.length > 0
      ? await UserDetail.find({ userId: { $in: userIds } })
        .select('userId firstName lastName phone')
        .lean()
      : [];
    const enrichedBookings = attachBookingUserDetails(bookings, userDetails);
    const financialSummaries = await getBookingFinancialSummaryMap(enrichedBookings);
    const bookingRows = enrichedBookings.map((booking) => ({
      ...booking,
      financialSummary: financialSummaries.get(String(booking._id)),
    }));

    res.status(200).json({
      success: true,
      data: bookingRows,
      ...(paginated ? { pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } } : {}),
    });
  } catch (error) {
    console.error('Error getAllBookings:', error);
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : 'Lỗi tải danh sách Booking',
    });
  }
};

exports.getActiveMapBookings = async (req, res, next) => {
  try {
    const now = new Date();
    const start = now;
    const end = new Date(now.getTime() + 60 * 1000); // 1 minute range for live map

    const overlappingBookings = await Booking.find({
      status: { $in: BOOKING_STATUSES_THAT_BLOCK_SLOT },
      scheduledStart: { $lt: end },
      scheduledEnd: { $gt: start },
      $or: [
        { status: { $in: ['ACTIVE', 'PAUSED'] } },
        {
          status: 'PAID',
          scheduledStart: { $gt: new Date(now.getTime() - 15 * 60 * 1000) }
        }
      ]
    })
      .populate('userId', 'username email phone')
      .lean();

    res.status(200).json({
      success: true,
      data: overlappingBookings,
    });
  } catch (error) {
    next(error);
  }
};
