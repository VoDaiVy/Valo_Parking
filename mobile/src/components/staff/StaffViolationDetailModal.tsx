import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, Image, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS, RADIUS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
import { operationsService, type SlotAuditLog, type ViolationRecipientDetails } from '@/services/api/operations';
import type { ParkingIncident } from '@/services/api/violationIncidents';
import { formatLicensePlateInput } from '@/utils/licensePlateInput';
import { buildViolationDialUrl } from '@/utils/violationContact';
import { StaffViolationPolicyPanel } from './StaffViolationPolicyPanel';
import { StaffViolationNotifyForm } from './StaffViolationNotifyForm';

type Props = { log: SlotAuditLog | null; onClose: () => void; onUpdated: () => void | Promise<void> };
function Button({ title, onPress, disabled = false, primary = false, icon }: {
  title: string; onPress: () => void; disabled?: boolean; primary?: boolean; icon?: ComponentProps<typeof Ionicons>['name'];
}) {
  const { t } = useLanguage();
  return <Pressable accessibilityRole="button" accessibilityLabel={t(title)} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, primary && styles.primaryButton, disabled && styles.disabled, pressed && !disabled && { opacity: 0.8 }]}>
    {icon && <Ionicons name={icon} size={18} color={primary ? COLORS.textInverse : COLORS.textPrimary} />}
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
  const mounted = useRef(false);
  const busyRef = useRef(false);
  const recipientSequence = useRef(0);
  const [operationBusy, setOperationBusy] = useState(false);
  const [policyBusy, setPolicyBusy] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [policyRefresh, setPolicyRefresh] = useState(0);
  const [incident, setIncident] = useState<ParkingIncident | null>(null);
  const [recipient, setRecipient] = useState<ViolationRecipientDetails | null>(null);
  const [recipientLoading, setRecipientLoading] = useState(log.status === 'PENDING');
  const [recipientError, setRecipientError] = useState('');
  const [evidence, setEvidence] = useState<{ evidenceSnapshot?: string | null; fullSnapshot?: string | null }>({});
  const [evidenceLoading, setEvidenceLoading] = useState(true);
  const [evidenceError, setEvidenceError] = useState('');
  const [fullImage, setFullImage] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [composer, setComposer] = useState(false);
  const [allowConfirmation, setAllowConfirmation] = useState(false);
  const [error, setError] = useState('');
  const busy = operationBusy || policyBusy || formBusy;
  const pending = log.status === 'PENDING' && incident?.active !== false;
  const dialUrl = buildViolationDialUrl(recipient?.recipient.phone);
  const correction = log.isNowInCorrectSlot || log.vehicleCurrentStatus?.status === 'SELF_CORRECTED';
  const vehicleGone = log.isVehicleGone || log.isSlotEmpty;
  const canAllow = pending && !vehicleGone && !correction && !log.isRoamingMismatch;
  const session = typeof log.sessionId === 'object' ? log.sessionId : null;
  const plateKey = (value?: string) => String(value || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const verifiedSession = session?.status === 'active' && !session.checkOutTime && session._id && plateKey(log.detectedPlate)
    && plateKey(session.licensePlate) === plateKey(log.detectedPlate) ? session : null;
  const knownIncidentId = typeof log.incidentId === 'object' ? log.incidentId?._id : log.incidentId;
  const plate = formatLicensePlateInput(recipient?.vehicle.plate || incident?.normalizedPlate || log.detectedPlate || '').replace(/\s+/g, '');
  const snapshot = fullImage ? evidence.fullSnapshot : evidence.evidenceSnapshot;
  const loadRecipient = useCallback(async () => {
    const sequence = ++recipientSequence.current;
    setRecipientLoading(true); setRecipientError('');
    try {
      const response = await operationsService.getViolationRecipient(log._id);
      if (!response.success || !response.data) throw new Error(response.message || 'Unable to load vehicle owner.');
      if (mounted.current && sequence === recipientSequence.current) setRecipient(response.data);
    } catch (cause) {
      if (mounted.current && sequence === recipientSequence.current) setRecipientError(cause instanceof Error ? cause.message : 'Unable to load vehicle owner.');
    } finally { if (mounted.current && sequence === recipientSequence.current) setRecipientLoading(false); }
  }, [log._id]);
  const loadEvidence = useCallback(async () => {
    setEvidenceLoading(true); setEvidenceError(''); setImageFailed(false);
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
    return () => { mounted.current = false; recipientSequence.current++; };
  }, [loadEvidence, loadRecipient, log.status]);
  const callOwner = async () => {
    if (!dialUrl || busyRef.current || policyBusy || formBusy) return;
    busyRef.current = true; setOperationBusy(true); setError('');
    try { await Linking.openURL(dialUrl); }
    catch { if (mounted.current) setError('Unable to open the phone dialer on this device.'); }
    finally { busyRef.current = false; if (mounted.current) setOperationBusy(false); }
  };
  const allowSlot = async () => {
    if (!allowConfirmation || busyRef.current || busy || !pending || !verifiedSession) return;
    busyRef.current = true; setOperationBusy(true); setError('');
    try {
      const response = await operationsService.resolveViolation({ logId: log._id, slotCode: log.slotCode,
        floorId: typeof log.floorId === 'object' ? log.floorId._id : log.floorId,
        action: 'REASSIGN_SLOT', newSlotCode: log.slotCode, sessionId: verifiedSession._id,
        note: 'Staff approved parking in this space after reviewing the active session.',
      });
      if (!response.success) throw new Error(response.message || 'Unable to update the violation.');
      if (!mounted.current) return;
      setAllowConfirmation(false); setPolicyRefresh(value => value + 1);
      try { await onUpdated(); if (mounted.current) onClose(); }
      catch { if (mounted.current) setError('The violation was saved, but the list could not refresh.'); }
    } catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : 'Unable to update the violation.'); }
    finally { busyRef.current = false; if (mounted.current) setOperationBusy(false); }
  };
  const close = () => { if (!busy && !busyRef.current) { if (composer) setComposer(false); else onClose(); } };
  const openComposer = () => { if (!busy) { setComposer(true); setAllowConfirmation(false); setError(''); } };
  return <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
    <View style={[styles.backdrop, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.sheet, { width: Math.min(width - 24, 720), maxHeight: height - insets.top - insets.bottom - 24 }]} accessibilityViewIsModal>
        <View style={styles.header}>
          {composer ? <Pressable accessibilityRole="button" accessibilityLabel={t('Back to violation')} disabled={busy} onPress={close} style={styles.iconButton}><Ionicons name="arrow-back" size={23} color={COLORS.textPrimary} /></Pressable>
            : <View style={styles.iconBox}><Ionicons name="alert-circle-outline" size={24} color={COLORS.gold} /></View>}
          <View style={{ flex: 1 }}><Text style={styles.eyebrow}>VALO PARKING</Text><Text style={styles.title}>{t(composer ? 'Notify the vehicle owner' : 'Violation details')}</Text></View>
          {!composer && <Pressable accessibilityRole="button" accessibilityLabel={t('Close violation details')} disabled={busy} onPress={close} style={styles.iconButton}><Ionicons name="close" size={23} color={COLORS.textSecondary} /></Pressable>}
        </View>
        <ScrollView style={composer ? { display: 'none' } : undefined} accessibilityElementsHidden={composer} importantForAccessibility={composer ? 'no-hide-descendants' : 'auto'} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
          <View style={styles.vehicleHeader}>
            <View style={{ flex: 1 }}><Text style={styles.caption}>{t('LICENSE PLATE')}</Text><Text selectable style={styles.plate}>{plate || t('Unidentified plate')}</Text></View>
            <View style={styles.status}><Text style={[styles.small, { color: pending ? COLORS.warning : COLORS.success }]}>{t(pending ? 'Pending' : incident?.status === 'dismissed' || log.status === 'DISMISSED' ? 'Dismissed' : 'Resolved')}</Text></View>
          </View>
          <Text style={styles.muted}>{[typeof log.floorId === 'object' ? log.floorId.name : recipient?.vehicle.floorName, new Date(log.createdAt).toLocaleString()].filter(Boolean).join(' · ')}</Text>
          <View style={styles.slotRow}>
            <View style={styles.slot}><Text style={styles.caption}>{t('ASSIGNED SPACE')}</Text><Text style={[styles.spaceCode, { color: COLORS.success }]}>{recipient?.vehicle.expectedSlot || incident?.expectedSlot || log.expectedSlot || '—'}</Text></View>
            <Ionicons name="arrow-forward" size={18} color={COLORS.textMuted} />
            <View style={[styles.slot, styles.actualSlot]}><Text style={styles.caption}>{t('PARKED AT')}</Text><Text style={[styles.spaceCode, { color: COLORS.error }]}>{incident?.actualSlot || log.slotCode}</Text></View>
          </View>
          {!!log.violationMessage && <Text style={styles.body}>{log.violationMessage}</Text>}
          {!!log.vehicleCurrentStatus?.message && <Text style={styles.muted}>{log.vehicleCurrentStatus.message}</Text>}
          <View style={styles.section}>
            <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>{t('CAMERA EVIDENCE')}</Text><Button title={fullImage ? 'Cropped space' : 'Full parking lot'} disabled={evidenceLoading || busy} onPress={() => { setFullImage(value => !value); setImageFailed(false); }} icon="expand-outline" /></View>
            <Text style={styles.small}>{t('Evidence captured at detection time. Check the live camera before confirming a continued violation.')}</Text>
            {evidenceLoading ? <ActivityIndicator color={COLORS.gold} /> : snapshot && !imageFailed
              ? <Image accessibilityLabel={t(fullImage ? 'Full parking lot evidence' : 'Cropped parking space evidence')} source={{ uri: snapshot }} resizeMode="contain" style={styles.image} onError={() => setImageFailed(true)} />
              : <Text style={styles.muted}>{t(evidenceError || (imageFailed ? 'Unable to display this image.' : 'No evidence image available.'))}</Text>}
            {(evidenceError || imageFailed) && <Button title="Retry evidence" onPress={() => void loadEvidence()} disabled={busy} />}
          </View>
          {pending && <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('VEHICLE OWNER')}</Text>
            {recipientLoading ? <ActivityIndicator color={COLORS.gold} /> : recipient ? <>
              <View style={styles.detailRow}><Text style={styles.muted}>{t('Full name')}</Text><Text selectable style={styles.detailValue}>{recipient.recipient.name || t(recipient.recipient.kind === 'WALK_IN' ? 'Walk-in guest' : 'Not available')}</Text></View>
              <View style={styles.detailRow}><Text style={styles.muted}>{t('Phone')}</Text><Text selectable style={styles.detailValue}>{recipient.recipient.phone || t('Not available')}</Text></View>
              {!!recipient.recipient.email && <View style={styles.detailRow}><Text style={styles.muted}>{t('Email')}</Text><Text selectable style={styles.detailValue}>{recipient.recipient.email}</Text></View>}
              {!!recipient.vehicle.checkInTime && <View style={styles.detailRow}><Text style={styles.muted}>{t('Checked in')}</Text><Text style={styles.detailValue}>{new Date(recipient.vehicle.checkInTime).toLocaleString()}</Text></View>}
              <Button title="Call vehicle owner" icon="call-outline" disabled={busy || !dialUrl} onPress={() => void callOwner()} />
              <Text style={styles.small}>{t(dialUrl ? 'Opens your phone dialer. Record direct contact only after speaking with the driver.' : 'No valid phone number is available for this parking session.')}</Text>
            </> : <><Text accessibilityRole="alert" style={styles.error}>{t(recipientError)}</Text><Button title="Retry owner details" onPress={() => void loadRecipient()} disabled={busy} /></>}
          </View>}
          {!pending && <View style={styles.notice}>
            <Text style={styles.sectionTitle}>{t('RESOLUTION HISTORY')}</Text>
            {!!log.resolverName && <Text style={styles.body}>{t('Handled by')}: {log.resolverName}</Text>}
            {!!log.resolvedAt && <Text style={styles.muted}>{new Date(log.resolvedAt).toLocaleString()}</Text>}
            <Text style={styles.body}>{log.resolutionNote || incident?.audit?.at(-1)?.note || t('This alert is closed.')}</Text>
          </View>}
          <StaffViolationPolicyPanel logId={log._id} incidentId={knownIncidentId} pending={log.status === 'PENDING'} onIncidentChange={setIncident}
            onUpdated={onUpdated} onNotify={openComposer} refreshToken={policyRefresh} disabled={operationBusy || composer} onBusyChange={setPolicyBusy}
            onAllowSlot={canAllow ? () => setAllowConfirmation(true) : undefined} allowDisabled={!verifiedSession}
            allowHint={canAllow && !verifiedSession ? 'Allow space requires a verified active parking session for this license plate.' : undefined} />
          {allowConfirmation && pending && <View style={styles.notice}>
            <Text style={styles.body}>{t('Approve parking in this space and close the violation?')}</Text><Text style={styles.spaceCode}>{log.slotCode}</Text>
            <View style={styles.actionRow}><Button title="Back" disabled={busy} onPress={() => setAllowConfirmation(false)} /><Button title="Confirm action" primary disabled={busy} onPress={() => void allowSlot()} /></View>
          </View>}
          {!composer && !!error && <Text accessibilityRole="alert" style={styles.error}>{t(error)}</Text>}
        </ScrollView>
        {composer && <StaffViolationNotifyForm logId={log._id} incidentId={incident?._id} details={recipient} loading={recipientLoading}
          loadError={recipientError} onRetry={() => void loadRecipient()} onCall={() => void callOwner()} canCall={Boolean(dialUrl)}
          disabled={operationBusy || policyBusy} onBusyChange={setFormBusy} onBack={() => setComposer(false)}
          onUpdated={async updated => { setIncident(updated); setPolicyRefresh(value => value + 1); await onUpdated(); }} />}
        {composer && !!error && <Text accessibilityRole="alert" style={[styles.error, { padding: 12 }]}>{t(error)}</Text>}
        {!composer && <View style={styles.footer}><Button title="Close" onPress={close} disabled={busy} /></View>}
      </KeyboardAvoidingView>
    </View>
  </Modal>;
}
const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#000000BB', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  sheet: { flexShrink: 1, backgroundColor: '#101722', borderRadius: RADIUS.xl, overflow: 'hidden', borderWidth: 1, borderColor: COLORS.border },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, backgroundColor: '#151D2B', borderBottomWidth: 1, borderBottomColor: COLORS.border },
  iconBox: { width: 44, height: 44, borderRadius: 14, backgroundColor: COLORS.goldTint, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { color: COLORS.gold, fontSize: 10, fontWeight: '700', letterSpacing: 1.5, marginBottom: 4 },
  title: { color: COLORS.textPrimary, fontSize: 19, fontWeight: '700' }, iconButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, gap: 16 }, section: { gap: 12, borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 16 },
  sectionHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  sectionTitle: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  vehicleHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }, caption: { color: COLORS.textMuted, fontSize: 11, fontWeight: '600' },
  plate: { color: COLORS.gold, fontSize: 24, fontWeight: '800', marginTop: 5, fontVariant: ['tabular-nums'] }, status: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: COLORS.surfaceElevated },
  muted: { color: COLORS.textSecondary, fontSize: 13, lineHeight: 20 }, body: { color: COLORS.textPrimary, fontSize: 14, lineHeight: 22 }, small: { color: COLORS.textMuted, fontSize: 12, lineHeight: 19 },
  slotRow: { flexDirection: 'row', alignItems: 'center', gap: 10 }, slot: { flex: 1, padding: 13, borderRadius: 12, borderWidth: 1, borderColor: COLORS.border, backgroundColor: '#0C121C', gap: 5 },
  actualSlot: { backgroundColor: '#2B1B22', borderColor: '#67333E' }, spaceCode: { color: COLORS.textPrimary, fontSize: 20, fontWeight: '700' }, image: { width: '100%', height: 220, backgroundColor: '#080C13', borderRadius: 12 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 14, alignItems: 'flex-start' }, detailValue: { flex: 1, textAlign: 'right', color: COLORS.textPrimary, fontSize: 14, lineHeight: 21, fontWeight: '600' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, button: { minHeight: 48, paddingHorizontal: 13, paddingVertical: 12, borderWidth: 1, borderColor: COLORS.borderLight, backgroundColor: '#1B2533', borderRadius: 11, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 },
  primaryButton: { backgroundColor: COLORS.gold, borderColor: COLORS.gold }, buttonText: { color: COLORS.textPrimary, fontSize: 14, fontWeight: '600', textAlign: 'center', flexShrink: 1 }, disabled: { opacity: 0.45 },
  notice: { borderWidth: 1, borderColor: '#6B592E', backgroundColor: '#252219', padding: 14, borderRadius: 12, gap: 10 }, error: { color: COLORS.error, fontSize: 13, lineHeight: 21 }, footer: { padding: 12, borderTopWidth: 1, borderTopColor: COLORS.border },
});
