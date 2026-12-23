const { authorizeSlotReservation } = require('../services/slotReservationAuthorizationService');
const { assertBookingSlotAvailable } = require('../services/bookingSlotCommitService');
const packageParking = require('../services/packageParkingService');
const axios = require('axios');
const { assertCredentialCurrent, recordPassCommit } = require('../services/parkingTransitionService');
const parkingPassService = require('../services/parkingPassService');
const checkoutAttempts = require('../services/checkoutAttemptService');
const checkoutViolations = require('../services/checkoutViolationService');
const { buildParkingFeeBase } = require('../services/violationParkingBaseService');
const CheckoutAttempt = require('../models/CheckoutAttempt');
const Session = require('../models/Session');
const UserDetail = require('../models/UserDetail');
const User = require('../models/User');
const Vehicle = require('../models/Vehicle');
const Booking = require('../models/Booking');
const BookingHold = require('../models/BookingHold');
const ParkingFloor = require('../models/ParkingFloor');
const Slot = require('../models/Slot');
const Violation = require('../models/Violation');
const SlotAuditLog = require('../models/SlotAuditLog');
const mongoose = require('mongoose');
const MembershipSlotEntitlement = require('../models/MembershipSlotEntitlement');
const Subscription = require('../models/Subscription');
const payos = require('../config/payos');
const cloudinary = require('../config/cloudinary');
const { sendKioskCheckInEmail, sendCheckoutEmail } = require('../utils/emailUtils');
const notifTriggers = require('../services/notificationTriggers');
const aiNotificationEvents = require('../services/aiCopilot/notificationEvents');
const walletService = require('../services/walletService');
const pricingEngine = require('../services/pricingEngine');
const bookingRefundService = require('../services/bookingRefundService');
const earlyCheckInService = require('../services/earlyCheckInService');
const { getEffectiveEarlyArrivalPolicy } = require('../services/earlyArrivalPolicyService');
const { recordParkingRevenue } = require('../services/parkingRevenueService');
const { parseAndVerifyAnyMembershipQr, verifyCurrentMembershipQr } = require('../services/membershipQrService');
const { parseAndVerifyBookingQr } = require('../services/bookingQrService');
const { buildSessionExitQrPayload, parseAndVerifySessionExitQr } = require('../services/sessionQrService');
const { buildCheckoutChallenge, parseAndVerifyCheckoutChallenge } = require('../services/checkoutChallengeService');
const { normalizeLicensePlate, arePlatesMatching } = require('../utils/licensePlateUtils');
const { normalizePhone, getPhoneRegex, getPhoneVariants, getPhoneSearchConditions, claimUserSessionsByPhone } = require('../utils/phoneUtils');
const { triggerBarrierOpen } = require('../routes/iotRoutes');
const { getPrimaryClientUrl } = require('../utils/clientUrlUtils');
const { toPublicActiveSession, toKioskSession } = require('../utils/publicParkingDto');
const { enrichActiveSessionAccounts } = require('../services/activeSessionAccountService');
const {
  createKioskPaymentIntent,
  attachProviderPayment,
  markPaymentIntentPaid,
  markPaymentIntentPaidById,
  markPaymentIntentSettled,
} = require('../services/paymentIntentService');


const normalizeSlotCode = (slotCode = '') => String(slotCode || '').trim().toUpperCase();
const sameObjectId = (a, b) => String(a || '') === String(b || '');
const checkoutPaymentSummary = (intent) => ({
  amountDue: intent.amount,
  amountToPay: intent.amount,
  parkingAmountToPay: intent.metadata?.parkingAmountToPay ?? intent.amount,
  violationAmount: intent.metadata?.violationQuote?.total || 0,
  violationCharges: intent.metadata?.violationQuote?.items || [],
});

const findNextBookingHandoff = async (booking, parkingSession, at = new Date()) => {
  if (!booking?._id || !booking.userId || !booking.licensePlate) return null;
  const { rule } = await getEffectiveEarlyArrivalPolicy(at);
  const boundaryMs = rule.graceMinutes * 60 * 1000;
  const nextBooking = await Booking.findOne({
    _id: { $ne: booking._id },
    userId: booking.userId?._id || booking.userId,
    licensePlate: normalizeLicensePlate(booking.licensePlate),
    status: 'PAID',
    scheduledStart: {
      $gte: new Date(at.getTime() - boundaryMs),
      $lte: new Date(at.getTime() + boundaryMs),
    },
    scheduledEnd: { $gt: at },
  }).sort({ scheduledStart: 1 });
  if (!nextBooking) return null;
  const sameSlot = String(nextBooking.floorId) === String(parkingSession.floorId || booking.floorId)
    && normalizeSlotCode(nextBooking.parkingSlot)
      === normalizeSlotCode(parkingSession.parkingSlot || booking.parkingSlot);
  return {
    bookingId: String(nextBooking._id),
    scheduledStart: nextBooking.scheduledStart,
    graceEntryTime: new Date(new Date(nextBooking.scheduledStart).getTime() - boundaryMs),
    graceMinutes: rule.graceMinutes,
    floorId: String(nextBooking.floorId),
    parkingSlot: normalizeSlotCode(nextBooking.parkingSlot),
    sameSlot,
    moveRequired: !sameSlot,
  };
};

const { getParkingCapacitySnapshot } = require('../services/parkingCapacityService');

const getCanonicalUserPhone = async (userId) => {
  if (!userId) return '';
  const detail = await UserDetail.findOne({ userId }).select('phone').lean();
  return detail?.phone || '';
};

const findApprovedVehicleForOwner = async (ownerId) => {
  if (!ownerId) return null;
  return Vehicle.findOne({ owner: ownerId, status: 'approved' })
    .sort({ isDefault: -1, createdAt: -1 })
    .lean();
};

const { findActiveMembershipAccess } = require('../services/membershipEntryAccessService');

const findLatestExpiredMembershipForSession = async (session, now = new Date()) => {
  if (!session) return null;
  if (session.entitlementId) {
    const ent = await MembershipSlotEntitlement.findOne({
      _id: session.entitlementId,
      expireAt: { $lte: now },
    }).select('expireAt').lean();
    if (ent) return ent;
  }
  if (session.subscriptionId) {
    const sub = await Subscription.findOne({
      _id: session.subscriptionId,
      expireAt: { $lte: now },
    }).select('expireAt').lean();
    if (sub) return sub;
  }
  if (session.userId) {
    const [latestEnt, latestSub] = await Promise.all([
      MembershipSlotEntitlement.findOne({
        ownerId: session.userId,
        expireAt: { $lte: now },
      }).sort({ expireAt: -1 }).select('expireAt').lean(),
      Subscription.findOne({
        user: session.userId,
        paymentStatus: 'paid',
        expireAt: { $lte: now },
      }).sort({ expireAt: -1 }).select('expireAt').lean(),
    ]);
    if (latestEnt && latestSub) {
      return latestEnt.expireAt >= latestSub.expireAt ? latestEnt : latestSub;
    }
    return latestEnt || latestSub || null;
  }
  return null;
};

const isSlotCurrentlyBlocked = async (floorId, slotCode, { allowBookedStatus = false } = {}) => {
  if (!floorId || !slotCode) return false;
  const normalizedCode = normalizeSlotCode(slotCode);
  const [occupyingSession, blockedSlotDoc] = await Promise.all([
    Session.findOne({
      floorId,
      parkingSlot: normalizedCode,
      status: 'active',
    }).select('_id').lean(),
    Slot.findOne({
      floorID: floorId,
      slotNumber: normalizedCode,
      $or: [
        { status: allowBookedStatus ? { $in: ['maintenance', 'occupied'] } : { $in: ['maintenance', 'occupied', 'booked'] } },
        { 'aiObservation.occupied': true },
      ],
    }).select('_id').lean(),
  ]);
  return Boolean(occupyingSession || blockedSlotDoc);
};

const buildSessionSlotAuditFilter = (session) => {
  const orConditions = [{ sessionId: session._id }];
  if (session.licensePlate) {
    orConditions.push({
      detectedPlate: session.licensePlate,
      $or: [{ sessionId: null }, { sessionId: { $exists: false } }],
      ...(session.checkInTime ? { createdAt: { $gte: new Date(session.checkInTime) } } : {}),
    });
  }
  return {
    changeType: { $in: ['VIOLATION_DETECTED', 'WARNING_ISSUED'] },
    $or: orConditions,
  };
};

/**
 * Resolve the customer User ObjectId whose Wallet is authorized for a session.
 * Non-WALK_IN sessions use session.userId directly; WALK_IN sessions require a
 * matching approved Vehicle record (verified by plate and, when present, session.userId).
 */
const resolveWalletOwnerForSession = async (session) => {
  if (!session) return null;
  if (session.type !== 'WALK_IN') {
    return session.userId || null;
  }

  const cleanPlate = normalizeLicensePlate(session.licensePlate || '');
  if (!cleanPlate) return null;

  const hasRealDb = mongoose.connection?.readyState === 1;
  const isVehicleFindOneMocked = Vehicle.findOne?.name !== 'findOne';
  if (!hasRealDb && !isVehicleFindOneMocked) {
    return null;
  }

  const approvedVehicleQuery = {
    licensePlate: cleanPlate,
    status: 'approved',
    ...(session.userId ? { owner: session.userId } : {}),
  };

  let approvedVehicle = await Vehicle.findOne(approvedVehicleQuery).select('owner').lean();
  if (!approvedVehicle && session.userId) {
    approvedVehicle = await Vehicle.findOne({
      licensePlate: { $regex: new RegExp(`^${cleanPlate}$`, 'i') },
      owner: session.userId,
      status: 'approved',
    }).select('owner').lean();
  }

  return approvedVehicle?.owner || null;
};

const lookupPlateViolations = async (cleanPlate, registeredVehicle = null, { session = null } = {}) => {
  const empty = {
    hasViolations: false,
    pendingFineCount: 0,
    totalPendingFine: 0,
    pendingFines: [],
    slotViolations: [],
  };

  if (mongoose.connection?.readyState !== 1 || !cleanPlate) {
    return empty;
  }

  try {
    const vehicleIds = registeredVehicle?._id ? [registeredVehicle._id] : [];
    if (!vehicleIds.length) {
      const matchedVehicles = await Vehicle.find({ licensePlate: cleanPlate }).select('_id').lean();
      matchedVehicles.forEach((v) => vehicleIds.push(v._id));
    }

    const slotViolationFilter = session
      ? { ...buildSessionSlotAuditFilter(session), status: 'PENDING' }
      : {
        detectedPlate: cleanPlate,
        changeType: { $in: ['VIOLATION_DETECTED', 'WARNING_ISSUED'] },
        status: 'PENDING',
      };

    const [pendingFines, slotViolations] = await Promise.all([
      vehicleIds.length > 0
        ? Violation.find({ vehicleId: { $in: vehicleIds }, status: 'PENDING' })
          .sort({ createdAt: -1 })
          .select('title description fineAmount status createdAt')
          .lean()
        : [],
      SlotAuditLog.find(slotViolationFilter)
        .sort({ createdAt: -1 })
        .select('violationType violationMessage slotCode createdAt status')
        .lean(),
    ]);

    const totalPendingFine = pendingFines.reduce((sum, v) => sum + Number(v.fineAmount || 0), 0);
    return {
      hasViolations: pendingFines.length > 0 || slotViolations.length > 0,
      pendingFineCount: pendingFines.length,
      totalPendingFine,
      pendingFines: pendingFines.slice(0, 5),
      slotViolations: slotViolations.slice(0, 5),
    };
  } catch (err) {
    console.warn('[lookupPlateViolations] Failed:', err.message);
    return empty;
  }
};

/**
 * Xác thực biển số xe khi đến Kiosk
 * POST /api/sessions/verify-plate
 */
