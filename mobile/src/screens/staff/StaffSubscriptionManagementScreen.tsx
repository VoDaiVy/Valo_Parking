import { AppSheet } from '@/components/common/AppSheet';
import { useLanguage } from '@/contexts/LanguageContext';
import { Ionicons } from '@expo/vector-icons';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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

import { EmptyState, ErrorState } from '@/components/common';
import {
  AnimatedPressable,
  FadeInView,
  MetricStrip,
  SkeletonBlock,
  StatusBadge,
  staffToneColor,
} from '@/components/staff';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import type { StaffManagementStackParamList } from '@/navigation/StaffNavigator';
import { statisticsService, type AdminSubscriptionStatistics } from '@/services/api/statistics';
import { staffService, type StaffSubscription } from '@/services/api/staff';
import { formatCurrency } from '@/utils/formatters';

type Props = NativeStackScreenProps<StaffManagementStackParamList>;
const FILTERS = ['all', 'active', 'pending', 'expired', 'cancelled'] as const;
const PAGE_SIZE = 6;
const FILTER_COLORS = {
  all: COLORS.goldLight,
  active: COLORS.staffBlue,
  pending: COLORS.goldLight,
  expired: COLORS.success,
  cancelled: COLORS.error,
};

const statusTone = (status: string) => {
  if (status === 'active') return 'info' as const;
  if (status === 'pending') return 'brand' as const;
  if (status === 'expired') return 'success' as const;
  if (status === 'cancelled') return 'danger' as const;
  return 'muted' as const;
};

function MembershipRow({
  onPress,
  amount,
  email,
  plates,
  status,
  title,
  packageName,
}: {
  onPress: () => void;
  amount: string;
  email: string;
  plates: string;
  status: string;
  title: string;
  packageName?: string;
}) {
  const tone = statusTone(status);
  const accent = staffToneColor(tone);

  return (
    <AnimatedPressable row onPress={onPress}>
      <View style={styles.membershipRow}>
        <View style={[styles.membershipIcon, { backgroundColor: `${accent}14` }]}>
          <Ionicons name="diamond-outline" size={19} color={accent} />
        </View>
        <View style={styles.membershipCopy}>
          <Text style={styles.membershipTitle}>{title}</Text>
          {packageName ? <Text style={styles.membershipMeta}>{packageName}</Text> : null}
          <Text numberOfLines={1} style={styles.membershipMeta}>
            {email}
          </Text>
          <Text numberOfLines={1} style={styles.membershipMeta}>
            {plates}
          </Text>
        </View>
        <View style={styles.membershipRight}>
          <Text numberOfLines={1} style={styles.amountText}>
            {amount}
          </Text>
          <StatusBadge label={status} tone={tone} />
        </View>
      </View>
    </AnimatedPressable>
  );
}

