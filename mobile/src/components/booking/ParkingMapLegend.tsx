import { StyleSheet, Text, View } from 'react-native';
import { COLORS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';

export const PARKING_MAP_COLORS = {
  available: '#7EE8A2',
  occupied: '#FF6B6B',
  booked: COLORS.staffBlue,
  reserved: '#FFD700',
  held: '#FFA500',
  maintenance: '#A0A0A0',
};

export function ParkingMapLegend() {
  const { t } = useLanguage();
  const items = [
    ['available', 'Available'], ['occupied', 'Occupied'],
    ['reserved', 'VIP'], ['held', 'Reserved'], ['maintenance', 'Maintenance'],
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
  dot: { width: 7, height: 7, borderRadius: 4 },
  text: { color: COLORS.textMuted, fontSize: 12, lineHeight: 18 },
});
