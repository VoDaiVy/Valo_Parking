import { PackageParkingBreakdown } from '@/components/staff/PackageParkingBreakdown';
import { PackageText as Text } from '@/components/profile/PackageText';
import { useLanguage } from '@/contexts/LanguageContext';
import { Ionicons } from '@expo/vector-icons';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { format } from 'date-fns';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { StatusBadge } from '@/components/staff';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import { formatCurrency } from '@/utils/formatters';
import type { StaffSessionStackParamList } from './SessionListScreen';
import { SessionActionsPanel } from '@/components/staff/SessionActionsPanel';
import { staffService } from '@/services/api/staff';

type Props = NativeStackScreenProps<StaffSessionStackParamList, 'SessionDetail'>;
type IconName = React.ComponentProps<typeof Ionicons>['name'];

function FadeInView({
  children,
  style,
  delay = 0,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  delay?: number;
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(opacity, {
      toValue: 1,
      duration: 200,
      delay,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [delay, opacity]);
  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>;
}

const SOURCE_LABELS: Record<string, string> = {
  kiosk: 'Self-service kiosk',
  app_booking: 'App booking',
  booking: 'Booked',
  staff_manual: 'Staff manual',
  walk_in: 'Walk-in',
};

const VEHICLE_TYPE_LABELS: Record<string, string> = {
  car: 'Car',
  electric_car: 'Electric car',
  motorcycle: 'Motorcycle',
};

function durationLabel(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function DetailLine({
  icon,
  label,
  value,
  valueColor,
}: {
  icon: IconName;
  label: string;
  value: string;
  valueColor?: string;
}) {
  const { t: translateUi } = useLanguage();
  return (
    <View style={styles.detailLine}>
      <View style={styles.lineIcon}>
        <Ionicons name={icon} size={16} color={COLORS.textMuted} />
      </View>
      <View style={styles.lineCopy}>
        <Text style={styles.lineLabel}>{translateUi(label)}</Text>
      </View>
      <Text style={[styles.lineValue, valueColor ? { color: valueColor } : null]}>{value}</Text>
    </View>
  );
}

function EvidenceRow({
  imageUrl,
  label,
  meta,
  onPreview,
  tone,
}: {
  imageUrl?: string;
  label: string;
  meta: string;
  onPreview: (url: string) => void;
  tone: string;
}) {
  const { t: translateUi } = useLanguage();
  const [loading, setLoading] = useState(Boolean(imageUrl));
  const [failed, setFailed] = useState(false);
  const hasImage = Boolean(imageUrl && !failed);

  return (
    <View style={styles.evidenceRow}>
      <View style={styles.evidenceHeading}>
        <Ionicons name="camera-outline" size={18} color={tone} />
        <Text style={styles.evidenceTitle}>{translateUi(label)}</Text>
      </View>
      {hasImage ? (
        <TouchableOpacity
          accessibilityLabel={`Open ${label.toLowerCase()} image`}
          accessibilityRole="imagebutton"
          activeOpacity={0.86}
          onPress={() => imageUrl && onPreview(imageUrl)}
          style={styles.thumb}
        >
          <Image
            onError={() => {
              setFailed(true);
              setLoading(false);
            }}
            onLoadEnd={() => setLoading(false)}
            onLoadStart={() => setLoading(true)}
            source={{ uri: imageUrl as string }}
            style={styles.thumbImage}
          />
          {loading ? (
            <ActivityIndicator color={tone} size="small" style={StyleSheet.absoluteFill} />
          ) : null}
        </TouchableOpacity>
      ) : (
        <View style={styles.emptyThumb}>
          <Ionicons
            name={failed ? 'cloud-offline-outline' : 'camera-outline'}
            size={20}
            color={COLORS.textMuted}
          />
          <Text style={styles.emptyThumbText}>
            {failed ? 'Image failed' : `No ${label.toLowerCase()} image`}
          </Text>
        </View>
      )}
      <Text style={styles.evidenceMeta}>{meta}</Text>
    </View>
  );
}

export const SessionDetailScreen = ({ navigation, route }: Props) => {
  const { t: translateUi } = useLanguage();
  const [session, setSession] = useState(route.params.session);
  const [detailLoading, setDetailLoading] = useState(true);
  const [detailError, setDetailError] = useState('');
  const [detailRetry, setDetailRetry] = useState(0);
  const sessionId = route.params.session._id;
  useEffect(() => {
    let active = true;
    setDetailLoading(true);
    setDetailError('');
    void staffService
      .getSession(sessionId)
      .then((response) => {
        if (!response.success || !response.data)
          throw new Error(response.message || 'Unable to load parking session details.');
        if (active) setSession(response.data);
      })
      .catch((cause) => {
        if (active)
          setDetailError(
            cause instanceof Error ? cause.message : 'Unable to load parking session details.',
          );
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionId, detailRetry]);
  const tabBarHeight = useBottomTabBarHeight();
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  const checkIn = new Date(session.checkInTime);
  const checkOut = session.checkOutTime ? new Date(session.checkOutTime) : null;
  const elapsedMins = checkOut
    ? Math.floor((checkOut.getTime() - checkIn.getTime()) / 60000)
    : Math.floor((Date.now() - checkIn.getTime()) / 60000);
  const isActive = session.status === 'active';
  const paymentStatus = session.paymentStatus ?? 'unpaid';

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={translateUi('Go back')}
          onPress={() => navigation.goBack()}
          style={styles.backButton}
        >
          <Ionicons name="arrow-back" size={22} color={COLORS.textSecondary} />
        </Pressable>
        <Text style={styles.headerTitle}>{translateUi('Session details')}</Text>
        <StatusBadge
          label={isActive ? translateUi('Active') : translateUi('Done')}
          tone={isActive ? 'info' : 'success'}
        />
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: tabBarHeight + SPACING.lg }]}
        showsVerticalScrollIndicator={false}
      >
        <FadeInView>
          <View style={styles.summary}>
            <View style={styles.summaryTop}>
              <Ionicons name="car-sport-outline" size={28} color={COLORS.goldLight} />
              <Text style={styles.plate}>{session.licensePlate}</Text>
            </View>
            <View style={styles.spaceRow}>
              <Ionicons name="location-outline" size={15} color={COLORS.textMuted} />
              <Text style={styles.spaceText}>
                {session.parkingSlot ?? 'Space not assigned'} ·{' '}
                {translateUi(SOURCE_LABELS[session.source ?? ''] ?? session.source ?? 'Unknown')}
              </Text>
            </View>
            <View style={styles.timelineRow}>
              <View style={styles.timeCell}>
                <Text style={styles.timeLabel}>{translateUi('Check-in')}</Text>
                <Text style={styles.timeValue}>{format(checkIn, 'HH:mm')}</Text>
                <Text style={styles.timeMeta}>{format(checkIn, 'dd/MM')}</Text>
              </View>
              <View style={styles.durationCell}>
                <Text style={styles.timeLabel}>{translateUi('Duration')}</Text>
                <Text style={styles.duration}>{durationLabel(elapsedMins)}</Text>
              </View>
              <View style={[styles.timeCell, styles.timeCellRight]}>
                <Text style={styles.timeLabel}>{translateUi('Check-out')}</Text>
                <Text style={[styles.timeValue, !checkOut && styles.mutedValue]}>
                  {checkOut ? format(checkOut, 'HH:mm') : '--:--'}
                </Text>
                <Text style={styles.timeMeta}>
                  {checkOut ? format(checkOut, 'dd/MM') : translateUi('Pending')}
                </Text>
              </View>
            </View>
            <View style={styles.timelineTrack}>
              <View style={[styles.timelineDot, { backgroundColor: COLORS.staffBlue }]} />
              <View style={styles.timelineRule} />
              <View style={[styles.timelineDot, { backgroundColor: COLORS.goldLight }]} />
              <View style={styles.timelineRule} />
              <View
                style={[
                  styles.timelineDot,
                  { backgroundColor: checkOut ? COLORS.success : COLORS.borderLight },
                ]}
              />
            </View>
          </View>
        </FadeInView>

        <FadeInView delay={60} style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>{translateUi('Security records')}</Text>
            <View style={styles.evidenceBadge}>
              <Ionicons name="shield-checkmark-outline" size={13} color={COLORS.staffBlue} />
              <Text style={styles.evidenceBadgeText}>
                {[session.entryImage_url, session.exitImage_url].filter(Boolean).length}
                {translateUi('/2 images')}{' '}
              </Text>
            </View>
          </View>
          {detailLoading ? (
            <ActivityIndicator
              accessibilityLabel={translateUi('Loading session details…')}
              color={COLORS.gold}
            />
          ) : (
            <View style={styles.evidenceColumns}>
              <EvidenceRow
                imageUrl={session.entryImage_url}
                label={translateUi('Entry')}
                meta={session.checkInTime ? format(checkIn, 'HH:mm:ss dd/MM/yyyy') : 'Not recorded'}
                onPreview={setPreviewImage}
                tone={COLORS.staffBlue}
              />
              <EvidenceRow
                imageUrl={session.exitImage_url}
                label={translateUi('Exit')}
                meta={checkOut ? format(checkOut, 'HH:mm:ss dd/MM/yyyy') : 'Not recorded'}
                onPreview={setPreviewImage}
                tone={COLORS.success}
              />
            </View>
          )}
        </FadeInView>

        <FadeInView delay={110} style={styles.section}>
          <Text style={styles.sectionTitle}>{translateUi('Operations')}</Text>
          <View>
            <DetailLine
              icon="car-outline"
              label={translateUi('Vehicle type')}
              value={
                VEHICLE_TYPE_LABELS[session.vehicleType ?? ''] ?? session.vehicleType ?? 'Unknown'
              }
            />
            <View style={styles.divider} />
            <DetailLine
              icon="git-branch-outline"
              label={translateUi('Entry source')}
              value={SOURCE_LABELS[session.source ?? ''] ?? session.source ?? 'Unknown'}
            />
            {session.phone ? (
              <>
                <View style={styles.divider} />
                <DetailLine
                  icon="call-outline"
                  label={translateUi('Phone')}
                  value={session.phone}
                />
              </>
            ) : null}
          </View>
        </FadeInView>

        {session.totalPrice !== undefined ? (
          <FadeInView delay={160} style={styles.section}>
            <Text style={styles.sectionTitle}>{translateUi('Payment')}</Text>
            <View style={styles.totalRow}>
              <View style={styles.paymentStatus}>
                <Ionicons
                  name="wallet-outline"
                  size={18}
                  color={paymentStatus === 'paid' ? COLORS.success : COLORS.textMuted}
                />
                <Text
                  style={[styles.totalLabel, paymentStatus === 'paid' && { color: COLORS.success }]}
                >
                  {paymentStatus}
                </Text>
              </View>
              <View style={styles.totalCopy}>
                <Text style={styles.totalLabel}>{translateUi('Total')}</Text>
                <Text style={styles.totalValue}>{formatCurrency(session.totalPrice ?? 0)}</Text>
              </View>
            </View>
          </FadeInView>
        ) : null}

        <PackageParkingBreakdown
          pricing={session.pricingBreakdown}
          paymentStatus={session.paymentStatus}
        />
        {detailLoading && (
          <ActivityIndicator
            accessibilityLabel={translateUi('Loading session details…')}
            color={COLORS.gold}
          />
        )}
        {!!detailError && (
          <View>
            <Text accessibilityRole="alert" style={{ color: COLORS.warning }}>
              {translateUi(detailError)}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setDetailRetry((value) => value + 1)}
              style={{ paddingVertical: 14 }}
            >
              <Text>{translateUi('Retry')}</Text>
            </Pressable>
          </View>
        )}
        {!detailLoading && !detailError && (
          <SessionActionsPanel session={session} onUpdated={setSession} />
        )}
        <Text style={styles.idRef}>
          {translateUi('ID:')} {session._id}
        </Text>
      </ScrollView>

      <Modal
        animationType="fade"
        onRequestClose={() => setPreviewImage(null)}
        statusBarTranslucent
        transparent
        visible={Boolean(previewImage)}
      >
        <View style={styles.previewModal}>
          <Pressable
            accessibilityLabel={translateUi('Close image preview')}
            accessibilityRole="button"
            onPress={() => setPreviewImage(null)}
            style={StyleSheet.absoluteFill}
          />
          <TouchableOpacity
            accessibilityLabel={translateUi('Close image preview')}
            accessibilityRole="button"
            onPress={() => setPreviewImage(null)}
            style={styles.previewClose}
          >
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          {previewImage ? (
            <Image
              accessibilityLabel={translateUi('Security image preview')}
              resizeMode="contain"
              source={{ uri: previewImage }}
              style={styles.previewImage}
            />
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { backgroundColor: COLORS.background, flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  backButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xl,
    lineHeight: 26,
    fontWeight: '700',
  },
  scroll: { gap: SPACING.md, paddingHorizontal: SPACING.lg, paddingTop: SPACING.sm },
  summary: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: SPACING.sm,
    padding: SPACING.md,
  },
  summaryTop: { alignItems: 'center', flexDirection: 'row', gap: SPACING.sm },
  plate: {
    color: COLORS.textPrimary,
    flex: 1,
    fontSize: FONT_SIZES.xl,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  spaceRow: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  spaceText: { color: COLORS.textSecondary, flex: 1, fontSize: FONT_SIZES.sm, lineHeight: 20 },
  timelineRow: {
    alignItems: 'center',
    flexDirection: 'row',
    paddingTop: SPACING.sm,
    gap: SPACING.sm,
  },
  timeCell: { flex: 1, minWidth: 0, gap: 3 },
  timeCellRight: { alignItems: 'flex-end' },
  timeLabel: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs },
  timeValue: { color: COLORS.textPrimary, fontSize: FONT_SIZES.lg, fontWeight: '700' },
  timeMeta: { color: COLORS.textSecondary, fontSize: FONT_SIZES.xs },
  mutedValue: { color: COLORS.textMuted },
  durationCell: { alignItems: 'center', flex: 1, minWidth: 0, gap: 3 },
  duration: {
    color: COLORS.goldLight,
    fontSize: FONT_SIZES.md,
    fontWeight: '700',
    textAlign: 'center',
  },
  timelineTrack: { flexDirection: 'row', alignItems: 'center', paddingVertical: SPACING.xs },
  timelineDot: { width: 5, height: 5, borderRadius: 3 },
  timelineRule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: COLORS.borderLight },
  section: { gap: SPACING.sm },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  sectionTitle: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.sm,
    fontWeight: '700',
  },
  evidenceBadge: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  evidenceBadgeText: { color: COLORS.staffBlue, fontSize: FONT_SIZES.xs, fontWeight: '800' },
  evidenceColumns: { flexDirection: 'row', alignItems: 'stretch', gap: SPACING.sm },
  evidenceRow: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  evidenceHeading: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  evidenceTitle: {
    flexShrink: 1,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.sm,
    fontWeight: '600',
  },
  evidenceMeta: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, lineHeight: 18 },
  thumb: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.borderLight,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    aspectRatio: 1.4,
    overflow: 'hidden',
    width: '100%',
  },
  thumbImage: { height: '100%', width: '100%' },
  emptyThumb: {
    alignItems: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 4,
    aspectRatio: 1.4,
    justifyContent: 'center',
    paddingHorizontal: SPACING.xs,
    width: '100%',
  },
  emptyThumbText: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.xs,
    fontWeight: '700',
    textAlign: 'center',
  },
  detailLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: SPACING.sm,
    minHeight: 48,
    paddingVertical: SPACING.sm,
  },
  lineIcon: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 20,
  },
  lineCopy: { flex: 1, minWidth: 0 },
  lineLabel: { color: COLORS.textMuted, fontSize: FONT_SIZES.sm, lineHeight: 20 },
  lineValue: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.sm,
    fontWeight: '600',
    textAlign: 'right',
    lineHeight: 20,
  },
  divider: { backgroundColor: COLORS.border, height: StyleSheet.hairlineWidth },
  totalRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
    gap: SPACING.sm,
    paddingVertical: SPACING.sm,
    borderTopColor: COLORS.border,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  paymentStatus: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  totalCopy: { flex: 1, alignItems: 'flex-end', gap: 3 },
  totalLabel: { flexShrink: 1, color: COLORS.textMuted, fontSize: FONT_SIZES.xs },
  totalValue: {
    color: COLORS.goldLight,
    fontSize: FONT_SIZES.lg,
    lineHeight: 24,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
    textAlign: 'right',
  },
  idRef: { color: COLORS.textMuted, fontSize: 11 },
  previewModal: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.94)',
    flex: 1,
    justifyContent: 'center',
  },
  previewClose: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: RADIUS.round,
    height: 48,
    justifyContent: 'center',
    position: 'absolute',
    right: SPACING.lg,
    top: 52,
    width: 48,
    zIndex: 2,
  },
  previewImage: { height: '82%', width: '100%' },
});
