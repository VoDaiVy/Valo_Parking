const id = (value) => String(value?._id || value || "");
const code = (value) =>
  String(value || "")
    .trim()
    .toUpperCase();
const plate = (value) => code(value).replace(/[^A-Z0-9]/g, "");
const key = (floor, slot) => `${id(floor)}:${code(slot)}`;
const TRANSIT = new Set(["CHECKED_IN_PENDING_PARK", "OVERDUE_TRANSIT"]);
const EXIT = new Set(["EXITING_TO_GATE", "OVERDUE_EXIT"]);
function project({
  floors,
  slots,
  sessions,
  holds,
  bookings,
  incidents,
  maintenance = [],
  now = new Date(),
}) {
  const windowEnd = +now + 60000;
  const byAssignment = new Map(
    sessions.map((session) => [
      key(session.floorId, session.parkingSlot),
      session,
    ]),
  );
  const byId = new Map(sessions.map((session) => [id(session), session]));
  const byPlate = new Map();
  sessions.forEach((session) => {
    const p = plate(session.licensePlate);
    byPlate.set(p, byPlate.has(p) ? null : session);
  });
  const observed = new Map();
  slots.forEach((slot) => {
    if (
      slot.aiObservation?.occupied &&
      plate(slot.aiObservation.detectedPlate)
    ) {
      const p = plate(slot.aiObservation.detectedPlate);
      observed.set(
        p,
        observed.has(p) ? null : key(slot.floorID, slot.slotNumber),
      );
    }
  });
  const activeHolds = holds.filter(
    (h) =>
      h.status === "active" &&
      +new Date(h.expiresAt) > +now &&
      +new Date(h.startTime) < windowEnd &&
      +new Date(h.endTime) > +now,
  );
  const activeBookings = bookings.filter(
    (b) =>
      ["PAID", "ACTIVE", "PAUSED"].includes(b.status) &&
      +new Date(b.scheduledStart) < windowEnd &&
      +new Date(b.scheduledEnd) > +now,
  );
  const maintenanceIds = new Set(maintenance.map((m) => id(m.slotID)));
  const projected = slots
    .filter((s) => !s.retired)
    .map((slot) => {
      const floorId = id(slot.floorID),
        slotCode = code(slot.slotNumber),
        slotKey = key(floorId, slotCode);
      const observation = slot.aiObservation || {};
      const assignment = byAssignment.get(slotKey);
      const expectedElsewhere =
        assignment &&
        observed.has(plate(assignment.licensePlate)) &&
        observed.get(plate(assignment.licensePlate)) !== slotKey;
      const session = observation.occupied
        ? byId.get(id(observation.sessionId)) ||
          byPlate.get(plate(observation.detectedPlate)) ||
          null
        : assignment || null;
      // Never attach the innocent owner of an occupied space to another plate.
      const actualSession =
        observation.occupied &&
        session &&
        plate(session.licensePlate) !== plate(observation.detectedPlate)
          ? null
          : session;
      const knownObservation = Boolean(observation.lastScannedAt);
      const physicallyOccupied = Boolean(
        observation.occupied ||
        (!knownObservation && slot.status === "occupied" && !expectedElsewhere),
      );
      const hold = activeHolds.find(
        (h) => key(h.floorId, h.slotCode) === slotKey,
      );
      const booking = activeBookings.find(
        (b) => key(b.floorId, b.parkingSlot) === slotKey,
      );
      const dedicated = Boolean(
        slot.reservedFor ||
        (slot.reservedByEntitlementId?.ownerId &&
          ["active", "transfer_locked"].includes(
            slot.reservedByEntitlementId.status,
          ) &&
          new Date(slot.reservedByEntitlementId.expireAt) > now),
      );
      const isMaintenance =
        slot.status === "maintenance" || maintenanceIds.has(id(slot));
      const operationalStatus = isMaintenance
        ? "maintenance"
        : physicallyOccupied
          ? "occupied"
          : assignment
            ? "reserved"
            : dedicated || booking
              ? "reserved"
              : hold
                ? "held"
                : slot.status === "booked"
                  ? "reserved"
                  : "available";
      let flow = observation.violationType || null;
      if (!physicallyOccupied && assignment && !EXIT.has(flow))
        flow = expectedElsewhere
          ? "MISPLACED_HELD"
          : flow || "CHECKED_IN_PENDING_PARK";
      const isViolation = Boolean(
        observation.isViolation &&
        ![
          "CHECKED_IN_PENDING_PARK",
          "EXITING_TO_GATE",
          "MISPLACED_HELD",
        ].includes(flow),
      );
      const incident = incidents.find(
        (i) =>
          id(i.floorId) === floorId &&
          code(i.actualSlot) === slotCode &&
          plate(i.normalizedPlate) === plate(observation.detectedPlate) &&
          (!i.sessionId ||
            !actualSession ||
            id(i.sessionId) === id(actualSession)),
      );
      const allowedActions = [];
      if (actualSession) allowedActions.push("session");
      if (assignment && !physicallyOccupied && TRANSIT.has(flow)) {
        allowedActions.push("confirm-parked");
        if (
          !assignment.bookingId &&
          !assignment.subscriptionId &&
          assignment.paymentStatus !== "paid"
        )
          allowedActions.push("cancel-hanging");
      }
      if (assignment && flow === "OVERDUE_EXIT") {
        allowedActions.push("still-parked");
        if (assignment.paymentStatus === "paid")
          allowedActions.push("force-checkout");
      }
      if (isViolation && incident) allowedActions.push("violation");
      if (hold && !hold.paymentOrderCode && !hold.paymentBookingId)
        allowedActions.push("release-hold");
      return {
        slotId: id(slot),
        floorId,
        slotCode,
        operationalStatus,
        availabilityReason:
          operationalStatus === "reserved"
            ? assignment
              ? "assigned"
              : dedicated
                ? "dedicated"
                : "booked"
            : operationalStatus,
        physicallyOccupied,
        session: actualSession,
        assignment: assignment
          ? {
              sessionId: id(assignment),
              expectedSlot: slotCode,
              licensePlate: assignment.licensePlate,
            }
          : null,
        observation: {
          occupied: physicallyOccupied,
          detectedPlate: observation.detectedPlate || null,
          expectedSlot: observation.expectedSlot || null,
          violationType: flow,
          isViolation,
          observedAt: observation.lastScannedAt || null,
          freshness: !knownObservation
            ? "unknown"
            : +now - new Date(observation.lastScannedAt) > 30000
              ? "stale"
              : "fresh",
        },
        hold: hold
          ? {
              holdId: id(hold),
              expiresAt: hold.expiresAt,
              bookingSource: hold.bookingSource || "WEB_BOOKING",
            }
          : null,
        booking: booking
          ? {
              bookingId: id(booking),
              scheduledStart: booking.scheduledStart,
              scheduledEnd: booking.scheduledEnd,
            }
          : null,
        incidentId: incident ? id(incident) : null,
        logId: incident ? id(incident.logId) : null,
        allowedActions,
      };
    });
  const summarize = (list) =>
    list.reduce(
      (summary, slot) => {
        summary.total++;
        summary[slot.operationalStatus]++;
        if (slot.physicallyOccupied) summary.physicalOccupied++;
        return summary;
      },
      {
        total: 0,
        available: 0,
        occupied: 0,
        reserved: 0,
        held: 0,
        maintenance: 0,
        physicalOccupied: 0,
      },
    );
  return {
    schemaVersion: 1,
    serverTime: now.toISOString(),
    generatedAt: now.toISOString(),
    floors: floors.map((f) => ({
      ...f,
      summary: summarize(projected.filter((s) => s.floorId === id(f))),
    })),
    summary: { ...summarize(projected), activeSessions: sessions.length },
    slots: projected,
    alerts: projected.filter(
      (s) =>
        s.observation.isViolation ||
        ["OVERDUE_TRANSIT", "OVERDUE_EXIT"].includes(
          s.observation.violationType,
        ),
    ),
  };
}
module.exports = { project };
