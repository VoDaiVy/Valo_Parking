import { Ionicons } from '@expo/vector-icons';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { LinearGradient } from 'expo-linear-gradient';
import { format, isValid, parseISO } from 'date-fns';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Animated,
  Easing,
  FlatList,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AnimatedPressable, StaggeredView } from '@/components/profile/ProfileUI';
import { EmptyState, ErrorState } from '@/components/common';
import { AppSheet } from '@/components/common/AppSheet';
import { CustomerAmbientBackground } from '@/components/customer/CustomerAmbientBackground';
import { BookingServiceProgress } from '@/components/customer/BookingServiceProgress';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import { useBooking } from '@/hooks/useBooking';
import { useSocket } from '@/hooks/useSocket';
import { useBookingCart } from '@/contexts/BookingCartContext';
import { useFocusEffect } from '@react-navigation/native';
import type { CustomerTabParamList } from '@/navigation/CustomerNavigator';
import type { Booking, BookingStatus, ParkingFloor } from '@/types/booking.types';
import { formatCurrency } from '@/utils/formatters';
import { useLanguage } from '@/contexts/LanguageContext';

type Props = { navigation: any };
type FilterType = BookingStatus | 'all';
const PAGE_SIZE = 4;

const STATUS_CONFIG: Record<BookingStatus | 'all', { label: string; color: string; bg: string }> = {
  all: { label: 'All', color: COLORS.goldLight, bg: 'rgba(226,186,75,0.12)' },
  pending: { label: 'Payment pending', color: COLORS.warning, bg: 'rgba(255,159,67,0.11)' },
  confirmed: { label: 'Confirmed', color: COLORS.staffBlue, bg: 'rgba(96,180,255,0.11)' },
  active: { label: 'Parked', color: COLORS.success, bg: 'rgba(76,175,80,0.11)' },
  paused: { label: 'Paused', color: COLORS.warning, bg: 'rgba(255,159,67,0.11)' },
  completed: { label: 'Completed', color: COLORS.success, bg: COLORS.successTint },
  cancelled: { label: 'Cancelled', color: COLORS.error, bg: 'rgba(255,77,77,0.1)' },
  expired: { label: 'Expired', color: COLORS.warning, bg: 'rgba(255,159,67,0.11)' },
};

const FILTERS: FilterType[] = [
  'all',
  'pending',
  'confirmed',
  'active',
  'paused',
  'completed',
  'cancelled',
  'expired',
];

function getStatusConfig(status: BookingStatus) {
  return STATUS_CONFIG[status] ?? STATUS_CONFIG.all;
}

function safeFormat(dateStr: string | undefined | null, fmt: string) {
  try {
    if (!dateStr) return 'N/A';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return 'N/A';
    return format(d, fmt);
  } catch {
    return 'N/A';
  }
}

function getFloorLabel(floorId: Booking['floorId']) {
  if (typeof floorId === 'string') return 'VALO Parking';
  const floor = floorId as ParkingFloor;
  return floor.name || `Floor ${floor.floorNumber}`;
}

function NewBookingButton({ compact, onPress }: { compact?: boolean; onPress: () => void }) {
  const { t: translateUi } = useLanguage();
  return (
    <AnimatedPressable
      accessibilityLabel={translateUi('Create a new booking')}
      onPress={onPress}
      style={styles.newBtn}
      tint="rgba(226,186,75,0.08)"
    >
      <LinearGradient
        colors={[COLORS.goldLight, COLORS.gold]}
        end={{ x: 1, y: 0 }}
        start={{ x: 0, y: 0 }}
        style={[styles.newBtnGrad, compact && styles.newBtnCompact]}
      >
        <Ionicons name="add" size={18} color={COLORS.textInverse} />
        <Text style={styles.newBtnText}>{translateUi('Booking')}</Text>
      </LinearGradient>
    </AnimatedPressable>
  );
}

