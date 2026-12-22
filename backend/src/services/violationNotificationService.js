const { randomUUID } = require('crypto');
const SlotAuditLog = require('../models/SlotAuditLog');
require('../models/ParkingFloor'); // Register the model used by floorId population.
const Slot = require('../models/Slot');
const Session = require('../models/Session');
const Booking = require('../models/Booking');
const Vehicle = require('../models/Vehicle');
const User = require('../models/User');
const UserDetail = require('../models/UserDetail');
const TelegramLink = require('../models/TelegramLink');
const Delivery = require('../models/ViolationNotificationDelivery');
const notificationService = require('./notificationService');
const { emitNotification } = require('../sockets/notificationSocket');
const { sendPushNotification } = require('./expoPushNotificationService');
const telegramClient = require('./telegramClient');
const telegramProfile = require('./telegramProfileService');
const { createTransporter } = require('../utils/emailUtils');
const { normalizePhone } = require('../utils/phoneUtils');
const { formatLicensePlateDisplay } = require('../utils/licensePlateUtils');
const { buildViolationWarningEmail } = require('../utils/violationWarningEmail');

const CHANNELS = ['app', 'email', 'telegram'];
const normalizePlate = value => String(value || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
const error = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode });
const sameId = (left, right) => Boolean(left && right && String(left._id || left) === String(right._id || right));

// Exact normalized equality, allowing formatting separators without fuzzy matching.
function plateRegex(plate) {
  const normalized = normalizePlate(plate);
  if (!normalized) throw error('Không đọc được biển số để xác định chủ xe.');
  return new RegExp(`^[^A-Z0-9]*${normalized.split('').join('[^A-Z0-9]*')}[^A-Z0-9]*$`, 'i');
}

function uniqueOwner(records, field) {
  const ids = [...new Set(records.map(record => record[field]).filter(Boolean).map(String))];
  if (ids.length > 1) throw error('Có nhiều chủ xe trùng biển số. Vui lòng xác minh trước khi gửi.');
  return ids[0] || null;
}

function buildContent({ plate, actualSlot, expectedSlot, floorName }) {
  const clean = normalizePlate(plate);
  const displayPlate = /^\d{2}[A-Z]{2}\d{4}$/.test(clean)
    ? `${clean.slice(0, 4)}-${clean.slice(4, 6)}.${clean.slice(6)}`
    : formatLicensePlateDisplay(clean).replace(/\s+/g, '');
  const location = floorName ? `, ${floorName.replace(/^Tầng\s*/i, 'Floor ')}` : '';
  return `Vehicle ${displayPlate} is parked in space ${actualSlot}${location}${expectedSlot
    ? `, but its assigned space is ${expectedSlot}. Please move your vehicle to the correct space.`
    : '. Please move your vehicle out of this space and contact parking staff for assistance.'}`;
}

function publicDelivery(delivery) {
  if (!delivery) return null;
  const raw = delivery.toObject ? delivery.toObject() : delivery;
  return {
    id: String(raw._id),
    notifiedAt: raw.notifiedAt || null,
    message: raw.message || null,
    selectedChannels: raw.selectedChannels || CHANNELS,
    channels: Object.fromEntries(CHANNELS.map(name => [name, {
      status: raw.channels?.[name]?.status || 'pending',
      reason: raw.channels?.[name]?.reason || null,
      sentAt: raw.channels?.[name]?.sentAt || null,
    }])),
  };
}

