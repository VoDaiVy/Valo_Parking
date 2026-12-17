const ACTIVE_SESSION_BLOCKER = {
  code: 'VEHICLE_ACTIVE_SESSION',
  message:
    'This vehicle is currently checked in. Please check out before deleting it.',
};

const ACTIVE_BOOKING_BLOCKER = {
  code: 'VEHICLE_ACTIVE_BOOKING',
  message:
    'This vehicle has an active or upcoming paid booking. Change or finish the booking before deleting it.',
};

const ACTIVE_MEMBERSHIP_BLOCKER = {
  code: 'VEHICLE_ACTIVE_MEMBERSHIP',
  message:
    'You cannot delete a vehicle while your account has an active membership. Please wait until the membership expires.',
};

const buildBlockingBookingQuery = (vehicle, now = new Date()) => ({
  $and: [
    {
      $or: [
        { vehicleId: vehicle._id },
        { licensePlate: vehicle.licensePlate },
      ],
    },
    {
      $or: [
        { status: { $in: ['ACTIVE', 'PAUSED'] } },
        {
          status: 'PAID',
          scheduledEnd: { $gt: now },
        },
      ],
    },
  ],
});

const findVehicleDeletionBlocker = async ({
  vehicle,
  SessionModel,
  BookingModel,
  SubscriptionModel,
  EntitlementModel,
  now = new Date(),
}) => {
  const [activeSession, blockingBooking, activeSubscription, activeEntitlement] = await Promise.all([
    SessionModel.exists({
      licensePlate: vehicle.licensePlate,
      status: 'active',
    }),
    BookingModel.exists(buildBlockingBookingQuery(vehicle, now)),
    SubscriptionModel.exists({
      user: vehicle.owner,
      status: 'active',
      paymentStatus: 'paid',
      expireAt: { $gt: now },
    }),
    EntitlementModel.exists({
      ownerId: vehicle.owner,
      status: { $in: ['active', 'transfer_locked'] },
      expireAt: { $gt: now },
    }),
  ]);

  if (activeSession) return ACTIVE_SESSION_BLOCKER;
  if (blockingBooking) return ACTIVE_BOOKING_BLOCKER;
  if (activeSubscription || activeEntitlement) return ACTIVE_MEMBERSHIP_BLOCKER;
  return null;
};

module.exports = {
  ACTIVE_SESSION_BLOCKER,
  ACTIVE_BOOKING_BLOCKER,
  ACTIVE_MEMBERSHIP_BLOCKER,
  buildBlockingBookingQuery,
  findVehicleDeletionBlocker,
};
