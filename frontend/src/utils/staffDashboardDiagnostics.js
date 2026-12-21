const objectId = (value) => String(value?._id || value || '');
const isActive = (session) => String(session?.status || '').toLowerCase() === 'active';
const sameCalendarDay = (value, now) => {
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) &&
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
};

const slotElements = (floor) => (floor?.layoutData?.elements || [])
  .filter((element) => element?.type?.startsWith('slot'))
  .map((element) => ({
    id: element.id,
    name: element.name || '',
    type: element.type,
  }))
  .sort((firstSlot, secondSlot) => {
    const firstLabel = firstSlot.name || firstSlot.id;
    const secondLabel = secondSlot.name || secondSlot.id;

    return firstLabel.localeCompare(secondLabel, undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });

const bookingTimestamp = (booking) => {
  const timestamp = new Date(
    booking?.createdAt || booking?.scheduledStart || booking?.updatedAt
  ).getTime();

  return Number.isNaN(timestamp) ? 0 : timestamp;
};

const getSyncStatus = (sourceEntries) => {
  const unavailableSources = sourceEntries
    .filter(([, isAvailable]) => !isAvailable)
    .map(([name]) => name);
  const lastSource = unavailableSources.pop();
  const sourceLabel = unavailableSources.length > 0
    ? `${unavailableSources.join(', ')} and ${lastSource}`
    : lastSource;

  return {
    isAvailable: !sourceLabel,
    error: sourceLabel
      ? `${sourceLabel.charAt(0).toUpperCase()}${sourceLabel.slice(1)} data unavailable.`
      : '',
  };
};

export const getStaffDashboardOperationalStatus = ({
  floors = false,
  bookings = false,
  sessions = false,
  slotsOk = false,
} = {}) => {
  return {
    ...getSyncStatus([
      ['Floor', floors],
      ['booking', bookings],
      ['session', sessions],
      ['slots', slotsOk],
    ]),
    sources: { floors, bookings, sessions, slotsOk },
  };
};

export const getStaffDashboardSyncStatus = ({
  floors = false,
  bookings = false,
  sessions = false,
  slotsOk = false,
} = {}) => ({
  ...getSyncStatus([
    ['Floor', floors],
    ['booking', bookings],
    ['session', sessions],
    ['slots', slotsOk],
  ]),
  sources: { floors, bookings, sessions, slotsOk },
});

export const getStaffDashboardViewAvailability = ({
  floors = false,
  bookings = false,
  sessions = false,
  slotsOk = false,
} = {}) => {
  const managedSlots = floors && slotsOk;
  const vehiclesInside = sessions;
  const cancellations = bookings;

  return {
    liveGrid: managedSlots && vehiclesInside && cancellations,
    activityStream: bookings,
    managedSlots,
    vehiclesInside,
    occupancy: managedSlots && vehiclesInside,
    cancellations,
  };
};

export const buildStaffDashboardMetrics = ({
  floors = [],
  dbSlots = [],
  sessions = [],
  bookings = [],
  summary = null,
  now = new Date(),
}) => {
  const activeFloor = floors[0] || null;
  const activeFloorSlots = slotElements(activeFloor);
  const totalSlots = floors.reduce(
    (count, floor) => count + slotElements(floor).length,
    0
  );
  const activeFloorId = objectId(activeFloor?._id);
  const activeFloorSlotNames = new Set(
    activeFloorSlots.map((slot) => String(slot.name || slot.id))
  );
  const activeSessions = sessions.filter(isActive);
  const occupiedActiveFloorSlotNames = new Set(
    activeSessions
      .filter((session) => objectId(session?.floorId) === activeFloorId)
      .map((session) => String(session?.parkingSlot || ''))
      .filter((slotName) => activeFloorSlotNames.has(slotName))
  );
  const maintenanceSlots = dbSlots.filter((slot) =>
    objectId(slot?.floorID) === activeFloorId &&
    String(slot?.status || '').toLowerCase() === 'maintenance'
  );
  const aiAlertSlots = dbSlots.filter((slot) =>
    objectId(slot?.floorID) === activeFloorId &&
    Boolean(slot?.aiObservation?.isViolation)
  );
  const overdueSessions = activeSessions.filter((session) => {
    if (objectId(session?.floorId) !== activeFloorId) return false;

    const checkInTime = new Date(session?.checkInTime);
    const expectedDurationHours = Number(session?.expectedDurationHours);
    const hasCompleteTiming = session?.checkInTime &&
      session?.expectedDurationHours !== undefined &&
      session?.expectedDurationHours !== null &&
      !Number.isNaN(checkInTime.getTime()) &&
      Number.isFinite(expectedDurationHours);

    return hasCompleteTiming &&
      checkInTime.getTime() + (expectedDurationHours * 60 * 60 * 1000) < now.getTime();
  });
  const cancellationsToday = summary && typeof summary.cancellationsToday === 'number'
    ? summary.cancellationsToday
    : bookings.filter((booking) =>
        String(booking?.status || '').toUpperCase() === 'CANCELLED' &&
        sameCalendarDay(booking?.updatedAt || booking?.createdAt, now)
      ).length;
  const todayBookingsCount = summary && typeof summary.todayBookingsCount === 'number'
    ? summary.todayBookingsCount
    : bookings.length;
  const aiAlertsCount = summary && typeof summary.aiAlertsCount === 'number'
    ? summary.aiAlertsCount
    : aiAlertSlots.length;
  const maintenanceCount = summary && typeof summary.maintenanceCount === 'number'
    ? summary.maintenanceCount
    : maintenanceSlots.length;
  const activeAlertsTotal = aiAlertsCount + maintenanceCount;
  const recentBookings = [...bookings]
    .sort((firstBooking, secondBooking) =>
      bookingTimestamp(secondBooking) - bookingTimestamp(firstBooking)
    )
    .slice(0, 5);
  const occupancyRate = activeFloorSlots.length > 0
    ? Math.round((occupiedActiveFloorSlotNames.size / activeFloorSlots.length) * 100)
    : 0;

  return {
    totalSlots,
    activeFloor,
    activeFloorSlots,
    vehiclesInside: activeSessions.length,
    todayBookingsCount,
    cancellationsToday,
    aiAlertsCount,
    maintenanceCount,
    activeAlertsTotal,
    recentBookings,
    occupancyRate,
    maintenanceSlots,
    aiAlertSlots,
    overdueSessions,
  };
};

export const buildStaffLotDiagnostics = ({
  metrics = {},
  availability = { isAvailable: true, error: '' },
  t,
} = {}) => {
  if (!availability.isAvailable) {
    return [{
      key: 'unavailable',
      level: 'error',
      text: t ? t('staffLotDiagnostics.unavailable', { error: availability.error }) : `Operational diagnostics unavailable. ${availability.error}`,
      time: t ? t('staffLotDiagnostics.syncFailed') : 'Data synchronization failed',
    }];
  }

  const {
    activeFloor = null,
    activeFloorSlots = [],
    occupancyRate = 0,
    maintenanceSlots = [],
    overdueSessions = [],
    cancellationsToday = 0,
  } = metrics;
  const diagnostics = [];

  if (overdueSessions.length > 0) {
    diagnostics.push({
      key: 'overdue',
      level: 'error',
      text: `${overdueSessions.length} active session(s) exceeded their expected duration.`,
      time: 'Requires attention',
    });
  }

  if (maintenanceSlots.length > 0) {
    diagnostics.push({
      key: 'maintenance',
      level: 'warn',
      text: `${maintenanceSlots.length} slot(s) under maintenance: ${maintenanceSlots
        .map((slot) => `${slot.slotNumber}${slot.maintenanceReason ? ` (${slot.maintenanceReason})` : ''}`)
        .join(', ')}`,
      time: 'Database status',
    });
  }

  if (cancellationsToday > 0) {
    diagnostics.push({
      key: 'cancellations',
      level: 'warn',
      text: `${cancellationsToday} booking(s) cancelled today. Please review cancellation logs.`,
      time: 'Today',
    });
  }

  if (!activeFloor) {
    diagnostics.push({
      key: 'no-floor',
      level: 'warn',
      text: 'No parking floor configuration is available for capacity diagnostics.',
      time: 'Floor configuration unavailable',
    });
  } else if (activeFloorSlots.length === 0) {
    diagnostics.push({
      key: 'no-floor-slots',
      level: 'warn',
      text: `Floor ${activeFloor.name || 'Unknown'} has no configured slots for capacity diagnostics.`,
      time: 'Floor layout unavailable',
    });
  } else if (occupancyRate > 90) {
    diagnostics.push({
      key: 'capacity-warning',
      level: 'warn',
      text: `Lot ${activeFloor.name || 'A'} is nearing capacity (${occupancyRate}%). Consider diverting incoming traffic.`,
      time: 'Active Now',
    });
  } else {
    diagnostics.push({
      key: 'capacity-healthy',
      level: 'ok',
      text: `Lot ${activeFloor.name || 'A'} capacity is optimal (${occupancyRate}%).`,
      time: 'Active Now',
    });
  }

  if (!t) return diagnostics;
  const values = {
    overdue: { count: overdueSessions.length },
    maintenance: { count: maintenanceSlots.length, slots: maintenanceSlots
      .map((slot) => `${slot.slotNumber}${slot.maintenanceReason ? ` (${slot.maintenanceReason})` : ''}`).join(', ') },
    cancellations: { count: cancellationsToday },
    'no-floor-slots': { floor: activeFloor?.name || t('staffLotDiagnostics.unknownFloor') },
    'capacity-warning': { floor: activeFloor?.name || 'A', rate: occupancyRate },
    'capacity-healthy': { floor: activeFloor?.name || 'A', rate: occupancyRate },
  };
  const timeKeys = {
    overdue: 'attention', maintenance: 'database', cancellations: 'today',
    'no-floor': 'noFloor', 'no-floor-slots': 'noLayout',
    'capacity-warning': 'activeNow', 'capacity-healthy': 'activeNow',
  };
  return diagnostics.map((item) => ({
    ...item,
    text: t('staffLotDiagnostics.messages.' + item.key, values[item.key]),
    time: t('staffLotDiagnostics.' + timeKeys[item.key]),
  }));
};
