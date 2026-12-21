import { useCallback, useEffect, useRef, useState, type ComponentProps, type ElementRef } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { randomUUID } from 'expo-crypto';
import {
  ActivityIndicator, Image, KeyboardAvoidingView, Linking, Modal, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS, RADIUS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
import {
  operationsService, type SlotAuditLog, type ViolationChannel,
  type ViolationDelivery, type ViolationRecipientDetails,
} from '@/services/api/operations';
import { formatLicensePlateInput } from '@/utils/licensePlateInput';
import { buildViolationDialUrl } from '@/utils/violationContact';
import { StaffViolationPolicyPanel } from './StaffViolationPolicyPanel';

const CHANNELS: ViolationChannel[] = ['app', 'email', 'telegram'];
const LABELS: Record<ViolationChannel, string> = { app: 'In-app', email: 'Email', telegram: 'Telegram' };
const ICONS: Record<ViolationChannel, ComponentProps<typeof Ionicons>['name']> = {
  app: 'notifications-outline', email: 'mail-outline', telegram: 'paper-plane-outline',
};
const terminal = new Set(['sent', 'stored', 'skipped', 'uncertain', 'queued']);
type ResolveAction = 'REASSIGN_SLOT' | 'MANUAL_RESOLVE' | 'SELF_CORRECTED' | 'DISMISS';
type Props = { log: SlotAuditLog | null; onClose: () => void; onUpdated: () => void | Promise<void> };

function Button({ title, onPress, disabled = false, primary = false, icon }: {
  title: string; onPress: () => void; disabled?: boolean; primary?: boolean;
  icon?: ComponentProps<typeof Ionicons>['name'];
}) {
  const { t } = useLanguage();
  return <Pressable accessibilityRole="button" accessibilityLabel={t(title)}
    accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, primary && styles.primaryButton, disabled && styles.disabled, pressed && !disabled && { opacity: 0.8 }]}>
    {icon && <Ionicons name={icon} size={17} color={primary ? COLORS.textInverse : COLORS.textPrimary} />}
    <Text style={[styles.buttonText, primary && { color: COLORS.textInverse }]}>{t(title)}</Text>
  </Pressable>;
}

export function StaffViolationDetailModal(props: Props) {
  return props.log ? <Detail key={props.log._id} {...props} log={props.log} /> : null;
}