export function StaffSubscriptionManagementScreen({ navigation }: Props) {
  const { t: translateUi } = useLanguage();
  const tabBarHeight = useBottomTabBarHeight();
  const [selected, setSelected] = useState<StaffSubscription | null>(null);
  const [items, setItems] = useState<StaffSubscription[]>([]);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [page, setPage] = useState(1);
  const listRef = useRef<FlatList<StaffSubscription>>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [statistics, setStatistics] = useState<AdminSubscriptionStatistics | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [subscriptionsResult, statisticsResult] = await Promise.allSettled([
        staffService.getSubscriptions(),
        statisticsService.getAdminSubscriptions('30d'),
      ]);
      if (subscriptionsResult.status === 'rejected') throw subscriptionsResult.reason;
      setItems(subscriptionsResult.value.data ?? []);
      if (statisticsResult.status === 'fulfilled')
        setStatistics(statisticsResult.value.data ?? null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load subscriptions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(
    () =>
      items.filter((item) => {
        const needle = query.trim().toLowerCase();
        const matchesSearch =
          !needle ||
          [item.user?.username, item.user?.email, ...(item.user?.vehicles ?? [])]
            .filter(Boolean)
            .some((value) => value?.toLowerCase().includes(needle));
        return matchesSearch && (filter === 'all' || item.status === filter);
      }),
    [filter, items, query],
  );

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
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
      <View style={styles.header}>
        <Text style={styles.eyebrow}>{translateUi('Memberships')}</Text>
        <View style={styles.headerLine}>
          <AnimatedPressable
            accessibilityLabel={translateUi('Go back')}
            onPress={() => navigation.navigate('ManagementHome')}
          >
            <View style={styles.iconButton}>
              <Ionicons name="arrow-back" size={22} color={COLORS.textSecondary} />
            </View>
          </AnimatedPressable>
          <Text style={styles.headerTitle}>{translateUi('VIP memberships')}</Text>
          <AnimatedPressable
            accessibilityLabel={translateUi('Search memberships')}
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
          <FadeInView style={styles.search}>
            <Ionicons name="search-outline" size={18} color={COLORS.textMuted} />
            <TextInput
              autoFocus
              accessibilityLabel={translateUi('Search memberships')}
              onChangeText={setQuery}
              placeholder={translateUi('Customer, email, or license plate')}
              placeholderTextColor={COLORS.textMuted}
              style={styles.searchInput}
              value={query}
              autoCorrect={false}
              returnKeyType="search"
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
          </FadeInView>
        ) : null}
      </View>

      {statistics ? (
        <FadeInView style={styles.summary}>
          <MetricStrip>
            {[
              {
                icon: 'diamond-outline' as const,
                label: 'Active',
                value: statistics.summary.active,
                color: COLORS.staffBlue,
              },
              {
                icon: 'timer-outline' as const,
                label: 'Expiring',
                value: statistics.summary.expiringWithin7Days,
                color: COLORS.goldLight,
              },
              {
                icon: 'repeat-outline' as const,
                label: 'Renewal',
                value: `${statistics.summary.renewalRate}%`,
                color: COLORS.goldLight,
              },
            ].map((metric) => (
              <View key={metric.label} style={styles.metric}>
                <View style={styles.metricLabelRow}>
                  <Ionicons name={metric.icon} size={14} color={metric.color} />
                  <Text style={styles.metricLabel}>{translateUi(metric.label)}</Text>
                </View>
                <Text
                  adjustsFontSizeToFit
                  numberOfLines={1}
                  style={[styles.metricValue, { color: metric.color }]}
                >
                  {metric.value}
                </Text>
              </View>
            ))}
          </MetricStrip>
        </FadeInView>
      ) : null}

      <ScrollView
        horizontal
        style={styles.filterScroll}
        contentContainerStyle={styles.filters}
        showsHorizontalScrollIndicator={false}
      >
        {FILTERS.map((item) => {
          const active = filter === item;
          const color = FILTER_COLORS[item];
          return (
            <AnimatedPressable
              key={item}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setFilter(item)}
              style={styles.filterWrap}
            >
              <View
                style={[
                  styles.filter,
                  active && {
                    backgroundColor: `${color}14`,
                    borderColor: color,
                    shadowColor: color,
                    shadowOpacity: 0.12,
                    shadowRadius: 5,
                  },
                ]}
              >
                <Text numberOfLines={1} style={[styles.filterText, { color }]}>
                  {translateUi(item.charAt(0).toUpperCase() + item.slice(1))}
                </Text>
              </View>
            </AnimatedPressable>
          );
        })}
      </ScrollView>

      {loading ? (
        <SubscriptionSkeleton />
      ) : error ? (
        <ErrorState message={translateUi(error)} onRetry={load} />
      ) : (
        <FlatList
          ref={listRef}
          data={pageItems}
          keyExtractor={(item) => item._id}
          contentContainerStyle={[styles.list, { paddingBottom: tabBarHeight + SPACING.lg }]}
          refreshControl={
            <RefreshControl refreshing={refreshing} tintColor={COLORS.gold} onRefresh={refresh} />
          }
          renderItem={({ item, index }) => (
            <FadeInView delay={Math.min(index * 28, 180)}>
              <MembershipRow
                onPress={() => setSelected(item)}
                amount={formatCurrency(item.amount)}
                email={item.user?.email || 'No email'}
                plates={(item.user?.vehicles ?? []).join(', ') || 'No vehicle'}
                status={item.status}
                title={item.user?.username || item.user?.email || translateUi('Unknown customer')}
                packageName={item.ticketPackage?.name}
              />
            </FadeInView>
          )}
          ListEmptyComponent={
            <EmptyState
              icon="diamond-outline"
              title={translateUi('No memberships found')}
              message={translateUi('Try a different search or status.')}
            />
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
                      accessibilityState={{ selected: currentPage === number }}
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
      <AppSheet
        visible={Boolean(selected)}
        title="Membership details"
        subtitle={selected?.user?.email}
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <View style={styles.detailBody}>
            {selected.user?.username ? (
              <View style={styles.detailCustomer}>
                <Ionicons name="person-outline" size={15} color={COLORS.textMuted} />
                <Text style={styles.detailText}>{selected.user.username}</Text>
              </View>
            ) : null}
            <View style={styles.detailHero}>
              <Ionicons name="diamond-outline" size={27} color={COLORS.goldLight} />
              <Text style={styles.detailTitle}>
                {selected.ticketPackage?.name || translateUi('Membership')}
              </Text>
            </View>
            <View style={styles.detailStatusRow}>
              <StatusBadge
                label={translateUi(selected.status)}
                tone={statusTone(selected.status)}
              />
              {selected.ticketPackage?.type ? (
                <Text style={styles.detailType}>{translateUi(selected.ticketPackage.type)}</Text>
              ) : null}
            </View>
            <View style={styles.detailPayment}>
              <Text style={styles.detailAmount}>{formatCurrency(selected.amount)}</Text>
              <View style={styles.detailPaymentCopy}>
                <Text style={styles.detailLabel}>{translateUi('Payment')}</Text>
                <View style={styles.detailCustomer}>
                  <Ionicons
                    name={
                      selected.paymentStatus === 'paid'
                        ? 'checkmark-circle-outline'
                        : 'time-outline'
                    }
                    size={15}
                    color={selected.paymentStatus === 'paid' ? COLORS.success : COLORS.textMuted}
                  />
                  <Text
                    style={[
                      styles.detailPaymentValue,
                      selected.paymentStatus === 'paid' && { color: COLORS.success },
                    ]}
                  >
                    {translateUi(selected.paymentStatus)}
                  </Text>
                </View>
              </View>
            </View>
            <View style={styles.detailDates}>
              <View style={styles.detailDate}>
                <Text style={styles.detailLabel}>{translateUi('Valid from')}</Text>
                <Text style={styles.detailDateValue}>{formatTimestamp(selected.validFrom)}</Text>
              </View>
              <View style={styles.detailDate}>
                <Text style={styles.detailLabel}>{translateUi('Valid until')}</Text>
                <Text style={styles.detailDateValue}>{formatTimestamp(selected.expireAt)}</Text>
              </View>
            </View>
            <View style={styles.detailTimeline}>
              <View style={[styles.detailDot, { backgroundColor: COLORS.goldLight }]} />
              <View style={styles.detailTimelineRule} />
              <View
                style={[
                  styles.detailDot,
                  { backgroundColor: staffToneColor(statusTone(selected.status)) },
                ]}
              />
            </View>
            <View style={styles.detailSectionHeader}>
              <Text style={styles.detailSectionTitle}>{translateUi('Reserved spaces')}</Text>
              <Text style={styles.detailCount}>{selected.slots?.length ?? 0}</Text>
            </View>
            {selected.slots?.length ? (
              selected.slots.map((slot, index) => (
                <View
                  key={slot.entitlementId || `${slot.slotCode}-${index}`}
                  style={styles.detailSlot}
                >
                  <Ionicons name="location-outline" size={22} color={COLORS.goldLight} />
                  <View style={styles.detailSlotCopy}>
                    <View style={styles.detailSlotHeading}>
                      <Text style={styles.detailSlotCode}>{slot.slotCode}</Text>
                      {slot.status ? (
                        <StatusBadge
                          label={translateUi(slot.status)}
                          tone={statusTone(slot.status)}
                        />
                      ) : null}
                    </View>
                    <Text style={styles.detailText}>
                      {typeof slot.floorId === 'object'
                        ? slot.floorId?.name || '—'
                        : slot.floorId || '—'}
                    </Text>
                    {slot.purchasedTerms?.name ? (
                      <Text style={styles.detailText}>{slot.purchasedTerms.name}</Text>
                    ) : null}
                    <Text style={styles.detailText}>
                      {translateUi('Valid until')}: {formatTimestamp(slot.expireAt)}
                    </Text>
                  </View>
                </View>
              ))
            ) : (
              <Text style={styles.detailText}>
                {translateUi('No reserved space details available.')}
              </Text>
            )}
            <Text selectable style={styles.detailId}>
              {translateUi('ID:')} {selected._id}
            </Text>
          </View>
        ) : null}
      </AppSheet>
    </SafeAreaView>
  );
}

