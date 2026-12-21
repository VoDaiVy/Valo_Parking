const Notification = require('../models/Notification');
const UserNotification = require('../models/UserNotification');
const NotificationEventLog = require('../models/NotificationEventLog');
const User = require('../models/User');
const mongoose = require('mongoose');

const SYSTEM_USER_ROLES = ['customer', 'staff', 'admin'];
const RECIPIENT_BATCH_SIZE = 1000;

function createServiceError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function searchEligibleRecipients(query = '', limit = 20) {
  const normalizedQuery = String(query || '').trim();
  const actualLimit = Math.min(Math.max(Number(limit) || 20, 1), 20);
  const filter = { status: true };
  if (normalizedQuery) {
    const escapedQuery = escapeRegex(normalizedQuery);
    filter.$or = [
      { username: { $regex: escapedQuery, $options: 'i' } },
      { email: { $regex: escapedQuery, $options: 'i' } },
    ];
  }
  const [items, total] = await Promise.all([
    User.find(filter).select('_id username email role status').limit(actualLimit).lean(),
    User.countDocuments(filter),
  ]);
  return { items, total, query: normalizedQuery, limit: actualLimit };
}

function normalizeUserIds(userIds) {
  const values = (Array.isArray(userIds) ? userIds : [userIds])
    .filter((value) => value !== undefined && value !== null && value !== '')
    .map((value) => String(value));

  const uniqueIds = [...new Set(values)];
  const invalidIds = uniqueIds.filter((id) => !mongoose.Types.ObjectId.isValid(id));
  if (invalidIds.length) {
    throw createServiceError(`Invalid recipient ID: ${invalidIds[0]}`);
  }

  return uniqueIds;
}

async function resolveRecipients(userIds, { requireActive = false, session } = {}) {
  const normalizedIds = normalizeUserIds(userIds);
  if (!normalizedIds.length) {
    throw createServiceError('At least one recipient is required');
  }

  const query = { _id: { $in: normalizedIds } };
  if (requireActive) query.status = true;

  const userQuery = User.find(query).select('_id');
  if (session) userQuery.session(session);
  const users = await userQuery.lean();
  const foundIds = new Set(users.map((user) => String(user._id)));
  const unavailableIds = normalizedIds.filter((id) => !foundIds.has(id));

  if (unavailableIds.length) {
    throw createServiceError(
      requireActive
        ? `Recipient does not exist or is inactive: ${unavailableIds[0]}`
        : `Recipient does not exist: ${unavailableIds[0]}`
    );
  }

  return normalizedIds;
}

async function insertRecipientRecords(notificationId, userIds, session) {
  for (let index = 0; index < userIds.length; index += RECIPIENT_BATCH_SIZE) {
    const batch = userIds.slice(index, index + RECIPIENT_BATCH_SIZE).map((userId) => ({
      userId,
      notificationId,
    }));
    await UserNotification.insertMany(batch, { ordered: true, ...(session ? { session } : {}) });
  }
}

async function createWithRecipients(notificationData, userIds, session) {
  const data = {
    ...notificationData,
    recipientCount: userIds.length,
  };
  const notification = session
    ? (await Notification.create([data], { session }))[0]
    : await Notification.create(data);

  try {
    if (userIds.length) {
      await insertRecipientRecords(notification._id, userIds, session);
    }
    return notification;
  } catch (error) {
    // The owning transaction rolls back all writes; cleanup outside it could
    // otherwise leak independent deletes or mask the original abort.
    if (session) throw error;
    await Promise.allSettled([
      UserNotification.deleteMany({ notificationId: notification._id }),
      Notification.findByIdAndDelete(notification._id),
    ]);
    throw error;
  }
}

