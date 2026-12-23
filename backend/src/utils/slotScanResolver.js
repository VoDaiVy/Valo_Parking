const { parkingId, requireFloorScope } = require('./parkingSlotIdentity');
const { normalizeLicensePlate } = require('./licensePlateUtils');
const { observationIdentity } = require('./violationObservationIdentity');

const LIVE_BOOKING_WINDOW_MS = 60 * 1000;
const EARLY_ARRIVAL_GRACE_MS = 15 * 60 * 1000;

/**
 * Normalize a parking slot code for map lookups.
 */
function normalizeSlotCode(raw) {
  return String(raw || '').trim().toUpperCase();
}

/**
 * Determine whether a booking currently owns/blocks its slot right now.
 * Mirrors getActiveMapBookings / live availability semantics.
 */
function isBookingLiveNow(booking, nowMs = Date.now()) {
  if (!booking) return false;
  const status = String(booking.status || '').toUpperCase();
  if (['CANCELLED', 'COMPLETED', 'EXPIRED', 'REJECTED', 'FAILED'].includes(status)) {
    return false;
  }
  const endMs = booking.scheduledEnd ? new Date(booking.scheduledEnd).getTime() : null;
  if (endMs !== null && Number.isFinite(endMs) && endMs <= nowMs) {
    return false;
  }
  if (['ACTIVE', 'PAUSED', 'CHECKED_IN'].includes(status)) {
    return true;
  }
  if (['PAID', 'CONFIRMED'].includes(status)) {
    const startMs = booking.scheduledStart ? new Date(booking.scheduledStart).getTime() : null;
    if (startMs === null || !Number.isFinite(startMs)) return true;
    const withinStartWindow = startMs <= nowMs + LIVE_BOOKING_WINDOW_MS;
    const notExpiredCheckInGrace = startMs >= nowMs - EARLY_ARRIVAL_GRACE_MS;
    return withinStartWindow && notExpiredCheckInGrace;
  }
  return false;
}

/**
 * Determine whether a BookingHold is currently active for the live slot window.
 */
function isHoldLiveNow(hold, nowMs = Date.now()) {
  if (!hold || String(hold.status || 'active').toLowerCase() !== 'active') return false;
  const expiresMs = hold.expiresAt ? new Date(hold.expiresAt).getTime() : null;
  if (expiresMs !== null && Number.isFinite(expiresMs) && expiresMs <= nowMs) {
    return false;
  }
  const startMs = hold.startTime ? new Date(hold.startTime).getTime() : null;
  const endMs = hold.endTime ? new Date(hold.endTime).getTime() : null;
  if (startMs !== null && Number.isFinite(startMs) && startMs > nowMs + LIVE_BOOKING_WINDOW_MS) {
    return false;
  }
  if (endMs !== null && Number.isFinite(endMs) && endMs <= nowMs) {
    return false;
  }
  return true;
}

function resolveVipOwnerMatch({ vipEntitlement, slotDoc, normDetected, allVehicles }) {
  if (!vipEntitlement || !normDetected) return false;
  const ownerIdStr = String(vipEntitlement.ownerId?._id || vipEntitlement.ownerId || slotDoc?.reservedFor || '');
  if (!ownerIdStr) return false;
  return (allVehicles || []).some(
    (v) =>
      String(v.owner || v.userId || '') === ownerIdStr &&
      v.licensePlate &&
      normalizeLicensePlate(v.licensePlate) === normDetected
  );
}

/**
 * Build a unified slotConflict descriptor if a physical vehicle collides with a
 * live Booking, active Hold, VIP entitlement, or overlapping Session on `slotCodeUpper`.
 */
