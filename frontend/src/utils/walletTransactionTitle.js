export function localizedTransactionTitle(transaction, t) {
  const type = transaction?.type;
  const titles = {
    TOP_UP: 'walletPage.walletTopUp',
    REFUND: 'walletPage.walletRefund',
    TRANSFER_IN: 'walletPage.transferProceeds',
    TRANSFER_OUT: 'walletPage.transferPayment',
    TRANSFER_FEE: 'walletPage.transferFee',
  };
  if (titles[type]) return t(titles[type]);

  const description = String(transaction?.description || '').toLowerCase();
  if (/settle.*(?:kiosk|checkout)|kiosk.*checkout/.test(description)) {
    return t('walletPage.checkoutPayment');
  }
  if (transaction?.refSource === 'parking' || description.includes('payment for') || description.includes('parking payment')) {
    return t('walletPage.parkingPayment');
  }
  return t('walletPage.walletPayment');
}
