import { useLanguage } from '@/contexts/LanguageContext';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppSheet } from '@/components/common/AppSheet';
import { WorkflowChip } from '@/components/common/WorkflowUI';
import { EmptyState, ErrorState } from '@/components/common';
import {
  FadeInView,
  InfoBanner,
  OperationalRow,
  SectionTitle,
  SkeletonBlock,
  StaffHeader,
  StatusBadge,
} from '@/components/staff';
import { COLORS, RADIUS, SPACING } from '@/constants/theme';
import type { StaffManagementStackParamList } from '@/navigation/StaffNavigator';
import { staffService, type TicketPackage } from '@/services/api/staff';
import { isSellablePackageType, SELLABLE_PACKAGE_TYPES } from '@/utils/ticketPackageRules';

type Props = NativeStackScreenProps<StaffManagementStackParamList>;

const TYPE_TONES: Record<TicketPackage['type'], 'info' | 'brand' | 'warning'> = {
  hourly: 'info',
  daily: 'info',
  weekly: 'brand',
  custom: 'brand',
  monthly: 'brand',
  yearly: 'warning',
};

export function StaffTicketPackagesScreen({ navigation }: Props) {
  const { t: translateUi } = useLanguage();
  const [items, setItems] = useState<TicketPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<TicketPackage | null>(null);
  const filtered = useMemo(
    () =>
      items.filter(
        (item) =>
          (typeFilter === 'all' || item.type === typeFilter) &&
          (statusFilter === 'all' ||
            (statusFilter === 'active' ? item.isActive : !item.isActive)) &&
          `${item.name} ${item.description || ''}`
            .toLocaleLowerCase()
            .includes(query.trim().toLocaleLowerCase()),
      ),
    [items, query, typeFilter, statusFilter],
  );
  const displayValue = (value: string | number | null | undefined) =>
    value == null ? translateUi('Not available') : String(value);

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

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <StaffHeader
        eyebrow="Catalog"
        title={translateUi('Ticket packages')}
        subtitle={translateUi('Package catalog')}
        onBack={() => navigation.navigate('ManagementHome')}
        right={<StatusBadge label={`${items.length} plans`} />}
      />

      {loading ? (
        <TicketSkeleton />
      ) : error ? (
        <ErrorState message={translateUi(error)} onRetry={load} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={
            <RefreshControl refreshing={refreshing} tintColor={COLORS.gold} onRefresh={refresh} />
          }
          showsVerticalScrollIndicator={false}
        >
          <InfoBanner
            icon="eye-outline"
            message={translateUi(
              'Packages are maintained by administrators; staff can inspect active plans for customer support.',
            )}
            title={translateUi('View-only access')}
          />
          <SectionTitle title={translateUi('Packages')} detail="Type · price · status" />
          <TextInput
            accessibilityLabel={translateUi('Search packages')}
            placeholder={translateUi('Search by package name or description')}
            placeholderTextColor={COLORS.textMuted}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            style={styles.searchInput}
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filters}
          >
            {['all', ...SELLABLE_PACKAGE_TYPES].map((type) => (
              <WorkflowChip
                key={type}
                selected={typeFilter === type}
                onPress={() => setTypeFilter(type)}
              >
                {translateUi(type.charAt(0).toUpperCase() + type.slice(1))}
              </WorkflowChip>
            ))}
          </ScrollView>
          <View style={styles.filters}>
            {['all', 'active', 'inactive'].map((status) => (
              <WorkflowChip
                key={status}
                selected={statusFilter === status}
                onPress={() => setStatusFilter(status)}
              >
                {translateUi(status.charAt(0).toUpperCase() + status.slice(1))}
              </WorkflowChip>
            ))}
          </View>
          <Text style={styles.capacityText}>
            {translateUi('Showing {count} packages', { count: filtered.length })}
          </Text>
          {filtered.length === 0 ? (
            <EmptyState
              icon="ticket-outline"
              title={translateUi('No ticket packages')}
              message={translateUi(
                items.length
                  ? 'Try a different search or filter.'
                  : 'No ticket packages are currently configured.',
              )}
              accentColor={COLORS.gold}
            />
          ) : (
            <View style={styles.list}>
              {filtered.map((item, index) => {
                const tone = item.isActive ? TYPE_TONES[item.type] : 'muted';
                return (
                  <FadeInView delay={Math.min(index * 35, 220)} key={item._id}>
                    <OperationalRow
                      icon="ticket-outline"
                      meta={
                        item.isActive
                          ? 'Active'
                          : item.inactiveReason === 'SOLD_OUT'
                            ? 'Inactive · No available spaces'
                            : 'Inactive · Paused by admin'
                      }
                      subtitle={`${item.type.toUpperCase()} · ${item.price.toLocaleString('vi-VN')} VND${item.description ? ` · ${item.description}` : ''}`}
                      onPress={() => setSelected(item)}
                      title={item.name}
                      tone={tone}
                      right={<StatusBadge label={item.type} tone={tone} />}
                    />
                    {item.type !== 'hourly' && (
                      <View style={styles.capacity}>
                        <Text style={styles.capacityText}>
                          Limit {item.stock?.saleLimit ?? item.saleLimit ?? 'Unlimited'} · In use{' '}
                          {item.stock?.allocatedQuantity ?? '—'}
                        </Text>
                        <Text style={styles.capacityText}>
                          {translateUi('Payment holds')} {item.stock?.heldQuantity ?? '—'} ·
                          Available{' '}
                          {item.stock?.remainingQuantity ??
                            (item.saleLimit == null ? 'Unlimited' : '—')}
                        </Text>
                      </View>
                    )}
                  </FadeInView>
                );
              })}
            </View>
          )}
        </ScrollView>
      )}
      <AppSheet
        visible={Boolean(selected)}
        title={selected?.name || translateUi('Package details')}
        subtitle={translateUi('View-only access')}
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <>
            <Text style={styles.detailPrice}>{selected.price.toLocaleString('vi-VN')} VND</Text>
            <StatusBadge
              label={translateUi(selected.isActive ? 'Active' : 'Inactive')}
              tone={selected.isActive ? 'success' : 'muted'}
            />
            <Text style={styles.detailBody}>
              {selected.description || translateUi('No description provided.')}
            </Text>
            {[
              [
                'Package type',
                translateUi(selected.type.charAt(0).toUpperCase() + selected.type.slice(1)),
              ],
              [
                'Duration',
                selected.durationMinutes
                  ? translateUi('{count} minutes', { count: selected.durationMinutes })
                  : selected.durationDays
                    ? `${selected.durationDays} ${translateUi('days')}`
                    : translateUi(({ weekly: '1 week', monthly: '1 month', yearly: '1 year', daily: '1 day', hourly: '1 hour', custom: 'Not available' })[selected.type]),
              ],
              [
                'Renewal',
                selected.isRenewable == null ? undefined : translateUi(selected.isRenewable ? 'Renewable' : 'Not renewable'),
              ],
              ['Renewal window', selected.isRenewable && selected.renewalWindowDays ? translateUi('{count} days before expiry', { count: selected.renewalWindowDays }) : undefined],
              ['Maximum spaces', selected.maxSlots],
              [
                'Sale limit',
                selected.stock?.saleLimit ?? selected.saleLimit ?? translateUi('Unlimited'),
              ],
              ['In use', selected.stock?.allocatedQuantity],
              ['Payment holds', selected.stock?.heldQuantity],
              [
                'Available',
                selected.stock?.remainingQuantity ??
                  (selected.saleLimit == null ? translateUi('Unlimited') : undefined),
              ],
            ].map(([label, value]) => (
              <View key={label} style={styles.detailRow}>
                <Text style={styles.capacityText}>{translateUi(String(label))}</Text>
                <Text style={styles.detailValue}>{displayValue(value)}</Text>
              </View>
            ))}
            {selected.displayBenefits?.length ? <View style={styles.detailRow}>
              <Text style={styles.detailValue}>{translateUi('Benefits')}</Text>
              {selected.displayBenefits.map((benefit, index) => <Text key={index} style={styles.detailBody}>• {benefit}</Text>)}
            </View> : null}
            {selected.serviceBenefits?.length ? <View style={styles.detailRow}>
              <Text style={styles.detailValue}>{translateUi('Included services')}</Text>
              {selected.serviceBenefits.map((benefit, index) => <Text key={`${benefit.serviceId}-${index}`} style={styles.detailBody}>{benefit.serviceName} · {translateUi('{count} uses per space', { count: benefit.quantityPerSlot })}</Text>)}
            </View> : null}
            {!selected.isActive && (
              <Text style={styles.detailBody}>
                {translateUi(
                  selected.inactiveReason === 'SOLD_OUT'
                    ? 'Inactive · No available spaces'
                    : 'Inactive · Paused by admin',
                )}
              </Text>
            )}
          </>
        ) : null}
      </AppSheet>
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
  searchInput: {
    color: COLORS.textPrimary,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 16,
    minHeight: 50,
    fontSize: 16,
  },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  detailPrice: { color: COLORS.gold, fontSize: 28, fontWeight: '700' },
  detailBody: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 22 },
  detailRow: { paddingVertical: 12, borderBottomWidth: 1, borderColor: COLORS.border, gap: 5 },
  detailValue: { color: COLORS.textPrimary, fontSize: 16, lineHeight: 24 },
  safe: { backgroundColor: COLORS.background, flex: 1 },
  scroll: { gap: SPACING.lg, padding: SPACING.lg, paddingBottom: 112 },
  list: { borderTopColor: COLORS.border, borderTopWidth: StyleSheet.hairlineWidth },
  skeleton: { gap: SPACING.md, padding: SPACING.lg },
  skeletonRow: { gap: SPACING.sm, minHeight: 68 },
  capacity: { paddingHorizontal: SPACING.md, paddingBottom: SPACING.md, gap: 4 },
  capacityText: { color: COLORS.textSecondary, fontSize: 12 },
});