// ─── Notification Templates ────────────────────────────────────────────────────
const NOTIFICATION_TEMPLATES = {
  MEMBERSHIP_ENTITLEMENT_EXPIRING_SOON: {
    title: 'Membership space expiring soon', content: '{packageName} - space {slotCode}, {floorName} expires on {expireDate} (Vietnam time). The renewal window is open. View your membership to review renewal eligibility.', type: 'SYSTEM', priority: 'WARNING',
  },
  MEMBERSHIP_ENTITLEMENT_EXPIRED: {
    title: 'Membership space expired', content: '{packageName} - space {slotCode}, {floorName} expired on {expireDate} (Vietnam time).', type: 'SYSTEM', priority: 'WARNING',
  },
  MEMBERSHIP_ENTITLEMENT_RENEWAL_SUCCESS: {
    title: 'Membership renewed successfully', content: '{packageName} - space {slotCode}, {floorName} renewed until {renewedExpireDate}.', type: 'SYSTEM', priority: 'SUCCESS',
  },
  SUBSCRIPTION_RENEWAL_SUCCESS: {
    title: 'Membership renewal successful', content: '{packageName} was renewed. The new expiration is {expireDate}.', type: 'SYSTEM', priority: 'SUCCESS',
  },
  // ACCOUNT
  REGISTRATION_SUCCESS: {
    title: 'Welcome to VALO Parking!',
    content: 'Your account has been created successfully. Explore our smart parking features now!',
    type: 'ACCOUNT',
    priority: 'SUCCESS',
  },
  EMAIL_VERIFIED: {
    title: 'Email verified successfully',
    content: 'Your email has been verified. You can now use all system features.',
    type: 'ACCOUNT',
    priority: 'SUCCESS',
  },
  PASSWORD_CHANGED: {
    title: 'Password changed successfully',
    content: 'Your password has been changed successfully. If you did not perform this action, please contact support.',
    type: 'ACCOUNT',
    priority: 'WARNING',
  },
  ACCOUNT_LOCKED: {
    title: 'Account locked',
    content: 'Your account has been locked. Please contact an administrator for more details.',
    type: 'ACCOUNT',
    priority: 'ERROR',
  },
  ACCOUNT_UNLOCKED: {
    title: 'Account unlocked',
    content: 'Your account has been unlocked. You can continue using the system.',
    type: 'ACCOUNT',
    priority: 'SUCCESS',
  },

  // WALLET
  TOPUP_SUCCESS: {
    title: 'Top-up successful',
    content: 'You topped up {amount} VND to your wallet. Current balance: {balance} VND.',
    type: 'WALLET',
    priority: 'SUCCESS',
  },
  TOPUP_FAILED: {
    title: 'Top-up failed',
    content: 'The top-up transaction for {amount} VND was unsuccessful. Please try again.',
    type: 'WALLET',
    priority: 'ERROR',
  },
  REFUND_SUCCESS: {
    title: 'Refund successful',
    content: '{amount} VND has been refunded to your wallet. Current balance: {balance} VND.',
    type: 'WALLET',
    priority: 'SUCCESS',
  },
  LOW_BALANCE: {
    title: 'Low balance',
    content: 'Your wallet balance is only {balance} VND. Please top up to continue using the service.',
    type: 'WALLET',
    priority: 'WARNING',
  },

  // LOYALTY
  LOYALTY_POINTS_EARNED: {
    title: 'You earned {points} loyalty points',
    content: 'Your reward balance is now {balance} points. These points are valid for 30 days. Tap to view rewards.',
    type: 'PROMOTION',
    priority: 'SUCCESS',
  },

  // PAYMENT
  PAYMENT_SUCCESS: {
    title: 'Payment successful',
    content: 'You paid {amount} VND for parking fees. Thank you for using VALO Parking!',
    type: 'PAYMENT',
    priority: 'SUCCESS',
  },
  PAYMENT_FAILED: {
    title: 'Payment failed',
    content: 'The payment of {amount} VND was unsuccessful. Please check your wallet balance.',
    type: 'PAYMENT',
    priority: 'ERROR',
  },

  // VIOLATION
  VIOLATION_CREATED: {
    title: 'New parking violation',
    content: 'A violation "{title}" was recorded. Amount: {amount} VND. Open the record to review the evidence, payment deadline or submit an explanation.',
    type: 'VIOLATION',
    priority: 'WARNING',
  },
  VIOLATION_CREATED_PERCENTAGE: {
    title: 'New parking violation',
    content: 'A violation "{title}" was recorded at {rate}% of the parking fee. The amount will be calculated and paid at parking checkout. Open the record to review the evidence or submit an explanation.',
    type: 'VIOLATION',
    priority: 'WARNING',
  },
  VIOLATION_UPDATED_PERCENTAGE: {
    title: 'Parking violation update',
    content: '{title} Rate: {rate}% of the parking fee; amount calculated at parking checkout.',
    type: 'VIOLATION',
    priority: 'INFO',
  },
  VIOLATION_PAYMENT_REMINDER: {
    title: 'Violation payment reminder',
    content: 'Violation fine {violationId} is still unpaid. Please pay soon.',
    type: 'VIOLATION',
    priority: 'WARNING',
  },
  VIOLATION_PAID: {
    title: 'Violation fine paid',
    content: 'Your violation fine {violationId} was paid successfully. Amount: {amount} VND.',
    type: 'VIOLATION',
    priority: 'SUCCESS',
  },
  VIOLATION_CANCELLED: {
    title: 'Violation cancelled',
    content: 'Violation {violationId} has been cancelled.',
    type: 'VIOLATION',
    priority: 'INFO',
  },
  VIOLATION_UPDATED: {
    title: 'Parking violation update',
    content: '{title}',
    type: 'VIOLATION',
    priority: 'INFO',
  },

  // BOOKING
  BOOKING_SUCCESS: {
    title: 'Booking successful',
    content: 'Your booking at {slotInfo} was created successfully. Please arrive on time.',
    type: 'BOOKING',
    priority: 'SUCCESS',
  },
  SERVICE_STARTED: {
    title: 'Your service has started',
    content: '{serviceName} for {slotInfo} is now in progress. Estimated completion: {estimatedCompletion}.',
    type: 'BOOKING',
    priority: 'INFO',
  },
  SERVICE_COMPLETED: {
    title: 'Your service is complete',
    content: '{serviceName} for {slotInfo} has been completed. Your vehicle is ready.',
    type: 'BOOKING',
    priority: 'SUCCESS',
  },

    BOOKING_EXTENDED: {
      title: 'Booking times joined',
      content: 'Your adjacent booking time at {slotInfo} was joined successfully. New time: {timeRange}.',
      type: 'BOOKING',
      priority: 'SUCCESS',
    },
    BOOKING_CANCELLED: {
      title: 'Booking cancelled',
      content: 'Your booking at {slotInfo} has been cancelled. {reason}',
      type: 'BOOKING',
      priority: 'WARNING',
    },
    BOOKING_CHECKIN_REMINDER: {
      title: 'Check-in reminder',
      content: 'Your booking at {slotInfo} will start in {minutes} minutes.',
      type: 'BOOKING',
      priority: 'INFO',
    },
    BOOKING_CHECKIN_EXPIRED: {
      title: 'Check-in time expired',
      content: 'You are more than 15 minutes late for your booking at {slotInfo}. You have 15 minutes left before it is cancelled.',
      type: 'BOOKING',
      priority: 'ERROR',
    },
    BOOKING_ENDING_SOON: {
      title: 'Booking time is almost over',
      content: 'Your booking at {slotInfo} has {minutes} minutes remaining. Extend it now if you need more time.',
      type: 'BOOKING',
      priority: 'WARNING',
    },
    BOOKING_TIME_EXPIRED: {
      title: 'Booking time expired',
      content: 'Your booking at {slotInfo} has reached its scheduled end time. Please check out or extend it to avoid overtime charges.',
      type: 'BOOKING',
      priority: 'ERROR',
    },
    BOOKING_NO_SHOW_CANCELLED: {
      title: 'Booking cancelled due to no-show',
      content: 'Your booking at {slotInfo} was cancelled because check-in was more than 30 minutes late.',
      type: 'BOOKING',
      priority: 'ERROR',
    },
    VIP_EXPIRING_SOON: {
      title: 'VIP Pass expiring soon',
      content: '{packageName} - {floorName} expires on {expireDate} (Vietnam time).',
      type: 'SYSTEM',
      priority: 'WARNING',
    },
    VIP_EXPIRED: {
      title: 'VIP Pass expired',
      content: '{packageName} - {floorName} expired on {expireDate} (Vietnam time).',
      type: 'SYSTEM',
      priority: 'WARNING',
    },
    TRANSFER_REQUEST_CREATED: {
      title: 'Booking transfer request created',
      content: 'Booking transfer request {transferId} has been created.',
      type: 'BOOKING',
      priority: 'INFO',
    },
    TRANSFER_APPROVED: {
      title: 'Booking transfer approved',
      content: 'Booking transfer request {transferId} has been approved.',
      type: 'BOOKING',
      priority: 'SUCCESS',
    },
    TRANSFER_REJECTED: {
      title: 'Booking transfer rejected',
      content: 'Booking transfer request {transferId} was rejected. Reason: {reason}',
      type: 'BOOKING',
      priority: 'WARNING',
    },
    TRANSFER_COMPLETED: {
      title: 'Booking transfer completed',
      content: 'Booking transfer request {transferId} has been completed.',
      type: 'BOOKING',
      priority: 'SUCCESS',
    },
    MEMBERSHIP_TRANSFER_LISTED: {
      title: 'New membership space available',
      content: 'Membership space {slotCode} is available for {askingPrice} VND.',
      type: 'SYSTEM',
      priority: 'INFO',
    },
    MEMBERSHIP_TRANSFER_CLAIMED: {
      title: 'Membership listing claimed',
      content: 'Your membership space {slotCode} has been claimed by a buyer.',
      type: 'SYSTEM',
      priority: 'INFO',
    },
    MEMBERSHIP_TRANSFER_COMPLETED: {
      title: 'Membership transfer completed',
      content: 'Membership space {slotCode} has been transferred successfully.',
      type: 'SYSTEM',
      priority: 'SUCCESS',
    },
    CONTRACT_ACTIVATED: {
      title: 'Contract activated',
      content: 'Contract {contractCode} is now active for slot {slotCode}.',
      type: 'BOOKING',
      priority: 'SUCCESS',
    },
    CONTRACT_CANCELLED: {
      title: 'Contract cancelled',
      content: 'Contract {contractCode} has been cancelled. Reason: {reason}',
      type: 'BOOKING',
      priority: 'WARNING',
    },
    CONTRACT_EXPIRED: {
      title: 'Contract expired',
      content: 'Contract {contractCode} has expired.',
      type: 'BOOKING',
      priority: 'INFO',
    },

    // PARKING
    VEHICLE_ENTRY: {
      title: 'Vehicle entry successful',
      content: 'Vehicle {plate} has entered the parking lot. Slot: {slot}.',
      type: 'PARKING',
      priority: 'SUCCESS',
    },
    VEHICLE_EXIT: {
      title: 'Vehicle exit successful',
      content: 'Vehicle {plate} has exited the parking lot. Total fee: {totalCost} VND. Thank you!',
      type: 'PARKING',
      priority: 'SUCCESS',
    },
    PARKING_30MIN_WARNING: {
      title: '30 minutes of parking remaining',
      content: 'Your parking session has 30 minutes remaining. Prepare to extend if needed.',
      type: 'PARKING',
      priority: 'INFO',
    },
    PARKING_15MIN_WARNING: {
      title: '15 minutes of parking remaining',
      content: 'Your parking session has 15 minutes remaining. Please move your vehicle or extend the session.',
      type: 'PARKING',
      priority: 'WARNING',
    },
    PARKING_5MIN_WARNING: {
      title: '5 minutes of parking remaining',
      content: 'Your parking session is about to expire. Only 5 minutes remain.',
      type: 'PARKING',
      priority: 'ERROR',
    },
    PARKING_EXPIRED: {
      title: 'Parking session expired',
      content: 'Your parking session has expired. Please move your vehicle now to avoid extra fees.',
      type: 'PARKING',
      priority: 'ERROR',
    },
    PARKING_OVERTIME: {
      title: 'Parking overtime',
      content: 'Your vehicle is parked overtime. Extra fees will be charged according to policy.',
      type: 'PARKING',
      priority: 'ERROR',
    },
    PARKING_OVERTIME_REPEAT: {
      title: 'Repeated parking overtime',
      content: 'Your vehicle has exceeded the parking time multiple times. Please pay attention to the session time.',
      type: 'PARKING',
      priority: 'ERROR',
    },

    // CAMERA
    PLATE_RECOGNIZED: {
      title: 'License plate recognized',
      content: 'License plate {plate} was recognized successfully.',
      type: 'CAMERA',
      priority: 'SUCCESS',
    },
    PLATE_NOT_RECOGNIZED: {
      title: 'License plate not recognized',
      content: 'The system could not recognize the license plate. Please contact staff.',
      type: 'CAMERA',
      priority: 'WARNING',
    },
    PLATE_MISMATCH: {
      title: 'License plate mismatch',
      content: 'The detected plate ({detected}) does not match the registered data ({expected}).',
      type: 'CAMERA',
      priority: 'ERROR',
    },

    // SYSTEM
    SYSTEM_MAINTENANCE: {
      title: 'System maintenance',
      content: 'The system will undergo maintenance. Some features may be temporarily unavailable.',
      type: 'SYSTEM',
      priority: 'WARNING',
    },
    SYSTEM_UPDATE: {
      title: 'New version update',
      content: 'The system has been updated to a new version with several improvements.',
      type: 'SYSTEM',
      priority: 'INFO',
    },
  };

  // ─── Helper: Fill template placeholders ─────────────────────────────────────────
  function fillTemplate(template, data = {}) {
    let title = template.title;
let content = template.content;

for (const [key, value] of Object.entries(data)) {
  const placeholder = `{${key}}`;
  title = title.replace(new RegExp(placeholder.replace(/[{}]/g, '\\$&'), 'g'), String(value));
  content = content.replace(new RegExp(placeholder.replace(/[{}]/g, '\\$&'), 'g'), String(value));
}

return { title, content, type: template.type, priority: template.priority };
}

