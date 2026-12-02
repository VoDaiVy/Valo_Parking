const { getPrimaryClientUrl } = require('./clientUrlUtils');

const appendPaymentParams = (baseUrl, orderCode, { cancelled = false } = {}) => {
  const url = new URL(baseUrl);
  url.searchParams.set('orderCode', String(orderCode));
  if (cancelled) {
    url.searchParams.set('cancel', 'true');
  } else {
    url.searchParams.delete('cancel');
  }
  return url.toString();
};

const buildSubscriptionPaymentUrls = (orderCode, env = process.env) => {
  const clientUrl = getPrimaryClientUrl(env);
  const returnBaseUrl =
    env.PAYOS_SUBSCRIPTION_RETURN_URL || `${clientUrl}/membership`;
  const cancelBaseUrl =
    env.PAYOS_SUBSCRIPTION_CANCEL_URL || `${clientUrl}/membership`;

  return {
    returnUrl: appendPaymentParams(returnBaseUrl, orderCode),
    cancelUrl: appendPaymentParams(cancelBaseUrl, orderCode, { cancelled: true }),
  };
};

module.exports = {
  buildSubscriptionPaymentUrls,
};
