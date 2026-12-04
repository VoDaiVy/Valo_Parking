const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const User = require('../models/User');
const UserDetail = require('../models/UserDetail');
const Claim = require('../models/TelegramClaimToken');
const Program = require('../models/SpendRewardProgram');
const Voucher = require('../models/UserVoucher');
const EmailJob = require('../models/RewardEmailJob');
const UserNotification = require('../models/UserNotification');
const { consumeContact } = require('../services/telegramClaimService');
const { applySpend, saveProgram } = require('../services/spendRewardService');
const { validateProgram } = require('../services/spendRewardRules');

let replica;
before(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replica.getUri());
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
});
after(async () => {
  await mongoose.disconnect();
  await replica?.stop();
});

const createUser = (username) => User.create({ username, email: `${username}@example.com` });
const tier = { threshold: 10000, discountAmount: 3000, minimumAmount: 3000, recipientLimit: 2 };

test('quota validation allows unlimited and rejects invalid limits', () => {
  const check = (recipientLimit) => validateProgram({ enabled: true, revision: 0, tiers: [{ ...tier, recipientLimit }] });
  assert.equal(check(undefined).tiers[0].recipientLimit, null);
  assert.equal(check(2).tiers[0].recipientLimit, 2);
  for (const invalid of [0, -1, 1.5, '2', 1000001]) assert.throws(() => check(invalid), /Recipient limit/);
});

test('concurrent spending counts prior awards and respects the limit; a new month resets it', async () => {
  const july = new Date('2026-07-31T16:59:00Z');
  const august = new Date('2026-07-31T17:00:00Z');
  const users = await Promise.all(['quota-first', 'quota-next', 'quota-last'].map(createUser));
  await Program.create({ enabled: true, startsAt: july, tiers: [{ ...tier, recipientLimit: null }] });
  const award = (user, date) => applySpend({ userId: user.id, sourceKey: `${user.id}:${date.toISOString()}`, occurredAt: date, amount: 10000 }, date);
  const prior = await award(users[0], july);
  assert.ok(prior);
  await Voucher.updateOne({ _id: prior._id }, { $set: { status: 'used' } });
  await saveProgram({ enabled: true, revision: 0, tiers: [tier] });
  const results = await Promise.all(users.slice(1).map((user) => award(user, july)));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(await Voucher.countDocuments({ source: 'spending', rewardMonth: '2026-07' }), 2);
  const nextMonth = await Promise.all(users.map((user) => award(user, august)));
  assert.equal(nextMonth.filter(Boolean).length, 2);
  assert.equal(await Voucher.countDocuments({ source: 'spending', rewardMonth: '2026-08' }), 2);
});

test('WELCOME is issued once after matching a Telegram contact, with an email and in-app notification', async () => {
  const user = await createUser('welcome-customer');
  await UserDetail.create({ userId: user._id, phone: '0901234567' });
  const createLink = (id) => Claim.create({
    tokenHash: id, userId: user._id, purpose: 'link', recipientPhone: '0901234567',
    boundTelegramUserId: '123', boundChatId: '123', expiresAt: new Date(Date.now() + 600000),
  });
  const contact = (phone) => ({ from: { id: 123 }, chat: { id: 123, type: 'private' }, contact: { user_id: 123, phone_number: phone } });
  await createLink('welcome-first');
  assert.equal((await consumeContact(contact('0901234568'))).ok, false);
  assert.equal(await Voucher.countDocuments({ userId: user._id }), 0);
  const result = await consumeContact(contact('+84901234567'));
  assert.equal(result.ok, true);
  assert.match(result.text, /WELCOME/);
  const voucher = await Voucher.findOne({ userId: user._id, source: 'welcome' });
  assert.equal(voucher.benefitSnapshot.name, 'WELCOME');
  assert.equal(voucher.benefitSnapshot.discountAmount, 3000);
  assert.equal(voucher.expiresAt - voucher.redeemedAt, 30 * 86400000);
  assert.equal(await EmailJob.countDocuments({ voucherId: voucher._id }), 1);
  assert.equal(await UserNotification.countDocuments({ userId: user._id }), 1);
  await createLink('welcome-repeat');
  assert.equal((await consumeContact(contact('0901234567'))).ok, true);
  assert.equal(await Voucher.countDocuments({ userId: user._id, source: 'welcome' }), 1);
});
const Month = require('../models/SpendRewardMonth');
const Ledger = require('../models/SpendRewardLedger');
const { getLeaderboard } = require('../services/quarterlyLeaderboardService');