async function resolveContext(logId) {
  const log = await SlotAuditLog.findById(logId).populate('floorId', 'name floorNumber').lean();
  if (!log) throw error('Không tìm thấy bản ghi vi phạm.', 404);
  if (log.status !== 'PENDING' || log.changeType !== 'VIOLATION_DETECTED') {
    throw error('Vi phạm đã được xử lý. Vui lòng làm mới danh sách.');
  }
  const plate = normalizePlate(log.detectedPlate);
  const regex = plateRegex(plate);
  const slot = await Slot.findById(log.slotId).lean();
  const obs = slot?.aiObservation;
  if (!slot || !obs?.occupied || !obs.isViolation || normalizePlate(obs.detectedPlate) !== plate) {
    throw error('Xe đã rời vị trí hoặc trạng thái vi phạm đã thay đổi. Vui lòng quét lại.');
  }

  const activeSessions = await Session.find({
    licensePlate: regex,
    checkOutTime: null,
    status: 'active',
  }).select('_id userId licensePlate parkingSlot status checkOutTime checkInTime phone type').lean();
  if (activeSessions.length > 1) throw error('Có nhiều chủ xe hoặc phiên gửi xe trùng biển số. Vui lòng xác minh trước khi gửi.');
  let userId = uniqueOwner(activeSessions, 'userId');
  const actualSession = activeSessions.find(item => sameId(item._id, log.sessionId)) || activeSessions[0];
  let actualBooking = null;
  if (actualSession?.checkInTime && log.createdAt && new Date(actualSession.checkInTime) > new Date(log.createdAt)) {
    throw error('Xe đã bắt đầu phiên gửi xe mới. Vui lòng sử dụng bản ghi vi phạm hiện tại.');
  }

  // The audit may reference the innocent owner of the occupied slot. Only
  // enforce its lifetime when its plate really is the detected vehicle.
  if (log.sessionId) {
    const original = await Session.findById(log.sessionId).select('licensePlate status checkOutTime').lean();
    if (original && normalizePlate(original.licensePlate) === plate &&
      (original.status === 'completed' || original.checkOutTime || !activeSessions.some(s => sameId(s._id, original._id)))) {
      throw error('Phiên gửi xe của vi phạm này đã kết thúc.');
    }
  }
  let matchedSessionPhone = null;
  if (!userId && actualSession?.phone) {
    const phone = normalizePhone(actualSession.phone);
    if (/^0\d{9}$/.test(phone)) {
      const profiles = await UserDetail.find({ phone }).select('userId phone').lean();
      const candidateIds = [...new Set(profiles
        .filter(profile => normalizePhone(profile.phone) === phone && profile.userId)
        .map(profile => String(profile.userId)))];
      if (candidateIds.length) {
        const accounts = await User.find({ _id: { $in: candidateIds }, status: true }).select('_id').lean();
        if (accounts.length > 1) throw error('Số điện thoại của phiên gửi xe khớp nhiều tài khoản. Vui lòng xác minh trước khi gửi.');
        if (accounts.length === 1) {
          userId = accounts[0]._id;
          matchedSessionPhone = phone;
        }
      }
    }
  }
  if (!userId && !actualSession) {
    const now = new Date();
    const bookings = await Booking.find({
      licensePlate: regex, status: { $in: ['PAID', 'ACTIVE', 'PAUSED'] },
      scheduledStart: { $lte: now }, scheduledEnd: { $gte: now },
    })
      .select('userId parkingSlot').lean();
    userId = uniqueOwner(bookings, 'userId');
    actualBooking = bookings[0] || null;
  }
  if (!userId && !actualSession) {
    const vehicles = await Vehicle.find({ licensePlate: regex, status: 'approved' }).select('owner').lean();
    userId = uniqueOwner(vehicles, 'owner');
  }
  const floor = log.floorId;
  const vehicle = {
    plate: log.detectedPlate,
    actualSlot: log.slotCode,
    // Only use an assignment tied to the detected vehicle, not the owner of the occupied slot.
    expectedSlot: actualSession?.parkingSlot || actualBooking?.parkingSlot || null,
    floorName: floor?.name || (floor?.floorNumber != null ? `Tầng ${floor.floorNumber}` : ''),
    checkInTime: actualSession?.checkInTime || null,
  };
  if (!userId) {
    // A walk-in session is authoritative. Do not infer its driver from a
    // historical registered vehicle or expose another account's contact data.
    return {
      log, user: null, link: null, vehicle,
      recipient: {
        id: null, kind: actualSession ? 'WALK_IN' : 'UNIDENTIFIED',
        name: null, email: '', phone: actualSession?.phone || '',
      },
      content: buildContent(vehicle),
      channels: {
        app: { available: false, reason: 'Khách chưa có tài khoản ứng dụng' },
        email: { available: false, reason: 'Phiên gửi xe không có địa chỉ email' },
        telegram: { available: false, reason: 'Không có tài khoản liên kết Telegram' },
      },
    };
  }
  const [user, detail, link] = await Promise.all([
    User.findById(userId).select('username email status').lean(),
    UserDetail.findOne({ userId }).select('firstName lastName phone').lean(),
    TelegramLink.findOne({ userId, revokedAt: null, blockedAt: null, notificationsEnabled: true }).select('+phone').lean(),
  ]);
  if (!user || user.status === false) throw error('Tài khoản chủ xe không còn hoạt động.');
  if (matchedSessionPhone && normalizePhone(detail?.phone) !== matchedSessionPhone) {
    throw error('Số điện thoại tài khoản đã thay đổi. Vui lòng tải lại thông tin trước khi gửi.');
  }
  const telegramAvailable = Boolean(telegramClient.enabled() && link && await telegramProfile.matchesProfile(link));
  return {
    log, user, link, vehicle,
    recipient: {
      id: String(user._id),
      matchedBy: matchedSessionPhone ? 'SESSION_PHONE' : 'ACCOUNT',
      name: [detail?.firstName, detail?.lastName].filter(Boolean).join(' ') || user.username,
      email: user.email || '',
      phone: detail?.phone || actualSession?.phone || '',
    },
    content: buildContent(vehicle),
    channels: {
      app: { available: true, reason: null },
      email: { available: Boolean(user.email), reason: user.email ? null : 'Chưa có email đăng ký' },
      telegram: { available: telegramAvailable, reason: telegramAvailable ? null : 'Chưa liên kết hoặc chưa bật nhận thông báo Telegram' },
    },
  };
}