// ─── Create notification for a single user ──────────────────────────────────────
async function createForUser(userId, data, createdBy = null, options = {}) {
  const [resolvedUserId] = await resolveRecipients([userId], options);
  return createWithRecipients({
    title: data.title,
    content: data.content,
    type: data.type || 'SYSTEM',
    priority: data.priority || 'INFO',
    targetType: 'SINGLE_USER',
    targetUsers: [resolvedUserId],
    createdBy,
    metadata: data.metadata || {},
  }, [resolvedUserId], options.session);
}

// ─── Create notification for multiple users ─────────────────────────────────────
async function createForUsers(userIds, data, createdBy = null, options = {}) {
  const resolvedUserIds = await resolveRecipients(userIds, options);
  const includeTargetUsers = options.includeTargetUsers !== false;
  return createWithRecipients({
    title: data.title,
    content: data.content,
    type: data.type || 'SYSTEM',
    priority: data.priority || 'INFO',
    targetType: 'MULTI_USER',
    targetUsers: includeTargetUsers ? resolvedUserIds : [],
    createdBy,
    metadata: data.metadata || {},
  }, resolvedUserIds);
}

// ─── Create notification for all users ──────────────────────────────────────────
async function createForAllUsers(data, createdBy = null) {
  const users = await User.find({
    status: true,
    role: { $in: SYSTEM_USER_ROLES },
  })
    .select('_id')
    .lean();

  const userIds = users.map((user) => String(user._id));
  if (!userIds.length) {
    throw createServiceError('No active system users found');
  }

  const notification = await createWithRecipients({
    title: data.title,
    content: data.content,
    type: data.type || 'SYSTEM',
    priority: data.priority || 'INFO',
    targetType: 'ALL_USERS',
    targetUsers: [],
    createdBy,
    metadata: data.metadata || {},
  }, userIds);

  return { notification, userIds };
}

