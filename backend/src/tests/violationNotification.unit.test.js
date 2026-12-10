const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function fixture() {
  return {
    log: { _id: 'log-1', slotId: 'slot-1', slotCode: 'A5', floorId: { name: 'Tầng 1' },
      detectedPlate: '43B-204.08', expectedSlot: 'A1', sessionId: 'session-1',
      status: 'PENDING', changeType: 'VIOLATION_DETECTED', createdAt: new Date('2026-12-10T05:00:00Z') },
    slot: { aiObservation: { occupied: true, isViolation: true, detectedPlate: '43B20408' } },
    sessions: [{ _id: 'session-1', userId: 'user-1', licensePlate: '43B20408', parkingSlot: 'A1', status: 'active', checkInTime: new Date('2026-12-10T04:00:00Z') }],
    original: { _id: 'session-1', licensePlate: '43B20408', status: 'active' },
    bookings: [], vehicles: [], phoneProfiles: [],
    user: { _id: 'user-1', username: 'driver', email: 'driver@example.test', status: true },
    detail: { firstName: 'Nguyễn', lastName: 'An', phone: '0901234567' },
    link: { _id: 'link-1', userId: 'user-1', chatId: 'private-chat', phone: '0901234567' },
    telegramEnabled: true, profileMatches: true,
    delivery: null, calls: { app: 0, email: 0, telegram: 0, push: 0 }, updates: [],
  };
}

let state = fixture();
const clone = value => value == null ? value : structuredClone(value);
function query(value) {
  return { select() { return this; }, populate() { return this; }, lean: async () => clone(value) };
}
function setPath(object, path, value) {
  const parts = path.split('.');
  const last = parts.pop();
  const target = parts.reduce((obj, key) => (obj[key] ||= {}), object);
  target[last] = clone(value);
}
const Delivery = {
  init: async () => {},
  findOne: () => query(state.delivery),
  findById: async () => clone(state.delivery),
  async findOneAndUpdate(filter, update) {
    if (update.$setOnInsert) {
      state.delivery ||= { _id: 'delivery-1', ...update.$setOnInsert,
        channels: clone(update.$setOnInsert.channels) || Object.fromEntries(['app', 'email', 'telegram'].map(name => [name, { status: 'pending' }])),
        leaseId: null, leaseUntil: null, notifiedAt: null };
      return clone(state.delivery);
    }
    if (state.delivery.leaseUntil && state.delivery.leaseUntil >= new Date()) return null;
    Object.entries(update.$set).forEach(([path, value]) => setPath(state.delivery, path, value));
    return clone(state.delivery);
  },
  async updateOne(filter, update) {
    if (filter.leaseId && filter.leaseId !== state.delivery.leaseId) return { matchedCount: 0 };
    for (const name of ['app', 'email', 'telegram']) {
      const expected = filter[`channels.${name}.status`];
      if (expected && !expected.$in.includes(state.delivery.channels[name].status)) return { matchedCount: 0 };
    }
    Object.entries(update.$set || {}).forEach(([path, value]) => setPath(state.delivery, path, value));
    return { matchedCount: 1 };
  },
};
const stubs = {
  '../models/ParkingFloor': {},
  '../models/SlotAuditLog': {
    findById: () => query(state.log),
    updateOne: async (filter, update) => { state.updates.push(update); return { matchedCount: 1 }; },
  },
  '../models/Slot': { findById: () => query(state.slot) },
  '../models/Session': { find: () => query(state.sessions), findById: () => query(state.original) },
  '../models/Booking': { find: () => query(state.bookings) },
  '../models/Vehicle': { find: () => query(state.vehicles) },
  '../models/User': {
    findById: id => { state.resolvedUserId = id; return query(state.user); },
    find: filter => query((state.accounts || [state.user]).filter(user => user.status === true && filter._id.$in.includes(user._id))),
  },
  '../models/UserDetail': {
    findOne: () => query(state.detail),
    find: filter => { state.phoneFilter = filter; return query(state.phoneProfiles); },
  },
  '../models/TelegramLink': { findOne: () => query(state.link) },
  '../models/ViolationNotificationDelivery': Delivery,
  './notificationService': { createForUser: async (userId, data) => {
    state.calls.app++;
    state.appRecipient = userId;
    state.notification = data;
    if (state.appError) throw state.appError;
    return { _id: 'notification-1', ...data };
  } },
  '../sockets/notificationSocket': { emitNotification: async () => { state.calls.push++; } },
  './expoPushNotificationService': { sendPushNotification: async () => { state.calls.push++; } },
  './telegramClient': { enabled: () => state.telegramEnabled, sendMessage: async (chatId, text) => {
    state.calls.telegram++;
    state.telegramText = text;
    if (state.telegramError) throw state.telegramError;
  } },
  './telegramProfileService': { matchesProfile: async link => Boolean(link && state.profileMatches) },
  '../utils/emailUtils': { createTransporter: () => ({ sendMail: async mail => {
    state.calls.email++;
    state.emailRecipient = mail.to;
    state.emailText = mail.text;
    if (state.emailBarrier) await state.emailBarrier;
    if (state.emailError) throw state.emailError;
  } }) },
};
const originalLoad = Module._load;
let service;
try {
  Module._load = function (request, parent, isMain) {
    return Object.hasOwn(stubs, request) ? stubs[request] : originalLoad.call(this, request, parent, isMain);
  };
  service = require('../services/violationNotificationService');
} finally { Module._load = originalLoad; }

