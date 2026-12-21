import { MEMBERSHIP_SERVICES_ENABLED } from '@/constants/featureFlags';
import { useLanguage } from '@/contexts/LanguageContext';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Image,
  Modal,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { format } from 'date-fns';
import { NativeStackScreenProps } from '@react-navigation/native-stack';

import { sessionsService } from '@/services/api/sessions';
import { Button, ErrorState } from '@/components/common';
import { AnimatedPressable, StaggeredView } from '@/components/profile/ProfileUI';
import { MembershipServiceSelectionModal } from '@/components/profile/MembershipServiceSelectionModal';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import { formatCurrency } from '@/utils/formatters';
import type { ProfileStackParamList } from '@/navigation/types';

// ─── Types ────────────────────────────────────────────────────────────────────
type Props = NativeStackScreenProps<ProfileStackParamList, 'ParkingHistory'>;

export interface HistorySession {
  type?: 'BOOKING' | 'SUBSCRIPTION' | 'WALK_IN';
  _id: string;
  licensePlate: string;
  parkingSlot?: string;
  checkInTime: string;
  checkOutTime?: string;
  status: string;
  totalPrice?: number;
  source?: string;
  vehicleType?: string;
  entryImage_url?: string;
  exitImage_url?: string;
}

const SOURCE_LABELS: Record<string, string> = {
  kiosk: 'Kiosk',
  app_booking: 'App',
  booking: 'Booked',
  walk_in: 'Walk-in',
};

// ─── Card ─────────────────────────────────────────────────────────────────────
const SESSION_STATUS: Record<string, { label: string; color: string }> = {
  active: { label: 'PARKED', color: COLORS.staffBlue },
  completed: { label: 'COMPLETED', color: COLORS.success },
  cancelled: { label: 'CANCELLED', color: COLORS.error },
};
const PAGE_SIZE = 3;
const HISTORY_FILTERS = ['all', 'active', 'completed', 'cancelled'] as const;
type HistoryFilter = (typeof HISTORY_FILTERS)[number];
const HISTORY_FILTER_COLORS = {
  all: COLORS.goldLight,
  active: COLORS.staffBlue,
  completed: COLORS.success,
  cancelled: COLORS.error,
};

function HistoryFilterTab({
  label,
  active,
  color,
  onPress,
}: {
  label: string;
  active: boolean;
  color: string;
  onPress: () => void;
}) {
  const progress = useRef(new Animated.Value(active ? 1 : 0)).current;
  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: active ? 1 : 0,
      duration: 220,
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [active, progress]);
  return (
    <AnimatedPressable accessibilityLabel={label} onPress={onPress} style={styles.filterWrap}>
      <Animated.View
        style={[
          styles.filterPill,
          {
            borderColor: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [COLORS.border, color],
            }),
            backgroundColor: progress.interpolate({
              inputRange: [0, 1],
              outputRange: ['rgba(255,255,255,0)', `${color}14`],
            }),
          },
        ]}
      >
        <Text style={[styles.filterLabel, active && { color }]}>{label}</Text>
      </Animated.View>
    </AnimatedPressable>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const { t: translateUi } = useLanguage();
  const pulse = useRef(new Animated.Value(1)).current;
  const config = SESSION_STATUS[status] || { label: status.toUpperCase(), color: COLORS.textMuted };
  useEffect(() => {
    if (status !== 'active') return undefined;
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.35, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [pulse, status]);
  return (
    <View
      style={[
        styles.statusBadge,
        { borderColor: `${config.color}55`, backgroundColor: `${config.color}18` },
      ]}
    >
      <Animated.View
        style={[
          styles.statusDot,
          { backgroundColor: config.color, opacity: status === 'active' ? pulse : 1 },
        ]}
      />
      <Text style={[styles.statusText, { color: config.color }]}>{translateUi(config.label)}</Text>
    </View>
  );
}