// ─── Create notification for specific roles ─────────────────────────────────────
async function createForRole(roles, data, createdBy = null) {
  const roleArray = [...new Set(Array.isArray(roles) ? roles : [roles])];
  if (!roleArray.length || roleArray.some((role) => !SYSTEM_USER_ROLES.includes(role))) {
    throw createServiceError('Invalid notification target role');
  }

  const users = await User.find({ status: true, role: { $in: roleArray } })
    .select('_id')
    .lean();

  const userIds = users.map((user) => String(user._id));
  if (!userIds.length) {
    throw createServiceError('No active users found for the selected role');
  }

  const notification = await createWithRecipients({
    title: data.title,
    content: data.content,
    type: data.type || 'SYSTEM',
    priority: data.priority || 'INFO',
    targetType: 'ROLE_BASED',
    targetRoles: roleArray,
    targetUsers: [],
    createdBy,
    metadata: data.metadata || {},
  }, userIds);

  return { notification, userIds };
}

// ─── Create auto notification with deduplication ────────────────────────────────
async function createAutoNotification(eventType, referenceId, userId, templateKey, templateData = {}, options = {}) {
  const template = NOTIFICATION_TEMPLATES[templateKey];
  if (!template) {
    console.error(`[NotificationService] Template not found: ${templateKey}`);
    return null;
  }

  if (options.atomicMembership) {
    return require('./membershipNotificationDeliveryService').deliver(eventType, referenceId, userId, {
      ...fillTemplate(template, templateData),
      metadata: { eventType, referenceId, ...templateData },
    }, options.guard);
  }

  // Check dedup
  try {
    await NotificationEventLog.create({ eventType, referenceId });
  } catch (err) {
    if (err.code === 11000) {
      // Duplicate — already sent, skip
      return null;
    }
    throw err;
  }

  const filled = fillTemplate(template, templateData);
  let notification;
  try {
    notification = await createForUser(userId, {
      ...filled,
      metadata: { eventType, referenceId, ...templateData },
    });
  } catch (error) {
    await NotificationEventLog.deleteOne({ eventType, referenceId }).catch(() => { });
    throw error;
  }

  // Update event log with notificationId
  await NotificationEventLog.findOneAndUpdate(
    { eventType, referenceId },
    { notificationId: notification._id }
  );

  return notification;
}