const options = { staffId: 'staff-1', staffName: 'Staff', idempotencyKey: 'request-1234', io: {} };
test.beforeEach(() => { state = fixture(); });

test('a registered driver entering as walk-in receives warnings through the account matching the session phone', async () => {
  state.sessions[0].userId = null;
  state.sessions[0].phone = '+84 901 234 567';
  state.phoneProfiles = [{ userId: 'user-1', phone: '0901234567' }];
  const result = await service.getRecipient('log-1');
  assert.equal(state.phoneFilter.phone, '0901234567');
  assert.equal(result.recipient.id, 'user-1');
  assert.equal(result.recipient.matchedBy, 'SESSION_PHONE');
  assert.equal(result.recipient.email, state.user.email);
  assert.equal(result.vehicle.expectedSlot, 'A1');
  assert.ok(Object.values(result.channels).every(channel => channel.available));
  const delivery = await service.notify('log-1', options);
  assert.equal(state.appRecipient, 'user-1');
  assert.equal(state.emailRecipient, state.user.email);
  assert.ok(Object.values(delivery.channels).every(channel => channel.status === 'sent'));
  assert.equal(state.sessions[0].userId, null);
});

test('multiple active accounts matching a walk-in phone are rejected without sending', async () => {
  state.sessions[0].userId = null; state.sessions[0].phone = '0901234567';
  state.phoneProfiles = [{ userId: 'user-1', phone: '0901234567' }, { userId: 'user-2', phone: '0901234567' }];
  state.accounts = [state.user, { _id: 'user-2', status: true }];
  await assert.rejects(service.notify('log-1', options), /khớp nhiều tài khoản/);
  assert.equal(state.delivery, null);
  assert.equal(state.calls.app, 0);
});

test('an inactive phone-matched account leaves the walk-in in contact-only mode', async () => {
  state.sessions[0].userId = null; state.sessions[0].phone = '0901234567';
  state.phoneProfiles = [{ userId: 'user-1', phone: '0901234567' }];
  state.user.status = false;
  const result = await service.getRecipient('log-1');
  assert.equal(result.recipient.kind, 'WALK_IN');
  assert.equal(result.recipient.id, null);
  assert.equal(result.recipient.phone, '0901234567');
});

test('invalid session phones never trigger a broad account search', async () => {
  state.sessions[0].userId = null; state.sessions[0].phone = '123';
  const result = await service.getRecipient('log-1');
  assert.equal(result.recipient.id, null);
  assert.equal(state.phoneFilter, undefined);
});

test('phone matching is rechecked before dispatch if the account profile changes', async () => {
  state.sessions[0].userId = null; state.sessions[0].phone = '0901234567';
  state.phoneProfiles = [{ userId: 'user-1', phone: '0901234567' }];
  state.detail.phone = '0912345678';
  await assert.rejects(service.notify('log-1', options), /Số điện thoại tài khoản đã thay đổi/);
  assert.equal(state.delivery, null);
});