function HistoryCard({
  session,
  onPress,
  onChooseServices,
}: {
  session: HistorySession;
  onPress: () => void;
  onChooseServices: () => void;
}) {
  const checkIn = new Date(session.checkInTime);
  const checkOut = session.checkOutTime ? new Date(session.checkOutTime) : null;
  const durationMins = checkOut
    ? Math.floor((checkOut.getTime() - checkIn.getTime()) / 60000)
    : null;
  const h = durationMins !== null ? Math.floor(durationMins / 60) : null;
  const m = durationMins !== null ? durationMins % 60 : null;

  return (
    <StaggeredView style={styles.card} distance={4}>
      <AnimatedPressable
        onPress={onPress}
        accessibilityLabel={`Session details for ${session.licensePlate}`}
        style={styles.cardContent}
      >
        <View style={styles.cardTop}>
          <View style={styles.platePill}>
            <Text style={styles.plateText}>{session.licensePlate}</Text>
          </View>
          {session.totalPrice !== undefined && (
            <Text style={styles.price}>{formatCurrency(session.totalPrice)}</Text>
          )}
        </View>

        <View style={styles.cardMid}>
          <View style={styles.infoItem}>
            <Ionicons name="location-outline" size={13} color={COLORS.textMuted} />
            <Text style={styles.infoText}>{session.parkingSlot ?? '—'}</Text>
          </View>
          <StatusBadge status={session.status} />
        </View>
        <View style={styles.cardBot}>
          <View style={styles.infoItem}>
            <Ionicons name="log-in-outline" size={13} color={COLORS.textMuted} />
            <Text style={styles.infoText}>{format(checkIn, 'HH:mm dd/MM/yyyy')}</Text>
          </View>
        </View>

        <View style={styles.cardBot}>
          <View style={styles.infoItem}>
            <Ionicons name="log-out-outline" size={13} color={COLORS.textMuted} />
            <Text style={styles.infoText}>
              {checkOut ? format(checkOut, 'HH:mm dd/MM/yyyy') : 'Still parked'}
            </Text>
          </View>
          <View style={styles.rightRow}>
            {durationMins !== null && (
              <View style={styles.durationBadge}>
                <Text style={styles.durationText}>
                  {h! > 0 ? `${h}g ` : ''}
                  {m}ph
                </Text>
              </View>
            )}
            {session.source && (
              <Text style={styles.sourceText}>
                {session.type
                  ? { BOOKING: 'Booking', SUBSCRIPTION: 'Membership', WALK_IN: 'Gửi xe thường' }[
                      session.type
                    ]
                  : 'Unknown'}
              </Text>
            )}
          </View>
        </View>
      </AnimatedPressable>
      {MEMBERSHIP_SERVICES_ENABLED &&
      session.type === 'SUBSCRIPTION' &&
      session.status === 'active' ? (
        <Button title="Choose membership services" variant="outline" onPress={onChooseServices} />
      ) : null}
    </StaggeredView>
  );
}

function SnapshotPanel({
  type,
  imageUrl,
  time,
  sessionStatus,
}: {
  type: 'check-in' | 'check-out';
  imageUrl?: string;
  time?: string;
  sessionStatus: string;
}) {
  const { t: translateUi } = useLanguage();
  const [loading, setLoading] = useState(Boolean(imageUrl));
  const [failed, setFailed] = useState(false);
  const label = type === 'check-in' ? 'Check-in snapshot' : 'Check-out snapshot';
  return (
    <View style={styles.snapshotPanel}>
      <View style={styles.snapshotHeader}>
        <Text style={styles.snapshotTitle}>{translateUi(label)}</Text>
        <Text style={styles.snapshotTime}>{time || '—'}</Text>
      </View>
      {imageUrl && !failed ? (
        <View style={styles.snapshotImageWrap}>
          {loading ? <ActivityIndicator color={COLORS.gold} style={styles.imageLoader} /> : null}
          <Image
            source={{ uri: imageUrl }}
            style={styles.snapshotImage}
            onLoadStart={() => setLoading(true)}
            onLoadEnd={() => setLoading(false)}
            onError={() => {
              setFailed(true);
              setLoading(false);
            }}
          />
        </View>
      ) : (
        <View style={styles.snapshotPlaceholder}>
          <Ionicons name="camera-outline" size={30} color={COLORS.textMuted} />
          <Text style={styles.placeholderText}>
            {type === 'check-out' && sessionStatus === 'active'
              ? 'Vehicle has not checked out'
              : `No ${type === 'check-in' ? 'check-in' : 'check-out'} image`}
          </Text>
        </View>
      )}
      <Text style={styles.snapshotTime}>{time || '?'}</Text>
    </View>
  );
}

