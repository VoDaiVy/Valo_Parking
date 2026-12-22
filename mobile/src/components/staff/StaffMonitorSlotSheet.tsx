import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { AppSheet } from '@/components/common/AppSheet';
import { WorkflowButton, WorkflowChip } from '@/components/common/WorkflowUI';
import { COLORS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
import { monitorLabel, parkingMonitorApi, type MonitorSlot } from '@/services/api/parkingMonitor';
import { operationsService, type SlotAuditLog } from '@/services/api/operations';
import type { StaffSession } from '@/services/api/staff';
import { buildViolationDialUrl } from '@/utils/violationContact';
const ACTIONS: Record<string, string> = {
  'confirm-parked': 'Confirm parked',
  'cancel-hanging': 'Cancel hanging session',
  'still-parked': 'Vehicle is still parked',
  'force-checkout': 'Resolve overdue exit',
  'release-hold': 'Release temporary hold',
};
type Props = {
  slot: MonitorSlot;
  clockOffset?: number;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onSession: (session: StaffSession) => void;
  onViolation: (log: SlotAuditLog) => void;
};
export function StaffMonitorSlotSheet({
  slot,
  clockOffset = 0,
  onClose,
  onUpdated,
  onSession,
  onViolation,
}: Props) {
  const { t } = useLanguage();
  const [tab, setTab] = useState<'details' | 'history'>('details');
  const [now, setNow] = useState(Date.now());
  const [details, setDetails] =
    useState<Awaited<ReturnType<typeof parkingMonitorApi.session>>['data']>(undefined);
  const [logs, setLogs] = useState<SlotAuditLog[]>([]);
  const [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [contactError, setContactError] = useState('');
  const [mode, setMode] = useState<string | null>(null),
    [reason, setReason] = useState(''),
    [actual, setActual] = useState(slot.slotCode);
  const [other, setOther] = useState(false),
    [retry, setRetry] = useState(0);
  const inFlight = useRef(false),
    mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const ticker = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      mounted.current = false;
      clearInterval(ticker);
    };
  }, []);
  useEffect(() => {
    if (!slot.hold) return;
    const remaining = Date.parse(slot.hold.expiresAt) - Date.now() - clockOffset;
    if (remaining <= 0) return;
    const timer = setTimeout(() => void onUpdated(), Math.min(remaining + 200, 2147483647));
    return () => clearTimeout(timer);
  }, [slot.hold, clockOffset, onUpdated]);
  const sessionId = slot.session?._id || slot.assignment?.sessionId;
  useEffect(() => {
    let active = true;
    setDetails(undefined);
    setContactError('');
    if (sessionId)
      void parkingMonitorApi
        .session(sessionId)
        .then((response) => {
          if (!response.success || !response.data)
            throw new Error(response.message || 'Unable to load vehicle owner.');
          if (active) setDetails(response.data);
        })
        .catch((cause) => {
          if (active)
            setContactError(
              cause instanceof Error ? cause.message : 'Unable to load vehicle owner.',
            );
        });
    return () => {
      active = false;
    };
  }, [sessionId, retry]);
  useEffect(() => {
    if (tab !== 'history') return;
    let active = true;
    setLoading(true);
    setError('');
    void operationsService
      .getSlotLogs(slot.slotCode, slot.floorId)
      .then((response) => {
        if (!response.success) throw new Error(response.message || 'Unable to load space history.');
        if (active) setLogs(response.data || []);
      })
      .catch((cause) => {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Unable to load space history.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab, slot.slotCode, slot.floorId, retry]);
  const run = async (operation: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (cause) {
      if (mounted.current)
        setError(cause instanceof Error ? cause.message : 'Unable to update the parking space.');
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const phone = details?.owner.phone;
  const holdSeconds = slot.hold
    ? Math.max(0, Math.ceil((Date.parse(slot.hold.expiresAt) - now - clockOffset) / 1000))
    : 0;
  const dial = buildViolationDialUrl(phone);
  const openViolation = () =>
    void run(async () => {
      const response = await parkingMonitorApi.violation(slot);
      if (!response.success || !response.data)
        throw new Error(response.message || 'The incident changed. Refresh the monitor.');
      onViolation(response.data);
    });
  const commit = () =>
    void run(async () => {
      if (!mode || !reason.trim() || !slot.allowedActions.includes(mode))
        throw new Error('This action is no longer available. Refresh the monitor.');
      const response = await parkingMonitorApi.action(slot, mode, reason.trim(), actual);
      if (!response.success)
        throw new Error(response.message || 'Unable to update the parking space.');
      if (mounted.current) {
        setMode(null);
        setReason('');
      }
      await onUpdated();
      if (response.auditWarning && mounted.current) setError(response.auditWarning);
    });
  return (
    <AppSheet
      visible
      title={`${t('Space')} ${slot.slotCode}`}
      subtitle={t('Parking monitor')}
      onClose={onClose}
      busy={busy}
    >
      <View style={s.row}>
        <WorkflowChip selected={tab === 'details'} onPress={() => !busy && setTab('details')}>
          {t('Overview')}
        </WorkflowChip>
        <WorkflowChip selected={tab === 'history'} onPress={() => !busy && setTab('history')}>
          {t('History')}
        </WorkflowChip>
      </View>
      {tab === 'history' ? (
        <>
          {loading && <ActivityIndicator color={COLORS.gold} />}
          {!loading && !error && !logs.length && (
            <Text style={s.body}>{t('No space history yet.')}</Text>
          )}
          {logs.map((log) => (
            <View key={log._id} style={s.card}>
              <Text style={s.text}>
                {log.detectedPlate || '—'} · {t(log.changeType)}
              </Text>
              <Text style={s.body}>
                {log.resolutionNote || log.violationMessage || t(log.status)}
              </Text>
              <Text style={s.small}>{new Date(log.createdAt).toLocaleString()}</Text>
            </View>
          ))}
        </>
      ) : (
        <>
          <View style={s.card}>
            <Text style={s.title}>{t(monitorLabel(slot.operationalStatus))}</Text>
            <Text style={s.plate}>
              {slot.observation.detectedPlate ||
                slot.assignment?.licensePlate ||
                t('No vehicle detected')}
            </Text>
            {!!slot.observation.expectedSlot && (
              <Text style={s.body}>
                {t('Assigned space')} {slot.observation.expectedSlot} → {slot.slotCode}
              </Text>
            )}
            {!!slot.observation.violationType && (
              <Text
                style={[
                  s.body,
                  { color: slot.observation.isViolation ? COLORS.error : COLORS.warning },
                ]}
              >
                {t(monitorLabel(slot.observation.violationType))}
              </Text>
            )}
            <Text style={s.small}>
              {t('Last observed')}:{' '}
              {slot.observation.observedAt
                ? new Date(slot.observation.observedAt).toLocaleString()
                : t('Not available')}{' '}
              · {t(monitorLabel(slot.observation.freshness))}
            </Text>
          </View>
          {details ? (
            <View style={s.card}>
              <Text style={s.title}>{details.owner.name || t('Walk-in guest')}</Text>
              <Text selectable style={s.text}>
                {phone || t('Not available')}
              </Text>
              {!!details.owner.email && (
                <Text selectable style={s.body}>
                  {details.owner.email}
                </Text>
              )}
              <Text style={s.body}>
                {t('Checked in')}: {new Date(details.session.checkInTime).toLocaleString()}
              </Text>
              <WorkflowButton
                title={t('Call vehicle owner')}
                disabled={!dial || busy}
                onPress={() =>
                  void run(async () => {
                    if (dial) await Linking.openURL(dial);
                  })
                }
              />
            </View>
          ) : sessionId && !contactError ? (
            <ActivityIndicator color={COLORS.gold} />
          ) : null}
          {!!contactError && (
            <>
              <Text accessibilityRole="alert" style={s.error}>
                {t(contactError)}
              </Text>
              <WorkflowChip onPress={() => setRetry((value) => value + 1)}>
                {t('Retry owner details')}
              </WorkflowChip>
            </>
          )}
          {slot.hold && (
            <View style={s.card}>
              <Text style={s.title}>{t('Temporary hold')}</Text>
              <Text style={s.body}>{t(slot.hold.bookingSource)}</Text>
              <Text style={s.body}>
                {t('Expires at')}: {new Date(slot.hold.expiresAt).toLocaleString()}
              </Text>
              <Text style={s.title}>
                {Math.floor(holdSeconds / 60)}:{String(holdSeconds % 60).padStart(2, '0')}
              </Text>
            </View>
          )}
          {slot.booking && (
            <View style={s.card}>
              <Text style={s.title}>{t('Booking')}</Text>
              <Text style={s.body}>
                {new Date(slot.booking.scheduledStart).toLocaleString()} →{' '}
                {new Date(slot.booking.scheduledEnd).toLocaleString()}
              </Text>
            </View>
          )}
          {!mode && (
            <>
              {slot.allowedActions.includes('violation') && (
                <WorkflowButton
                  title={t('Review & handle violation')}
                  disabled={busy}
                  onPress={openViolation}
                />
              )}
              {slot.allowedActions.includes('confirm-parked') && (
                <WorkflowButton
                  title={t('Confirm parked')}
                  disabled={busy}
                  onPress={() => setMode('confirm-parked')}
                />
              )}
              {slot.allowedActions.includes('still-parked') && (
                <WorkflowButton
                  title={t('Vehicle is still parked')}
                  disabled={busy}
                  onPress={() => setMode('still-parked')}
                />
              )}
              {details && (
                <WorkflowChip onPress={() => !busy && onSession(details.session)}>
                  {t('View session / checkout')}
                </WorkflowChip>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: other, disabled: busy }}
                disabled={busy}
                onPress={() => setOther((value) => !value)}
                style={s.other}
              >
                <Text style={s.body}>
                  {t('Other actions')} {other ? '⌃' : '⌄'}
                </Text>
              </Pressable>
              {other &&
                ['cancel-hanging', 'force-checkout', 'release-hold']
                  .filter((action) => slot.allowedActions.includes(action))
                  .map((action) => (
                    <WorkflowChip key={action} onPress={() => !busy && setMode(action)}>
                      {t(ACTIONS[action])}
                    </WorkflowChip>
                  ))}
            </>
          )}
          {mode && (
            <View style={s.card}>
              <Text style={s.title}>{t(ACTIONS[mode])}</Text>
              {mode === 'confirm-parked' && (
                <TextInput
                  accessibilityLabel={t('Actual parking space')}
                  value={actual}
                  onChangeText={setActual}
                  autoCapitalize="characters"
                  maxLength={20}
                  editable={!busy}
                  style={s.input}
                />
              )}
              <Text style={s.body}>
                {t(
                  'Confirm only after checking the vehicle. This action will be recorded in the audit history.',
                )}
              </Text>
              <TextInput
                accessibilityLabel={t('Reason')}
                placeholder={t('Reason')}
                placeholderTextColor={COLORS.textMuted}
                value={reason}
                onChangeText={setReason}
                maxLength={1000}
                multiline
                editable={!busy}
                style={s.input}
              />
              <WorkflowButton
                title={t('Confirm action')}
                loading={busy}
                disabled={!reason.trim() || (mode === 'confirm-parked' && !actual.trim())}
                onPress={commit}
              />
              <WorkflowChip onPress={() => !busy && setMode(null)}>{t('Back')}</WorkflowChip>
            </View>
          )}
        </>
      )}
      {!!error && (
        <>
          <Text accessibilityRole="alert" style={s.error}>
            {t(error)}
          </Text>
          <WorkflowChip
            onPress={() => {
              setRetry((value) => value + 1);
              void onUpdated();
            }}
          >
            {t('Refresh status')}
          </WorkflowChip>
        </>
      )}
    </AppSheet>
  );
}
const s = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  card: { backgroundColor: COLORS.surfaceElevated, padding: 14, borderRadius: 12, gap: 10 },
  title: { color: COLORS.textPrimary, fontSize: 16, fontWeight: '700' },
  plate: { color: COLORS.gold, fontSize: 23, fontWeight: '700' },
  text: { color: COLORS.textPrimary, fontSize: 15, lineHeight: 23 },
  body: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 22 },
  small: { color: COLORS.textMuted, fontSize: 12, lineHeight: 19 },
  input: {
    backgroundColor: COLORS.background,
    color: COLORS.textPrimary,
    minHeight: 48,
    padding: 12,
    borderRadius: 10,
    fontSize: 15,
  },
  other: { minHeight: 44, justifyContent: 'center' },
  error: { color: COLORS.error, fontSize: 14, lineHeight: 22 },
});
