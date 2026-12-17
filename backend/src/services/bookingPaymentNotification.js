const Notification = require('../models/Notification');
const UserNotification = require('../models/UserNotification');
const { emitNotification } = require('../sockets/notificationSocket');
const { EXPIRED, CONFLICT, walletCreditCopy } = require('./bookingPaymentNotificationCopy');

// Called in the same transaction as the transition to wallet_only.
async function recordWalletCredit({ _id, userId, amount }, session, expired) {
  const [notification] = await Notification.create([{
    ...walletCreditCopy(amount, expired),
    type: 'WALLET',
    priority: 'INFO',
    targetType: 'SINGLE_USER',
    targetUsers: [userId],
    recipientCount: 1,
    metadata: {
      eventType: expired ? EXPIRED : CONFLICT,
      transactionId: String(_id),
      deepLink: '/customer/wallet',
    },
  }], { session });
  await UserNotification.create([{ userId, notificationId: notification._id }], { session });
  return notification;
}

async function publish(app, notification) {
  const io = app?.get?.('io');
  if (!io || !notification) return;
  try {
    await emitNotification(io, notification.targetUsers[0], notification, { notifyAdmins: false });
  } catch (error) {
    console.error('[Booking checkout] Realtime wallet notification failed:', error.message);
  }
}

module.exports = { recordWalletCredit, publish };