async function getRecipient(logId) {
  const context = await resolveContext(logId);
  const delivery = await Delivery.findOne({ logId }).lean();
  return {
    logId: String(context.log._id), recipient: context.recipient, vehicle: context.vehicle,
    content: delivery?.message || context.content, channels: context.channels, delivery: publicDelivery(delivery),
  };
}

function channelFailure(cause) {
  const uncertain = ['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'ESOCKET'].includes(cause.code) ||
    (!cause.response && cause.request) || /timeout|timed out|socket hang up|ECONNRESET/i.test(cause.message || '');
  return {
    status: uncertain ? 'uncertain' : 'failed',
    reason: uncertain ? 'Chưa xác nhận được kết quả gửi; không tự gửi lại để tránh trùng.' : 'Gửi chưa thành công. Có thể thử lại kênh này.',
  };
}

async function dispatchChannel(name, context, delivery, options) {
  if (name === 'app') {
    const notification = await notificationService.createForUser(context.user._id, {
      title: 'Parking violation warning', content: context.content,
      type: 'VIOLATION', priority: 'WARNING',
      metadata: { violationLogId: String(context.log._id), plate: context.vehicle.plate, actualSlot: context.vehicle.actualSlot, expectedSlot: context.vehicle.expectedSlot, ...(options.incidentId ? { incidentId: options.incidentId } : {}) },
    }, options.staffId, { requireActive: true });
    await Delivery.updateOne({ _id: delivery._id }, { $set: { notificationId: notification._id } });
    // Inbox persistence is the app result; realtime/push are best effort and
    // must not cause another inbox entry on retry.
    try {
      if (options.io) await emitNotification(options.io, context.user._id, notification, { notifyAdmins: false });
      else await sendPushNotification(context.user._id, notification);
    } catch (cause) { console.error('[ViolationNotification] App delivery:', cause.code || 'FAILED'); }
    return;
  }
  if (name === 'email') {
    const transporter = await createTransporter({ connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });
    await transporter.sendMail({
      from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
      to: context.recipient.email,
      ...buildViolationWarningEmail({ plate: context.vehicle.plate, actualSlot: context.vehicle.actualSlot,
        expectedSlot: context.vehicle.expectedSlot, floorName: context.vehicle.floorName,
        detectedAt: context.log.createdAt, customNote: context.content,
        correctionWindowMinutes: options.correctionWindowMinutes ?? null }),
    });
    return;
  }
  // Recheck linking immediately before the external send: a link may have
  // been revoked while the email channel was running.
  const link = await TelegramLink.findOne({
    _id: context.link._id, userId: context.user._id,
    revokedAt: null, blockedAt: null, notificationsEnabled: true,
  }).select('+phone').lean();
  if (!telegramClient.enabled() || !await telegramProfile.matchesProfile(link)) {
    throw error('Telegram link changed before dispatch.');
  }
  await telegramClient.sendMessage(link.chatId, `VALO PARKING\nParking violation warning\n\n${context.content}`);
}

async function notify(logId, options) {
  const selectedChannels = options.channels === undefined ? CHANNELS : options.channels;
  if (!Array.isArray(selectedChannels) || !selectedChannels.length || selectedChannels.length > CHANNELS.length
    || selectedChannels.some(name => !CHANNELS.includes(name)) || new Set(selectedChannels).size !== selectedChannels.length) {
    throw error('Select at least one valid delivery channel.', 400);
  }
  if (options.message !== undefined && (typeof options.message !== 'string' || !options.message.trim() || options.message.trim().length > 1500)) {
    throw error('Message must contain between 1 and 1500 characters.', 400);
  }
  let context = await resolveContext(logId);
  if (!context.user) throw error('Khách chưa có tài khoản hoặc kênh gửi phù hợp. Vui lòng liên hệ qua số điện thoại của phiên gửi xe hoặc thông báo tại bãi.');
  // Ensure the unique log index exists before concurrent first sends.
  await Delivery.init();
  let delivery;
  try {
    delivery = await Delivery.findOneAndUpdate({ logId }, { $setOnInsert: {
      logId, recipientId: context.user._id, requestedBy: options.staffId,
      idempotencyKey: options.idempotencyKey,
      message: options.message?.trim() || context.content,
      selectedChannels,
      channels: Object.fromEntries(CHANNELS.map(name => [name, selectedChannels.includes(name)
        ? { status: 'pending' }
        : { status: 'skipped', reason: 'Not selected by staff' }])),
    } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  } catch (cause) {
    if (cause.code !== 11000) throw cause;
    delivery = await Delivery.findOne({ logId });
  }
  if (!sameId(delivery.recipientId, context.user?._id)) throw error('Chủ xe đã thay đổi. Vui lòng kiểm tra lại.');
  const leaseId = randomUUID();
  const now = new Date();
  delivery = await Delivery.findOneAndUpdate({
    _id: delivery._id,
    $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }],
  }, { $set: { leaseId, leaseUntil: new Date(now.getTime() + 120000) } }, { new: true });
  if (!delivery) throw error('Thông báo đang được gửi. Vui lòng chờ và làm mới kết quả.');

  try {
    // A process may have stopped after a provider accepted a message. Never
    // resend its in-flight channel automatically after lease expiry.
    for (const name of CHANNELS) {
      if (delivery.channels[name].status === 'processing') {
        await Delivery.updateOne({ _id: delivery._id, leaseId }, { $set: {
          [`channels.${name}`]: { status: 'uncertain', reason: 'Lần gửi trước bị gián đoạn; cần kiểm tra trước khi gửi lại.' },
        } });
      }
    }
    context = await resolveContext(logId);
    if (!sameId(delivery.recipientId, context.user?._id)) throw error('Chủ xe đã thay đổi.');
    delivery = await Delivery.findById(delivery._id);
    for (const name of CHANNELS) {
      if (!['pending', 'failed'].includes(delivery.channels[name].status)) continue;
      if (delivery.selectedChannels && !delivery.selectedChannels.includes(name)) continue;
      // Revalidate before each provider, since the driver can fix the parking
      // position or finish checkout while another channel is being sent.
      try {
        context = await resolveContext(logId);
        if (!sameId(delivery.recipientId, context.user?._id)) throw error('Chủ xe đã thay đổi.');
      } catch (cause) {
        if (!cause.statusCode) throw cause;
        for (const remaining of CHANNELS) {
          if (['pending', 'failed'].includes(delivery.channels[remaining].status)) {
            await Delivery.updateOne({ _id: delivery._id, leaseId }, { $set: {
              [`channels.${remaining}`]: { status: 'skipped', reason: cause.message },
            } });
          }
        }
        break;
      }
      if (!context.channels[name].available) {
        await Delivery.updateOne({ _id: delivery._id, leaseId }, { $set: {
          [`channels.${name}`]: { status: 'skipped', reason: context.channels[name].reason },
        } });
        delivery.channels[name] = { status: 'skipped', reason: context.channels[name].reason };
        continue;
      }
      const claim = await Delivery.updateOne({ _id: delivery._id, leaseId, [`channels.${name}.status`]: { $in: ['pending', 'failed'] } }, { $set: {
        [`channels.${name}`]: { status: 'processing', reason: null },
        leaseUntil: new Date(Date.now() + 120000),
      } });
      if (!claim.matchedCount) throw error('Lượt gửi đã thay đổi. Vui lòng làm mới kết quả.');
      let result;
      try {
        await dispatchChannel(name, { ...context, content: delivery.message || context.content }, delivery, options);
        result = { status: 'sent', sentAt: new Date(), reason: name === 'app' ? 'Đã lưu vào thông báo ứng dụng' : 'Dịch vụ đã tiếp nhận thông báo' };
      } catch (cause) {
        result = name === 'app'
          ? { status: 'uncertain', reason: 'Chưa xác nhận được trạng thái lưu thông báo; không tự gửi lại để tránh trùng.' }
          : channelFailure(cause);
      }
      await Delivery.updateOne({ _id: delivery._id, leaseId }, { $set: { [`channels.${name}`]: result } });
      delivery.channels[name] = result;
    }
    delivery = await Delivery.findById(delivery._id);
    if (CHANNELS.some(name => delivery.channels[name].status === 'sent')) {
      const notifiedAt = delivery.notifiedAt || new Date();
      await Delivery.updateOne({ _id: delivery._id, leaseId }, { $set: { notifiedAt } });
      await SlotAuditLog.updateOne({ _id: logId, status: 'PENDING' }, { $set: {
        notificationSummary: {
          notifiedAt, notifiedBy: options.staffId, notifierName: options.staffName,
          channels: publicDelivery(delivery).channels,
        },
      } });
    }
    return publicDelivery(await Delivery.findById(delivery._id));
  } finally {
    await Delivery.updateOne({ _id: delivery._id, leaseId }, { $set: { leaseId: null, leaseUntil: null } });
  }
}

module.exports = { getRecipient, notify, normalizePlate, plateRegex, uniqueOwner, buildContent, channelFailure };
