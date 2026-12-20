import { useLanguage } from '@/contexts/LanguageContext';
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import {
  ActivityIndicator,
  Animated,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ParkingMapLegend } from '@/components/booking/ParkingMapLegend';

import {
  ParkingMap2D,
  type ParkingSlotInspection,
} from '@/components/booking/ParkingMap2D';
import { EmptyState, ErrorState } from '@/components/common';
import { AppSheet } from '@/components/common/AppSheet';
import {
  AnimatedPressable,
  MetricStrip,
} from '@/components/staff';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import { sessionsService } from '@/services/api/sessions';
import { parkingFloorService } from '@/services/ParkingFloorService';
import type { ParkingFloor, Slot } from '@/types/booking.types';
import { resolveParkingSlotStatus } from '@/utils/parkingSlotStatus';

interface ActiveSession {
  _id: string;
  licensePlate: string;
  parkingSlot?: string;
  floorId?: string | { _id?: string };
  checkInTime: string;
  status: string;
  phone?: string;
  vehicleType?: string;
  expectedDurationHours?: number;
  userId?: string | {
    email?: string;
    username?: string;
  };
}

const getFloorId = (floor: ParkingFloor) =>
  String(floor._id ?? floor.id ?? floor.floorNumber);

const EMPTY_AVAILABLE_SLOTS: [] = [];
const ignoreSlotSelection = () => undefined;

const getSessionFloorId = (session: ActiveSession) =>
  String(
    typeof session.floorId === 'object'
      ? session.floorId?._id ?? ''
      : session.floorId ?? '',
  );

const getLayoutElements = (floor: ParkingFloor | null) => {
  if (!floor) return [];
  try {
    const layout = typeof floor.layoutData === 'string'
      ? JSON.parse(floor.layoutData)
      : floor.layoutData ?? floor.layout;
    return Array.isArray(layout?.elements) ? layout.elements : [];
  } catch {
    return [];
  }
};

function FloorDropdown({ floors, selected, sessions, onSelect }: {
  floors: ParkingFloor[]; selected: ParkingFloor | null; sessions: ActiveSession[];
  onSelect: (floor: ParkingFloor) => void;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: open ? 1 : 0, duration: 200, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [open, progress]);
  return (
    <View style={styles.floorPicker}>
      <AnimatedPressable accessibilityRole="button" accessibilityState={{ expanded: open }} disabled={!floors.length} onPress={() => setOpen(true)}>
        <View style={styles.floorPickerButton}>
          <Ionicons name="layers-outline" size={18} color={COLORS.goldLight} />
          <Text style={styles.floorPickerText}>{selected?.name ?? t('No parking floors')}</Text>
          <Animated.View style={{ transform: [{ rotate: progress.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] }) }] }}>
            <Ionicons name="chevron-down" size={16} color={COLORS.goldLight} />
          </Animated.View>
        </View>
      </AnimatedPressable>
      <AppSheet visible={open} title={t('Current floor')} onClose={() => setOpen(false)}>
        {floors.map((floor) => {
          const id = getFloorId(floor);
          const active = selected && getFloorId(selected) === id;
          const count = sessions.filter((session) => getSessionFloorId(session) === id).length;
          return (
            <AnimatedPressable key={id} accessibilityState={{ selected: Boolean(active) }} onPress={() => { onSelect(floor); setOpen(false); }}>
              <View style={styles.floorOption}>
                <Text style={[styles.floorPickerText, active && { color: COLORS.goldLight }]}>{floor.name}</Text>
                <Text style={styles.floorOptionCount}>{count} {t('active')}</Text>
                <Ionicons name={active ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={active ? COLORS.goldLight : COLORS.textMuted} />
              </View>
            </AnimatedPressable>
          );
        })}
      </AppSheet>
    </View>
  );
}

function MonitorMetric({ icon, label, value, color }: {
  icon: ComponentProps<typeof Ionicons>['name']; label: string; value: string | number; color: string;
}) {
  return (
    <View style={styles.monitorMetric}>
      <Ionicons name={icon} size={15} color={color} />
      <Text style={styles.monitorMetricLabel}>{label}</Text>
      <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.monitorMetricValue, { color }]}>{value}</Text>
    </View>
  );
}

