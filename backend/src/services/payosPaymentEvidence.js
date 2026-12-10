function hasFullPayment(payment, expectedAmount) {
  if (Number(payment.amountPaid) !== expectedAmount) return false;
  if (payment.status === 'PAID') return true;
  const transfers = Array.isArray(payment.transactions) ? payment.transactions : [];
  const references = new Set(transfers.map(transfer => transfer.reference).filter(Boolean));
  return transfers.length > 0 && references.size === transfers.length
    && transfers.every(transfer => Number.isSafeInteger(Number(transfer.amount)) && Number(transfer.amount) > 0)
    && transfers.reduce((total, transfer) => total + Number(transfer.amount), 0) === expectedAmount;
}

function receivedAfterDeadline(payment, deadline) {
  if (!deadline) return false;
  return (Array.isArray(payment.transactions) ? payment.transactions : []).some(({ transactionDateTime }) => {
    if (typeof transactionDateTime !== 'string') return false;
    // PayOS also returns Vietnam local timestamps without an explicit offset.
    const timestamp = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(transactionDateTime)
      ? transactionDateTime.replace(' ', 'T') + '+07:00'
      : transactionDateTime;
    return Date.parse(timestamp) >= new Date(deadline).getTime();
  });
}

module.exports = { hasFullPayment, receivedAfterDeadline };