test('walk-in details retain session phone, assignment and check-in without inventing an account', async () => {
  state.sessions[0].userId = null;
  state.sessions[0].type = 'WALK_IN';
  state.sessions[0].phone = '0912345678';
  // A past vehicle registration is not proof that its owner is driving this guest session.
  state.vehicles = [{ owner: 'previous-owner' }];
  state.bookings = [{ userId: 'other-user', parkingSlot: 'B1' }];
  const result = await service.getRecipient('log-1');
  assert.equal(result.recipient.kind, 'WALK_IN');
  assert.equal(result.recipient.id, null);
  assert.equal(result.recipient.name, null);
  assert.equal(result.recipient.email, '');
  assert.equal(result.recipient.phone, '0912345678');
  assert.equal(result.vehicle.plate, '43B-204.08');
  assert.equal(result.vehicle.expectedSlot, 'A1');
  assert.equal(result.vehicle.actualSlot, 'A5');
  assert.deepEqual(result.vehicle.checkInTime, state.sessions[0].checkInTime);
  assert.equal(state.resolvedUserId, undefined);
  assert.ok(Object.values(result.channels).every(channel => !channel.available));
  await assert.rejects(service.notify('log-1', options), /Khách chưa có tài khoản/);
  assert.equal(state.delivery, null);
  assert.deepEqual(state.calls, { app: 0, email: 0, telegram: 0, push: 0 });
});

test('a walk-in without phone still returns vehicle details instead of a request error', async () => {
  state.sessions[0].userId = null;
  const result = await service.getRecipient('log-1');
  assert.equal(result.recipient.kind, 'WALK_IN');
  assert.equal(result.recipient.phone, '');
  assert.equal(result.vehicle.actualSlot, 'A5');
});

test('unidentified vehicles return limited observation details without the innocent slot assignment', async () => {
  state.sessions = []; state.original = null; state.log.sessionId = null;
  const result = await service.getRecipient('log-1');
  assert.equal(result.recipient.kind, 'UNIDENTIFIED');
  assert.equal(result.vehicle.expectedSlot, null);
  assert.equal(result.vehicle.actualSlot, 'A5');
  assert.equal(result.recipient.phone, '');
});

test('default English message uses the same formatted plates as the frontend', async () => {
  const frontend = await import('../../../frontend/src/utils/licensePlate.js');
  for (const plate of ['43B20408', '99A28096', '11A12345', '43AB1234', '43AB12345']) {
    const content = service.buildContent({ plate, actualSlot: 'C4', expectedSlot: 'A2', floorName: 'Tầng 1' });
    assert.ok(content.startsWith(`Vehicle ${frontend.formatLicensePlateDisplay(plate)} `));
    assert.match(content, /Floor 1/);
    assert.match(content, /Please move your vehicle/);
  }
});

test('staff-edited message is persisted and reused across all channels and retries', async () => {
  const message = 'Vehicle 43B-204.08: please return to A1. Contact staff if you need help.';
  state.emailError = new Error('Email rejected');
  await service.notify('log-1', { ...options, message });
  assert.equal(state.notification.content, message);
  assert.ok(state.emailText.includes(message));
  assert.ok(state.telegramText.includes(message));
  assert.equal(state.delivery.message, message);
  state.emailError = null;
  await service.notify('log-1', { ...options, message: 'Changed text must not replace the previous request.' });
  assert.ok(state.emailText.includes(message));
  assert.equal(state.calls.app, 1);
  assert.equal(state.calls.telegram, 1);
  const result = await service.getRecipient('log-1');
  assert.equal(result.content, message);
  assert.equal(result.delivery.message, message);
});

for (const channels of [['app'], ['email'], ['telegram'], ['app', 'email'], ['app', 'telegram'], ['email', 'telegram'], ['app', 'email', 'telegram']]) {
  test(`only sends selected channels: ${channels.join(', ')}`, async () => {
    const result = await service.notify('log-1', { ...options, channels });
    for (const name of ['app', 'email', 'telegram']) {
      assert.equal(state.calls[name], channels.includes(name) ? 1 : 0);
      assert.equal(result.channels[name].status, channels.includes(name) ? 'sent' : 'skipped');
    }
    assert.deepEqual(result.selectedChannels, channels);
    // A retry with another selection cannot send a previously unselected channel.
    await service.notify('log-1', { ...options, channels: ['app', 'email', 'telegram'] });
    for (const name of ['app', 'email', 'telegram']) assert.equal(state.calls[name], channels.includes(name) ? 1 : 0);
  });
}

test('invalid channel selections are rejected before dispatch', async () => {
  for (const channels of [[], ['sms'], ['app', 'app'], 'app', null]) {
    await assert.rejects(service.notify('log-1', { ...options, channels }), /valid delivery channel/);
  }
  assert.equal(state.delivery, null);
});