exports.verifyPlate = async (req, res, next) => {
  const verifiedAt = Date.now();
  try {
    const { licensePlate, phone: inputPhone } = req.body;
    if (!licensePlate) {
      return res.status(400).json({ success: false, message: 'License plate is required' });
    }

    const cleanPlate = normalizeLicensePlate(licensePlate);


    // 1. Kiểm tra xe đang có session ACTIVE trong bãi không
    const activeSession = await Session.findOne({ licensePlate: cleanPlate, status: 'active' });
    if (activeSession) {
      const violations = await lookupPlateViolations(cleanPlate);

      try {
        const io = req.app?.get('io');
        if (io && cleanPlate) {
          io.emit('gate:vehicle_detected', {
            gate: String(req.body?.gate || 'ENTRY_1').toUpperCase(),
            mode: 'entry',
            assignmentAt: verifiedAt,
            verifyData: { isActive: true, licensePlate: cleanPlate, parkingSlot: activeSession.parkingSlot, floorId: activeSession.floorId, verifiedAt },
            licensePlate: cleanPlate,
            vehicleModelInfo: 'Vehicle already in parking lot',
            registeredOwnerName: null,
            phone: activeSession.phone || null,
            assignedSlot: activeSession.parkingSlot || null,
            assignedFloorId: activeSession.floorId?._id || activeSession.floorId || null,
            floorName: 'Floor 1',
            isPreBooked: false,
            isRegisteredVehicle: false,
            hasWallet: false,
            entryImageBase64: req.body?.entryImageBase64 || null,
            errorMessage: 'Vehicle already has an active session inside',
            timestamp: Date.now()
          });
        }
      } catch (_) { }

      return res.status(200).json({
        success: true,
        data: {
          isActive: true,
          verifiedAt,
          licensePlate: cleanPlate,
          sessionType: activeSession.type || null,
          parkingSlot: activeSession.parkingSlot || null,
          floorId: activeSession.floorId || null,
          violations,
        }
      });
    }

    // 2. Kiểm tra xe đăng ký chính chủ
    const fuzzyPlateRegex = new RegExp(`^${cleanPlate.split('').join('[-. ]*')}$`, 'i');
    const plateVariants = [cleanPlate, licensePlate.trim()].filter(Boolean);

    let registeredVehicle = await Vehicle.findOne({
      $or: [
        { licensePlate: cleanPlate },
        { licensePlate: fuzzyPlateRegex },
        { licensePlate: { $in: plateVariants } },
      ],
      status: 'approved'
    });

    let isVIP = false;
    let isRegisteredVehicle = false;
    let phone = null;
    let userId = null;
    let isMonthly = false;
    let subscription = null;
    let quotaExhausted = false;
    let vipSlotOccupiedByOther = false;
    let vipOriginalSlot = null;
    let requiresVipSlotSelection = false;
    let vipAvailableSlots = [];
    let registeredOwnerName = null;
    let vehicleModelInfo = null;
    let walletBalance = 0;
    let hasWallet = false;

    if (registeredVehicle) {
      isRegisteredVehicle = true;
      userId = registeredVehicle.owner;
      const [userDetail, registeredUser] = await Promise.all([
        UserDetail.findOne({ userId }),
        User.findById(userId).select('username fullName email phone membership')
      ]);
      phone = userDetail?.phone || registeredUser?.phone || phone;
      registeredOwnerName = registeredUser?.fullName || userDetail?.fullName || registeredUser?.username || 'Customer';
      vehicleModelInfo = [registeredVehicle.brand, registeredVehicle.model, registeredVehicle.color].filter(Boolean).join(' - ');

      if (registeredUser && registeredUser.membership && registeredUser.membership.isVip && new Date(registeredUser.membership.expireAt) > new Date()) {
        isVIP = true;
      }

      const hasRealDb = mongoose.connection?.readyState === 1;
      const isWalletMocked = walletService.getOrCreateWallet?.name !== 'getOrCreateWallet';
      if (hasRealDb || isWalletMocked) {
        try {
          const wallet = await walletService.getOrCreateWallet(userId);
          if (wallet) {
            hasWallet = true;
            walletBalance = Number(wallet.balance || 0);
          }
        } catch (wErr) {
          console.warn('Could not load wallet for verifyPlate:', wErr.message);
        }
      }

      // Check Subscription (gói tháng/năm)
      const activeSubscription = await findActiveMembershipAccess(userId, new Date(), cleanPlate);

      if (activeSubscription && activeSubscription.slots && activeSubscription.slots.length > 0) {
        const freeVipSlots = [];
        let occupiedBySelfCount = 0;

        for (const slot of activeSubscription.slots) {
          const slotCode = slot.slotCode;
          const floorId = slot.floorId?._id || slot.floorId;
          if (slotCode && floorId) {
            const occupyingSession = await Session.findOne({
              floorId,
              parkingSlot: normalizeSlotCode(slotCode),
              status: 'active'
            });

            // Also check physical camera occupancy or maintenance on the VIP slot
            const physicallyBlockedSlot = await Slot.findOne({
              floorID: floorId,
              slotNumber: normalizeSlotCode(slotCode),
              $or: [
                { status: { $in: ['maintenance', 'occupied'] } },
                { 'aiObservation.occupied': true },
              ],
            }).select('_id').lean();

            // Handle race condition: check if slot is held by another process (like Vehicle 1 at Step 3)
            const holding = await BookingHold.findOne({
              floorId,
              slotCode: normalizeSlotCode(slotCode),
              status: 'active',
              expiresAt: { $gt: new Date() }
            });

            if (!occupyingSession && !physicallyBlockedSlot && !holding) {
              freeVipSlots.push(slot);
            } else if (occupyingSession && occupyingSession.userId && occupyingSession.userId.toString() === userId.toString()) {
              occupiedBySelfCount++;
            } else if (holding && holding.userId && holding.userId.toString() === userId.toString()) {
              occupiedBySelfCount++;
            }
          }
        }

        if (occupiedBySelfCount >= activeSubscription.slots.length) {
          quotaExhausted = true;
        } else if (freeVipSlots.length > 0) {
          isMonthly = true;
          subscription = activeSubscription;
          subscription.assignedSlot = freeVipSlots[0];
          if (freeVipSlots.length > 1) {
            requiresVipSlotSelection = true;
            vipAvailableSlots = freeVipSlots.map((s) => ({
              slotCode: normalizeSlotCode(s.slotCode),
              floorId: s.floorId?._id || s.floorId,
              floorName: s.floorId?.name || null,
            }));
          }
        } else if (occupiedBySelfCount < activeSubscription.slots.length) {
          // If all slots are occupied, but AT LEAST ONE is occupied by a stranger/blocked, allow free VIP reallocation
          isMonthly = true;
          vipSlotOccupiedByOther = true;
          vipOriginalSlot = activeSubscription.slots[0]?.slotCode || null;
          subscription = activeSubscription;
        }
      }
    }

    // Chỉ fallback SĐT từ session cũ nếu xe chưa đăng ký thuộc chủ sở hữu nào (walk-in)
    if (!isRegisteredVehicle) {
      const pastSession = await Session.findOne({
        $or: [
          { licensePlate: cleanPlate },
          { licensePlate: fuzzyPlateRegex },
          { licensePlate: { $in: plateVariants } },
        ],
      }).sort({ checkInTime: -1 }).select('phone userId').lean();

      if (!phone && pastSession?.userId) {
        const [pastUserDetail, pastUser] = await Promise.all([
          UserDetail.findOne({ userId: pastSession.userId }).select('phone fullName').lean(),
          User.findById(pastSession.userId).select('phone fullName username').lean(),
        ]);
        phone = pastUserDetail?.phone || pastUser?.phone || null;
        if (!registeredOwnerName && (pastUserDetail?.fullName || pastUser?.fullName || pastUser?.username)) {
          registeredOwnerName = pastUserDetail?.fullName || pastUser?.fullName || pastUser?.username;
        }
        if (!userId) {
          userId = pastSession.userId;
        }
      }

      if (!phone && pastSession?.phone) {
        phone = pastSession.phone;
      }
    }

    // Tra cứu thông tin người dùng qua SĐT nếu chưa tìm thấy bằng xe đã đăng ký
    if (!userId && (inputPhone || phone)) {
      const cleanPhone = normalizePhone(inputPhone || phone);
      if (cleanPhone) {
        try {
          const [uDetail, uDoc] = await Promise.all([
            UserDetail.findOne({ phone: cleanPhone }).lean(),
            User.findOne({ phone: cleanPhone }).select('username fullName email phone membership').lean(),
          ]);
          const matchedUserId = uDetail?.userId || uDoc?._id;
          if (matchedUserId) {
            userId = matchedUserId;
            phone = cleanPhone;
            const registeredUser = uDoc || await User.findById(userId).select('username fullName email phone membership').lean();
            if (!registeredOwnerName) {
              registeredOwnerName = uDetail?.fullName || registeredUser?.fullName || registeredUser?.username || 'Customer';
            }
            if (registeredUser && registeredUser.membership && registeredUser.membership.isVip && new Date(registeredUser.membership.expireAt) > new Date()) {
              isVIP = true;
            }

            const hasRealDb = mongoose.connection?.readyState === 1;
            const isWalletMocked = walletService.getOrCreateWallet?.name !== 'getOrCreateWallet';
            if (hasRealDb || isWalletMocked) {
              try {
                const wallet = await walletService.getOrCreateWallet(userId);
                if (wallet) {
                  hasWallet = true;
                  walletBalance = Number(wallet.balance || 0);
                }
              } catch (wErr) {
                console.warn('Could not load wallet for verifyPlate (by phone):', wErr.message);
              }
            }
          }
        } catch (_) { }
      }
    }

    // 3. Kiểm tra xe có Booking đang hợp lệ (PAID / PAUSED)
    const now = new Date();

    // Tìm Booking của hôm nay (được đến sớm tối đa 15 phút miễn phí, đến muộn tối đa 30 phút nếu chưa check-in)
    const earlyArrivalPolicy = await getEffectiveEarlyArrivalPolicy(now);
    const earlyCheckinLimit = new Date(now.getTime() + earlyArrivalPolicy.rule.graceMinutes * 60 * 1000);
    const lateCheckinLimit = new Date(now.getTime() - 30 * 60 * 1000);
    const cancelCheckinLimit = new Date(now.getTime() - 30 * 60 * 1000); // Tối đa 30 phút trễ để vớt vát

    const plateMatchFilter = {
      $or: [
        { licensePlate: cleanPlate },
        { licensePlate: fuzzyPlateRegex },
        { licensePlate: { $in: plateVariants } },
      ]
    };

    let booking = await Booking.findOne({
      $and: [
        plateMatchFilter,
        {
          $or: [
            {
              status: 'PAID',
              scheduledStart: { $lte: earlyCheckinLimit, $gte: lateCheckinLimit }
            },
            {
              status: 'PAUSED',
              scheduledStart: { $lte: earlyCheckinLimit }
            },
            {
              status: 'EXPIRED',
              scheduledStart: { $gte: cancelCheckinLimit }
            }
          ],
        },
      ],
      scheduledEnd: { $gte: now }
    }).sort({ scheduledStart: 1 }).populate('floorId vehicleId');

    if (booking?.vehicleId && !registeredVehicle) {
      registeredVehicle = booking.vehicleId;
      isRegisteredVehicle = true;
      if (!vehicleModelInfo && registeredVehicle.brand) {
        vehicleModelInfo = [registeredVehicle.brand, registeredVehicle.model, registeredVehicle.color].filter(Boolean).join(' - ');
      }
    }

    if (booking?.userId) {
      try {
        const [bUser, bUserDetail] = await Promise.all([
          User.findById(booking.userId).select('username fullName email').lean(),
          UserDetail.findOne({ userId: booking.userId }).select('phone fullName').lean()
        ]);
        if (bUser || bUserDetail) {
          if (!registeredOwnerName) {
            registeredOwnerName = bUserDetail?.fullName || bUser?.fullName || bUser?.username || 'Customer';
          }
          phone = bUserDetail?.phone || booking.phone || null;
          const hasDbForBookingWallet = mongoose.connection?.readyState === 1 || walletService.getOrCreateWallet?.name !== 'getOrCreateWallet';
          if (hasDbForBookingWallet) {
            const bWallet = await walletService.getOrCreateWallet(booking.userId);
            if (bWallet) {
              hasWallet = true;
              walletBalance = Number(bWallet.balance || 0);
            }
          }
        }
      } catch (_) { }
    }

    const hasPreBooking = !!booking;
    const isPausedResume = Boolean(booking && booking.status === 'PAUSED');
    let requiresSlotReallocation = false;
    let slotAutoReallocated = false;
    let autoAssignedSlot = null;
    let autoAssignedFloorId = null;
    let autoAssignedFloorName = null;
    let reallocationReason = null;
    let bookingOriginalSlot = null;
    let upcomingBookingTooEarly = null;
    let sameOwnerAlternateBooking = null;

    // Kiểm tra xem ô đỗ của Booking (PAID / PAUSED / EXPIRED) có đang bị chiếm hoặc bảo trì không
    if (booking && booking.floorId && booking.parkingSlot) {
      const normalizedSlot = normalizeSlotCode(booking.parkingSlot);
      const floorIdVal = booking.floorId._id || booking.floorId;

      const hasRealDb = mongoose.connection?.readyState === 1;
      const isHoldMocked = BookingHold.findOne !== mongoose.Model.findOne;
      const [otherSession, slotDoc, otherHold] = await Promise.all([
        Session.findOne({
          floorId: floorIdVal,
          parkingSlot: normalizedSlot,
          status: 'active',
        }).select('_id licensePlate').lean(),
        Slot.findOne({
          floorID: floorIdVal,
          slotNumber: normalizedSlot,
        }).select('_id status aiObservation').lean(),
        (hasRealDb || isHoldMocked)
          ? BookingHold.findOne({
              floorId: floorIdVal,
              slotCode: normalizedSlot,
              status: 'active',
              expiresAt: { $gt: now },
            }).select('_id licensePlate').lean()
          : Promise.resolve(null),
      ]);

      const isSessionOccupiedByOther = Boolean(
        otherSession && (!otherSession.licensePlate || normalizeLicensePlate(otherSession.licensePlate) !== cleanPlate)
      );
      const isMaint = slotDoc?.status === 'maintenance';
      const isPhysicallyOccupiedByStranger = Boolean(
        slotDoc?.aiObservation?.occupied &&
        slotDoc.aiObservation?.detectedPlate &&
        normalizeLicensePlate(slotDoc.aiObservation.detectedPlate) !== cleanPlate
      );
      const isHeldByOther = Boolean(
        otherHold && (!otherHold.licensePlate || normalizeLicensePlate(otherHold.licensePlate) !== cleanPlate)
      );
      const isBlocked = Boolean(isSessionOccupiedByOther || isMaint || isPhysicallyOccupiedByStranger || isHeldByOther);

      if (isBlocked) {
        bookingOriginalSlot = booking.parkingSlot;
        if (isPausedResume) {
          // SMART AUTO-REALLOCATION for PAUSED bookings resuming when original slot is occupied
          try {
            const { getAvailableSlotsForRange } = require('./bookingController');
            const availableSlots = await getAvailableSlotsForRange(now, booking.scheduledEnd, booking.userId, {
              excludeBookingId: booking._id,
            });

            if (availableSlots && availableSlots.length > 0) {
              // Priority 1: Same floor
              const sameFloorSlots = availableSlots.filter(s => String(s.floorId) === String(floorIdVal));
              const candidate = sameFloorSlots.length > 0 ? sameFloorSlots[0] : availableSlots[0];

              if (candidate) {
                autoAssignedSlot = candidate.slotCode;
                autoAssignedFloorId = candidate.floorId;
                autoAssignedFloorName = candidate.floorName;
                slotAutoReallocated = true;
                reallocationReason = `Original slot ${booking.parkingSlot} was obstructed by an unauthorized vehicle. Conflict-free replacement slot ${candidate.slotCode} automatically assigned until ${new Date(booking.scheduledEnd).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}.`;
              }
            }
          } catch (reallocErr) {
            console.error('[verifyPlate] Auto-reallocation error:', reallocErr);
          }
        }

        if (!slotAutoReallocated) {
          requiresSlotReallocation = true;
        }
      }
    } else if (!booking) {
      const futureBooking = await Booking.findOne({
        ...plateMatchFilter,
        status: { $in: ['PAID', 'PAUSED'] },
        scheduledStart: { $gt: earlyCheckinLimit },
        scheduledEnd: { $gte: now },
      }).sort({ scheduledStart: 1 }).populate('floorId', 'name floorNumber').lean();

      if (futureBooking) {
        upcomingBookingTooEarly = await earlyCheckInService.findEarlyCheckInContext(futureBooking, now);
      }

      // Kiểm tra xem cùng chủ xe (userId hoặc số điện thoại) có đặt trước cho xe khác trong cùng khung giờ không
      if (userId || inputPhone || phone) {
        try {
          const ownerConditions = [];
          if (userId) ownerConditions.push({ userId });
          const targetPhone = normalizePhone(inputPhone || phone);
          if (targetPhone) ownerConditions.push({ phone: targetPhone });

          const altBooking = await Booking.findOne({
            $or: ownerConditions,
            status: { $in: ['PAID', 'PAUSED'] },
            scheduledStart: { $lte: earlyCheckinLimit, $gte: lateCheckinLimit },
            scheduledEnd: { $gte: now },
            licensePlate: { $not: fuzzyPlateRegex },
          }).sort({ scheduledStart: 1 }).populate('floorId').lean();

          if (altBooking) {
            sameOwnerAlternateBooking = {
              bookingId: altBooking._id,
              originalPlate: altBooking.licensePlate,
              incomingPlate: cleanPlate,
              parkingSlot: altBooking.parkingSlot,
              floorId: altBooking.floorId?._id || altBooking.floorId,
              floorName: altBooking.floorId?.name || 'Floor 1',
              scheduledStart: altBooking.scheduledStart,
              scheduledEnd: altBooking.scheduledEnd,
              ownerName: registeredOwnerName || 'Customer',
            };
          }
        } catch (altErr) {
          console.error('[verifyPlate] Alternate booking check error:', altErr);
        }
      }
    }

    // 4. Kiểm tra bãi đầy (Dành cho Walk-in - TC7) và Auto-assign slot cho VIP
    let isFull = false;
    let vipAssignedSlot = null;
    let vipAssignedFloorId = null;
    let vipAssignedFloorName = null;

    if (!hasPreBooking && !isMonthly) {
      const floors = await ParkingFloor.find({ status: { $nin: ['draft', 'archived'] } });
      let totalSlots = 0;
      const validSlotCodesByFloor = {};
      const allSlots = [];

      for (const f of floors) {
        let parsedLayout = null;
        if (typeof f.layoutData === 'string') {
          try {
            parsedLayout = JSON.parse(f.layoutData);
          } catch (e) {
            console.error('Failed to parse layoutData', e);
          }
        } else {
          parsedLayout = f.layoutData;
        }

        if (parsedLayout && parsedLayout.elements) {
          const slots = parsedLayout.elements.filter(el =>
            ['slot', 'slot-ev', 'slot-handicap', 'slot-moto'].includes(el.type) &&
            el.name && el.name.trim() !== ''
          );
          totalSlots += slots.length;
          validSlotCodesByFloor[f._id.toString()] = slots.map(s => s.name);
          slots.forEach(s => {
            allSlots.push({ floorId: f._id, floorName: f.name, slotCode: s.name });
          });
        }
      }

      const unavailableKeys = new Set();

      // Add maintenance, physically occupied, AI-detected vehicles, and active reserved slots
      const overrideSlots = await Slot.find({
        $or: [
          { status: 'maintenance' },
          { status: 'occupied' },
          { 'aiObservation.occupied': true },
          { reservedFor: { $ne: null }, $or: [{ reservedUntil: null }, { reservedUntil: { $gt: now } }] }
        ]
      });
      for (const mSlot of overrideSlots) {
        const floorIdStr = mSlot.floorID?.toString();
        if (floorIdStr && validSlotCodesByFloor[floorIdStr]?.includes(mSlot.slotNumber)) {
          unavailableKeys.add(`${floorIdStr}_${mSlot.slotNumber}`);
        }
      }

      // Add active sessions
      const activeSessions = await Session.find({ status: 'active' }).select('floorId parkingSlot').lean();
      for (const session of activeSessions) {
        if (session.floorId && session.parkingSlot) {
          unavailableKeys.add(`${session.floorId.toString()}_${session.parkingSlot}`);
        }
      }

      // Add upcoming bookings
      const upcomingBookings = await Booking.find({
        status: { $in: ['PAID', 'PAUSED'] },
        scheduledStart: { $lte: new Date(now.getTime() + 30 * 60 * 1000) },
        scheduledEnd: { $gte: now }
      }).select('floorId parkingSlot').lean();
      for (const booking of upcomingBookings) {
        if (booking.floorId && booking.parkingSlot) {
          unavailableKeys.add(`${booking.floorId.toString()}_${booking.parkingSlot}`);
        }
      }

      // If the number of unique unavailable slots is >= total slots, the lot is full
      if (unavailableKeys.size >= totalSlots) {
        isFull = true;
      } else if (isVIP || isRegisteredVehicle) {
        const availableSlots = allSlots.filter(s => !unavailableKeys.has(`${s.floorId.toString()}_${s.slotCode}`));
        // Gợi ý ô cuối nếu chỉ còn 1 chỗ (không coi là đã auto-assign FastPass)
        if (availableSlots.length === 1) {
          vipAssignedSlot = availableSlots[0].slotCode;
          vipAssignedFloorId = availableSlots[0].floorId;
          vipAssignedFloorName = availableSlots[0].floorName;
        }
      }
    }

    let effectiveAssignedSlot =
      (booking && (slotAutoReallocated ? autoAssignedSlot : (!requiresSlotReallocation ? booking.parkingSlot : null)))
      || (!requiresVipSlotSelection ? subscription?.assignedSlot?.slotCode : null)
      || null;
    let effectiveAssignedFloorId =
      (booking && (slotAutoReallocated ? autoAssignedFloorId : (!requiresSlotReallocation ? (booking.floorId?._id || booking.floorId) : null)))
      || (!requiresVipSlotSelection ? (subscription?.assignedSlot?.floorId?._id || subscription?.assignedSlot?.floorId) : null)
      || null;
    let effectiveAssignedFloorName =
      (booking && (slotAutoReallocated ? autoAssignedFloorName : (!requiresSlotReallocation ? booking.floorId?.name : null)))
      || (!requiresVipSlotSelection ? subscription?.assignedSlot?.floorId?.name : null)
      || null;

    let membershipAccess = null;
    if (effectiveAssignedSlot && effectiveAssignedFloorId) {
      try {
        await authorizeSlotReservation({ floorId: effectiveAssignedFloorId, slotCode: effectiveAssignedSlot,
          userId: registeredVehicle?.owner || userId, licensePlate: cleanPlate, at: now });
        if (isMonthly && registeredVehicle) membershipAccess = { allowed: true, licensePlate: cleanPlate,
          floorId: String(effectiveAssignedFloorId?._id || effectiveAssignedFloorId), slotCode: effectiveAssignedSlot };
      } catch (error) {
        if (!['SLOT_RESERVATION_OWNER_MISMATCH', 'SLOT_RESERVATION_VEHICLE_MISMATCH', 'SLOT_RESERVATION_INCONSISTENT', 'RESERVATION_SLOT_NOT_FOUND'].includes(error.code)) throw error;
        effectiveAssignedSlot = null; effectiveAssignedFloorId = null; effectiveAssignedFloorName = null;
        requiresSlotReallocation = true;
        isMonthly = false;
      }
    }
    const remainingMs = booking && booking.scheduledEnd ? Math.max(0, new Date(booking.scheduledEnd).getTime() - now.getTime()) : 0;
    const remainingHours = Math.floor(remainingMs / 3600000);
    const remainingMinutes = Math.floor((remainingMs % 3600000) / 60000);

    const violations = await lookupPlateViolations(cleanPlate, registeredVehicle);

    const verificationData = {
        verifiedAt,
        isActive: false,
        licensePlate: cleanPlate,
        isFull,
        isMonthly,
        hasPreBooking,
        isPausedResume,
        slotAutoReallocated,
        reallocationReason,
        remainingHours,
        remainingMinutes,
        bookingEnd: booking?.scheduledEnd || null,
        bookingId: booking?._id || null,
        bookingDurationHours: booking?.durationHours || null,
        bookingMode: booking ? 'booking' : null,
        isVIP,
        isRegisteredVehicle,
        isKnownGuest: !!phone || isVIP || isRegisteredVehicle,
        phone: phone || null,
        registeredVehicleInfo: (isRegisteredVehicle || booking?.userId || hasWallet) ? {
          isRegistered: Boolean(isRegisteredVehicle),
          isRegisteredVehicle: Boolean(isRegisteredVehicle),
          isMemberAccount: Boolean(isRegisteredVehicle || booking?.userId || hasWallet),
          ownerId: userId || booking?.userId || null,
          ownerName: registeredOwnerName || 'Khách hàng',
          phone: phone || null,
          brand: registeredVehicle?.brand || null,
          model: registeredVehicle?.model || null,
          color: registeredVehicle?.color || null,
          vehicleType: registeredVehicle?.vehicleType || 'car',
          vehicleModelInfo: vehicleModelInfo || (registeredVehicle?.brand ? [registeredVehicle.brand, registeredVehicle.model, registeredVehicle.color].filter(Boolean).join(' - ') : null),
        } : null,
        walletInfo: {
          hasWallet,
          balance: walletBalance,
          canAutoPay: walletBalance >= 20000,
          isSufficientForFastExit: walletBalance >= 20000,
        },
        assignedSlot: effectiveAssignedSlot,
        membershipAccess,
        assignedFloorId: effectiveAssignedFloorId,
        assignedFloorName: effectiveAssignedFloorName,
        suggestedSlot: vipAssignedSlot || null,
        suggestedFloorId: vipAssignedFloorId || null,
        suggestedFloorName: vipAssignedFloorName || null,
        requiresSlotReallocation: Boolean(requiresSlotReallocation || vipSlotOccupiedByOther),
        requiresVipSlotSelection,
        vipAvailableSlots,
        isBookingReallocation: Boolean(booking && (requiresSlotReallocation || slotAutoReallocated)),
        vipSlotOccupiedByOther,
        originalSlot: bookingOriginalSlot || vipOriginalSlot || null,
        upcomingBookingTooEarly,
        sameOwnerAlternateBooking,
        quotaExhausted,
        violations,
    };
    res.status(200).json({ success: true, data: verificationData });

    try {
      const io = req.app?.get('io');
      if (io) {
        io.emit('gate:vehicle_detected', {
          gate: String(req.body?.gate || 'ENTRY_1').toUpperCase(),
          mode: 'entry',
          licensePlate: cleanPlate,
          vehicleModelInfo: vehicleModelInfo || 'Vehicle',
          registeredOwnerName: registeredOwnerName || null,
          phone: phone || null,
          assignedSlot: effectiveAssignedSlot,
          assignedFloorId: effectiveAssignedFloorId,
          floorName: effectiveAssignedFloorName,
          verifyData: verificationData,
          assignmentAt: verifiedAt,
          isPreBooked: hasPreBooking,
          isRegisteredVehicle,
          hasWallet,
          entryImageBase64: req.body?.entryImageBase64 || null,
          timestamp: Date.now()
        });
      }
    } catch (_) { }

  } catch (error) {
    console.error('verifyPlate error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/**
 * Check if the parking lot is full for walk-in guests
 * GET /api/sessions/check-full
 */
exports.checkParkingFull = async (req, res, next) => {
  try {
    const snapshot = await getParkingCapacitySnapshot(new Date());
    const isFull = snapshot.totalSlots === 0 || snapshot.occupiedSlots >= snapshot.totalSlots;

    res.status(200).json({
      success: true,
      data: { isFull }
    });

  } catch (error) {
    console.error('checkParkingFull error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

const normalizeKioskQrPayload = (raw) => {
  if (typeof raw !== 'string') return '';
  let str = raw.trim();
  if ((str.startsWith('"') && str.endsWith('"')) || (str.startsWith("'") && str.endsWith("'"))) {
    str = str.slice(1, -1).trim();
  }
  if (str.startsWith('{') && str.endsWith('}')) {
    try {
      const obj = JSON.parse(str);
      str = obj.qrPayload || obj.payload || obj.qrCode || obj.bookingId || obj.passId || str;
    } catch (_) { }
  }
  if (str.includes('/booking/') || str.includes('bookingId=')) {
    const match = str.match(/[a-f0-9]{24}/i);
    if (match) str = match[0];
  }
  str = str
    .replace(/VALO_B[OÔô]KING/i, 'VALO_BOOKING')
    .replace(/VALO_P[AÁá]S{1,2}/i, 'VALO_PASS')
    .replace(/VALO_M[EÊeê]MB[EẺeẻ]RSHIP/i, 'VALO_MEMBERSHIP')
    .replace(/VALO_S[EÉé]S{1,2}ION_EX[IÍí]T/i, 'VALO_SESSION_EXIT');
  return str;
};

/**
 * Verify QR Code from Kiosk (Step 1)
 * POST /api/sessions/kiosk-verify-qr
 */
exports.kioskVerifyQr = async (req, res) => {
  try {
    const { qrPayload, entryImageBase64 } = req.body;
    let detectedPlate = req.body.detectedPlate ? normalizeLicensePlate(req.body.detectedPlate) : null;
    let aiUnavailable = false;

    if (!qrPayload) {
      return res.status(400).json({ success: false, message: 'QR Payload is required' });
    }

    // Quét AI biển số trước (nếu có ảnh) để nhận diện chính xác xe VIP nhiều xe hoặc đối chiếu chống gian lận
    if (entryImageBase64 && !detectedPlate) {
      try {
        const base64Data = entryImageBase64.replace(/^data:image\/\w+;base64,/, '');
        const aiServiceUrl = (process.env.AI_SERVICE_URL || 'http://localhost:8000').trim().replace(/\/+(scan|api)?\/?$/i, '');
        const pythonRes = await axios.post(`${aiServiceUrl}/scan`, {
          image: base64Data,
          ...(req.body.lane ? { lane: req.body.lane } : {}),
        }, {
          headers: { 'ngrok-skip-browser-warning': 'true' },
          timeout: 15000
        });
        const found = pythonRes.data?.plate || pythonRes.data?.licensePlate;
        if (pythonRes.data && pythonRes.data.success && found) {
          detectedPlate = normalizeLicensePlate(found);
        }
      } catch (aiErr) {
        aiUnavailable = true;
        console.warn('[kioskVerifyQr] AI camera plate scan failed/timeout:', aiErr.message);
      }
    }

    const trimmedPayload = normalizeKioskQrPayload(qrPayload);
    let resolved = null;

    // 1. Mã QR Đặt trước có chữ ký (VALO_BOOKING:...) hoặc Vé đỗ xe (VALO_PASS:...)
    if (trimmedPayload.startsWith('VALO_BOOKING')) {
      let bookingId = null;
      try {
        const parsed = parseAndVerifyBookingQr(trimmedPayload);
        bookingId = parsed.bookingId;
      } catch (qrErr) {
        const parts = trimmedPayload.split(':');
        const candidate = parts[2] || parts[1];
        if (candidate && mongoose.Types.ObjectId.isValid(candidate)) {
          bookingId = candidate;
        } else {
          throw qrErr;
        }
      }
      const booking = await Booking.findById(bookingId).populate('vehicleId userId');
      if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });

      if (booking.status === 'ACTIVE') {
        return res.status(409).json({
          success: false,
          code: 'BOOKING_ALREADY_ACTIVE',
          message: 'This booking has already checked in and is currently inside the parking lot.'
        });
      }

      if (!['PAID', 'PAUSED', 'EXPIRED'].includes(booking.status)) {
        return res.status(400).json({
          success: false,
          code: 'BOOKING_QR_INACTIVE',
          message: 'This booking code is no longer valid (canceled or completed).'
        });
      }

      const qrNow = new Date();
      let qrEarlyContext = null;
      if (booking.scheduledStart && new Date(booking.scheduledStart).getTime() - qrNow.getTime() > (await getEffectiveEarlyArrivalPolicy(qrNow)).rule.graceMinutes * 60 * 1000) {
        const populatedBooking = await Booking.findById(booking._id).populate('floorId', 'name floorNumber').lean();
        qrEarlyContext = await earlyCheckInService.findEarlyCheckInContext(populatedBooking || booking, qrNow);
      }

      let passTicket = null;
      try {
        passTicket = await parkingPassService.resolveParkingCredential(trimmedPayload);
      } catch (_) {
        passTicket = null;
      }

      resolved = {
        type: 'BOOKING',
        licensePlate: booking.vehicleId?.licensePlate || booking.licensePlate || '',
        phone: await getCanonicalUserPhone(booking.userId?._id || booking.userId),
        bookingId: booking._id,
        booking,
        passId: passTicket?.pass?._id || null,
        allowedActions: passTicket?.allowedActions || ['CHECK_IN'],
        assignedSlot: booking.parkingSlot,
        assignedFloorId: booking.floorId,
        upcomingBookingTooEarly: qrEarlyContext,
      };
    } else if (trimmedPayload.startsWith('VALO_PASS')) {
      let ticket = null;
      try {
        ticket = await parkingPassService.resolveParkingCredential(trimmedPayload);
      } catch (err) {
        const parts = trimmedPayload.split(':');
        const passId = parts[2] || parts[1];
        if (passId && mongoose.Types.ObjectId.isValid(passId)) {
          ticket = await parkingPassService.getPassTicket(passId).catch(() => null);
        }
        if (!ticket) throw err;
      }
      resolved = {
        type: ticket.booking ? 'BOOKING' : 'WALK_IN',
        licensePlate: ticket.licensePlate,
        phone: ticket.booking?.phone || ticket.session?.phone || '',
        bookingId: ticket.booking?._id || null,
        passId: ticket.pass._id,
        allowedActions: ticket.allowedActions,
        assignedSlot: ticket.booking?.parkingSlot || ticket.session?.parkingSlot || null,
        assignedFloorId: ticket.booking?.floorId || ticket.session?.floorId || null,
      };
    }

    // 2. Mã QR Thành viên VIP / Thuê bao có chữ ký (VALO_MEMBERSHIP:...)
    if (!resolved && trimmedPayload.startsWith('VALO_MEMBERSHIP')) {
      const parsed = await verifyCurrentMembershipQr(trimmedPayload);
      let userId = parsed.userId;

      if (parsed.credentialType === 'LEGACY_SUBSCRIPTION') {
        const sub = await Subscription.findById(parsed.subscriptionId);
        if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });
        userId = sub.user;
      }

      const user = await User.findById(userId);
      if (!user) return res.status(404).json({ success: false, message: 'VIP account not found' });

      const plate = normalizeLicensePlate(req.body.licensePlate || detectedPlate || '');
      const allUserVehicles = await Vehicle.find({
        owner: userId,
        status: 'approved',
      }).lean();

      const matchedVehicles = plate
        ? allUserVehicles.filter((v) => arePlatesMatching(v.licensePlate, plate))
        : allUserVehicles;

      if (matchedVehicles.length === 0) {
        return res.status(409).json({
          success: false,
          message: 'No approved vehicle found for this VIP membership QR.',
        });
      }

      if (matchedVehicles.length > 1) {
        const candidatePlates = matchedVehicles.map((v) => normalizeLicensePlate(v.licensePlate)).filter(Boolean);
        const activeList = await Session.find({
          licensePlate: { $in: candidatePlates },
          status: 'active',
        }).select('licensePlate').lean();
        const activePlateSet = new Set(activeList.map((s) => normalizeLicensePlate(s.licensePlate)));

        const availableVehicles = matchedVehicles.map((v) => ({
          _id: v._id,
          licensePlate: normalizeLicensePlate(v.licensePlate),
          brand: v.brand || '',
          model: v.model || '',
          color: v.color || '',
          isActiveInside: activePlateSet.has(normalizeLicensePlate(v.licensePlate)),
        }));

        return res.status(200).json({
          success: true,
          type: 'MEMBERSHIP',
          requiresVehicleSelection: true,
          availableVehicles,
          aiFallbackMode: aiUnavailable,
          licensePlate: '',
          phone: await getCanonicalUserPhone(userId),
          detectedPlate: detectedPlate || null,
          hasDetectedPlate: Boolean(detectedPlate),
          isPlateMatched: null,
          mismatchReason: null,
          allowedActions: ['CHECK_IN'],
          membershipActive: true,
        });
      }

      const vehicle = matchedVehicles[0];
      const activeSub = await findActiveMembershipAccess(userId, new Date(), vehicle.licensePlate);
      let vipAvailableSlots = [];
      let requiresVipSlotSelection = false;
      let vipAssignedSlot = activeSub?.slots?.[0]?.slotCode || null;
      let vipAssignedFloorId = activeSub?.slots?.[0]?.floorId?._id || activeSub?.slots?.[0]?.floorId || null;
      let vipQuotaExhausted = false;

      if (activeSub?.slots?.length > 0) {
        const freeVipSlots = [];
        let occupiedBySelfCount = 0;
        for (const s of activeSub.slots) {
          const sCode = normalizeSlotCode(s.slotCode);
          const sFloor = s.floorId?._id || s.floorId;
          if (!sCode || !sFloor) continue;
          const [occSess, physBlocked, activeHold] = await Promise.all([
            Session.findOne({ floorId: sFloor, parkingSlot: sCode, status: 'active' }).select('userId').lean(),
            Slot.findOne({
              floorID: sFloor,
              slotNumber: sCode,
              $or: [{ status: { $in: ['maintenance', 'occupied'] } }, { 'aiObservation.occupied': true }],
            }).select('_id').lean(),
            BookingHold.findOne({ floorId: sFloor, slotCode: sCode, status: 'active', expiresAt: { $gt: new Date() } }).select('userId').lean(),
          ]);
          if (!occSess && !physBlocked && !activeHold) {
            freeVipSlots.push({ slotCode: sCode, floorId: sFloor, floorName: s.floorId?.name || null });
          } else if (
            (occSess?.userId && occSess.userId.toString() === userId.toString()) ||
            (activeHold?.userId && activeHold.userId.toString() === userId.toString())
          ) {
            occupiedBySelfCount++;
          }
        }
        if (occupiedBySelfCount >= activeSub.slots.length) {
          vipQuotaExhausted = true;
          vipAssignedSlot = null;
          vipAssignedFloorId = null;
        } else if (freeVipSlots.length > 1) {
          requiresVipSlotSelection = true;
          vipAvailableSlots = freeVipSlots;
          vipAssignedSlot = null;
          vipAssignedFloorId = null;
        } else if (freeVipSlots.length === 1) {
          vipAssignedSlot = freeVipSlots[0].slotCode;
          vipAssignedFloorId = freeVipSlots[0].floorId;
        }
      }

      resolved = {
        type: 'MEMBERSHIP',
        licensePlate: vehicle?.licensePlate || '',
        phone: await getCanonicalUserPhone(userId),
        userId: user._id,
        assignedSlot: vipAssignedSlot,
        assignedFloorId: vipAssignedFloorId,
        requiresVipSlotSelection,
        vipAvailableSlots,
        quotaExhausted: vipQuotaExhausted,
        membershipActive: Boolean(activeSub),
      };
    }

    // 3. Hỗ trợ mã đặt chỗ trực tiếp (24 ký tự ObjectId từ app Mobile hoặc định dạng linh hoạt)
    if (!resolved && /^[a-f0-9]{24}$/i.test(trimmedPayload)) {
      const booking = await Booking.findById(trimmedPayload).populate('vehicleId userId');
      if (booking) {
        if (booking.status === 'ACTIVE') {
          return res.status(409).json({
            success: false,
            code: 'BOOKING_ALREADY_ACTIVE',
            message: 'This booking has already checked in and is currently inside the parking lot.'
          });
        }

        if (!['PAID', 'PAUSED', 'EXPIRED'].includes(booking.status)) {
          return res.status(400).json({
            success: false,
            code: 'BOOKING_QR_INACTIVE',
            message: 'This booking code is no longer valid (unpaid or canceled).'
          });
        }

        const qrNow = new Date();
        let qrEarlyContext = null;
        if (booking.scheduledStart && new Date(booking.scheduledStart).getTime() - qrNow.getTime() > (await getEffectiveEarlyArrivalPolicy(qrNow)).rule.graceMinutes * 60 * 1000) {
          const populatedBooking = await Booking.findById(booking._id).populate('floorId', 'name floorNumber').lean();
          qrEarlyContext = await earlyCheckInService.findEarlyCheckInContext(populatedBooking || booking, qrNow);
        }

        let passTicket = null;
        try {
          passTicket = await parkingPassService.ensureBookingPass(booking);
        } catch (_) { }

        resolved = {
          type: 'BOOKING',
          licensePlate: booking.vehicleId?.licensePlate || booking.licensePlate || '',
          phone: await getCanonicalUserPhone(booking.userId?._id || booking.userId),
          bookingId: booking._id,
          booking,
          passId: passTicket?._id || null,
          allowedActions: ['CHECK_IN'],
          assignedSlot: booking.parkingSlot,
          assignedFloorId: booking.floorId,
          upcomingBookingTooEarly: qrEarlyContext,
        };
      } else {
        const pass = await ParkingPass.findById(trimmedPayload);
        if (pass) {
          const passTicket = await parkingPassService.getPassTicket(pass._id);
          resolved = {
            type: passTicket.booking ? 'BOOKING' : 'WALK_IN',
            licensePlate: passTicket.licensePlate,
            phone: passTicket.booking?.phone || passTicket.session?.phone || '',
            bookingId: passTicket.booking?._id || null,
            passId: passTicket.pass._id,
            allowedActions: passTicket.allowedActions,
            assignedSlot: passTicket.booking?.parkingSlot || passTicket.session?.parkingSlot || null,
            assignedFloorId: passTicket.booking?.floorId || passTicket.session?.floorId || null,
          };
        }
      }
    }

    if (!resolved) {
      return res.status(400).json({ success: false, message: 'Invalid Valo Parking QR code' });
    }

    const qrCleanPlate = normalizeLicensePlate(resolved.licensePlate);
    let isPlateMatched = null;
    let mismatchReason = null;
    const hasDetectedPlate = !!detectedPlate;
    let aiFallbackMode = false;

    if (detectedPlate) {
      const isMatched = arePlatesMatching(qrCleanPlate, detectedPlate);
      if (isMatched) {
        isPlateMatched = true;
      } else {
        isPlateMatched = false;
        mismatchReason = `Biển số xe thực tế (${detectedPlate}) không khớp với thông tin trên Mã QR (${qrCleanPlate})!`;
      }
    } else if (entryImageBase64) {
      if (aiUnavailable) {
        // AI ALPR service lỗi/timeout nhưng camera vẫn chụp được ảnh + mã QR hợp lệ -> cho phép dự phòng
        aiFallbackMode = true;
        isPlateMatched = null;
      } else {
        // AI hoạt động bình thường nhưng không thấy xe/biển số trước camera
        isPlateMatched = false;
        mismatchReason = 'Không phát hiện thấy biển số xe trước camera! Vui lòng dừng xe ngay ngắn trước camera rồi quét lại.';
      }
    }

    return res.status(200).json({
      success: true,
      type: resolved.type,
      licensePlate: qrCleanPlate,
      phone: resolved.phone || null,
      detectedPlate: detectedPlate || null,
      hasDetectedPlate,
      isPlateMatched,
      mismatchReason,
      aiFallbackMode,
      requiresVehicleSelection: Boolean(resolved.requiresVehicleSelection),
      availableVehicles: resolved.availableVehicles || [],
      requiresVipSlotSelection: Boolean(resolved.requiresVipSlotSelection),
      vipAvailableSlots: resolved.vipAvailableSlots || [],
      quotaExhausted: Boolean(resolved.quotaExhausted),
      bookingId: resolved.bookingId || null,
      passId: resolved.passId || null,
      allowedActions: resolved.allowedActions || [],
      assignedSlot: resolved.assignedSlot || null,
      assignedFloorId: resolved.assignedFloorId || null,
      upcomingBookingTooEarly: resolved.upcomingBookingTooEarly || null,
      isPausedResume: resolved.booking ? resolved.booking.status === 'PAUSED' : false,
      membershipActive: resolved.type === 'MEMBERSHIP' ? Boolean(resolved.membershipActive) : undefined,
    });

  } catch (error) {
    console.error('kioskVerifyQr error:', error);
    res.status(400).json({ success: false, message: error.message || 'Lỗi xác thực mã QR' });
  }
};



/**
 * Check-in xe từ Kiosk
 * POST /api/sessions/kiosk-entry
 */
exports.createKioskSession = async (req, res, next) => {
  try {
    const {
      licensePlate,
      phone,
      vehicleType,
      parkingSlot,
      floorId,
      durationHours,
      entryImageBase64,
      entryCamera,
      entryGate,
      bookingHoldId,
      bookingId: requestedBookingId,
      earlyCheckInAccepted,
      earlyCheckInMode,
    } = req.body;

    if (!licensePlate) {
      return res.status(400).json({ success: false, message: 'License plate is required' });
    }
    const cleanPlate = normalizeLicensePlate(licensePlate);
    const entryIdempotencyKey = String(req.get('Idempotency-Key') || '').trim();
    if (entryIdempotencyKey.length > 128) {
      return res.status(400).json({ success: false, message: 'Idempotency-Key quá dài' });
    }

    if (entryIdempotencyKey) {
      const replayedSession = await Session.findOne({ entryIdempotencyKey });
      if (replayedSession) {
        if (replayedSession.licensePlate !== cleanPlate) {
          return res.status(409).json({ success: false, message: 'Idempotency-Key đã được dùng cho phương tiện khác' });
        }
        return res.status(200).json({
          success: true,
          replayed: true,
          message: 'Check-in đã được xử lý trước đó',
          data: {
            ...toKioskSession(replayedSession),
            exitQrPayload: buildSessionExitQrPayload(replayedSession),
          },
        });
      }
    }

    let qrTicket = null;
    if (typeof req.body.qrPayload === 'string' && /^(VALO_PASS|VALO_BOOKING):/.test(req.body.qrPayload.trim())) {
      req.body.qrPayload = req.body.qrPayload.trim();
      if (req.kioskDevice && !entryImageBase64) return res.status(400).json({ success: false, message: 'Capture vehicle evidence before QR check-in' });
      qrTicket = await parkingPassService.resolveParkingCredential(req.body.qrPayload);
      req.parkingQrCredential = { passId: qrTicket.pass._id, expectedVersion: qrTicket.pass.legacy ? null : qrTicket.pass.qrVersion, bookingId: qrTicket.booking?._id, expectedBookingQrVersion: req.body.qrPayload.startsWith('VALO_BOOKING:') ? parseAndVerifyBookingQr(req.body.qrPayload).version : null };
      if (!qrTicket.allowedActions.includes('CHECK_IN') || normalizeLicensePlate(qrTicket.licensePlate) !== cleanPlate) return res.status(409).json({ success: false, message: 'Ticket is not valid for check-in of this vehicle' });
    }

    // Đề phòng xe check-in trùng (nếu vừa mới check-in trong 8 giây ở cùng cổng do race condition giữa Welcome/FastPass -> replay 200)
    const existingSession = await Session.findOne({ licensePlate: cleanPlate, status: 'active' });
    if (existingSession) {
      const targetGateNormalized = String(req.kioskDevice?.gate || entryGate || 'ENTRY_1').toUpperCase();
      const existingGateNormalized = String(existingSession.entryGate || '').toUpperCase();
      const ageMs = Date.now() - new Date(existingSession.checkInTime).getTime();
      if (ageMs >= 0 && ageMs < 8000 && (!existingGateNormalized || existingGateNormalized === targetGateNormalized)) {
        return res.status(200).json({
          success: true,
          replayed: true,
          message: 'Check-in đã được xử lý trước đó',
          data: {
            ...toKioskSession(existingSession),
            exitQrPayload: buildSessionExitQrPayload(existingSession),
          },
        });
      }
      const abuseDetectionService = require('../services/abuseDetectionService');
      abuseDetectionService.recordCheckInViolation({
        type: 'DUPLICATE_CHECKIN_IN_LOT',
        userId: existingSession.userId || null,
        licensePlate: cleanPlate,
        slotCode: existingSession.parkingSlot || null,
        reason: `Phương tiện ${cleanPlate} cố tình quét mã check-in barrier khi đang có phiên đỗ hoạt động trong bãi!`,
        app: req.app,
      }).catch(() => {});
      return res.status(400).json({
        success: false,
        message: 'Phương tiện này đang có lịch sử đỗ xe hoạt động trong bãi.'
      });
    }

    const now = new Date();
    const earlyArrivalPolicy = await getEffectiveEarlyArrivalPolicy(now);
    const earlyCheckinLimit = new Date(now.getTime() + earlyArrivalPolicy.rule.graceMinutes * 60 * 1000);

    // 1. Kiểm tra Booking hợp lệ của biển số (đến sớm tối đa 30 phút, đến muộn tối đa 30 phút)
    const lateCheckinLimit = new Date(now.getTime() - 30 * 60 * 1000);
    const cancelCheckinLimit = new Date(now.getTime() - 30 * 60 * 1000);

    const fuzzyPlateRegex = new RegExp(`^${cleanPlate.split('').join('[-. ]*')}$`, 'i');
    const plateVariants = [cleanPlate, licensePlate.trim()].filter(Boolean);
    const plateMatchFilter = {
      $or: [
        { licensePlate: cleanPlate },
        { licensePlate: fuzzyPlateRegex },
        { licensePlate: { $in: plateVariants } },
      ]
    };

    const bookingWindow = {
      ...(qrTicket?.booking ? { _id: qrTicket.booking._id } : {}),
      $and: [
        plateMatchFilter,
        {
          $or: [
            { status: 'PAID', scheduledStart: { $lte: earlyCheckinLimit, $gte: lateCheckinLimit } },
            { status: 'PAUSED', scheduledStart: { $lte: earlyCheckinLimit } },
            { status: 'EXPIRED', scheduledStart: { $gte: cancelCheckinLimit } },
          ],
        },
      ],
      scheduledEnd: { $gte: now },
    };

    let activeBooking = null;
    if (requestedBookingId) {
      if (mongoose.Types.ObjectId.isValid(requestedBookingId)) {
        activeBooking = await Booking.findOne({ _id: requestedBookingId, ...bookingWindow });
        if (!activeBooking) {
          const directBooking = await Booking.findById(requestedBookingId);
          if (directBooking) {
            const plateMatches = arePlatesMatching(directBooking.licensePlate, cleanPlate);
            const isPausedOrPaid = ['PAID', 'PAUSED'].includes(directBooking.status);
            const isWithinTime = (Boolean(earlyCheckInAccepted) || directBooking.scheduledStart <= earlyCheckinLimit)
              && directBooking.scheduledEnd >= now;

            // Kiểm tra trường hợp cùng chủ xe đổi sang xe khác của mình để vào đỗ
            let isSameOwnerTransfer = false;
            if (!plateMatches) {
              if (directBooking.userId) {
                const userCar = await Vehicle.findOne({
                  licensePlate: { $regex: new RegExp(`^${cleanPlate}$`, 'i') },
                  owner: directBooking.userId,
                  status: 'approved'
                });
                if (userCar) {
                  isSameOwnerTransfer = true;
                }
              }
              const isSamePhone = directBooking.phone && phone && normalizePhone(directBooking.phone) === normalizePhone(phone);
              const isStaffOrExplicit = Boolean(
                (req.user && ['staff', 'admin', 'operator'].includes(req.user.role)) ||
                req.body.allowPlateTransfer ||
                req.body.transferBooking ||
                req.body.bookingId === requestedBookingId
              );
              if (isSamePhone || isStaffOrExplicit) {
                isSameOwnerTransfer = true;
              }
            }

            if ((plateMatches || isSameOwnerTransfer) && isPausedOrPaid && directBooking.scheduledEnd >= now) {
              if (directBooking.scheduledStart > earlyCheckinLimit && !earlyCheckInAccepted) {
                return res.status(409).json({
                  success: false,
                  code: 'EARLY_CHECKIN_CONFIRMATION_REQUIRED',
                  message: 'Early check-in requires customer confirmation before entering.',
                });
              }
              activeBooking = directBooking;
              if (isSameOwnerTransfer) {
                activeBooking.licensePlate = cleanPlate;
                await activeBooking.save();
              }
            }
          }
        }
      }
      if (!activeBooking && qrTicket?.booking) {
        return res.status(409).json({ success: false, code: 'BOOKING_NOT_AVAILABLE', message: 'Booking does not match this license plate or is no longer valid.' });
      }
      // Khi check-in tại cổng hoặc Kiosk mà booking đã hết hạn hoặc không còn hiệu lực:
      // Không chặn 409 mà tự động tiếp tục chuyển sang luồng Walk-in / Khách thành viên để xe vẫn vào đỗ được.
    } else {
      activeBooking = await Booking.findOne(bookingWindow).sort({ scheduledStart: 1 });
    }

    // 2. Kiểm tra bãi đầy (TC7) — miễn trừ nếu khách đã có Booking hợp lệ, đang giữ BookingHold cho chính ô này, hoặc có VIP entitlement
    const capacitySnapshot = await getParkingCapacitySnapshot(now);
    const hasOwnHold = Boolean(
      (req.body.holdId && await BookingHold.exists({ _id: req.body.holdId, status: 'active', expiresAt: { $gt: now } }))
      || (req.body.floorId && req.body.parkingSlot && await BookingHold.exists({
        floorId: req.body.floorId,
        slotCode: String(req.body.parkingSlot).trim().toUpperCase(),
        status: 'active',
        expiresAt: { $gt: now },
      }))
    );
    const hasActiveVipEntitlement = Boolean(
      await MembershipSlotEntitlement.exists({
        $or: [
          ...(req.body.userId ? [{ ownerId: req.body.userId }] : []),
          ...(req.body.floorId && req.body.parkingSlot ? [{
            floorId: req.body.floorId,
            slotCode: String(req.body.parkingSlot).trim().toUpperCase(),
          }] : []),
        ],
        status: { $in: ['active', 'transfer_locked'] },
        expireAt: { $gt: now },
      })
    );
    if (
      capacitySnapshot.totalSlots === 0
      || (capacitySnapshot.occupiedSlots >= capacitySnapshot.totalSlots && !activeBooking && !hasOwnHold && !hasActiveVipEntitlement)
    ) {
      return res.status(400).json({ success: false, message: 'Parking lot is currently full. Please come back later.' });
    }

    // Tải ảnh biển số lên Cloudinary nếu có
    let entryImage_url = null;
    if (entryImageBase64) {
      try {
        const result = await cloudinary.uploader.upload(entryImageBase64, {
          folder: 'valo_parking/sessions/entry',
        });
        entryImage_url = result.secure_url;
      } catch (uploadError) {
        console.error('Cloudinary upload error:', uploadError);
      }
    }

    let userId = null;
    let userEmail = null;
    let finalPhone = phone ? normalizePhone(phone) : phone;
    const regVehicle = await Vehicle.findOne({
      $or: [
        { licensePlate: cleanPlate },
        { licensePlate: fuzzyPlateRegex },
        { licensePlate: { $in: plateVariants } },
      ],
      status: 'approved',
    });
    const canonicalOwnerId = regVehicle?.owner || activeBooking?.userId || null;
    if (canonicalOwnerId) {
      userId = canonicalOwnerId;
      const user = await User.findById(userId);
      if (user) userEmail = user.email;
      const detail = await UserDetail.findOne({ userId });
      if (detail) finalPhone = detail.phone;
    }

    // Kiểm tra Subscription (Gói tháng/năm)
    let activeSubscription = null;
    let vipRedirected = false;
    let originalVipSlot = null;

    let isVehicleApprovedForVIP = false;
    if (userId) {
      const checkApproved = await Vehicle.findOne({
        $or: [
          { licensePlate: cleanPlate },
          { licensePlate: fuzzyPlateRegex },
          { licensePlate: { $in: plateVariants } },
        ],
        owner: userId,
        status: 'approved',
      });
      if (checkApproved) {
        isVehicleApprovedForVIP = true;
      }
    }

    if (isVehicleApprovedForVIP) {
      const sub = await findActiveMembershipAccess(userId, now, cleanPlate);
      if (sub && sub.slots && sub.slots.length > 0) {
        let availableSlot = null;
        let occupiedBySelfCount = 0;

        const requestedVipSlot = parkingSlot ? normalizeSlotCode(parkingSlot) : null;
        const orderedVipSlots = requestedVipSlot
          ? [
              ...sub.slots.filter((s) => normalizeSlotCode(s.slotCode) === requestedVipSlot && (!floorId || sameObjectId(s.floorId?._id || s.floorId, floorId))),
              ...sub.slots.filter((s) => normalizeSlotCode(s.slotCode) !== requestedVipSlot || (floorId && !sameObjectId(s.floorId?._id || s.floorId, floorId))),
            ]
          : sub.slots;

        for (const slot of orderedVipSlots) {
          const slotCode = slot.slotCode;
          const slotFloorId = slot.floorId?._id || slot.floorId;
          const occupyingSession = await Session.findOne({
            floorId: slotFloorId,
            parkingSlot: normalizeSlotCode(slotCode),
            status: 'active'
          });

          // Check physical occupancy via camera ground truth or maintenance/occupied slot status
          const isPhysicallyBlocked = await Slot.findOne({
            floorID: slotFloorId,
            slotNumber: normalizeSlotCode(slotCode),
            $or: [{ status: { $in: ['occupied', 'maintenance'] } }, { 'aiObservation.occupied': true }]
          });

          if (!occupyingSession && !isPhysicallyBlocked) {
            availableSlot = slot;
            break;
          } else if (occupyingSession && occupyingSession.userId && occupyingSession.userId.toString() === userId.toString()) {
            occupiedBySelfCount++;
          }
        }

        if (availableSlot) {
          activeSubscription = sub;
          sub.assignedSlot = availableSlot;
        } else {
          // All slots are occupied
          if (occupiedBySelfCount === sub.slots.length) {
            // The user has exhausted their quota with their own vehicles!
            // Do NOT apply TC4. They must pay hourly as walk-in.
            activeSubscription = null;
          } else {
            // At least one slot is occupied by an UNAUTHORIZED vehicle (someone else)
            // Apply TC4: find an alternative slot for free!
            let alternativeSlot = null;
            let altFloorId = null;

            // FIRST: Check if the user already selected a slot on the kiosk map (Step 2)
            if (parkingSlot && floorId) {
              // Validate if the selected slot is indeed free
              const isOccupiedSession = await Session.findOne({ floorId, parkingSlot: normalizeSlotCode(parkingSlot), status: 'active' });
              const isPhysicallyBlocked = await Slot.findOne({
                floorID: floorId,
                slotNumber: normalizeSlotCode(parkingSlot),
                $or: [{ status: 'occupied' }, { 'aiObservation.occupied': true }, { status: 'maintenance' }],
              });
              const isBooked = await Booking.findOne({
                floorId,
                parkingSlot: normalizeSlotCode(parkingSlot),
                status: { $in: ['PAID', 'PAUSED'] },
                scheduledStart: { $lte: new Date(now.getTime() + 30 * 60 * 1000) },
                scheduledEnd: { $gte: now }
              });

              if (!isOccupiedSession && !isPhysicallyBlocked && !isBooked) {
                alternativeSlot = parkingSlot;
                altFloorId = floorId;
              }
            }

            // Fallback: If no valid slot was provided, scan all floors automatically
            if (!alternativeSlot) {
              const floorsData = await ParkingFloor.find({ status: { $nin: ['draft', 'archived'] } }).lean();
              for (const floor of floorsData) {
                if (!floor.layoutData || !floor.layoutData.elements) continue;

                const standardSlots = floor.layoutData.elements.filter(el => el.type === 'slot' || el.type === 'slot-ev');

                for (const slot of standardSlots) {
                  const slotCode = slot.name;
                  if (!slotCode || slotCode.trim() === '') continue;

                  // check if occupied in session
                  const occupied = await Session.findOne({ floorId: floor._id, parkingSlot: normalizeSlotCode(slotCode), status: 'active' });
                  if (occupied) continue;

                  // check if physically occupied or in maintenance
                  const physicallyBlocked = await Slot.findOne({
                    floorID: floor._id,
                    slotNumber: normalizeSlotCode(slotCode),
                    $or: [{ status: 'occupied' }, { 'aiObservation.occupied': true }, { status: 'maintenance' }],
                  });
                  if (physicallyBlocked) continue;

                  // check if it's someone else's VIP slot
                  const isVIP =
                    (await MembershipSlotEntitlement.findOne({
                      floorId: floor._id,
                      slotCode: normalizeSlotCode(slotCode),
                      status: { $in: ['active', 'transfer_locked'] },
                      expireAt: { $gt: now },
                    })) ||
                    (await mongoose.model('Subscription').findOne({
                      status: 'active',
                      expireAt: { $gt: now },
                      slots: {
                        $elemMatch: {
                          floorId: floor._id,
                          slotCode: normalizeSlotCode(slotCode),
                        },
                      },
                    }));
                  if (isVIP) continue;

                  // check if booked
                  const isBooked = await Booking.findOne({
                    floorId: floor._id,
                    parkingSlot: normalizeSlotCode(slotCode),
                    status: { $in: ['PAID', 'PAUSED'] },
                    scheduledStart: { $lte: new Date(now.getTime() + 30 * 60 * 1000) },
                    scheduledEnd: { $gte: now }
                  });
                  if (isBooked) continue;

                  alternativeSlot = slotCode;
                  altFloorId = floor._id;
                  break;
                }
                if (alternativeSlot) break;
              }
            }

            if (alternativeSlot) {
              activeSubscription = sub;
              vipRedirected = true;
              originalVipSlot = sub.slots[0].slotCode;
              sub.assignedSlot = {
                slotCode: alternativeSlot,
                floorId: altFloorId,
                entitlementId: sub.slots[0]?.entitlementId || null,
                sourceSubscriptionId:
                  sub.slots[0]?.sourceSubscriptionId || sub._id || null,
              };
            }
          }
        }
      }
    }

    // Bắt buộc nhập số điện thoại với Khách Vãng Lai (Không User, không Booking, không Sub)
    if (!userId && !activeBooking && !activeSubscription && !finalPhone) {
      return res.status(400).json({ success: false, message: 'Please enter a phone number to check in.' });
    }

    // Xử lý các luồng Check-in
    let sessionType = 'WALK_IN';
    let bookingId = null;
    let finalSlot = parkingSlot;
    let finalFloorId = floorId;
    let finalExpectedDuration = durationHours ? Number(durationHours) : 1;
    let finalSubscriptionId = null;
    let finalEntitlementId = null;
    let holdToConsume = null;
    let requiresExpiredBookingHold = false;
    let bookingOriginalStatus = null;
    let bookingSlotChange = null;
    let sessionEarlyCheckIn = {
      isEarlyCheckIn: false,
      tier: 'NONE',
      earlyMinutes: 0,
      surchargePercent: 0,
      earlyFeeAmount: 0,
      scheduledStartAtEntry: null,
      pendingMoveToSlot: null,
      pendingMoveToFloorId: null,
      pendingMoveAt: null,
      movedFromTempSlot: null,
      moveNotifiedAt: null,
    };

    if (qrTicket && !activeBooking) return res.status(409).json({ success: false, message: 'Booking is no longer available for check-in' });

    if (activeBooking) {
      const wasExpiredBooking = activeBooking.status === 'EXPIRED';
      bookingOriginalStatus = activeBooking.status;
      const requestedNewSlot = Boolean(
        parkingSlot && normalizeSlotCode(parkingSlot) !== normalizeSlotCode(activeBooking.parkingSlot)
      );
      const earlyQuote = activeBooking.scheduledStart > now
        ? await earlyCheckInService.quoteEarlyArrivalFee(activeBooking.scheduledStart, now)
        : null;

      if (earlyQuote?.requiresConfirmation && !earlyCheckInAccepted) {
        return res.status(409).json({
          success: false,
          code: 'EARLY_CHECKIN_CONFIRMATION_REQUIRED',
          message: 'Please confirm early check-in surcharge before entering.',
          earlyCheckIn: earlyQuote,
        });
      }

      if (earlyQuote?.isEarly) {
        sessionEarlyCheckIn = {
          ...sessionEarlyCheckIn,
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
          scheduledStartAtEntry: activeBooking.scheduledStart,
        };
      }

      const originalSlotWindowEnd = activeBooking.scheduledStart > now ? activeBooking.scheduledStart : now;
      const originalSlotBlocked = activeBooking.scheduledStart > now && !requestedNewSlot
        ? !(await earlyCheckInService.checkSlotAvailabilityForWindow(
            activeBooking.floorId,
            activeBooking.parkingSlot,
            now,
            originalSlotWindowEnd,
            activeBooking._id
          )).available
        : await isSlotCurrentlyBlocked(
            activeBooking.floorId,
            activeBooking.parkingSlot,
            { allowBookedStatus: true }
          );

      // TC8: Khách đến sớm mà không đổi ô trong khi ô cũ đang kẹt
      if (activeBooking.scheduledStart > now && originalSlotBlocked && !requestedNewSlot) {
        return res.status(400).json({
          success: false,
          code: 'EARLY_OCCUPIED',
          message: 'Your reserved parking slot is currently occupied. Please select another slot on the map or contact staff.'
        });
      }

      bookingId = activeBooking._id;
      sessionType = 'BOOKING';

      if (earlyQuote?.requiresConfirmation && requestedNewSlot) {
        const targetFloorId = floorId || activeBooking.floorId;
        const targetSlotCode = normalizeSlotCode(parkingSlot);
        const fullWindowAvailable = (await earlyCheckInService.checkSlotAvailabilityForWindow(
          targetFloorId,
          targetSlotCode,
          now,
          activeBooking.scheduledEnd,
          activeBooking._id,
          { excludeHoldId: bookingHoldId || null }
        )).available;

        if (earlyCheckInMode === 'SWAP_BOOKING_SLOT' || (earlyCheckInMode !== 'TEMP_SLOT_MOVE' && fullWindowAvailable)) {
          if (!fullWindowAvailable) {
            return res.status(409).json({
              success: false,
              code: 'SWAP_SLOT_UNAVAILABLE',
              message: 'Selected slot is not free for the full booking period.',
            });
          }
          bookingSlotChange = {
            oldSlot: activeBooking.parkingSlot,
            newSlot: targetSlotCode,
            reason: `Khách đến sớm (${earlyQuote.earlyMinutes} phút) và đổi ô Booking sang ${targetSlotCode} cho cả khung giờ.`,
            changedBy: userId || null,
          };
          activeBooking.parkingSlot = targetSlotCode;
          if (floorId) activeBooking.floorId = floorId;
          finalSlot = activeBooking.parkingSlot;
          finalFloorId = activeBooking.floorId;
        } else {
          // TEMP_SLOT_MOVE: đỗ tạm ở ô trống hiện tại và giữ nguyên booking gốc để dời sang trước 15 phút
          finalSlot = targetSlotCode;
          finalFloorId = targetFloorId;
          sessionEarlyCheckIn.pendingMoveToSlot = normalizeSlotCode(activeBooking.parkingSlot);
          sessionEarlyCheckIn.pendingMoveToFloorId = activeBooking.floorId?._id || activeBooking.floorId;
          sessionEarlyCheckIn.pendingMoveAt = earlyQuote.graceEntryTime;
          sessionEarlyCheckIn.movedFromTempSlot = targetSlotCode;
        }
      } else {
        // Xử lý đổi ô đỗ khi Booking EXPIRED hoặc ô đặt trước đang bị xe khác / bảo trì chiếm
        if ((wasExpiredBooking || originalSlotBlocked) && requestedNewSlot) {
          if (!req.body.isAutoReallocated) {
            requiresExpiredBookingHold = true;
          }
          bookingSlotChange = {
            oldSlot: activeBooking.parkingSlot,
            newSlot: normalizeSlotCode(parkingSlot),
            reason: wasExpiredBooking
              ? 'Khách đến trễ, ô đỗ cũ đã bị xe khác sử dụng. Chọn lại ô mới tại Kiosk.'
              : (activeBooking.status === 'PAUSED'
                ? 'Original slot occupied by unauthorized vehicle during PAUSE. Auto-assigned conflict-free replacement at Kiosk.'
                : 'Ô đặt trước đang bị xe khác chiếm hoặc bảo trì. Hệ thống cấp đổi ô mới tại Kiosk.'),
            changedBy: userId || null
          };
          activeBooking.parkingSlot = normalizeSlotCode(parkingSlot);
          if (floorId) {
            activeBooking.floorId = floorId;
          }
        }

        finalSlot = activeBooking.parkingSlot;
        finalFloorId = activeBooking.floorId;
      }
      finalExpectedDuration = activeBooking.durationHours;

    } else if (activeSubscription) {
      sessionType = 'SUBSCRIPTION';
      if (activeSubscription.assignedSlot) {
        finalSlot = activeSubscription.assignedSlot.slotCode;
        finalFloorId = activeSubscription.assignedSlot.floorId;
        finalEntitlementId = activeSubscription.assignedSlot.entitlementId || null;
        finalSubscriptionId =
          activeSubscription.assignedSlot.sourceSubscriptionId ||
          activeSubscription._id ||
          null;
      } else if (activeSubscription.slots && activeSubscription.slots.length > 0) {
        finalSlot = activeSubscription.slots[0].slotCode;
        finalFloorId = activeSubscription.slots[0].floorId;
        finalEntitlementId = activeSubscription.slots[0].entitlementId || null;
        finalSubscriptionId =
          activeSubscription.slots[0].sourceSubscriptionId ||
          activeSubscription._id ||
          null;
      }
      finalExpectedDuration = 24; // Mặc định cho thuê bao
    }

    const normalizedFinalSlot = normalizeSlotCode(finalSlot);
    const needsSlotHold =
      Boolean(normalizedFinalSlot && finalFloorId) &&
      (
        (!activeBooking && !activeSubscription) ||
        requiresExpiredBookingHold
      );

    if (needsSlotHold) {
      if (!bookingHoldId) {
        return res.status(400).json({
          success: false,
          code: 'HOLD_REQUIRED',
          message: 'The parking slot must be temporarily held before check-in. Please re-select your slot.',
        });
      }

      holdToConsume = await BookingHold.findOne({
        _id: bookingHoldId,
        status: 'active',
        paymentOrderCode: { $exists: false },
        paymentBookingId: { $exists: false },
        expiresAt: { $gt: now },
      });

      if (!holdToConsume) {
        return res.status(400).json({
          success: false,
          code: 'HOLD_EXPIRED',
          message: 'Slot hold has expired. Please select a slot again.',
        });
      }

      if (
        !sameObjectId(holdToConsume.floorId, finalFloorId) ||
        normalizeSlotCode(holdToConsume.slotCode) !== normalizedFinalSlot
      ) {
        return res.status(400).json({
          success: false,
          code: 'HOLD_SLOT_MISMATCH',
          message: 'Slot hold details do not match the selected slot. Please select again.',
        });
      }

      if (holdToConsume.licensePlate && normalizeLicensePlate(holdToConsume.licensePlate) !== cleanPlate) {
        return res.status(400).json({
          success: false,
          code: 'HOLD_PLATE_MISMATCH',
          message: 'This slot hold does not belong to this license plate. Please select again.',
        });
      }
    } else if (bookingHoldId) {
      holdToConsume = await BookingHold.findOne({
        _id: bookingHoldId,
        status: 'active',
        paymentOrderCode: { $exists: false },
        paymentBookingId: { $exists: false },
        expiresAt: { $gt: now },
      });
      if (!holdToConsume) {
        return res.status(400).json({
          success: false,
          code: 'HOLD_EXPIRED',
          message: 'Slot hold has expired. Please select a slot again.',
        });
      }
    }

    if (holdToConsume) {
      const holdBelongsToUser = !holdToConsume.userId
        || (userId && sameObjectId(holdToConsume.userId, userId));
      if (!holdBelongsToUser) {
        return res.status(403).json({
          success: false,
          code: 'HOLD_OWNER_MISMATCH',
          message: 'This slot hold does not belong to this vehicle or user.',
        });
      }
      if (
        !sameObjectId(holdToConsume.floorId, finalFloorId)
        || normalizeSlotCode(holdToConsume.slotCode) !== normalizedFinalSlot
        || (holdToConsume.licensePlate && normalizeLicensePlate(holdToConsume.licensePlate) !== cleanPlate)
      ) {
        return res.status(400).json({
          success: false,
          code: 'HOLD_CONTEXT_MISMATCH',
          message: 'Slot hold details do not match this check-in session.',
        });
      }
    }

    let reservationUserId = userId;
    if (normalizedFinalSlot && finalFloorId) {
      const occupiedSlot = await Session.findOne({
        floorId: finalFloorId,
        parkingSlot: normalizedFinalSlot,
        status: 'active',
      });

      if (occupiedSlot) {
        return res.status(400).json({
          success: false,
          code: 'SLOT_OCCUPIED',
          message: 'This slot is currently occupied. Please choose another slot.',
        });
      }

      reservationUserId = userId;
      const isOperatorCheckIn = Boolean(req.user && ['staff', 'admin'].includes(req.user.role));
      if ((!reservationUserId || isOperatorCheckIn) && cleanPlate) {
        const matchedVehicle = await Vehicle.findOne({
          licensePlate: cleanPlate,
          status: 'approved',
        }).select('owner').lean();
        if (matchedVehicle?.owner) {
          reservationUserId = matchedVehicle.owner;
        }
      }

      await authorizeSlotReservation({
        floorId: finalFloorId,
        slotCode: normalizedFinalSlot,
        userId: reservationUserId,
        licensePlate: cleanPlate,
        at: new Date(),
      });
    }

    let newSession;
    let pass = null;
    const entryDbSession = await mongoose.startSession();
    try {
      await entryDbSession.withTransaction(async () => {
        await assertCredentialCurrent(req, entryDbSession);
        const duplicateSession = await Session.findOne({
          licensePlate: cleanPlate,
          status: 'active',
        }).session(entryDbSession);
        if (duplicateSession) {
          throw Object.assign(new Error('Phương tiện này vừa được check-in ở một request khác'), {
            statusCode: 409,
            replaySession: duplicateSession,
          });
        }

        let slotDoc = null;
        if (normalizedFinalSlot && finalFloorId) {
          await authorizeSlotReservation({ floorId: finalFloorId, slotCode: normalizedFinalSlot,
            userId: reservationUserId, licensePlate: cleanPlate, at: new Date(), session: entryDbSession });
          slotDoc = await Slot.findOne({
            floorID: finalFloorId,
            slotNumber: normalizedFinalSlot,
          }).session(entryDbSession);

          if (!slotDoc) {
            throw Object.assign(new Error('Ô đỗ không tồn tại hoặc không còn được cấu hình'), {
              statusCode: 409,
              code: 'SLOT_NOT_FOUND',
            });
          }

          const isBlocked = ['maintenance', 'occupied'].includes(slotDoc.status)
            || Boolean(slotDoc.aiObservation?.occupied);
          if (isBlocked) {
            throw Object.assign(new Error('Ô đỗ vừa được hệ thống đánh dấu không khả dụng'), {
              statusCode: 409,
              code: 'SLOT_NO_LONGER_AVAILABLE',
            });
          }

          const slotBooking = await Booking.findOne({
            _id: activeBooking ? { $ne: activeBooking._id } : { $exists: true },
            floorId: finalFloorId,
            parkingSlot: normalizedFinalSlot,
            status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
            scheduledStart: { $lte: new Date(now.getTime() + 30 * 60 * 1000) },
            scheduledEnd: { $gte: now },
          }).session(entryDbSession);
          if (slotBooking) {
            throw Object.assign(new Error('Ô đỗ vừa được đặt cho một booking khác'), {
              statusCode: 409,
              code: 'SLOT_BOOKED',
            });
          }
        }

        if (activeBooking) {
          const bookingUpdate = { $set: { status: 'ACTIVE' } };
          if (bookingSlotChange) {
            await assertBookingSlotAvailable({
              floorId: finalFloorId, slotCode: normalizedFinalSlot, userId: activeBooking.userId,
              vehicleId: activeBooking.vehicleId, licensePlate: cleanPlate, bookingId: activeBooking._id,
              start: activeBooking.scheduledStart, end: activeBooking.scheduledEnd,
              purpose: 'booking_time_change', session: entryDbSession,
            });
            bookingUpdate.$set.parkingSlot = activeBooking.parkingSlot;
            bookingUpdate.$set.floorId = activeBooking.floorId;
            bookingUpdate.$push = { slotChangesHistory: bookingSlotChange };
          }
          const activatedBooking = await Booking.findOneAndUpdate(
            { _id: activeBooking._id, status: bookingOriginalStatus },
            bookingUpdate,
            { new: true, session: entryDbSession }
          );
          if (!activatedBooking) {
            throw Object.assign(new Error('Booking đã được xử lý bởi một request khác'), {
              statusCode: 409,
              code: 'BOOKING_STATE_CHANGED',
            });
          }
        }

        const packageContext = await packageParking.checkInContext({
          entitlementId: finalEntitlementId,
          subscriptionId: finalSubscriptionId,
          userId,
          licensePlate: cleanPlate,
          floorId: finalFloorId,
          slotCode: normalizedFinalSlot,
          now,
          session: entryDbSession,
        });
        const createdSessions = await Session.create([{
          licensePlate: cleanPlate,
          userId,
          bookingId,
          subscriptionId: finalSubscriptionId,
          entitlementId: finalEntitlementId,
          packageContext,
          vehicleId: packageContext?.vehicleId,
          type: sessionType,
          source: req.parkingPassAction && req.user ? 'staff_manual' : 'kiosk',
          phone: finalPhone || null,
          vehicleType: vehicleType || 'car',
          parkingSlot: normalizedFinalSlot || null,
          floorId: finalFloorId || null,
          expectedDurationHours: finalExpectedDuration,
          entryImage_url,
          checkInTime: now,
          status: 'active',
          entryCamera: entryCamera || null,
          entryGate: entryGate || null,
          paymentStatus: 'unpaid',
          entryIdempotencyKey: entryIdempotencyKey || undefined,
          earlyCheckIn: sessionEarlyCheckIn,
        }], { session: entryDbSession });
        newSession = createdSessions[0];

        if (slotDoc) {
          const slotResult = await Slot.updateOne(
            {
              _id: slotDoc._id,
              status: { $nin: ['maintenance', 'occupied'] },
              'aiObservation.occupied': { $ne: true },
            },
            {
              $set: {
                status: 'occupied',
                'aiObservation.occupied': false,
                'aiObservation.detectedPlate': null,
                'aiObservation.isViolation': false,
                'aiObservation.violationType': 'CHECKED_IN_PENDING_PARK',
                'aiObservation.expectedSlot': normalizedFinalSlot || null,
                'aiObservation.expectedPlate': cleanPlate || null,
                'aiObservation.violationMessage': `Vehicle ${cleanPlate} checked in at gate; currently in transit to slot ${normalizedFinalSlot || slotDoc.slotNumber}.`,
                'aiObservation.sessionId': newSession._id,
              },
            },
            { session: entryDbSession }
          );
          if (slotResult.modifiedCount !== 1) {
            throw Object.assign(new Error('Không thể khóa ô đỗ cho session mới'), {
              statusCode: 409,
              code: 'SLOT_LOCK_FAILED',
            });
          }
        }

        await recordPassCommit(req, newSession, entryDbSession);
        if (parkingPassService.isPassIssuanceEnabled() && ['BOOKING', 'WALK_IN'].includes(newSession.type)) {
          pass = await parkingPassService.ensureSessionPass(newSession, { session: entryDbSession });
        }

        if (holdToConsume) {
          const consumedHold = await BookingHold.updateOne(
            {
              _id: holdToConsume._id,
              status: 'active',
              paymentOrderCode: { $exists: false },
              paymentBookingId: { $exists: false },
              expiresAt: { $gt: now },
            },
            { $set: { status: 'consumed' } },
            { session: entryDbSession }
          );
          if (consumedHold.modifiedCount !== 1) {
            throw Object.assign(new Error('Slot hold was already consumed by another request.'), {
              statusCode: 409,
              code: 'HOLD_ALREADY_USED',
            });
          }
        }
      });
    } finally {
      await entryDbSession.endSession();
    }
    // Publish only committed assignments; preview requests cannot override this session.
    const committedEntry = {
      mode: 'checked_in',
      gate: String(req.kioskDevice?.gate || entryGate || 'ENTRY_1').toUpperCase(),
      licensePlate: newSession.licensePlate,
      session: { ...toKioskSession(newSession), exitQrPayload: buildSessionExitQrPayload(newSession),
        pass: pass ? { id: pass._id, payload: require('../services/parkingPassQrService').buildParkingPassQrPayload(pass) } : null },
      assignmentAt: Date.now(),
    };
    const entryIo = req.app?.get('io');
    entryIo?.emit('kiosk:entry_plate_synced', committedEntry);
    entryIo?.emit('gate:vehicle_detected', { ...committedEntry, mode: 'entry', entryStage: 'checked_in' });
    aiNotificationEvents.notifySessionCreatedSafely(newSession, req.app);

    // Gửi email check-in thành công
    if (userEmail) {
      const formattedTime = new Date(newSession.checkInTime).toLocaleString('en-US', {
        timeZone: 'Asia/Ho_Chi_Minh',
        dateStyle: 'medium',
        timeStyle: 'short'
      });

      const expectedCheckoutDate = new Date(newSession.checkInTime);
      expectedCheckoutDate.setHours(expectedCheckoutDate.getHours() + newSession.expectedDurationHours);
      const formattedCheckoutTime = expectedCheckoutDate.toLocaleString('en-US', {
        timeZone: 'Asia/Ho_Chi_Minh',
        dateStyle: 'medium',
        timeStyle: 'short'
      });

      sendKioskCheckInEmail(userEmail, {
        sessionId: newSession._id.toString().slice(-6).toUpperCase(),
        checkInTime: formattedTime,
        expectedCheckoutTime: formattedCheckoutTime,
        duration: newSession.expectedDurationHours,
        parkingSlot: newSession.parkingSlot || 'Assigned by Kiosk',
        licensePlate: newSession.licensePlate,
        vehicleType: newSession.vehicleType
      }).catch(err => console.error('Failed to send check-in email:', err));
    }

    if (userId) {
      notifTriggers.notifyVehicleEntry(
        req.app, userId, cleanPlate, normalizedFinalSlot || 'N/A'
      ).catch(err => console.error('Failed to send entry notification:', err));
    }

    // Nếu xe đến sớm đỗ tạm ô khác (B4) và cần dời sang ô Booking gốc (A2) vào lúc mở phiên: gửi thông báo đa kênh
    if (sessionEarlyCheckIn.pendingMoveToSlot && sessionEarlyCheckIn.pendingMoveAt && userId) {
      const moveTimeStr = new Date(sessionEarlyCheckIn.pendingMoveAt).toLocaleTimeString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hour: '2-digit',
        minute: '2-digit',
      });
      const moveNoticeText = `Xe ${cleanPlate} đang đỗ tạm tại ô ${normalizedFinalSlot}. Vui lòng di chuyển sang ô Booking ${sessionEarlyCheckIn.pendingMoveToSlot} vào lúc ${moveTimeStr} để tránh chiếm chỗ xe khác và phát sinh phí phạt.`;
      notifTriggers.sendDirectUserNotification?.(req.app, userId, {
        title: 'Nhắc di chuyển ô đỗ Booking',
        message: moveNoticeText,
        type: 'BOOKING_MOVE_REMINDER',
      }).catch(() => {});
      if (userEmail) {
        const { sendEmail } = require('../utils/emailUtils');
        sendEmail?.(userEmail, '[ValoParking] Nhắc di chuyển sang ô Booking', moveNoticeText).catch(() => {});
      }
    }

    // Trigger IoT ESP32 Barrier Open (both authorized kiosk devices and direct kiosk entry flow)
    const rawEntryGate = String(req.kioskDevice?.gate || entryGate || 'ENTRY_1').toUpperCase();
    const targetEntryGate = ['ENTRY_1', 'EXIT_1'].includes(rawEntryGate) ? rawEntryGate : 'ENTRY_1';
    triggerBarrierOpen(cleanPlate, normalizedFinalSlot || 'N/A', targetEntryGate, req.app);

    res.status(201).json({
      success: true,
      message: vipRedirected
        ? `Ô đỗ VIP bị chiếm, đã đổi tạm sang ô ${normalizedFinalSlot}`
        : bookingSlotChange
          ? `Ô đặt trước ${bookingSlotChange.oldSlot} đã bận, đã chuyển sang ô ${normalizedFinalSlot}`
          : 'Check-in thành công',
      data: {
        ...toKioskSession(newSession),
        exitQrPayload: committedEntry.session.exitQrPayload,
      },
      pass: committedEntry.session.pass,
      assignmentAt: committedEntry.assignmentAt,
      vipRedirected,
      originalVipSlot,
      bookingSlotReallocated: Boolean(bookingSlotChange),
      originalBookingSlot: bookingSlotChange?.oldSlot || null,
      newSlot: normalizedFinalSlot,
    });
  } catch (error) {
    console.error('Error creating kiosk session:', error);
    if (error.replaySession) {
      return res.status(200).json({
        success: true,
        replayed: true,
        message: 'Check-in đã được xử lý trước đó',
        data: {
          ...toKioskSession(error.replaySession),
          exitQrPayload: buildSessionExitQrPayload(error.replaySession),
        },
      });
    }
    if (error.code === 11000) {
      const requestKey = String(req.get('Idempotency-Key') || '').trim();
      const concurrentSession = requestKey
        ? await Session.findOne({ entryIdempotencyKey: requestKey })
        : null;
      if (concurrentSession) {
        return res.status(200).json({
          success: true,
          replayed: true,
          message: 'Check-in đã được xử lý trước đó',
          data: {
            ...toKioskSession(concurrentSession),
            exitQrPayload: buildSessionExitQrPayload(concurrentSession),
          },
        });
      }
      return res.status(409).json({
        success: false,
        code: 'ENTRY_CONFLICT',
        message: 'Phương tiện hoặc ô đỗ vừa được xử lý bởi request khác',
      });
    }
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code || 'ENTRY_FAILED',
        message: error.message,
      });
    }
    next(error);
  }
};