// ─── Create broadcast auto notification ─────────────────────────────────────────
async function createBroadcastAutoNotification(eventType, referenceId, templateKey, templateData = {}) {
  const template = NOTIFICATION_TEMPLATES[templateKey];
  if (!template) {
    console.error(`[NotificationService] Template not found: ${templateKey}`);
    return null;
  }

  try {
    await NotificationEventLog.create({ eventType, referenceId });
  } catch (err) {
    if (err.code === 11000) {
      return null;
    }
    throw err;
  }

  const filled = fillTemplate(template, templateData);
  let result;
  try {
    result = await createForAllUsers({
      ...filled,
      metadata: { eventType, referenceId, ...templateData },
    });
  } catch (error) {
    await NotificationEventLog.deleteOne({ eventType, referenceId }).catch(() => { });
    throw error;
  }

  await NotificationEventLog.findOneAndUpdate(
    { eventType, referenceId },
    { notificationId: result.notification._id }
  );

  return result;
}

async function createForUsersAutoNotification(
  eventType,
  referenceId,
  userIds,
  templateKey,
  templateData = {}
) {
  const template = NOTIFICATION_TEMPLATES[templateKey];
  if (!template) {
    console.error(`[NotificationService] Template not found: ${templateKey}`);
    return null;
  }

  try {
    await NotificationEventLog.create({ eventType, referenceId });
  } catch (err) {
    if (err.code === 11000) return null;
    throw err;
  }

  const filled = fillTemplate(template, templateData);
  try {
    const notification = await createForUsers(
      userIds,
      {
        ...filled,
        metadata: { eventType, referenceId, ...templateData },
      },
      null,
      { requireActive: true, includeTargetUsers: false }
    );
    await NotificationEventLog.findOneAndUpdate(
      { eventType, referenceId },
      { notificationId: notification._id }
    );
    return { notification, userIds: normalizeUserIds(userIds) };
  } catch (error) {
    await NotificationEventLog.deleteOne({ eventType, referenceId }).catch(() => { });
    throw error;
  }
}

