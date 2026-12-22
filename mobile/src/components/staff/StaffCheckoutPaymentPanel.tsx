import { useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { COLORS } from '@/constants/theme';
import { sessionsService, type CheckoutBankPayment, type CheckoutInvoice, type CheckoutResponse, type StaffCheckoutChoice } from '@/services/api/sessions';
import { WorkflowButton } from '@/components/common/WorkflowUI';
import { useLanguage } from '@/contexts/LanguageContext';

export function StaffCheckoutPaymentPanel({ sessionId, quote, exitImageBase64, submitPayment, onCompleted, disabled = false }: {
  sessionId: string; quote: Omit<CheckoutInvoice, 'session' | 'totalPrice' | 'refundAmount'>;
  exitImageBase64: string; submitPayment?: (choice: StaffCheckoutChoice) => Promise<CheckoutResponse>;
  onCompleted: () => void;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  const [method, setMethod] = useState<'wallet' | 'cash' | 'vietqr'>(quote.canAutoPay ? 'wallet' : 'vietqr');
  const [bank, setBank] = useState<CheckoutBankPayment | null>(null);
  const [cashId, setCashId] = useState(quote.cashPreparation?.ownedByStaff ? quote.cashPreparation.cashPreparationId : '');
  const [cashAmount, setCashAmount] = useState(quote.cashPreparation?.ownedByStaff ? quote.cashPreparation.amountToPay : 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const total = cashId ? cashAmount : bank?.amountDue ?? bank?.amountToPay ?? quote.amountToPay;
  const money = (n: number) => `${n.toLocaleString('vi-VN')} VND`;
  const run = async (operation: () => Promise<void>) => {
    if (inFlight.current || disabled) return;
    inFlight.current = true; setBusy(true); setError('');
    try { await operation(); } catch (e) { setError(e instanceof Error ? e.message : 'Unable to update payment. Refresh and retry.'); }
    finally { inFlight.current = false; setBusy(false); }
  };
  const pay = (refresh = false) => run(async () => {
    const choice: StaffCheckoutChoice = { paymentMethod: cashId ? 'cash' : bank && !refresh ? 'qr' : method,
      expectedAmount: total, quoteVersion: quote.quoteVersion, useCheckoutAttempt: true,
      ...(cashId ? { cashPreparationId: cashId } : bank && !refresh ? { checkoutAttemptId: bank.checkoutAttemptId, paymentIntentId: bank.paymentIntentId } : {}) };
    const response = await (submitPayment ? submitPayment(choice) : sessionsService.pay(sessionId, exitImageBase64, choice));
    if (!response.success) throw new Error('Checkout was not confirmed. Refresh the invoice.');
    if (response.requiresPayment) { setBank(response.data); return; }
    setCashId(''); setBank(null); onCompleted();
  });
  const prepare = () => run(async () => {
    const response = await sessionsService.prepareCash(sessionId, total, quote.quoteVersion);
    if (!response.success || !response.data?.cashPreparationId) throw new Error('Unable to reserve cash collection. Refresh the invoice.');
    setCashId(response.data.cashPreparationId); setCashAmount(response.data.amountToPay); setBank(null); setMethod('cash');
  });
  const cancel = () => Alert.alert(t('No cash received?'), t('Only cancel if you have not received any cash for this invoice.'), [
    { text: t('Back'), style: 'cancel' }, { text: t('Confirm no cash received'), onPress: () => void run(async () => {
      const result = await sessionsService.cancelCash(sessionId, cashId);
      if (!result.success) throw new Error('Unable to cancel cash collection. Reconcile before proceeding.');
      setCashId(''); setMethod('vietqr');
    }) },
  ]);
  return <View style={s.card}>
    <Text style={s.title}>{t('Checkout summary')}</Text>
    <Text style={s.body}>{t('Parking fee')}: {money(quote.parkingAmountToPay ?? quote.pricingBreakdown?.amountToPay ?? 0)}</Text>
    <Text style={s.body}>{t('Violation charges')}: {money(quote.violationAmount ?? 0)}</Text>
    {(bank?.violationCharges || quote.violationCharges || []).map(item => <View key={item.violationId}>
      <Text style={s.body}>{item.title}: {money(item.amount)}</Text>
      {!!item.rateBasisPoints && <Text style={s.small}>{item.rateBasisPoints / 100}% × {money(item.calculationSnapshot?.parkingFeeBase?.amount || 0)} · {t(item.percentageBase === 'NORMAL_TARIFF_PRE_PACKAGE' ? 'Normal tariff before package coverage' : 'Net parking fee')}</Text>}
    </View>)}
    <Text style={s.total}>{t('Total due')}: {money(total)}</Text>
    {total === 0 && <Text style={s.body}>{t('No payment is due for this checkout.')}</Text>}
    {!cashId && total > 0 && <View style={s.methods}>{(['wallet', 'vietqr', 'cash'] as const).map(value => <Pressable key={value}
      accessibilityRole="radio" accessibilityState={{ checked: method === value, disabled: disabled || busy || (value === 'wallet' && (!!bank || quote.canAutoPay === false)) }} disabled={disabled || busy || (value === 'wallet' && (!!bank || quote.canAutoPay === false))}
      onPress={() => { setMethod(value); setError(''); }} style={[s.method, method === value && s.selected]}>
      <Text style={s.body}>{t(value === 'wallet' ? 'Customer wallet' : value === 'cash' ? 'Staff cash collection' : 'Bank QR')}</Text>
    </Pressable>)}</View>}
    {!!cashId && <Text style={s.body}>{t('Cash invoice reserved. Receive the full total before confirming. Do not collect again after an uncertain response; retry the same receipt.')}</Text>}
    {quote.cashPreparation && !quote.cashPreparation.ownedByStaff && <Text style={s.error}>{t('Another staff member holds the cash receipt. Contact them before receiving payment.')}</Text>}
    {bank && method !== 'cash' && <View style={s.qr}><QRCode value={bank.qrCode || bank.checkoutUrl} size={190} /><Text style={{ color: '#111', marginTop: 12 }}>{t('Awaiting bank payment')}</Text></View>}
    {method === 'cash' && !cashId && total > 0 ? <WorkflowButton title={t('Prepare cash collection')} disabled={disabled || busy || Boolean(quote.cashPreparation && !quote.cashPreparation.ownedByStaff)} onPress={() => void prepare()} />
      : <WorkflowButton title={t(cashId ? 'Cash received — complete checkout' : bank ? 'Verify bank payment & complete checkout' : total === 0 ? 'Complete checkout' : 'Confirm payment')}
        disabled={disabled || busy || Boolean(quote.cashPreparation && !quote.cashPreparation.ownedByStaff)} onPress={() => {
          if (cashId) Alert.alert(t('Confirm cash received'), money(total), [{ text: t('Back'), style: 'cancel' }, { text: t('Confirm'), onPress: () => void pay() }]);
          else void pay();
        }} />}
    {!!cashId && <WorkflowButton title={t('Cancel — no cash received')} disabled={busy} onPress={cancel} />}
    {bank && method === 'vietqr' && <WorkflowButton title={t('Refresh expired QR')} disabled={busy} onPress={() => void pay(true)} />}
    {!!error && <Text accessibilityRole="alert" style={s.error}>{t(error)}</Text>}
  </View>;
}
const s = StyleSheet.create({ card: { padding: 16, gap: 12, borderWidth: 1, borderColor: COLORS.border, borderRadius: 14, backgroundColor: COLORS.surface },
  title: { color: COLORS.textPrimary, fontSize: 17, fontWeight: '700' }, body: { color: COLORS.textPrimary, fontSize: 14, lineHeight: 22 }, small: { color: COLORS.textSecondary, fontSize: 13, lineHeight: 20 },
  total: { color: COLORS.gold, fontSize: 22, fontWeight: '800' }, methods: { gap: 8 }, method: { padding: 12, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10 }, selected: { borderColor: COLORS.gold },
  qr: { alignItems: 'center', padding: 16, backgroundColor: '#fff', borderRadius: 12 }, error: { color: COLORS.error, fontSize: 14, lineHeight: 21 } });