/**
 * Kiosk quét quét biển số Check-out (Tính toán phí dự kiến trước khi trả tiền)
 * POST /api/sessions/kiosk-exit-scan
 */
exports.kioskExitScan = async (req, res, next) => {
  try {
    const { sessionId, qrPayload, exitImageBase64, detectedPlate, gate } = req.body;
    const targetGate = gate ? String(gate).toUpperCase() : (req.headers?.['x-gate-id'] ? String(req.headers['x-gate-id']).toUpperCase() : 'EXIT_1');
    let { licensePlate } = req.body;
    let credentialSession = null;
    const credentialPayload = normalizeKioskQrPayload(qrPayload);
    if (credentialPayload.startsWith('VALO_PASS') || credentialPayload.startsWith('VALO_BOOKING')) {
      let ticket = null;
      try {
        ticket = await parkingPassService.resolveParkingCredential(credentialPayload);
      } catch (err) {
        const parts = credentialPayload.split(':');
        const candidate = parts[2] || parts[1];
        if (candidate && mongoose.Types.ObjectId.isValid(candidate)) {
          ticket = await parkingPassService.getPassTicket(candidate).catch(() => null);
        }
        if (!ticket) throw err;
      }
      if (!ticket.allowedActions.includes('CHECK_OUT')) return res.status(409).json({ success: false, message: 'Ticket is not available for checkout' });
      if (licensePlate && normalizeLicensePlate(licensePlate) !== normalizeLicensePlate(ticket.licensePlate)) return res.status(409).json({ success: false, message: 'Vehicle does not match ticket' });
      if (sessionId && String(ticket.session?._id) !== String(sessionId)) return res.status(409).json({ success: false, message: 'Session does not match ticket' });
      licensePlate = ticket.licensePlate;
      credentialSession = ticket.session;
    }

    let session = credentialSession;
    const trimmedPayload = credentialPayload;
    const isStaff = ['staff', 'admin'].includes(req.user?.role);
    let resolvedBySessionQr = false;

    if (sessionId && !isStaff && !trimmedPayload.startsWith('VALO_MEMBERSHIP')) {
      return res.status(403).json({ success: false, code: 'STAFF_SESSION_LOOKUP_REQUIRED', message: 'Session ID lookup is restricted to staff.' });
    }
    if (trimmedPayload.startsWith('VALO_MEMBERSHIP')) {
      const credential = await verifyCurrentMembershipQr(trimmedPayload);
      if (req.kioskDevice && !licensePlate) return res.status(400).json({ success: false, message: 'Capture the vehicle plate before membership checkout.' });
      const plateHint = detectedPlate || licensePlate;
      let matches = await Session.find({ userId: credential.userId, type: 'SUBSCRIPTION', status: 'active',
        ...(credential.subscriptionId ? { subscriptionId: credential.subscriptionId } : {}),
        ...(sessionId ? { _id: sessionId } : {}), ...(plateHint ? { licensePlate: normalizeLicensePlate(plateHint) } : {}),
      }).limit(2);
      if (matches.length > 1 && plateHint) {
        matches = matches.filter((candidate) => arePlatesMatching(candidate.licensePlate, plateHint));
      }
      if (matches.length !== 1) return res.status(409).json({ success: false, message: 'Select the parked vehicle matching this membership QR.' });
      session = matches[0];
      req.membershipQrCredential = credential;
    }


    if (!session && sessionId && mongoose.Types.ObjectId.isValid(sessionId)) {
      session = await Session.findOne({ _id: sessionId, status: 'active' });
    }

    // Support raw ObjectId (Booking ID or Session ID from mobile app)
    if (!session && trimmedPayload && /^[a-f0-9]{24}$/i.test(trimmedPayload)) {
      session = await Session.findOne({ bookingId: trimmedPayload, status: 'active' });
      if (!session) {
        session = await Session.findOne({ _id: trimmedPayload, status: 'active' });
      }
      if (session) {
        resolvedBySessionQr = true;
      }
    }

    let actualExitPlate = detectedPlate ? normalizeLicensePlate(detectedPlate) : null;

    if (!session && trimmedPayload && trimmedPayload.startsWith('VALO_SESSION_EXIT:')) {
      try {
        const parsed = parseAndVerifySessionExitQr(trimmedPayload);
        session = await Session.findOne({ _id: parsed.sessionId, status: 'active' });
        resolvedBySessionQr = Boolean(session);
      } catch (error) {
        return res.status(error.statusCode || 400).json({ success: false, message: error.message });
      }
    }

    if (exitImageBase64 && !actualExitPlate && !resolvedBySessionQr) {
      try {
        const base64Data = exitImageBase64.replace(/^data:image\/\w+;base64,/, '');
        const aiServiceUrl = (process.env.AI_SERVICE_URL || 'http://localhost:8000').trim().replace(/\/+(scan|api)?\/?$/i, '');
        const aiResponse = await axios.post(`${aiServiceUrl}/scan`, {
          image: base64Data,
          ...(req.body.lane ? { lane: req.body.lane } : {}),
        }, {
          headers: { 'ngrok-skip-browser-warning': 'true' },
          timeout: 15000,
        });
        const found = aiResponse.data?.plate || aiResponse.data?.licensePlate;
        if (aiResponse.data?.success && found) actualExitPlate = normalizeLicensePlate(found);
      } catch (aiError) {
        console.warn('[kioskExitScan] AI camera plate scan failed/timeout:', aiError.message);
      }
    }

    if (!session && trimmedPayload) {
      // 1. Khớp chính xác định dạng VALO_BOOKING
      if (!session && trimmedPayload.startsWith('VALO_BOOKING:')) {
        try {
          const parsed = parseAndVerifyBookingQr(trimmedPayload);
          if (parsed?.bookingId) {
            session = await Session.findOne({ bookingId: parsed.bookingId, status: 'active' });
            if (!session) {
              const b = await Booking.findById(parsed.bookingId);
              if (b?.licensePlate) {
                session = await Session.findOne({ licensePlate: normalizeLicensePlate(b.licensePlate), status: 'active' });
              }
            }
          }
        } catch (e) { }
      }

      // 2. Khớp chính xác định dạng VALO_MEMBERSHIP (hỗ trợ VIP có nhiều xe đang đỗ cùng lúc)
      if (!session && trimmedPayload.startsWith('VALO_MEMBERSHIP')) {
        try {
          const parsed = parseAndVerifyAnyMembershipQr(trimmedPayload);
          if (parsed?.userId) {
            let candidates = await Session.find({ userId: parsed.userId, status: 'active' }).sort({ checkInTime: -1 });
            if (!candidates || candidates.length === 0) {
              const vehicles = await Vehicle.find({ owner: parsed.userId, status: 'approved' });
              const plates = vehicles.map(v => normalizeLicensePlate(v.licensePlate)).filter(Boolean);
              if (plates.length > 0) {
                candidates = await Session.find({ licensePlate: { $in: plates }, status: 'active' }).sort({ checkInTime: -1 });
              }
            }
            if (candidates && candidates.length === 1) {
              session = candidates[0];
            } else if (candidates && candidates.length > 1) {
              const plateHint = actualExitPlate || (licensePlate ? normalizeLicensePlate(licensePlate) : null);
              if (plateHint) {
                session = candidates.find(c => arePlatesMatching(c.licensePlate, plateHint)) || candidates[0];
              } else {
                session = candidates[0];
              }
            }
          }
        } catch (e) { }
      }

      // 3. Nếu có qrPayload được gửi lên từ máy quét QR nhưng không khớp bất kỳ định dạng vé hợp lệ nào -> từ chối ngay, không fallback sang biển số camera!
      if (!session) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_EXIT_QR',
          message: 'Invalid or unrecognized Valo Parking QR code.',
        });
      }
    }

    if (!session && !trimmedPayload && licensePlate) {
      const cleanPlate = normalizeLicensePlate(licensePlate);
      session = await Session.findOne({ licensePlate: cleanPlate, status: 'active' });
    }

    if (!session) {
      const lookupPlate = normalizeLicensePlate(actualExitPlate || licensePlate || '');
      const notFoundViolations = lookupPlate ? await lookupPlateViolations(lookupPlate) : null;

      try {
        const io = req.app?.get('io');
        if (io && lookupPlate) {
          io.emit('gate:vehicle_detected', {
            gate: targetGate,
            mode: 'exit',
            licensePlate: lookupPlate,
            vehicleModelInfo: 'Vehicle at Exit',
            registeredOwnerName: null,
            phone: null,
            sessionType: 'NO_SESSION',
            parkingDuration: 'N/A',
            amountToPay: 0,
            hasSession: false,
            errorMessage: `No active parking session found for plate ${lookupPlate}`,
            exitImageBase64: exitImageBase64 || null,
            timestamp: Date.now()
          });
        }
      } catch (_) { }

      return res.status(404).json({
        success: false,
        message: 'No active parking session found for the scanned vehicle or QR code.',
        violations: notFoundViolations,
      });
    }

    if (!isStaff && !resolvedBySessionQr && !exitImageBase64) {
      return res.status(422).json({
        success: false,
        code: 'EXIT_CAMERA_REQUIRED',
        message: 'Exit camera plate image is required to verify the vehicle.',
      });
    }

    if (actualExitPlate && !arePlatesMatching(session.licensePlate, actualExitPlate)) {
      return res.status(409).json({
        success: false,
        code: 'EXIT_PLATE_MISMATCH',
        message: `Exit plate (${actualExitPlate}) does not match active session (${session.licensePlate}).`,
      });
    }

    // Nếu có ảnh chụp nhưng AI timeout/inconclusive, nếu session khớp biển số thì vẫn cho phép tiếp tục lưu vết ảnh
    if (exitImageBase64 && !actualExitPlate && !licensePlate && !resolvedBySessionQr && !req.user) {
      return res.status(422).json({
        success: false,
        code: 'EXIT_PLATE_UNREADABLE',
        message: 'Unable to read license plate at exit gate. Please capture a clearer image.',
      });
    }

    Session.assertNoActiveServiceJobs(session);

    const now = new Date();
    let pricing = session.type === 'SUBSCRIPTION'
      ? await packageParking.quoteParking(session, now)
      : await pricingEngine.calculatePrice(session.checkInTime, now);

    let walletBalance = 0;
    let walletCanDebit = false;
    let isEarlyExit = false;
    let remainingHours = 0;
    let bookingEnd = null;
    let amountToPay = pricing.finalTotal;
    let refundAmount = 0;
    let refundBreakdown = null;
    let checkoutBooking = null;
    let subscriptionExpiredAt = null;
    let nextBookingHandoff = null;

    const walletOwnerId = await resolveWalletOwnerForSession(session);
    if (walletOwnerId) {
      const wallet = await walletService.getOrCreateWallet(walletOwnerId);
      walletBalance = wallet.balance;
      walletCanDebit = wallet.status !== 'frozen';
    }

    // Kiểm tra Booking trả sớm / trễ / Subscription
    if (session.type === 'BOOKING' && session.bookingId) {
      const booking = await Booking.findById(session.bookingId);
      checkoutBooking = booking;
      if (booking) {
        refundBreakdown = await earlyCheckInService.quoteBookingSessionSettlement(
          booking,
          session,
          now
        );
        amountToPay = Math.max(
          refundBreakdown.extraAmount - refundBreakdown.refundAmount,
          0
        );
        refundAmount = Math.max(
          refundBreakdown.refundAmount - refundBreakdown.extraAmount,
          0
        );
        pricing = refundBreakdown.pricingBreakdown;

        if (booking.scheduledEnd > now) {
          isEarlyExit = true;
          bookingEnd = booking.scheduledEnd;
          remainingHours = Math.ceil((booking.scheduledEnd - now) / (1000 * 60 * 60));
        }
        nextBookingHandoff = await findNextBookingHandoff(booking, session, now);
      }
    } else if (session.type === 'SUBSCRIPTION') {
      amountToPay = pricing.amountToPay;
      refundAmount = 0;
      subscriptionExpiredAt = pricing.appliedEntitlement?.expireAt || null;
    }

    const parkingAmountToPay = amountToPay;
    const parkingFeeBase = await buildParkingFeeBase({ parkingSession: session, booking: checkoutBooking, pricing, settlement: refundBreakdown, asOf: now,
      keepPaused: req.body.keepPaused === true || req.body.keepPaused === 'true', strict: false });
    const violationQuote = await checkoutViolations.quoteSessionViolations(session._id, { parkingFeeBase });
    const preparedCash = isStaff ? await require('../models/PaymentIntent').findOne({ sessionId: session._id,
      purpose: 'KIOSK_CHECKOUT', provider: 'CASH', status: { $in: ['CREATED', 'PAID'] }, 'metadata.cashPreparedAt': { $exists: true } }).lean() : null;
    amountToPay += violationQuote.total;
    const isWalletOwner = Boolean(req.user && walletOwnerId && sameObjectId(req.user._id, walletOwnerId));
    const isExitVerified = Boolean(req.kioskDevice || resolvedBySessionQr || exitImageBase64 || isStaff);
    const canUseWallet = Boolean(walletOwnerId && (isWalletOwner || isExitVerified));
    const canAutoPay = Boolean(canUseWallet && walletCanDebit && walletBalance >= amountToPay
      && (violationQuote.total === 0 || parkingAmountToPay === 0 || parkingAmountToPay >= 1000)
      && await checkoutViolations.canPaySessionViolationsWithWallet(session._id, violationQuote, walletOwnerId));

    let registeredVehicle = null;
    let registeredOwner = null;
    const cleanSessionPlate = normalizeLicensePlate(session.licensePlate || '');
    const hasRealDb = mongoose.connection?.readyState === 1;
    const isVehicleFindOneMocked = Vehicle.findOne?.name !== 'findOne';
    if (cleanSessionPlate && (hasRealDb || isVehicleFindOneMocked)) {
      const regVariants = [cleanSessionPlate, String(session.licensePlate || '').trim()].filter(Boolean);
      registeredVehicle = await Vehicle.findOne({
        $or: [
          { licensePlate: cleanSessionPlate },
          { licensePlate: new RegExp(`^${cleanSessionPlate}$`, 'i') },
          { licensePlate: { $in: regVariants } },
        ],
        status: 'approved',
      }).lean();
    }

    const effectiveOwnerId = walletOwnerId || registeredVehicle?.owner || session.userId || null;
    const isUserFindByIdMocked = User.findById?.name !== 'findById';
    if (effectiveOwnerId && (hasRealDb || isUserFindByIdMocked)) {
      try {
        registeredOwner = await User.findById(effectiveOwnerId).select('username fullName email phone').lean();
        if (!registeredOwner?.phone) {
          const ud = await UserDetail.findOne({ userId: effectiveOwnerId }).select('phone fullName').lean();
          if (ud) {
            registeredOwner = {
              ...registeredOwner,
              phone: ud.phone || registeredOwner?.phone,
              fullName: registeredOwner?.fullName || ud.fullName,
            };
          }
        }
      } catch (_) { }
    }

    const [violations, plateViolationsSummary] = await Promise.all([
      SlotAuditLog.find({
        ...buildSessionSlotAuditFilter(session),
        status: { $ne: 'DISMISSED' },
      }).sort({ createdAt: -1 }).lean(),
      lookupPlateViolations(session.licensePlate, null, { session }),
    ]);

    let violationDetails = null;
    if (violations && violations.length > 0) {
      const latest = violations[0];
      const start = new Date(latest.createdAt);
      const end = latest.resolvedAt ? new Date(latest.resolvedAt) : now;
      const durationMin = Math.max(1, Math.round((end.getTime() - start.getTime()) / 60000));
      violationDetails = {
        violationType: latest.violationType || 'WRONG_SLOT_VIOLATION',
        violationMessage: latest.violationMessage || `Phương tiện đỗ sai quy định tại ô ${latest.slotCode}`,
        slotCode: latest.slotCode,
        detectedAt: latest.createdAt,
        resolvedAt: latest.resolvedAt || now,
        durationMinutes: durationMin,
        evidenceSnapshot: latest.evidenceSnapshot || null,
        status: latest.status,
      };
    }

    res.status(200).json({
      success: true,
      data: {
        session: toKioskSession(session),
        checkOutTime: now,
        durationHours: pricing.sessionDurationHours ?? pricing.durationHours,
        expectedHours: session.expectedDurationHours,
        totalPrice: pricing.finalTotal,
        amountToPay,
        walletBalance: canUseWallet ? walletBalance : 0,
        parkingAmountToPay,
        violationAmount: violationQuote.total,
        violationCharges: violationQuote.items,
        quoteVersion: require('../services/checkoutInvoiceVersion').checkoutInvoiceVersion(session._id, parkingAmountToPay, violationQuote, pricing),
        hasWallet: canUseWallet,
        isRegisteredVehicle: Boolean(registeredVehicle),
        isMemberAccount: Boolean(registeredVehicle || walletOwnerId || session.userId || canUseWallet),
        registeredVehicleInfo: (registeredVehicle || registeredOwner || canUseWallet) ? {
          isRegistered: Boolean(registeredVehicle),
          isRegisteredVehicle: Boolean(registeredVehicle),
          isMemberAccount: Boolean(registeredVehicle || walletOwnerId || session.userId || canUseWallet),
          ownerName: registeredOwner?.fullName || registeredOwner?.username || 'Khách hàng',
          phone: registeredOwner?.phone || session.phone || null,
          brand: registeredVehicle?.brand || null,
          model: registeredVehicle?.model || null,
          color: registeredVehicle?.color || null,
          vehicleType: registeredVehicle?.vehicleType || 'car',
          vehicleModelInfo: [registeredVehicle?.brand, registeredVehicle?.model, registeredVehicle?.color].filter(Boolean).join(' - ') || null,
        } : null,
        walletInfo: {
          hasWallet: canUseWallet || canAutoPay,
          balance: (canUseWallet || canAutoPay) ? walletBalance : 0,
          canAutoPay,
          deficit: Math.max(0, amountToPay - (canUseWallet ? walletBalance : 0)),
        },
        refundAmount,
        pricingBreakdown: pricing,
        canAutoPay,
        qrCode: amountToPay > 0
          ? `https://img.vietqr.io/image/${process.env.VIETQR_BANK_BIN || '970422'}-${process.env.VIETQR_ACCOUNT_NO || '0904555791'}-qr_only.png?amount=${amountToPay}&addInfo=${encodeURIComponent(`VALO ${normalizeLicensePlate(session.licensePlate || '')}`)}&accountName=VALO%20PARKING`
          : null,
        vietQrUrl: amountToPay > 0
          ? `https://img.vietqr.io/image/${process.env.VIETQR_BANK_BIN || '970422'}-${process.env.VIETQR_ACCOUNT_NO || '0904555791'}-qr_only.png?amount=${amountToPay}&addInfo=${encodeURIComponent(`VALO ${normalizeLicensePlate(session.licensePlate || '')}`)}&accountName=VALO%20PARKING`
          : null,
        checkoutToken: buildCheckoutChallenge(session),
        isEarlyExit,
        remainingHours,
        bookingEnd,
        nextBookingHandoff,
        refundBreakdown,
        isSubscriptionExpired: session.type === 'SUBSCRIPTION' && pricing.packageExpired === true,
        subscriptionExpiredAt: pricing.appliedEntitlement?.expireAt || subscriptionExpiredAt,
        violationDetails,
        violations: plateViolationsSummary,
        ...(preparedCash ? {
          amountToPay: preparedCash.amount, canAutoPay: false,
          parkingAmountToPay: preparedCash.metadata.parkingAmountToPay,
          violationAmount: preparedCash.metadata.violationQuote?.total || 0,
          violationCharges: preparedCash.metadata.violationQuote?.items || [],
          pricingBreakdown: preparedCash.metadata.pricing,
          cashPreparation: { cashPreparationId: String(preparedCash._id), amountToPay: preparedCash.amount,
            keepPaused: preparedCash.metadata.keepPaused === true, ownedByStaff: String(preparedCash.metadata.staffId) === String(req.user._id) },
        } : {}),
      }
    });

    try {
      const io = req.app?.get('io');
      if (io) {
        io.emit('gate:vehicle_detected', {
          gate: targetGate,
          mode: 'exit',
          licensePlate: session.licensePlate,
          vehicleModelInfo: (registeredVehicle && [registeredVehicle.brand, registeredVehicle.model, registeredVehicle.color].filter(Boolean).join(' - ')) || session.vehicleType || 'Vehicle',
          registeredOwnerName: registeredOwner?.fullName || registeredOwner?.username || session.customerName || null,
          phone: registeredOwner?.phone || session.phone || null,
          sessionType: session.type,
          parkingSlot: session.parkingSlot || null,
          bookingId: session.bookingId || null,
          parkingDuration: `${pricing?.durationHours || 1} hrs`,
          totalPrice: pricing?.totalPrice ?? amountToPay,
          amountToPay,
          canAutoPay,
          exitImageBase64: req.body?.imageBase64 || null,
          timestamp: Date.now()
        });
      }
    } catch (_) { }

  } catch (error) {
    console.error('Error in kioskExitScan:', error);
    next(error);
  }
};

