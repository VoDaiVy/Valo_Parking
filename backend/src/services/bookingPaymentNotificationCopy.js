const EXPIRED = 'BOOKING_PAYMENT_EXPIRED_WALLET_CREDIT';
const CONFLICT = 'BOOKING_PAYMENT_CONFLICT_WALLET_CREDIT';

function walletCreditCopy(amount, expired) {
  const reason = expired
    ? 'Your booking payment window expired and the parking space was released.'
    : 'The parking space was no longer available for this booking.';
  return {
    title: expired ? 'Booking payment expired' : 'Booking payment credited to your wallet',
    content: `${reason} ${amount.toLocaleString('en-US')} VND was credited to your VALO wallet. You can use this balance to book again.`,
  };
}

function formatStoredBookingPaymentNotification(notification) {
  const eventType = notification.metadata?.eventType;
  if (eventType !== EXPIRED && eventType !== CONFLICT) return notification;
  const legacyAmount = notification.content?.match(/([\d][\d.,\s]*)\s*đ đã được cộng vào ví VALO/u)?.[1];
  if (!legacyAmount) return notification;
  const amount = Number(legacyAmount.replace(/\D/g, ''));
  if (!Number.isSafeInteger(amount) || amount <= 0) return notification;
  return { ...notification, ...walletCreditCopy(amount, eventType === EXPIRED) };
}

module.exports = { EXPIRED, CONFLICT, walletCreditCopy, formatStoredBookingPaymentNotification };
