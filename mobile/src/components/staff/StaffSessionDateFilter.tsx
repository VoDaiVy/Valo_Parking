import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AppSheet } from '@/components/common/AppSheet';
import { WorkflowChip } from '@/components/common/WorkflowUI';
import { COLORS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
export type SessionDateRange = 'today' | 'date' | 'all';
export const vietnamDateKey = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
export function StaffSessionDateFilter({
  range,
  date,
  onChange,
}: {
  range: SessionDateRange;
  date: string;
  onChange: (range: SessionDateRange, date?: string) => void;
}) {
  const { t, language } = useLanguage();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(date.slice(0, 7));
  const [year, monthNumber] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, monthNumber - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const locale = language === 'vi' ? 'vi-VN' : 'en-GB';
  const move = (delta: number) =>
    setMonth(new Date(Date.UTC(year, monthNumber - 1 + delta, 1)).toISOString().slice(0, 7));
  return (
    <>
      <View style={s.toolbar}>
        <WorkflowChip selected={range === 'today'} onPress={() => onChange('today')}>
          {t('Today')}
        </WorkflowChip>
        <WorkflowChip
          selected={range === 'date'}
          onPress={() => {
            setMonth(date.slice(0, 7));
            setOpen(true);
          }}
        >
          {range === 'date' ? date.split('-').reverse().join('/') : t('Choose date')}
        </WorkflowChip>
        <WorkflowChip selected={range === 'all'} onPress={() => onChange('all')}>
          {t('All time')}
        </WorkflowChip>
      </View>
      <AppSheet visible={open} title={t('Choose date')} onClose={() => setOpen(false)}>
        <View style={s.month}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Previous month')}
            onPress={() => move(-1)}
            style={s.arrow}
          >
            <Text style={s.text}>‹</Text>
          </Pressable>
          <Text style={s.text}>
            {first.toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Next month')}
            onPress={() => move(1)}
            style={s.arrow}
          >
            <Text style={s.text}>›</Text>
          </Pressable>
        </View>
        <View style={s.grid}>
          {Array.from({ length: 7 }, (_, i) => (
            <View key={`weekday-${i}`} style={s.day}>
              <Text style={s.muted}>
                {new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(locale, {
                  weekday: 'short',
                  timeZone: 'UTC',
                })}
              </Text>
            </View>
          ))}
          {Array.from({ length: offset }, (_, i) => (
            <View key={`blank-${i}`} style={s.day} />
          ))}
          {Array.from({ length: days }, (_, i) => {
            const key = `${month}-${String(i + 1).padStart(2, '0')}`;
            return (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityLabel={key}
                accessibilityState={{ selected: range === 'date' && date === key }}
                style={[s.day, date === key && s.selected]}
                onPress={() => {
                  onChange('date', key);
                  setOpen(false);
                }}
              >
                <Text style={s.text}>{i + 1}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={s.muted}>
          {t('Dates use Vietnam time. Sessions continuing from a previous day are included.')}
        </Text>
      </AppSheet>
    </>
  );
}
const s = StyleSheet.create({
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 12,
  },
  month: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  arrow: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  day: {
    width: '14.285714%',
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  selected: { backgroundColor: COLORS.goldTint },
  text: { color: COLORS.textPrimary, fontSize: 16 },
  muted: { color: COLORS.textSecondary, fontSize: 13, lineHeight: 20 },
});
