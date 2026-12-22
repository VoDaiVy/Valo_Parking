import { useEffect, useRef, useState, type ElementRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { randomUUID } from 'expo-crypto';
import { COLORS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
import { violationIncidents, type ParkingIncident } from '@/services/api/violationIncidents';
import type { ViolationChannel, ViolationDelivery, ViolationRecipientDetails } from '@/services/api/operations';

const CHANNELS: ViolationChannel[] = ['app', 'email', 'telegram'];
const LABELS = { app: 'In-app', email: 'Email', telegram: 'Telegram' };
const COMPLETE = new Set(['sent', 'stored', 'queued', 'uncertain', 'skipped']);
const METHODS = [['PHONE_CALL', 'Phone call'], ['IN_PERSON', 'In person'], ['PA_ANNOUNCEMENT', 'PA announcement']] as const;
type Props = {
  logId: string; incidentId?: string; details: ViolationRecipientDetails | null;
  loading: boolean; loadError: string; onRetry: () => void; onCall: () => void;
  canCall: boolean; disabled: boolean; onBusyChange: (busy: boolean) => void;
  onBack: () => void; onUpdated: (incident: ParkingIncident) => void | Promise<void>;
};
export function StaffViolationNotifyForm({ logId, incidentId, details, loading, loadError, onRetry, onCall, canCall, disabled, onBusyChange, onBack, onUpdated }: Props) {
  const { t } = useLanguage();
  const [message, setMessage] = useState('');
  const [channels, setChannels] = useState<ViolationChannel[]>([]);
  const [delivery, setDelivery] = useState<ViolationDelivery | null>(null);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ParkingIncident | null>(null);
  const [method, setMethod] = useState('');
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const initialized = useRef(false);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const requestKey = useRef<string | null>(null);
  const feedbackRef = useRef<ElementRef<typeof ScrollView>>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!details || initialized.current) return;
    initialized.current = true;
    setMessage(details.delivery?.message || details.content);
    setDelivery(details.delivery || null);
    setChannels(details.delivery?.selectedChannels || CHANNELS.filter(name => details.channels[name].available));
    setLocked(Boolean(details.delivery));
  }, [details]);
  const available = CHANNELS.filter(name => details?.channels[name].available);
  const direct = Boolean(details && (!details.recipient.id || !available.length));
  const finished = Boolean(delivery && CHANNELS.every(name => COMPLETE.has(delivery.channels[name].status)));
  const hasSent = Boolean(delivery && CHANNELS.some(name => ['sent', 'stored'].includes(delivery.channels[name].status)));
  const incomplete = Boolean(delivery && CHANNELS.some(name => ['pending', 'processing', 'failed', 'uncertain'].includes(delivery.channels[name].status)));
  const contactRecorded = direct && Boolean(result?.warnedAt);
  const canSubmit = !disabled && !busy && !loading && Boolean(details) && (direct
    ? !contactRecorded && Boolean(method) && note.trim().length >= 5 && confirmed
    : Boolean(details?.recipient.id) && !finished && Boolean(channels.length) && Boolean(message.trim()) && message.trim().length <= 1500);
  const submit = async () => {
    if (inFlight.current || !canSubmit) return;
    inFlight.current = true; setBusy(true); onBusyChange(true); setError('');
    if (!direct) setLocked(true);
    try {
      let targetId = incidentId;
      if (!targetId) {
        const opened = await violationIncidents.fromLog(logId);
        if (!opened.success || !opened.data) throw new Error(opened.message || 'Unable to load incident.');
        targetId = opened.data._id;
      }
      requestKey.current ||= randomUUID();
      const response = await violationIncidents.act(targetId, direct ? 'contact' : 'notify', direct
        ? { note: '[' + method + '] ' + note.trim() }
        : { message: message.trim(), channels, idempotencyKey: requestKey.current });
      if (!response.success || !response.data || (direct ? !response.data.warnedAt : !response.data.delivery))
        throw new Error(response.message || 'Delivery could not be confirmed. Retry the same request to avoid duplicates.');
      if (!mounted.current) return;
      setResult(response.data);
      if (response.data.delivery) setDelivery(response.data.delivery);
      try { await onUpdated(response.data); }
      catch { if (mounted.current) setError('Saved, but the list could not refresh.'); }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'Delivery could not be confirmed. Retry the same request to avoid duplicates.');
    } finally {
      inFlight.current = false; onBusyChange(false);
      if (mounted.current) { setBusy(false); requestAnimationFrame(() => feedbackRef.current?.scrollToEnd({ animated: true })); }
    }
  };
  const action = (label: string, onPress: () => void, primary = false, invalid = false) => <Pressable accessibilityRole="button" accessibilityLabel={t(label)}
    accessibilityState={{ disabled: busy || disabled || invalid, busy }} disabled={busy || disabled || invalid} onPress={onPress}
    style={({ pressed }) => [styles.button, primary && styles.primary, (busy || disabled || invalid) && styles.disabled, pressed && !busy && { opacity: 0.8 }]}>
    <Text style={[styles.buttonText, primary && styles.primaryText]}>{t(label)}</Text>
  </Pressable>;
  return <View style={styles.container}>
    <ScrollView ref={feedbackRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      {loading ? <ActivityIndicator color={COLORS.gold} /> : !details ? <><Text accessibilityRole="alert" style={styles.error}>{t(loadError)}</Text>{action('Retry owner details', onRetry)}</> : <>
        <View style={styles.identity}><Text style={styles.plate}>{details.vehicle.plate}</Text><Text style={styles.body}>{details.recipient.name || t(details.recipient.kind === 'WALK_IN' ? 'Walk-in guest' : 'Not available')}</Text><Text style={styles.muted}>{t('Assigned space')} {details.vehicle.expectedSlot || '—'} → {details.vehicle.actualSlot}</Text></View>
        {direct ? <>
          <Text accessibilityRole="header" style={styles.title}>{t('Notify the guest directly')}</Text>
          <Text style={styles.body}>{t('Call the driver, speak in person or make a parking announcement using the plate. Record it only after asking the driver to move.')}</Text>
          {!!details.recipient.phone && <><Text selectable style={styles.phone}>{details.recipient.phone}</Text>{action('Call vehicle owner', () => { setMethod('PHONE_CALL'); onCall(); }, false, !canCall)}</>}
          <Text style={styles.label}>{t('Contact method')}</Text>
          <View accessibilityRole="radiogroup" style={styles.methods}>{METHODS.map(([value, label]) => <Pressable key={value} accessibilityRole="radio" accessibilityLabel={t(label)} accessibilityState={{ checked: method === value, disabled: busy || contactRecorded }} disabled={busy || contactRecorded} onPress={() => setMethod(value)} style={[styles.method, method === value && styles.selected]}>
            <Ionicons name={method === value ? 'radio-button-on' : 'radio-button-off'} size={20} color={COLORS.gold} /><Text style={styles.body}>{t(label)}</Text>
          </Pressable>)}</View>
          <Text style={styles.label}>{t('Contact details / outcome')}</Text>
          <TextInput accessibilityLabel={t('Contact details / outcome')} value={note} onChangeText={setNote} multiline maxLength={900} editable={!busy && !contactRecorded} style={styles.input} placeholder={t('Describe when and how you asked the driver to move.')} placeholderTextColor={COLORS.textMuted} />
          <Pressable accessibilityRole="checkbox" accessibilityLabel={t('I confirm I have requested the driver to move using the selected method.')} accessibilityState={{ checked: confirmed, disabled: busy || contactRecorded }} disabled={busy || contactRecorded} onPress={() => setConfirmed(value => !value)} style={styles.checkRow}>
            <Ionicons name={confirmed ? 'checkbox' : 'square-outline'} size={23} color={COLORS.gold} /><Text style={[styles.body, { flex: 1 }]}>{t('I confirm I have requested the driver to move using the selected method.')}</Text>
          </Pressable>
        </> : <>
          <Text style={styles.label}>{t('MESSAGE PREVIEW')}</Text>
          <TextInput accessibilityLabel={t('Message preview')} value={message} onChangeText={setMessage} multiline maxLength={1500} editable={!busy && !locked} style={styles.input} placeholderTextColor={COLORS.textMuted} />
          <Text style={styles.muted}>{message.length}/1500 · {t(locked ? 'Message and channels are locked after sending to keep retries consistent.' : 'Edit the message before sending.')}</Text>
          <Text style={styles.label}>{t('DELIVERY CHANNELS')}</Text>
          <Pressable accessibilityRole="checkbox" accessibilityLabel={t('Select all available channels')} accessibilityState={{ checked: available.length > 0 && available.every(name => channels.includes(name)), disabled: busy || locked || !available.length }} disabled={busy || locked || !available.length} onPress={() => setChannels(available.every(name => channels.includes(name)) ? [] : available)} style={styles.checkRow}>
            <Ionicons name={available.length > 0 && available.every(name => channels.includes(name)) ? 'checkbox' : 'square-outline'} size={23} color={COLORS.gold} /><Text style={styles.body}>{t('Select all available channels')}</Text>
          </Pressable>
          {CHANNELS.map(name => {
            const checked = channels.includes(name);
            const available = Boolean(details.channels[name].available);
            const channel = delivery?.channels[name];
            const label = channel ? ({ sent: 'Sent', stored: 'Saved in app', skipped: 'Not sent', uncertain: 'Unconfirmed', failed: 'Failed', queued: 'Processing', pending: 'Processing', processing: 'Processing' })[channel.status] : available ? checked ? 'Ready' : 'Not selected' : 'Unavailable';
            return <Pressable key={name} accessibilityRole="checkbox" accessibilityLabel={LABELS[name]} accessibilityState={{ checked, disabled: busy || locked || !available }} disabled={busy || locked || !available} onPress={() => setChannels(previous => checked ? previous.filter(item => item !== name) : [...previous, name])} style={[styles.channel, checked && available && styles.selected, !available && styles.disabled]}>
              <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={23} color={COLORS.gold} /><View style={{ flex: 1, gap: 4 }}><Text style={styles.body}>{t(LABELS[name])}</Text><Text style={styles.muted}>{t(label)}</Text>{!!(channel?.reason || details.channels[name].reason) && <Text style={styles.muted}>{channel?.reason || details.channels[name].reason}</Text>}</View>
            </Pressable>;
          })}
        </>}
        {(contactRecorded || delivery) && <View accessibilityRole="summary" style={styles.result}>
          <Text style={styles.title}>{t(contactRecorded ? 'Direct notification recorded' : hasSent && !incomplete ? 'Owner notified' : 'Delivery results by channel')}</Text>
          <Text style={styles.body}>{t(result?.warnedAt ? result.warningOnly ? 'Reminder only. No penalty deadline or charge has been created.' : 'The correction window has started. Recheck after the deadline before recording a charge.' : hasSent ? 'Notification results are saved. Return to the violation to review the correction deadline.' : 'Only a successful notification starts the correction window.')}</Text>
          {!direct && <Text style={styles.muted}>{t('Successful channels will not be sent again. Only failed channels can be retried.')}</Text>}
        </View>}
      </>}
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{t(error)}</Text>}
    </ScrollView>
    <View style={styles.footer}>
      <Text style={styles.muted}>{t('Sending a notification keeps the violation open until the parking issue is corrected.')}</Text>
      {busy && <ActivityIndicator color={COLORS.gold} />}
      {!(contactRecorded || (finished && hasSent && !incomplete)) && action(busy ? 'Sending…' : direct ? 'Record notification' : locked ? 'Retry failed channels' : 'Send notification', () => void submit(), true, !canSubmit)}
      {action('Back to violation', onBack, contactRecorded || (finished && hasSent && !incomplete))}
    </View>
  </View>;
}
const styles = StyleSheet.create({
  container: { flexShrink: 1 }, content: { padding: 16, gap: 14 }, identity: { backgroundColor: COLORS.surface, borderRadius: 12, padding: 14, gap: 5 },
  plate: { color: COLORS.gold, fontSize: 22, fontWeight: '800' }, phone: { color: COLORS.textPrimary, fontSize: 20, fontWeight: '600' },
  title: { color: COLORS.textPrimary, fontSize: 17, fontWeight: '700', lineHeight: 24 }, body: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 22 }, muted: { color: COLORS.textMuted, fontSize: 12, lineHeight: 19 },
  label: { color: COLORS.textSecondary, fontWeight: '700', fontSize: 12 }, input: { color: COLORS.textPrimary, backgroundColor: COLORS.background, borderWidth: 1, borderColor: COLORS.borderLight, borderRadius: 12, padding: 14, minHeight: 125, textAlignVertical: 'top', fontSize: 15, lineHeight: 23 },
  checkRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 10, minHeight: 44 }, channel: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: COLORS.surface, padding: 14, borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, minHeight: 64 },
  methods: { gap: 8 }, method: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 13, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, minHeight: 48 }, selected: { borderColor: COLORS.gold, backgroundColor: COLORS.goldTint }, disabled: { opacity: 0.45 },
  result: { backgroundColor: COLORS.successTint, borderRadius: 12, padding: 14, gap: 8 }, error: { color: COLORS.error, fontSize: 13, lineHeight: 21 },
  footer: { padding: 12, gap: 10, borderTopWidth: 1, borderTopColor: COLORS.border, backgroundColor: COLORS.surface }, button: { borderRadius: 11, backgroundColor: COLORS.surfaceElevated, minHeight: 48, justifyContent: 'center', alignItems: 'center', padding: 12 }, buttonText: { color: COLORS.textPrimary, fontSize: 14, fontWeight: '700', textAlign: 'center' }, primary: { backgroundColor: COLORS.gold }, primaryText: { color: COLORS.textInverse },
});
