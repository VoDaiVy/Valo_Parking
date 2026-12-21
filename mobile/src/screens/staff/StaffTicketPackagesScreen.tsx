import { showMembershipCopy } from '@/constants/featureFlags';
import { useLanguage } from '@/contexts/LanguageContext';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ElementRef,
} from 'react';
import {
  Animated,
  Easing,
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
import { AppSheet } from '@/components/common/AppSheet';
import { FadeInView, AnimatedPressable, MetricStrip, SkeletonBlock } from '@/components/staff';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import type { StaffManagementStackParamList } from '@/navigation/StaffNavigator';
import { staffService, type TicketPackage } from '@/services/api/staff';
import { getPackageDurationLabel, isSellablePackageType } from '@/utils/ticketPackageRules';

type Props = NativeStackScreenProps<StaffManagementStackParamList>;

const PAGE_SIZE = 3;
type PackageFilter = 'all' | 'active' | 'inactive';
const FILTERS: PackageFilter[] = ['all', 'active', 'inactive'];
const FILTER_COLORS = { all: COLORS.goldLight, active: COLORS.staffBlue, inactive: COLORS.error };

const packageStatusLabel = (item: TicketPackage) =>
  item.isActive
    ? 'Active'
    : item.inactiveReason === 'SOLD_OUT'
      ? 'Inactive · No available spaces'
      : item.inactiveReason === 'ADMIN_PAUSED'
        ? 'Inactive · Paused by admin'
        : 'Inactive';

function PackageDetailLine({
  icon,
  label,
  value,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  value: string;
}) {
  return (
    <View style={styles.detailLine}>
      <Ionicons name={icon} size={17} color={COLORS.textMuted} />
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

function PackageDetails({ item, onClose }: { item?: TicketPackage; onClose: () => void }) {
  const { t } = useLanguage();
  const color = item?.isActive ? COLORS.staffBlue : COLORS.error;
  return (
    <AppSheet visible={Boolean(item)} title={t('Package details')} onClose={onClose}>
      {item ? (
        <View style={styles.detailContent}>
          <View style={styles.detailHeading}>
            <Ionicons name="ticket-outline" size={28} color={COLORS.goldLight} />
            <Text style={styles.detailName}>{item.name}</Text>
          </View>
          <View style={styles.statusLine}>
            <View style={[styles.statusDot, { backgroundColor: color }]} />
            <Text style={[styles.statusText, { color }]}>{t(packageStatusLabel(item))}</Text>
          </View>
          <Text style={styles.detailPrice}>
            {item.price.toLocaleString('vi-VN')} <Text style={styles.detailCurrency}>VND</Text>
          </Text>
          <View>
            <PackageDetailLine
              icon="ticket-outline"
              label={t('Package type')}
              value={t(item.type)}
            />
            <PackageDetailLine
              icon="time-outline"
              label={t('Duration')}
              value={
                item.duration
                  ? t(`${item.duration.value} ${item.duration.unit}`)
                  : item.type !== 'custom' || item.durationDays !== undefined || item.durationMinutes !== undefined
                    ? t(getPackageDurationLabel(item))
                    : t('Not available')
              }
            />
            {item.maxSlots !== undefined ? (
              <PackageDetailLine
                icon="car-outline"
                label={t('spaces')}
                value={String(item.maxSlots)}
              />
            ) : null}
            {item.isRenewable !== undefined ? (
              <PackageDetailLine
                icon="refresh-outline"
                label={t('Renewal')}
                value={t(item.isRenewable ? 'Renewable' : 'Not renewable')}
              />
            ) : null}
            {item.isRenewable && item.renewalWindowDays !== undefined ? (
              <PackageDetailLine
                icon="calendar-outline"
                label={t('Renewal window')}
                value={t('{count} days before expiry', { count: item.renewalWindowDays })}
              />
            ) : null}
          </View>
          {item.description && showMembershipCopy(item.description) ? (
            <Text style={styles.detailDescription}>{item.description}</Text>
          ) : null}
          {item.displayBenefits?.some((benefit) => showMembershipCopy(benefit)) ? (
            <View style={styles.detailBenefits}>
              {item.displayBenefits
                .filter((benefit) => showMembershipCopy(benefit))
                .map((benefit, index) => (
                  <View key={`${index}-${benefit}`} style={styles.detailBenefit}>
                    <Ionicons name="checkmark" size={16} color={COLORS.goldLight} />
                    <Text style={styles.detailBenefitText}>{benefit}</Text>
                  </View>
                ))}
            </View>
          ) : null}
          {item.serviceBenefits?.length ? (
            <View style={styles.detailBenefits}>
              <Text style={styles.detailSection}>{t('Included services')}</Text>
              {item.serviceBenefits.map((service, index) => (
                <PackageDetailLine
                  key={`${service.serviceId}-${index}`}
                  icon="construct-outline"
                  label={service.serviceName}
                  value={`×${service.quantityPerSlot}`}
                />
              ))}
            </View>
          ) : null}
          <Text selectable style={styles.detailId}>
            {t('ID:')} {item._id}
          </Text>
        </View>
      ) : null}
    </AppSheet>
  );
}

export function StaffTicketPackagesScreen({ navigation }: Props) {
  const { t: translateUi } = useLanguage();
  const [items, setItems] = useState<TicketPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PackageFilter>('all');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedItem = items.find((item) => item._id === selectedId);
  const scroll = useRef<ElementRef<typeof ScrollView>>(null);
  const [tabsWidth, setTabsWidth] = useState(0);
  const tabPosition = useRef(new Animated.Value(FILTERS.indexOf(filter))).current;
  const tabColor = useRef(new Animated.Color(FILTER_COLORS[filter])).current;
  const tabWidth = Math.max(0, (tabsWidth - 12) / 3);
  const activeCount = items.filter((item) => item.isActive).length;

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

  const load = useCallback(async () => {
    setError('');
    try {
      const response = await staffService.getTicketPackages();
      setItems((response.data ?? []).filter((pkg) => isSellablePackageType(pkg.type)));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load ticket packages.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const filtered = useMemo(() => {
    const normalize = (value: string) =>
      value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase()
        .trim();
    const search = normalize(query);
    return items.filter(
      (item) =>
        (filter === 'all' || (filter === 'active' ? item.isActive : !item.isActive)) &&
        (!search ||
          normalize(
            `${item.name} ${translateUi(item.type)} ${item.description && showMembershipCopy(item.description) ? item.description : ''}`,
          ).includes(search)),
    );
  }, [items, query, filter, translateUi]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const firstPage = Math.max(1, Math.min(currentPage - 2, totalPages - 4));
  const pages = Array.from({ length: Math.min(5, totalPages) }, (_, index) => firstPage + index);
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [query, filter, currentPage]);

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.eyebrow}>{translateUi('Catalog')}</Text>
        <View style={styles.headerLine}>
          <AnimatedPressable
            accessibilityLabel={translateUi('Go back')}
            onPress={() => navigation.navigate('ManagementHome')}
          >
            <View style={styles.iconButton}>
              <Ionicons name="arrow-back" size={22} color={COLORS.textSecondary} />
            </View>
          </AnimatedPressable>
          <Text style={styles.headerTitle}>{translateUi('Ticket packages')}</Text>
          <AnimatedPressable
            accessibilityLabel={translateUi('Search packages')}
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
        {searchOpen ? (
          <View style={styles.searchRow}>
            <Ionicons name="search-outline" size={18} color={COLORS.textMuted} />
            <TextInput
              autoFocus
              value={query}
              onChangeText={(value) => {
                setQuery(value);
                setPage(1);
              }}
              accessibilityLabel={translateUi('Search packages')}
              placeholder={translateUi('Search by package name or description')}
              placeholderTextColor={COLORS.textMuted}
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
      <MetricStrip style={styles.metrics}>
        {[
          {
            label: 'Total',
            value: items.length,
            icon: 'ticket-outline' as const,
            color: COLORS.goldLight,
          },
          {
            label: 'Active',
            value: activeCount,
            icon: 'checkmark-circle-outline' as const,
            color: COLORS.staffBlue,
          },
          {
            label: 'Inactive',
            value: items.length - activeCount,
            icon: 'pause-circle-outline' as const,
            color: COLORS.error,
          },
        ].map((metric) => (
          <View key={metric.label} style={styles.metric}>
            <View style={styles.metricLabelRow}>
              <Ionicons name={metric.icon} size={14} color={metric.color} />
              <Text style={styles.metricLabel}>{translateUi(metric.label)}</Text>
            </View>
            {loading ? (
              <SkeletonBlock height={24} width={32} />
            ) : (
              <Text
                adjustsFontSizeToFit
                numberOfLines={1}
                style={[styles.metricValue, { color: metric.color }]}
              >
                {metric.value}
              </Text>
            )}
          </View>
        ))}
      </MetricStrip>
      <View
        style={styles.filters}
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
          const selected = filter === item;
          const color = FILTER_COLORS[item];
          return (
            <AnimatedPressable
              key={item}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => {
                setFilter(item);
                setPage(1);
              }}
              style={styles.filterWrap}
            >
              <View style={styles.filterButton}>
                <Text style={[styles.filterLabel, selected && { color }]}>
                  {translateUi(item === 'all' ? 'All' : item === 'active' ? 'Active' : 'Inactive')}
                </Text>
              </View>
            </AnimatedPressable>
          );
        })}
      </View>

      {loading ? (
        <TicketSkeleton />
      ) : error ? (
        <ErrorState message={translateUi(error)} onRetry={load} />
      ) : (
        <ScrollView
          ref={scroll}
          contentContainerStyle={styles.scroll}
          refreshControl={
            <RefreshControl refreshing={refreshing} tintColor={COLORS.gold} onRefresh={refresh} />
          }
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {filtered.length === 0 ? (
            <EmptyState
              icon="ticket-outline"
              title={translateUi('No ticket packages')}
              message={
                items.length === 0
                  ? translateUi('No ticket packages are currently configured.')
                  : translateUi('No ticket packages match the current filter.')
              }
              accentColor={COLORS.gold}
            />
          ) : (
            <View style={styles.list}>
              {pageItems.map((item, index) => {
                const color = item.isActive ? COLORS.staffBlue : COLORS.error;
                return (
                  <FadeInView delay={Math.min(index * 35, 220)} key={item._id}>
                    <AnimatedPressable
                      accessibilityLabel={`${translateUi('Package details')}: ${item.name}`}
                      onPress={() => setSelectedId(item._id)}
                    >
                      <View style={styles.packageRow}>
                        <Ionicons name="ticket-outline" size={24} color={color} />
                        <View style={styles.packageCopy}>
                          <Text style={styles.packageName}>{item.name}</Text>
                          <Text style={styles.packageMeta}>
                            {translateUi(item.type)} · {item.price.toLocaleString('vi-VN')} VND
                          </Text>
                          <View style={styles.statusLine}>
                            <View style={[styles.statusDot, { backgroundColor: color }]} />
                            <Text style={[styles.statusText, { color }]}>
                              {translateUi(packageStatusLabel(item))}
                            </Text>
                          </View>
                          {item.description && showMembershipCopy(item.description) ? (
                            <Text style={styles.packageDescription}>{item.description}</Text>
                          ) : null}
                        </View>
                        <Ionicons name="chevron-forward" size={17} color={COLORS.textMuted} />
                      </View>
                    </AnimatedPressable>
                  </FadeInView>
                );
              })}
            </View>
          )}
          {filtered.length > 0 ? (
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
                      <Text style={[styles.pageText, currentPage === number && styles.currentPage]}>
                        {number}
                      </Text>
                    </View>
                  </AnimatedPressable>
                ))}
              </View>
            </View>
          ) : null}
        </ScrollView>
      )}
      <PackageDetails item={selectedItem} onClose={() => setSelectedId(null)} />
    </SafeAreaView>
  );
}

