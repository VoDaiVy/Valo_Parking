const test = require('node:test');
const assert = require('node:assert/strict');
const { enrichActiveSessionAccounts } = require('../services/activeSessionAccountService');

function models(details, accounts) {
  const calls = [];
  const query = data => ({ select() { return this; }, async lean() { return data; } });
  return {
    calls,
    profiles: { find(filter) { calls.push(['profiles', filter]); return query(details); } },
    users: { find(filter) { calls.push(['users', filter]); return query(accounts.filter(account => account.status === true && filter._id.$in.includes(account._id))); } },
  };
}
const detail = { userId: 'user-1', firstName: 'Anh', lastName: 'Khoi', phone: '0904555791' };
const user = { _id: 'user-1', username: 'khoi', email: 'driver@example.test', status: true };

test('walk-in sessions display the account matching their normalized phone without linking the session', async () => {
  const session = { _id: 'session-1', userId: null, phone: '+84 904 555 791', licensePlate: '99A28096' };
  const db = models([detail], [user]);
  const [result] = await enrichActiveSessionAccounts([session], db);
  assert.equal(result.account.fullName, 'Anh Khoi');
  assert.equal(result.account.email, user.email);
  assert.equal(result.account.matchedBy, 'SESSION_PHONE');
  assert.equal(result.userId, null);
  assert.equal(session.account, undefined);
  assert.deepEqual(db.calls[0][1], { $or: [{ phone: { $in: ['0904555791'] } }] });
});

test('an existing session user takes precedence over another account matching its phone', async () => {
  const db = models([detail, { ...detail, userId: 'user-2' }], [user, { ...user, _id: 'user-2' }]);
  const [result] = await enrichActiveSessionAccounts([{ userId: { _id: 'user-1' }, phone: detail.phone }], db);
  assert.equal(result.account._id, 'user-1');
  assert.equal(result.account.matchedBy, 'SESSION');
});

test('ambiguous active phone matches do not expose an arbitrary account', async () => {
  const db = models([detail, { ...detail, userId: 'user-2' }], [user, { ...user, _id: 'user-2' }]);
  const [result] = await enrichActiveSessionAccounts([{ userId: null, phone: detail.phone }], db);
  assert.equal(result.account, null);
});

test('inactive and nonmatching accounts stay unavailable', async () => {
  const db = models([detail], [{ ...user, status: false }]);
  const results = await enrichActiveSessionAccounts([{ userId: null, phone: detail.phone }, { userId: null, phone: '0912345678' }], db);
  assert.ok(results.every(result => result.account === null));
});

test('invalid or missing phone never triggers a broad lookup', async () => {
  const db = models([detail], [user]);
  const results = await enrichActiveSessionAccounts([{ userId: null, phone: '123' }, { userId: null }], db);
  assert.ok(results.every(result => result.account === null));
  assert.equal(db.calls.length, 0);
});

test('multiple sessions are enriched with two batched queries rather than a query per session', async () => {
  const db = models([detail], [user]);
  const results = await enrichActiveSessionAccounts(Array.from({ length: 25 }, (_, i) => ({ _id: `session-${i}`, userId: null, phone: detail.phone })), db);
  assert.ok(results.every(result => result.account.email === user.email));
  assert.equal(db.calls.length, 2);
});