test('deleted accounts retain financial ownership, lose rewards, and cannot pass spending to a recreated account', async () => {
  const { deleteUser } = require('../controllers/adminController');
  const old = await createUser('reused-identity');
  const date = new Date('2026-10-01T00:00:00Z');
  await Program.updateOne({ _id: 'monthly' }, { $set: { enabled: true, startsAt: date, tiers: [{ ...tier, recipientLimit: null }] } });
  const event = { userId: old.id, sourceKey: `booking:${new mongoose.Types.ObjectId()}`, occurredAt: date, amount: 20000 };
  const voucher = await applySpend(event, date);
  assert.ok(voucher);
  // Use raw fixtures to focus on deletion behavior rather than unrelated payment validation.
  const fixtures = ['Booking', 'Session', 'Subscription', 'SubscriptionRenewal', 'MembershipEntitlementRenewal', 'WalletTransaction', 'Revenue'];
  const records = [];
  for (const name of fixtures) {
    const model = require(`../models/${name}`);
    const doc = { _id: new mongoose.Types.ObjectId(), userId: old._id, user: old._id, amount: 20000 };
    await model.collection.insertOne(doc);
    records.push({ model, doc });
  }
  let response;
  await deleteUser({ params: { id: old.id }, user: { _id: new mongoose.Types.ObjectId() } }, {
    status(code) { assert.equal(code, 200); return this; },
    json(value) { response = value; },
  }, (error) => { throw error; });
  assert.equal(response.success, true);
  assert.equal(await User.findById(old._id), null);
  assert.equal(await Month.countDocuments({ userId: old._id }), 0);
  assert.equal(await Ledger.countDocuments({ userId: old._id }), 1);
  assert.equal((await Voucher.findById(voucher._id)).status, 'revoked');
  assert.equal((await EmailJob.findOne({ voucherId: voucher._id })).status, 'cancelled');
  for (const { model, doc } of records) {
    const retained = await model.collection.findOne({ _id: doc._id });
    assert.ok(retained, `${model.modelName} payment history retained`);
    assert.equal(String(retained.userId), old.id);
  }
  const recreated = await createUser('reused-identity');
  assert.notEqual(recreated.id, old.id);
  await applySpend(event, date);
  assert.equal(await Month.countDocuments({ userId: old._id }), 0);
  await assert.rejects(applySpend({ ...event, userId: recreated.id }, date), /identity cannot change/);
  assert.equal(await Month.countDocuments({ userId: recreated._id }), 0);
  assert.equal((await getLeaderboard({ quarter: '2026-Q4', now: date })).leaders.some((row) => String(row.userId) === recreated.id), false);
  await applySpend({ ...event, userId: recreated.id, sourceKey: 'recreated-own-payment', amount: 3000 }, date);
  const row = (await getLeaderboard({ quarter: '2026-Q4', now: date })).leaders.find((entry) => String(entry.userId) === recreated.id);
  assert.equal(row.total, 3000);
});

test('ranking filters orphaned, inactive and invalid identities before Top 20 and recalculates after deletion, rename and refund', async () => {
  const date = new Date('2026-10-01T00:00:00Z');
  const users = await Promise.all(Array.from({ length: 22 }, (_, i) => createUser(`ranking-${String(i).padStart(2, '0')}`)));
  await Month.insertMany(users.map((user, i) => ({ userId: user._id, month: '2026-10', total: 100000 - i * 1000 })));
  await Month.create({ userId: new mongoose.Types.ObjectId(), month: '2026-10', total: 999999 });
  await Month.collection.insertOne({ userId: null, month: '2026-10', total: 999999 });
  await Month.collection.insertOne({ userId: users[3].id, month: '2026-10', total: 999999 });
  await User.updateOne({ _id: users[0]._id }, { $set: { status: false } });
  await User.deleteOne({ _id: users[1]._id });
  await User.updateOne({ _id: users[2]._id }, { $set: { username: 'renamed-ranking' } });
  let leaders = (await getLeaderboard({ quarter: '2026-Q4', now: date })).leaders;
  assert.equal(leaders.length, 20);
  assert.equal(String(leaders[0].userId), users[2].id);
  assert.equal(leaders[0].username, 'renamed-ranking');
  assert.equal(leaders[0].total, 98000);
  assert.equal(leaders[0].rank, 1);
  assert.equal(String(leaders[19].userId), users[21].id);
  const event = { userId: users[21].id, sourceKey: 'ranking-refund', occurredAt: date, amount: 50000 };
  await applySpend(event, date);
  leaders = (await getLeaderboard({ quarter: '2026-Q4', now: date })).leaders;
  assert.equal(String(leaders[0].userId), users[21].id);
  await applySpend({ ...event, amount: 0 }, date);
  leaders = (await getLeaderboard({ quarter: '2026-Q4', now: date })).leaders;
  assert.equal(String(leaders[0].userId), users[2].id);
  assert.equal(leaders[19].total, 79000);
});