test('invalid custom messages are rejected before creating a delivery', async () => {
  for (const message of ['', '   ', 'x'.repeat(1501), { text: 'invalid' }]) {
    await assert.rejects(service.notify('log-1', { ...options, message }), /1 and 1500/);
  }
  assert.equal(state.delivery, null);
  assert.equal(state.calls.app, 0);
});

test('staff can manually resolve an AI error while retaining the physical occupancy and audit trail', async () => {
  const { resolveViolation } = require('../controllers/aiController');
  const Audit = require('../models/SlotAuditLog');
  const SlotModel = require('../models/Slot');
  const Maintenance = require('../models/SlotMaintenanceLog');
  const original = [Audit.findById, Audit.findByIdAndUpdate, SlotModel.findOne, SlotModel.updateOne, Maintenance.findOne];
  try {
    for (const occupied of [true, false]) {
      let auditUpdate; let slotUpdate;
      Audit.findById = async () => ({ floorId: 'floor-1' });
      Audit.findByIdAndUpdate = async (id, update) => { auditUpdate = update; };
      SlotModel.findOne = async () => ({ _id: 'slot-1', status: occupied ? 'occupied' : 'available', aiObservation: { occupied } });
      SlotModel.updateOne = async (filter, update) => { slotUpdate = update.$set; };
      Maintenance.findOne = async () => null;
      const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
      await resolveViolation({ body: { logId: 'log-1', slotCode: 'C4', floorId: 'floor-1', action: 'MANUAL_RESOLVE' }, user: { _id: 'staff-1', username: 'Reviewer' } }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(auditUpdate.status, 'RESOLVED');
      assert.equal(auditUpdate.resolutionAction, 'MANUAL_RESOLVE');
      assert.equal(auditUpdate.resolvedBy, 'staff-1');
      assert.equal(auditUpdate.resolverName, 'Reviewer');
      assert.ok(auditUpdate.resolvedAt instanceof Date);
      assert.match(auditUpdate.resolutionNote, /AI detection error/);
      assert.equal(slotUpdate.status, occupied ? 'occupied' : 'available');
      assert.equal(slotUpdate['aiObservation.isViolation'], false);
      assert.equal(slotUpdate['aiObservation.occupied'], undefined);
    }
  } finally {
    [Audit.findById, Audit.findByIdAndUpdate, SlotModel.findOne, SlotModel.updateOne, Maintenance.findOne] = original;
  }
});

test('matches only the complete normalized plate, not a similar vehicle', () => {
  const regex = service.plateRegex('43B20408');
  assert.ok(regex.test('43B-204.08'));
  assert.ok(!regex.test('43B-204.09'));
  assert.ok(!regex.test('143B-204.08'));
});

test('recipient contains profile information without exposing Telegram identifiers', async () => {
  const result = await service.getRecipient('log-1');
  assert.equal(result.recipient.name, 'Nguyễn An');
  assert.equal(result.recipient.phone, '0901234567');
  assert.equal(result.vehicle.expectedSlot, 'A1');
  assert.ok(result.channels.telegram.available);
  assert.ok(!JSON.stringify(result).includes('private-chat'));
});

test('does not notify the innocent owner of the occupied slot', async () => {
  state.log.sessionId = 'innocent-session';
  state.original = { _id: 'innocent-session', licensePlate: '99A00000', status: 'completed', checkOutTime: new Date() };
  await service.getRecipient('log-1');
  assert.equal(state.resolvedUserId, 'user-1');
});

test('ambiguous ownership is rejected before any channel sends', async () => {
  state.sessions.push({ _id: 'session-2', userId: 'another-user', licensePlate: '43B20408' });
  await assert.rejects(service.notify('log-1', options), /nhiều chủ xe/);
  assert.equal(state.calls.app + state.calls.email + state.calls.telegram, 0);
});

test('checkout, corrected position and replaced vehicle reject stale warnings', async () => {
  state.original.status = 'completed';
  await assert.rejects(service.getRecipient('log-1'), /đã kết thúc/);
  state = fixture(); state.slot.aiObservation.isViolation = false;
  await assert.rejects(service.getRecipient('log-1'), /trạng thái vi phạm/);
  state = fixture(); state.slot.aiObservation.detectedPlate = '99A00000';
  await assert.rejects(service.getRecipient('log-1'), /trạng thái vi phạm/);
});

test('unlinked, opted-out or stale Telegram profiles are unavailable', async () => {
  state.link = null;
  assert.equal((await service.getRecipient('log-1')).channels.telegram.available, false);
  state = fixture(); state.profileMatches = false;
  assert.equal((await service.getRecipient('log-1')).channels.telegram.available, false);
});

test('dispatches all channels to the resolved recipient and keeps the audit pending', async () => {
  const result = await service.notify('log-1', options);
  assert.deepEqual(state.calls, { app: 1, email: 1, telegram: 1, push: 1 });
  assert.equal(state.appRecipient, 'user-1');
  assert.equal(state.emailRecipient, 'driver@example.test');
  assert.equal(state.notification.type, 'VIOLATION');
  assert.ok(['app', 'email', 'telegram'].every(name => result.channels[name].status === 'sent'));
  assert.ok(result.notifiedAt);
  assert.equal(state.log.status, 'PENDING');
  assert.ok(state.updates.every(update => !Object.hasOwn(update.$set, 'status')));
});

test('another key or reopened modal cannot send successful channels again', async () => {
  await service.notify('log-1', options);
  await service.notify('log-1', { ...options, idempotencyKey: 'different-key' });
  assert.deepEqual(state.calls, { app: 1, email: 1, telegram: 1, push: 1 });
});

test('email failure does not block app/Telegram; retry sends only failed email', async () => {
  state.emailError = Object.assign(new Error('rejected'), { code: 'EAUTH' });
  const result = await service.notify('log-1', options);
  assert.equal(result.channels.email.status, 'failed');
  assert.equal(result.channels.app.status, 'sent');
  assert.equal(result.channels.telegram.status, 'sent');
  state.emailError = null;
  await service.notify('log-1', options);
  assert.deepEqual(state.calls, { app: 1, email: 2, telegram: 1, push: 1 });
});

test('unknown provider outcome is not automatically resent', async () => {
  state.telegramError = Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
  const result = await service.notify('log-1', options);
  assert.equal(result.channels.telegram.status, 'uncertain');
  state.telegramError = null;
  await service.notify('log-1', options);
  assert.equal(state.calls.telegram, 1);
});

test('missing email and Telegram are skipped while inbox still receives the warning', async () => {
  state.user.email = ''; state.link = null;
  const result = await service.notify('log-1', options);
  assert.equal(result.channels.app.status, 'sent');
  assert.equal(result.channels.email.status, 'skipped');
  assert.equal(result.channels.telegram.status, 'skipped');
});

test('a concurrent request cannot claim a delivery held by another request', async () => {
  let release;
  state.emailBarrier = new Promise(resolve => { release = resolve; });
  const first = service.notify('log-1', options);
  while (!state.calls.email) await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(service.notify('log-1', options), /đang được gửi/);
  release();
  await first;
  assert.equal(state.calls.email, 1);
});

test('unknown or unreadable plate blocks contact lookup instead of guessing', async () => {
  state.log.detectedPlate = null;
  await assert.rejects(service.getRecipient('log-1'), /Không đọc được biển số/);
});

test('a new check-in cannot reuse an earlier audit event', async () => {
  state.sessions[0].checkInTime = new Date('2026-12-10T06:00:00Z');
  await assert.rejects(service.notify('log-1', options), /phiên gửi xe mới/);
  assert.equal(state.calls.app, 0);
});

test('cancelled sessions cannot receive an alert from the ended parking visit', async () => {
  state.sessions = [];
  state.original.status = 'cancelled';
  await assert.rejects(service.getRecipient('log-1'), /đã kết thúc/);
});

test('falls back to a verified registered owner when no linked session or booking exists', async () => {
  state.sessions = []; state.original = null; state.log.sessionId = null;
  state.vehicles = [{ owner: 'registered-owner' }];
  await service.getRecipient('log-1');
  assert.equal(state.resolvedUserId, 'registered-owner');
});

test('an unknown walk-in without an account is blocked without guessing a recipient', async () => {
  state.sessions = []; state.original = null; state.log.sessionId = null;
  await assert.rejects(service.notify('log-1', options), /Khách chưa có tài khoản/);
});

test('an expired processing channel becomes uncertain while remaining channels continue', async () => {
  await Delivery.findOneAndUpdate({}, { $setOnInsert: {
    logId: 'log-1', recipientId: 'user-1', requestedBy: 'staff-1', idempotencyKey: 'previous-key',
  } });
  state.delivery.channels.app.status = 'processing';
  state.delivery.leaseUntil = new Date(Date.now() - 1000);
  const result = await service.notify('log-1', options);
  assert.equal(result.channels.app.status, 'uncertain');
  assert.equal(result.channels.email.status, 'sent');
  assert.equal(state.calls.app, 0);
});

test('uncertain inbox persistence is never automatically duplicated', async () => {
  state.appError = new Error('database write outcome unknown');
  const result = await service.notify('log-1', options);
  assert.equal(result.channels.app.status, 'uncertain');
  assert.equal(result.channels.email.status, 'sent');
  state.appError = null;
  await service.notify('log-1', options);
  assert.equal(state.calls.app, 1);
});

test('wrapped email provider timeouts remain uncertain', () => {
  assert.equal(service.channelFailure(new Error('Resend API error: timeout of 10000ms exceeded')).status, 'uncertain');
});

test('booking-only offender uses its own assignment instead of the innocent slot owner assignment', async () => {
  state.sessions = [];
  state.original = { _id: 'innocent-session', licensePlate: '99A00000', parkingSlot: 'A5', status: 'active' };
  state.log.sessionId = 'innocent-session'; state.log.expectedSlot = 'A5';
  state.bookings = [{ userId: 'user-1', parkingSlot: 'A1' }];
  const result = await service.getRecipient('log-1');
  assert.equal(result.vehicle.expectedSlot, 'A1');
  assert.match(result.content, /assigned space is A1/);
});

test('registered-only offender does not inherit the innocent occupied slot assignment', async () => {
  state.sessions = [];
  state.original = { _id: 'innocent-session', licensePlate: '99A00000', parkingSlot: 'A5', status: 'active' };
  state.log.sessionId = 'innocent-session'; state.log.expectedSlot = 'A5';
  state.vehicles = [{ owner: 'user-1' }];
  const result = await service.getRecipient('log-1');
  assert.equal(result.vehicle.expectedSlot, null);
  assert.ok(!result.content.includes('assigned space'));
});

const controller = require('../controllers/violationNotificationController');
function response() {
  return { statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; } };
}

