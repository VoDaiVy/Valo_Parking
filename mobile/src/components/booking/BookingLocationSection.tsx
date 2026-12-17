import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLanguage } from '@/contexts/LanguageContext';
import { COLORS, SPACING } from '@/constants/theme';
import { parkingFloorService } from '@/services/ParkingFloorService';
import type { ParkingFloor } from '@/types/booking.types';
import { ParkingMap2D } from './ParkingMap2D';
import { AppSheet } from '@/components/common/AppSheet';

function BookingLocationMap({ floorId, slotCode }: { floorId: string; slotCode: string }) {
  const { t } = useLanguage();
  const [floor, setFloor] = useState<ParkingFloor | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    void parkingFloorService.getFloorById(floorId)
      .then((data) => {
        if (!data || !(data.layoutData || data.layout)) throw new Error('Missing floor layout');
        if (active) setFloor(data);
      })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [floorId, attempt]);

  if (loading) return <ActivityIndicator color={COLORS.gold} />;
  if (error || !floor) return (
    <View style={{ gap: SPACING.md }}>
      <Text style={{ color: COLORS.textMuted }}>{t('Unable to load parking location.')}</Text>
      <TouchableOpacity accessibilityRole="button" onPress={() => setAttempt((value) => value + 1)}>
        <Text style={{ color: COLORS.gold }}>{t('Retry')}</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <View style={{ gap: SPACING.md }}>
      <Text style={{ color: COLORS.gold }}>{floor.name} · {slotCode}</Text>
      <Text style={{ color: COLORS.textMuted }}>{t('Your parking space is highlighted on the map.')}</Text>
      <View pointerEvents="none">
        <ParkingMap2D floor={floor} floorSlots={[]} selectedSlot={null} onSelectSlot={() => {}}
          interactionMode="monitor" inspectedSlotCode={slotCode} />
      </View>
    </View>
  );
}

export function BookingLocationSection({ floorId, slotCode }: { floorId: string; slotCode: string }) {
  const { t } = useLanguage();
  const [visible, setVisible] = useState(false);
  return (
    <>
      <TouchableOpacity accessibilityRole="button" onPress={() => setVisible(true)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, paddingVertical: SPACING.md }}>
        <Ionicons name="map-outline" size={20} color={COLORS.gold} />
        <Text style={{ color: COLORS.gold, fontWeight: '600' }}>{t('View parking location')}</Text>
      </TouchableOpacity>
      <AppSheet visible={visible} title={t('Parking location')} onClose={() => setVisible(false)}>
        {visible ? <BookingLocationMap floorId={floorId} slotCode={slotCode} /> : null}
      </AppSheet>
    </>
  );
}
