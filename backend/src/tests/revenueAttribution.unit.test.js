const test = require('node:test');
const assert = require('node:assert/strict');
const { serviceIds, allocateServiceCharges } = require('../utils/bookingServiceCharges');
const { _private: { calculatePlatformBookingRevenue: revenue } } = require('../services/statisticsService');
const financialService = require('../services/bookingFinancialService');
const WalletTransaction = require('../models/WalletTransaction');
const booking = (serviceAmount = 50000) => ({ _id: 'b', status: 'COMPLETED',
  paymentBreakdownSnapshot: { source: 'calculated', serviceAmount } });
const totals = (b, refundPaid = 0, grossRevenue = 150000) => revenue([b], new Map([['b', {
  prepaidCollected: 150000, grossRevenue, refundPaid,
}]]));

test('paid services are attributed independently of pending/done fulfillment, exactly once', () => {
  const result = totals(booking());
  assert.equal(result.bookingRevenue, 100000);
  assert.equal(result.serviceRevenue, 50000);
  assert.equal(result.bookingRevenue + result.serviceRevenue, 150000);
});
test('legacy service rows without a paid breakdown cannot establish charged service revenue', () => {
  const result = revenue([{ _id: 'b' }], new Map([['b', { prepaidCollected: 150000, grossRevenue: 150000 }]]), new Map([['b', 50000]]));
  assert.equal(result.serviceRevenue, 0);
  assert.equal(result.bookingRevenue, 150000);
});
test('free services and zero charges contribute no service revenue', () => {
  assert.equal(totals(booking(0)).serviceRevenue, 0);
  assert.equal(totals(booking(), 0, 0).bookingRevenue, 0);
});
test('partial parking refunds, explicit service refunds, full refunds and overpayments stay within net paid', () => {
  assert.equal(totals(booking(), 20000).bookingRevenue, 80000);
  const b = booking();
  b.refundSettlements = [{ payoutStatus: 'credited', refundableServiceAmount: 30000 },
    { payoutStatus: 'suppressed', refundableServiceAmount: 20000 }];
  assert.equal(totals(b, 30000).serviceRevenue, 20000);
  for (const refund of [120000, 150000, 200000]) {
    const result = totals(b, refund);
    assert.equal(result.bookingRevenue + result.serviceRevenue, Math.max(0, 150000 - refund));
  }
  assert.equal(totals(booking(), 0, 170000).bookingRevenue, 120000);
});
test('general vouchers allocate actual charged prices proportionally and preserve integer VND', () => {
  const lines = [{ serviceId: 's', price: 50000 }];
  assert.equal(allocateServiceCharges(lines, 150000, 120000)[0].price, 40000);
  assert.equal(allocateServiceCharges(lines, 150000, 90000)[0].price, 30000);
  assert.equal(allocateServiceCharges(lines, 150000, 100000, 's')[0].price, 0);
  assert.equal(allocateServiceCharges(lines, 150000, 0)[0].price, 0);
  assert.equal(allocateServiceCharges([{serviceId:'a',price:1},{serviceId:'b',price:1}], 3, 2).reduce((sum, row) => sum + row.price, 0), 1);
});
test('existing selections represent one unit and never silently drop duplicate quantities', () => {
  assert.deepEqual(serviceIds(['s', { _id: 't', quantity: 1 }]), ['s', 't']);
  assert.throws(() => serviceIds([{serviceId:'s', quantity:2}]), /one unit/);
  assert.throws(() => serviceIds(['s', 's']), /Duplicate/);
});
test('unpaid cancellations are excluded; historical wallet evidence and paid snapshots are retained', async t => {
  t.mock.method(WalletTransaction, 'aggregate', async () => [{ _id:'paid-legacy', paymentCount:1, amount:0 }]);
  const records = [
    { _id:'unpaid', status:'CANCELLED', prepaidAmount:100000 },
    { _id:'pending', status:'PENDING', prepaidAmount:100000 },
    { _id:'paid-legacy', status:'CANCELLED', prepaidAmount:100000 },
    { _id:'snapshot', status:'CANCELLED', prepaidAmount:100000, paymentBreakdownSnapshot:{source:'calculated'} },
  ];
  const map = await financialService.getBookingFinancialSummaryMap(records);
  assert.equal(map.get('unpaid').actualRevenue, 0);
  assert.equal(map.get('pending').actualRevenue, 0);
  assert.equal(map.get('paid-legacy').actualRevenue, 100000);
  assert.equal(map.get('snapshot').actualRevenue, 100000);
});
