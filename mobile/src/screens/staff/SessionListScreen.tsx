import { useLanguage } from '@/contexts/LanguageContext';
import { Ionicons } from '@expo/vector-icons';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { format } from 'date-fns';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  FlatList,
  Animated,
  Easing,
  RefreshControl,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyState, ErrorState } from '@/components/common';
import {
  AnimatedPressable,
  MetricStrip,
  OperationalMetric,
  SkeletonBlock,
} from '@/components/staff';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import { staffService, type StaffSession } from '@/services/api/staff';
import {
  StaffSessionDateFilter,
  vietnamDateKey,
  type SessionDateRange,
} from '@/components/staff/StaffSessionDateFilter';

export type StaffSessionStackParamList = {
  SessionList: undefined;
  SessionDetail: { session: ActiveSession };
};

export type ActiveSession = StaffSession;

type Props = NativeStackScreenProps<StaffSessionStackParamList, 'SessionList'>;
type FilterType = 'active' | 'completed' | 'all';
const FILTERS: FilterType[] = ['active', 'completed', 'all'];
const PAGE_SIZE = 20;
const FILTER_COLORS = {
  active: COLORS.staffBlue,
  completed: COLORS.success,
  all: COLORS.goldLight,
};

const SOURCE_LABELS: Record<string, string> = {
  kiosk: 'Kiosk',
  app_booking: 'App',
  booking: 'Booked',
  staff_manual: 'Staff',
  walk_in: 'Walk-in',
};