function TicketSkeleton() {
  return (
    <View style={styles.skeleton}>
      {[0, 1, 2, 3].map((item) => (
        <View key={item} style={styles.skeletonRow}>
          <SkeletonBlock height={18} width="46%" />
          <SkeletonBlock height={14} width="70%" />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: COLORS.background, flex: 1 },
  detailContent: { gap: SPACING.md },
  detailHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  detailName: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xl,
    lineHeight: 28,
    fontWeight: '700',
  },
  detailPrice: { color: COLORS.goldLight, fontSize: 28, lineHeight: 36, fontWeight: '700' },
  detailCurrency: { fontSize: FONT_SIZES.sm, fontWeight: '500' },
  detailLine: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: SPACING.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  detailLabel: { flex: 1, color: COLORS.textMuted, fontSize: FONT_SIZES.sm, lineHeight: 20 },
  detailValue: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.sm,
    lineHeight: 20,
    textAlign: 'right',
    fontWeight: '600',
  },
  detailDescription: { color: COLORS.textSecondary, fontSize: FONT_SIZES.sm, lineHeight: 22 },
  detailBenefits: { gap: SPACING.sm },
  detailBenefit: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.sm },
  detailBenefitText: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: FONT_SIZES.sm,
    lineHeight: 20,
  },
  detailSection: { color: COLORS.textPrimary, fontSize: FONT_SIZES.sm, fontWeight: '600' },
  detailId: { color: COLORS.textMuted, fontSize: 11, lineHeight: 16 },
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
  filters: {
    flexDirection: 'row',
    gap: 2,
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderRadius: RADIUS.round,
    borderWidth: 1,
    minHeight: 46,
    padding: 3,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  metrics: { marginHorizontal: SPACING.lg, marginBottom: SPACING.sm },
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
  filterWrap: { flex: 1 },
  filterButton: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.xs,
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
  filterLabel: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.xs,
    fontWeight: '700',
    textAlign: 'center',
  },
  scroll: {
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 144,
  },
  list: { borderTopColor: COLORS.border, borderTopWidth: StyleSheet.hairlineWidth },
  skeleton: { gap: SPACING.md, padding: SPACING.lg },
  skeletonRow: { gap: SPACING.sm, minHeight: 68 },
  packageRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  packageCopy: { flex: 1, minWidth: 0, gap: 6 },
  packageName: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.md,
    lineHeight: 22,
    fontWeight: '700',
  },
  packageMeta: { color: COLORS.textSecondary, fontSize: FONT_SIZES.sm, lineHeight: 20 },
  packageDescription: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, lineHeight: 18 },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { flexShrink: 1, fontSize: FONT_SIZES.xs, lineHeight: 18, fontWeight: '600' },
  pagination: { gap: SPACING.sm, paddingTop: SPACING.sm },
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
});
