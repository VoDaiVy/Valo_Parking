const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const User = require('../models/User');
const UserDetail = require('../models/UserDetail');
const UserToken = require('../models/UserToken');
const auth = require('../controllers/authController');
const profile = require('../controllers/profileController');
const tokens = require('../utils/tokenUtils');

function setup(t, role = 'admin') {
  const oldEnv = { JWT_SECRET: process.env.JWT_SECRET, JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET, JWT_REFRESH_EXPIRE: process.env.JWT_REFRESH_EXPIRE, GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID };
  Object.assign(process.env, { JWT_SECRET: 'test-access-secret', JWT_REFRESH_SECRET: 'test-refresh-secret', JWT_REFRESH_EXPIRE: '2d', GOOGLE_CLIENT_ID: 'test-google-client' });
  t.after(() => { for (const [key, value] of Object.entries(oldEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  const user = { _id: '507f1f77bcf86cd799439011', email: 'admin@example.test', username: 'tester', googleId: 'google-test', role, status: true, password: 'old', comparePassword: async () => true, save: async () => {} };
  const rows = [];
  const matches = (row, query) => Object.entries(query).every(([key, value]) => String(row[key]) === String(value));
  const queryUser = () => Object.assign(Promise.resolve(user.status === 'deleted' ? null : user), { select: async () => user.status === 'deleted' ? null : user });
  t.mock.method(User, 'findOne', queryUser);
  t.mock.method(User, 'findById', queryUser);
  t.mock.method(UserDetail, 'findOne', async () => ({ firstName: 'Test', lastName: 'User' }));
  t.mock.method(UserToken, 'create', async data => { rows.push(data); return data; });
  t.mock.method(UserToken, 'deleteMany', async query => { for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], query)) rows.splice(i, 1); });
  t.mock.method(UserToken, 'findOne', async query => rows.find(row => matches(row, query)) || null);
  t.mock.method(UserToken, 'findOneAndDelete', async query => { const i = rows.findIndex(row => matches(row, query)); return i < 0 ? null : rows.splice(i, 1)[0]; });
  t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async () => ({ getPayload: () => ({ sub: user.googleId, email: user.email }) }));
  const invoke = async (handler, body = {}) => {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await handler({ body, user, app: {} }, res, error => { throw error; });
    return res;
  };
  const login = async (google = false) => {
    const result = await invoke(google ? auth.googleLogin : auth.login, google ? { idToken: 'google-test' } : { email: user.email, password: 'old' });
    assert.equal(result.code, 200);
    return result.body.data.refreshToken;
  };
  const refresh = refreshToken => invoke(auth.refreshAccessToken, { refreshToken });
  return { user, rows, invoke, login, refresh };
}

test('admin tokens are unique in the same second and DB expiry follows JWT configuration', async t => {
  const f = setup(t);
  t.mock.method(Date, 'now', () => 1800000000000);
  const a = await f.login(), b = await f.login();
  assert.notEqual(a, b);
  assert.notEqual(jwt.decode(a).jti, jwt.decode(b).jti);
  assert.equal(jwt.decode(a).iat, jwt.decode(b).iat);
  for (const row of f.rows) assert.equal(row.expiresAt.getTime(), jwt.decode(row.tokenValue).exp * 1000);
  assert.equal(jwt.decode(a).exp - jwt.decode(a).iat, 2 * 86400);
});

test('concurrent password and Google admin logins preserve every session; logout affects only its own token', async t => {
  const f = setup(t);
  const [a, b, c] = await Promise.all([f.login(), f.login(true), f.login()]);
  assert.equal(f.rows.length, 3);
  for (const token of [a, b, c]) assert.equal((await f.refresh(token)).code, 200);
  assert.equal((await f.invoke(auth.logout, { refreshToken: a })).code, 200);
  assert.equal((await f.refresh(a)).code, 401);
  assert.equal((await f.refresh(b)).code, 200);
  assert.equal((await f.refresh(c)).code, 200);
  assert.equal((await f.invoke(auth.logout, { refreshToken: a })).code, 200);
});

test('admin logout without a string token never deletes sessions or tokens belonging to another user', async t => {
  const f = setup(t);
  const a = await f.login();
  for (const refreshToken of [undefined, null, '', '   ', { $ne: null }]) assert.equal((await f.invoke(auth.logout, { refreshToken })).code, 400);
  f.rows.push({ userId: 'other-user', type: 'refresh', tokenValue: 'other-token', expiresAt: new Date(Date.now() + 10000) });
  await f.invoke(auth.logout, { refreshToken: 'other-token' });
  assert.equal(f.rows.length, 2);
  assert.equal((await f.refresh(a)).code, 200);
});

for (const role of ['staff', 'customer']) {
  test(`${role} retains replacement-login and logout-all fallback`, async t => {
    const f = setup(t, role);
    f.rows.push({ userId: f.user._id, type: 'refresh', tokenValue: 'old-session' });
    await f.login();
    assert.equal(f.rows.length, 1);
    assert.notEqual(f.rows[0].tokenValue, 'old-session');
    await f.login(true);
    assert.equal(f.rows.length, 1);
    await f.invoke(auth.logout);
    assert.equal(f.rows.length, 0);
  });
}

test('refresh rejects expired DB rows, invalid tokens and inactive/deleted users; legacy admin tokens remain valid', async t => {
  const f = setup(t);
  const legacy = jwt.sign({ id: f.user._id }, process.env.JWT_REFRESH_SECRET, { expiresIn: '1d' });
  f.rows.push({ userId: f.user._id, type: 'refresh', tokenValue: legacy, expiresAt: new Date(Date.now() + 86400000) });
  assert.equal((await f.refresh(legacy)).code, 200);
  f.rows[0].expiresAt = new Date(Date.now() - 1);
  assert.equal((await f.refresh(legacy)).code, 401);
  const valid = await f.login();
  f.user.status = false;
  assert.equal((await f.refresh(valid)).code, 401);
  f.user.status = 'deleted';
  assert.equal((await f.refresh(valid)).code, 401);
  assert.equal((await f.refresh('invalid-jwt')).code, 401);
});

test('changing admin password revokes all admin refresh sessions, leaving other users untouched', async t => {
  const f = setup(t);
  const a = await f.login(), b = await f.login();
  f.rows.push({ userId: 'other-user', type: 'refresh', tokenValue: 'other' });
  assert.equal((await f.invoke(profile.changePassword, { currentPassword: 'old', newPassword: 'new-password' })).code, 200);
  assert.equal((await f.refresh(a)).code, 401);
  assert.equal((await f.refresh(b)).code, 401);
  assert.equal(f.rows.length, 1);
});

test('changing customer password preserves its existing refresh policy', async t => {
  const f = setup(t, 'customer');
  const token = await f.login();
  await f.invoke(profile.changePassword, { currentPassword: 'old', newPassword: 'new-password' });
  assert.equal((await f.refresh(token)).code, 200);
});

test('admin password reset revokes all refresh sessions', async t => {
  const f = setup(t);
  const a = await f.login(), b = await f.login();
  const notifications = require('../services/notificationTriggers');
  t.mock.method(notifications, 'notifyPasswordChanged', () => {});
  f.rows.push({ userId: f.user._id, type: 'reset_password', tokenValue: '123456', expiresAt: new Date(Date.now() + 60000), deleteOne: async () => {} });
  assert.equal((await f.invoke(auth.resetPassword, { email: f.user.email, otp: '123456', newPassword: 'new-password' })).code, 200);
  assert.equal((await f.refresh(a)).code, 401);
  assert.equal((await f.refresh(b)).code, 401);
});
