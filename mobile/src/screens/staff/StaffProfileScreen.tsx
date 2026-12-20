import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useState } from 'react';
import type React from 'react';
import { RefreshControl, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useStaffIdentity } from '@/hooks/useStaffIdentity';
import { StaffAvatar } from '@/components/staff/dashboard/StaffAvatar';
import { DashboardEntry as FadeInView, DashboardPressable } from '@/components/staff/dashboard';
import {
  ConfirmationPanel,
  SectionTitle,
  SkeletonBlock,
  StaffHeader,
  StatusBadge,
} from '@/components/staff';
import { COLORS, FONT_SIZES, SPACING } from '@/constants/theme';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/contexts/LanguageContext';
import { LanguageToggle } from '@/components/common/LanguageToggle';
import type { StaffProfileStackParamList, StaffTabParamList } from '@/navigation/StaffNavigator';

type Props = NativeStackScreenProps<StaffProfileStackParamList, 'StaffProfileHome'>;

function OperationalRow({ icon, title, meta, tone = 'brand', onPress }: {
  icon: React.ComponentProps<typeof Ionicons>['name']; title: string; meta?: string;
  tone?: 'brand' | 'muted' | 'danger'; onPress: () => void;
}) {
  const color = tone === 'danger' ? COLORS.error : tone === 'muted' ? COLORS.textMuted : '#E8D5A8';
  return (
    <DashboardPressable onPress={onPress} accessibilityLabel={title}>
      <View style={styles.menuRow}>
        <Ionicons name={icon} size={21} color={color} />
        <Text style={styles.menuTitle}>{title}</Text>
        {meta ? <Text style={[styles.menuMeta, { color }]}>{meta}</Text> : null}
        <Ionicons name="chevron-forward" size={16} color={COLORS.textMuted} />
      </View>
    </DashboardPressable>
  );
}

export default function StaffProfileScreen({ navigation }: Props) {
  const { t: translateUi } = useLanguage();
  const { logout } = useAuth();
  const { t } = useLanguage();
  const { displayName, avatar, email, loading, loadProfile } = useStaffIdentity();
  const [refreshing, setRefreshing] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadProfile();
    setRefreshing(false);
  };

  const goToTab = (screen: keyof StaffTabParamList) => navigation.getParent()?.navigate(screen);

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <StaffHeader
        title={t('profile')}
        right={<View style={styles.headerActions}><LanguageToggle inline /><StatusBadge label={translateUi("Ops")} /></View>}
      />

      <ScrollView
        style={styles.contentViewport}
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={COLORS.gold} colors={[COLORS.gold]} />}
        showsVerticalScrollIndicator={false}
      >
        <FadeInView>
          <View style={styles.identity}>
            <StaffAvatar name={displayName} uri={avatar} size={56} />
            <View style={styles.identityCopy}>
              {loading ? (
                <>
                  <SkeletonBlock height={24} width="70%" />
                  <SkeletonBlock height={14} width="55%" />
                </>
              ) : (
                <>
                  <Text style={styles.name}>{displayName}</Text>
                  <Text style={styles.email}>{email || translateUi("No email available")}</Text>
                </>
              )}
              <View style={styles.roleLine}>
                <Ionicons name="shield-checkmark-outline" size={14} color={COLORS.success} />
                <Text style={styles.roleText}>{t('operationsStaff')}</Text>
              </View>
            </View>
          </View>
        </FadeInView>

        <FadeInView delay={70} style={styles.block}>
          <SectionTitle title={t('workShortcuts')} />
          <View style={styles.list}>
            <OperationalRow icon="qr-code-outline" meta={t('fast')} title={t('bookingScanner')} onPress={() => navigation.getParent()?.navigate('Manage', { screen: 'BookingScanner' })} />
            <OperationalRow icon="map-outline" title={t('liveParkingGrid')} onPress={() => goToTab('LiveGrid')} />
            <OperationalRow icon="car-sport-outline" title={t('parkingSessions')} onPress={() => goToTab('Sessions')} />
            <OperationalRow icon="notifications-outline" title={t('operationalNotices')} onPress={() => navigation.getParent()?.navigate('Manage', { screen: 'StaffNotifications' })} />
          </View>
        </FadeInView>

        <FadeInView delay={120} style={styles.block}>
          <SectionTitle title={t('account')} />
          <View style={styles.list}>
            <OperationalRow icon="person-outline" title={t('editProfile')} onPress={() => navigation.navigate('EditProfile')} />
            <OperationalRow icon="lock-closed-outline" title={t('changePassword')} tone="muted" onPress={() => navigation.navigate('ChangePassword')} />
            <OperationalRow icon="log-out-outline" meta={t('secure')} title={t('signOut')} tone="danger" onPress={() => setLogoutOpen(true)} />
          </View>
        </FadeInView>
      </ScrollView>

      <ConfirmationPanel
        confirmLabel={t('signOut')}
        message={t('signOutMessage')}
        title={t('signOutQuestion')}
        tone="danger"
        visible={logoutOpen}
        onCancel={() => setLogoutOpen(false)}
        onConfirm={() => {
          setLogoutOpen(false);
          logout();
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: COLORS.background, flex: 1 },
  headerActions: { alignItems: 'center', flexDirection: 'row', gap: SPACING.sm },
  // Keep AI clearance inside the content so the viewport remains full-height.
  contentViewport: { flex: 1 },
  scroll: { gap: SPACING.md, paddingHorizontal: SPACING.lg, paddingTop: SPACING.sm, paddingBottom: SPACING.lg + 124 },
  identity: {
    alignItems: 'center',
    borderBottomColor: COLORS.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: SPACING.md,
    paddingBottom: SPACING.md,
  },
  identityCopy: { flex: 1, gap: 5, minWidth: 0 },
  name: { color: COLORS.textPrimary, fontSize: FONT_SIZES.xl, lineHeight: 28, fontWeight: '700' },
  email: { color: COLORS.textMuted, fontSize: FONT_SIZES.sm },
  roleLine: { alignItems: 'center', flexDirection: 'row', gap: 5, marginTop: 2 },
  roleText: { color: COLORS.success, fontSize: FONT_SIZES.xs, flexShrink: 1 },
  block: { gap: SPACING.sm },
  list: { borderTopColor: COLORS.border, borderTopWidth: StyleSheet.hairlineWidth },
  menuRow: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 54, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.border },
  menuTitle: { color: COLORS.textPrimary, flex: 1, fontSize: FONT_SIZES.sm, fontWeight: '600', lineHeight: 20 },
  menuMeta: { fontSize: FONT_SIZES.xs, maxWidth: '25%' },
});
