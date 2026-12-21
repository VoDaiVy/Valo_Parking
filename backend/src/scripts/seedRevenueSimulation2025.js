#!/usr/bin/env node
'use strict';

// Default: read-only dry-run. No server, scheduler, save hooks or external providers.
// node src/scripts/seedRevenueSimulation2025.js --dry-run
// After target approval: --apply --database=<exact-name> --manifest=<dry-run manifest> --offline-confirmed
// Undo that batch:       --rollback --database=<exact-name> --manifest=<same manifest> --offline-confirmed
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const BATCH = 'valo-revenue-simulation-2025-v1';
const HOUR = 3600000, DAY = 24 * HOUR;
const START = new Date('2025-01-01T00:00:00+07:00');
const END = new Date('2026-01-01T00:00:00+07:00');
const MODEL_NAMES = ['User', 'Vehicle', 'Wallet', 'Booking', 'BookingService', 'Session',
  'Subscription', 'SubscriptionRenewal', 'MembershipEntitlementRenewal',
  'MembershipSlotEntitlement', 'MembershipEntitlementTransfer', 'WalletTransaction', 'Revenue'];
const models = Object.fromEntries(MODEL_NAMES.map(name => [name, require(`../models/${name}`)]));
const PricingConfig = require('../models/PricingConfig');
const Slot = require('../models/Slot');
const ParkingFloor = require('../models/ParkingFloor');
const Service = require('../models/Service');
const TicketPackage = require('../models/TicketPackage');
const { calculatePrice } = require('../services/pricingEngine');
const { calculateBookingFinancialSummary } = require('../services/bookingFinancialService');
const statistics = require('../services/statisticsService');
const { getPackageDurationDays } = require('../utils/ticketPackageRules');
const hash = value => crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const id = (kind, key) => new mongoose.Types.ObjectId(hash(`${BATCH}:${kind}:${key}`).slice(0, 24));
const date = (month, day, hour = 0) => new Date(Date.UTC(2025, month, day, hour - 7));
const addDays = (value, days) => new Date(+value + days * DAY);
const monthKey = value => new Date(+new Date(value) + 7 * HOUR).toISOString().slice(0, 7);
const fingerprint = () => hash(`${mongoose.connection.host}/${mongoose.connection.name}`);
const canonical = value => {
  if (value instanceof Date) return value.toISOString();
  if (value instanceof mongoose.Types.ObjectId) return String(value);
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
};
const digest = value => hash(canonical(value));
function rng() {
  let seed = 20250101;
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
}
function saveManifest(filename, manifest) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temp = `${filename}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(manifest, null, 2), { flag: 'wx' });
  fs.renameSync(temp, filename);
}
function payloadHash(manifest) {
  return digest({ batch: manifest.batch, targetFingerprint: manifest.targetFingerprint,
    dependencies: manifest.dependencies, records: manifest.records, report: manifest.report });
}

async function readContext() {
  const [pricing, floors, allSlots, services, packages] = await Promise.all([
    PricingConfig.findOne({ isActive: true }).sort({ createdAt: -1 }).lean(),
    ParkingFloor.find({ status: { $nin: ['draft', 'archived'] }, acceptsBookings: { $ne: false } }).lean(),
    Slot.find({ retired: { $ne: true }, status: { $ne: 'maintenance' } }).sort({ _id: 1 }).lean(),
    Service.find({ isActive: true, price: { $gte: 1000 } }).sort({ _id: 1 }).lean(),
    TicketPackage.find({ isActive: true, type: 'monthly', price: { $gte: 1000 } }).sort({ _id: 1 }).lean(),
  ]);
  assert(pricing?.timeBlocks?.length, 'An active DB pricing configuration is required; no fallback pricing.');
  const floorIds = new Set(floors.map(f => String(f._id)));
  const slots = allSlots.filter(s => floorIds.has(String(s.floorID))
    && ['slot', 'standard', 'hourly', 'slot-standard'].includes(s.slotType));
  assert(slots.length >= 8, 'At least eight compatible standard car spaces are required.');
  assert(services.length, 'An active priced service is required.');
  const pkg = packages.find(p => getPackageDurationDays(p) === 30);
  assert(pkg, 'An active 30-day monthly package is required.');
  // Record exactly the existing documents we reference; they will never be updated.
  const dependencies = [
    { model: 'PricingConfig', id: String(pricing._id), hash: digest(pricing) },
    ...floors.map(x => ({ model: 'ParkingFloor', id: String(x._id), hash: digest(x) })),
    ...slots.map(x => ({ model: 'Slot', id: String(x._id), hash: digest(x) })),
    ...services.map(x => ({ model: 'Service', id: String(x._id), hash: digest(x) })),
    { model: 'TicketPackage', id: String(pkg._id), hash: digest(pkg) },
  ];
  return { pricing, slots, services, pkg, dependencies };
}

async function generate(context) {
  const { pricing, slots, services, pkg } = context;
  const random = rng();
  const records = Object.fromEntries(MODEL_NAMES.map(name => [name, []]));
  const put = (model, key, time, fields) => {
    const doc = { _id: id(model, key), createdAt: time, updatedAt: time, ...fields };
    records[model].push(doc); return doc;
  };
  const people = [];
  for (let n = 0; n < 128; n++) {
    const time = START;
    const user = put('User', n, time, { username: `sim25_${String(n).padStart(3, '0')}`,
      email: `sim25-${n}@revenue-simulation.invalid`, role: 'customer', status: false,
      isEmailVerified: false, expoPushTokens: [] });
    const vehicle = put('Vehicle', n, time, { owner: user._id, licensePlate: `99ZZ${String(10000 + n)}`,
      vehicleType: 'car', brand: 'Simulation', model: '2025 historical scenario', status: 'approved', isDefault: false });
    const wallet = put('Wallet', n, time, { userId: user._id, balance: 0, totalTopUp: 0,
      totalSpent: 0, totalRefunded: 0, status: 'frozen' });
    people.push({ user, vehicle, wallet });
  }
  const ledger = (person, key, time, type, amount, source, sourceId) => put('WalletTransaction', key, time, {
    userId: person.user._id, walletId: person.wallet._id, type, amount, status: 'COMPLETED',
    balanceBefore: 0, balanceAfter: 0, refSource: source, refSourceId: sourceId,
    idempotencyKey: `${BATCH}:${key}`, description: `[SIMULATION 2025] ${type} ${source}`,
  });
  const memberSessions = (key, slot, person, subscription, entitlement, start, end) => {
    for (let day = 2; day <= 27; day += 5) {
      const checkIn = addDays(start, day);
      checkIn.setUTCHours(2, 0, 0, 0); // 09:00 Vietnam
      if (checkIn >= end || checkIn >= END) continue;
      const checkOut = new Date(+checkIn + 2 * HOUR);
      put('Session', `member:${key}:${day}`, checkOut, { licensePlate: person.vehicle.licensePlate,
        userId: person.user._id, vehicleId: person.vehicle._id, subscriptionId: subscription._id,
        entitlementId: entitlement._id, type: 'SUBSCRIPTION', source: 'staff_manual', vehicleType: 'car',
        status: 'completed', paymentStatus: 'paid', floorId: slot.floorID, parkingSlot: slot.slotNumber,
        checkInTime: checkIn, checkOutTime: checkOut, expectedDurationHours: 2, totalPrice: 0, settledPaidAmount: 0 });
    }
  };
  // Four rotating spaces cover monthly subscriptions, including short month overlaps.
  // A fifth space covers quarterly purchase -> subscription renewal -> entitlement renewal.
  for (let month = 0; month < 12; month++) {
    const slot = slots[month % 4], owner = people[month * 2], recipient = people[month * 2 + 1];
    const start = date(month, 1, 1), expiry = addDays(start, 30), transferred = date(month, 16, 10);
    const sub = put('Subscription', `monthly:${month}`, start, { user: owner.user._id,
      ticketPackage: pkg._id, amount: pkg.price, paymentMethod: 'wallet', paymentStatus: 'paid', status: 'expired',
      orderCode: 202500000000 + month, validFrom: start, expireAt: expiry, activatedAt: start,
      slots: [{ _id: id('subscription-slot', month), vehicleId: owner.vehicle._id, floorId: slot.floorID, slotCode: slot.slotNumber }],
      rewardPayments: [{ _id: id('reward', month), orderCode: 202500000000 + month, userId: owner.user._id, amount: pkg.price, paidAt: start }],
      idempotencyKey: `${BATCH}:purchase:${month}`, expiryNotificationPending: false, expireWarningSent: true });
    ledger(owner, `purchase:${month}`, start, 'PAYMENT', pkg.price, 'subscription', sub._id);
    const original = put('MembershipSlotEntitlement', `monthly:${month}`, start, { ownerId: owner.user._id,
      vehicleId: owner.vehicle._id, sourceSubscriptionId: sub._id, slotId: slot._id, floorId: slot.floorID,
      slotCode: slot.slotNumber, packageId: pkg._id, validFrom: start, expireAt: expiry,
      status: 'transferred', unitAmount: pkg.price, transferCount: 0 });
    const remainingValue = Math.floor(pkg.price * ((expiry - transferred) / (expiry - start)) / 1000) * 1000;
    const askingPrice = Math.floor(remainingValue * 0.8 / 1000) * 1000;
    const fee = remainingValue * 0.05;
    const transferId = id('MembershipEntitlementTransfer', month);
    const incoming = ledger(owner, `transfer-in:${month}`, transferred, 'TRANSFER_IN', askingPrice, 'membership_transfer', transferId);
    const outgoing = ledger(recipient, `transfer-out:${month}`, transferred, 'TRANSFER_OUT', askingPrice, 'membership_transfer', transferId);
    const feeTx = ledger(recipient, `transfer-fee:${month}`, transferred, 'TRANSFER_FEE', fee, 'membership_transfer', transferId);
    put('MembershipEntitlementTransfer', month, transferred, { entitlementId: original._id,
      fromUserId: owner.user._id, toUserId: recipient.user._id, mode: 'DIRECT', status: 'COMPLETED',
      reason: '[SIMULATION 2025] Historical membership transfer', remainingValue, askingPrice, transferFee: fee,
      priceSnapshot: { remainingValue, askingPrice, transferFee: fee, totalDue: askingPrice + fee, calculatedAt: transferred },
      acceptedAt: transferred, approvedAt: transferred, completedAt: transferred,
      recipientWalletTransactionId: outgoing._id, senderWalletTransactionId: incoming._id, feeWalletTransactionId: feeTx._id });
    // The real transfer flow changes ownership of the SAME entitlement.
    // A second document would violate (sourceSubscriptionId, slotId) uniqueness.
    Object.assign(original, { ownerId: recipient.user._id, vehicleId: recipient.vehicle._id,
      status: 'expired', transferCount: 1, updatedAt: transferred, vehicleBindingFrom: transferred });
    const received = original;
    // Ownership intervals, rather than current entitlement status, determine historic visits.
    memberSessions(`from:${month}`, slot, owner, sub, original, start, transferred);
    memberSessions(`to:${month}`, slot, recipient, sub, received, transferred, expiry);
  }
  for (let quarter = 0; quarter < 4; quarter++) {
    const person = people[24 + quarter], slot = slots[4], start = date(quarter * 3, 1, 1);
    const expiry = addDays(start, 90), subscriptionId = id('Subscription', `chain:${quarter}`);
    const entitlementId = id('MembershipSlotEntitlement', `chain:${quarter}`);
    const sub = put('Subscription', `chain:${quarter}`, start, { user: person.user._id, ticketPackage: pkg._id,
      slots: [{ _id: id('chain-slot', quarter), vehicleId: person.vehicle._id, floorId: slot.floorID, slotCode: slot.slotNumber }],
      amount: pkg.price, orderCode: 202500000100 + quarter, paymentMethod: 'wallet', paymentStatus: 'paid', status: 'expired',
      validFrom: start, expireAt: expiry, activatedAt: start, renewalCount: 2, lastRenewedAt: addDays(start, 55),
      rewardPayments: [{ _id: id('chain-reward', quarter), orderCode: 202500000100 + quarter, userId: person.user._id, amount: pkg.price, paidAt: start }],
      idempotencyKey: `${BATCH}:chain:${quarter}`, expireWarningSent: true });
    ledger(person, `chain-purchase:${quarter}`, start, 'PAYMENT', pkg.price, 'subscription', subscriptionId);
    put('MembershipSlotEntitlement', `chain:${quarter}`, start, { ownerId: person.user._id, vehicleId: person.vehicle._id,
      sourceSubscriptionId: sub._id, slotId: slot._id, floorId: slot.floorID, slotCode: slot.slotNumber,
      packageId: pkg._id, validFrom: start, expireAt: expiry, unitAmount: pkg.price, status: 'expired' });
    for (let renewal = 1; renewal <= 2; renewal++) {
      const model = renewal === 1 ? 'SubscriptionRenewal' : 'MembershipEntitlementRenewal';
      const key = `${quarter}:${renewal}`, paidAt = addDays(start, renewal * 30 - 5);
      const renewalId = id(model, key);
      const tx = ledger(person, `renewal:${key}`, paidAt, 'PAYMENT', pkg.price,
        renewal === 1 ? 'subscription_renewal' : 'membership_entitlement_renewal', renewalId);
      put(model, key, paidAt, { subscriptionId: sub._id, sourceSubscriptionId: sub._id, entitlementId,
        userId: person.user._id, status: 'paid', paymentMethod: 'wallet', amount: pkg.price,
        walletTransactionId: tx._id, idempotencyKey: `${BATCH}:renewal:${key}`,
        oldExpireAt: addDays(start, renewal * 30), newExpireAt: addDays(start, (renewal + 1) * 30),
        paidAt, paymentConfirmedAt: paidAt, notificationPending: false,
        packageSnapshot: { id: pkg._id, name: pkg.name, type: pkg.type, price: pkg.price },
        entitlementSnapshot: { entitlementId, slotId: slot._id, floorId: slot.floorID, slotCode: slot.slotNumber } });
    }
  }
  const dailySlots = slots.slice(5);
  const season = [0.38, 0.28, 0.43, 0.48, 0.52, 0.61, 0.65, 0.57, 0.46, 0.51, 0.58, 0.70];
  for (let day = new Date(START), dayIndex = 0; day < END; day = addDays(day, 1), dayIndex++) {
    const local = new Date(+day + 7 * HOUR), month = local.getUTCMonth();
    const weekend = [0, 6].includes(local.getUTCDay());
    const probability = season[month] * (weekend ? 0.78 : 1) * (0.85 + random() * 0.3);
    for (let wave = 0; wave < 2; wave++) for (let lane = 0; lane < dailySlots.length; lane++) {
      if (random() > probability) continue;
      const slot = dailySlots[lane], person = people[32 + (lane + wave * dailySlots.length + dayIndex * 7) % 96];
      const start = new Date(+day + (8 + wave * 7) * HOUR + Math.floor(random() * 40) * 60000);
      const end = new Date(+start + (60 + Math.floor(random() * 120)) * 60000);
      const key = `${dayIndex}:${wave}:${lane}`;
      const quote = await calculatePrice(start, end, true, pricing);
      const parking = quote.finalTotal;
      assert(Number.isSafeInteger(parking) && parking >= 1000, 'Configured parking fee is not a valid wallet amount.');
      const isBooking = random() < 0.64;
      const compatibleServices = services.filter(service => service.timeCost * 60000 <= end - start);
      const service = isBooking && random() < 0.18 ? compatibleServices[Math.floor(random() * compatibleServices.length)] : null;
      const serviceAmount = service ? service.price : 0, total = parking + serviceAmount;
      let booking = null;
      if (isBooking) {
        const paidAt = new Date(+start - HOUR);
        booking = put('Booking', key, paidAt, { userId: person.user._id, vehicleId: person.vehicle._id,
          licensePlate: person.vehicle.licensePlate, floorId: slot.floorID, parkingSlot: slot.slotNumber,
          scheduledStart: start, scheduledEnd: end, durationHours: (end - start) / HOUR,
          prepaidAmount: total, paymentMethod: 'wallet', status: 'COMPLETED', paidAt,
          completedAt: end, updatedAt: end, idempotencyKey: `${BATCH}:booking:${key}`,
          paymentBreakdownSnapshot: { parkingAmount: parking, serviceAmount, totalAmount: total, source: 'calculated' } });
        if (service) put('BookingService', key, end, { bookingId: booking._id, serviceId: service._id,
          serviceName: service.name, price: serviceAmount, timeCost: service.timeCost, status: 'done' });
        ledger(person, `booking:${key}`, paidAt, 'PAYMENT', total, 'booking', booking._id);
      }
      const session = put('Session', key, start, { userId: person.user._id, vehicleId: person.vehicle._id,
        licensePlate: person.vehicle.licensePlate, type: isBooking ? 'BOOKING' : 'WALK_IN',
        source: isBooking ? 'app_booking' : 'staff_manual', vehicleType: 'car', status: 'completed',
        paymentStatus: 'paid', bookingId: booking?._id || null, floorId: slot.floorID, parkingSlot: slot.slotNumber,
        checkInTime: start, checkOutTime: end, expectedDurationHours: (end - start) / HOUR,
        totalPrice: total, settledPaidAmount: total, pricingBreakdown: quote, updatedAt: end });
      if (!isBooking) {
        ledger(person, `parking:${key}`, end, 'PAYMENT', parking, 'parking', session._id);
        put('Revenue', key, end, { type: 'PARKING', sourceModel: 'Session', sourceId: session._id,
          userId: person.user._id, amount: parking, metadata: { simulationBatch: BATCH, paymentMethod: 'wallet' } });
      }
    }
  }
  // Top-ups are synthetic funding, not revenue. Replay each wallet chronologically.
  for (const person of people) {
    const transactions = records.WalletTransaction.filter(t => String(t.userId) === String(person.user._id))
      .sort((a, b) => a.createdAt - b.createdAt || String(a._id).localeCompare(String(b._id)));
    const debits = transactions.filter(t => ['PAYMENT', 'TRANSFER_OUT', 'TRANSFER_FEE'].includes(t.type)).reduce((n, t) => n + t.amount, 0);
    const funding = Math.max(1000, Math.ceil(debits / 1000) * 1000);
    const topup = ledger(person, `funding:${person.user._id}`, START, 'TOP_UP', funding, null, null);
    let balance = funding, spent = 0;
    topup.balanceBefore = 0; topup.balanceAfter = funding;
    for (const tx of transactions) {
      tx.balanceBefore = balance;
      if (tx.type === 'TRANSFER_IN') balance += tx.amount;
      else { balance -= tx.amount; spent += tx.amount; }
      assert(balance >= 0, 'Synthetic wallet would be overdrawn.'); tx.balanceAfter = balance;
    }
    Object.assign(person.wallet, { balance, totalTopUp: funding, totalSpent: spent,
      updatedAt: transactions.at(-1)?.createdAt || START });
  }
  return records;
}

async function validatePlan(records, context) {
  const known = new Map(Object.entries(records).map(([name, rows]) => [name, new Set(rows.map(d => String(d._id)))]));
  for (const dep of context.dependencies) {
    if (!known.has(dep.model)) known.set(dep.model, new Set()); known.get(dep.model).add(dep.id);
  }
  // validateSync deliberately avoids all middleware, including hooks that write or notify.
  for (const [name, rows] of Object.entries(records)) {
    const Model = models[name];
    for (let i = 0; i < rows.length; i++) {
      const doc = new Model(rows[i]); const error = doc.validateSync();
      assert(!error, `${name}: schema validation failed: ${error?.message}`);
      rows[i] = doc.toObject({ virtuals: false, versionKey: false });
      // No document save hooks: snapshots, dates and IDs are explicitly supplied.
      rows[i].__simulation = { batch: BATCH, version: 1 };
      const checkReferences = (schema, value) => {
        for (const [field, type] of Object.entries(schema.paths)) {
          const nested = fieldValue(value, field), ref = type.options.ref;
          if (ref && nested && known.has(ref)) assert(known.get(ref).has(String(nested)), `${name}.${field}: dangling reference`);
          if (type.schema && nested) for (const item of Array.isArray(nested) ? nested : [nested]) checkReferences(type.schema, item);
        }
      };
      checkReferences(Model.schema, doc.toObject({ virtuals: false }));
    }
  }
  const noOverlap = (rows, key) => {
    const groups = new Map();
    for (const row of rows) { const k = key(row); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(row); }
    let peak = 0;
    for (const group of groups.values()) {
      group.sort((a, b) => a.checkInTime - b.checkInTime);
      for (let i = 1; i < group.length; i++) assert(group[i].checkInTime >= group[i - 1].checkOutTime, 'Overlapping parking/vehicle intervals.');
    }
    const events = rows.flatMap(r => [[+r.checkInTime, 1], [+r.checkOutTime, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let current = 0; for (const [, delta] of events) { current += delta; peak = Math.max(peak, current); }
    return peak;
  };
  const peak = noOverlap(records.Session, s => `${s.floorId}:${s.parkingSlot}`);
  noOverlap(records.Session, s => String(s.vehicleId));
  assert(peak <= context.slots.length, 'Physical capacity exceeded.');
  for (const session of records.Session) {
    assert(session.checkInTime >= START && session.checkOutTime < END, 'Session outside 2025.');
    if (session.bookingId) assert(!records.Revenue.some(r => String(r.sourceId) === String(session._id)), 'Booking double counted as parking revenue.');
  }
  const months = Array.from({ length: 12 }, (_, n) => ({ month: `2025-${String(n + 1).padStart(2, '0')}`,
    bookingRevenue: 0, serviceRevenue: 0, packageRevenue: 0, membershipTransferFees: 0, parkingRevenue: 0, totalRevenue: 0, paymentCount: 0 }));
  const bucket = time => { const row = months.find(m => m.month === monthKey(time)); assert(row, 'Revenue date outside 2025'); return row; };
  const financial = new Map(records.Booking.map(b => [String(b._id), calculateBookingFinancialSummary(b)]));
  for (const booking of records.Booking) {
    const result = statistics._private.calculatePlatformBookingRevenue([booking], financial);
    const row = bucket(booking.completedAt); row.bookingRevenue += result.bookingRevenue; row.serviceRevenue += result.serviceRevenue;
  }
  for (const sub of records.Subscription) bucket(sub.rewardPayments[0].paidAt).packageRevenue += sub.amount;
  for (const renewal of [...records.SubscriptionRenewal, ...records.MembershipEntitlementRenewal]) bucket(renewal.paidAt).packageRevenue += renewal.amount;
  for (const tx of records.WalletTransaction) {
    if (tx.type === 'TRANSFER_FEE') bucket(tx.createdAt).membershipTransferFees += tx.amount;
    if (['PAYMENT', 'TRANSFER_FEE'].includes(tx.type)) bucket(tx.createdAt).paymentCount++;
  }
  for (const rev of records.Revenue) bucket(rev.createdAt).parkingRevenue += rev.amount;
  for (const row of months) {
    row.totalRevenue = row.bookingRevenue + row.serviceRevenue + row.packageRevenue + row.membershipTransferFees + row.parkingRevenue;
    assert(row.totalRevenue > 0, 'A month has no revenue.');
  }
  const totalRevenue = months.reduce((n, row) => n + row.totalRevenue, 0);
  const paid = records.WalletTransaction.filter(t => ['PAYMENT', 'TRANSFER_FEE'].includes(t.type)).reduce((n, t) => n + t.amount, 0);
  assert.equal(paid, totalRevenue, 'Ledger does not reconcile with analytics sources.');
  return { counts: Object.fromEntries(Object.entries(records).map(([name, rows]) => [name, rows.length])),
    recordCount: Object.values(records).reduce((n, rows) => n + rows.length, 0), months, totalRevenue,
    capacity: context.slots.length, reservedMembershipSpaces: 5, peakConcurrentSessions: peak,
    pricingAssumption: 'Current DB pricing applied to synthetic 2025, not historical real rates',
    checks: ['schema', 'references', 'slot/vehicle non-overlap', 'capacity', 'wallet replay', 'five-source reconciliation', '12 months'],
  };
}

const fieldValue = (row, field) => field.split('.').reduce((value, key) => value?.[key], row);
function matchesPartial(row, expression) {
  return Object.entries(expression || {}).every(([key, condition]) => {
    if (key === '$and') return condition.every(part => matchesPartial(row, part));
    if (key === '$or') return condition.some(part => matchesPartial(row, part));
    const value = fieldValue(row, key);
    if (condition && typeof condition === 'object' && !(condition instanceof mongoose.Types.ObjectId)) {
      return Object.entries(condition).every(([operator, operand]) => {
        if (operator === '$exists') return (value !== undefined) === operand;
        if (operator === '$eq') return String(value) === String(operand);
        if (operator === '$in') return operand.some(item => String(value) === String(item));
        if (operator === '$type') return operand === 'string' ? typeof value === 'string'
          : operand === 'objectId' ? value instanceof mongoose.Types.ObjectId : operand === 'number' ? typeof value === 'number' : false;
        throw new Error('Unsupported partial unique index operator');
      });
    }
    return String(value) === String(condition);
  });
}
async function checkUniqueIndexes(manifest) {
  for (const [name, rows] of Object.entries(manifest.records)) {
    const Model = models[name];
    let indexes;
    try { indexes = await Model.collection.indexes(); }
    catch (error) { if (error.code === 26) indexes = []; else throw error; }
    // Validate declared indexes too, even when a target collection has not been created.
    const declared = Model.schema.indexes().map(([key, options]) => ({ key, ...options }));
    const checked = new Set();
    for (const index of [...indexes, ...declared].filter(index => index.unique)) {
      if (index.key._id) continue;
      const signature = digest({ key: index.key, partial: index.partialFilterExpression, sparse: index.sparse });
      if (checked.has(signature)) continue; checked.add(signature);
      const fields = Object.keys(index.key), keys = new Set(), queries = [];
      for (const row of rows) {
        if (!matchesPartial(row, index.partialFilterExpression)) continue;
        const values = fields.map(field => fieldValue(row, field));
        if (index.sparse && values.every(value => value === undefined)) continue;
        assert(!values.some(Array.isArray), 'Multikey unique index requires explicit support.');
        const key = digest(values.map(value => value ?? null));
        assert(!keys.has(key), `${name}: duplicate unique key inside seed payload.`); keys.add(key);
        queries.push(Object.fromEntries(fields.map((field, i) => [field, values[i] ?? null])));
      }
      for (let i = 0; i < queries.length; i += 400) {
        const query = { $and: [{ $or: queries.slice(i, i + 400) }, index.partialFilterExpression || {}] };
        const collisions = await Model.collection.find(query, { projection: { _id: 1 } }).toArray();
        const owned = new Set(rows.map(row => String(row._id)));
        assert(collisions.every(doc => owned.has(String(doc._id))), `${name}: unique key collides with existing data.`);
      }
    }
  }
}
async function guardInboundReferences(manifest, collectionNames, session) {
  // Rollback ONLY: inspect inbound references, including unknown nested fields/collections.
  // Fail closed if any non-batch document now refers to a simulation ID. Never log documents.
  // Run offline to prevent new references racing this snapshot (there are no MongoDB FKs).
  const allIds = new Set(Object.values(manifest.records).flat().map(row => String(row._id)));
  const owned = new Map(Object.entries(manifest.records).map(([name, rows]) =>
    [models[name].collection.name, new Set(rows.map(row => String(row._id)))]));
  const referencesSeed = value => {
    if (value instanceof mongoose.Types.ObjectId || typeof value === 'string') return allIds.has(String(value));
    if (Array.isArray(value)) return value.some(referencesSeed);
    if (value && typeof value === 'object' && !(value instanceof Date)) return Object.values(value).some(referencesSeed);
    return false;
  };
  for (const name of collectionNames) {
    const cursor = mongoose.connection.db.collection(name).find({}, { session });
    for await (const doc of cursor) {
      if (owned.get(name)?.has(String(doc._id))) continue;
      assert(!referencesSeed(doc), 'External references to seed records found; rollback refused.');
    }
  }
}

async function inspect(manifest) {
  let existing = 0, total = 0;
  for (const [name, rows] of Object.entries(manifest.records)) {
    total += rows.length;
    const found = await models[name].collection.find({ _id: { $in: rows.map(r => new mongoose.Types.ObjectId(r._id)) } }).toArray();
    const expected = new Map(rows.map(r => [String(r._id), digest(r)]));
    for (const doc of found) assert.equal(digest(doc), expected.get(String(doc._id)), `${name}: existing seed record changed; refuse to overwrite/delete.`);
    existing += found.length;
  }
  assert(existing === 0 || existing === total, 'Partial batch found; refusing mutation.');
  return existing === total ? 'already-applied' : 'not-applied';
}
function hydrate(name, rows) {
  // Casting only; do not run defaults/hooks or regenerate historical dates on apply.
  return rows.map(row => {
    const result = new models[name](row).toObject({ virtuals: false, versionKey: false });
    result.__simulation = row.__simulation; return result;
  });
}
async function mutate(manifest, mode) {
  const typed = { ...manifest, records: Object.fromEntries(Object.entries(manifest.records).map(([n, rows]) => [n, hydrate(n, rows)])) };
  assert.equal(payloadHash(typed), manifest.payloadHash, 'Manifest payload is not reproducible.');
  const state = await inspect(typed);
  if ((mode === 'apply' && state === 'already-applied') || (mode === 'rollback' && state === 'not-applied')) return state;
  const collectionNames = mode === 'rollback'
    ? (await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name).filter(n => !n.startsWith('system.')) : [];
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // Same checks in the transaction close the preflight/write race.
      for (const [name, rows] of Object.entries(typed.records)) {
        const ids = rows.map(r => r._id);
        if (mode === 'apply') {
          assert.equal(await models[name].collection.countDocuments({ _id: { $in: ids } }, { session }), 0, 'Duplicate batch.');
          for (let i = 0; i < rows.length; i += 500) await models[name].collection.insertMany(rows.slice(i, i + 500), { session, ordered: true });
        }
      }
      if (mode === 'rollback') {
        await guardInboundReferences(typed, collectionNames, session);
        // Abort if any owned record changed since dry-run, before deleting anything.
        for (const [name, rows] of Object.entries(typed.records)) {
          const found = await models[name].collection.find({ _id: { $in: rows.map(r => r._id) } }, { session }).toArray();
          assert.equal(found.length, rows.length, 'Partial rollback batch.');
          const expected = new Map(rows.map(r => [String(r._id), digest(r)]));
          for (const doc of found) assert.equal(digest(doc), expected.get(String(doc._id)), 'Modified simulation record; rollback refused.');
        }
        for (const name of [...MODEL_NAMES].reverse()) {
          const rows = typed.records[name];
          await models[name].collection.deleteMany({ _id: { $in: rows.map(r => r._id) }, '__simulation.batch': BATCH }, { session });
        }
      }
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } finally { await session.endSession(); }
  return mode === 'apply' ? 'applied' : 'rolled-back';
}

async function main(argv = process.argv.slice(2)) {
  const flags = new Set(argv.filter(a => !a.includes('=')));
  assert([...flags].every(a => ['--dry-run', '--apply', '--rollback', '--offline-confirmed'].includes(a)), 'Unknown option.');
  assert(argv.filter(a => ['--dry-run', '--apply', '--rollback'].includes(a)).length <= 1, 'Choose one mode.');
  assert(argv.filter(a => a.includes('=')).every(a => /^--(database|manifest)=.+/.test(a)), 'Unknown option.');
  const mode = flags.has('--apply') ? 'apply' : flags.has('--rollback') ? 'rollback' : 'dry-run';
  const expectedDatabase = argv.find(a => a.startsWith('--database='))?.slice(11);
  const filename = path.resolve(argv.find(a => a.startsWith('--manifest='))?.slice(11)
    || path.resolve(__dirname, '../../tmp/revenue-simulation-2025.manifest.json'));
  if (mode !== 'dry-run') assert(expectedDatabase && flags.has('--offline-confirmed') && argv.some(a => a.startsWith('--manifest=')),
    'Mutation requires explicit --database, existing --manifest and --offline-confirmed (stop app/workers first).');
  assert(process.env.MONGODB_URI, 'Missing MongoDB configuration.');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 12000 });
  if (expectedDatabase) assert.equal(mongoose.connection.name, expectedDatabase, 'Target database mismatch.');
  if (mode === 'dry-run') {
    const context = await readContext();
    const records = await generate(context);
    const report = await validatePlan(records, context);
    const manifest = { version: 1, batch: BATCH, mode: 'dry-run', targetFingerprint: fingerprint(),
      dependencies: context.dependencies, records, report };
    manifest.payloadHash = payloadHash(manifest);
    const state = await inspect(manifest);
    await checkUniqueIndexes(manifest);
    report.checks.push('existing unique indexes/collisions');
    manifest.payloadHash = payloadHash(manifest);
    const roundTrip = JSON.parse(JSON.stringify(manifest));
    roundTrip.records = Object.fromEntries(Object.entries(roundTrip.records).map(([name, rows]) => [name, hydrate(name, rows)]));
    assert.equal(payloadHash(roundTrip), manifest.payloadHash, 'Manifest hydration checksum mismatch.');
    // Only local files are written in dry-run. Never replace the manifest of another payload.
    if (fs.existsSync(filename)) assert.equal(JSON.parse(fs.readFileSync(filename)).payloadHash, manifest.payloadHash,
      'Existing manifest differs; choose another manifest path, keep the old one for rollback.');
    saveManifest(filename, manifest);
    console.log(JSON.stringify({ mode, state, ...report }, null, 2));
  } else {
    const manifest = JSON.parse(fs.readFileSync(filename, 'utf8'));
    assert.equal(manifest.batch, BATCH, 'Wrong batch.');
    assert.equal(manifest.targetFingerprint, fingerprint(), 'Manifest belongs to a different target.');
    assert.equal(manifest.payloadHash, payloadHash(manifest), 'Manifest checksum mismatch.');
    if (mode === 'apply') {
      for (const dep of manifest.dependencies) {
        const doc = await mongoose.model(dep.model).findById(dep.id).lean();
        assert.equal(digest(doc), dep.hash, 'Pricing/catalog/capacity changed; regenerate dry-run.');
      }
      await checkUniqueIndexes(manifest);
      const range = { $gte: START, $lt: END };
      // Refuse to mingle with non-batch historic financial/operational data.
      for (const name of ['Booking', 'Session', 'Revenue', 'WalletTransaction', 'Subscription', 'SubscriptionRenewal', 'MembershipEntitlementRenewal']) {
        const rows = manifest.records[name];
        const count = await models[name].collection.countDocuments({ _id: { $nin: rows.map(r => new mongoose.Types.ObjectId(r._id)) },
          $or: [{ createdAt: range }, { completedAt: range }, { cancelledAt: range }, { paidAt: range }, { checkInTime: range }, { 'rewardPayments.paidAt': range }] });
        assert.equal(count, 0, 'Existing 2025 data found; use a separate simulation database.');
      }
    }
    const result = await mutate(manifest, mode);
    console.log(JSON.stringify({ mode, result, recordCount: manifest.report.recordCount }));
  }
}
if (require.main === module) main().catch(error => {
  // Never print connection strings or driver errors containing server addresses.
  console.error(JSON.stringify({ success: false, error: error instanceof assert.AssertionError ? error.message : error.name }));
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
module.exports = { generate, validatePlan, payloadHash, hydrate, BATCH };