// ─── Get user notifications (paginated + filtered) ──────────────────────────────
async function getUserNotifications(userId, filters = {}) {
  const { page = 1, limit = 20, type, isRead, search } = filters;
  const skip = (page - 1) * limit;

  // Build match conditions on UserNotification
  const matchUser = {
    userId: userId,
    isDeleted: false,
  };
  if (isRead !== undefined) {
    matchUser.isRead = isRead === 'true' || isRead === true;
  }

  // Pipeline
  const pipeline = [
    { $match: matchUser },
    { $sort: { createdAt: -1 } },
    {
      $lookup: {
        from: 'notifications',
        localField: 'notificationId',
        foreignField: '_id',
        as: 'notification',
      },
    },
    { $unwind: '$notification' },
    // Filter out revoked notifications
    { $match: { 'notification.isRevoked': false } },
  ];

  if (filters.contextRole) {
    pipeline.push({
      $match: {
        $or: [
          { 'notification.targetRoles': filters.contextRole },
          { 'notification.targetRoles': { $exists: false } },
          { 'notification.targetRoles': { $size: 0 } },
        ],
      },
    });
  }

  // Type filter
  if (type) {
    pipeline.push({ $match: { 'notification.type': type } });
  }

  if (filters.priority) pipeline.push({ $match: { 'notification.priority': filters.priority } });

  // Search filter
  if (search) {
    const searchRegex = new RegExp(escapeRegex(search), 'i');
    pipeline.push({
      $match: {
        $or: [
          { 'notification.title': searchRegex },
          { 'notification.content': searchRegex },
        ],
      },
    });
  }

  // Count total (before pagination)
  const countPipeline = [...pipeline, { $count: 'total' }];
  const countResult = await UserNotification.aggregate(filters.withStats
    ? [...pipeline, { $group: { _id: '$notification.priority', total: { $sum: 1 } } }] : countPipeline);
  const total = countResult.reduce((sum, row) => sum + row.total, 0);
  const errors = countResult.filter(row => ['ERROR', 'WARNING'].includes(row._id)).reduce((sum, row) => sum + row.total, 0);

  // Paginate
  pipeline.push({ $skip: skip });
  pipeline.push({ $limit: parseInt(limit) });

  // Project final shape
  pipeline.push({
    $project: {
      _id: 1,
      userId: 1,
      notificationId: '$notification._id',
      title: '$notification.title',
      content: '$notification.content',
      type: '$notification.type',
      priority: '$notification.priority',
      metadata: '$notification.metadata',
      isRead: 1,
      readAt: 1,
      createdAt: 1,
      notificationCreatedAt: '$notification.createdAt',
    },
  });

  const { formatStoredBookingPaymentNotification } = require('./bookingPaymentNotificationCopy');
  const notifications = (await UserNotification.aggregate(pipeline)).map(formatStoredBookingPaymentNotification);

  return {
    notifications,
    ...(filters.withStats ? { stats: { totalSent: total, success: total - errors, errors } } : {}),
    pagination: {
      page: parseInt(page),
      limit: parseInt(limit),
      total,
      totalPages: Math.ceil(total / parseInt(limit)),
    },
  };
}