test('controller rejects malformed audit ids and request keys before dispatch', async () => {
  let res = response();
  await controller.getRecipient({ params: { id: 'bad-id' } }, res);
  assert.equal(res.statusCode, 400);
  res = response();
  await controller.notify({ params: { id: '123456789012345678901234' }, body: { idempotencyKey: '<invalid>' } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(state.calls.app, 0);
});

test('controller never accepts recipient, email or chat id overrides from client', async () => {
  const originalNotify = service.notify;
  let received;
  try {
    service.notify = async (id, options) => { received = { id, options }; return { channels: {} }; };
    const res = response();
    await controller.notify({ params: { id: '123456789012345678901234' },
      body: { idempotencyKey: 'request-1234', recipientId: 'victim', email: 'victim@example.test', chatId: 'victim-chat' },
      user: { _id: 'staff-1', username: 'staff' }, app: { get: () => null },
    }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(Object.keys(received.options).sort(), ['idempotencyKey', 'io', 'staffId', 'staffName']);
    assert.equal(received.options.staffId, 'staff-1');
  } finally { service.notify = originalNotify; }
});

test('both new routes require authentication and reject customer role', async () => {
  const router = require('../routes/aiRoutes');
  const { protect } = require('../middlewares/authMiddleware');
  for (const path of ['/violation-logs/:id/recipient', '/violation-logs/:id/notify']) {
    const route = router.stack.find(layer => layer.route?.path === path).route;
    assert.equal(route.stack[0].handle, protect);
    const unauthenticated = response();
    await route.stack[0].handle({ headers: {} }, unauthenticated, () => assert.fail('Missing token was accepted'));
    assert.equal(unauthenticated.statusCode, 401);
    const forbidden = response();
    route.stack[1].handle({ user: { role: 'customer', _id: 'customer-1' } }, forbidden, () => assert.fail('Customer was accepted'));
    assert.equal(forbidden.statusCode, 403);
    for (const role of ['staff', 'admin']) {
      let accepted = false;
      route.stack[1].handle({ user: { role } }, response(), () => { accepted = true; });
      assert.ok(accepted);
    }
  }
});
