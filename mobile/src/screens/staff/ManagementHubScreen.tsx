import { MEMBERSHIP_SERVICES_ENABLED } from '@/constants/featureFlags';
import { Ionicons } from '@expo/vector-icons';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  FadeInView,
  MetricStrip,
  OperationalRow,
  SectionTitle,
  StatusBadge,
} from '@/components/staff';
import { COLORS, FONT_SIZES, SPACING } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
import type { StaffManagementStackParamList } from '@/navigation/StaffNavigator';

type Props = NativeStackScreenProps<StaffManagementStackParamList, 'ManagementHome'>;
type IconName = React.ComponentProps<typeof Ionicons>['name'];

function CompactMetric({ icon, label, value, color }: {
  icon: IconName; label: string; value: string | number; color: string;
}) {
  return (
    <View style={styles.metric}>
      <View style={styles.metricLabelRow}>
        <Ionicons name={icon} size={14} color={color} />
        <Text style={styles.metricLabel}>{label}</Text>
      </View>
      <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.metricValue, { color }]}>{value}</Text>
    </View>
  );
}

const TOOLS: Array<{
  screen: Exclude<keyof StaffManagementStackParamList, 'ManagementHome'>;
  icon: IconName;
  titleKey: string;
  descriptionKey: string;
  metaKey: string;
  tone?: 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'muted';
}> = [
  { screen: 'BookingScanner', icon: 'qr-code-outline', titleKey: 'staffScanner', descriptionKey: 'staffScannerDesc', metaKey: 'critical', tone: 'success' },
  { screen: 'Bookings', icon: 'calendar-outline', titleKey: 'staffBookings', descriptionKey: 'staffBookingsDesc', metaKey: 'operations', tone: 'brand' },
  { screen: 'TicketPackages', icon: 'ticket-outline', titleKey: 'Ticket packages', descriptionKey: 'Review package duration, vehicle eligibility and parking services.', metaKey: 'Catalog', tone: 'info' },
  { screen: 'Subscriptions', icon: 'ribbon-outline', titleKey: 'Membership subscriptions', descriptionKey: 'Review purchased memberships and payment status.', metaKey: 'Support', tone: 'info' },
  { screen: 'MembershipServices', icon: 'construct-outline', titleKey: 'Membership services', descriptionKey: 'Approve service requests and manage work for parked vehicles.', metaKey: 'operations', tone: 'success' },
  { screen: 'ServiceRequests', icon: 'hammer-outline', titleKey: 'Service requests', descriptionKey: 'Review and complete customer add-on services.', metaKey: 'operations', tone: 'success' },
  { screen: 'Customers', icon: 'people-outline', titleKey: 'staffCustomers', descriptionKey: 'staffCustomersDesc', metaKey: 'support', tone: 'info' },
  { screen: 'ParkingOperations', icon: 'construct-outline', titleKey: 'staffParkingOps', descriptionKey: 'staffParkingOpsDesc', metaKey: 'parking', tone: 'warning' },
  { screen: 'StaffNotifications', icon: 'megaphone-outline', titleKey: 'Customer notices', descriptionKey: 'Compose notifications and review delivery history', metaKey: 'notifications', tone: 'brand' },
  { screen: 'Inbox', icon: 'mail-unread-outline', titleKey: 'staffInbox', descriptionKey: 'staffInboxDesc', metaKey: 'inbox', tone: 'info' },
  { screen: 'Communication', icon: 'chatbubbles-outline', titleKey: 'staffCommunication', descriptionKey: 'staffCommunicationDesc', metaKey: 'internal', tone: 'info' },
  { screen: 'StaffAssistant', icon: 'sparkles-outline', titleKey: 'AI assistant', descriptionKey: 'Look up vehicles, reservations and available spaces, or prepare an action for review.', metaKey: 'support', tone: 'brand' },
];

export function ManagementHubScreen({ navigation }: Props) {
  const tabBarHeight = useBottomTabBarHeight();
  const tools = TOOLS.filter((tool) => MEMBERSHIP_SERVICES_ENABLED || tool.screen !== 'MembershipServices');
  const { t } = useLanguage();

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.eyebrow}>{t('manage')}</Text>
        <View style={styles.headerLine}>
          <Text style={styles.headerTitle}>{t('operationsTools')}</Text>
          <StatusBadge label={t('staff')} tone="success" />
        </View>
        <Text style={styles.subtitle}>{t('staffWorkflows')}</Text>
      </View>

      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: tabBarHeight + SPACING.lg }]} showsVerticalScrollIndicator={false}>
        <FadeInView>
          <MetricStrip>
            <CompactMetric icon="shield-checkmark-outline" label={t('access')} color={COLORS.success} value={t('live')} />
            <CompactMetric icon="albums-outline" label={t('modules')} color={COLORS.goldLight} value={tools.length} />
            <CompactMetric icon="flash-outline" label={t('mode')} color={COLORS.warning} value={t('ops')} />
          </MetricStrip>
        </FadeInView>

        <FadeInView delay={70} style={styles.toolBlock}>
          <SectionTitle title={t('tools')} />
          <View style={styles.list}>
            {tools.map((tool) => (
              <OperationalRow
                key={tool.screen}
                icon={tool.icon}
                meta={t(tool.metaKey)}
                subtitle={t(tool.descriptionKey)}
                title={t(tool.titleKey)}
                tone={tool.tone}
                onPress={() => navigation.navigate(tool.screen)}
              />
            ))}
          </View>
        </FadeInView>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: COLORS.background, flex: 1 },
  header: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.sm, paddingBottom: SPACING.md, gap: SPACING.xs },
  eyebrow: { color: COLORS.goldLight, fontSize: FONT_SIZES.xs, fontWeight: '700' },
  headerLine: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  headerTitle: { color: COLORS.textPrimary, fontSize: FONT_SIZES.xxl, lineHeight: 30, fontWeight: '700', flexGrow: 1, flexShrink: 1, minWidth: 150 },
  subtitle: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, lineHeight: 16 },
  metric: { flex: 1, minWidth: 0, gap: SPACING.xs, paddingHorizontal: SPACING.sm, paddingVertical: SPACING.sm },
  metricLabelRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs },
  metricLabel: { flexShrink: 1, color: COLORS.textMuted, fontSize: 10, lineHeight: 14, fontWeight: '600' },
  metricValue: { fontSize: FONT_SIZES.xl, fontWeight: '700' },
  scroll: { gap: SPACING.sm, padding: SPACING.lg, paddingTop: SPACING.xs },
  toolBlock: { gap: SPACING.sm },
  list: { borderTopColor: COLORS.border, borderTopWidth: StyleSheet.hairlineWidth },
});