// ─── Get unread count ───────────────────────────────────────────────────────────
async function getUnreadCount(userId, contextRole) {
  const matchUser = { userId, isRead: false, isDeleted: false };
  const pipeline = [
    { $match: matchUser },
    {
      $lookup: {
        from: 'notifications',
        localField: 'notificationId',
        foreignField: '_id',
        as: 'notification',
      },
    },
    { $unwind: '$notification' },
    { $match: { 'notification.isRevoked': false } },
  ];

  if (contextRole) {
    pipeline.push({
      $match: {
        $or: [
          { 'notification.targetRoles': contextRole },
          { 'notification.targetRoles': { $exists: false } },
          { 'notification.targetRoles': { $size: 0 } },
        ],
      },
    });
  }

  pipeline.push({ $count: 'total' });
  const countResult = await UserNotification.aggregate(pipeline);
  return countResult.length > 0 ? countResult[0].total : 0;
}

// ─── Mark as read ───────────────────────────────────────────────────────────────
async function markAsRead(userId, notificationId) {
  const result = await UserNotification.findOneAndUpdate(
    { userId, notificationId, isDeleted: false },
    { isRead: true, readAt: new Date() },
    { new: true }
  );
  return result;
}

// ─── Mark all as read ───────────────────────────────────────────────────────────
async function markAllAsRead(userId) {
  const result = await UserNotification.updateMany(
    { userId, isRead: false, isDeleted: false },
    { isRead: true, readAt: new Date() }
  );
  return result;
}

