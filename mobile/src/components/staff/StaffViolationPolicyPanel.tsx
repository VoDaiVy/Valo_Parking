import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { randomUUID } from 'expo-crypto';
import { COLORS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
import {
  violationIncidents,
  type IncidentAction,
  type IncidentQuote,
  type ParkingIncident,
} from '@/services/api/violationIncidents';

export function StaffViolationPolicyPanel({
  logId,
  onUpdated,
}: {
  logId: string;
  onUpdated: () => void | Promise<void>;
}) {
  const { language } = useLanguage();
  const vi = language === 'vi';
  const [incident, setIncident] = useState<ParkingIncident | null>(null);
  const [quote, setQuote] = useState<IncidentQuote | null>(null);
  const [note, setNote] = useState('');
  const [type, setType] = useState('WRONG_SLOT');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const key = useRef(randomUUID());
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const run = async (action: IncidentAction | 'open') => {
    if (inFlight.current) return;
    const current = generation.current;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      if (action === 'open') {
        const response = await violationIncidents.fromLog(logId);
        if (!response.success || !response.data)
          throw new Error(
            response.message || (vi ? 'Không thể mở hồ sơ.' : 'Unable to open incident.'),
          );
        if (current === generation.current) {
          setIncident(response.data);
          setType(response.data.type || 'WRONG_SLOT');
        }
      } else if (incident) {
        if (action === 'quote') {
          const response = await violationIncidents.quote(incident._id);
          if (!response.success || !response.data)
            throw new Error(response.message || 'Unable to quote');
          if (current === generation.current) setQuote(response.data);
        } else {
          const payload: Record<string, unknown> = { note: note.trim() };
          if (action === 'verify') payload.type = type;
          if (action === 'notify') {
            payload.channels = ['app', 'email', 'telegram'];
            payload.idempotencyKey = key.current;
          }
          if (action === 'recheck') { payload.stillViolating = true; payload.idempotencyKey = key.current; }
          if (action === 'issue' || action === 'escalate') {
            payload.revision = quote?.revision;
            payload.idempotencyKey = key.current;
          }
          const response = await violationIncidents.act(incident._id, action === 'recheck' ? 'confirm-continued' : action, payload);
          if (!response.success) throw new Error(response.message || 'Action failed');
          const refreshed = await violationIncidents.get(incident._id);
          if (current === generation.current) {
            if (refreshed.success && refreshed.data) setIncident(refreshed.data);
            setQuote(null);
            key.current = randomUUID();
            await onUpdated();
          }
        }
      }
    } catch (cause) {
      if (current === generation.current) {
        setError(
          cause instanceof Error ? cause.message : vi ? 'Thao tác thất bại.' : 'Action failed.',
        );
        setQuote(null);
      }
    } finally {
      inFlight.current = false;
      if (current === generation.current) setBusy(false);
    }
  };
  const allowed = incident?.allowedActions || [];
  const button = (label: string, action: IncidentAction | 'open') => (
    <Pressable
      key={action}
      accessibilityRole="button"
      disabled={busy}
      onPress={() => {
        if (action === 'issue' || action === 'escalate')
          Alert.alert(
            vi ? 'Xác nhận lập biên bản' : 'Confirm citation',
            quote?.deferred ? `${(quote.rateBasisPoints || 0) / 100}% - calculated at checkout` : `${quote?.fineAmount?.toLocaleString()} VND`,
            [
              { text: vi ? 'Hủy' : 'Cancel', style: 'cancel' },
              { text: vi ? 'Xác nhận' : 'Confirm', onPress: () => void run(action) },
            ],
          );
        else void run(action);
      }}
      style={[styles.button, busy && { opacity: 0.5 }]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.panel}>
      <Text style={styles.title}>{vi ? 'Xử lý theo chính sách' : 'Policy enforcement'}</Text>
      <Text style={styles.muted}>
        {vi
          ? 'Mức tiền do hệ thống tính. Chỉ lập biên bản sau khi xác minh lại.'
          : 'Amounts are calculated by policy. Recheck before issuing a charge.'}
      </Text>
      {!incident ? (
        button(vi ? 'Mở hồ sơ vi phạm' : 'Open incident', 'open')
      ) : (
        <>
          <Text style={styles.text}>
            {incident.normalizedPlate} · {incident.status}
          </Text>
          <Text style={styles.muted}>
            {vi ? 'Ô được cấp' : 'Assigned'}: {incident.expectedSlot || '—'} ·{' '}
            {vi ? 'Thực tế' : 'Actual'}: {incident.actualSlot || '—'}
          </Text>
          {incident.correctionDeadline && (
            <Text style={styles.text}>
              {vi ? 'Hạn di chuyển' : 'Correction deadline'}:{' '}
              {new Date(incident.correctionDeadline).toLocaleString()}
            </Text>
          )}
          {!incident.policySnapshot && (
            <Text style={styles.muted}>
              {vi
                ? 'Chưa có chính sách áp dụng: chỉ ghi nhận và nhắc nhở.'
                : 'No applicable policy: observation and warnings only.'}
            </Text>
          )}
          {allowed.includes('verify') && (
            <View accessibilityRole="radiogroup" style={styles.actions}>
              {[
                ['WRONG_SLOT', vi ? 'Sai ô' : 'Wrong space'],
                ['RESTRICTED_SLOT', vi ? 'Ô hạn chế' : 'Restricted space'],
                ['DOUBLE_PARKING', vi ? 'Chiếm nhiều ô' : 'Multiple spaces'],
                ['BLOCKED_ACCESS', vi ? 'Chặn lối' : 'Blocked access'],
              ].map(([code, label]) => (
                <Pressable
                  key={code}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: type === code, disabled: busy }}
                  disabled={busy}
                  onPress={() => setType(code)}
                  style={[styles.button, type === code && { borderColor: COLORS.gold }]}
                >
                  <Text style={styles.text}>{label}</Text>
                </Pressable>
              ))}
            </View>
          )}
          <TextInput
            accessibilityLabel={vi ? 'Ghi chú xác minh' : 'Verification note'}
            value={note}
            onChangeText={setNote}
            multiline
            maxLength={1000}
            placeholder={
              vi ? 'Ghi rõ bằng chứng và kết quả kiểm tra' : 'Evidence and inspection notes'
            }
            placeholderTextColor={COLORS.textMuted}
            style={styles.input}
            editable={!busy}
          />
          <View style={styles.actions}>
            {allowed.includes('verify') &&
              button(vi ? 'Xác minh vi phạm' : 'Verify violation', 'verify')}
            {allowed.includes('notify') &&
              button(vi ? 'Gửi nhắc theo chính sách' : 'Send policy warning', 'notify')}
            {allowed.includes('contact') &&
              button(vi ? 'Ghi nhận liên hệ trực tiếp' : 'Record direct contact', 'contact')}
            {allowed.includes('recheck') &&
              button(vi ? 'Xác nhận xe vẫn đỗ sai' : 'Confirm still violating', 'recheck')}
            {allowed.includes('correct') &&
              button(vi ? 'Xe đã khắc phục' : 'Mark corrected', 'correct')}
            {allowed.includes('dismiss') &&
              button(vi ? 'Bác bỏ cảnh báo' : 'Dismiss false alert', 'dismiss')}
            {allowed.includes('quote') &&
              button(vi ? 'Xem mức áp dụng' : 'Preview policy amount', 'quote')}
          </View>
          {incident?.escalation && <View style={styles.panel}><Text style={styles.title}>Current tier {incident.escalation.tierIndex + 1}</Text><Text style={styles.muted}>{incident.escalation.nextTierAt ? `Next tier: ${new Date(incident.escalation.nextTierAt).toLocaleString()}` : 'Final tier reached'}. New tier replaces the old charge; fresh verification is required.</Text></View>}
          {quote && (
            <View style={styles.panel}>
              <Text style={styles.title}>
                {quote.deferred ? `${(quote.rateBasisPoints || 0) / 100}% - calculated at checkout` : new Intl.NumberFormat(vi ? 'vi-VN' : 'en-US').format(quote.fineAmount || 0) + ' VND'}
              </Text>
              <Text style={styles.muted}>
                {quote.reason ||
                  (vi
                    ? 'Kiểm tra mức tiền trước khi xác nhận.'
                    : 'Review the policy amount before confirming.')}
              </Text>
              {allowed.includes('escalate') && button(vi ? 'X?c nh?n n?ng b?c' : 'Confirm escalation', 'escalate')}
              {allowed.includes('issue') &&
                button(vi ? 'Xác nhận lập biên bản' : 'Confirm issue', 'issue')}
            </View>
          )}
        </>
      )}
      {busy && <ActivityIndicator color={COLORS.gold} />}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  panel: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    padding: 14,
    gap: 10,
    backgroundColor: COLORS.surface,
  },
  title: { color: COLORS.gold, fontWeight: '700', fontSize: 15 },
  text: { color: COLORS.textPrimary, fontSize: 13 },
  muted: { color: COLORS.textMuted, fontSize: 12, lineHeight: 19 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: {
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 10,
  },
  buttonText: { color: COLORS.gold, fontWeight: '600', fontSize: 13 },
  input: {
    color: COLORS.textPrimary,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 12,
    minHeight: 80,
    textAlignVertical: 'top',
  },
  error: { color: '#fca5a5', fontSize: 13 },
});
