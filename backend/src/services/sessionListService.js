const Session = require("../models/Session");
const { resolveVietnamCalendarDay } = require("../utils/bookingDateRange");
const bad = (message) => Object.assign(new Error(message), { statusCode: 400 });
function buildScope(params, now = new Date()) {
  const range = params.range || (params.date ? "date" : "today");
  if (!["today", "date", "all"].includes(range))
    throw bad("Invalid session date filter.");
  const scope = {};
  if (range !== "all") {
    if (range === "date" && (typeof params.date !== "string" || !params.date))
      throw bad("Choose a valid session date.");
    const day = resolveVietnamCalendarDay(
      range === "date" ? params.date : undefined,
      now,
    );
    scope.$or = [
      { checkInTime: { $gte: day.startDate, $lte: day.endDate } },
      {
        checkInTime: { $lt: day.startDate },
        $or: [
          { checkOutTime: { $gte: day.startDate } },
          { status: "active", checkOutTime: null },
        ],
      },
    ];
  }
  if (
    params.search !== undefined &&
    (typeof params.search !== "string" || params.search.length > 80)
  )
    throw bad("Search must contain at most 80 characters.");
  const search = (params.search || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (search)
    scope.licensePlate = new RegExp(search.split("").join("[^A-Z0-9]*"), "i");
  return scope;
}
async function list(params, now = new Date()) {
  const page = Number(params.page || 1),
    limit = Number(params.limit || 20);
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 1000000 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw bad("Invalid session pagination.");
  const status = params.status || "all";
  if (!["active", "completed", "cancelled", "all"].includes(status))
    throw bad("Invalid session status.");
  const scope = buildScope(params, now);
  const statusMatch = status === "all" ? [] : [{ $match: { status } }];
  const [result] = await Session.aggregate([
    { $match: scope },
    {
      $project: {
        _id: 1,
        licensePlate: 1,
        parkingSlot: 1,
        floorId: 1,
        status: 1,
        checkInTime: 1,
        checkOutTime: 1,
        phone: 1,
        paymentStatus: 1,
        source: 1,
        vehicleType: 1,
        expectedDurationHours: 1,
        type: 1,
        bookingId: 1,
        subscriptionId: 1,
      },
    },
    {
      $facet: {
        summary: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        filteredCount: [...statusMatch, { $count: "total" }],
        data: [
          ...statusMatch,
          { $sort: { checkInTime: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              _id: 1,
              licensePlate: 1,
              parkingSlot: 1,
              floorId: 1,
              status: 1,
              checkInTime: 1,
              checkOutTime: 1,
              phone: 1,
              paymentStatus: 1,
              source: 1,
              vehicleType: 1,
              expectedDurationHours: 1,
              type: 1,
              bookingId: 1,
              subscriptionId: 1,
            },
          },
        ],
      },
    },
  ]);
  const total = result.filteredCount[0]?.total || 0;
  const summary = { active: 0, completed: 0, cancelled: 0, total: 0 };
  result.summary.forEach((row) => {
    summary.total += row.count;
    if (row._id in summary) summary[row._id] = row.count;
  });
  await Session.populate(result.data, {
    path: "floorId",
    select: "name floorNumber",
  });
  return {
    success: true,
    data: result.data,
    summary,
    pagination: {
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}
module.exports = { list, buildScope };