function Detail({ log, onClose, onUpdated }: Omit<Props, 'log'> & { log: SlotAuditLog }) {
  const { t } = useLanguage();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const mounted = useRef(true);
  const busyRef = useRef(false);
  const recipientGeneration = useRef(0);
  const requestKey = useRef(randomUUID());
  const scrollRef = useRef<ElementRef<typeof ScrollView>>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resolved, setResolved] = useState(false);
  const [recipient, setRecipient] = useState<ViolationRecipientDetails | null>(null);
  const [recipientLoading, setRecipientLoading] = useState(log.status === 'PENDING');
  const [recipientError, setRecipientError] = useState('');
  const [evidence, setEvidence] = useState<{ evidenceSnapshot?: string | null; fullSnapshot?: string | null }>({});
  const [evidenceLoading, setEvidenceLoading] = useState(true);
  const [evidenceError, setEvidenceError] = useState('');
  const [fullImage, setFullImage] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [composer, setComposer] = useState(false);
  const [message, setMessage] = useState('');
  const [locked, setLocked] = useState(false);
  const [selectedChannels, setSelectedChannels] = useState<ViolationChannel[]>([]);
  const [delivery, setDelivery] = useState<ViolationDelivery | null>(null);
  const [confirmation, setConfirmation] = useState<ResolveAction | null>(null);

  const loadRecipient = useCallback(async () => {
    const generation = ++recipientGeneration.current;
    setRecipientLoading(true);
    setRecipientError('');
    try {
      const response = await operationsService.getViolationRecipient(log._id);
      if (!response.success || !response.data) throw new Error(response.message || 'Unable to load vehicle owner.');
      if (!mounted.current || generation !== recipientGeneration.current) return;
      const data = response.data;
      setRecipient(data);
      setDelivery(data.delivery || null);
      setMessage(data.delivery?.message || data.content);
      setSelectedChannels(data.delivery?.selectedChannels || CHANNELS.filter(name => data.channels[name].available));
      setLocked(Boolean(data.delivery));
    } catch (cause) {
      if (mounted.current && generation === recipientGeneration.current) setRecipientError(cause instanceof Error ? cause.message : 'Unable to load vehicle owner.');
    } finally {
      if (mounted.current && generation === recipientGeneration.current) setRecipientLoading(false);
    }
  }, [log._id]);

  const loadEvidence = useCallback(async () => {
    setEvidenceLoading(true);
    setEvidenceError('');
    setImageFailed(false);
    try {
      const response = await operationsService.getViolationEvidence(log._id);
      if (!response.success || !response.data) throw new Error(response.message || 'Unable to load evidence.');
      if (mounted.current) setEvidence(response.data);
    } catch (cause) {
      if (mounted.current) setEvidenceError(cause instanceof Error ? cause.message : 'Unable to load evidence.');
    } finally { if (mounted.current) setEvidenceLoading(false); }
  }, [log._id]);

  useEffect(() => {
    mounted.current = true;
    void loadEvidence();
    if (log.status === 'PENDING') void loadRecipient();
    return () => { mounted.current = false; recipientGeneration.current++; };
  }, [loadEvidence, loadRecipient, log.status]);

  const pending = log.status === 'PENDING' && !resolved;
  const finished = delivery && CHANNELS.every(name => terminal.has(delivery.channels[name].status));
  const phone = recipient?.recipient.phone || '';
  const dialUrl = buildViolationDialUrl(phone);
  const snapshot = fullImage ? evidence.fullSnapshot : evidence.evidenceSnapshot;
  const plate = formatLicensePlateInput(recipient?.vehicle.plate || log.detectedPlate || '').replace(/\s+/g, '');
  const actualSlot = recipient?.vehicle.actualSlot || log.slotCode;
  const assignedSlot = recipient ? recipient.vehicle.expectedSlot : log.expectedSlot;
  const correction = log.isNowInCorrectSlot || log.vehicleCurrentStatus?.status === 'SELF_CORRECTED';
  const vehicleGone = log.isVehicleGone || log.isSlotEmpty;
  const canAllow = pending && !vehicleGone && !correction && !log.isRoamingMismatch;
  const session = log.sessionId && typeof log.sessionId === 'object' ? log.sessionId : null;
  const detectedPlateKey = String(log.detectedPlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const verifiedActiveSession = session?.status === 'active' && !session.checkOutTime && session._id
    && detectedPlateKey && String(session.licensePlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase() === detectedPlateKey
    ? session : null;
  const successful = delivery && CHANNELS.some(name => ['sent', 'stored'].includes(delivery.channels[name].status));
  const incomplete = delivery && CHANNELS.some(name => ['pending', 'processing', 'failed', 'uncertain'].includes(delivery.channels[name].status));
  const allAvailable = CHANNELS.filter(name => recipient?.channels[name].available);

  const callOwner = async () => {
    if (!dialUrl || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try { await Linking.openURL(dialUrl); }
    catch { if (mounted.current) setError('Unable to open the phone dialer on this device.'); }
    finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  };

  const send = async () => {
    if (busyRef.current || !recipient?.recipient.id || !message.trim() || message.trim().length > 1500 || !selectedChannels.length || finished) return;
    busyRef.current = true; setBusy(true); setError(''); setLocked(true);
    try {
      const response = await operationsService.notifyViolation(log._id, {
        idempotencyKey: requestKey.current, message: message.trim(), channels: selectedChannels,
      });
      if (!response.success || !response.data) throw new Error(response.message || 'Unable to send the notification.');
      if (!mounted.current) return;
      setDelivery(response.data);
      try { await onUpdated(); }
      catch { if (mounted.current) setError('Delivery results are saved, but the list could not refresh.'); }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'Delivery could not be confirmed. Retry the same request to avoid duplicates.');
    } finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  };

  const resolve = async () => {
    if (!confirmation || busyRef.current || !pending) return;
    if (confirmation === 'REASSIGN_SLOT' && !verifiedActiveSession) {
      setError('Verify the active parking session for this vehicle before allowing this space.');
      return;
    }
    busyRef.current = true; setBusy(true); setError('');
    const notes: Record<ResolveAction, string> = {
      REASSIGN_SLOT: `Staff approved reassignment to space ${log.slotCode} from mobile.`,
      MANUAL_RESOLVE: 'Staff reviewed the evidence and manually resolved an AI detection error from mobile.',
      SELF_CORRECTED: 'Staff confirmed that the driver returned to the assigned parking space.',
      DISMISS: 'Staff reviewed and dismissed the alert after the vehicle left this space.',
    };
    try {
      const response = await operationsService.resolveViolation({
        logId: log._id, slotCode: log.slotCode,
        floorId: typeof log.floorId === 'object' ? log.floorId._id : log.floorId,
        action: confirmation, note: notes[confirmation],
        ...(confirmation === 'REASSIGN_SLOT' ? { newSlotCode: log.slotCode,
          sessionId: verifiedActiveSession?._id } : {}),
      });
      if (!response.success) throw new Error(response.message || 'Unable to update the violation.');
      if (!mounted.current) return;
      setResolved(true); setConfirmation(null);
      try { await onUpdated(); if (mounted.current) onClose(); }
      catch { if (mounted.current) setError('The alert was resolved, but the list could not refresh. Close and refresh the list.'); }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'Unable to update the violation.');
    } finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  };

  const close = () => { if (!busyRef.current) onClose(); };
  const openComposer = () => {
    setComposer(true); setConfirmation(null);
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  };

  return <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
    <View style={[styles.backdrop, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.sheet, { width: Math.min(width - 24, 720), maxHeight: height - insets.top - insets.bottom - 24 }]}
        accessibilityViewIsModal>
        <View style={styles.header}>
          <View style={styles.heading}>
            <View style={styles.iconBox}><Ionicons name="alert-circle-outline" size={24} color={COLORS.gold} /></View>
            <View style={{ flex: 1 }}><Text style={styles.eyebrow}>VALO PARKING</Text><Text style={styles.title}>{t('Violation details')}</Text></View>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Close violation details')} disabled={busy} onPress={close} style={styles.closeButton}>
            <Ionicons name="close" size={23} color={COLORS.textSecondary} />
          </Pressable>
        </View>

        <ScrollView ref={scrollRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
          <View style={styles.vehicleHeader}>
            <View><Text style={styles.caption}>{t('LICENSE PLATE')}</Text><Text selectable style={styles.plate}>{plate || t('Unidentified plate')}</Text></View>
            <View style={styles.status}><Text style={[styles.small, { color: pending ? COLORS.warning : COLORS.success }]}>{resolved ? 'RESOLVED' : log.status}</Text></View>
          </View>
          <Text style={styles.muted}>{typeof log.floorId === 'object' ? log.floorId.name : recipient?.vehicle.floorName}{' · '}{new Date(log.createdAt).toLocaleString()}</Text>
          <View style={styles.slotRow}>
            <View style={styles.slot}><Text style={styles.caption}>{t('ASSIGNED SPACE')}</Text><Text style={[styles.spaceCode, { color: COLORS.success }]}>{assignedSlot || '—'}</Text></View>
            <Ionicons name="arrow-forward" size={18} color={COLORS.textMuted} />
            <View style={[styles.slot, styles.actualSlot]}><Text style={styles.caption}>{t('PARKED AT')}</Text><Text style={[styles.spaceCode, { color: COLORS.error }]}>{actualSlot}</Text></View>
          </View>
          {!!log.violationMessage && <Text style={styles.body}>{log.violationMessage}</Text>}
          {!!log.vehicleCurrentStatus?.message && <Text style={styles.muted}>{log.vehicleCurrentStatus.message}</Text>}

          <View style={styles.section}>
            <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>{t('CAMERA EVIDENCE')}</Text>
              <Button title={fullImage ? 'Cropped space' : 'Full parking lot'} disabled={evidenceLoading || busy} onPress={() => { setFullImage(!fullImage); setImageFailed(false); }} icon="expand-outline" />
            </View>
            {evidenceLoading ? <ActivityIndicator color={COLORS.gold} /> : snapshot && !imageFailed
              ? <Image accessibilityLabel={t(fullImage ? 'Full parking lot evidence' : 'Cropped parking space evidence')} source={{ uri: snapshot }} resizeMode="contain" style={styles.image} onError={() => setImageFailed(true)} />
              : <Text style={styles.muted}>{t(evidenceError || (imageFailed ? 'Unable to display this image.' : 'No evidence image available.'))}</Text>}
            {(evidenceError || imageFailed) && <Button title="Retry evidence" onPress={() => void loadEvidence()} disabled={busy} />}
          </View>

          {pending && <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('VEHICLE OWNER')}</Text>
            {recipientLoading ? <ActivityIndicator color={COLORS.gold} /> : recipient ? <>
              <View style={styles.detailRow}><Text style={styles.muted}>{t('Full name')}</Text><Text selectable style={styles.detailValue}>{recipient.recipient.name || t(recipient.recipient.kind === 'WALK_IN' ? 'Walk-in guest' : 'Not available')}</Text></View>
              <View style={styles.detailRow}><Text style={styles.muted}>{t('Phone')}</Text><Text selectable style={styles.detailValue}>{phone || t('Not available')}</Text></View>
              <View style={styles.detailRow}><Text style={styles.muted}>{t('Email')}</Text><Text selectable style={styles.detailValue}>{recipient.recipient.email || t('Not available')}</Text></View>
              {recipient.vehicle.checkInTime && <View style={styles.detailRow}><Text style={styles.muted}>{t('Checked in')}</Text><Text style={styles.detailValue}>{new Date(recipient.vehicle.checkInTime).toLocaleString()}</Text></View>}
              <Button title="Call vehicle owner" icon="call-outline" disabled={busy || !dialUrl} onPress={() => void callOwner()} />
              <Text style={styles.small}>{t(dialUrl ? 'Opens your phone dialer. You choose when to place the call.' : 'No valid phone number is available for this parking session.')}</Text>
            </> : <><Text accessibilityRole="alert" style={styles.error}>{recipientError}</Text><Button title="Retry owner details" onPress={() => void loadRecipient()} disabled={busy} /></>}
          </View>}

          {pending ? <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('RESOLUTION ACTIONS')}</Text>
            <View style={styles.actionRow}>
              {canAllow && <Button title={`Allow space ${log.slotCode}`} icon="swap-horizontal-outline" disabled={busy || !verifiedActiveSession} onPress={() => setConfirmation('REASSIGN_SLOT')} />}
              <Button title="Notify / Issue warning" primary icon="notifications-outline" disabled={busy} onPress={openComposer} />
              <Button title="Resolve" icon="checkmark-circle-outline" disabled={busy} onPress={() => setConfirmation('MANUAL_RESOLVE')} />
            </View>
            {canAllow && !verifiedActiveSession && <Text style={styles.small}>{t('Allow space requires a verified active parking session for this license plate.')}</Text>}
            {correction && <Button title="Confirm self-correction" disabled={busy} onPress={() => setConfirmation('SELF_CORRECTED')} />}
            {!correction && vehicleGone && <Button title="Dismiss empty-space alert" disabled={busy} onPress={() => setConfirmation('DISMISS')} />}
            {confirmation && <View style={styles.notice}>
              <Text style={styles.body}>{t(confirmation === 'REASSIGN_SLOT' ? `Approve parking in space ${log.slotCode} and close the violation?` : confirmation === 'MANUAL_RESOLVE' ? 'Confirm that you reviewed the evidence and want to resolve this alert as an AI detection error.' : confirmation === 'SELF_CORRECTED' ? 'Confirm that the driver has returned to the assigned space.' : 'Confirm that the vehicle has left this space and dismiss the alert.')}</Text>
              <View style={styles.actionRow}><Button title="Back" disabled={busy} onPress={() => setConfirmation(null)} /><Button title={confirmation === 'MANUAL_RESOLVE' ? 'Confirm resolve' : 'Confirm action'} primary disabled={busy} onPress={() => void resolve()} /></View>
            </View>}
          </View> : <View style={styles.notice}>
            <Text style={styles.sectionTitle}>{t('RESOLUTION HISTORY')}</Text>
            {!!log.resolverName && <Text style={styles.body}>{t('Handled by')}: {log.resolverName}</Text>}
            {!!log.resolvedAt && <Text style={styles.muted}>{new Date(log.resolvedAt).toLocaleString()}</Text>}
            <Text style={styles.body}>{log.resolutionNote || t('This alert is closed.')}</Text>
          </View>}

          {pending && <StaffViolationPolicyPanel logId={log._id} onUpdated={onUpdated} />}
          {pending && composer && <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('NOTIFY THE VEHICLE OWNER')}</Text>
            <Text style={styles.caption}>{t('MESSAGE PREVIEW')}</Text>
            <TextInput accessibilityLabel={t('Message preview')} value={message} onChangeText={setMessage} multiline maxLength={1500}
              editable={!locked && !busy && Boolean(recipient)} textAlignVertical="top" style={styles.messageInput} />
            <Text style={styles.small}>{message.length}/1500 · {t(locked ? 'Message and channels are locked after sending to keep retries consistent.' : 'Edit the English message before sending.')}</Text>
            <Text style={styles.caption}>{t('DELIVERY CHANNELS')}</Text>
            <Pressable accessibilityRole="checkbox" accessibilityLabel={t('Select all available channels')}
              accessibilityState={{ checked: allAvailable.length > 0 && allAvailable.every(name => selectedChannels.includes(name)), disabled: busy || locked || !allAvailable.length }}
              disabled={busy || locked || !allAvailable.length} onPress={() => setSelectedChannels(allAvailable.every(name => selectedChannels.includes(name)) ? [] : allAvailable)} style={styles.checkboxRow}>
              <Ionicons name={allAvailable.length > 0 && allAvailable.every(name => selectedChannels.includes(name)) ? 'checkbox' : 'square-outline'} size={21} color={COLORS.gold} /><Text style={styles.body}>{t('Select all available channels')}</Text>
            </Pressable>
            {CHANNELS.map(name => {
              const available = Boolean(recipient?.channels[name].available);
              const checked = selectedChannels.includes(name);
              const result = delivery?.channels[name];
              const disabled = busy || locked || !available;
              return <Pressable key={name} accessibilityRole="checkbox" accessibilityLabel={LABELS[name]}
                accessibilityState={{ checked, disabled }} disabled={disabled}
                onPress={() => setSelectedChannels(previous => checked ? previous.filter(item => item !== name) : [...previous, name])}
                style={[styles.channel, checked && available && styles.channelSelected, !available && { opacity: 0.65 }]}>
                <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={21} color={checked ? COLORS.gold : COLORS.textMuted} />
                <Ionicons name={ICONS[name]} size={19} color={COLORS.textSecondary} />
                <View style={{ flex: 1 }}><Text style={styles.body}>{LABELS[name]}</Text>
                  <Text style={[styles.small, result?.status === 'sent' && { color: COLORS.success }]}>{t(result ? result.status === 'sent' ? name === 'app' ? 'Saved in app' : 'Sent' : result.status === 'skipped' ? 'Not sent' : result.status === 'uncertain' ? 'Unconfirmed' : result.status === 'failed' ? 'Failed' : 'Processing' : available ? checked ? 'Ready' : 'Not selected' : 'Unavailable')}</Text>
                  {!!(result?.reason || recipient?.channels[name].reason) && <Text style={styles.small}>{result?.reason || recipient?.channels[name].reason}</Text>}
                </View>
              </Pressable>;
            })}
            {!recipient?.recipient.id && <Text style={styles.muted}>{t('No account is available for notifications. Call the session phone number or contact the driver at the parking lot.')}</Text>}
            {delivery && <View accessibilityRole="summary" style={styles.notice}><Text style={[styles.body, { color: successful && !incomplete ? COLORS.success : COLORS.warning }]}>{t(successful && !incomplete ? 'Owner notified · Awaiting correction' : 'Delivery results by channel')}</Text><Text style={styles.small}>{t('Successful channels will not be sent again. Only failed channels can be retried.')}</Text></View>}
            <Button title={busy ? 'Sending…' : 'Send notification'} primary icon="paper-plane-outline"
              disabled={busy || recipientLoading || !recipient?.recipient.id || !message.trim() || message.trim().length > 1500 || !selectedChannels.length || Boolean(finished)} onPress={() => void send()} />
            <Text style={styles.small}>{t('Sending a notification keeps the violation open until the parking issue is corrected.')}</Text>
          </View>}
          {!!error && <Text accessibilityRole="alert" style={styles.error}>{t(error)}</Text>}
          {busy && <ActivityIndicator accessibilityLabel={t('Updating violation')} color={COLORS.gold} />}
        </ScrollView>
        <View style={styles.footer}><Button title="Close" onPress={close} disabled={busy} /></View>
      </KeyboardAvoidingView>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#000000BB', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  sheet: { flexShrink: 1, backgroundColor: '#101722', borderRadius: RADIUS.xl, overflow: 'hidden', borderWidth: 1, borderColor: COLORS.border },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 18, backgroundColor: '#151D2B', borderBottomWidth: 1, borderBottomColor: COLORS.border },
  heading: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconBox: { width: 44, height: 44, borderRadius: 14, backgroundColor: COLORS.goldTint, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { color: COLORS.gold, fontSize: 10, fontWeight: '700', letterSpacing: 1.5, marginBottom: 4 },
  title: { color: COLORS.textPrimary, fontSize: 19, fontWeight: '700' },
  closeButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 18, gap: 16 },
  section: { gap: 12, borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 16 },
  sectionHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  sectionTitle: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  vehicleHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  caption: { color: COLORS.textMuted, fontSize: 11, fontWeight: '600' },
  plate: { color: COLORS.gold, fontSize: 22, fontWeight: '800', marginTop: 5, fontVariant: ['tabular-nums'] },
  status: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: COLORS.surfaceElevated },
  muted: { color: COLORS.textSecondary, fontSize: 13, lineHeight: 20 },
  body: { color: COLORS.textPrimary, fontSize: 14, lineHeight: 22 },
  small: { color: COLORS.textMuted, fontSize: 12, lineHeight: 18 },
  slotRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  slot: { flex: 1, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: COLORS.border, backgroundColor: '#0C121C', gap: 5 },
  actualSlot: { backgroundColor: '#2B1B22', borderColor: '#67333E' },
  spaceCode: { fontSize: 20, fontWeight: '700' },
  image: { width: '100%', height: 230, backgroundColor: '#080C13', borderRadius: 12 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 14, alignItems: 'flex-start' },
  detailValue: { flex: 1, textAlign: 'right', color: COLORS.textPrimary, fontSize: 14, lineHeight: 21, fontWeight: '600' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 46, paddingHorizontal: 13, paddingVertical: 11, borderWidth: 1, borderColor: COLORS.borderLight, backgroundColor: '#1B2533', borderRadius: 11, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 7 },
  primaryButton: { backgroundColor: COLORS.gold, borderColor: COLORS.gold },
  buttonText: { color: COLORS.textPrimary, fontSize: 13, fontWeight: '700', textAlign: 'center', flexShrink: 1 },
  disabled: { opacity: 0.45 },
  notice: { borderWidth: 1, borderColor: '#6B592E', backgroundColor: '#252219', padding: 13, borderRadius: 12, gap: 10 },
  messageInput: { minHeight: 130, maxHeight: 260, padding: 13, color: COLORS.textPrimary, fontSize: 14, lineHeight: 22, backgroundColor: '#0B1019', borderWidth: 1, borderColor: COLORS.borderLight, borderRadius: 12 },
  checkboxRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  channel: { flexDirection: 'row', alignItems: 'flex-start', gap: 11, minHeight: 68, borderWidth: 1, borderColor: COLORS.border, padding: 13, borderRadius: 12, backgroundColor: '#151D29' },
  channelSelected: { borderColor: '#8B7132', backgroundColor: '#272519' },
  error: { color: COLORS.error, fontSize: 13, lineHeight: 21, padding: 12, backgroundColor: COLORS.errorTint, borderRadius: 10 },
  footer: { padding: 14, backgroundColor: '#151D2B', borderTopWidth: 1, borderTopColor: COLORS.border },
});