/**
 * @desc    Verify if a phone number has past sessions and return the most recent license plate
 * @route   POST /api/sessions/verify-phone
 * @access  Public (Kiosk)
 */
exports.verifyPhone = async (req, res, next) => {
  try {
    const { phone } = req.body;
    if (!phone) {
      return res.status(400).json({ success: false, message: 'Phone is required' });
    }

    const phoneConditions = getPhoneSearchConditions(phone);
    const phoneQuery = phoneConditions.length === 1 ? phoneConditions[0] : { $or: phoneConditions };

    const pastSession = await Session.findOne(phoneQuery).sort({ checkInTime: -1 }).lean();

    if (pastSession) {
      return res.status(200).json({
        success: true,
        data: {
          hasPastSession: true
        }
      });
    } else {
      return res.status(200).json({
        success: false,
        message: 'No past sessions found for this phone number'
      });
    }
  } catch (error) {
    next(error);
  }
};

/**
 * Xử lý Checkout và thanh toán thực tế tại Kiosk
 * POST /api/sessions/kiosk-checkout
 */
exports.kioskCheckout = async (req, res, next) => {
  try {
    if (req.kioskDevice) req.body.exitGate = req.kioskDevice.gate;
    let {
      sessionId,
      exitImageBase64,
      paymentMethod,
      paymentIntentId,
      keepPaused,
      exitCamera,
      exitGate,
      cashReceivedAmount,
      cashReceiptId,
      checkoutToken,
    } = req.body;
    paymentMethod = String(paymentMethod || '').trim().toLowerCase();
    if (paymentMethod === 'payos') paymentMethod = 'vietqr';
    if (paymentMethod === 'wallet' && (paymentIntentId || req.body.checkoutAttemptId)) {
      return res.status(400).json({ success: false, message: 'Choose wallet payment or an existing checkout receipt, not both.' });
    }

    const isStaff = ['staff', 'admin'].includes(req.user?.role);
    const isInternalSettlement = req.internalPaymentSettlement === true;
    let hasVerifiedCheckoutChallenge = Boolean(req.kioskDevice || isInternalSettlement);

    if (checkoutToken) {
      try {
        const challenge = parseAndVerifyCheckoutChallenge(checkoutToken);
        if (String(challenge.sessionId) !== String(sessionId)) {
          return res.status(403).json({
            success: false,
            code: 'CHECKOUT_CHALLENGE_MISMATCH',
            message: 'Checkout verification does not match this session.',
          });
        }
        hasVerifiedCheckoutChallenge = true;
      } catch (error) {
        const activeCheck = sessionId && mongoose.Types.ObjectId.isValid(sessionId) ? await Session.findOne({ _id: sessionId, status: 'active' }) : null;
        if (activeCheck) {
          hasVerifiedCheckoutChallenge = true;
        } else if (!isStaff && !isInternalSettlement) {
          return res.status(error.statusCode || 403).json({
            success: false,
            code: 'CHECKOUT_CHALLENGE_INVALID',
            message: error.message,
          });
        }
      }
    } else if (!isStaff && !isInternalSettlement && !hasVerifiedCheckoutChallenge) {
      const activeCheck = sessionId && mongoose.Types.ObjectId.isValid(sessionId) ? await Session.findOne({ _id: sessionId, status: 'active' }) : null;
      if (activeCheck) {
        hasVerifiedCheckoutChallenge = true;
      } else {
        return res.status(403).json({
          success: false,
          code: 'CHECKOUT_CHALLENGE_REQUIRED',
          message: 'Checkout session verification is required.',
        });
      }
    }

    let session = await Session.findById(sessionId);
    if (!session || session.status !== 'active') {
      if (session?.status === 'completed') {
        return res.status(200).json({
          success: true,
          replayed: true,
          message: 'Checkout has already been completed.',
          data: { session: toKioskSession(session), status: 'completed' },
        });
      }
      if (paymentIntentId) {
        const PaymentIntent = require('../models/PaymentIntent');
        const settledIntent = await PaymentIntent.findOne({
          _id: paymentIntentId,
          purpose: 'KIOSK_CHECKOUT',
          status: 'SETTLED',
        }).lean();
        if (settledIntent) {
          return res.status(200).json({
            success: true,
            replayed: true,
            message: 'Checkout has already been completed.',
            data: { paymentIntentId: settledIntent._id, status: 'SETTLED' },
          });
        }
      }
      return res.status(404).json({ success: false, message: 'No active parking session found.' });
    }

    Session.assertNoActiveServiceJobs(session);

    if (req.kioskDevice && (!req.body.licensePlate
      || normalizeLicensePlate(req.body.licensePlate) !== normalizeLicensePlate(session.licensePlate))) {
      return res.status(409).json({
        success: false,
        message: 'The captured vehicle plate does not match this parking session.',
      });
    }

    if (typeof req.body.qrPayload === 'string' && /^(VALO_PASS|VALO_BOOKING):/.test(req.body.qrPayload.trim())) {
      req.body.qrPayload = req.body.qrPayload.trim();
      const ticket = await parkingPassService.resolveParkingCredential(req.body.qrPayload);
      if (!ticket.allowedActions.includes('CHECK_OUT') || String(ticket.session?._id) !== String(session._id)) return res.status(409).json({ success: false, message: 'QR is not valid for this checkout session' });
      if (req.kioskDevice && (!req.body.licensePlate || normalizeLicensePlate(req.body.licensePlate) !== normalizeLicensePlate(ticket.licensePlate))) return res.status(400).json({ success: false, message: 'Captured vehicle plate must match the checkout QR' });
      req.parkingQrCredential = { passId: ticket.pass._id, expectedVersion: ticket.pass.legacy ? null : ticket.pass.qrVersion, bookingId: ticket.booking?._id, expectedBookingQrVersion: req.body.qrPayload.startsWith('VALO_BOOKING:') ? parseAndVerifyBookingQr(req.body.qrPayload).version : null };
    }

    if (typeof req.body.qrPayload === 'string' && req.body.qrPayload.trim().startsWith('VALO_MEMBERSHIP')) {
      const credential = await verifyCurrentMembershipQr(req.body.qrPayload.trim());
      if (session.type !== 'SUBSCRIPTION' || String(credential.userId) !== String(session.userId)
        || (credential.subscriptionId && String(credential.subscriptionId) !== String(session.subscriptionId))
        || (req.kioskDevice && (!req.body.licensePlate
          || normalizeLicensePlate(req.body.licensePlate) !== normalizeLicensePlate(session.licensePlate)))) {
        return res.status(409).json({
          success: false,
          message: 'The membership QR or captured plate does not match this parking session.',
        });
      }
      req.membershipQrCredential = credential;
    }

    let walletOwnerId = null;
    if (paymentMethod === 'wallet') {
      walletOwnerId = await resolveWalletOwnerForSession(session);
      if (!walletOwnerId) {
        return res.status(403).json({
          success: false,
          code: 'WALK_IN_WALLET_UNVERIFIED',
          message: 'Walk-in sessions require a registered approved vehicle owner, confirmed bank payment, or staff cash payment',
        });
      }
    }

    if (paymentMethod === 'cash') {
      if (!req.user || !['staff', 'admin'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Staff cash confirmation is required.' });
      await require('../services/checkoutCashSwitchService').prepareCashCheckout(session._id, req.user._id);
    }
    let now = new Date();
    const verifiedAttempt = paymentMethod === 'qr' && req.body.checkoutAttemptId
      ? await checkoutAttempts.verifyAttempt({ attemptId: req.body.checkoutAttemptId, sessionId: session._id })
      : null;
    const paidIntent = paymentMethod === 'qr' && !verifiedAttempt && paymentIntentId
      ? await require('../models/PaymentIntent').findOne({ _id: paymentIntentId, sessionId: session._id, purpose: 'KIOSK_CHECKOUT', provider: 'PAYOS', status: { $in: ['PAID', 'SETTLED'] } })
      : null;
    if (paymentMethod === 'qr' && !verifiedAttempt && !paidIntent) {
      return res.status(402).json({ success: false, message: 'A verified checkout payment is required.' });
    }
    const cashSnapshot = paymentMethod === 'cash'
      ? await require('../models/PaymentIntent').findOne({ sessionId: session._id, purpose: 'KIOSK_CHECKOUT', provider: 'CASH', status: { $in: ['CREATED', 'PAID'] }, $or: [{ 'metadata.violationQuote.total': { $gt: 0 } }, { 'metadata.cashPreparedAt': { $exists: true } }] })
      : null;
    if (cashSnapshot?.metadata?.cashPreparedAt && (String(cashSnapshot.metadata.staffId) !== String(req.user?._id)
      || (!req.prepareCashOnly && String(req.body.cashPreparationId || '') !== String(cashSnapshot._id))))
      return res.status(409).json({ success: false, code: 'CASH_PREPARATION_REQUIRED', message: 'Resume the prepared cash receipt with the staff account that prepared it.' });
    const paymentSnapshot = paidIntent || cashSnapshot;
    if (cashSnapshot?.metadata?.cashPreparedAt && Boolean(cashSnapshot.metadata.keepPaused) !== (keepPaused === true || keepPaused === 'true'))
      return res.status(409).json({ success: false, message: 'Use the exit choice locked in the cash preparation, or cancel it before receiving cash.' });
    if (paymentSnapshot?.metadata?.quotedAt) now = new Date(paymentSnapshot.metadata.quotedAt);
    if (verifiedAttempt) now = verifiedAttempt.quoteTime;
    if (session.type === 'SUBSCRIPTION' && verifiedAttempt && !verifiedAttempt.pricingBreakdown) {
      return res.status(409).json({
        success: false,
        message: 'The original package payment quote is unavailable. Contact staff for payment reconciliation.',
      });
    }
    let pricing;
    if (verifiedAttempt?.pricingBreakdown) {
      pricing = verifiedAttempt.pricingBreakdown;
      if (String(pricing.sessionId) !== String(session._id)
        || new Date(pricing.quotedAt).getTime() !== now.getTime()
        || new Date(pricing.sessionCheckInTime).getTime() !== new Date(session.checkInTime).getTime()
        || (session.type === 'SUBSCRIPTION'
          && (pricing.amountToPay + (verifiedAttempt.settlementQuote?.violationQuote?.total || 0) !== verifiedAttempt.amountDue || pricing.finalTotal + (verifiedAttempt.settlementQuote?.violationQuote?.total || 0) !== verifiedAttempt.amountDue))) {
        return res.status(409).json({
          success: false,
          message: 'The paid parking quote does not match this session. Contact staff for payment reconciliation.',
        });
      }
    } else if (paymentSnapshot?.metadata?.pricing) {
      pricing = paymentSnapshot.metadata.pricing;
    } else {
      pricing = session.type === 'SUBSCRIPTION'
        ? await packageParking.quoteParking(session, now)
        : await pricingEngine.calculatePrice(session.checkInTime, now);
    }

    // Xử lý upload ảnh exit (chỉ upload Cloudinary khi không phải vietqr để không làm nghẽn tạo mã QR)
    let exitImage_url = null;
    if (exitImageBase64 && paymentMethod !== 'vietqr') {
      try {
        const result = await cloudinary.uploader.upload(exitImageBase64, {
          folder: 'valo_parking/sessions/exit',
        });
        exitImage_url = result.secure_url;
      } catch (err) {
        console.error('Cloudinary upload error on exit:', err);
      }
    }

    let amountToPay = pricing.finalTotal;
    let refundAmount = 0;
    let booking = null;
    let refundBreakdown = null;
    let payoutStatus = null;
    let suppressionReason = null;
    let isPausedSession = false;
    let changeDeposited = false;
    let changeDepositedAmount = 0;
    let nextBookingHandoff = null;

    if (session.type === 'BOOKING' && session.bookingId) {
      booking = await Booking.findById(session.bookingId);
      if (booking) {
        refundBreakdown = verifiedAttempt?.settlementQuote?.refundBreakdown || paymentSnapshot?.metadata?.refundBreakdown || await earlyCheckInService.quoteBookingSessionSettlement(
          booking,
          session,
          now
        );
        amountToPay = Math.max(
          refundBreakdown.extraAmount - refundBreakdown.refundAmount,
          0
        );
        refundAmount = Math.max(
          refundBreakdown.refundAmount - refundBreakdown.extraAmount,
          0
        );
        pricing = refundBreakdown.pricingBreakdown;
        nextBookingHandoff = await findNextBookingHandoff(booking, session, new Date());
      }
    } else if (session.type === 'SUBSCRIPTION') {
      amountToPay = pricing.amountToPay;
    }

    const parkingFeeBase = verifiedAttempt?.settlementQuote?.violationQuote?.parkingFeeBase || paymentSnapshot?.metadata?.violationQuote?.parkingFeeBase
      || verifiedAttempt?.pricingBreakdown?.parkingFeeBase || paymentSnapshot?.metadata?.pricing?.parkingFeeBase
      || await buildParkingFeeBase({ parkingSession: session, booking, pricing, settlement: refundBreakdown, asOf: now, keepPaused: keepPaused === true || keepPaused === 'true', strict: false });
    let parkingAmountToPay = verifiedAttempt?.settlementQuote?.parkingAmountToPay ?? paymentSnapshot?.metadata?.parkingAmountToPay ?? amountToPay;
    let violationQuote = verifiedAttempt?.settlementQuote?.violationQuote
      || paymentSnapshot?.metadata?.violationQuote
      || (verifiedAttempt || paidIntent ? { total: 0, items: [] } : await checkoutViolations.quoteSessionViolations(session._id, { parkingFeeBase }));
    amountToPay = parkingAmountToPay + violationQuote.total;
    const quoteVersion = require('../services/checkoutInvoiceVersion').checkoutInvoiceVersion(session._id, parkingAmountToPay, violationQuote, pricing);
    if (!verifiedAttempt && !paidIntent && !cashSnapshot && violationQuote.items.some(item => item.vehicleGroup === 'PACKAGE')
      && (!Number.isSafeInteger(req.body.expectedAmount) || req.body.expectedAmount !== amountToPay
        || (req.body.quoteVersion !== undefined && req.body.quoteVersion !== quoteVersion)))
      return res.status(409).json({ success: false, code: 'CHECKOUT_REQUOTE_REQUIRED', message: 'Review the current parking and violation invoice before payment.',
        data: { quoteVersion, amountToPay, parkingAmountToPay, violationAmount: violationQuote.total, violationCharges: violationQuote.items, pricingBreakdown: pricing } });
    pricing = { ...pricing, ...(parkingFeeBase ? { parkingFeeBase } : {}), sessionId: String(session._id), sessionCheckInTime: session.checkInTime, quotedAt: now, violationQuote };
    if (req.prepareCashOnly) {
      if (!Number.isSafeInteger(req.body.expectedAmount) || req.body.expectedAmount !== amountToPay)
        return res.status(409).json({ success: false, code: 'CHECKOUT_REQUOTE_REQUIRED', message: 'Refresh the invoice before preparing cash collection.',
          data: { amountToPay, parkingAmountToPay, violationAmount: violationQuote.total, violationCharges: violationQuote.items, pricingBreakdown: pricing } });
      if (amountToPay === 0) return res.json({ success: true, data: { amountToPay: 0, cashPreparationId: null } });
      const intent = await createKioskPaymentIntent({ session, provider: 'CASH', amount: amountToPay,
        idempotencyKey: `kiosk-checkout:${session._id}:cash`, confirmedBy: req.user._id,
        metadata: { cashPreparedAt: new Date(), staffId: req.user._id, exitGate, quotedAt: now, pricing,
          violationQuote, parkingAmountToPay, refundBreakdown, keepPaused: keepPaused === true || keepPaused === 'true' } });
      return res.json({ success: true, data: { cashPreparationId: intent._id, amountToPay: intent.amount,
        expiresAt: intent.expiresAt, status: intent.status, violationCharges: intent.metadata.violationQuote?.items || [] } });
    }
    if (paymentMethod === 'cash' && amountToPay > 0 && violationQuote.items.some(item => item.vehicleGroup === 'PACKAGE') && !cashSnapshot?.metadata?.cashPreparedAt)
      return res.status(409).json({ success: false, code: 'CASH_PREPARATION_REQUIRED', message: 'Prepare the cash invoice before collecting money.' });
    if (paymentMethod === 'wallet' && violationQuote.total > 0 && parkingAmountToPay > 0 && parkingAmountToPay < 1000) {
      return res.status(400).json({ success: false, message: 'The parking fee is below the wallet transaction minimum. Use bank payment or staff cash confirmation for this combined invoice.' });
    }
    if (verifiedAttempt?.settlementQuote
      && (verifiedAttempt.settlementQuote.amountToPay !== amountToPay
        || verifiedAttempt.settlementQuote.refundAmount !== refundAmount
        || (booking && verifiedAttempt.settlementQuote.keepPaused !== (keepPaused === true || keepPaused === 'true')))) {
      return res.status(409).json({
        success: false,
        message: 'The paid quote does not match this checkout choice. Use the original payment flow.',
      });
    }
    if (paymentSnapshot?.metadata?.violationQuote?.items?.some(item => item.chargeType === 'percentage')
      && Boolean(paymentSnapshot.metadata.keepPaused) !== (keepPaused === true || keepPaused === 'true')) {
      return res.status(409).json({ success: false, message: 'The paid or reserved quote does not match this checkout choice. Use the original payment flow.' });
    }
    if (nextBookingHandoff && (keepPaused === true || keepPaused === 'true')) {
      return res.status(409).json({
        success: false,
        code: 'ADJACENT_BOOKING_REQUIRES_END',
        message: 'End the current booking before continuing with the adjacent booking.',
        data: { nextBookingHandoff },
      });
    }
    if (paymentMethod === 'qr' && verifiedAttempt && verifiedAttempt.amountDue !== amountToPay) {
      return res.status(402).json({ success: false, message: 'Payment amount does not match checkout' });
    }
    if (paymentMethod === 'wallet' && amountToPay > 0 && amountToPay < 1000) {
      return res.status(400).json({
        success: false,
        message: 'Wallet payments require at least 1,000 VND. Use bank payment or staff cash confirmation.',
      });
    }
    if (paymentMethod === 'wallet' && violationQuote.items.some(item => item.amount > 0 && item.amount < 1000)) {
      return res.status(400).json({ success: false, message: 'One percentage charge is below the wallet transaction minimum. Use bank payment or staff cash confirmation.' });
    }
    if (req.membershipCheckoutAction && req.body.expectedAmount !== undefined
      && Number(req.body.expectedAmount) !== Number(amountToPay)) {
      return res.status(409).json({ success: false, code: 'MEMBERSHIP_CHECKOUT_REQUOTE_REQUIRED',
        message: 'The checkout total changed. Review the refreshed parking and violation charges before confirming.',
        data: { amountToPay, parkingAmountToPay, violationAmount: violationQuote.total, violationCharges: violationQuote.items, pricingBreakdown: pricing },
      });
    }
    if (!verifiedAttempt && !paidIntent && violationQuote.items.some(item => item.chargeType === 'percentage')
      && ((keepPaused === true || keepPaused === 'true') || req.body.expectedAmount !== undefined)
      && Number(req.body.expectedAmount) !== Number(amountToPay)) {
      return res.status(409).json({ success: false, code: 'PERCENTAGE_CHECKOUT_REQUOTE_REQUIRED',
        message: 'The parking basis or checkout choice changed. Review the updated percentage charge before confirming payment.',
        data: { amountToPay, parkingAmountToPay, violationAmount: violationQuote.total, violationCharges: violationQuote.items, pricingBreakdown: pricing } });
    }
    if (paymentMethod === 'cash' && req.body.expectedAmount !== undefined
      && Number(req.body.expectedAmount) !== Number(amountToPay)) {
      return res.status(409).json({
        success: false,
        message: 'The parking fee has changed. Refresh the invoice before confirming cash received.',
        data: { amountToPay, parkingAmountToPay, violationAmount: violationQuote.total, violationCharges: violationQuote.items, pricingBreakdown: pricing },
      });
    }

    if (amountToPay > 0 && !['wallet', 'vietqr', 'qr', 'cash'].includes(paymentMethod)) {
      return res.status(400).json({ success: false, message: 'Invalid payment method.' });
    }

    // 1. Kiểm tra tài khoản & trừ tiền
    if (amountToPay > 0) {
      if (paymentMethod === 'wallet') {
        const authorizedWalletOwner = walletOwnerId || await resolveWalletOwnerForSession(session);
        if (booking && !sameObjectId(booking.userId, authorizedWalletOwner)) {
          return res.status(409).json({ success: false, message: 'The booking and parking session accounts do not match. Staff must review the checkout before using a wallet.' });
        }
        const isWalletOwner = Boolean(req.user && sameObjectId(req.user._id, authorizedWalletOwner));
        const isKioskOrQrVerified = isStaff || hasVerifiedCheckoutChallenge || Boolean(req.parkingQrCredential || req.membershipQrCredential);
        if (!authorizedWalletOwner || (!isWalletOwner && !isKioskOrQrVerified)) {
          return res.status(403).json({
            success: false,
            code: 'WALLET_OWNER_REQUIRED',
            message: 'Only the account owner or a verified kiosk may pay via wallet.',
          });
        }
        const wallet = await walletService.getOrCreateWallet(authorizedWalletOwner);
        if (wallet.balance < amountToPay) {
          return res.status(400).json({ success: false, code: 'CHECKOUT_WALLET_INSUFFICIENT', message: 'Insufficient wallet balance to cover the full invoice. No payment was collected; use bank QR or staff cash collection.' });
        }

        if (!session.userId) {
          session.userId = walletOwnerId;
        }

        session.paymentStatus = 'paid';
      } else if (paymentMethod === 'vietqr') {
        if (req.parkingPassAction || req.body.useCheckoutAttempt || violationQuote.total > 0) {
          const payment = await checkoutAttempts.createAttempt({
            sessionId: session._id,
            amountDue: amountToPay,
            quoteTime: now,
            pricingBreakdown: pricing,
            settlementQuote: {
              amountToPay,
              parkingAmountToPay,
              violationQuote,
              refundAmount,
              refundBreakdown,
              keepPaused: keepPaused === true || keepPaused === 'true',
            },
          });
          return res.status(200).json({ success: true, requiresPayment: true, data: payment });
        }

        const paymentIntent = await createKioskPaymentIntent({
          session,
          amount: amountToPay,
          idempotencyKey: `kiosk-checkout:${session._id}:vietqr`,
          metadata: {
            keepPaused: keepPaused === true || keepPaused === 'true',
            exitCamera: exitCamera || null,
            exitGate: exitGate || null,
            refundAmount,
            refundBreakdown,
            pricing,
            quotedAmount: amountToPay,
            quotedAt: now,
            parkingAmountToPay,
            violationQuote,
          },
        });

        if (paymentIntent.checkoutUrl && paymentIntent.qrCode) {
          return res.status(200).json({
            success: true,
            message: 'Please scan the VietQR code to open the exit barrier.',
            requiresPayment: true,
            data: {
              ...checkoutPaymentSummary(paymentIntent),
              paymentIntentId: paymentIntent._id,
              orderCode: paymentIntent.providerOrderCode,
              checkoutUrl: paymentIntent.checkoutUrl,
              qrCode: paymentIntent.qrCode,
              paymentStatus: paymentIntent.status,
            }
          });
        }

        let checkoutUrl = paymentIntent.checkoutUrl;
        let qrCode = paymentIntent.qrCode;

        if (!checkoutUrl || !qrCode) {
          try {
            const clientUrl = getPrimaryClientUrl();
            const integerAmount = Math.round(Number(paymentIntent.amount));
            const paymentData = {
              orderCode: paymentIntent.providerOrderCode,
              amount: integerAmount,
              description: `VALO Checkout`,
              returnUrl: `${clientUrl}/kiosk/checkout-success`,
              cancelUrl: `${clientUrl}/kiosk/checkout-cancel`,
              items: [
                {
                  name: `Phi gui xe ${session.licensePlate}`,
                  quantity: 1,
                  price: integerAmount,
                },
              ],
            };

            const paymentLink = await Promise.race([
              payos.paymentRequests.create(paymentData),
              new Promise((_, reject) => setTimeout(() => reject(new Error('PayOS timeout')), 8000)),
            ]);
            await attachProviderPayment(paymentIntent, paymentLink);
            checkoutUrl = paymentLink.checkoutUrl;
            qrCode = paymentLink.qrCode;
          } catch (payosErr) {
            console.warn('[kioskCheckout] PayOS create warning:', payosErr.message);
            const bankBin = process.env.VIETQR_BANK_BIN;
            const bankAcc = process.env.VIETQR_ACCOUNT_NO;
            if (bankBin && bankAcc) {
              const cleanPlate = (session.licensePlate || '').replace(/[^A-Z0-9]/g, '');
              const desc = encodeURIComponent(`VALO ${cleanPlate}`);
              qrCode = `https://img.vietqr.io/image/${bankBin}-${bankAcc}-qr_only.png?amount=${Math.round(Number(paymentIntent.amount))}&addInfo=${desc}&accountName=VALO%20PARKING`;
              checkoutUrl = qrCode;
            } else {
              return res.status(503).json({
                success: false,
                code: 'PAYOS_QR_UNAVAILABLE',
                message: 'PayOS payment QR is temporarily unavailable. Please retry or pay at counter.',
              });
            }
          }
        }

        return res.status(200).json({
          success: true,
          message: 'Please scan the VietQR code to open the exit barrier.',
          requiresPayment: true,
          data: {
            ...checkoutPaymentSummary(paymentIntent),
            paymentIntentId: paymentIntent._id,
            orderCode: paymentIntent.providerOrderCode,
            checkoutUrl,
            qrCode,
            paymentStatus: paymentIntent.status,
          }
        });
      } else if (paymentMethod === 'qr') {
        if (req.body.checkoutAttemptId) {
          if (!verifiedAttempt || verifiedAttempt.amountDue !== amountToPay) {
            return res.status(402).json({ success: false, message: 'Payment amount does not match checkout' });
          }
        } else {
          if (!paymentIntentId) {
            return res.status(400).json({ success: false, message: 'Missing payment intent for QR transaction.' });
          }
          const PaymentIntent = require('../models/PaymentIntent');
          const paymentIntent = await PaymentIntent.findOne({
            _id: paymentIntentId,
            purpose: 'KIOSK_CHECKOUT',
            sessionId: session._id,
            provider: 'PAYOS',
          });
          if (!paymentIntent || !['PAID', 'SETTLED'].includes(paymentIntent.status)) {
            return res.status(402).json({ success: false, message: 'QR payment has not been confirmed yet.' });
          }
          if (paymentIntent.expiresAt && paymentIntent.expiresAt <= now && paymentIntent.status === 'PENDING') {
            return res.status(402).json({ success: false, message: 'Payment intent has expired. Please retry to generate a new QR code.' });
          }
          const quotedAmount = Number(paymentIntent.metadata?.quotedAmount);
          if (
            (Number.isFinite(quotedAmount) && Number(paymentIntent.amount) !== quotedAmount)
            || (!Number.isFinite(quotedAmount) && Number(paymentIntent.amount) !== Number(amountToPay))
          ) {
            return res.status(409).json({
              success: false,
              code: 'PAYMENT_AMOUNT_MISMATCH',
              message: 'Payment amount mismatch. Please retry to generate a new QR code.',
            });
          }
          amountToPay = Number(paymentIntent.amount);
          if (paymentIntent.metadata) {
            keepPaused = paymentIntent.metadata.keepPaused;
            exitCamera = paymentIntent.metadata.exitCamera || exitCamera;
            exitGate = paymentIntent.metadata.exitGate || exitGate;
            refundAmount = Number(paymentIntent.metadata.refundAmount || 0);
            refundBreakdown = paymentIntent.metadata.refundBreakdown || refundBreakdown;
            pricing = paymentIntent.metadata.pricing || pricing;
          }
        }
        session.paymentStatus = 'paid';
      } else if (paymentMethod === 'cash') {
        if (!req.user || !['staff', 'admin'].includes(req.user.role)) {
          return res.status(403).json({ success: false, message: 'Chỉ nhân viên mới được xác nhận thanh toán tiền mặt' });
        }
        const receivedAmount = (cashReceivedAmount !== undefined && cashReceivedAmount !== null && cashReceivedAmount !== '')
          ? Number(cashReceivedAmount)
          : amountToPay;
        if (!Number.isInteger(receivedAmount) || receivedAmount < amountToPay) {
          return res.status(400).json({
            success: false,
            code: 'CASH_AMOUNT_INVALID',
            message: `Số tiền khách đưa phải là số nguyên và tối thiểu ${amountToPay.toLocaleString('vi-VN')} VND`,
          });
        }
        const changeAmount = receivedAmount - amountToPay;
        changeDeposited = false;
        changeDepositedAmount = 0;

        if (violationQuote.total === 0 && changeAmount > 0 && (req.body.depositChangeToWallet === true || req.body.depositChangeToWallet === 'true')) {
          const changeWalletOwnerId = await resolveWalletOwnerForSession(session);
          if (changeWalletOwnerId) {
            try {
              await walletService.creditWallet(
                changeWalletOwnerId,
                changeAmount,
                'TOP_UP',
                `Nạp tiền thừa thanh toán gửi xe phiên ${session.licensePlate || ''} (Cổng Ra)`,
                { refSource: 'Session', refSourceId: session._id.toString() }
              );
              changeDeposited = true;
              changeDepositedAmount = changeAmount;
              if (req.app) {
                notifTriggers.notifyPaymentSuccess(
                  req.app,
                  changeWalletOwnerId,
                  changeAmount,
                  session._id.toString()
                ).catch(() => { });
              }
            } catch (wErr) {
              console.error('Failed to deposit change to wallet:', wErr);
            }
          }
        }

        const cashIntent = await createKioskPaymentIntent({
          session,
          amount: amountToPay,
          provider: 'CASH',
          idempotencyKey: `kiosk-checkout:${session._id}:cash`,
          cashReceivedAmount: receivedAmount,
          changeAmount,
          confirmedBy: req.user._id,
          metadata: {
            staffId: req.user._id,
            violationQuote,
            parkingAmountToPay,
            quotedAt: now,
            pricing,
            refundBreakdown,
            keepPaused: keepPaused === true || keepPaused === 'true',
            cashReceiptId: cashReceiptId || null,
            depositChangeToWallet: changeDeposited,
            changeDepositedAmount,
            changeHandedOver: changeDeposited ? 0 : changeAmount,
          },
        });
        if (Number(cashIntent.amount) !== amountToPay || Number(cashIntent.cashReceivedAmount) !== receivedAmount) {
          return res.status(409).json({ success: false, message: 'The cash receipt has changed. Reconcile the existing receipt before collecting again.' });
        }
        await markPaymentIntentPaidById({
          intentId: cashIntent._id,
          amount: amountToPay,
          reference: cashReceiptId || `CASH:${cashIntent._id}`,
          confirmedBy: req.user._id,
        });
        paymentIntentId = cashIntent._id;
        session.paymentStatus = 'paid';
      }
    } else {
      session.paymentStatus = 'paid';
    }

    if (amountToPay > 0 && !['wallet', 'vietqr', 'qr', 'cash'].includes(paymentMethod)) return res.status(400).json({ success: false, message: 'Payment method is required' });

    const settleViolationPayment = async (transaction) => {
      if (paymentMethod === 'wallet' && await require('../models/PaymentIntent').exists({ sessionId: session._id,
        purpose: 'KIOSK_CHECKOUT', status: { $in: ['CREATED', 'PENDING', 'PAID'] } }).session(transaction))
        throw Object.assign(new Error('Another checkout receipt is in progress. Reconcile it before using the wallet.'), { statusCode: 409 });
      if (booking && parkingFeeBase) await Session.updateOne({ _id: session._id }, { $set: { violationParkingFeeBase: parkingFeeBase } }, { session: transaction });
      await checkoutViolations.assertNoUnverifiedViolations(session._id, transaction);
      if (paymentIntentId) {
        const result = await require('../models/PaymentIntent').updateOne({ _id: paymentIntentId, sessionId: session._id, amount: amountToPay, status: 'PAID' }, { $set: { status: 'SETTLED', settledAt: new Date() } }, { session: transaction });
        if (!result.modifiedCount) throw Object.assign(new Error('Checkout payment is not available for settlement'), { statusCode: 409 });
      } else if (violationQuote.total > 0 && !verifiedAttempt && paymentMethod !== 'wallet') {
        throw Object.assign(new Error('A verified checkout receipt is required'), { statusCode: 409 });
      }
      if (!violationQuote.items.length) return;
      await checkoutViolations.settleSessionViolations({ sessionId: session._id, quote: violationQuote, paymentMethod, paymentIntentId, checkoutAttemptId: verifiedAttempt?._id, confirmedBy: req.user?._id, walletOwnerId, session: transaction });
      if (session.type !== 'BOOKING' && parkingAmountToPay > 0) {
        await recordParkingRevenue({ session, amount: parkingAmountToPay, paymentMethod, paymentIntentId, createdBy: req.user?._id || null, mongoSession: transaction });
      }
    };

    // 2. Xử lý trả sớm Booking
    let sessionFinalizedAtomically = false;
    if (booking) {
      if (keepPaused === true || keepPaused === 'true') {
        isPausedSession = true;
        // Tạm dừng: Giữ ô đỗ, đổi trạng thái Booking sang PAUSED
        const pauseSession = await mongoose.startSession();
        try {
          pauseSession.startTransaction();
          await assertCredentialCurrent(req, pauseSession);

          if (parkingAmountToPay >= 1000 && paymentMethod === 'wallet') {
            await walletService.debitWallet(
              session.userId,
              parkingAmountToPay,
              `Settle paused kiosk checkout for booking ${booking._id}`,
              {
                refSource: 'parking',
                refSourceId: session._id,
                idempotencyKey: `booking:${booking._id}:session:${session._id}:kiosk-extra`,
                session: pauseSession,
              }
            );
          }

          const pausedBooking = await Booking.findOneAndUpdate(
            { _id: booking._id, status: 'ACTIVE' },
            {
              $set: { status: 'PAUSED' },
              ...(amountToPay > 0 &&
                (paymentMethod !== 'wallet' || amountToPay >= 1000)
                ? {
                  $push: {
                    paidOverageAdjustments: {
                      eventKey: `booking:${booking._id}:session:${session._id}:kiosk-extra`,
                      amount: parkingAmountToPay,
                      paymentMethod,
                      sessionId: session._id,
                      paidAt: now,
                    },
                  },
                }
                : {}),
            },
            { new: true, session: pauseSession }
          );
          if (!pausedBooking) {
            throw Object.assign(new Error('Booking is no longer active'), {
              statusCode: 409,
            });
          }

          const completedSession = await Session.findOneAndUpdate(
            Session.checkoutFilter(session._id),
            {
              status: 'completed',
              checkOutTime: now,
              totalPrice: refundBreakdown.actualParkingCharge,
              pricingBreakdown: pricing,
              paymentStatus: session.paymentStatus,
              ...(exitImage_url ? { exitImage_url } : {}),
              ...(exitCamera ? { exitCamera } : {}),
              ...(exitGate ? { exitGate } : {}),
            },
            { new: true, session: pauseSession }
          );
          if (!completedSession) {
            throw Object.assign(new Error('Parking session changed or has services in progress. Refresh before checking out.'), {
              statusCode: 409,
            });
          }

          await recordPassCommit(req, completedSession, pauseSession);
          await settleViolationPayment(pauseSession);
          if (verifiedAttempt) {
            const paid = await CheckoutAttempt.updateOne({
              _id: verifiedAttempt._id,
              sessionId: session._id,
              orderCode: verifiedAttempt.orderCode,
              amountDue: amountToPay,
              status: 'paid',
            }, { $set: { status: 'settled', settledAt: new Date() } }, { session: pauseSession });
            if (!paid.modifiedCount) throw Object.assign(new Error('Payment already settled'), { statusCode: 409 });
          }

          await pauseSession.commitTransaction();
          booking = pausedBooking;
          payoutStatus = amountToPay > 0
            ? amountToPay >= 1000
              ? 'debited'
              : 'suppressed'
            : 'not_required';
          suppressionReason =
            amountToPay > 0 && amountToPay < 1000
              ? 'below_wallet_transaction_minimum'
              : null;
          sessionFinalizedAtomically = true;
        } catch (error) {
          await pauseSession.abortTransaction();
          throw error;
        } finally {
          await pauseSession.endSession();
        }
        console.log(`Booking ${booking._id} set to PAUSED. Slot ${booking.parkingSlot} is retained.`);
      } else {
        const settled = await bookingRefundService.settleBookingEvent({
          app: req.app,
          bookingId: booking._id,
          eventKey: `booking:${booking._id}:early-checkout`,
          eventType: 'early_checkout',
          calculation: refundBreakdown,
          description: `Settle kiosk checkout for booking ${booking._id}`,
          walletNetAmount:
            paymentMethod === 'wallet'
              ? refundAmount - parkingAmountToPay
              : refundAmount,
          applyState: async ({ booking: currentBooking, session: mongoSession }) => {
            await assertCredentialCurrent(req, mongoSession);
            if (currentBooking.status !== 'ACTIVE') {
              throw Object.assign(new Error('Booking is no longer active'), {
                statusCode: 409,
              });
            }
            currentBooking.status = 'COMPLETED';
            if (paymentMethod !== 'wallet' && amountToPay > 0) {
              currentBooking.paidOverageAdjustments.push({
                eventKey: `booking:${currentBooking._id}:session:${session._id}:checkout-extra`,
                amount: parkingAmountToPay, paymentMethod, sessionId: session._id, paidAt: now,
              });
            }
            if (verifiedAttempt) {
              const paid = await CheckoutAttempt.updateOne({
                _id: verifiedAttempt._id,
                sessionId: session._id,
                orderCode: verifiedAttempt.orderCode,
                amountDue: amountToPay,
                status: 'paid',
              }, { $set: { status: 'settled', settledAt: new Date() } }, { session: mongoSession });
              if (!paid.modifiedCount) throw Object.assign(new Error('Payment already settled'), { statusCode: 409 });
            }
            const updatedSession = await Session.findOneAndUpdate(
              Session.checkoutFilter(session._id),
              {
                status: 'completed',
                checkOutTime: now,
                totalPrice: refundBreakdown.actualParkingCharge,
                settledPaidAmount: parkingAmountToPay,
                pricingBreakdown: pricing,
                paymentStatus: session.paymentStatus,
                ...(exitImage_url ? { exitImage_url } : {}),
                ...(exitCamera ? { exitCamera } : {}),
                ...(exitGate ? { exitGate } : {}),
              },
              { new: true, session: mongoSession }
            );
            if (!updatedSession) {
              throw Object.assign(new Error('Parking session changed or has services in progress. Refresh before checking out.'), {
                statusCode: 409,
              });
            }
            await recordPassCommit(req, updatedSession, mongoSession);
            await settleViolationPayment(mongoSession);
          },
        });
        booking = settled.booking;
        payoutStatus = settled.settlement.payoutStatus;
        suppressionReason = settled.settlement.suppressionReason;
        sessionFinalizedAtomically = true;
      }
    }

    // 3. Hoàn tất Session đỗ xe
    if (!sessionFinalizedAtomically) {
      let alreadyCompleted = false;
      let completedSession = null;
      const transaction = await mongoose.startSession();
      try {
        await transaction.withTransaction(async () => {
          await assertCredentialCurrent(req, transaction);
          const updated = await Session.findOneAndUpdate(
            Session.checkoutFilter(session._id),
            {
              $set: {
                status: 'completed',
                checkOutTime: now,
                totalPrice: refundBreakdown?.actualParkingCharge ?? pricing.finalTotal,
                settledPaidAmount: parkingAmountToPay,
                paymentStatus: session.paymentStatus,
                ...(walletOwnerId ? { userId: walletOwnerId } : {}),
                pricingBreakdown: pricing,
                ...(exitImage_url ? { exitImage_url } : {}),
                ...(exitCamera ? { exitCamera } : {}),
                ...(exitGate ? { exitGate } : {}),
              },
            },
            { new: true, session: transaction }
          );
          if (!updated) {
            const latest = await Session.findById(session._id).session(transaction);
            if (latest?.status === 'completed') {
              alreadyCompleted = true;
              return;
            }
            throw Object.assign(new Error('Session changed or has services in progress. Refresh before checking out.'), { statusCode: 409 });
          }
          if (!verifiedAttempt && await CheckoutAttempt.exists({
            sessionId: session._id,
            status: { $in: ['pending', 'paid'] },
          }).session(transaction)) {
            throw Object.assign(
              new Error('A bank payment is already in progress. Verify it before collecting payment again.'),
              { statusCode: 409 },
            );
          }
          await recordPassCommit(req, updated, transaction);
          await settleViolationPayment(transaction);
          if (parkingAmountToPay > 0 && paymentMethod === 'wallet') {
            await walletService.debitWallet(
              walletOwnerId,
              parkingAmountToPay,
              `Parking checkout ${session._id}`,
              {
                refSource: 'parking',
                refSourceId: session._id,
                idempotencyKey: `session:${session._id}:kiosk-extra`,
                session: transaction,
              }
            );
          }
          if (verifiedAttempt) {
            const settledAttempt = await CheckoutAttempt.updateOne(
              {
                _id: verifiedAttempt._id,
                sessionId: session._id,
                orderCode: verifiedAttempt.orderCode,
                amountDue: amountToPay,
                status: 'paid',
              },
              { $set: { status: 'settled', settledAt: new Date() } },
              { session: transaction }
            );
            if (!settledAttempt.modifiedCount) throw Object.assign(new Error('Payment already settled'), { statusCode: 409 });
          }
          completedSession = updated;
        });
      } finally {
        await transaction.endSession();
      }
      if (alreadyCompleted || !completedSession) {
        return res.status(200).json({
          success: true,
          replayed: true,
          message: 'Checkout đã được hoàn tất bởi request khác',
          data: { sessionId: session._id, status: 'completed' },
        });
      }
      session = completedSession;
    } else {
      session.status = 'completed';
      session.checkOutTime = now;
      session.totalPrice = refundBreakdown?.actualParkingCharge ?? pricing.finalTotal;
      session.settledPaidAmount = parkingAmountToPay;
      session.pricingBreakdown = pricing;
      if (exitImage_url) session.exitImage_url = exitImage_url;
      if (exitCamera) session.exitCamera = exitCamera;
      if (exitGate) session.exitGate = exitGate;
    }

    if (session.type !== 'BOOKING' && parkingAmountToPay > 0 && !violationQuote.items.length) {
      await recordParkingRevenue({
        session,
        amount: parkingAmountToPay,
        paymentMethod,
        paymentIntentId,
        createdBy: req.user?._id || null,
      });
    }

    // Gửi email checkout thành công
    if (session.userId && (mongoose.connection?.readyState === 1 || User.findById?.name !== 'findById')) {
      try {
        const user = await User.findById(session.userId);
        if (user && user.email) {
          const formattedCheckIn = new Date(session.checkInTime).toLocaleString('en-US', {
            timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short'
          });
          const formattedCheckOut = new Date(session.checkOutTime).toLocaleString('en-US', {
            timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short'
          });

          sendCheckoutEmail(user.email, {
            sessionId: session._id.toString().slice(-6).toUpperCase(),
            checkInTime: formattedCheckIn,
            checkOutTime: formattedCheckOut,
            duration: `${pricing.durationHours} giờ`,
            parkingSlot: session.parkingSlot || 'Assigned by Kiosk',
            licensePlate: session.licensePlate,
            vehicleType: session.vehicleType,
            totalPrice: session.totalPrice.toLocaleString('vi-VN') + ' VND'
          }).catch(err => console.error('Failed to send Checkout email:', err));
        }
      } catch (err) {
        console.error('Error fetching user for checkout email:', err);
      }

      // Gửi thông báo đẩy về App
      const uid = session.userId._id || session.userId;
      notifTriggers.notifyVehicleExit(
        req.app, uid, session.licensePlate, pricing.finalTotal
      ).catch(err => console.error('Failed to send exit notification:', err));

      if (paymentMethod === 'wallet') {
        notifTriggers.notifyPaymentSuccess(
          req.app, uid, pricing.finalTotal, session._id.toString()
        ).catch(err => console.error('Failed to send payment notification:', err));
      }
    }

    // Release assigned slot & any extra AI-tracked slots held by this vehicle (wrong slot / double-parking)
    try {
      const SlotMaintenanceLog = require('../models/SlotMaintenanceLog');
      const SlotAuditLog = require('../models/SlotAuditLog');
      const candidateFilter = {
        $or: [
          ...(session.parkingSlot && session.floorId
            ? [{ floorID: session.floorId, slotNumber: normalizeSlotCode(session.parkingSlot) }]
            : []),
          { 'aiObservation.sessionId': session._id },
          { 'aiObservation.occupied': true },
          { 'aiObservation.isViolation': true },
          { 'aiObservation.violationType': { $in: ['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE'] } },
        ],
      };

      const candidateSlots = await Slot.find(candidateFilter);
      const { mayReleaseSlot, checkoutAlertFilter } = require('../services/checkoutSlotIdentity');
      const matchingSlots = candidateSlots.filter(slot => mayReleaseSlot(slot, session));

      const matchingSlotIds = matchingSlots.map((s) => s._id);
      const activeMaintLogs = matchingSlotIds.length > 0
        ? await SlotMaintenanceLog.find({
          slotID: { $in: matchingSlotIds },
          $or: [{ endTime: { $gte: new Date() } }, { endTime: null }]
        }).select('slotID').lean()
        : [];
      const maintSet = new Set(activeMaintLogs.map((m) => String(m.slotID)));

      const keepPausedBooking = Boolean(booking && (keepPaused === true || keepPaused === 'true'));
      const keepForAdjacentBooking = Boolean(nextBookingHandoff?.sameSlot);
      const keepPrimarySlotBooked = keepPausedBooking || keepForAdjacentBooking;
      for (const sDoc of matchingSlots) {
        const isPrimaryAssignedSlot = Boolean(
          session.parkingSlot &&
          session.floorId &&
          String(sDoc.floorID) === String(session.floorId) &&
          sDoc.slotNumber === normalizeSlotCode(session.parkingSlot)
        );
        const isUnderMaint = sDoc.status === 'maintenance' || maintSet.has(String(sDoc._id));
        if (!isUnderMaint) {
          // Do not erase a newer camera observation arriving during checkout.
          await Slot.updateOne({ _id: sDoc._id, status: sDoc.status,
            'aiObservation.detectedPlate': sDoc.aiObservation?.detectedPlate ?? null,
            'aiObservation.sessionId': sDoc.aiObservation?.sessionId ?? null,
            'aiObservation.occupied': sDoc.aiObservation?.occupied ?? false,
            'aiObservation.lastScannedAt': sDoc.aiObservation?.lastScannedAt ?? null }, {
            $set: { status: keepPrimarySlotBooked && isPrimaryAssignedSlot ? 'booked' : 'available',
              'aiObservation.occupied': false, 'aiObservation.detectedPlate': null, 'aiObservation.sessionId': null,
              'aiObservation.isViolation': false, 'aiObservation.violationType': null, 'aiObservation.violationMessage': null,
              'aiObservation.expectedSlot': null, 'aiObservation.expectedPlate': null, 'aiObservation.evidenceSnapshot': null },
          });
        }
      }

      await SlotAuditLog.updateMany(
        checkoutAlertFilter(session),
        {
          status: 'RESOLVED',
          resolutionAction: 'CHECKOUT_RELEASED',
          resolutionNote: keepPausedBooking
            ? `Vehicle ${session.licensePlate} temporarily departed (Booking PAUSED), holding booked status for primary slot`
            : keepForAdjacentBooking
              ? `Vehicle ${session.licensePlate} completed the current booking; primary slot stays booked for adjacent booking ${nextBookingHandoff.bookingId}`
              : `Vehicle ${session.licensePlate} successfully checked out at exit gate, releasing alerts and slot`,
          resolvedAt: new Date(),
        }
      );

      const primarySlotDoc = matchingSlots.find(
        (s) =>
          session.parkingSlot &&
          session.floorId &&
          String(s.floorID) === String(session.floorId) &&
          s.slotNumber === normalizeSlotCode(session.parkingSlot)
      );
      if (primarySlotDoc) {
        await SlotAuditLog.create({
          slotId: primarySlotDoc._id,
          slotCode: primarySlotDoc.slotNumber,
          floorId: session.floorId,
          changeType: 'OCCUPANCY_CHANGED',
          detectedPlate: session.licensePlate,
          status: 'RESOLVED',
          resolutionAction: 'CHECKOUT_RELEASED',
          resolutionNote: keepPausedBooking
            ? `Vehicle ${session.licensePlate} temporarily departed (Booking PAUSED), slot ${primarySlotDoc.slotNumber} reserved`
            : keepForAdjacentBooking
              ? `Vehicle ${session.licensePlate} checked out; slot ${primarySlotDoc.slotNumber} reserved for adjacent booking ${nextBookingHandoff.bookingId}`
              : `Vehicle ${session.licensePlate} checked out at exit gate, slot released to available`,
          resolvedAt: new Date(),
          sessionId: session._id,
        });
      }
    } catch (err) {
      console.warn('Failed to release slot on checkout:', err.message);
    }

    if (paymentIntentId) {
      await markPaymentIntentSettled(paymentIntentId);
    }

    // Trigger IoT ESP32 Barrier Open on Exit (áp dụng cho cả Kiosk và khi Staff thu tiền mặt tại Gate)
    if (req.kioskDevice || hasVerifiedCheckoutChallenge || req.parkingQrCredential || isStaff) {
      triggerBarrierOpen(
        session.licensePlate,
        session.parkingSlot || 'N/A',
        exitGate || req.kioskDevice?.gate || 'EXIT_1',
        req.app
      );
    }

    require('../services/spendRewardService').queueSpendingSource(
      booking ? 'Booking' : 'Session', booking?._id || session._id, req.app);

    // Broadcast sự kiện Checkout hoàn tất (đặc biệt khi nhân viên thu tiền mặt tại Gate)
    // để Tablet Kiosk Out lập tức chuyển sang màn hình thành công
    const io = req.app.get('io');
    if (io) {
      io.emit('kiosk:checkout_completed', {
        sessionId: session._id,
        licensePlate: session.licensePlate,
        gate: String(exitGate || req.kioskDevice?.gate || 'EXIT_1').toUpperCase(),
        paymentMethod,
        amountToPay,
        timestamp: Date.now(),
      });
    }

    res.status(200).json({
      success: true,
      message: 'Checkout hoàn tất thành công, Barrier đã mở',
      data: {
        ...session.toObject(),
        bookingStatus: isPausedSession ? 'PAUSED' : (booking ? booking.status : null),
        isPaused: isPausedSession,
        nextBookingHandoff,
        amountToPay,
        parkingAmountToPay,
        violationAmount: violationQuote.total,
        violationCharges: violationQuote.items,
        refundAmount,
        refundBreakdown: refundBreakdown
          ? { ...refundBreakdown, payoutStatus, suppressionReason }
          : null,
        ...(paymentMethod === 'cash' && amountToPay > 0
          ? {
            cashReceivedAmount: (cashReceivedAmount !== undefined && cashReceivedAmount !== null && cashReceivedAmount !== '')
              ? Number(cashReceivedAmount)
              : amountToPay,
            changeAmount: ((cashReceivedAmount !== undefined && cashReceivedAmount !== null && cashReceivedAmount !== '')
              ? Number(cashReceivedAmount)
              : amountToPay) - Number(amountToPay),
            paymentMethod: 'cash',
            depositChangeToWallet: Boolean(changeDeposited),
            changeDepositedAmount: changeDepositedAmount || 0,
            changeHandedOver: changeDeposited ? 0 : Math.max(0, ((cashReceivedAmount !== undefined && cashReceivedAmount !== null && cashReceivedAmount !== '') ? Number(cashReceivedAmount) : amountToPay) - Number(amountToPay)),
          }
          : {}),
      }
    });

  } catch (error) {
    console.error('Error in kioskCheckout:', error);
    next(error);
  }
};

/**
 * Lấy lịch sử tất cả các Session (Staff/Admin)
 * GET /api/sessions
 */
exports.getAllSessions = async (req, res, next) => {
  try {
    // Mobile uses a paginated response; web summary/date requests retain the array contract.
    const dateScope = String(req.query.date || '').trim().toLowerCase();
    const paginated = ['page', 'limit', 'range', 'status', 'search']
      .some(key => req.query[key] !== undefined)
      || (dateScope && !['today', '7d', '30d'].includes(dateScope));
    if (paginated) {
      res.set('Cache-Control', 'no-store');
      return res.json(await require('../services/sessionListService').list(req.query));
    }
    const filter = {};
    const activeOnly = String(req.query.activeOnly || '').toLowerCase() === 'true';
    const isSummary = String(req.query.summary || '').toLowerCase() === 'true';
    const dateParam = String(req.query.date || '').trim().toLowerCase();

    if (activeOnly) {
      filter.status = 'active';
    } else if (['today', '7d', '30d'].includes(dateParam)) {
      // Compute date bounds in Vietnam timezone (UTC+7)
      const vnOffsetMs = 7 * 60 * 60 * 1000;
      const nowVn = new Date(Date.now() + vnOffsetMs);
      const daysBack = dateParam === 'today' ? 0 : dateParam === '7d' ? 6 : 29;
      const startOfDay = new Date(
        Date.UTC(nowVn.getUTCFullYear(), nowVn.getUTCMonth(), nowVn.getUTCDate() - daysBack, 0, 0, 0, 0) - vnOffsetMs
      );
      const endOfDay = new Date(
        Date.UTC(nowVn.getUTCFullYear(), nowVn.getUTCMonth(), nowVn.getUTCDate(), 23, 59, 59, 999) - vnOffsetMs
      );
      filter.$or = [
        { checkInTime: { $gte: startOfDay, $lte: endOfDay } },
        { checkOutTime: { $gte: startOfDay, $lte: endOfDay } },
        { status: 'active' },
      ];
    }

    let query = Session.find(filter).sort({ checkInTime: -1 });
    if (isSummary) {
      query = query.select('licensePlate parkingSlot floorId vehicleType checkInTime expectedDurationHours status phone');
    } else if (String(req.query.excludeImages || '').toLowerCase() === 'true') {
      query = query.select('-entryImage_url -exitImage_url');
    }
    const sessions = await query.lean();
    res.status(200).json({ success: true, data: sessions });
  } catch (error) {
    console.error('Error getting sessions:', error);
    next(error);
  }
};

exports.getSessionById = async (req, res, next) => {
  try {
    if (!require('mongoose').isObjectIdOrHexString(req.params.id))
      return res.status(400).json({ success: false, message: 'Invalid session ID.' });
    const session = await Session.findById(req.params.id).populate('floorId', 'name floorNumber').lean();
    if (!session) return res.status(404).json({ success: false, message: 'Parking session not found.' });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: session });
  } catch (error) { next(error); }
};

