import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Button, Card, ScreenHeader } from '@/components/common';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
import type { StaffManagementStackParamList } from '@/navigation/StaffNavigator';
import { bookingService, type ServiceRequest } from '@/services/BookingService';

type Props = NativeStackScreenProps<StaffManagementStackParamList, 'ServiceRequests'>;
type Tab = 'open' | 'done' | 'cancelled';

const tabs: Array<{ key: Tab; label: string }> = [
  { key: 'open', label: 'Open' },
  { key: 'done', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
];

const asRecord = (value: unknown): Record<string, unknown> | undefined => (
  value && typeof value === 'object' ? value as Record<string, unknown> : undefined
);

const relation = (value: unknown) => asRecord(value);

const getPhotoUrl = (value: unknown) => {
  const record = asRecord(value);
  if (typeof value === 'string') return value;
  for (const key of ['url', 'secure_url', 'path']) {
    if (typeof record?.[key] === 'string') return record[key] as string;
  }
  return '';
};

const unwrapRequests = (response: unknown): ServiceRequest[] => {
  const root = asRecord(response);
  const nested = asRecord(root?.data);
  const values = [root?.data, nested?.data, response].find(Array.isArray);
  return Array.isArray(values) ? values as ServiceRequest[] : [];
};

const requestDetails = (request: ServiceRequest) => {
  const booking = relation(request.bookingId);
  const service = relation(request.serviceId);
  const customer = relation(booking?.userId);
  return {
    name: request.serviceName || (service?.name as string | undefined) || 'Additional service',
    plate: (booking?.licensePlate as string | undefined) || '-',
    slot: (booking?.slotCode as string | undefined) || (booking?.parkingSlot as string | undefined) || '-',
    customer: (customer?.username as string | undefined) || (customer?.email as string | undefined) || 'Customer',
    price: request.price ?? (service?.price as number | undefined) ?? 0,
    duration: request.timeCost ?? (service?.timeCost as number | undefined) ?? 0,
  };
};

function statusLabel(status: string, t: (key: string) => string) {
  if (status === 'in_progress') return t('In service');
  if (status === 'done') return t('Completed');
  if (status === 'rejected' || status === 'cancelled') return t('Cancelled');
  return t('Requested');
}

export function ServiceRequestsScreen({ navigation }: Props) {
  const { t } = useLanguage();
  const [tab, setTab] = useState<Tab>('open');
  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selected, setSelected] = useState<ServiceRequest | null>(null);

  const load = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true); else setLoading(true);
    try {
      const response = await bookingService.getServiceRequests({
        status: tab === 'open' ? 'pending,in_progress' : tab,
      });
      setRequests(unwrapRequests(response));
    } catch (error) {
      Alert.alert(t('Unable to load service requests'), error instanceof Error ? error.message : t('Please try again.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t, tab]);

  useEffect(() => { void load(); }, [load]);

  const pickEvidence = useCallback(async (action: 'start' | 'complete') => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(t('Photo permission required'), t('Allow photo access to continue this service step.'));
      return null;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
      quality: 0.8,
    });
    if (result.canceled || !result.assets[0]?.uri) return null;
    const asset = result.assets[0];
    return { uri: asset.uri, name: `service-${action}-${Date.now()}.jpg`, type: asset.mimeType || 'image/jpeg' };
  }, [t]);

  const mutate = useCallback(async (request: ServiceRequest, action: 'start' | 'complete' | 'reject') => {
    if (!request._id) return;
    setBusyId(request._id);
    try {
      if (action === 'reject') {
        await bookingService.updateServiceRequest(request._id, { action: 'reject', reason: 'Rejected by staff' });
      } else {
        const evidence = await pickEvidence(action);
        if (!evidence) return;
        const form = new FormData();
        form.append('action', action);
        form.append('evidence', evidence as unknown as Blob);
        await bookingService.updateServiceRequest(request._id, form);
      }
      await load(true);
    } catch (error) {
      Alert.alert(t('Unable to update service'), error instanceof Error ? error.message : t('Please try again.'));
    } finally {
      setBusyId(null);
    }
  }, [load, pickEvidence, t]);

  const emptyLabel = useMemo(() => {
    if (tab === 'done') return t('No completed services yet.');
    if (tab === 'cancelled') return t('No cancelled services.');
    return t('No open service requests.');
  }, [t, tab]);

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Service requests"
        subtitle="Review and complete add-on services for active bookings."
        onBack={() => navigation.goBack()}
        headerIcon="construct-outline"
        right={<Button title="Refresh" variant="ghost" onPress={() => void load(true)} />}
      />

      <View style={styles.tabs}>
        {tabs.map((item) => (
          <Pressable key={item.key} onPress={() => setTab(item.key)} style={[styles.tab, tab === item.key && styles.tabActive]}>
            <Text style={[styles.tabText, tab === item.key && styles.tabTextActive]}>{t(item.label)}</Text>
          </Pressable>
        ))}
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={COLORS.gold} />}
      >
        {loading ? <ActivityIndicator color={COLORS.gold} style={styles.loader} /> : null}
        {!loading && requests.length === 0 ? <Text style={styles.empty}>{emptyLabel}</Text> : null}
        {requests.map((request) => {
          const details = requestDetails(request);
          const isBusy = busyId === request._id;
          const progress = request.status === 'done' ? 1 : request.status === 'in_progress' ? 0.5 : 0;
          return (
            <Card key={request._id} style={styles.card}>
              <Pressable onPress={() => setSelected(request)}>
                <View style={styles.cardHeader}>
                  <View style={styles.titleWrap}>
                    <Text style={styles.serviceName}>{details.name}</Text>
                    <Text style={styles.meta}>{details.customer} - {details.plate} - {details.slot}</Text>
                  </View>
                  <Text style={styles.price}>{details.price.toLocaleString('vi-VN')} VND</Text>
                </View>
                <Text style={styles.duration}>{details.duration} min - {statusLabel(request.status, t)}</Text>
                <View style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
                </View>
                <View style={styles.progressLabels}>
                  <Text style={styles.progressLabel}>{t('Requested')}</Text>
                  <Text style={styles.progressLabel}>{t('In service')}</Text>
                  <Text style={styles.progressLabel}>{t('Completed')}</Text>
                </View>
              </Pressable>
              <View style={styles.actions}>
                {request.status === 'pending' ? <>
                  <Button title="Start service" onPress={() => void mutate(request, 'start')} loading={isBusy} style={styles.actionButton} />
                  <Button title="Reject & refund" variant="outline" onPress={() => void mutate(request, 'reject')} disabled={isBusy} style={styles.actionButton} />
                </> : null}
                {request.status === 'in_progress' ? <Button title="Complete service" onPress={() => void mutate(request, 'complete')} loading={isBusy} style={styles.actionButton} /> : null}
                {(request.status === 'done' || request.status === 'rejected' || request.status === 'cancelled') ? <Button title="View details" variant="ghost" onPress={() => setSelected(request)} style={styles.actionButton} /> : null}
              </View>
            </Card>
          );
        })}
      </ScrollView>

      <Modal visible={Boolean(selected)} transparent animationType="fade" onRequestClose={() => setSelected(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setSelected(null)}>
          <Pressable style={styles.modalCard} onPress={(event) => event.stopPropagation()}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{selected ? requestDetails(selected).name : ''}</Text>
              <Pressable onPress={() => setSelected(null)}><Ionicons name="close" size={24} color={COLORS.textSecondary} /></Pressable>
            </View>
            <Text style={styles.meta}>{selected ? `${requestDetails(selected).customer} - ${requestDetails(selected).plate}` : ''}</Text>
            {selected && getPhotoUrl(selected.preServicePhoto) ? <Image source={{ uri: getPhotoUrl(selected.preServicePhoto) }} style={styles.photo} /> : <Text style={styles.emptyPhoto}>{t('No pre-service photo')}</Text>}
            {selected && getPhotoUrl(selected.afterServicePhoto) ? <Image source={{ uri: getPhotoUrl(selected.afterServicePhoto) }} style={styles.photo} /> : <Text style={styles.emptyPhoto}>{t('No after-service photo')}</Text>}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: COLORS.background, flex: 1 },
  tabs: { flexDirection: 'row', gap: SPACING.sm, paddingHorizontal: SPACING.lg, paddingBottom: SPACING.sm },
  tab: { backgroundColor: COLORS.surface, borderRadius: RADIUS.md, paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm },
  tabActive: { backgroundColor: COLORS.gold },
  tabText: { color: COLORS.textSecondary, fontSize: FONT_SIZES.sm, fontWeight: '700' },
  tabTextActive: { color: COLORS.background },
  content: { gap: SPACING.md, padding: SPACING.lg, paddingTop: SPACING.sm },
  loader: { marginTop: SPACING.xl },
  empty: { color: COLORS.textMuted, fontSize: FONT_SIZES.md, paddingVertical: SPACING.xl, textAlign: 'center' },
  card: { backgroundColor: COLORS.surface, borderColor: COLORS.border, borderWidth: 1, gap: SPACING.sm },
  cardHeader: { alignItems: 'flex-start', flexDirection: 'row', gap: SPACING.sm },
  titleWrap: { flex: 1, minWidth: 0 },
  serviceName: { color: COLORS.textPrimary, fontSize: FONT_SIZES.md, fontWeight: '700' },
  meta: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, marginTop: 4 },
  price: { color: COLORS.goldLight, fontSize: FONT_SIZES.sm, fontWeight: '700' },
  duration: { color: COLORS.textSecondary, fontSize: FONT_SIZES.xs },
  progressTrack: { backgroundColor: COLORS.surfaceElevated, borderRadius: RADIUS.round, height: 7, overflow: 'hidden' },
  progressFill: { backgroundColor: COLORS.success, borderRadius: RADIUS.round, height: '100%' },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  progressLabel: { color: COLORS.textMuted, fontSize: 10 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm, marginTop: SPACING.xs },
  actionButton: { flexGrow: 1, minWidth: 130 },
  modalBackdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.72)', flex: 1, justifyContent: 'center', padding: SPACING.lg },
  modalCard: { backgroundColor: COLORS.surface, borderColor: COLORS.border, borderRadius: RADIUS.lg, borderWidth: 1, maxHeight: '85%', padding: SPACING.lg, width: '100%' },
  modalHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  modalTitle: { color: COLORS.textPrimary, flex: 1, fontSize: FONT_SIZES.lg, fontWeight: '700', marginRight: SPACING.sm },
  photo: { borderRadius: RADIUS.md, height: 190, marginTop: SPACING.md, width: '100%' },
  emptyPhoto: { color: COLORS.textMuted, fontSize: FONT_SIZES.sm, marginTop: SPACING.md },
});
