import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLanguage } from '@/contexts/LanguageContext';
import { COLORS, RADIUS, SPACING } from '@/constants/theme';
import type { BookingServiceItem } from '@/types/booking.types';
import { getBookingServiceProgress } from '@/utils/bookingServiceProgress';

export function BookingServiceProgress({ services }: { services: BookingServiceItem[] }) {
  const { t } = useLanguage();
  const [now, setNow] = useState(Date.now);
  const working = services.some((service) => service.status === 'in_progress');
  useEffect(() => {
    if (!working) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [working]);

  return <View style={styles.list}>
    {services.map((service, index) => {
      const progress = getBookingServiceProgress(service, now);
      const color = progress.stage < 0 ? COLORS.error : progress.stage > 1 ? COLORS.success : COLORS.gold;
      const label = progress.stage < 0 ? 'Cancelled' : progress.stage === 3 ? 'Completed' : progress.stage === 2 ? 'In service' : 'Waiting';
      return <View key={service._id || `${service.serviceId || service.name}-${index}`} style={styles.card}>
        <View style={styles.header}>
          <Text style={styles.name}>{service.name}</Text>
          <Text style={[styles.status, { color }]}>{t(label)}</Text>
        </View>
        <View style={styles.steps}>
          {['Requested', 'In service', 'Completed'].map((step, stepIndex) => <View key={step} style={styles.step}>
            <View style={[styles.bar, progress.stage >= stepIndex + 1 && { backgroundColor: color }]} />
            <Text style={[styles.stepText, progress.stage === stepIndex + 1 && { color }]}>{t(step)}</Text>
          </View>)}
        </View>
        <View style={styles.header}>
          <Text style={[styles.hint, { color }]}>{progress.stage < 0 ? t('Cancelled') : `${progress.percent}%`}</Text>
          <Text style={styles.hint}>
            {progress.stage === 1 ? t('Waiting for staff to start') : progress.stage === 2 && progress.eta
              ? `${t('Estimated completion')}: ${new Date(progress.eta).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
              : progress.stage === 3 && service.completedAt && Number.isFinite(Date.parse(service.completedAt))
                ? `${t('Completed')}: ${new Date(service.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
          </Text>
        </View>
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  list: { gap: SPACING.sm, paddingBottom: SPACING.md },
  card: { padding: SPACING.md, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.md, backgroundColor: COLORS.surface, gap: SPACING.sm },
  header: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: SPACING.xs },
  name: { color: COLORS.textPrimary, fontSize: 13, fontWeight: '600', flex: 1, minWidth: 100 },
  status: { fontSize: 11, fontWeight: '600', flexShrink: 1 },
  steps: { flexDirection: 'row', gap: SPACING.xs },
  step: { flex: 1, gap: 5 },
  bar: { height: 4, backgroundColor: COLORS.border, borderRadius: RADIUS.round },
  stepText: { fontSize: 10, color: COLORS.textMuted },
  hint: { fontSize: 10, color: COLORS.textMuted, flexShrink: 1 },
});