// ─── Soft delete ────────────────────────────────────────────────────────────────
async function deleteNotification(userId, notificationId) {
  const result = await UserNotification.findOneAndUpdate(
    { userId, notificationId },
    { isDeleted: true },
    { new: true }
  );
  return result;
}

// ─── Revoke notification (admin) ────────────────────────────────────────────────
async function revokeNotification(notificationId) {
  const notification = await Notification.findByIdAndUpdate(
    notificationId,
    { isRevoked: true },
    { new: true }
  );
  return notification;
}

async function markAdminNotificationAsRead(adminId, notificationId) {
  const notification = await Notification.findOneAndUpdate(
    {
      _id: notificationId,
      'adminReadBy.userId': { $ne: adminId },
    },
    {
      $push: {
        adminReadBy: {
          userId: adminId,
          readAt: new Date(),
        },
      },
    },
    { new: true }
  );

  return notification || Notification.findById(notificationId);
}

async function markAllAdminNotificationsAsRead(adminId) {
  return Notification.updateMany(
    {
      isRevoked: false,
      'adminDeletedBy.userId': { $ne: adminId },
      'adminReadBy.userId': { $ne: adminId },
    },
    {
      $push: {
        adminReadBy: {
          userId: adminId,
          readAt: new Date(),
        },
      },
    }
  );
}

async function deleteAdminNotification(adminId, notificationId) {
  const notification = await Notification.findOneAndUpdate(
    {
      _id: notificationId,
      'adminDeletedBy.userId': { $ne: adminId },
    },
    {
      $push: {
        adminDeletedBy: {
          userId: adminId,
          deletedAt: new Date(),
        },
      },
    },
    { new: true }
  );

  return notification || Notification.findById(notificationId);
}

// ─── Get admin notification history ─────────────────────────────────────────────
async function getAdminNotifications(filters = {}) {
  const { page = 1, limit = 20, type, priority, search, adminId } = filters;
  const skip = (page - 1) * limit;

  const query = { isRevoked: false };
  if (adminId) {
    query['adminDeletedBy.userId'] = { $ne: adminId };
  }
  if (type) query.type = type;
  if (priority) query.priority = priority;
  if (search) {
    const searchRegex = new RegExp(escapeRegex(search), 'i');
    const matchedUsers = await User.find({
      $or: [
        { email: searchRegex },
        { username: searchRegex },
      ],
    })
      .select('_id')
      .lean();
    const matchedUserIds = matchedUsers.map((user) => user._id);

    query.$or = [
      { title: searchRegex },
      { content: searchRegex },
      { createdBy: { $in: matchedUserIds } },
      { targetUsers: { $in: matchedUserIds } },
    ];
  }

  const [notifications, total, successCount, errorCount] = await Promise.all([
    Notification.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .populate('createdBy', 'username email')
      .populate('targetUsers', 'username email')
      .lean(),
    Notification.countDocuments(query),
    Notification.countDocuments({ ...query, priority: { $in: ['SUCCESS', 'INFO', 'SYSTEM'] } }),
    Notification.countDocuments({ ...query, priority: { $in: ['ERROR', 'WARNING'] } })
  ]);

  const notificationsWithAdminState = notifications.map((notification) => ({
    ...notification,
    isRead: adminId
      ? (notification.adminReadBy || []).some((item) => String(item.userId) === String(adminId))
      : false,
  }));

  return {
    notifications: notificationsWithAdminState,
    pagination: {
      page: parseInt(page),
      limit: parseInt(limit),
      total,
      totalPages: Math.ceil(total / parseInt(limit)),
    },
    stats: {
      totalSent: total,
      success: successCount,
      errors: errorCount,
    }
  };
}

module.exports = {
  NOTIFICATION_TEMPLATES,
  SYSTEM_USER_ROLES,
  fillTemplate,
  normalizeUserIds,
  resolveRecipients,
  searchEligibleRecipients,
  createForUser,
  createWithRecipients,
  createForUsers,
  createForAllUsers,
  createForRole,
  createAutoNotification,
  createBroadcastAutoNotification,
  createForUsersAutoNotification,
  getUserNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  revokeNotification,
  markAdminNotificationAsRead,
  markAllAdminNotificationsAsRead,
  deleteAdminNotification,
  getAdminNotifications,
};