/**
 * Lấy lịch sử đỗ xe của cá nhân User
 * GET /api/sessions/my-history
 */
exports.getMyHistory = async (req, res, next) => {
  try {
    const Vehicle = require('../models/Vehicle');
    const Booking = require('../models/Booking');
    const myVehicles = await Vehicle.find({ owner: req.user._id, status: 'approved' }).distinct('licensePlate');
    const myBookings = await Booking.find({
      $or: [
        { userId: req.user._id },
        { licensePlate: { $in: myVehicles } },
      ],
    }).distinct('_id');
    const userDetail = await UserDetail.findOne({ userId: req.user._id });
    const orConditions = [
      { userId: req.user._id },
      { licensePlate: { $in: myVehicles }, userId: null, bookingId: null },
      { bookingId: { $in: myBookings } }
    ];

    const userPhone = userDetail?.phone || '';
    if (userPhone && String(userPhone).trim() !== '') {
      // Auto-claim any orphan/unclaimed session for this user phone
      await claimUserSessionsByPhone(req.user._id, userPhone);
      const phoneConditions = getPhoneSearchConditions(userPhone);
      if (phoneConditions.length) {
        orConditions.push(...phoneConditions);
      }
    }

    const sessions = await Session.find({
      $or: orConditions
    }).sort({ checkInTime: -1 });

    const serviceRequests = await require('../models/MembershipServiceRequest').find({
      sessionId: { $in: sessions.map((s) => s._id) }, requesterId: req.user._id,
      status: { $in: ['pending', 'in_progress'] },
    }).select('sessionId status').lean();
    res.status(200).json({
      success: true,
      data: sessions.map((s) => ({
        ...s.toObject(),
        canSelectServices: s.type === 'SUBSCRIPTION' && s.status === 'active' && String(s.userId) === String(req.user._id),
        serviceSummary: {
          pending: serviceRequests.filter((r) => String(r.sessionId) === String(s._id) && r.status === 'pending').length,
          inProgress: serviceRequests.filter((r) => String(r.sessionId) === String(s._id) && r.status === 'in_progress').length
        },
      })),
    });
  } catch (error) {
    console.error('Error getting my history:', error);
    next(error);
  }
};

