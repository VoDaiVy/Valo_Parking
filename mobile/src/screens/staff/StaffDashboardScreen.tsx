import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { RefreshControl, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ErrorState } from '@/components/common';
import { GateControlPanel } from '@/components/staff/dashboard/GateControlPanel';
import {
  DashboardEntry,
  EmptyRecentActivity,
  StaffAlertRow,
  StaffCommandHeader,
  StaffDashboardSkeleton,
  StaffLiveStatus,
  StaffMetricsStrip,
  StaffPrimaryActions,
  StaffRecentActivityRow,
} from '@/components/staff/dashboard';
import { COLORS, FONT_SIZES, SPACING } from '@/constants/theme';
import { useStaffIdentity } from '@/hooks/useStaffIdentity';
import { useLanguage } from '@/contexts/LanguageContext';
import type { StaffTabParamList } from '@/navigation/StaffNavigator';
import { useStaffDashboard } from '@/hooks/useStaffDashboard';

type Props = BottomTabScreenProps<StaffTabParamList, 'Dashboard'>;
type CapacityTone = 'danger' | 'warning' | 'success';

export default function StaffDashboardScreen({ navigation }: Props) {
  const { t: translateUi } = useLanguage();
  const { displayName, avatar } = useStaffIdentity();
  const { t, language } = useLanguage();
  const insets = useSafeAreaInsets();
  const { data: snapshot, loading, error, refresh: load } = useStaffDashboard();
  const metrics = snapshot?.metrics || {
    vehicles: 0,
    active: 0,
    occupancy: 0,
    available: 0,
    capacity: 0,
    maintenance: 0,
    reserved: 0,
    blocked: 0,
    avgMinutes: 0,
    completedToday: 0,
  };
  const recentBookings = snapshot?.recentBookings || [];

  const capacityTone: CapacityTone =
    metrics.occupancy >= 92 ? 'danger' : metrics.occupancy >= 82 ? 'warning' : 'success';
  const capacityLabel =
    metrics.occupancy >= 92
      ? t('parkingAlmostFull')
      : metrics.occupancy >= 82
        ? t('capacityTightening')
        : t('capacityStable');
  const dateLabel = new Date(snapshot?.generatedAt || Date.now()).toLocaleDateString(
    language === 'vi' ? 'vi-VN' : 'en-GB',
    { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'long', day: 'numeric', month: 'short' },
  );
  const bottomPadding = Math.max(insets.bottom + SPACING.md, SPACING.lg) + 124;

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        style={styles.contentViewport}
        contentContainerStyle={{ paddingBottom: bottomPadding }}
        refreshControl={
          <RefreshControl
            refreshing={loading && Boolean(snapshot)}
            tintColor={COLORS.gold}
            onRefresh={() => void load()}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        <StaffCommandHeader
          dataStatus={loading ? 'loading' : error ? 'error' : 'ready'}
          dateLabel={dateLabel}
          displayName={displayName}
          avatar={avatar}
          onAvatarPress={() => navigation.navigate('StaffProfile', { screen: 'StaffProfileHome' })}
        />
        <View style={styles.scroll}>
          {!!error && snapshot && (
            <View>
              <Text accessibilityRole="alert" style={{ color: COLORS.warning }}>
                {translateUi('Showing last known data. Refresh before taking action.')}
              </Text>
              <ErrorState message={translateUi(error)} onRetry={load} />
            </View>
          )}
          {loading && !snapshot ? (
            <StaffDashboardSkeleton />
          ) : error && !snapshot ? (
            <ErrorState message={translateUi(error)} onRetry={load} />
          ) : (
            <>
              <DashboardEntry delay={120}>
                <StaffMetricsStrip
                  active={metrics.active}
                  capacity={`${metrics.occupancy}%`}
                  capacityTone={capacityTone}
                  vehicles={metrics.vehicles}
                />
              </DashboardEntry>

              <DashboardEntry delay={160}>
                <GateControlPanel />
              </DashboardEntry>

              <StaffPrimaryActions
                onLiveParking={() => navigation.navigate('LiveGrid')}
                onScanQr={() => navigation.navigate('Manage', { screen: 'BookingScanner' })}
                onSessions={() => navigation.navigate('Sessions')}
              />

              <StaffLiveStatus
                available={metrics.available}
                capacity={metrics.capacity}
                capacityLabel={capacityLabel}
                maintenance={metrics.maintenance}
                reserved={metrics.reserved}
                tone={capacityTone}
              />

              {metrics.blocked > 0 ? (
                <StaffAlertRow
                  count={metrics.blocked}
                  onPress={() => navigation.navigate('Manage', { screen: 'Bookings' })}
                />
              ) : null}

              <DashboardEntry delay={metrics.blocked > 0 ? 650 : 520} style={styles.activityBlock}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>{t('recentActivity')}</Text>
                  <Text numberOfLines={1} style={styles.sectionMeta}>
                    {metrics.completedToday
                      ? `${metrics.avgMinutes} ${t('minAverage')}`
                      : t('noCompletedSessions')}
                  </Text>
                </View>
                <View style={styles.activityList}>
                  {recentBookings.length ? (
                    recentBookings.map((booking) => (
                      <StaffRecentActivityRow
                        key={booking._id}
                        meta={booking.status}
                        subtitle={`${booking.parkingSlot || 'No space'} / ${booking.userId?.fullName || booking.userId?.email || 'Customer'}`}
                        title={booking.licensePlate}
                        tone={booking.status?.toUpperCase() === 'CANCELLED' ? 'danger' : 'brand'}
                        onPress={() => navigation.navigate('Manage', { screen: 'Bookings' })}
                      />
                    ))
                  ) : (
                    <EmptyRecentActivity />
                  )}
                </View>
              </DashboardEntry>
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  activityBlock: { gap: SPACING.sm },
  activityList: { borderTopColor: COLORS.border, borderTopWidth: StyleSheet.hairlineWidth },
  safe: { backgroundColor: COLORS.background, flex: 1 },
  // Keep the viewport full-height; AI clearance belongs to the scrollable content.
  contentViewport: { flex: 1 },
  scroll: { gap: SPACING.lg, paddingHorizontal: SPACING.lg, paddingTop: SPACING.sm },
  sectionHeader: {
    flexWrap: 'wrap',
    gap: SPACING.sm,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 26,
  },
  sectionMeta: {
    color: COLORS.textMuted,
    flexShrink: 1,
    fontSize: FONT_SIZES.xs,
    fontWeight: '800',
    textAlign: 'right',
  },
  sectionTitle: { color: COLORS.textPrimary, fontSize: FONT_SIZES.lg, fontWeight: '700' },
});