function FilterChip({
  active,
  count,
  filterType,
  onPress,
}: {
  active: boolean;
  count: number;
  filterType: FilterType;
  onPress: () => void;
}) {
  const { t: translateUi } = useLanguage();
  const config = STATUS_CONFIG[filterType];
  const selection = useRef(new Animated.Value(active ? 1 : 0)).current;
  useEffect(() => {
    const animation = Animated.timing(selection, {
      toValue: active ? 1 : 0,
      duration: 220,
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [active, selection]);

  return (
    <AnimatedPressable
      accessibilityLabel={`Filter ${config.label}`}
      onPress={onPress}
      style={styles.filterPress}
    >
      <Animated.View
        style={[
          styles.filterPill,
          {
            backgroundColor: selection.interpolate({
              inputRange: [0, 1],
              outputRange: ['rgba(255,255,255,0.025)', config.bg],
            }),
            borderColor: selection.interpolate({
              inputRange: [0, 1],
              outputRange: ['rgba(255,255,255,0.08)', config.color],
            }),
          },
        ]}
      >
        <Text style={[styles.filterText, { color: active ? config.color : COLORS.textMuted }]}>
          {translateUi(config.label)}
        </Text>
        <View
          style={[
            styles.filterBadge,
            { backgroundColor: active ? config.color : 'rgba(255,255,255,0.08)' },
          ]}
        >
          <Text
            style={[
              styles.filterBadgeText,
              { color: active ? COLORS.background : COLORS.textMuted },
            ]}
          >
            {count}
          </Text>
        </View>
      </Animated.View>
    </AnimatedPressable>
  );
}

function EmptyBookings({ filter, onCreate }: { filter: FilterType; onCreate: () => void }) {
  const { t: translateUi } = useLanguage();
  const title =
    filter === 'all'
      ? 'No bookings yet'
      : `No ${STATUS_CONFIG[filter].label.toLowerCase()} bookings`;

  return (
    <StaggeredView delay={120} style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Ionicons name="calendar-outline" size={34} color={COLORS.gold} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyText}>
        {translateUi('Create a booking to reserve your space before arrival.')}
      </Text>
      <View style={styles.emptyButton}>
        <NewBookingButton compact onPress={onCreate} />
      </View>
    </StaggeredView>
  );
}

function BookingRow({
  booking,
  index,
  onPress,
}: {
  booking: Booking;
  index: number;
  onPress: () => void;
}) {
  const { t: translateUi } = useLanguage();
  const entrance = useRef(new Animated.Value(0)).current;
  const arrow = useRef(new Animated.Value(0)).current;
  const statusConfig = getStatusConfig(booking.status);
  const startDate = safeFormat(booking.startTime, 'dd MMM yyyy');
  const startTime = safeFormat(booking.startTime, 'HH:mm');
  const endTime = safeFormat(booking.endTime, 'HH:mm');

  useEffect(() => {
    Animated.timing(entrance, {
      delay: Math.min(index * 30, 120),
      duration: 220,
      easing: Easing.out(Easing.cubic),
      toValue: 1,
      useNativeDriver: true,
    }).start();
  }, [entrance, index]);

  const animateArrow = (toValue: number) => {
    Animated.spring(arrow, {
      damping: 16,
      stiffness: 260,
      toValue,
      useNativeDriver: true,
    }).start();
  };

  return (
    <Animated.View
      style={[
        styles.bookingWrap,
        {
          opacity: entrance,
          transform: [
            {
              translateY: entrance.interpolate({
                inputRange: [0, 1],
                outputRange: [18, 0],
              }),
            },
          ],
        },
      ]}
    >
      <AnimatedPressable
        accessibilityLabel={`Space ${booking.slotCode}, ${statusConfig.label}`}
        onPress={onPress}
        onPressIn={() => animateArrow(1)}
        onPressOut={() => animateArrow(0)}
      >
        <View style={styles.bookingRow}>
          <Ionicons name="car-sport-outline" size={21} color={statusConfig.color} />
          <View style={styles.bookingBody}>
            <Text style={styles.plateText}>{booking.licensePlate}</Text>
            <Text style={styles.floorLabel}>
              {translateUi('Space')} {booking.slotCode}
              {' \u00b7 '}
              {getFloorLabel(booking.floorId)}
            </Text>
            <Text style={styles.bookingDate}>{startDate}</Text>
            <Text style={styles.bookingTime}>
              {startTime} - {endTime}
            </Text>
          </View>
          <Animated.View
            style={[
              styles.bookingRight,
              {
                opacity: entrance,
                transform: [
                  { translateX: entrance.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
                ],
              },
            ]}
          >
            <Text style={styles.amount}>
              {formatCurrency(booking.finalAmount ?? booking.prepaidAmount ?? 0)}
            </Text>
            <View style={styles.bookingRightFooter}>
              <View style={[styles.bookingStatus, { backgroundColor: statusConfig.bg }]}>
                <View style={[styles.bookingStatusDot, { backgroundColor: statusConfig.color }]} />
                <Text style={[styles.bookingStatusText, { color: statusConfig.color }]}>
                  {translateUi(statusConfig.label)}
                </Text>
              </View>
              <Animated.View
                style={{
                  transform: [
                    { translateX: arrow.interpolate({ inputRange: [0, 1], outputRange: [0, 4] }) },
                  ],
                }}
              >
                <Ionicons name="chevron-forward" size={17} color={COLORS.textMuted} />
              </Animated.View>
            </View>
          </Animated.View>
        </View>
        {booking.services?.length ? <BookingServiceProgress services={booking.services} /> : null}
      </AnimatedPressable>
      <View style={styles.rowDivider} />
    </Animated.View>
  );
}

export const BookingListScreen = ({ navigation }: Props) => {
  const { t: translateUi } = useLanguage();
  const cart = useBookingCart();
  const { bookings, isLoading, error, fetchBookings } = useBooking();
  const socket = useSocket();
  const { t } = useLanguage();
  const [filter, setFilter] = useState<FilterType>('all');
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [draftFrom, setDraftFrom] = useState('');
  const [draftTo, setDraftTo] = useState('');
  const [dateError, setDateError] = useState('');
  const listRef = useRef<FlatList<Booking>>(null);

  useFocusEffect(
    useCallback(() => {
      void fetchBookings();
      const refresh = () => { void fetchBookings(); };
      socket.on('connect', refresh);
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') refresh();
      });
      return () => {
        socket.off('connect', refresh);
        subscription.remove();
      };
    }, [fetchBookings, socket]),
  );

  const matchingBookings = useMemo(() => {
    const normalize = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const needle = normalize(query);
    return bookings.filter((booking) => {
      const date = safeFormat(booking.startTime, 'yyyy-MM-dd');
      return (
        (!needle ||
          normalize(booking.licensePlate ?? '').includes(needle) ||
          normalize(booking.slotCode ?? '').includes(needle)) &&
        (!fromDate || (date !== 'N/A' && date >= fromDate)) &&
        (!toDate || (date !== 'N/A' && date <= toDate))
      );
    });
  }, [bookings, query, fromDate, toDate]);
  const filtered =
    filter === 'all'
      ? matchingBookings
      : matchingBookings.filter((booking) => booking.status === filter);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageBookings = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const firstPage = Math.max(1, Math.min(currentPage - 2, totalPages - 4));
  const pages = Array.from({ length: Math.min(5, totalPages) }, (_, index) => firstPage + index);
  useEffect(() => { setPage(1); }, [query, filter, fromDate, toDate]);
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [query, filter, fromDate, toDate, currentPage]);

  const countFor = useCallback(
    (filterType: FilterType) =>
      filterType === 'all'
        ? matchingBookings.length
        : matchingBookings.filter((booking) => booking.status === filterType).length,
    [matchingBookings],
  );

  const openCreateBooking = useCallback(() => {
    const tabNavigation = navigation.getParent?.() as
      BottomTabNavigationProp<CustomerTabParamList> | undefined;

    if (tabNavigation) {
      tabNavigation.navigate('Bookings', { screen: 'CreateBooking' });
      return;
    }

    navigation.navigate('CreateBooking');
  }, [navigation]);

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <CustomerAmbientBackground />

      <StaggeredView delay={20} style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>{t('myBookings')}</Text>
          <Text style={styles.headerSubtitle}>
            {translateUi('Manage your parking reservations')}
          </Text>
        </View>
        <NewBookingButton onPress={openCreateBooking} />
      </StaggeredView>

      <View style={styles.searchTools}>
        <View style={styles.searchField}>
          <Ionicons name="search-outline" size={18} color={COLORS.textMuted} />
          <TextInput
            accessibilityLabel={translateUi('Search by license plate or space')}
            placeholder={translateUi('Search plates or spaces…')}
            placeholderTextColor={COLORS.textMuted}
            value={query}
            onChangeText={setQuery}
            autoCapitalize="characters"
            autoCorrect={false}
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
        </View>
        <AnimatedPressable
          accessibilityLabel={translateUi('Booking date')}
          onPress={() => {
            setDraftFrom(fromDate);
            setDraftTo(toDate);
            setDateError('');
            setFilterOpen(true);
          }}
        >
          <View
            style={[styles.filterButton, Boolean(fromDate || toDate) && styles.filterButtonActive]}
          >
            <Ionicons
              name="calendar-outline"
              size={21}
              color={fromDate || toDate ? COLORS.goldLight : COLORS.textSecondary}
            />
          </View>
        </AnimatedPressable>
      </View>
      {fromDate || toDate ? (
        <Text style={styles.dateSummary}>
          {translateUi('Booking date')}: {fromDate || '—'} — {toDate || '—'}
        </Text>
      ) : null}
      <View style={styles.utilityRow}>
        <AnimatedPressable
          onPress={() => navigation.getParent()?.navigate('Bookings', { screen: 'FindParking' })}
          style={styles.utilityButton}
        >
          <View style={styles.utilityContent}>
            <Ionicons name="map-outline" size={17} color={COLORS.goldLight} />
            <Text style={styles.utilityText}>{translateUi('Parking map')}</Text>
          </View>
        </AnimatedPressable>
        <AnimatedPressable
          onPress={() => navigation.getParent()?.navigate('Bookings', { screen: 'BookingCart' })}
          style={styles.utilityButton}
        >
          <View style={styles.utilityContent}>
            <Ionicons name="cart-outline" size={17} color={COLORS.goldLight} />
            <Text style={styles.utilityText}>
              {translateUi('Booking cart (')}
              {cart.items.length})
            </Text>
          </View>
        </AnimatedPressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filtersWrap}
        style={styles.filterScroll}
      >
        {FILTERS.map((filterType) => (
          <FilterChip
            key={filterType}
            active={filter === filterType}
            count={countFor(filterType)}
            filterType={filterType}
            onPress={() => setFilter(filterType)}
          />
        ))}
      </ScrollView>

      {error ? (
        <ErrorState message={translateUi(error)} onRetry={fetchBookings} />
      ) : isLoading && bookings.length === 0 ? (
        <View style={styles.loadingState}>
          <ActivityIndicator color={COLORS.gold} size="large" />
          <Text style={styles.loadingText}>{translateUi('Loading bookings...')}</Text>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          style={styles.bookingList}
          contentContainerStyle={styles.listContent}
          data={pageBookings}
          keyExtractor={(item) => item._id}
          ListEmptyComponent={
            !isLoading ? (
              query || fromDate || toDate ? (
                <EmptyState
                  icon="search-outline"
                  title={translateUi('No bookings found')}
                  message={translateUi('Try a different search or status.')}
                />
              ) : (
                <EmptyBookings filter={filter} onCreate={openCreateBooking} />
              )
            ) : undefined
          }
          refreshControl={
            <RefreshControl
              refreshing={isLoading}
              tintColor={COLORS.gold}
              colors={[COLORS.gold]}
              onRefresh={fetchBookings}
            />
          }
          renderItem={({ item, index }) => (
            <BookingRow
              booking={item}
              index={index}
              onPress={() => navigation.navigate('BookingDetail', { bookingId: item._id })}
            />
          )}
          showsVerticalScrollIndicator={false}
          ListFooterComponent={filtered.length > 0 ? (
            <View style={styles.pagination}>
              <View style={styles.pageNavigation}>
                <AnimatedPressable disabled={currentPage === 1} accessibilityLabel={translateUi('Previous page')} onPress={() => setPage(currentPage - 1)}>
                  <View style={styles.pageButton}><Ionicons name="chevron-back" size={16} color={COLORS.textSecondary} /><Text style={styles.pageText}>{translateUi('Previous')}</Text></View>
                </AnimatedPressable>
                <Text style={styles.pageText}>{translateUi('Page')} <Text style={styles.currentPage}>{currentPage}</Text> / {totalPages}</Text>
                <AnimatedPressable disabled={currentPage === totalPages} accessibilityLabel={translateUi('Next page')} onPress={() => setPage(currentPage + 1)}>
                  <View style={styles.pageButton}><Text style={styles.pageText}>{translateUi('Next')}</Text><Ionicons name="chevron-forward" size={16} color={COLORS.textSecondary} /></View>
                </AnimatedPressable>
              </View>
              <View style={styles.pageNumbers}>{pages.map((number) => (
                <AnimatedPressable key={number} accessibilityLabel={`${translateUi('Page')} ${number}`} onPress={() => setPage(number)}>
                  <View style={[styles.pageNumber, currentPage === number && styles.pageSelected]}><Text style={[styles.pageText, currentPage === number && styles.currentPage]}>{number}</Text></View>
                </AnimatedPressable>
              ))}</View>
            </View>
          ) : undefined}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        />
      )}
      <AppSheet
        visible={filterOpen}
        title={translateUi('Booking date')}
        onClose={() => setFilterOpen(false)}
      >
        <Text style={styles.sheetLabel}>{translateUi('Booking date')}</Text>
        <Text style={styles.sheetHint}>
          {translateUi('Use YYYY-MM-DD. Dates refer to booking check-in.')}
        </Text>
        <View style={styles.dateFields}>
          <View style={styles.dateField}>
            <Text style={styles.sheetHint}>{translateUi('From date')}</Text>
            <TextInput
              accessibilityLabel={translateUi('From date')}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={COLORS.textMuted}
              value={draftFrom}
              onChangeText={(value) => {
                setDraftFrom(value);
                setDateError('');
              }}
              style={styles.dateInput}
              autoCorrect={false}
              keyboardType="numbers-and-punctuation"
            />
          </View>
          <View style={styles.dateField}>
            <Text style={styles.sheetHint}>{translateUi('To date')}</Text>
            <TextInput
              accessibilityLabel={translateUi('To date')}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={COLORS.textMuted}
              value={draftTo}
              onChangeText={(value) => {
                setDraftTo(value);
                setDateError('');
              }}
              style={styles.dateInput}
              autoCorrect={false}
              keyboardType="numbers-and-punctuation"
            />
          </View>
        </View>
        {dateError ? <Text style={styles.dateError}>{translateUi(dateError)}</Text> : null}
        <View style={styles.dateFields}>
          <AnimatedPressable
            onPress={() => {
              setFromDate('');
              setToDate('');
              setDraftFrom('');
              setDraftTo('');
              setDateError('');
            }}
            style={styles.utilityButton}
          >
            <View style={styles.utilityContent}>
              <Text style={styles.utilityText}>{translateUi('Reset filters')}</Text>
            </View>
          </AnimatedPressable>
          <AnimatedPressable
            onPress={() => {
              const from = draftFrom.trim();
              const to = draftTo.trim();
              const valid = (value: string) =>
                !value ||
                (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
                  isValid(parseISO(value)) &&
                  format(parseISO(value), 'yyyy-MM-dd') === value);
              if (!valid(from) || !valid(to) || (from && to && from > to)) {
                setDateError('Enter a valid date range (YYYY-MM-DD).');
                return;
              }
              setFromDate(from);
              setToDate(to);
              setFilterOpen(false);
            }}
            style={styles.applyButton}
          >
            <View style={styles.utilityContent}>
              <Text style={styles.applyText}>{translateUi('Apply filters')}</Text>
            </View>
          </AnimatedPressable>
        </View>
      </AppSheet>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: {
    backgroundColor: COLORS.background,
    flex: 1,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
    justifyContent: 'space-between',
    paddingBottom: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
  },
  headerCopy: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 145,
    minWidth: 0,
  },
  headerTitle: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xxl,
    fontWeight: '700',
    letterSpacing: 0,
    lineHeight: 32,
  },
  headerSubtitle: {
    color: COLORS.textMuted,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '500',
    marginTop: 3,
  },
  newBtn: {
    borderRadius: RADIUS.md,
    maxWidth: '100%',
    flexShrink: 0,
  },
  newBtnGrad: {
    alignItems: 'center',
    borderRadius: RADIUS.md,
    flexDirection: 'row',
    gap: 6,
    minHeight: 46,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: SPACING.sm,
  },
  newBtnCompact: {
    minHeight: 46,
    paddingHorizontal: SPACING.lg,
  },
  newBtnText: {
    color: COLORS.textInverse,
    flexShrink: 1,
    fontSize: FONT_SIZES.sm,
    fontWeight: '700',
    textAlign: 'center',
  },
  filterScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  filtersWrap: {
    alignItems: 'center',
    gap: SPACING.sm,
    paddingBottom: SPACING.sm,
    paddingHorizontal: SPACING.lg,
  },
  filterPress: {
    borderRadius: RADIUS.round,
  },
  filterPill: {
    alignItems: 'center',
    borderRadius: RADIUS.round,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  filterText: {
    fontSize: FONT_SIZES.xs,
    fontWeight: '800',
  },
  filterBadge: {
    alignItems: 'center',
    borderRadius: 9,
    height: 18,
    justifyContent: 'center',
    minWidth: 18,
    paddingHorizontal: 4,
  },
  filterBadgeText: {
    fontSize: FONT_SIZES.xs,
    fontWeight: '800',
  },
  listContent: {
    paddingBottom: 140,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
  },
  bookingWrap: {
    marginBottom: 0,
  },
  bookingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: SPACING.sm,
    minHeight: 80,
    paddingHorizontal: SPACING.xs,
    paddingVertical: SPACING.sm,
  },
  timelineDot: {
    borderRadius: 5,
    height: 10,
    marginTop: 7,
    width: 10,
  },
  bookingBody: {
    flex: 1.2,
    minWidth: 0,
    gap: 2,
  },
  bookingTop: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: SPACING.md,
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  bookingTimeBlock: {
    flex: 1,
    flexBasis: 140,
    minWidth: 0,
  },
  bookingDate: {
    color: COLORS.textMuted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },
  bookingTime: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  amount: {
    color: COLORS.goldLight,
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
    maxWidth: '100%',
    textAlign: 'right',
  },
  slotCode: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '800',
    marginTop: SPACING.sm,
  },
  floorLabel: {
    color: COLORS.textMuted,
    fontSize: 12,
    lineHeight: 17,
  },
  bookingFooter: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  platePill: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.035)',
    borderRadius: RADIUS.round,
    flexDirection: 'row',
    gap: 5,
    flexShrink: 1,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 5,
  },
  plateText: {
    color: COLORS.textPrimary,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  bookingRight: { flex: 1, minWidth: 0, alignItems: 'flex-end', gap: 6 },
  bookingRightFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
    maxWidth: '100%',
  },
  bookingStatus: {
    flexDirection: 'row',
    flexShrink: 1,
    alignItems: 'center',
    gap: 4,
    borderRadius: RADIUS.round,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  bookingStatusDot: { width: 5, height: 5, borderRadius: 3 },
  bookingStatusText: { flexShrink: 1, fontSize: 11, lineHeight: 15, fontWeight: '600' },
  rowDivider: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    height: StyleSheet.hairlineWidth,
    marginLeft: 0,
    marginTop: 0,
  },
  empty: {
    alignItems: 'center',
    minHeight: 420,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.xxl,
  },
  emptyIcon: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderColor: 'rgba(255,255,255,0.08)',
    borderRadius: 40,
    borderWidth: 1,
    height: 80,
    justifyContent: 'center',
    marginBottom: SPACING.lg,
    width: 80,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 17,
    fontWeight: '900',
  },
  emptyText: {
    color: COLORS.textMuted,
    fontSize: 14,
    lineHeight: 21,
    marginTop: SPACING.sm,
    textAlign: 'center',
  },
  emptyButton: {
    marginTop: SPACING.lg,
  },
  loadingState: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    padding: SPACING.xxl,
  },
  bookingList: { flex: 1 },
  pagination: { gap: SPACING.sm, paddingTop: SPACING.md },
  pageNavigation: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: SPACING.xs },
  pageButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: SPACING.xs, paddingHorizontal: SPACING.xs },
  pageText: { color: COLORS.textSecondary, fontSize: FONT_SIZES.xs },
  currentPage: { color: COLORS.goldLight, fontWeight: '700' },
  pageNumbers: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: SPACING.xs },
  pageNumber: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: RADIUS.md, borderWidth: 1, borderColor: 'transparent' },
  pageSelected: { backgroundColor: COLORS.goldTint, borderColor: COLORS.goldLight },
  searchTools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  searchField: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.sm,
  },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  filterButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
  },
  filterButtonActive: { borderColor: COLORS.goldLight, backgroundColor: COLORS.goldTint },
  dateSummary: {
    color: COLORS.goldLight,
    fontSize: FONT_SIZES.xs,
    lineHeight: 18,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  utilityRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
  },
  utilityButton: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: RADIUS.md,
  },
  utilityContent: {
    minHeight: 40,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  utilityText: {
    flexShrink: 1,
    color: COLORS.goldLight,
    fontSize: FONT_SIZES.xs,
    fontWeight: '600',
    textAlign: 'center',
  },
  sheetLabel: { color: COLORS.textPrimary, fontSize: FONT_SIZES.sm, fontWeight: '600' },
  sheetHint: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, lineHeight: 18 },
  dateFields: { flexDirection: 'row', gap: SPACING.sm },
  dateField: { flex: 1, minWidth: 0, gap: 6 },
  dateInput: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.sm,
    paddingHorizontal: 10,
    minHeight: 44,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
  },
  dateError: { color: COLORS.error, fontSize: FONT_SIZES.xs, lineHeight: 18 },
  applyButton: { flex: 1, minWidth: 0, borderRadius: RADIUS.md, backgroundColor: COLORS.goldLight },
  applyText: {
    color: COLORS.textInverse,
    fontSize: FONT_SIZES.sm,
    fontWeight: '700',
    textAlign: 'center',
  },
  loadingText: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.sm,
    marginTop: SPACING.md,
  },
});