export function SessionDetailModal({
  session,
  onClose,
}: {
  session: HistorySession | null;
  onClose: () => void;
}) {
  const { t: translateUi } = useLanguage();
  if (!session) return null;
  const checkIn = new Date(session.checkInTime);
  const checkOut = session.checkOutTime ? new Date(session.checkOutTime) : null;
  const duration = checkOut
    ? Math.max(0, Math.floor((checkOut.getTime() - checkIn.getTime()) / 60000))
    : null;
  const totalPrice = session.totalPrice || 0;
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.modalSafe}>
        <View style={styles.modalHeader}>
          <AnimatedPressable
            onPress={onClose}
            accessibilityLabel={translateUi('Close')}
            style={styles.closeButton}
          >
            <Ionicons name="close" size={22} color={COLORS.textPrimary} />
          </AnimatedPressable>
          <View style={styles.modalTitleWrap}>
            <Text style={styles.modalTitle}>{session.licensePlate}</Text>
            <Text style={styles.modalSubtitle}>{session.parkingSlot || '—'}</Text>
          </View>
          <StatusBadge status={session.status} />
        </View>
        <ScrollView contentContainerStyle={styles.modalContent}>
          <StaggeredView distance={4}>
            <View style={styles.snapshotRow}>
              <SnapshotPanel
                type="check-in"
                imageUrl={session.entryImage_url}
                time={format(checkIn, 'HH:mm dd/MM/yyyy')}
                sessionStatus={session.status}
              />
              <SnapshotPanel
                type="check-out"
                imageUrl={session.exitImage_url}
                time={checkOut ? format(checkOut, 'HH:mm dd/MM/yyyy') : undefined}
                sessionStatus={session.status}
              />
            </View>
            <View style={styles.infoGrid}>
              <InfoCell
                label={translateUi('Check-in')}
                value={format(checkIn, 'HH:mm dd/MM/yyyy')}
              />
              <InfoCell
                label={translateUi('Check-out')}
                value={checkOut ? format(checkOut, 'HH:mm dd/MM/yyyy') : 'Still parked'}
              />
              <InfoCell
                label={translateUi('Duration')}
                value={duration === null ? '—' : `${Math.floor(duration / 60)}h ${duration % 60}m`}
              />
              <InfoCell
                label={translateUi('Source')}
                value={SOURCE_LABELS[session.source || ''] || session.source || '—'}
              />
              <InfoCell label={translateUi('Vehicle type')} value={session.vehicleType || '—'} />
            </View>
            <View style={styles.feeRow}>
              <Text style={styles.infoLabel}>{translateUi('Parking fee')}</Text>
              <Text style={styles.feeValue}>
                {totalPrice > 0 ? formatCurrency(totalPrice) : 'Free'}
              </Text>
            </View>
          </StaggeredView>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function InfoCell({ label, value }: { label: string; value: string }) {
  const { t: translateUi } = useLanguage();
  return (
    <View style={styles.infoCell}>
      <Text style={styles.infoLabel}>{translateUi(label)}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

// ─── Screen ───────────────────────────────────────────────────────────────────
export const ParkingHistoryScreen = ({ navigation }: Props) => {
  const { t: translateUi } = useLanguage();
  const [history, setHistory] = useState<HistorySession[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [selectedSession, setSelectedSession] = useState<HistorySession | null>(null);
  const [serviceSession, setServiceSession] = useState<HistorySession | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [page, setPage] = useState(1);
  const listRef = useRef<FlatList<HistorySession>>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await sessionsService.getMyHistory();
      const data = (res as { data?: HistorySession[] }).data;
      setHistory(
        Array.isArray(data)
          ? data.map((session) => ({
              ...session,
              entryImage_url: session.entryImage_url,
              exitImage_url: session.exitImage_url,
            }))
          : [],
      );
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load parking history.');
      setHistory([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const totalSpent = history.reduce((sum, s) => sum + (s.totalPrice ?? 0), 0);
  const matching = useMemo(() => {
    const normalize = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const search = normalize(query);
    return history.filter(
      (session) =>
        !search ||
        normalize(session.licensePlate ?? '').includes(search) ||
        normalize(session.parkingSlot ?? '').includes(search),
    );
  }, [history, query]);
  const filtered =
    filter === 'all' ? matching : matching.filter((session) => session.status === filter);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageSessions = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const firstPage = Math.max(1, Math.min(currentPage - 2, totalPages - 4));
  const pages = Array.from({ length: Math.min(5, totalPages) }, (_, index) => firstPage + index);
  useEffect(() => {
    setPage(1);
  }, [query, filter]);
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [query, filter, currentPage]);

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons name="arrow-back" size={22} color={COLORS.textSecondary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{translateUi('Parking history')}</Text>
        <AnimatedPressable
          accessibilityLabel={translateUi('Search')}
          onPress={() => {
            if (searchOpen) setQuery('');
            setSearchOpen((open) => !open);
          }}
        >
          <View style={styles.iconButton}>
            <Ionicons name="search-outline" size={21} color={COLORS.goldLight} />
          </View>
        </AnimatedPressable>
      </View>
      {searchOpen ? (
        <View style={styles.searchWrap}>
          <Ionicons name="search-outline" size={18} color={COLORS.textMuted} />
          <TextInput
            autoFocus
            accessibilityLabel={translateUi('Search by license plate or space')}
            placeholder={translateUi('Search plates or spaces…')}
            placeholderTextColor={COLORS.textMuted}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            autoCapitalize="characters"
            returnKeyType="search"
            style={styles.searchInput}
          />
          {query ? (
            <AnimatedPressable
              accessibilityLabel={translateUi('Clear search')}
              onPress={() => setQuery('')}
            >
              <View style={styles.iconButton}>
                <Ionicons name="close-circle-outline" size={19} color={COLORS.textMuted} />
              </View>
            </AnimatedPressable>
          ) : null}
          <AnimatedPressable
            accessibilityLabel={translateUi('Close')}
            onPress={() => {
              setSearchOpen(false);
              setQuery('');
            }}
          >
            <View style={styles.iconButton}>
              <Ionicons name="close-outline" size={21} color={COLORS.textSecondary} />
            </View>
          </AnimatedPressable>
        </View>
      ) : null}

      {/* Summary */}
      {history.length > 0 && (
        <View style={styles.summaryRow}>
          {[
            {
              label: 'Sessions',
              value: history.length,
              color: COLORS.goldLight,
              icon: 'car-outline' as const,
            },
            {
              label: 'Total spent',
              value: formatCurrency(totalSpent),
              color: COLORS.goldLight,
              icon: 'wallet-outline' as const,
            },
          ].map((metric) => (
            <View key={metric.label} style={styles.summaryItem}>
              <View style={styles.summaryLabelRow}>
                <Ionicons name={metric.icon} size={14} color={metric.color} />
                <Text style={styles.summaryLabel}>{translateUi(metric.label)}</Text>
              </View>
              <Text
                style={[
                  styles.summaryValue,
                  metric.label === 'Total spent' && styles.summaryCurrency,
                  { color: metric.color },
                ]}
              >
                {metric.value}
              </Text>
            </View>
          ))}
        </View>
      )}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterScroll}
        contentContainerStyle={styles.filters}
      >
        {HISTORY_FILTERS.map((item) => (
          <HistoryFilterTab
            key={item}
            active={filter === item}
            color={HISTORY_FILTER_COLORS[item]}
            label={`${translateUi(item === 'all' ? 'All' : item === 'active' ? 'Active' : item === 'completed' ? 'Completed' : 'Cancelled')} (${item === 'all' ? matching.length : matching.filter((session) => session.status === item).length})`}
            onPress={() => setFilter(item)}
          />
        ))}
      </ScrollView>

      {/* List */}
      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={COLORS.gold} size="large" />
        </View>
      ) : error ? (
        <ErrorState message={translateUi(error)} onRetry={load} />
      ) : (
        <FlatList
          ref={listRef}
          data={pageSessions}
          keyExtractor={(item) => item._id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={COLORS.gold}
              colors={[COLORS.gold]}
            />
          }
          renderItem={({ item }) => (
            <HistoryCard
              session={item}
              onPress={() => setSelectedSession(item)}
              onChooseServices={() => setServiceSession(item)}
            />
          )}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Ionicons name="car-outline" size={48} color={COLORS.textMuted} />
              <Text style={styles.emptyText}>
                {translateUi(
                  history.length === 0
                    ? 'No parking history yet'
                    : 'No sessions match the current filter.',
                )}
              </Text>
            </View>
          }
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListFooterComponent={
            filtered.length > 0 ? (
              <View style={styles.pagination}>
                <View style={styles.pageNavigation}>
                  <AnimatedPressable
                    disabled={currentPage === 1}
                    accessibilityLabel={translateUi('Previous page')}
                    onPress={() => setPage(currentPage - 1)}
                  >
                    <View style={styles.pageButton}>
                      <Ionicons name="chevron-back" size={16} color={COLORS.textSecondary} />
                      <Text style={styles.pageText}>{translateUi('Previous')}</Text>
                    </View>
                  </AnimatedPressable>
                  <Text style={styles.pageText}>
                    {translateUi('Page')} <Text style={styles.currentPage}>{currentPage}</Text> /{' '}
                    {totalPages}
                  </Text>
                  <AnimatedPressable
                    disabled={currentPage === totalPages}
                    accessibilityLabel={translateUi('Next page')}
                    onPress={() => setPage(currentPage + 1)}
                  >
                    <View style={styles.pageButton}>
                      <Text style={styles.pageText}>{translateUi('Next')}</Text>
                      <Ionicons name="chevron-forward" size={16} color={COLORS.textSecondary} />
                    </View>
                  </AnimatedPressable>
                </View>
                <View style={styles.pageNumbers}>
                  {pages.map((number) => (
                    <AnimatedPressable
                      key={number}
                      accessibilityLabel={`${translateUi('Page')} ${number}`}
                      onPress={() => setPage(number)}
                    >
                      <View
                        style={[styles.pageNumber, currentPage === number && styles.pageSelected]}
                      >
                        <Text
                          style={[styles.pageText, currentPage === number && styles.currentPage]}
                        >
                          {number}
                        </Text>
                      </View>
                    </AnimatedPressable>
                  ))}
                </View>
              </View>
            ) : undefined
          }
        />
      )}
      <SessionDetailModal session={selectedSession} onClose={() => setSelectedSession(null)} />
      {MEMBERSHIP_SERVICES_ENABLED && serviceSession ? (
        <MembershipServiceSelectionModal
          key={serviceSession._id}
          session={serviceSession}
          onClose={() => setServiceSession(null)}
          onSaved={() => {
            setServiceSession(null);
            void load();
          }}
        />
      ) : null}
    </SafeAreaView>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.sm,
  },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerTitle: {
    flex: 1,
    fontSize: FONT_SIZES.xxl,
    lineHeight: 30,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  searchWrap: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.sm,
  },
  filterScroll: { flexGrow: 0, flexShrink: 0 },
  filters: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
  },
  filterWrap: { borderRadius: RADIUS.round },
  filterPill: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: SPACING.sm,
    borderWidth: 1,
    borderRadius: RADIUS.round,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterLabel: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, fontWeight: '600' },
  pagination: { gap: SPACING.sm, paddingTop: SPACING.sm },
  pageNavigation: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.xs,
  },
  pageButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.xs,
  },
  pageText: { color: COLORS.textSecondary, fontSize: FONT_SIZES.xs },
  currentPage: { color: COLORS.goldLight, fontWeight: '700' },
  pageNumbers: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: SPACING.xs,
  },
  pageNumber: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  pageSelected: { backgroundColor: COLORS.goldTint, borderColor: COLORS.goldLight },

  summaryRow: {
    flexDirection: 'row',
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
    paddingVertical: SPACING.sm,
  },
  summaryItem: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: SPACING.xs,
  },
  summaryLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  summaryValue: {
    fontSize: FONT_SIZES.xl,
    lineHeight: 24,
    fontWeight: '700',
    color: COLORS.textPrimary,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  summaryCurrency: { fontSize: FONT_SIZES.sm },
  summaryLabel: {
    flexShrink: 1,
    fontSize: 10,
    lineHeight: 14,
    color: COLORS.textMuted,
    textAlign: 'center',
  },

  loadingWrap: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xl,
  },

  card: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
    paddingVertical: 12,
    gap: SPACING.sm,
  },
  cardContent: { gap: 8, minWidth: 0, width: '100%' },
  cardTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  statusBadge: {
    alignItems: 'center',
    alignSelf: 'flex-end',
    maxWidth: '100%',
    borderRadius: RADIUS.round,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  statusDot: { borderRadius: 4, height: 7, width: 7 },
  statusText: { fontSize: FONT_SIZES.xs, lineHeight: 18, fontWeight: '600', flexShrink: 1 },
  platePill: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 5,
    maxWidth: '100%',
    flexShrink: 1,
  },
  plateText: {
    fontSize: FONT_SIZES.md,
    lineHeight: 24,
    fontWeight: '700',
    color: COLORS.textPrimary,
    letterSpacing: 1,
    flexShrink: 1,
  },
  price: {
    fontSize: FONT_SIZES.md,
    lineHeight: 24,
    fontWeight: '700',
    color: COLORS.gold,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flexShrink: 1,
    maxWidth: '100%',
  },
  cardMid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardBot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  infoItem: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', minWidth: 0 },
  infoText: { fontSize: FONT_SIZES.xs, lineHeight: 18, color: COLORS.textSecondary, flexShrink: 1 },
  rightRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: SPACING.sm,
    maxWidth: '100%',
    marginLeft: 'auto',
  },
  durationBadge: {
    backgroundColor: 'rgba(212,175,55,0.1)',
    borderRadius: RADIUS.round,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: 'rgba(212,175,55,0.2)',
  },
  durationText: { fontSize: FONT_SIZES.xs, lineHeight: 18, color: COLORS.gold, fontWeight: '600' },
  sourceText: { fontSize: FONT_SIZES.xs, lineHeight: 18, color: COLORS.textMuted, flexShrink: 1 },
  emptyWrap: { paddingTop: 80, alignItems: 'center', gap: SPACING.md },
  emptyText: { color: COLORS.textMuted, fontSize: FONT_SIZES.sm },
  modalSafe: { backgroundColor: COLORS.background, flex: 1 },
  modalHeader: {
    alignItems: 'center',
    borderBottomColor: COLORS.border,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: SPACING.md,
    padding: SPACING.md,
  },
  closeButton: {
    alignItems: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  modalTitleWrap: { flex: 1 },
  modalTitle: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xl,
    fontWeight: '900',
    letterSpacing: 1,
  },
  modalSubtitle: { color: COLORS.textMuted, fontSize: FONT_SIZES.sm, marginTop: 3 },
  modalContent: { padding: SPACING.md, paddingBottom: SPACING.xl },
  snapshotRow: { flexDirection: 'row', alignItems: 'stretch', gap: 12 },
  snapshotPanel: { flex: 1, minWidth: 0, gap: 6 },
  snapshotHeader: { minHeight: 32, justifyContent: 'center' },
  snapshotTitle: { color: COLORS.textPrimary, fontSize: FONT_SIZES.sm, fontWeight: '700' },
  snapshotTime: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, lineHeight: 18 },
  snapshotImageWrap: {
    backgroundColor: COLORS.surfaceElevated,
    height: 112,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    position: 'relative',
  },
  snapshotImage: { height: '100%', width: '100%' },
  imageLoader: { left: 0, position: 'absolute', right: 0, top: 46, zIndex: 1 },
  snapshotPlaceholder: {
    flex: 1,
    minHeight: 80,
    alignItems: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    padding: 8,
    gap: 4,
    justifyContent: 'center',
  },
  placeholderText: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.xs,
    lineHeight: 16,
    textAlign: 'center',
  },
  infoGrid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 16 },
  infoCell: {
    gap: 4,
    paddingVertical: 10,
    paddingRight: 10,
    width: '50%',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
  },
  infoLabel: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs },
  infoValue: {
    color: COLORS.textSecondary,
    fontSize: FONT_SIZES.sm,
    lineHeight: 20,
    fontWeight: '600',
  },
  feeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
  },
  feeValue: { color: COLORS.goldLight, fontSize: FONT_SIZES.xl, fontWeight: '700' },
});
