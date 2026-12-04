const test = require('node:test');
const assert = require('node:assert/strict');
process.env.PAYOS_CLIENT_ID ||= 'test-client';
process.env.PAYOS_API_KEY ||= 'test-api-key';
process.env.PAYOS_CHECKSUM_KEY ||= 'test-checksum';
const Booking = require('../models/Booking');
const Session = require('../models/Session');
const Vehicle = require('../models/Vehicle');
const { validateBookingVehicle } = require('../controllers/bookingController');

const start = new Date(Math.ceil((Date.now() + 86400000) / 900000) * 900000);
const end = new Date(start.getTime() + 3600000);
const chain = value => ({ select() { return this; }, lean: async () => value });

function setup(t, booking = null, sessions = []) {
  t.mock.method(Booking, 'findOne', query => {
    assert.equal(query.licensePlate, '29H76919');
    const overlaps = booking && query.status.$in.includes(booking.status) && booking.scheduledStart < query.scheduledStart.$lt && booking.scheduledEnd > query.scheduledEnd.$gt;
    return chain(overlaps ? booking : null);
  });
  t.mock.method(Session, 'find', () => chain(sessions));
  const invoke = async (extra = {}) => {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { this.body = data; return this; } };
    let error;
    await validateBookingVehicle({ user: { _id: 'owner' }, body: { licensePlate: '29H-769.19', startTime: start.toISOString(), endTime: end.toISOString(), ...extra } }, res, err => { error = err; });
    return { ...res, error };
  };
  return invoke;
}

for (const status of ['PAID', 'ACTIVE', 'PAUSED']) {
  test(`preflight rejects ${status} overlap without exposing booking details`, async t => {
    const invoke = setup(t, { _id: 'private-id', userId: 'private-user', status, scheduledStart: start, scheduledEnd: end });
    const res = await invoke();
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, 'VEHICLE_BOOKING_OVERLAP');
    assert.equal(res.body.data, undefined);
    assert.ok(!JSON.stringify(res.body).includes('private'));
  });
}

test('adjacent and cancelled bookings do not block the vehicle', async t => {
  const invoke = setup(t, { status: 'PAID', scheduledStart: new Date(start.getTime() - 3600000), scheduledEnd: start });
  assert.equal((await invoke()).body.data.available, true);
});

test('cancelled reservation does not block the vehicle', async t => {
  const invoke = setup(t, { status: 'CANCELLED', scheduledStart: start, scheduledEnd: end });
  assert.equal((await invoke()).body.data.available, true);
});

test('active parking session overlapping the range is rejected', async t => {
  const invoke = setup(t, null, [{ checkInTime: start, expectedDurationHours: 2 }]);
  assert.equal((await invoke()).body.code, 'VEHICLE_SESSION_OVERLAP');
});

test('saved vehicle must belong to the current user', async t => {
  const invoke = setup(t);
  t.mock.method(Vehicle, 'findOne', query => {
    assert.deepEqual(query, { _id: 'not-owned', owner: 'owner' });
    return { lean: async () => null };
  });
  assert.equal((await invoke({ vehicleId: 'not-owned' })).error.statusCode, 404);
});
