import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { staffViolationWorkflow } from '@/utils/staffViolationWorkflow';
import { translateMessage } from '@/i18n/translate';
import { randomUUID } from 'expo-crypto';
import { COLORS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
import { violationIncidents, type IncidentAction, type ParkingIncident } from '@/services/api/violationIncidents';

type Props = {
  logId: string;
  onUpdated: () => void | Promise<void>;
  onNotify: () => void;
  refreshToken?: number;
  disabled?: boolean;
  onBusyChange: (busy: boolean) => void;
  incidentId?: string | null;
  pending?: boolean;
  onIncidentChange?: (incident: ParkingIncident) => void;
  onAllowSlot?: () => void;
  allowDisabled?: boolean;
  allowHint?: string;
};

export function StaffViolationPolicyPanel({ logId, onUpdated, onNotify, refreshToken, disabled, onBusyChange, incidentId, pending = true, onIncidentChange, onAllowSlot, allowDisabled, allowHint }: Props) {
  const { language } = useLanguage();
  const vi = language === 'vi';
  const t = (key: string, params?: Record<string, string | number>) => translateMessage(vi ? 'vi' : 'en', key, params);
  const [incident, setIncident] = useState<ParkingIncident | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [note, setNote] = useState('');
  const [resolution, setResolution] = useState<'correct' | 'dismiss' | null>(null);
  const [otherOpen, setOtherOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const sequence = useRef(0);
  const incidentRef = useRef<ParkingIncident | null>(null);
  const onChangeRef = useRef(onIncidentChange);
  onChangeRef.current = onIncidentChange;
  const canCreate = useRef(pending);
  const confirmationKey = useRef<string | null>(null);
  const update = (data: ParkingIncident) => {
    const stamped = { ...data, receivedAt: Date.now() };
    incidentRef.current = stamped; setIncident(stamped); onChangeRef.current?.(stamped);
  };

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    const knownId = incidentRef.current?._id || incidentId;
    if (!knownId && !canCreate.current) { setLoading(false); return; }
    const request = ++sequence.current;
    setLoading(true);
    try {
      const response = knownId
        ? await violationIncidents.get(knownId)
        : await violationIncidents.fromLog(logId);
      if (!response.success || !response.data) throw new Error(response.message || 'Unable to load incident.');
      if (mounted.current && request === sequence.current) { update(response.data); setError(''); }
    } catch (cause) {
      if (mounted.current && request === sequence.current) setError(cause instanceof Error ? cause.message : 'Unable to refresh incident.');
    } finally {
      if (mounted.current && request === sequence.current) setLoading(false);
    }
  }, [logId, incidentId]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; sequence.current++; };
  }, []);
  useEffect(() => { void refresh(); }, [refresh, refreshToken, pending]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [refresh]);
  useEffect(() => {
    const deadline = incident ? staffViolationWorkflow(incident).deadline : null;
    if (!deadline || incident?.active === false) return;
    const server = Date.parse(incident?.serverNow || '');
    const current = Number.isFinite(server) && incident?.receivedAt != null ? server + Date.now() - incident.receivedAt : Date.now();
    const remaining = new Date(deadline).getTime() - current;
    if (remaining <= 0) return;
    const timer = setTimeout(() => void refresh(), Math.min(remaining + 300, 2147483647));
    return () => clearTimeout(timer);
  }, [incident, refresh]);

  const act = async (action: IncidentAction, extra: Record<string, unknown> = {}) => {
    if (!incident || inFlight.current || disabled) return;
    inFlight.current = true;
    sequence.current++;
    setBusy(true); onBusyChange(true); setError(''); setSuccess('');
    try {
      if (action !== 'reconcile-checkout' && !staffViolationWorkflow(incident).allowed.includes(action)) throw new Error('This action is no longer available. Refresh the incident.');
      const payload: Record<string, unknown> = { note: note.trim(), ...extra };
      if (action === 'recheck') {
        confirmationKey.current ||= randomUUID();
        payload.stillViolating = true;
        payload.idempotencyKey = confirmationKey.current;
      }
      const response = await violationIncidents.act(incident._id, action === 'recheck' ? 'confirm-continued' : action, payload);
      if (!response.success || !response.data) throw new Error(response.message || 'Action failed.');
      if (!mounted.current) return;
      update(response.data);
      confirmationKey.current = null;
      setResolution(null); setOtherOpen(false); setNote('');
      setSuccess(t(action === 'recheck'
        ? response.data.violationId ? 'Policy charge recorded for checkout.' : 'Warning recorded. No monetary charge applies at this tier.'
        : 'Incident updated.'));
      try { await onUpdated(); }
      catch { if (mounted.current) setError(t('Saved, but the list could not refresh.')); }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'Action failed.');
    } finally {
      inFlight.current = false;
      onBusyChange(false);
      if (mounted.current) setBusy(false);
    }
  };
  const displayIncident = incident && !pending ? { ...incident, active: false, status: 'corrected', allowedActions: [] } : incident;
  const flow = displayIncident ? staffViolationWorkflow(displayIncident, now) : null;
  const locked = Boolean(busy || disabled || loading);
  const button = (label: string, handler: () => void, primary = false, invalid = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={t(label)} accessibilityState={{ disabled: locked || invalid }}
      disabled={locked || invalid} onPress={handler}
      style={({ pressed }) => [styles.button, primary && styles.primary, (locked || invalid) && styles.disabled, pressed && !locked && { opacity: 0.8 }]}>
      <Text style={[styles.buttonText, primary && styles.primaryText]}>{t(label)}</Text>
    </Pressable>
  );
  if (!incident && !pending && !incidentId) return null;
  const titles = {
    notify: 'Notify the driver first', waiting: 'Waiting for the driver to move',
    reminder: 'Reminder only', recheck: 'Recheck the vehicle',
    recorded: flow?.issued ? 'Policy charge recorded' : 'Warning tier recorded',
    blocked: 'Enforcement paused', closed: 'Case closed',
  };
  const descriptions = {
    notify: 'Review the camera evidence and plate, then ask the driver to move. No charge is created at this step.',
    waiting: 'The correction window is still open. If the vehicle has moved correctly, confirm correction now.',
    reminder: 'No published policy applied to this warning. There is no penalty deadline or charge. Publishing later does not apply retroactively.',
    recheck: 'Check fresh camera evidence before confirming. This action records the applicable policy tier for checkout.',
    recorded: flow?.issued ? 'Parking correction and payment are tracked separately. Correcting the parking does not cancel the recorded charge.' : 'This tier is warning only. No monetary charge was created.',
    blocked: incident?.paymentInProgress ? 'Checkout is in progress. Reconcile the payment before recording another charge.' : 'An explanation is being reviewed. Contact an administrator before continuing enforcement.',
    closed: flow?.issued ? 'The parking case is closed. The payment record is preserved.' : 'This case is closed. No charge was created.',
  };
  const stageIndex = flow ? ({ notify: 0, waiting: 1, reminder: 1, recheck: 2, recorded: 3, blocked: 3, closed: 4 })[flow.stage] : 0;
  const server = Date.parse(incident?.serverNow || '');
  const synchronizedNow = Number.isFinite(server) && incident?.receivedAt != null ? server + now - incident.receivedAt : now;
  const seconds = flow?.deadline ? Math.max(0, Math.ceil((new Date(flow.deadline).getTime() - synchronizedNow) / 1000)) : 0;
  const charge = incident?.violation || (typeof incident?.violationId === 'object' ? incident.violationId : null);
  const financialStatus = incident?.financialStatus || charge?.status || 'PENDING';
  const financialLabels: Record<string, string> = { PENDING: 'Pending', PAID: 'Paid', CANCELLED: 'Cancelled', OVERDUE: 'Overdue' };
  const money = (value?: number | null) => value == null ? '—' : new Intl.NumberFormat(vi ? 'vi-VN' : 'en-US').format(value) + ' VND';
  if (flow?.closed) {
    if (!flow.issued) return null;
    return <View style={styles.panel}>
      <Text style={styles.title}>{t('Case closed')}</Text>
      <Text style={styles.text}>{t('The parking case is closed. The payment record is preserved.')}</Text>
      <Text style={styles.muted}>{t('Recorded charge')} · {t(financialLabels[financialStatus] || financialStatus)}</Text>
      <Text style={styles.amount}>{charge?.assessmentStatus === 'pending_checkout'
        ? `${(charge.rateBasisPoints || 0) / 100}% · ${t('Calculated at checkout')}` : money(incident?.fineAmount)}</Text>
    </View>;
  }
  return <View style={styles.panel}>
    <View style={styles.heading}>
      <View style={styles.headingTitle}><Ionicons name="shield-checkmark-outline" size={20} color={COLORS.gold} /><Text style={styles.title}>{t('Guided resolution')}</Text></View>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Refresh status')} disabled={locked} onPress={() => void refresh()} style={styles.refresh}>
        {loading ? <ActivityIndicator color={COLORS.gold} /> : <Ionicons name="refresh-outline" size={20} color={COLORS.textSecondary} />}
      </Pressable>
    </View>
    {!incident || !flow ? <>
      {loading && <Text style={styles.muted}>{t('Loading incident status…')}</Text>}
      {!!error && button('Retry incident', () => void refresh())}
    </> : <>
      {flow.hasPolicy && !flow.closed && <View style={styles.steps} accessibilityLabel={t('Resolution progress')}>
        {['Notify', 'Correction window', 'Recheck', 'Record charge'].map((label, index) => <View key={label} style={styles.step}>
          <View style={[styles.stepDot, index <= stageIndex && styles.stepActive]}><Text style={[styles.stepNumber, index <= stageIndex && styles.primaryText]}>{index < stageIndex ? '✓' : index + 1}</Text></View>
          <Text style={[styles.stepLabel, index === stageIndex && { color: COLORS.gold }]}>{t(label)}</Text>
        </View>)}
      </View>}
      <View style={[styles.stageCard, flow.closed && styles.closedCard]}>
        <Text accessibilityRole="header" style={styles.stageTitle}>{t(titles[flow.stage])}</Text>
        <Text style={styles.body}>{t(descriptions[flow.stage])}</Text>
        {flow.deadline && !flow.closed && <View style={styles.deadline}>
          <Ionicons name="time-outline" size={18} color={flow.expired ? COLORS.warning : COLORS.gold} />
          <View style={{ flex: 1, gap: 4 }}><Text style={styles.muted}>{t(flow.assessed ? 'Next tier at' : 'Correction deadline')}</Text>
            <Text style={styles.text}>{new Date(flow.deadline).toLocaleString(vi ? 'vi-VN' : 'en-US')}</Text></View>
          <Text style={styles.countdown}>{flow.expired ? t('Recheck required') : Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')}</Text>
        </View>}
      </View>
      {flow.issued && <View style={styles.charge}>
        <Text style={styles.muted}>{t('Recorded charge')} · {t(financialLabels[financialStatus] || financialStatus)}</Text>
        <Text style={styles.amount}>{charge?.assessmentStatus === 'pending_checkout' ? t('Calculated at checkout') : money(incident.fineAmount)}</Text>
        {charge?.rateBasisPoints != null && <Text style={styles.text}>{charge.rateBasisPoints / 100}% · {t(charge.percentageBase === 'NORMAL_TARIFF_PRE_PACKAGE' ? 'Normal tariff before package coverage' : 'Calculated from the parking fee')}</Text>}
      </View>}
      {incident.checkoutPayment && <View style={styles.charge}>
        <Text style={styles.title}>{t('Open checkout receipt for this parking visit')}</Text>
        {incident.checkoutPayment.receipts.map(receipt => <Text key={receipt.id} style={styles.text}>
          {t(receipt.method === 'CASH' ? 'Cash' : 'Bank QR')} · {money(receipt.amount)} · {receipt.status}
        </Text>)}
        {incident.checkoutPayment.canCloseUnpaidQr && button('Verify & close unpaid QR to record violation', () => Alert.alert(
          t('Close old unpaid QR?'), t('The bank must confirm no money was received. Then record the violation and request an updated invoice.'),
          [{ text: t('Back'), style: 'cancel' }, { text: t('Confirm'), onPress: () => void act('reconcile-checkout', { confirmCloseUnpaidQr: true }) }],
        ), true)}
        {incident.checkoutPayment.receipts.filter(receipt => receipt.canCancelCash).map(receipt => <View key={receipt.id}>
          {button('Release cash preparation — no cash received', () => Alert.alert(t('No cash received?'),
            t('Only cancel if you have not received any cash for this invoice.'), [
              { text: t('Back'), style: 'cancel' }, { text: t('Confirm no cash received'), onPress: () => void act('reconcile-checkout', { noCashReceived: true, cashPreparationId: receipt.id }) },
            ]))}
        </View>)}
      </View>}
      {!flow.issued && incident.applicableCharge && <View style={styles.charge}>
        <Text style={styles.muted}>{t(incident.applicableCharge.warningOnly ? 'Warning tier recorded' : 'Policy charge — not recorded yet')}</Text>
        <Text style={styles.text}>{incident.applicableCharge.warningOnly ? t('Warning only, no charge')
          : incident.applicableCharge.rateBasisPoints ? `${incident.applicableCharge.rateBasisPoints / 100}% · ${t('Calculated at checkout')}` : money(incident.applicableCharge.amount)}</Text>
      </View>}
      {flow.assessed && incident.escalation && <View style={styles.tier}>
        <Text style={styles.text}>{t('Current tier {tier}', { tier: incident.escalation.tierIndex + 1 })}</Text>
        <Text style={styles.muted}>{t(incident.escalation.nextTierAt ? 'New amounts replace the previous charge. Fresh evidence is required for each tier.' : 'Final tier reached. No further escalation is available.')}</Text>
      </View>}
      {resolution && !flow.closed ? <View style={styles.form}>
        <Text style={styles.title}>{t(resolution === 'correct' ? 'Record how parking was corrected' : 'Reason for dismissing this alert')}</Text>
        <TextInput accessibilityLabel={t('Verification note')} value={note} onChangeText={setNote} multiline maxLength={1000} editable={!locked}
          placeholderTextColor={COLORS.textMuted} placeholder={t('Enter your verification note…')} style={styles.input} />
        {button(resolution === 'correct' ? 'Confirm correction' : 'Confirm dismissal', () => void act(resolution), true, !note.trim())}
        {button('Back', () => { setResolution(null); setNote(''); })}
      </View> : !flow.closed && <View style={styles.actions}>
        {flow.stage === 'notify' && flow.allowed.includes('notify') && button('Notify / Issue warning', onNotify, true)}
        {flow.canRecheck && button(flow.assessed ? 'Confirm continued violation & record tier' : 'Confirm continued violation & record charge', () => void act('recheck'), true)}
        {flow.allowed.includes('correct') && button('Corrected', () => { setResolution('correct'); setNote(''); }, flow.stage !== 'notify' && !flow.canRecheck)}
      </View>}
      {!flow.closed && !resolution && <>
        <Pressable accessibilityRole="button" accessibilityLabel={t('Other actions')} accessibilityState={{ expanded: otherOpen, disabled: locked }} disabled={locked} onPress={() => setOtherOpen(value => !value)} style={styles.other}>
          <Ionicons name="ellipsis-horizontal" size={19} color={COLORS.textSecondary} /><Text style={styles.otherText}>{t('Other actions')}</Text><Ionicons name={otherOpen ? 'chevron-up' : 'chevron-down'} size={16} color={COLORS.textSecondary} />
        </Pressable>
        {otherOpen && <View style={styles.form}>
          {flow.stage !== 'notify' && flow.allowed.includes('notify') && button('Send reminder', onNotify)}
          {onAllowSlot && button('Allow parking in this space', onAllowSlot, false, allowDisabled)}
          {!!allowHint && <Text style={styles.muted}>{t(allowHint)}</Text>}
          {flow.allowed.includes('dismiss') && button('Dismiss incorrect detection', () => { setResolution('dismiss'); setNote(''); })}
        </View>}
      </>}
      <View style={styles.policy}><Ionicons name="information-circle-outline" size={15} color={COLORS.textMuted} /><Text style={[styles.muted, { flex: 1 }]}>{flow.hasPolicy
        ? (incident.policySnapshot?.title || t('Violation policy')) + ' · v' + (incident.policySnapshot?.versionNumber || 1)
        : t(flow.warned ? 'Reminder only — no policy applied at notification time.' : 'Any applicable policy is determined when the driver is notified.')}</Text></View>
    </>}
    {busy && <ActivityIndicator color={COLORS.gold} />}
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{t(error)}</Text>}
    {!!success && <Text accessibilityRole="alert" style={styles.success}>{success}</Text>}
  </View>;
}
const styles = StyleSheet.create({
  panel: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 16, padding: 16, gap: 16, backgroundColor: COLORS.surface },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headingTitle: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  title: { color: COLORS.textPrimary, fontWeight: '700', fontSize: 15, flexShrink: 1 },
  refresh: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  text: { color: COLORS.textPrimary, fontSize: 14, lineHeight: 21 },
  body: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 22 },
  muted: { color: COLORS.textMuted, fontSize: 12, lineHeight: 19 },
  steps: { flexDirection: 'row', gap: 4 }, step: { flex: 1, alignItems: 'center', gap: 7 },
  stepDot: { width: 26, height: 26, borderRadius: 13, backgroundColor: COLORS.surfaceElevated, justifyContent: 'center', alignItems: 'center' },
  stepActive: { backgroundColor: COLORS.gold }, stepNumber: { color: COLORS.textMuted, fontWeight: '700', fontSize: 12 },
  stepLabel: { color: COLORS.textMuted, fontSize: 12, lineHeight: 17, textAlign: 'center' },
  stageCard: { backgroundColor: COLORS.goldTint, borderRadius: 12, padding: 14, gap: 8 },
  closedCard: { backgroundColor: COLORS.successTint }, stageTitle: { color: COLORS.textPrimary, fontSize: 17, fontWeight: '700', lineHeight: 25 },
  deadline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 6 },
  countdown: { color: COLORS.gold, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  actions: { gap: 10 }, form: { gap: 12, paddingTop: 4 },
  button: { minHeight: 48, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: COLORS.borderLight, borderRadius: 11, padding: 13, backgroundColor: COLORS.surfaceElevated },
  buttonText: { color: COLORS.textPrimary, fontWeight: '600', fontSize: 14, textAlign: 'center', lineHeight: 21 },
  primary: { backgroundColor: COLORS.gold, borderColor: COLORS.gold }, primaryText: { color: COLORS.textInverse }, disabled: { opacity: 0.45 },
  other: { minHeight: 44, flexDirection: 'row', gap: 8, alignItems: 'center' }, otherText: { color: COLORS.textSecondary, fontSize: 13, flex: 1 },
  policy: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 12 },
  charge: { backgroundColor: COLORS.background, borderRadius: 12, padding: 14, gap: 6 }, amount: { color: COLORS.gold, fontSize: 23, fontWeight: '700' },
  tier: { gap: 5 }, input: { color: COLORS.textPrimary, backgroundColor: COLORS.background, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, padding: 12, minHeight: 100, textAlignVertical: 'top', fontSize: 15, lineHeight: 23 },
  error: { color: COLORS.error, fontSize: 13, lineHeight: 20 }, success: { color: COLORS.success, fontSize: 13, lineHeight: 20 },
});