function buildSlotReservationConflict({
  slotCodeUpper,
  normDetected,
  liveBookingBySlot,
  liveHoldBySlot,
  vipEntitlementBySlot,
  existingSlotMap,
  allVehicles,
  currentSessionId = null,
  sessionsBySlot,
}) {
  const slotDoc = existingSlotMap.get(slotCodeUpper);
  const liveBooking = liveBookingBySlot.get(slotCodeUpper);
  const liveHold = liveHoldBySlot.get(slotCodeUpper);
  const vipEnt = vipEntitlementBySlot.get(slotCodeUpper);
  const slotSessions = sessionsBySlot.get(slotCodeUpper) || [];

  const collidingOtherSession = slotSessions.find(
    (s) => (!currentSessionId || String(s._id) !== String(currentSessionId)) &&
      (!normDetected || normalizeLicensePlate(s.licensePlate) !== normDetected)
  );
  if (collidingOtherSession) {
    return {
      type: 'SESSION_OVERLAP',
      conflictingPlate: collidingOtherSession.licensePlate,
      sessionId: collidingOtherSession._id,
      message: `Slot ${slotCodeUpper} also has an active check-in session for ${collidingOtherSession.licensePlate}`,
    };
  }

  if (liveBooking) {
    const bookedNorm = normalizeLicensePlate(liveBooking.licensePlate);
    if (!normDetected || (bookedNorm && bookedNorm !== normDetected)) {
      return {
        type: 'BOOKED',
        bookingId: liveBooking._id,
        conflictingPlate: liveBooking.licensePlate,
        scheduledStart: liveBooking.scheduledStart || null,
        scheduledEnd: liveBooking.scheduledEnd || null,
        bookingStatus: liveBooking.status,
        message: `Slot ${slotCodeUpper} is BOOKED for ${liveBooking.licensePlate}`,
      };
    }
  }

  if (liveHold) {
    const holdNorm = normalizeLicensePlate(liveHold.licensePlate);
    if (!normDetected || !holdNorm || holdNorm !== normDetected) {
      return {
        type: 'HELD',
        holdId: liveHold._id,
        conflictingPlate: liveHold.licensePlate || null,
        bookingSource: liveHold.bookingSource || 'WEB_BOOKING',
        expiresAt: liveHold.expiresAt || null,
        message: `Slot ${slotCodeUpper} is temporarily HELD${liveHold.licensePlate ? ` for ${liveHold.licensePlate}` : ''}`,
      };
    }
  }

  if (vipEnt) {
    const isOwner = resolveVipOwnerMatch({ vipEntitlement: vipEnt, slotDoc, normDetected, allVehicles });
    if (!normDetected || !isOwner) {
      const ownerName = vipEnt.ownerId?.username || vipEnt.ownerId?.fullName || 'VIP member';
      return {
        type: 'VIP',
        ownerName,
        expireAt: vipEnt.expireAt || null,
        message: `Slot ${slotCodeUpper} is a reserved VIP slot (Assigned to ${ownerName})`,
      };
    }
  }

  return null;
}

/**
 * Resolve every slot's single authoritative status under two invariants:
 * 1. Physical vehicle present (`occupied = true`) -> 1 primary vehicle status (overrides underlying non-session DB states).
 * 2. Empty slot (`occupied = false`) -> resolves operational/DB state cleanly (MAINTENANCE > Session Transit/Exit > HELD > BOOKED > VIP_RESERVED > AVAILABLE).
 */