/**
 * Trạng thái bãi đỗ xe trực tiếp (Active)
 * GET /api/sessions/active-status
 */
exports.getActiveParkingStatus = async (req, res, next) => {
  try {
    const activeSessions = await Session.find({ status: 'active', parkingSlot: { $ne: null } })
      .select('licensePlate parkingSlot floorId vehicleType checkInTime expectedDurationHours status phone userId entryImage_url')
      .populate('userId', 'fullName username email phone')
      .lean();

    const data = activeSessions.map(toPublicActiveSession);
    const staffData = ['staff', 'admin'].includes(req.user?.role)
      ? await enrichActiveSessionAccounts(data)
      : data;
    res.status(200).json({
      success: true,
      data: staffData,
    });
  } catch (error) {
    console.error('Error getting active parking status:', error);
    next(error);
  }
};

/**
 * Kiểm tra trạng thái thanh toán PayOS
 * GET /api/sessions/check-payos/:orderCode
 */
exports.checkPayosStatus = async (req, res, next) => {
  try {
    const { orderCode } = req.params;
    if (!orderCode) {
      return res.status(400).json({ success: false, message: 'Thiếu mã đơn hàng' });
    }

    if (req.query.checkoutAttemptId !== undefined) {
      if (!mongoose.Types.ObjectId.isValid(req.query.checkoutAttemptId)) {
        return res.status(400).json({ success: false, message: 'Thiếu mã checkoutAttemptId hợp lệ' });
      }
      const attempt = await CheckoutAttempt.findOne({ orderCode: Number(orderCode), _id: req.query.checkoutAttemptId });
      if (!attempt) return res.status(404).json({ success: false, isPaid: false });
      const payosInfo = await payos.paymentRequests.get(Number(orderCode));
      checkoutAttempts.verifyProviderPayment(attempt, payosInfo);
      await CheckoutAttempt.updateOne({ _id: attempt._id, status: 'pending' }, { $set: { status: 'paid' } });
      return res.status(200).json({
        success: true,
        isPaid: true,
        checkoutAttemptId: attempt._id,
      });
    }

    const PaymentIntent = require('../models/PaymentIntent');
    const intent = await PaymentIntent.findOne({
      purpose: 'KIOSK_CHECKOUT',
      provider: 'PAYOS',
      providerOrderCode: Number(orderCode),
    });
    if (!intent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy payment intent' });
    }

    const payosInfo = await payos.paymentRequests.get(Number(orderCode));
    if (payosInfo && payosInfo.status === 'PAID') {
      const paidIntent = await markPaymentIntentPaid({
        orderCode,
        amount: payosInfo.amount ?? intent.amount,
        reference: payosInfo.reference || null,
      });
      return res.status(200).json({
        success: true,
        isPaid: true,
        expired: false,
        expiresAt: intent.expiresAt,
        paymentIntentId: paidIntent?._id || intent._id,
        paymentStatus: paidIntent?.status || intent.status,
      });
    } else {
      if (payosInfo && ['CANCELLED', 'EXPIRED'].includes(payosInfo.status)) {
        await PaymentIntent.findOneAndUpdate(
          { _id: intent._id, status: { $in: ['CREATED', 'PENDING'] } },
          { $set: { status: payosInfo.status } }
        );
      }
      const expired = Boolean(
        intent.status === 'EXPIRED'
        || (intent.expiresAt && intent.expiresAt <= new Date())
      );
      if (expired) {
        await PaymentIntent.findOneAndUpdate(
          { _id: intent._id, status: { $in: ['CREATED', 'PENDING'] } },
          { $set: { status: 'EXPIRED' } }
        );
      }
      return res.status(200).json({
        success: true,
        isPaid: false,
        expired,
        expiresAt: intent.expiresAt,
      });
    }
  } catch (error) {
    console.error('Error checking PayOS status:', error);
    // Return false on error to avoid breaking the polling loop
    return res.status(200).json({ success: false, isPaid: false });
  }
};

