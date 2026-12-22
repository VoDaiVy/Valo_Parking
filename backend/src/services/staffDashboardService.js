const Session = require("../models/Session");
const Booking = require("../models/Booking");
const monitor = require("./staffParkingMonitorService");
const {
  resolveVietnamCalendarDay,
  buildBookingDayOverlapMatch,
} = require("../utils/bookingDateRange");

async function overview(now = new Date()) {
  const day = resolveVietnamCalendarDay(undefined, now);
  const withinDay = { $gte: day.startDate, $lte: day.endDate };
  const bookingsForDay = buildBookingDayOverlapMatch(day);
  const [parking, sessions, bookings, recent] = await Promise.all([
    monitor.snapshot(),
    Session.aggregate([
      {
        $match: {
          $or: [{ checkInTime: withinDay }, { checkOutTime: withinDay }],
        },
      },
      {
        $group: {
          _id: null,
          entriesToday: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gte: ["$checkInTime", day.startDate] },
                    { $lte: ["$checkInTime", day.endDate] },
                    { $in: ["$status", ["active", "completed"]] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          completedToday: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$status", "completed"] },
                    { $gte: ["$checkOutTime", day.startDate] },
                    { $lte: ["$checkOutTime", day.endDate] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          avgMinutes: {
            $avg: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$status", "completed"] },
                    { $gte: ["$checkOutTime", day.startDate] },
                    { $lte: ["$checkOutTime", day.endDate] },
                    { $gte: ["$checkOutTime", "$checkInTime"] },
                  ],
                },
                {
                  $divide: [
                    { $subtract: ["$checkOutTime", "$checkInTime"] },
                    60000,
                  ],
                },
                null,
              ],
            },
          },
        },
      },
    ]),
    Booking.aggregate([
      { $match: bookingsForDay },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Booking.find(bookingsForDay)
      .select(
        "_id licensePlate parkingSlot status scheduledStart scheduledEnd updatedAt createdAt userId",
      )
      .sort({ updatedAt: -1, _id: -1 })
      .limit(4)
      .populate("userId", "username")
      .lean(),
  ]);
  const total = parking.summary;
  const countBookings = (statuses) =>
    bookings.reduce(
      (sum, row) =>
        sum + (!statuses || statuses.includes(row._id) ? row.count : 0),
      0,
    );
  return {
    generatedAt: now.toISOString(),
    timeZone: "Asia/Ho_Chi_Minh",
    day: { start: day.startDate.toISOString(), end: day.endDate.toISOString() },
    metrics: {
      vehicles: sessions[0]?.entriesToday || 0,
      completedToday: sessions[0]?.completedToday || 0,
      avgMinutes: Math.round(sessions[0]?.avgMinutes || 0),
      active: total.activeSessions,
      capacity: total.total,
      available: total.available,
      occupied: total.physicalOccupied,
      maintenance: total.maintenance,
      reserved: total.reserved,
      held: total.held,
      occupancy: total.total
        ? Math.round((total.physicalOccupied * 100) / total.total)
        : 0,
      bookings: countBookings(),
      waiting: countBookings(["PAID", "ACTIVE"]),
      blocked: countBookings(["CANCELLED", "EXPIRED"]),
    },
    recentBookings: recent.map((booking) => ({
      ...booking,
      userId: booking.userId
        ? { _id: booking.userId._id, fullName: booking.userId.username }
        : undefined,
    })),
  };
}
module.exports = { overview };
