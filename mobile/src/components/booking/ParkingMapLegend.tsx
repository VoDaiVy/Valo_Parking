import { StyleSheet, Text, View } from 'react-native';
import { COLORS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';

export const PARKING_MAP_COLORS = {
  available: '#ffffff',
  occupied: '#fecdd3',
  booked: '#06b6d4',
  reserved: '#fef08a',
  held: '#ffedd5',
  maintenance: '#fee2e2',
};

export function ParkingMapLegend() {
  const { t } = useLanguage();
  const items = [
    ['available', 'Available'], ['occupied', 'Occupied'], ['booked', 'Selected'],
    ['reserved', 'VIP'], ['held', 'Hold/Booked'], ['maintenance', 'Maintenance'],
  ] as const;
  return <View style={styles.legend}>{items.map(([status, label]) => (
    <View key={status} style={styles.item}>
      <View style={[styles.dot, { backgroundColor: PARKING_MAP_COLORS[status] }]} />
      <Text style={styles.text}>{t(label)}</Text>
    </View>
  ))}</View>;
}
const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingVertical: 12 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 2 },
  text: { color: COLORS.textMuted, fontSize: 12, lineHeight: 18 },
});