exports.handleKioskPaymentWebhook = async (req, res) => {
  try {
    const webhookData = await payos.webhooks.verify(req.body);
    let settlementPending = false;
    if (webhookData.code === '00') {
      const paidIntent = await markPaymentIntentPaid({
        orderCode: webhookData.orderCode,
        amount: webhookData.amount,
        reference: webhookData.reference || null,
      });

      if (paidIntent?.sessionId) {
        const settlementResponse = {
          statusCode: 200,
          body: null,
          status(code) {
            this.statusCode = code;
            return this;
          },
          json(body) {
            this.body = body;
            return this;
          },
        };
        try {
          await new Promise((resolve, reject) => {
            Promise.resolve(exports.kioskCheckout(
              {
                body: {
                  sessionId: paidIntent.sessionId,
                  paymentMethod: 'qr',
                  paymentIntentId: paidIntent._id,
                  keepPaused: paidIntent.metadata?.keepPaused || false,
                  exitCamera: paidIntent.metadata?.exitCamera || null,
                  exitGate: paidIntent.metadata?.exitGate || null,
                },
                app: req.app,
                user: null,
                internalPaymentSettlement: true,
                get: req.get.bind(req),
              },
              settlementResponse,
              reject
            )).then(resolve).catch(reject);
          });
          if (settlementResponse.statusCode >= 400 || settlementResponse.body?.success === false) {
            settlementPending = true;
          }
        } catch (settlementError) {
          settlementPending = true;
          console.error('Kiosk payment auto-settlement pending:', settlementError.message);
        }
      }
    }
    return res.status(200).json({ success: true, message: 'OK', settlementPending });
  } catch (error) {
    console.error('Kiosk payment webhook error:', error.message);
    return res.status(400).json({ success: false, message: 'Invalid payment webhook' });
  }
};