function elapsedLabel(session: ActiveSession) {
  const end = session.checkOutTime ? new Date(session.checkOutTime).getTime() : Date.now();
  const elapsed = Math.max(0, Math.floor((end - new Date(session.checkInTime).getTime()) / 60000));
  const hours = Math.floor(elapsed / 60);
  const mins = elapsed % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

function SessionOperationalRow({
  session,
  onPress,
}: {
  session: ActiveSession;
  onPress: () => void;
}) {
  const { t: translateUi } = useLanguage();
  const isActive = session.status === 'active';
  const accent = isActive
    ? COLORS.staffBlue
    : session.status === 'completed'
      ? COLORS.success
      : COLORS.textMuted;
  const statusLabel = isActive ? 'Active' : session.status === 'completed' ? 'Done' : 'Cancelled';
  const floor = typeof session.floorId === 'object' ? session.floorId?.name : undefined;

  return (
    <View>
      <AnimatedPressable row onPress={onPress}>
        <View style={styles.sessionRow}>
          <Ionicons name="car-sport-outline" size={23} color={accent} />
          <View style={styles.plateColumn}>
            <Text adjustsFontSizeToFit numberOfLines={1} style={styles.plateText}>
              {session.licensePlate}
            </Text>
            <Text style={styles.rowMeta}>
              {[
                floor,
                session.parkingSlot ?? '—',
                translateUi(SOURCE_LABELS[session.source ?? ''] ?? session.source ?? '—'),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
          <View style={styles.statusColumn}>
            <View
              style={[
                styles.statusPill,
                { backgroundColor: `${accent}14`, borderColor: `${accent}44` },
              ]}
            >
              <View style={[styles.statusDot, { backgroundColor: accent }]} />
              <Text style={[styles.statusText, { color: accent }]}>{translateUi(statusLabel)}</Text>
            </View>
            <Text style={styles.durationText}>{elapsedLabel(session)}</Text>
          </View>
          <View style={styles.detailColumn}>
            <Text style={styles.timeText}>{format(new Date(session.checkInTime), 'HH:mm')}</Text>
            <Text style={styles.timeText}>
              {format(new Date(session.checkInTime), 'dd/MM/yyyy')}
            </Text>
            {session.phone ? (
              <Text adjustsFontSizeToFit numberOfLines={1} style={styles.phoneText}>
                {session.phone}
              </Text>
            ) : null}
          </View>
          <Ionicons name="chevron-forward" size={17} color={COLORS.textMuted} />
        </View>
      </AnimatedPressable>
    </View>
  );
}

export const SessionListScreen = ({ navigation }: Props) => {
  const { t: translateUi } = useLanguage();
  const tabBarHeight = useBottomTabBarHeight();
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<FilterType>('all');
  const [error, setError] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [range, setRange] = useState<SessionDateRange>('today');
  const [date, setDate] = useState(vietnamDateKey);
  const [appliedQuery, setAppliedQuery] = useState('');
  const [summary, setSummary] = useState({ active: 0, completed: 0, total: 0 });
  const [totalPages, setTotalPages] = useState(1);
  const [totalResults, setTotalResults] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      setAppliedQuery(query.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);
  const [tabsWidth, setTabsWidth] = useState(0);
  const listRef = useRef<FlatList<ActiveSession>>(null);
  const tabPosition = useRef(new Animated.Value(FILTERS.indexOf(filter))).current;
  const tabColor = useRef(new Animated.Color(FILTER_COLORS[filter])).current;

  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const res = await staffService.getSessions({
        page,
        limit: PAGE_SIZE,
        range,
        date: range === 'date' ? date : undefined,
        status: filter,
        search: appliedQuery || undefined,
      });
      if (current !== generation.current) return;
      if (!res.success || !res.pagination || !res.summary)
        throw new Error(res.message || 'Unable to load parking sessions.');
      setSessions(res.data ?? []);
      setSummary(res.summary);
      setTotalPages(res.pagination.pages);
      setTotalResults(res.pagination.total);
      if (page > res.pagination.pages) setPage(res.pagination.pages);
    } catch (loadError: unknown) {
      if (current === generation.current)
        setError(
          loadError instanceof Error ? loadError.message : 'Unable to load parking sessions.',
        );
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [page, range, date, filter, appliedQuery]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        generation.current++;
      };
    }, [load]),
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const currentPage = Math.min(page, totalPages);
  const pageSessions = sessions;
  const firstPage = Math.max(1, Math.min(currentPage - 2, totalPages - 4));
  const pageNumbers = Array.from(
    { length: Math.min(5, totalPages) },
    (_, index) => firstPage + index,
  );
  const tabWidth = Math.max(0, (tabsWidth - 12) / 3);

  useEffect(() => {
    const animation = Animated.parallel([
      Animated.timing(tabPosition, {
        toValue: FILTERS.indexOf(filter),
        duration: 230,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(tabColor, {
        toValue: new Animated.Color(FILTER_COLORS[filter]),
        duration: 230,
        useNativeDriver: false,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [filter, tabPosition, tabColor]);

  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [filter, appliedQuery, currentPage, range, date]);
  const activeCount = summary.active;
  const completedCount = summary.completed;

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.eyebrow}>{translateUi('Sessions')}</Text>
        <View style={styles.headerLine}>
          <Text style={styles.headerTitle}>{translateUi('Parking activity')}</Text>
          <View style={styles.headerActions}>
            <AnimatedPressable
              accessibilityLabel={translateUi('Search')}
              onPress={() => {
                if (searchOpen) {
                  setQuery('');
                  setPage(1);
                }
                setSearchOpen((open) => !open);
              }}
            >
              <View style={styles.iconButton}>
                <Ionicons name="search-outline" size={21} color={COLORS.goldLight} />
              </View>
            </AnimatedPressable>
          </View>
        </View>
        {searchOpen ? (
          <View style={styles.searchRow}>
            <Ionicons name="search-outline" size={18} color={COLORS.textMuted} />
            <TextInput
              autoFocus
              accessibilityLabel={`${translateUi('Search')} · ${translateUi('License plate')}`}
              placeholder={`${translateUi('Search')} · ${translateUi('License plate')}`}
              placeholderTextColor={COLORS.textMuted}
              value={query}
              onChangeText={(value) => {
                setQuery(value);
                setPage(1);
              }}
              autoCapitalize="characters"
              autoCorrect={false}
              returnKeyType="search"
              style={styles.searchInput}
            />
            {query ? (
              <AnimatedPressable
                accessibilityLabel={translateUi('Clear search')}
                onPress={() => {
                  setQuery('');
                  setPage(1);
                }}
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
                setPage(1);
              }}
            >
              <View style={styles.iconButton}>
                <Ionicons name="close-outline" size={21} color={COLORS.textSecondary} />
              </View>
            </AnimatedPressable>
          </View>
        ) : null}
      </View>

      <StaffSessionDateFilter
        range={range}
        date={date}
        onChange={(next, chosen) => {
          setRange(next);
          if (chosen) setDate(chosen);
          setPage(1);
        }}
      />
      <View style={styles.summaryWrap}>
        <MetricStrip>
          <OperationalMetric
            icon="pulse-outline"
            label={translateUi('Active')}
            tone="info"
            value={loading ? '—' : activeCount}
          />
          <OperationalMetric
            icon="checkmark-circle-outline"
            label={translateUi('Completed')}
            tone="success"
            value={loading ? '—' : completedCount}
          />
          <OperationalMetric
            icon="albums-outline"
            label={translateUi('Total')}
            value={loading ? '—' : summary.total}
          />
        </MetricStrip>
      </View>

      <View
        style={styles.filterRow}
        onLayout={(event) => setTabsWidth(event.nativeEvent.layout.width)}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.tabIndicator,
            {
              width: tabWidth,
              opacity: tabsWidth ? 1 : 0,
              transform: [{ translateX: Animated.multiply(tabPosition, tabWidth + 2) }],
              borderColor: tabColor,
              shadowColor: tabColor,
            },
          ]}
        >
          <Animated.View
            style={[StyleSheet.absoluteFill, styles.tabTint, { backgroundColor: tabColor }]}
          />
        </Animated.View>
        {FILTERS.map((item) => {
          const active = filter === item;
          return (
            <AnimatedPressable
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              key={item}
              onPress={() => {
                setFilter(item);
                setPage(1);
              }}
              style={styles.filterTab}
            >
              <View style={styles.tabContent}>
                <Text style={[styles.filterText, active && { color: FILTER_COLORS[item] }]}>
                  {item === 'active'
                    ? translateUi('Active')
                    : item === 'completed'
                      ? translateUi('Completed')
                      : translateUi('All')}
                </Text>
              </View>
            </AnimatedPressable>
          );
        })}
      </View>

      {loading ? (
        <SessionSkeleton />
      ) : error ? (
        <ErrorState message={translateUi(error)} onRetry={load} />
      ) : (
        <View style={styles.listViewport}>
          <FlatList
            ref={listRef}
            data={pageSessions}
            keyExtractor={(item) => item._id}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: Math.max(tabBarHeight + SPACING.lg, 144) },
            ]}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                tintColor={COLORS.gold}
                colors={[COLORS.gold]}
                onRefresh={onRefresh}
              />
            }
            renderItem={({ item }) => (
              <SessionOperationalRow
                session={item}
                onPress={() => navigation.navigate('SessionDetail', { session: item })}
              />
            )}
            ListEmptyComponent={
              <EmptyState
                icon="car-outline"
                title={translateUi('No sessions found')}
                message={translateUi('No sessions match the current filter.')}
                accentColor={COLORS.gold}
              />
            }
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            ListFooterComponent={
              totalResults > 0 ? (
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
                    {pageNumbers.map((number) => (
                      <AnimatedPressable
                        accessibilityLabel={`${translateUi('Page')} ${number}`}
                        accessibilityState={{ selected: currentPage === number }}
                        key={number}
                        onPress={() => setPage(number)}
                      >
                        <View
                          style={[
                            styles.pageNumber,
                            currentPage === number && styles.pageNumberSelected,
                          ]}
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
        </View>
      )}
    </SafeAreaView>
  );
};

function SessionSkeleton() {
  return (
    <View style={styles.skeleton}>
      {[0, 1, 2, 3, 4].map((item) => (
        <View key={item} style={styles.skeletonRow}>
          <SkeletonBlock height={20} width="28%" />
          <SkeletonBlock height={14} width="38%" />
          <SkeletonBlock height={14} width="22%" />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: COLORS.background, flex: 1 },
  header: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    gap: SPACING.xs,
  },
  eyebrow: { color: COLORS.goldLight, fontSize: FONT_SIZES.xs, fontWeight: '700' },
  headerLine: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  headerTitle: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xxl,
    lineHeight: 30,
    fontWeight: '700',
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 150,
  },
  headerActions: { alignItems: 'center', flexDirection: 'row', gap: SPACING.xs },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    borderBottomWidth: 1,
    borderColor: COLORS.border,
    marginTop: SPACING.xs,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.sm,
  },
  summaryWrap: { paddingHorizontal: SPACING.lg },
  filterRow: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderRadius: RADIUS.round,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 2,
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.md,
    minHeight: 46,
    padding: 3,
  },
  filterTab: {
    flex: 1,
  },
  tabContent: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: SPACING.xs,
    paddingVertical: SPACING.sm,
  },
  tabIndicator: {
    position: 'absolute',
    left: 4,
    top: 4,
    bottom: 4,
    borderRadius: RADIUS.round,
    borderWidth: 1,
    shadowOpacity: 0.16,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 0 },
  },
  tabTint: { borderRadius: RADIUS.round, opacity: 0.12 },
  filterText: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.xs,
    fontWeight: '700',
    textAlign: 'center',
  },
  listViewport: { flex: 1 },
  listContent: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.sm },
  sessionRow: {
    alignItems: 'center',
    borderBottomColor: COLORS.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: SPACING.sm,
    minHeight: 72,
    paddingVertical: SPACING.sm,
  },
  plateColumn: { flex: 1.15, minWidth: 0, gap: 3 },
  statusColumn: { flex: 0.9, minWidth: 0, alignItems: 'flex-start', gap: 4 },
  detailColumn: { flex: 0.95, minWidth: 0, alignItems: 'flex-end' },
  plateText: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.md,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  rowMeta: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, lineHeight: 16 },
  phoneText: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, marginTop: 3 },
  statusPill: {
    maxWidth: '100%',
    alignItems: 'center',
    borderRadius: RADIUS.round,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    minHeight: 24,
    paddingHorizontal: SPACING.sm,
  },
  statusDot: { borderRadius: 3, height: 6, width: 6 },
  statusText: { fontSize: FONT_SIZES.xs, fontWeight: '700', flexShrink: 1 },
  durationText: { color: COLORS.textSecondary, fontSize: FONT_SIZES.xs, fontWeight: '700' },
  timeText: { color: COLORS.textSecondary, fontSize: FONT_SIZES.xs, lineHeight: 18 },
  pagination: { gap: SPACING.sm, paddingTop: SPACING.md },
  pageNavigation: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: SPACING.xs,
  },
  pageButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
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
  pageNumberSelected: { backgroundColor: COLORS.goldTint, borderColor: COLORS.goldLight },
  skeleton: { gap: SPACING.md, padding: SPACING.lg },
  skeletonRow: {
    borderBottomColor: COLORS.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: SPACING.sm,
    minHeight: 64,
    paddingVertical: SPACING.sm,
  },
});