function resolveScannedSlotStatuses({
  floorId,
  normalizedScannedSlots = [],
  activeSessions = [],
  allVehicles = [],
  allBookings = [],
  activeHolds = [],
  activeVipEntitlements = [],
  existingSlots = [],
  maintenanceSlotSet = new Set(),
  physicallyDetectedSlotByPlate = new Map(),
  transitTimeoutMs = 3 * 60 * 1000,
  exitTimeoutMs = 3 * 60 * 1000,
  now = new Date(),
  pendingEarlyMoveWrites = [],
  SessionModel = null,
  SlotModel = null,
}) {
  const scopedFloorId = requireFloorScope(floorId);
  const onFloor = row => parkingId(row.floorId || row.floorID) === scopedFloorId;
  activeSessions = activeSessions.filter(onFloor);
  allBookings = allBookings.filter(onFloor);
  activeHolds = activeHolds.filter(onFloor);
  activeVipEntitlements = activeVipEntitlements.filter(onFloor);
  existingSlots = existingSlots.filter(onFloor);

  const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();

  const existingSlotMap = new Map(existingSlots.map((s) => [normalizeSlotCode(s.slotNumber), s]));
  const sessionBySlot = new Map();
  const sessionsBySlot = new Map();
  const sessionByPlate = new Map();
  const vipEntitlementBySlot = new Map();
  const liveBookingBySlot = new Map();
  const liveHoldBySlot = new Map();

  activeVipEntitlements.forEach((ent) => {
    const code = normalizeSlotCode(ent.slotCode);
    if (code) vipEntitlementBySlot.set(code, ent);
  });

  activeSessions.forEach((s) => {
    if (s.parkingSlot) {
      const raw = normalizeSlotCode(s.parkingSlot);
      const parts = raw.split(/[-–—\s]+/);
      const shortCode = parts[parts.length - 1];
      const keys = shortCode && shortCode !== raw ? [raw, shortCode] : [raw];
      keys.forEach((k) => {
        if (!sessionBySlot.has(k)) sessionBySlot.set(k, s);
        if (!sessionsBySlot.has(k)) sessionsBySlot.set(k, []);
        sessionsBySlot.get(k).push(s);
      });
    }
    if (s.licensePlate) {
      const norm = normalizeLicensePlate(s.licensePlate);
      if (norm) sessionByPlate.set(norm, s);
    }
  });

  allBookings.forEach((b) => {
    if (!isBookingLiveNow(b, nowMs)) return;
    const code = normalizeSlotCode(b.parkingSlot);
    if (code && !liveBookingBySlot.has(code)) {
      liveBookingBySlot.set(code, b);
    }
  });

  activeHolds.forEach((h) => {
    if (!isHoldLiveNow(h, nowMs)) return;
    const code = normalizeSlotCode(h.slotCode);
    if (code && !liveHoldBySlot.has(code)) {
      liveHoldBySlot.set(code, h);
    }
  });

  const enrichedSlots = normalizedScannedSlots.map((slot) => {
    const slotCodeUpper = normalizeSlotCode(slot.slotCode);
    const slotDoc = existingSlotMap.get(slotCodeUpper) || null;
    const isUnderMaintenance = Boolean(
      (slotDoc && maintenanceSlotSet.has(String(slotDoc._id))) ||
      slotDoc?.status === 'maintenance'
    );

    const expectedSession = sessionBySlot.get(slotCodeUpper) || null;
    const expectedPlate = expectedSession?.licensePlate || null;
    const liveBookingOnSlot = liveBookingBySlot.get(slotCodeUpper) || null;
    const liveHoldOnSlot = liveHoldBySlot.get(slotCodeUpper) || null;
    const vipEntitlement = vipEntitlementBySlot.get(slotCodeUpper) || null;

    let isViolation = false;
    let violationType = null;
    let expectedSlot = expectedSession?.parkingSlot || null;
    let matchedSession = expectedSession;
    let violationMessage = null;
    let slotConflict = null;
    let bookingInfo = null;
    let holdInfo = null;

    if (slot.occupied && slot.plate) {
      const normDetected = normalizeLicensePlate(slot.plate);
      const actualSession = sessionByPlate.get(normDetected) || null;

      // Prefer a live booking on this slot or plate, falling back to any matching booking on this plate
      const bookingsForPlate = allBookings.filter(
        (b) => b.licensePlate && normalizeLicensePlate(b.licensePlate) === normDetected
      );
      const actualBooking =
        bookingsForPlate.find((b) => normalizeSlotCode(b.parkingSlot) === slotCodeUpper && isBookingLiveNow(b, nowMs)) ||
        bookingsForPlate.find((b) => isBookingLiveNow(b, nowMs)) ||
        bookingsForPlate.find((b) => normalizeSlotCode(b.parkingSlot) === slotCodeUpper) ||
        bookingsForPlate[0] ||
        null;

      if (slot.occupiedByOverlap) {
        isViolation = true;
        violationType = 'DOUBLE_PARKING_VIOLATION';
        expectedSlot = slot.primarySlot || actualSession?.parkingSlot || null;
        matchedSession = actualSession || expectedSession || null;
        slotConflict = buildSlotReservationConflict({
          slotCodeUpper,
          normDetected,
          liveBookingBySlot,
          liveHoldBySlot,
          vipEntitlementBySlot,
          existingSlotMap,
          allVehicles,
          currentSessionId: matchedSession?._id,
          sessionsBySlot,
        });
        violationMessage = `Vehicle ${slot.plate} parked in ${slot.primarySlot || 'adjacent slot'} is encroaching into slot ${slot.slotCode}!`;
      } else if (actualSession) {
        matchedSession = actualSession;
        const assignedSlotUpper = normalizeSlotCode(actualSession.parkingSlot);
        const pendingTargetUpper = normalizeSlotCode(actualSession.earlyCheckIn?.pendingMoveToSlot);
        const pendingMoveAtMs = actualSession.earlyCheckIn?.pendingMoveAt
          ? new Date(actualSession.earlyCheckIn.pendingMoveAt).getTime()
          : 0;

        if (
          pendingTargetUpper &&
          pendingTargetUpper === slotCodeUpper &&
          (!pendingMoveAtMs || nowMs >= pendingMoveAtMs - 5 * 60 * 1000)
        ) {
          const oldTempSlot = actualSession.parkingSlot;
          const oldTempFloorId = actualSession.floorId;
          if (SessionModel) {
            pendingEarlyMoveWrites.push(
              SessionModel.updateOne(
                { _id: actualSession._id },
                {
                  $set: {
                    parkingSlot: slotCodeUpper,
                    floorId: actualSession.earlyCheckIn?.pendingMoveToFloorId || actualSession.floorId,
                    'earlyCheckIn.pendingMoveToSlot': null,
                    'earlyCheckIn.pendingMoveToFloorId': null,
                  },
                }
              )
            );
          }
          if (SlotModel && oldTempSlot && oldTempFloorId) {
            pendingEarlyMoveWrites.push(
              SlotModel.updateOne(
                { floorID: oldTempFloorId, slotNumber: normalizeSlotCode(oldTempSlot) },
                {
                  $set: {
                    status: 'available',
                    'aiObservation.occupied': false,
                    'aiObservation.sessionId': null,
                    'aiObservation.violationType': null,
                    'aiObservation.expectedSlot': null,
                    'aiObservation.expectedPlate': null,
                  },
                }
              )
            );
          }
          actualSession.parkingSlot = slotCodeUpper;
          isViolation = false;
          violationType = null;
          expectedSlot = slotCodeUpper;
          violationMessage = null;
        } else if (assignedSlotUpper && assignedSlotUpper !== slotCodeUpper) {
          isViolation = true;
          violationType = 'WRONG_SLOT_VIOLATION';
          expectedSlot = actualSession.parkingSlot;
          slotConflict = buildSlotReservationConflict({
            slotCodeUpper,
            normDetected,
            liveBookingBySlot,
            liveHoldBySlot,
            vipEntitlementBySlot,
            existingSlotMap,
            allVehicles,
            currentSessionId: actualSession._id,
            sessionsBySlot,
          });
          if (slotConflict?.type === 'BOOKED') {
            violationMessage = `Vehicle ${slot.plate} (assigned to ${actualSession.parkingSlot}) is parked in wrong slot ${slot.slotCode}, which is BOOKED for ${slotConflict.conflictingPlate}!`;
          } else if (slotConflict?.type === 'HELD') {
            violationMessage = `Vehicle ${slot.plate} (assigned to ${actualSession.parkingSlot}) is parked in wrong slot ${slot.slotCode}, which is currently HELD${slotConflict.conflictingPlate ? ` for ${slotConflict.conflictingPlate}` : ''}!`;
          } else if (slotConflict?.type === 'VIP') {
            violationMessage = `Vehicle ${slot.plate} (assigned to ${actualSession.parkingSlot}) is parked in wrong slot ${slot.slotCode}, which is a reserved VIP slot (${slotConflict.ownerName})!`;
          } else {
            violationMessage = `Vehicle ${slot.plate} is assigned to slot ${actualSession.parkingSlot}, but parked in wrong slot ${slot.slotCode}!`;
          }
        } else {
          // Assigned slot matches physical slot — verify no live Booking / Session collision exists on this same slot
          slotConflict = buildSlotReservationConflict({
            slotCodeUpper,
            normDetected,
            liveBookingBySlot,
            liveHoldBySlot,
            vipEntitlementBySlot,
            existingSlotMap,
            allVehicles,
            currentSessionId: actualSession._id,
            sessionsBySlot,
          });
          if (slotConflict && ['BOOKED', 'SESSION_OVERLAP'].includes(slotConflict.type)) {
            isViolation = true;
            violationType = 'BOOKING_SLOT_CONFLICT';
            expectedSlot = slotCodeUpper;
            violationMessage = slotConflict.type === 'SESSION_OVERLAP'
              ? `Slot collision at ${slot.slotCode}: ${slot.plate} is parked here while ${slotConflict.conflictingPlate} also has an active check-in session for ${slot.slotCode}!`
              : `Booking conflict at ${slot.slotCode}: ${slot.plate} is occupying ${slot.slotCode}, blocking live booking for ${slotConflict.conflictingPlate}!`;
          } else {
            isViolation = false;
            violationType = null;
            expectedSlot = slotCodeUpper;
            violationMessage = null;
          }
        }
      } else if (actualBooking) {
        const bookedSlotUpper = normalizeSlotCode(actualBooking.parkingSlot);
        const bookingLive = isBookingLiveNow(actualBooking, nowMs);
        bookingInfo = {
          bookingId: actualBooking._id,
          licensePlate: actualBooking.licensePlate,
          scheduledStart: actualBooking.scheduledStart,
          scheduledEnd: actualBooking.scheduledEnd,
          status: actualBooking.status,
        };

        if (bookedSlotUpper && bookedSlotUpper !== slotCodeUpper) {
          isViolation = true;
          violationType = 'WRONG_SLOT_VIOLATION';
          expectedSlot = actualBooking.parkingSlot;
          slotConflict = buildSlotReservationConflict({
            slotCodeUpper,
            normDetected,
            liveBookingBySlot,
            liveHoldBySlot,
            vipEntitlementBySlot,
            existingSlotMap,
            allVehicles,
            sessionsBySlot,
          });
          violationMessage = slotConflict?.type === 'BOOKED'
            ? `Vehicle ${slot.plate} reserved slot ${actualBooking.parkingSlot}, but parked in wrong slot ${slot.slotCode} (BOOKED for ${slotConflict.conflictingPlate})!`
            : `Vehicle ${slot.plate} reserved slot ${actualBooking.parkingSlot}, but parked in wrong slot ${slot.slotCode}!`;
        } else if (bookedSlotUpper === slotCodeUpper) {
          // Reserved vehicle parked in its booked slot without an active gate/kiosk Session check-in
          expectedSlot = actualBooking.parkingSlot;
          isViolation = true;
          violationType = 'UNAUTHORIZED_PARKING';
          if (bookingLive) {
            slotConflict = {
              type: 'BOOKED_NOT_CHECKED_IN',
              bookingId: actualBooking._id,
              conflictingPlate: actualBooking.licensePlate,
              scheduledStart: actualBooking.scheduledStart || null,
              scheduledEnd: actualBooking.scheduledEnd || null,
              message: `Reserved vehicle ${slot.plate} has not checked in at gate/kiosk yet`,
            };
            violationMessage = `Reserved vehicle ${slot.plate} is parked in its booked slot ${slot.slotCode}, but has not checked in at gate/kiosk yet!`;
          } else {
            const startStr = actualBooking.scheduledStart
              ? new Date(actualBooking.scheduledStart).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
              : '';
            slotConflict = {
              type: 'BOOKED_OUT_OF_WINDOW',
              bookingId: actualBooking._id,
              conflictingPlate: actualBooking.licensePlate,
              scheduledStart: actualBooking.scheduledStart || null,
              scheduledEnd: actualBooking.scheduledEnd || null,
              message: `Reservation for ${slot.plate} is outside active check-in window`,
            };
            violationMessage = `Vehicle ${slot.plate} parked in slot ${slot.slotCode} outside its booking window${startStr ? ` (starts at ${startStr})` : ''} without gate check-in!`;
          }
        }
      } else if (vipEntitlement) {
        const isOwnerVehicle = resolveVipOwnerMatch({
          vipEntitlement,
          slotDoc,
          normDetected,
          allVehicles,
        });
        const ownerName = vipEntitlement.ownerId?.username || vipEntitlement.ownerId?.fullName || 'VIP member';
        if (isOwnerVehicle) {
          isViolation = false;
          violationType = null;
          violationMessage = null;
        } else {
          isViolation = true;
          violationType = 'UNAUTHORIZED_PARKING';
          slotConflict = {
            type: 'VIP',
            ownerName,
            expireAt: vipEntitlement.expireAt || null,
            message: `Slot ${slot.slotCode} is a reserved VIP slot (Assigned to ${ownerName})`,
          };
          violationMessage = `Vehicle ${slot.plate} is not authorized and is occupying reserved VIP slot ${slot.slotCode} (Assigned to ${ownerName})!`;
        }
      } else {
        // Unregistered vehicle without session or booking
        isViolation = true;
        violationType = 'UNAUTHORIZED_PARKING';
        slotConflict = buildSlotReservationConflict({
          slotCodeUpper,
          normDetected,
          liveBookingBySlot,
          liveHoldBySlot,
          vipEntitlementBySlot,
          existingSlotMap,
          allVehicles,
          sessionsBySlot,
        });

        if (slotConflict?.type === 'BOOKED') {
          violationMessage = `Unauthorized vehicle ${slot.plate} is occupying slot ${slot.slotCode}, which is BOOKED for ${slotConflict.conflictingPlate}!`;
        } else if (slotConflict?.type === 'HELD') {
          violationMessage = `Unauthorized vehicle ${slot.plate} is occupying slot ${slot.slotCode}, which is currently HELD${slotConflict.conflictingPlate ? ` for ${slotConflict.conflictingPlate}` : ''}!`;
        } else if (slotConflict?.type === 'VIP') {
          violationMessage = `Vehicle ${slot.plate} is not authorized and is occupying reserved VIP slot ${slot.slotCode} (Assigned to ${slotConflict.ownerName})!`;
        } else {
          violationMessage = `Vehicle ${slot.plate} parked at slot ${slot.slotCode} without an active gate check-in session!`;
        }
      }

      if (expectedPlate && !slot.occupiedByOverlap && (actualSession || actualBooking)) {
        const normExpected = normalizeLicensePlate(expectedPlate);
        if (normDetected !== normExpected) {
          isViolation = true;
          violationType = 'WRONG_SLOT_VIOLATION';
          const identity = observationIdentity(slot.plate, actualSession, actualBooking);
          expectedSlot = identity.expectedSlot;
          matchedSession = identity.session;
          violationMessage = `Slot ${slot.slotCode} is registered for ${expectedPlate}, but vehicle ${slot.plate} was detected!`;
        }
      }
    } else if (slot.occupied && !slot.plate) {
      const prevObs = existingSlotMap.get(slotCodeUpper)?.aiObservation || {};
      const normExpectedPlate = expectedSession?.licensePlate
        ? normalizeLicensePlate(expectedSession.licensePlate)
        : '';
      const normPrevPlate = prevObs.detectedPlate
        ? normalizeLicensePlate(prevObs.detectedPlate)
        : '';
      const spottedElsewhereSlot = normExpectedPlate
        ? physicallyDetectedSlotByPlate.get(normExpectedPlate)
        : null;
      const expectedSpottedElsewhere = Boolean(
        spottedElsewhereSlot && normalizeSlotCode(spottedElsewhereSlot) !== slotCodeUpper
      );
      const previouslyConfirmedSameCar = Boolean(
        expectedSession &&
        !expectedSpottedElsewhere &&
        prevObs.occupied &&
        !prevObs.isViolation &&
        normExpectedPlate &&
        normPrevPlate === normExpectedPlate
      );

      if (previouslyConfirmedSameCar) {
        matchedSession = expectedSession;
        isViolation = false;
        slot.plate = expectedSession.licensePlate;
      } else {
        matchedSession = null;
        expectedSlot = null;
        isViolation = true;
        violationType = 'UNAUTHORIZED_PARKING';
        slotConflict = buildSlotReservationConflict({
          slotCodeUpper,
          normDetected: '',
          liveBookingBySlot,
          liveHoldBySlot,
          vipEntitlementBySlot,
          existingSlotMap,
          allVehicles,
          sessionsBySlot,
        });
        if (expectedSpottedElsewhere) {
          violationMessage = `Unidentified vehicle parked at slot ${slot.slotCode} (plate unreadable) — assigned vehicle ${expectedSession.licensePlate} is currently parked at ${spottedElsewhereSlot}!`;
        } else if (slotConflict?.type === 'BOOKED') {
          violationMessage = `Unidentified vehicle (plate unreadable) is occupying slot ${slot.slotCode}, which is BOOKED for ${slotConflict.conflictingPlate}!`;
        } else if (slotConflict?.type === 'HELD') {
          violationMessage = `Unidentified vehicle (plate unreadable) is occupying slot ${slot.slotCode}, which is currently HELD!`;
        } else if (slotConflict?.type === 'VIP') {
          violationMessage = `Unidentified vehicle (plate unreadable) is occupying reserved VIP slot ${slot.slotCode} (Assigned to ${slotConflict.ownerName})!`;
        } else {
          violationMessage = `Unidentified vehicle detected at slot ${slot.slotCode} (license plate unreadable) — please re-scan or verify plate!`;
        }
      }
    } else if (!slot.occupied) {
      // Empty slot priority for camera surveillance: Session Transit/Exit > HELD > BOOKED > AVAILABLE
      // (VIP & Maintenance remain on the 3D live map only so the camera feed stays uncluttered)
      if (expectedSession) {
        const normExpectedPlate = expectedSession.licensePlate
          ? normalizeLicensePlate(expectedSession.licensePlate)
          : '';
        const spottedElsewhereSlot = normExpectedPlate
          ? physicallyDetectedSlotByPlate.get(normExpectedPlate)
          : null;
        const spottedElsewhere = Boolean(
          spottedElsewhereSlot && normalizeSlotCode(spottedElsewhereSlot) !== slotCodeUpper
        );
        const previous = existingSlotMap.get(slotCodeUpper)?.aiObservation || {};
        const previousPlate = previous.detectedPlate
          ? normalizeLicensePlate(previous.detectedPlate)
          : '';
        const sameSession = !previous.sessionId || String(previous.sessionId) === String(expectedSession._id);
        const wasPreviouslyParked = Boolean(
          (previous.occupied || ['EXITING_TO_GATE', 'OVERDUE_EXIT'].includes(previous.violationType)) &&
          sameSession && (!previousPlate || previousPlate === normExpectedPlate)
        );
        expectedSlot = expectedSession.parkingSlot;
        matchedSession = expectedSession;

        if (spottedElsewhere) {
          isViolation = false;
          violationType = 'MISPLACED_HELD';
          violationMessage = `Reserved for ${expectedSession.licensePlate} (currently parked at slot ${spottedElsewhereSlot}).`;
        } else if (wasPreviouslyParked) {
          const exitRef = previous.exitingSince ? new Date(previous.exitingSince).getTime() : nowMs;
          const isOverdueExit = (nowMs - exitRef) > exitTimeoutMs;
          if (isOverdueExit) {
            isViolation = true;
            violationType = 'OVERDUE_EXIT';
            const leftStr = new Date(exitRef).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
            violationMessage = `Vehicle ${expectedSession.licensePlate} left slot ${slot.slotCode} at ${leftStr} and has not checked out at exit gate!`;
          } else {
            isViolation = false;
            violationType = 'EXITING_TO_GATE';
            violationMessage = `Vehicle ${expectedSession.licensePlate} left slot ${slot.slotCode} and is exiting toward checkout gate.`;
          }
        } else {
          const checkInMs = expectedSession.checkInTime ? new Date(expectedSession.checkInTime).getTime() : nowMs;
          const isOverdueTransit = (nowMs - checkInMs) > transitTimeoutMs;
          const checkInTimeStr = expectedSession.checkInTime
            ? new Date(expectedSession.checkInTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
            : '';
          if (isOverdueTransit) {
            isViolation = true;
            violationType = 'OVERDUE_TRANSIT';
            violationMessage = `Vehicle ${expectedSession.licensePlate} checked in${checkInTimeStr ? ` at ${checkInTimeStr}` : ''} and has not arrived at slot ${slot.slotCode}!`;
          } else {
            isViolation = false;
            violationType = 'CHECKED_IN_PENDING_PARK';
            violationMessage = `Vehicle ${expectedSession.licensePlate} checked in at gate${checkInTimeStr ? ` at ${checkInTimeStr}` : ''}; currently in transit to slot ${slot.slotCode}.`;
          }
        }

        // Check if this empty assigned slot ALSO collides with another live booking / session
        slotConflict = buildSlotReservationConflict({
          slotCodeUpper,
          normDetected: normExpectedPlate,
          liveBookingBySlot,
          liveHoldBySlot,
          vipEntitlementBySlot,
          existingSlotMap,
          allVehicles,
          currentSessionId: expectedSession._id,
          sessionsBySlot,
        });
      } else if (liveHoldOnSlot) {
        expectedSlot = slot.slotCode;
        holdInfo = {
          holdId: liveHoldOnSlot._id,
          licensePlate: liveHoldOnSlot.licensePlate || null,
          bookingSource: liveHoldOnSlot.bookingSource || 'WEB_BOOKING',
          startTime: liveHoldOnSlot.startTime || null,
          endTime: liveHoldOnSlot.endTime || null,
          expiresAt: liveHoldOnSlot.expiresAt || null,
        };
      } else if (liveBookingOnSlot || (slotDoc?.status === 'booked' && !isUnderMaintenance)) {
        expectedSlot = slot.slotCode;
        if (liveBookingOnSlot) {
          bookingInfo = {
            bookingId: liveBookingOnSlot._id,
            licensePlate: liveBookingOnSlot.licensePlate,
            scheduledStart: liveBookingOnSlot.scheduledStart || null,
            scheduledEnd: liveBookingOnSlot.scheduledEnd || null,
            status: liveBookingOnSlot.status,
          };
        }
      }
    }

    const isTransitStatus = ['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE', 'MISPLACED_HELD'].includes(violationType);
    let status;
    if (isViolation) {
      status = violationType || 'WRONG_SLOT_VIOLATION';
    } else if (isTransitStatus) {
      status = violationType;
    } else if (slot.occupied) {
      status = 'OCCUPIED_VALID';
    } else if (holdInfo) {
      status = 'HELD';
    } else if (bookingInfo || (slotDoc?.status === 'booked' && !expectedSession && !isUnderMaintenance)) {
      status = 'BOOKED';
    } else {
      status = 'AVAILABLE';
    }

    const resolvedExpectedPlate =
      violationType === 'UNAUTHORIZED_PARKING'
        ? (slotConflict?.conflictingPlate || null)
        : (expectedSession?.licensePlate || bookingInfo?.licensePlate || holdInfo?.licensePlate || null);

    return {
      ...slot,
      floorId: scopedFloorId,
      status,
      isViolation,
      violationType,
      violationMessage,
      expectedSlot,
      expectedPlate: resolvedExpectedPlate,
      session: matchedSession || null,
      slotConflict,
      bookingInfo,
      holdInfo,
    };
  });

  return enrichedSlots;
}

module.exports = {
  normalizeSlotCode,
  isBookingLiveNow,
  isHoldLiveNow,
  buildSlotReservationConflict,
  resolveScannedSlotStatuses,
};