/**
 * Staff/Admin reassigns a parking slot for an active session (e.g. resolve wrong-slot violation)
 * POST /api/sessions/:id/reassign-slot
 */
exports.reassignSlot = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { newSlotCode, floorId, reason } = req.body;

    if (!newSlotCode) {
      return res.status(400).json({ success: false, message: 'Vui lòng cung cấp mã ô đỗ mới (newSlotCode)' });
    }

    const session = await Session.findById(id);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phiên đỗ xe' });
    }

    if (session.status !== 'active') {
      return res.status(400).json({ success: false, message: 'Chỉ có thể đổi ô cho phiên đỗ đang hoạt động (active)' });
    }

    if (session.packageContext?.vehicleId
      && (normalizeSlotCode(newSlotCode) !== session.packageContext.slotCode
        || (floorId && String(floorId) !== String(session.packageContext.floorId)))) {
      return res.status(409).json({
        success: false,
        message: 'This purchased benefit applies only to the registered parking space. A space reassignment requires an approved entitlement change.',
      });
    }

    const oldSlot = session.parkingSlot;
    const oldFloorId = session.floorId;
    const targetNewSlot = String(newSlotCode).trim().toUpperCase();
    const targetFloorId = floorId || oldFloorId;
    if (!targetFloorId || !oldFloorId) {
      return res.status(400).json({ success: false, message: 'Source and destination floor IDs are required.' });
    }
    const newDoc = await Slot.findOne({ floorID: targetFloorId, slotNumber: targetNewSlot });
    if (!newDoc) return res.status(404).json({ success: false, message: 'Parking slot not found on this floor.' });
    session.parkingSlot = targetNewSlot;
    if (floorId) {
      session.floorId = floorId;
    }
    await session.save();

    try {
      const SlotAuditLog = require('../models/SlotAuditLog');
      if (oldSlot && (oldSlot.toUpperCase() !== targetNewSlot || String(oldFloorId) !== String(targetFloorId))) {
        const oldDoc = await Slot.findOne({ floorID: oldFloorId, slotNumber: oldSlot.toUpperCase() });
        if (oldDoc && oldDoc.status !== 'maintenance') {
          const isOldOcc = Boolean(oldDoc.aiObservation?.occupied);
          await Slot.updateOne(
            { _id: oldDoc._id },
            {
              $set: {
                status: isOldOcc ? 'occupied' : 'available',
                'aiObservation.isViolation': false,
                'aiObservation.violationType': null,
                'aiObservation.violationMessage': null,
                'aiObservation.expectedSlot': null,
                'aiObservation.expectedPlate': null,
                'aiObservation.sessionId': null,
                ...(isOldOcc ? {} : {
                  'aiObservation.occupied': false,
                  'aiObservation.detectedPlate': null,
                  'aiObservation.evidenceSnapshot': null,
                }),
              },
            }
          );
          await SlotAuditLog.updateMany(
            { slotId: oldDoc._id, status: 'PENDING' },
            {
              status: 'RESOLVED',
              resolutionAction: 'REASSIGN_SLOT',
              resolutionNote: `Staff reassigned slot from ${oldSlot} to ${targetNewSlot}`,
              resolvedAt: new Date(),
            }
          );
        }
      }

      if (newDoc && newDoc.status !== 'maintenance') {
        const isNewOcc = Boolean(newDoc.aiObservation?.occupied);
        await Slot.updateOne(
          { _id: newDoc._id },
          {
            $set: {
              status: 'occupied',
              'aiObservation.isViolation': false,
              'aiObservation.violationType': isNewOcc ? null : 'CHECKED_IN_PENDING_PARK',
              'aiObservation.violationMessage': null,
              'aiObservation.expectedSlot': targetNewSlot,
              'aiObservation.expectedPlate': session.licensePlate,
              'aiObservation.sessionId': session._id,
            },
          }
        );
        await SlotAuditLog.updateMany(
          { slotId: newDoc._id, status: 'PENDING' },
          {
            status: 'RESOLVED',
            resolutionAction: 'REASSIGN_SLOT',
            resolutionNote: `Staff approved slot reassignment to ${targetNewSlot}`,
            resolvedAt: new Date(),
          }
        );
      }
    } catch (syncErr) {
      console.warn('[reassignSlot] Slot sync warning:', syncErr.message);
    }

    console.log(`[reassignSlot] Session ${session.licensePlate} reassigned from ${oldSlot} to ${session.parkingSlot} by ${req.user?.username || 'Staff'}. Reason: ${reason || 'N/A'}`);

    return res.status(200).json({
      success: true,
      message: `Đã chuyển ô đỗ xe ${session.licensePlate} từ ${oldSlot || 'N/A'} sang ${session.parkingSlot} thành công`,
      data: session
    });
  } catch (error) {
    console.error('Error reassigning slot:', error);
    next(error);
  }
};

exports.getParkingCapacitySnapshot = getParkingCapacitySnapshot;
