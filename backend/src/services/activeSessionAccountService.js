const User = require('../models/User');
const UserDetail = require('../models/UserDetail');
const { normalizePhone } = require('../utils/phoneUtils');

const idOf = value => value ? String(value._id || value) : null;

// Staff-only display enrichment. Never link or rewrite a parking session.
async function enrichActiveSessionAccounts(sessions, { users = User, profiles = UserDetail } = {}) {
  const userIds = [...new Set(sessions.map(session => idOf(session.userId)).filter(Boolean))];
  const phones = [...new Set(sessions.filter(session => !session.userId)
    .map(session => normalizePhone(session.phone)).filter(phone => /^0\d{9}$/.test(phone)))];
  if (!userIds.length && !phones.length) return sessions.map(session => ({ ...session, account: null }));
  const details = await profiles.find({ $or: [
    ...(userIds.length ? [{ userId: { $in: userIds } }] : []),
    ...(phones.length ? [{ phone: { $in: phones } }] : []),
  ] }).select('userId firstName lastName phone').lean();
  const candidateIds = [...new Set([...userIds, ...details.map(detail => idOf(detail.userId)).filter(Boolean)])];
  const accounts = candidateIds.length
    ? await users.find({ _id: { $in: candidateIds }, status: true }).select('_id username email').lean()
    : [];
  const accountById = new Map(accounts.map(account => [idOf(account), account]));
  const detailById = new Map(details.map(detail => [idOf(detail.userId), detail]));
  const idsByPhone = new Map();
  for (const detail of details) {
    const phone = normalizePhone(detail.phone);
    const id = idOf(detail.userId);
    if (!phones.includes(phone) || !accountById.has(id)) continue;
    if (!idsByPhone.has(phone)) idsByPhone.set(phone, new Set());
    idsByPhone.get(phone).add(id);
  }
  return sessions.map(session => {
    let id = idOf(session.userId);
    if (!id) {
      const matches = idsByPhone.get(normalizePhone(session.phone));
      if (matches?.size === 1) id = [...matches][0];
    }
    const account = accountById.get(id);
    const detail = detailById.get(id);
    return { ...session, account: account ? {
      _id: account._id,
      fullName: [detail?.firstName, detail?.lastName].filter(Boolean).join(' ') || account.username,
      email: account.email || '',
      phone: detail?.phone || session.phone || '',
      matchedBy: session.userId ? 'SESSION' : 'SESSION_PHONE',
    } : null };
  });
}

module.exports = { enrichActiveSessionAccounts };