export default function LiveGridScreen() {
  const { t: translateUi } = useLanguage();
  const [floors, setFloors] = useState<ParkingFloor[]>([]);
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [floorSlots, setFloorSlots] = useState<Slot[]>([]);
  const [selectedFloor, setSelectedFloor] = useState<ParkingFloor | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<ParkingSlotInspection | null>(null);
  const [loading, setLoading] = useState(true);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');

  const handleInspectSlot = useCallback((nextSlot: ParkingSlotInspection) => {
    setSelectedSlot((currentSlot) => {
      if (
        currentSlot?.slotCode === nextSlot.slotCode
        && currentSlot.status === nextSlot.status
        && currentSlot.dbSlot === nextSlot.dbSlot
        && currentSlot.session === nextSlot.session
      ) {
        return currentSlot;
      }
      return nextSlot;
    });
  }, []);

  const loadOverview = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    setError('');
    try {
      const [floorsData, sessionsResponse] = await Promise.all([
        parkingFloorService.getParkingFloors(),
        sessionsService.getActiveParkingStatus(),
      ]);
      setFloors(floorsData);
      setSessions(
        (sessionsResponse as { data?: ActiveSession[] }).data ?? [],
      );
    } catch (loadError: unknown) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Unable to load the parking grid.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const loadFloorSlots = useCallback(async (
    floorId: string,
    showLoading = true,
  ) => {
    if (showLoading) setSlotsLoading(true);
    try {
      setFloorSlots(await parkingFloorService.getSlotsByFloor(floorId));
    } catch (slotError: unknown) {
      if (showLoading) {
        setError(
          slotError instanceof Error
            ? slotError.message
            : 'Unable to load parking spaces.',
        );
        setFloorSlots([]);
      }
    } finally {
      if (showLoading) setSlotsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
    const interval = setInterval(() => {
      void loadOverview();
    }, 15000);
    return () => clearInterval(interval);
  }, [loadOverview]);

  useEffect(() => {
    if (floors.length === 0) {
      setSelectedFloor(null);
      return;
    }
    const selectedStillExists = selectedFloor
      ? floors.find((floor) => getFloorId(floor) === getFloorId(selectedFloor))
      : null;
    setSelectedFloor(selectedStillExists ?? floors[0]);
  }, [floors, selectedFloor]);

  const selectedFloorId = selectedFloor ? getFloorId(selectedFloor) : '';

  useEffect(() => {
    if (!selectedFloorId) return;
    setSelectedSlot(null);
    void loadFloorSlots(selectedFloorId);
    const interval = setInterval(() => {
      void loadFloorSlots(selectedFloorId, false);
    }, 15000);
    return () => clearInterval(interval);
  }, [loadFloorSlots, selectedFloorId]);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      loadOverview(),
      selectedFloor
        ? loadFloorSlots(getFloorId(selectedFloor))
        : Promise.resolve(),
    ]);
    setRefreshing(false);
  };

  const activeSessions = useMemo(
    () =>
      sessions.filter(
        (session) =>
          !session.status || session.status.toLowerCase() === 'active',
      ),
    [sessions],
  );
  const floorSessions = useMemo(
    () =>
      activeSessions.filter(
        (session) =>
          !selectedFloorId || getSessionFloorId(session) === selectedFloorId,
      ),
    [activeSessions, selectedFloorId],
  );
  const layoutElements = useMemo(
    () => getLayoutElements(selectedFloor),
    [selectedFloor],
  );
  const visibleSessions = useMemo(() => {
    const normalize = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const query = normalize(search);
    return floorSessions.filter((session) => !query
      || normalize(session.licensePlate).includes(query)
      || normalize(session.parkingSlot ?? '').includes(query));
  }, [floorSessions, search]);
  const layoutSlotCount = useMemo(
    () =>
      layoutElements.filter((element: { type?: string }) =>
        element.type?.startsWith('slot'),
      ).length,
    [layoutElements],
  );
  const capacity = floorSlots.length || layoutSlotCount;
  const maintenanceCount = floorSlots.filter(
    (slot) => slot.status === 'maintenance',
  ).length;
  const reservedCount = floorSlots.filter(
    (slot) =>
      ['reserved', 'booked'].includes(String(slot.status))
      || Boolean(slot.reservedFor)
      || Boolean((slot as Slot & { subscriptionType?: string }).subscriptionType),
  ).length;
  const availableCount = Math.max(
    0,
    capacity - floorSessions.length - maintenanceCount - reservedCount,
  );
  const occupancy =
    capacity > 0 ? Math.round((floorSessions.length / capacity) * 100) : 0;

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={COLORS.staffBlue}
            colors={[COLORS.staffBlue]}
            onRefresh={onRefresh}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={styles.headerLine}>
          <Text style={styles.title}>{translateUi('Floor monitor')}</Text>
          <AnimatedPressable accessibilityLabel={translateUi('Search')} onPress={() => {
            if (searchOpen) setSearch('');
            setSearchOpen((open) => !open);
          }}>
            <View style={styles.iconButton}><Ionicons name="search-outline" size={21} color={COLORS.goldLight} /></View>
          </AnimatedPressable>
          </View>
          {searchOpen ? (
            <View style={styles.searchRow}>
              <Ionicons name="search-outline" size={18} color={COLORS.textMuted} />
              <TextInput
                autoFocus
                accessibilityLabel={translateUi('Search by license plate or space')}
                placeholder={translateUi('Search plates or spaces…')}
                placeholderTextColor={COLORS.textMuted}
                value={search}
                onChangeText={setSearch}
                autoCapitalize="characters"
                autoCorrect={false}
                returnKeyType="search"
                style={styles.searchInput}
              />
              {search ? <AnimatedPressable accessibilityLabel={translateUi('Clear search')} onPress={() => setSearch('')}>
                <View style={styles.iconButton}><Ionicons name="close-circle-outline" size={19} color={COLORS.textMuted} /></View>
              </AnimatedPressable> : null}
              <AnimatedPressable accessibilityLabel={translateUi('Close')} onPress={() => { setSearchOpen(false); setSearch(''); }}>
                <View style={styles.iconButton}><Ionicons name="close-outline" size={21} color={COLORS.textSecondary} /></View>
              </AnimatedPressable>
            </View>
          ) : null}
        </View>
        <FloorDropdown floors={floors} selected={selectedFloor} sessions={activeSessions} onSelect={setSelectedFloor} />
        {loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator color={COLORS.staffBlue} size="large" />
            <Text style={styles.loadingText}>{translateUi("Loading live parking...")}</Text>
          </View>
        ) : error ? (
          <ErrorState
            message={translateUi(error)}
            onRetry={() => {
              void loadOverview(true);
            }}
          />
        ) : !selectedFloor ? (
          <EmptyState
            icon="layers-outline"
            title={translateUi("No parking floors")}
            message={translateUi("Create a parking floor before opening the live monitor.")}
            accentColor={COLORS.staffBlue}
          />
        ) : (
          <>
            <MetricStrip style={styles.liveMetricStrip}>
              <MonitorMetric icon="speedometer-outline" value={`${occupancy}%`} label={translateUi('Occupied')} color={occupancy >= 90 ? COLORS.error : occupancy >= 80 ? COLORS.warning : COLORS.staffBlue} />
              <MonitorMetric icon="checkmark-circle-outline" value={availableCount} label={translateUi('Available')} color={COLORS.success} />
              <MonitorMetric icon="bookmark-outline" value={reservedCount} label={translateUi('Reserved')} color={COLORS.goldLight} />
              <MonitorMetric icon="construct-outline" value={maintenanceCount} label={translateUi('Maintenance')} color={maintenanceCount > 0 ? COLORS.error : COLORS.textMuted} />
            </MetricStrip>

            <View style={styles.floorStatus}>
              <Ionicons name="layers-outline" size={16} color={COLORS.goldLight} />
              <Text style={styles.floorStatusText}>{selectedFloor.name} · {capacity} {translateUi('spaces')} · {floorSessions.length} {translateUi('active')}</Text>
            </View>

            <View style={styles.mapCard}>
              <View style={styles.mapHeader}>
                <View>
                  <Text style={styles.mapEyebrow}>{translateUi("Current floor")}</Text>
                  <Text style={styles.mapTitle}>{selectedFloor.name}</Text>
                </View>
                <View style={styles.mapHint}>
                  <Ionicons
                    name="hand-left-outline"
                    size={14}
                    color={COLORS.textMuted}
                  />
                  <Text style={styles.mapHintText}>{translateUi("Tap a space")}</Text>
                </View>
              </View>

              <View style={styles.legend}><ParkingMapLegend /></View>

              <View style={styles.mapViewport}>
                {slotsLoading ? (
                  <View style={styles.mapLoading}>
                    <ActivityIndicator color={COLORS.staffBlue} />
                    <Text style={styles.mapLoadingText}>
                      {" "}{translateUi("Updating spaces...")}{" "}</Text>
                  </View>
                ) : layoutElements.length === 0 ? (
                  <View style={styles.noLayout}>
                    <Ionicons
                      name="map-outline"
                      size={28}
                      color={COLORS.textMuted}
                    />
                    <Text style={styles.noLayoutTitle}>{translateUi("No floor plan yet")}</Text>
                    <Text style={styles.noLayoutText}>
                      {" "}{translateUi("Add a layout in Parking lot management to display it here.")}{" "}</Text>
                  </View>
                ) : (
                  <ParkingMap2D
                    floor={selectedFloor}
                    floorSlots={EMPTY_AVAILABLE_SLOTS}
                    selectedSlot={null}
                    onSelectSlot={ignoreSlotSelection}
                    dbSlots={floorSlots}
                    activeSessions={floorSessions}
                    interactionMode="monitor"
                    inspectedSlotCode={selectedSlot?.slotCode}
                    onInspectSlot={handleInspectSlot}
                  />
                )}
              </View>
            </View>

            {selectedSlot ? (
              <SlotDetail
                slot={selectedSlot}
                onClose={() => setSelectedSlot(null)}
              />
            ) : null}

            <View style={styles.sectionHeader}>
              <View style={styles.sectionCopy}>
                <Text style={styles.sectionTitle}>
                  {" "}{translateUi("Vehicles on")}{" "}{selectedFloor.name}
                </Text>
                <Text style={styles.sectionSubtitle}>
                  {floorSessions.length === 0
                    ? 'This floor is currently clear'
                    : `${visibleSessions.length} active parking ${
                        visibleSessions.length === 1 ? 'session' : 'sessions'
                      }`}
                </Text>
              </View>
              <View style={styles.vehicleCount}>
                <Text style={styles.vehicleCountText}>
                  {visibleSessions.length}
                </Text>
              </View>
            </View>

            {floorSessions.length === 0 ? (
              <View style={styles.clearState}>
                <Ionicons
                  name="checkmark-circle"
                  size={22}
                  color={COLORS.success}
                />
                <Text style={styles.clearStateText}>
                  {" "}{translateUi("All spaces are ready for incoming vehicles.")}{" "}</Text>
              </View>
            ) : visibleSessions.length === 0 ? (
              <EmptyState icon="search-outline" title={translateUi('No sessions found')} message={translateUi('No sessions match the current filter.')} accentColor={COLORS.goldLight} />
            ) : (
              <View style={styles.sessionList}>
                {visibleSessions.map((session) => (
                  <SessionSlotCard key={session._id} session={session}
                    slot={floorSlots.find((slot) => [slot.slotNumber, slot.slotCode, slot.code].includes(session.parkingSlot))}
                    onPress={() => handleInspectSlot({
                    slotCode: session.parkingSlot ?? '---',
                    status: 'occupied',
                    dbSlot: floorSlots.find((slot) => [slot.slotNumber, slot.slotCode, slot.code].includes(session.parkingSlot)),
                    session,
                  })} />
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function SessionSlotCard({ session, slot, onPress }: { session: ActiveSession; slot?: Slot; onPress: () => void }) {
  const status = resolveParkingSlotStatus({
    hasAvailableSlot: slot?.status === 'available',
    isMaintenance: slot?.status === 'maintenance',
    isOccupied: !session.status || session.status.toLowerCase() === 'active' || slot?.status === 'occupied',
    isHeld: false,
    isReserved: slot?.status === 'reserved' || Boolean(slot?.reservedFor),
  });
  const accent = {
    occupied: COLORS.error,
    available: COLORS.success,
    reserved: COLORS.goldLight,
    held: COLORS.warning,
    maintenance: COLORS.textMuted,
  }[status];
  const elapsed = Math.max(
    0,
    Math.floor(
      (Date.now() - new Date(session.checkInTime).getTime()) / 60000,
    ),
  );
  const hours = Math.floor(elapsed / 60);
  const mins = elapsed % 60;

  return (
    <AnimatedPressable onPress={onPress}>
    <View style={styles.slotCard}>
      <View style={styles.slotIcon}>
        <Ionicons name="car-sport" size={18} color={accent} />
      </View>
      <View style={styles.slotCardBody}>
        <Text style={[styles.slotCardCode, { color: accent }]}>{session.parkingSlot ?? '---'}</Text>
        <Text style={styles.slotCardPlate}>{session.licensePlate}</Text>
      </View>
      <View style={styles.durationChip}>
        <Text style={styles.slotCardTime}>
          {hours > 0 ? `${hours}h ` : ''}
          {mins}m
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={17} color={COLORS.textMuted} />
    </View>
    </AnimatedPressable>
  );
}


function SlotDetail({
  slot,
  onClose,
}: {
  slot: ParkingSlotInspection;
  onClose: () => void;
}) {
  const { t: translateUi } = useLanguage();
  const statusLabel: Record<ParkingSlotInspection['status'], string> = {
    available: 'Available',
    occupied: 'Occupied',
    reserved: 'Reserved',
    held: 'On hold',
    maintenance: 'Maintenance',
  };
  const statusColor: Record<ParkingSlotInspection['status'], string> = {
    available: '#7EE8A2',
    occupied: '#FF6B6B',
    reserved: '#FFD700',
    held: '#FFA500',
    maintenance: '#A0A0A0',
  };
  const color = statusColor[slot.status];
  const session = slot.session;
  const subscription = slot.dbSlot?.subscriptionDetail;
  const user = subscription?.user;
  const ticketPackage = subscription?.ticketPackage;
  const zoneName =
    typeof slot.dbSlot?.zoneID === 'object'
      ? slot.dbSlot.zoneID?.zoneName
      : undefined;
  const durationHours = session?.expectedDurationHours;
  const expirationTime =
    session?.checkInTime && durationHours
      ? new Date(
          new Date(session.checkInTime).getTime() + durationHours * 3600000,
        )
      : null;

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible
    >
      <View style={styles.detailModal}>
        <Pressable
          accessibilityLabel={translateUi("Close space details")}
          accessibilityRole="button"
          onPress={onClose}
          style={styles.detailBackdrop}
        />
        <SafeAreaView edges={['bottom']} style={styles.detailPanel}>
          <View style={styles.sheetHandle} />
          <View style={[styles.detailAccent, { backgroundColor: color }]} />
          <ScrollView
            contentContainerStyle={styles.detailContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.detailHeader}>
              <View>
                <View style={styles.detailLiveRow}>
                  <Text style={styles.detailLabel}>{translateUi("Space details")}</Text>
                  <View style={styles.detailLiveDot} />
                  <Text style={styles.detailLiveText}>{translateUi("LIVE API")}</Text>
                </View>
                <View style={styles.detailTitleRow}>
                  <Text style={styles.detailSlot}>{translateUi("SLOT")}{" "}{slot.slotCode}</Text>
                  {zoneName ? (
                    <Text style={styles.detailZone}>{zoneName}</Text>
                  ) : null}
                </View>
              </View>
              <Pressable
                accessibilityLabel={translateUi("Close space details")}
                accessibilityRole="button"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [
                  styles.closeButton,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons name="close" size={20} color={COLORS.textSecondary} />
              </Pressable>
            </View>

            <View
              style={[
                styles.detailStatusHero,
                {
                  backgroundColor: `${color}14`,
                  borderColor: `${color}45`,
                },
              ]}
            >
              <View style={[styles.detailStatusIcon, { backgroundColor: `${color}20` }]}>
                <Ionicons
                  name={
                    slot.status === 'occupied'
                      ? 'car-sport'
                      : slot.status === 'maintenance'
                        ? 'construct'
                        : slot.status === 'available'
                          ? 'checkmark'
                          : 'lock-closed'
                  }
                  size={20}
                  color={color}
                />
              </View>
              <View>
                <Text style={styles.detailStatusCaption}>{translateUi("Current status")}</Text>
                <Text style={[styles.detailStatus, { color }]}>
                  {statusLabel[slot.status]}
                </Text>
              </View>
            </View>

            {slot.status === 'occupied' && session ? (
              <View style={styles.detailRows}>
                <DetailRow
                  label={translateUi("License plate")}
                  value={session.licensePlate || 'Not available'}
                  mono
                />
                <DetailRow
                  label={translateUi("Customer")}
                  value={
                    typeof session.userId === 'object'
                      ? session.userId?.username || 'Guest'
                      : 'Guest'
                  }
                />
                <DetailRow label={translateUi("Phone")} value={session.phone || 'Not available'} />
                {typeof session.userId === 'object' && session.userId?.email ? (
                  <DetailRow label="Email" value={session.userId.email} accent />
                ) : null}
                <DetailRow
                  label={translateUi("Vehicle type")}
                  value={formatVehicleType(session.vehicleType)}
                />
                <DetailRow
                  label={translateUi("Check-in time")}
                  value={formatDateTime(session.checkInTime)}
                />
                <DetailRow
                  label={translateUi("Expected duration")}
                  value={
                    durationHours
                      ? `${durationHours} ${durationHours === 1 ? 'hour' : 'hours'}`
                      : 'Not specified'
                  }
                />
                {expirationTime ? (
                  <DetailRow
                    label={translateUi("Expiration time")}
                    value={formatDateTime(expirationTime)}
                    accent
                    last
                  />
                ) : null}
              </View>
            ) : slot.status === 'reserved' || slot.status === 'held' ? (
              subscription ? (
                <View style={styles.detailRows}>
                  <DetailRow
                    label={translateUi("Customer")}
                    value={user?.username || 'Not available'}
                  />
                  <DetailRow label={translateUi("Phone")} value={user?.phone || 'Not available'} />
                  <DetailRow
                    label="Email"
                    value={user?.email || 'Not available'}
                    accent
                  />
                  <DetailRow
                    label={translateUi("Package")}
                    value={ticketPackage?.name || ticketPackage?.type || 'Subscription'}
                  />
                  <DetailRow
                    label={translateUi("Valid until")}
                    value={formatDateTime(subscription.expireAt)}
                    accent
                    last
                  />
                </View>
              ) : (
                <DetailNotice
                  icon="lock-closed-outline"
                  color={color}
                  title={slot.status === 'held' ? 'Space temporarily held' : 'Reserved space'}
                  message={translateUi("This space is reserved for a subscription or an upcoming booking.")}
                />
              )
            ) : slot.status === 'maintenance' ? (
              <DetailNotice
                icon="construct-outline"
                color={color}
                title={translateUi("Under maintenance")}
                message={translateUi("This space is locked and cannot receive vehicles.")}
              />
            ) : (
              <DetailNotice
                icon="checkmark-circle-outline"
                color={color}
                title={translateUi("Space is empty")}
                message={translateUi("Ready for the next incoming vehicle assignment.")}
              />
            )}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function DetailRow({
  label,
  value,
  accent = false,
  mono = false,
  last = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
  mono?: boolean;
  last?: boolean;
}) {
  const { t: translateUi } = useLanguage();
  return (
    <View style={[styles.infoRow, last && styles.infoRowLast]}>
      <Text style={styles.infoLabel}>{translateUi(label)}</Text>
      <Text
        numberOfLines={2}
        style={[
          styles.infoValue,
          accent && styles.infoValueAccent,
          mono && styles.infoValueMono,
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

function DetailNotice({
  icon,
  color,
  title,
  message,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  title: string;
  message: string;
}) {
  return (
    <View style={styles.detailNotice}>
      <View style={[styles.noticeIcon, { backgroundColor: `${color}18` }]}>
        <Ionicons name={icon} size={24} color={color} />
      </View>
      <Text style={[styles.noticeTitle, { color }]}>{title}</Text>
      <Text style={styles.noticeMessage}>{message}</Text>
    </View>
  );
}

function formatDateTime(value?: string | Date) {
  if (!value) return 'Not available';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not available';
  return date.toLocaleString('vi-VN');
}

function formatVehicleType(value?: string) {
  if (!value) return 'Not available';
  return value
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  header: {
    gap: SPACING.xs,
    paddingBottom: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
  },
  headerLine: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs, borderBottomWidth: 1, borderColor: COLORS.border, marginTop: SPACING.xs },
  searchInput: { flex: 1, minWidth: 0, minHeight: 44, color: COLORS.textPrimary, fontSize: FONT_SIZES.sm },
  title: {
    minWidth: 150,
    flexGrow: 1,
    flexShrink: 1,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xxl,
    fontWeight: '700',
    lineHeight: 30,
  },
  subtitle: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, marginTop: 2 },
  statChip: {
    alignItems: 'center',
    backgroundColor: 'rgba(126,232,162,0.1)',
    borderColor: 'rgba(126,232,162,0.25)',
    borderRadius: RADIUS.round,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
  },
  onlineDot: { backgroundColor: '#7EE8A2', borderRadius: 3, height: 6, width: 6 },
  statChipText: { color: '#7EE8A2', fontSize: FONT_SIZES.xs, fontWeight: '700' },
  liveBadge: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 7,
    minHeight: 32,
  },
  liveBadgeText: {
    color: COLORS.success,
    fontSize: FONT_SIZES.xs,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  liveDot: { backgroundColor: COLORS.success, borderRadius: 5, height: 10, width: 10 },
  liveDotHalo: {
    borderColor: COLORS.success,
    borderRadius: 10,
    borderWidth: 1,
    height: 20,
    position: 'absolute',
    width: 20,
  },
  liveDotWrap: {
    alignItems: 'center',
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  floorTabScroll: { flexGrow: 0, height: 46, marginBottom: SPACING.sm, marginTop: SPACING.xs, maxHeight: 46 },
  floorPicker: { alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: SPACING.lg, paddingBottom: SPACING.sm },
  floorPickerButton: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, minHeight: 44, paddingHorizontal: 12, paddingVertical: SPACING.sm, borderWidth: 1, borderColor: COLORS.borderLight, borderRadius: RADIUS.md, backgroundColor: COLORS.surface },
  floorPickerText: { flexShrink: 1, color: COLORS.textPrimary, fontSize: FONT_SIZES.sm, fontWeight: '600', lineHeight: 20 },
  floorOption: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, minHeight: 48, paddingVertical: SPACING.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.border },
  floorOptionCount: { marginLeft: 'auto', color: COLORS.textMuted, fontSize: FONT_SIZES.xs },
  floorTabs: {
    alignItems: 'center',
    gap: SPACING.sm,
    paddingBottom: 0,
    paddingHorizontal: SPACING.lg,
  },
  floorTab: {
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderRadius: RADIUS.round,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    minHeight: 42,
    paddingHorizontal: SPACING.md,
  },
  floorTabActive: {
    backgroundColor: 'rgba(96,180,255,0.1)',
    borderColor: COLORS.staffBlue,
    shadowColor: COLORS.staffBlue,
    shadowOffset: { height: 0, width: 0 },
    shadowOpacity: 0.18,
    shadowRadius: 10,
  },
  floorTabText: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.sm,
    fontWeight: '800',
  },
  floorTabTextActive: { color: COLORS.staffBlue },
  floorBadge: {
    alignItems: 'center',
    backgroundColor: COLORS.staffBlue,
    borderRadius: RADIUS.round,
    height: 20,
    justifyContent: 'center',
    minWidth: 20,
    paddingHorizontal: 3,
  },
  floorBadgeText: { color: COLORS.background, fontSize: FONT_SIZES.xs, fontWeight: '800' },
  content: { paddingBottom: SPACING.xl },
  liveMetricStrip: {
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.sm,
    flexWrap: 'nowrap',
  },
  monitorMetric: { flex: 1, minWidth: 0, alignItems: 'center', gap: 3, paddingHorizontal: 2, paddingVertical: SPACING.sm },
  monitorMetricLabel: { color: COLORS.textMuted, fontSize: 10, lineHeight: 14, minHeight: 14, textAlign: 'center' },
  monitorMetricValue: { fontSize: FONT_SIZES.xl, fontWeight: '700' },
  floorStatus: {
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  floorStatusText: { flex: 1, color: COLORS.textMuted, fontSize: FONT_SIZES.xs, lineHeight: 18 },
  loadingWrap: { alignItems: 'center', gap: SPACING.md, paddingTop: 80 },
  loadingText: { color: COLORS.textMuted, fontSize: FONT_SIZES.sm },
  mapCard: {
    backgroundColor: '#111419',
    borderColor: COLORS.border,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.md,
    overflow: 'hidden',
  },
  mapHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.md,
  },
  mapEyebrow: { color: COLORS.staffBlue, fontSize: FONT_SIZES.xs, fontWeight: '700' },
  mapTitle: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.lg,
    fontWeight: '800',
    marginTop: 2,
  },
  mapHint: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  mapHintText: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  legendItem: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  legendDot: { borderRadius: 3, height: 6, width: 6 },
  legendText: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs },
  mapViewport: {
    backgroundColor: COLORS.surface,
    borderTopColor: COLORS.border,
    borderTopWidth: 1,
    minHeight: 190,
    overflow: 'hidden',
  },
  mapLoading: {
    alignItems: 'center',
    gap: SPACING.sm,
    justifyContent: 'center',
    minHeight: 210,
  },
  mapLoadingText: { color: '#697586', fontSize: FONT_SIZES.xs },
  noLayout: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 210,
    padding: SPACING.lg,
  },
  noLayoutTitle: {
    color: '#3D4653',
    fontSize: FONT_SIZES.md,
    fontWeight: '700',
    marginTop: SPACING.sm,
  },
  noLayoutText: {
    color: '#697586',
    fontSize: FONT_SIZES.xs,
    lineHeight: 18,
    marginTop: 4,
    textAlign: 'center',
  },
  detailModal: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  detailBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(2, 5, 9, 0.72)',
  },
  detailPanel: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.borderLight,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderWidth: 1,
    maxHeight: '82%',
    overflow: 'hidden',
  },
  sheetHandle: {
    alignSelf: 'center',
    backgroundColor: COLORS.borderLight,
    borderRadius: 2,
    height: 4,
    marginTop: SPACING.sm,
    width: 38,
  },
  detailContent: {
    paddingBottom: SPACING.lg,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
  },
  detailAccent: {
    backgroundColor: COLORS.staffBlue,
    bottom: 0,
    left: 0,
    position: 'absolute',
    top: 0,
    width: 3,
  },
  detailHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  detailLiveRow: { alignItems: 'center', flexDirection: 'row' },
  detailLabel: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.xs,
    fontWeight: '600',
  },
  detailLiveDot: {
    backgroundColor: '#7EE8A2',
    borderRadius: 3,
    height: 6,
    marginLeft: SPACING.sm,
    width: 6,
  },
  detailLiveText: {
    color: '#7EE8A2',
    fontSize: FONT_SIZES.xs,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginLeft: 4,
  },
  detailTitleRow: { alignItems: 'center', flexDirection: 'row', marginTop: 2 },
  detailSlot: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xl,
    fontWeight: '800',
  },
  detailZone: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.xs,
    marginLeft: SPACING.sm,
    maxWidth: 130,
  },
  closeButton: {
    alignItems: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  pressed: { opacity: 0.7, transform: [{ scale: 0.98 }] },
  detailStatusHero: {
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    marginTop: SPACING.md,
    padding: SPACING.sm,
  },
  detailStatusIcon: {
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    height: 40,
    justifyContent: 'center',
    marginRight: SPACING.sm,
    width: 40,
  },
  detailStatusCaption: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.xs,
  },
  detailStatus: {
    fontSize: FONT_SIZES.md,
    fontWeight: '800',
    marginTop: 1,
  },
  detailRows: { marginTop: SPACING.sm },
  infoRow: {
    alignItems: 'flex-start',
    borderBottomColor: COLORS.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 42,
    paddingVertical: 11,
  },
  infoRowLast: { borderBottomWidth: 0 },
  infoLabel: {
    color: COLORS.textMuted,
    flex: 0.42,
    fontSize: FONT_SIZES.xs,
  },
  infoValue: {
    color: COLORS.textPrimary,
    flex: 0.58,
    fontSize: FONT_SIZES.xs,
    fontWeight: '600',
    lineHeight: 17,
    textAlign: 'right',
  },
  infoValueAccent: { color: COLORS.staffBlue },
  infoValueMono: {
    fontSize: FONT_SIZES.sm,
    fontVariant: ['tabular-nums'],
    letterSpacing: 1,
  },
  detailNotice: {
    alignItems: 'center',
    paddingBottom: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.lg,
  },
  noticeIcon: {
    alignItems: 'center',
    borderRadius: RADIUS.round,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  noticeTitle: {
    fontSize: FONT_SIZES.sm,
    fontWeight: '800',
    marginTop: SPACING.sm,
  },
  noticeMessage: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.xs,
    lineHeight: 18,
    marginTop: 4,
    maxWidth: 260,
    textAlign: 'center',
  },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    gap: SPACING.sm,
  },
  sectionTitle: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.md,
    fontWeight: '700',
  },
  sectionCopy: { flex: 1, minWidth: 0 },
  sectionSubtitle: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, marginTop: 3, lineHeight: 18 },
  vehicleCount: {
    alignItems: 'center',
    backgroundColor: COLORS.goldTint,
    borderRadius: RADIUS.sm,
    height: 32,
    justifyContent: 'center',
    minWidth: 32,
  },
  vehicleCountText: { color: COLORS.goldLight, fontSize: FONT_SIZES.sm, fontWeight: '700' },
  sessionList: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.sm },
  slotCard: {
    alignItems: 'center',
    borderBottomColor: COLORS.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    paddingVertical: SPACING.sm,
    gap: SPACING.sm,
  },
  slotIcon: {
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    height: 38,
    justifyContent: 'center',
    width: 38,
  },
  slotCardBody: { flex: 1, minWidth: 0 },
  slotCardCode: { color: COLORS.goldLight, fontSize: FONT_SIZES.sm, fontWeight: '700' },
  slotCardPlate: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xs,
    fontWeight: '600',
    letterSpacing: 0.4,
    marginTop: 2,
  },
  durationChip: {
    flexShrink: 1,
    paddingHorizontal: SPACING.xs,
    paddingVertical: 6,
  },
  slotCardTime: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs },
  clearState: {
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: SPACING.sm,
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.md,
    padding: SPACING.md,
  },
  clearStateText: { color: COLORS.textSecondary, flex: 1, fontSize: FONT_SIZES.sm },
});

