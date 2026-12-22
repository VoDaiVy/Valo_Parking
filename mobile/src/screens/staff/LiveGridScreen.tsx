import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ParkingMap2D } from '@/components/booking/ParkingMap2D';
import { AppSheet } from '@/components/common/AppSheet';
import { WorkflowChip } from '@/components/common/WorkflowUI';
import { StaffMonitorSlotSheet } from '@/components/staff/StaffMonitorSlotSheet';
import { StaffMonitorCameraSheet } from '@/components/staff/StaffMonitorCameraSheet';
import { StaffViolationDetailModal } from '@/components/staff/StaffViolationDetailModal';
import { COLORS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
import { useParkingMonitor } from '@/hooks/useParkingMonitor';
import type { StaffTabParamList } from '@/navigation/StaffNavigator';
import type { SlotAuditLog } from '@/services/api/operations';
import { monitorLabel, type MonitorSlot } from '@/services/api/parkingMonitor';
const EMPTY_SLOTS: [] = [];
const ignoreSelection = () => undefined;
export default function LiveGridScreen({
  navigation,
}: BottomTabScreenProps<StaffTabParamList, 'LiveGrid'>) {
  const { t } = useLanguage();
  const { data, loading, error, refresh, connected, clockOffset } = useParkingMonitor();
  const [floorId, setFloorId] = useState<string | null | undefined>(undefined);
  const [floorPicker, setFloorPicker] = useState(false),
    [camera, setCamera] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [violation, setViolation] = useState<SlotAuditLog | null>(null);
  const [search, setSearch] = useState(''),
    [list, setList] = useState<'vehicles' | 'alerts' | 'spaces'>('vehicles');
  const selectedFloor =
    floorId === undefined ? data?.floors[0] : data?.floors.find((f) => f._id === floorId);
  const selectedFloorId = selectedFloor?._id;
  useEffect(() => {
    if (data && floorId && !data.floors.some((f) => f._id === floorId)) {
      setFloorId(undefined);
      setSelectedId(null);
    }
  }, [data, floorId]);
  const slots = useMemo(
    () => data?.slots.filter((s) => !selectedFloorId || s.floorId === selectedFloorId) || [],
    [data, selectedFloorId],
  );
  const alerts = slots.filter(
    (s) =>
      s.observation.isViolation ||
      ['OVERDUE_TRANSIT', 'OVERDUE_EXIT'].includes(s.observation.violationType || ''),
  );
  const selected = data?.slots.find((s) => s.slotId === selectedId);
  const source = data?.sourceHealth.find((s) => s.floorId === selectedFloorId);
  const summary = selectedFloor?.summary || data?.summary;
  const normalized = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const vehicles = slots.filter(
    (slot) =>
      slot.physicallyOccupied ||
      (slot.assignment &&
        !data?.slots.some(
          (actual) =>
            actual.physicallyOccupied &&
            normalized(actual.observation.detectedPlate || '') ===
              normalized(slot.assignment!.licensePlate),
        )),
  );
  const displayed = (list === 'alerts' ? alerts : list === 'spaces' ? slots : vehicles).filter(
    (s) =>
      !search.trim() ||
      normalized(s.slotCode).includes(normalized(search)) ||
      normalized(s.observation.detectedPlate || s.assignment?.licensePlate || '').includes(
        normalized(search),
      ),
  );
  const inspect = (slot: MonitorSlot) => setSelectedId(slot.slotId);
  return (
    <SafeAreaView edges={['top']} style={s.safe}>
      <ScrollView
        contentContainerStyle={s.content}
        refreshControl={
          <RefreshControl
            refreshing={loading && Boolean(data)}
            onRefresh={() => void refresh()}
            tintColor={COLORS.gold}
          />
        }
        keyboardShouldPersistTaps="handled"
      >
        <View style={s.header}>
          <View style={{ flex: 1 }}>
            <Text style={s.title}>{t('Floor monitor')}</Text>
            <Text style={s.small}>
              {t(connected ? 'Updates connected' : 'Periodic updates')} ·{' '}
              {data ? new Date(data.generatedAt).toLocaleTimeString() : t('Loading…')}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Refresh status')}
            disabled={loading}
            onPress={() => void refresh()}
            style={s.iconButton}
          >
            <Ionicons name="refresh-outline" size={23} color={COLORS.gold} />
          </Pressable>
        </View>
        <View style={s.toolbar}>
          <WorkflowChip onPress={() => navigation.navigate('Manage', { screen: 'ParkingOperations' })}>
            {t('Violation logs')}{data ? ` · ${data.alerts.filter(slot => slot.observation.isViolation).length}` : ''}
          </WorkflowChip>
          <WorkflowChip onPress={() => setFloorPicker(true)}>
            {selectedFloor?.name || t('All floors')}
          </WorkflowChip>
          {selectedFloor && (
            <WorkflowChip onPress={() => setCamera(true)}>{t('Parking camera')}</WorkflowChip>
          )}
        </View>
        {!!error && (
          <View style={s.warning}>
            <Text accessibilityRole="alert" style={s.error}>
              {t(error)}
            </Text>
            {data && (
              <Text style={s.small}>
                {t('Showing last known data. Refresh before taking action.')}
              </Text>
            )}
            <WorkflowChip onPress={() => void refresh()}>{t('Retry')}</WorkflowChip>
          </View>
        )}
        {loading && !data && <ActivityIndicator color={COLORS.gold} />}
        {!loading && !data && !error && (
          <Text style={s.body}>{t('No parking data is available.')}</Text>
        )}
        {data && summary && (
          <>
            {source && (
              <View style={s.source}>
                <Ionicons
                  name="camera-outline"
                  size={18}
                  color={source.status === 'online' ? COLORS.success : COLORS.warning}
                />
                <View style={{ flex: 1 }}>
                  <Text style={s.body}>
                    {t('Parking camera')}: {t(monitorLabel(source.status))}
                  </Text>
                  <Text style={s.small}>
                    {t('Last saved scan')}:{' '}
                    {source.lastScanAt
                      ? new Date(source.lastScanAt).toLocaleString()
                      : t('Not available')}
                  </Text>
                </View>
              </View>
            )}
            <View style={s.metrics}>
              {(
                [
                  ['available', 'Available', COLORS.success],
                  ['occupied', 'Occupied', COLORS.staffBlue],
                  ['reserved', 'Reserved', COLORS.gold],
                  ['held', 'On hold', COLORS.warning],
                  ['maintenance', 'Maintenance', COLORS.error],
                ] as const
              ).map(([key, label, color]) => (
                <View key={key} style={s.metric}>
                  <Text style={[s.value, { color }]}>{summary[key]}</Text>
                  <Text style={s.metricLabel}>{t(label)}</Text>
                </View>
              ))}
            </View>
            <Text style={s.small}>
              {t('Physical vehicles')}: {summary.physicalOccupied} · {t('Active sessions')}:{' '}
              {selectedFloor
                ? data.sessions.filter(
                    (session) =>
                      String(
                        typeof session.floorId === 'object'
                          ? session.floorId?._id
                          : session.floorId,
                      ) === selectedFloorId,
                  ).length
                : data.sessions.length}
            </Text>
            {!!alerts.length && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('Review parking alerts')}
                onPress={() => setList('alerts')}
                style={s.alert}
              >
                <Ionicons name="warning-outline" size={20} color={COLORS.warning} />
                <Text style={[s.body, { flex: 1 }]}>
                  {alerts.length} {t('parking alerts need review')}
                </Text>
                <Ionicons name="chevron-forward" size={18} color={COLORS.warning} />
              </Pressable>
            )}
            {!selectedFloor ? (
              <View style={s.cards}>
                {data.floors.map((floor) => (
                  <Pressable
                    key={floor._id}
                    accessibilityRole="button"
                    onPress={() => {
                      setFloorId(floor._id);
                      setSelectedId(null);
                    }}
                    style={s.card}
                  >
                    <Text style={s.heading}>{floor.name}</Text>
                    <Text style={s.body}>
                      {floor.summary.available} {t('Available')} · {floor.summary.physicalOccupied}{' '}
                      {t('Physical vehicles')}
                    </Text>
                    <Text style={s.small}>
                      {t(
                        monitorLabel(
                          data.sourceHealth.find((source) => source.floorId === floor._id)
                            ?.status || 'offline',
                        ),
                      )}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <View style={s.map}>
                <Text style={s.heading}>{selectedFloor.name}</Text>
                <Text style={s.small}>{t('Tap a space to inspect or handle an alert.')}</Text>
                <View style={s.legend}>
                  {[
                    ['Available', COLORS.success],
                    ['Occupied', COLORS.staffBlue],
                    ['On hold', COLORS.warning],
                    ['Violation', COLORS.error],
                  ].map(([label, color]) => (
                    <Text key={label} style={[s.small, { color }]}>
                      {t(label)}
                    </Text>
                  ))}
                </View>
                <ParkingMap2D
                  floor={selectedFloor}
                  floorSlots={EMPTY_SLOTS}
                  selectedSlot={null}
                  onSelectSlot={ignoreSelection}
                  interactionMode="monitor"
                  monitorSlots={slots}
                  dbSlots={data.dbSlots.filter((slot) => String(slot.floorID) === selectedFloorId)}
                  inspectedSlotCode={selected?.slotCode}
                  onInspectSlot={(slot) => {
                    const item = slots.find((item) => item.slotCode === slot.slotCode);
                    if (item) inspect(item);
                  }}
                />
              </View>
            )}
            <View style={s.toolbar}>
              <WorkflowChip selected={list === 'spaces'} onPress={() => setList('spaces')}>
                {t('Spaces')}
              </WorkflowChip>
              <WorkflowChip selected={list === 'vehicles'} onPress={() => setList('vehicles')}>
                {t('Vehicles')}
              </WorkflowChip>
              <WorkflowChip selected={list === 'alerts'} onPress={() => setList('alerts')}>
                {t('Alerts')}
              </WorkflowChip>
            </View>
            <TextInput
              accessibilityLabel={t('Search by license plate or space')}
              placeholder={t('Search plates or spaces…')}
              placeholderTextColor={COLORS.textMuted}
              value={search}
              onChangeText={setSearch}
              style={s.search}
            />
            {displayed.map((slot) => (
              <Pressable
                key={slot.slotId}
                accessibilityRole="button"
                onPress={() => inspect(slot)}
                style={s.vehicle}
              >
                <Ionicons
                  name={
                    slot.observation.isViolation
                      ? 'warning-outline'
                      : slot.physicallyOccupied
                        ? 'car-outline'
                        : 'time-outline'
                  }
                  size={23}
                  color={slot.observation.isViolation ? COLORS.error : COLORS.gold}
                />
                <View style={{ flex: 1 }}>
                  <Text style={s.heading}>
                    {slot.slotCode} ·{' '}
                    {slot.observation.detectedPlate || slot.assignment?.licensePlate || '—'}
                  </Text>
                  <Text style={s.small}>
                    {t(monitorLabel(slot.observation.violationType || slot.operationalStatus))} ·{' '}
                    {t(monitorLabel(slot.observation.freshness))}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
              </Pressable>
            ))}
            {!displayed.length && (
              <Text style={s.body}>{t('No matching vehicles or alerts.')}</Text>
            )}
          </>
        )}
      </ScrollView>
      <AppSheet
        visible={floorPicker}
        title={t('Select parking floor')}
        onClose={() => setFloorPicker(false)}
      >
        <WorkflowChip
          selected={floorId === null}
          onPress={() => {
            setFloorId(null);
            setSelectedId(null);
            setFloorPicker(false);
          }}
        >
          {t('All floors')}
        </WorkflowChip>
        {data?.floors.map((floor) => (
          <WorkflowChip
            key={floor._id}
            selected={selectedFloorId === floor._id}
            onPress={() => {
              setFloorId(floor._id);
              setSelectedId(null);
              setFloorPicker(false);
            }}
          >
            {floor.name}
          </WorkflowChip>
        ))}
      </AppSheet>
      {selected && !violation && (
        <StaffMonitorSlotSheet
          key={selected.slotId}
          slot={selected}
          clockOffset={clockOffset}
          onClose={() => setSelectedId(null)}
          onUpdated={refresh}
          onSession={(session) => {
            setSelectedId(null);
            navigation.navigate('Sessions', { screen: 'SessionDetail', params: { session } });
          }}
          onViolation={setViolation}
        />
      )}
      {camera && source && (
        <StaffMonitorCameraSheet
          key={source.floorId}
          source={source}
          clockOffset={clockOffset}
          onClose={() => setCamera(false)}
          onRefresh={refresh}
        />
      )}
      {violation && (
        <StaffViolationDetailModal
          log={violation}
          onClose={() => {
            setViolation(null);
            void refresh();
          }}
          onUpdated={refresh}
        />
      )}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: 16, paddingBottom: 32, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: COLORS.textPrimary, fontWeight: '700', fontSize: 25 },
  heading: { color: COLORS.textPrimary, fontSize: 15, fontWeight: '700' },
  body: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 22 },
  small: { color: COLORS.textMuted, fontSize: 12, lineHeight: 19 },
  iconButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  source: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 12,
  },
  metrics: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 10,
  },
  metric: { minWidth: '30%', flexGrow: 1, alignItems: 'center', padding: 8, gap: 5 },
  value: { fontSize: 23, fontWeight: '700' },
  metricLabel: { color: COLORS.textSecondary, fontSize: 12 },
  alert: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    padding: 13,
    borderRadius: 12,
    backgroundColor: COLORS.warningTint,
  },
  map: {
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    overflow: 'hidden',
    gap: 10,
    paddingTop: 14,
  },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 12 },
  cards: { gap: 10 },
  card: { borderRadius: 12, padding: 16, backgroundColor: COLORS.surface, gap: 8 },
  search: {
    color: COLORS.textPrimary,
    fontSize: 15,
    minHeight: 48,
    padding: 12,
    borderRadius: 12,
    backgroundColor: COLORS.surfaceElevated,
  },
  vehicle: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  warning: { backgroundColor: COLORS.warningTint, padding: 14, borderRadius: 12, gap: 8 },
  error: { color: COLORS.error, fontSize: 14, lineHeight: 22 },
});