function SubscriptionSkeleton() {
  return (
    <View style={styles.skeleton}>
      {[0, 1, 2, 3, 4].map((item) => (
        <View key={item} style={styles.skeletonRow}>
          <SkeletonBlock height={18} width="50%" />
          <SkeletonBlock height={14} width="84%" />
        </View>
      ))}
    </View>
  );
}

function formatTimestamp(value?: string) {
  if (!value || Number.isNaN(new Date(value).getTime())) return '—';
  return new Date(value).toLocaleString('vi-VN');
}

const styles = StyleSheet.create({
  detailBody: { gap: 12 },
  detailCustomer: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  detailHero: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  detailTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xl,
    lineHeight: 28,
    fontWeight: '700',
  },
  detailStatusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  detailType: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs },
  detailPayment: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
  },
  detailAmount: {
    flexShrink: 1,
    color: COLORS.goldLight,
    fontSize: 28,
    lineHeight: 36,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  detailPaymentCopy: { gap: 4, alignItems: 'flex-end', flexShrink: 1 },
  detailPaymentValue: {
    color: COLORS.textSecondary,
    fontSize: FONT_SIZES.sm,
    lineHeight: 20,
    flexShrink: 1,
  },
  detailLabel: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, lineHeight: 18 },
  detailDates: { flexDirection: 'row', gap: SPACING.md },
  detailDate: { flex: 1, minWidth: 0, gap: 5 },
  detailDateValue: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.sm,
    lineHeight: 21,
    fontWeight: '500',
  },
  detailTimeline: { flexDirection: 'row', alignItems: 'center' },
  detailDot: { width: 6, height: 6, borderRadius: 3 },
  detailTimelineRule: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.borderLight,
  },
  detailSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  detailSectionTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.sm,
    fontWeight: '700',
  },
  detailCount: { color: COLORS.goldLight, fontSize: FONT_SIZES.sm, fontWeight: '600' },
  detailText: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 22 },
  detailSlot: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 12,
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  detailSlotCopy: { flex: 1, minWidth: 0, gap: 4 },
  detailSlotHeading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  detailSlotCode: { color: COLORS.goldLight, fontSize: FONT_SIZES.lg, fontWeight: '700' },
  detailId: { color: COLORS.textMuted, fontSize: 11, lineHeight: 16 },
  safe: { backgroundColor: COLORS.background, flex: 1 },
  header: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    gap: SPACING.xs,
  },
  eyebrow: { color: COLORS.goldLight, fontSize: FONT_SIZES.xs, fontWeight: '700' },
  headerLine: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  headerTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xxl,
    lineHeight: 30,
    fontWeight: '700',
  },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  summary: { paddingHorizontal: SPACING.lg },
  metric: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: SPACING.xs,
    paddingVertical: SPACING.sm,
  },
  metricLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  metricLabel: {
    flexShrink: 1,
    color: COLORS.textMuted,
    fontSize: 10,
    lineHeight: 14,
    textAlign: 'center',
    fontWeight: '600',
  },
  metricValue: { fontSize: FONT_SIZES.xl, lineHeight: 24, fontWeight: '700' },
  search: {
    alignItems: 'center',
    borderColor: COLORS.border,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: SPACING.xs,
    marginTop: SPACING.xs,
    minHeight: 44,
  },
  searchInput: {
    color: COLORS.textPrimary,
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    fontSize: FONT_SIZES.sm,
  },
  filterScroll: { flexGrow: 0, flexShrink: 0, minHeight: 68 },
  filters: {
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
  },
  filter: {
    alignItems: 'center',
    borderColor: COLORS.border,
    borderRadius: RADIUS.round,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 78,
    paddingHorizontal: SPACING.md,
  },
  filterWrap: { flexShrink: 0 },
  filterText: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, fontWeight: '800' },
  list: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.sm },
  pagination: { gap: SPACING.sm, paddingTop: SPACING.md },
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
  membershipRow: {
    alignItems: 'center',
    borderBottomColor: COLORS.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: SPACING.sm,
    minHeight: 72,
    paddingVertical: SPACING.sm,
  },
  membershipIcon: {
    alignItems: 'center',
    borderRadius: RADIUS.md,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  membershipCopy: { flex: 1, minWidth: 0 },
  membershipTitle: { color: COLORS.textPrimary, fontSize: FONT_SIZES.md, fontWeight: '700' },
  membershipMeta: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, marginTop: 2 },
  membershipRight: { alignItems: 'flex-end', gap: 5, maxWidth: 116 },
  amountText: { color: COLORS.textSecondary, fontSize: FONT_SIZES.xs, fontWeight: '700' },
  skeleton: { gap: SPACING.md, padding: SPACING.lg },
  skeletonRow: {
    borderBottomColor: COLORS.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: SPACING.sm,
    minHeight: 72,
    paddingVertical: SPACING.sm,
  },
});
