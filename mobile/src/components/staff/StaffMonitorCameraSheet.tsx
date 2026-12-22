import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { AppSheet } from '@/components/common/AppSheet';
import { WorkflowButton, WorkflowChip } from '@/components/common/WorkflowUI';
import { useLanguage } from '@/contexts/LanguageContext';
import { COLORS } from '@/constants/theme';
import {
  monitorLabel,
  parkingMonitorApi,
  type MonitorSource,
  type MonitorScanRequest,
} from '@/services/api/parkingMonitor';
export function StaffMonitorCameraSheet({
  source,
  clockOffset = 0,
  onClose,
  onRefresh,
}: {
  source: MonitorSource;
  clockOffset?: number;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const [image, setImage] = useState<string | null>(null),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [retry, setRetry] = useState(0),
    [command, setCommand] = useState<MonitorScanRequest | null>(null),
    [now, setNow] = useState(Date.now());
  const mounted = useRef(false),
    inFlight = useRef(false),
    requestId = useRef<string | null>(null);
  useEffect(() => {
    mounted.current = true;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setImage(null);
    setError('');
    void parkingMonitorApi
      .camera(source.floorId)
      .then((response) => {
        if (!response.success || !response.data)
          throw new Error(response.message || 'Unable to load camera image.');
        if (active) setImage(response.data.image);
      })
      .catch((cause) => {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Unable to load camera image.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [source.floorId, source.lastScanAt, retry]);
  const current = command
    ? source.request?.requestId === command.requestId
      ? source.request
      : command
    : source.request || null;
  const waiting =
    current &&
    ['requested', 'scanning'].includes(current.status) &&
    new Date(current.expiresAt).getTime() > now + clockOffset;
  const request = async () => {
    if (inFlight.current || waiting) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    if (current && !waiting) requestId.current = null;
    requestId.current ||= randomUUID();
    try {
      const response = await parkingMonitorApi.requestScan(source.floorId, requestId.current);
      if (!response.success || !response.data)
        throw new Error(response.message || 'Unable to request a scan.');
      if (mounted.current) {
        setCommand(response.data);
        await onRefresh();
      }
    } catch (cause) {
      if (mounted.current)
        setError(cause instanceof Error ? cause.message : 'Unable to request a scan.');
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const status =
    current && !waiting && ['requested', 'scanning'].includes(current.status)
      ? 'expired'
      : current?.status;
  return (
    <AppSheet visible title={t('Parking camera')} onClose={onClose} busy={busy}>
      <Text style={s.title}>
        {t(monitorLabel(source.status))} · {t(source.autoScan ? 'Auto-scan on' : 'Auto-scan off')}
      </Text>
      <Text style={s.body}>
        {t(
          'The desktop staff camera is the image source. Keep that camera page open to receive new scans.',
        )}
      </Text>
      <Text style={s.body}>
        {t('Last saved scan')}:{' '}
        {source.lastScanAt ? new Date(source.lastScanAt).toLocaleString() : t('Not available')}
      </Text>
      {loading ? (
        <ActivityIndicator color={COLORS.gold} />
      ) : image ? (
        <Image
          accessibilityLabel={t('Latest saved camera image')}
          source={{ uri: image }}
          style={s.image}
          resizeMode="contain"
          onError={() => setError('Unable to display this image.')}
        />
      ) : (
        <Text style={s.body}>{t('No camera image is available yet.')}</Text>
      )}
      {!!source.lastError && <Text style={s.error}>{t(source.lastError)}</Text>}
      {!!current && (
        <View style={s.result}>
          <Text accessibilityRole="alert" style={s.title}>
            {t(`Scan request: ${status}`)}
          </Text>
          <Text style={s.body}>
            {t(
              current.message ||
                (waiting
                  ? 'Waiting for the desktop camera to capture and save a new scan.'
                  : 'Refresh the image to inspect the saved result.'),
            )}
          </Text>
        </View>
      )}
      <WorkflowButton
        title={t(waiting ? 'Waiting for scan…' : 'Request a new scan')}
        loading={busy}
        disabled={!source.canRequestScan || Boolean(waiting)}
        onPress={() => void request()}
      />
      <WorkflowChip
        onPress={() => {
          setRetry((value) => value + 1);
          void onRefresh();
        }}
      >
        {t('Refresh status')}
      </WorkflowChip>
      {!!error && (
        <Text accessibilityRole="alert" style={s.error}>
          {t(error)}
        </Text>
      )}
    </AppSheet>
  );
}
const s = StyleSheet.create({
  title: { color: COLORS.textPrimary, fontSize: 16, fontWeight: '700' },
  body: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 22 },
  image: { width: '100%', height: 230, backgroundColor: COLORS.background, borderRadius: 12 },
  error: { color: COLORS.error, fontSize: 14, lineHeight: 22 },
  result: { backgroundColor: COLORS.goldTint, padding: 14, borderRadius: 12, gap: 8 },
});
