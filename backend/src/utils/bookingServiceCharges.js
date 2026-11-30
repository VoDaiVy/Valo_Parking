// Existing selections contain one unit of each service (unique booking/service key).
const serviceIds = (selection = []) => {
  const ids = selection.map(item => {
    if (item?.quantity != null && Number(item.quantity) !== 1) {
      throw Object.assign(new Error('Only one unit per selected service is supported'), { statusCode: 400 });
    }
    return String(item?.serviceId || item?._id || item);
  });
  if (new Set(ids).size !== ids.length) {
    throw Object.assign(new Error('Duplicate service selection'), { statusCode: 400 });
  }
  return ids;
};

// Allocate a general voucher proportionally, with integer VND rounding. A service
// voucher first removes its explicit service charge. Never consult live prices here.
const allocateServiceCharges = (lines, baseTotal, paidTotal, freeServiceId = null) => {
  const eligible = lines.map(line => ({ ...line,
    price: String(line.serviceId) === String(freeServiceId) ? 0 : Number(line.price),
  }));
  const freeAmount = lines.reduce((sum, line) => sum +
    (String(line.serviceId) === String(freeServiceId) ? Number(line.price) : 0), 0);
  const eligibleTotal = Math.max(0, baseTotal - freeAmount);
  const ratio = eligibleTotal ? Math.min(1, Math.max(0, paidTotal) / eligibleTotal) : 0;
  let cumulative = 0;
  let allocated = 0;
  return eligible.map(line => {
    cumulative += line.price;
    const next = Math.floor(cumulative * ratio);
    const price = next - allocated;
    allocated = next;
    return { ...line, price };
  });
};

module.exports = { serviceIds, allocateServiceCharges };
