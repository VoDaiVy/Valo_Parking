import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';

import { AppSheet } from '@/components/common/AppSheet';
import { QRCodeDisplay } from '@/components/booking/QRCodeDisplay';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
import type { Service } from '@/types/booking.types';
import { formatCurrency } from '@/utils/formatters';

interface Props {
  visible: boolean;
  services: Service[];
  loading: boolean;
  submitting: boolean;
  bookingEndTime: string;
  qrPayment: { qrCode?: string; checkoutUrl?: string; orderCode?: string | number; amount?: number } | null;
  qrStatus?: string;
  onClose: () => void;
  onWalletPay: (ids: string[]) => Promise<void>;
  onQrPay: (ids: string[]) => Promise<void>;
  onCheckQrStatus: () => Promise<void>;
}

const durationOf = (service: Service) => service.timeCost ?? service.estimatedTimeMinutes ?? service.estimatedTime ?? 30;

export const AddServiceSheet = ({ visible, services, loading, submitting, bookingEndTime, qrPayment, qrStatus, onClose, onWalletPay, onQrPay, onCheckQrStatus }: Props) => {
  const { t } = useLanguage();
  const [selected, setSelected] = useState<string[]>([]);
  const [method, setMethod] = useState<'wallet' | 'qr'>('wallet');
  useEffect(() => { if (!visible) { setSelected([]); setMethod('wallet'); } }, [visible]);
  const selectedServices = services.filter((s) => selected.includes(String(s._id ?? s.id)));
  const totalMinutes = useMemo(() => selectedServices.reduce((sum, s) => sum + durationOf(s), 0), [selectedServices]);
  const totalAmount = useMemo(() => selectedServices.reduce((sum, s) => sum + Number(s.price || 0), 0), [selectedServices]);
  const endAt = new Date(bookingEndTime).getTime();
  const remaining = Number.isFinite(endAt) ? Math.max(0, Math.floor((endAt - Date.now()) / 60000)) : 0;
  const insufficient = selected.length > 0 && remaining < totalMinutes + 5;
  const toggle = (id: string) => setSelected((current) => current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);
  const qrValue = qrPayment?.qrCode || qrPayment?.checkoutUrl;
  return (
    <AppSheet visible={visible} title={t('Add services to this booking')} subtitle={t('Choose services and pay with your wallet or QR.')} busy={submitting} onClose={onClose}
      footer={!qrPayment ? <TouchableOpacity disabled={!selected.length || insufficient || submitting} style={[styles.primary, (!selected.length || insufficient || submitting) && styles.disabled]} onPress={() => void (method === 'wallet' ? onWalletPay(selected) : onQrPay(selected))}><Text style={styles.primaryText}>{method === 'wallet' ? t('Pay with wallet balance') : t('Pay directly by QR')}</Text></TouchableOpacity> : <TouchableOpacity disabled={submitting} style={[styles.primary, submitting && styles.disabled]} onPress={() => void onCheckQrStatus()}><Text style={styles.primaryText}>{t('Check payment')}</Text></TouchableOpacity>}>
      {loading ? <ActivityIndicator color={COLORS.gold} size="large" /> : services.length === 0 ? <Text style={styles.empty}>{t('No additional services are available for this booking.')}</Text> : services.map((service) => {
        const id = String(service._id ?? service.id); const active = selected.includes(id);
        return <TouchableOpacity key={id} accessibilityRole="checkbox" accessibilityState={{ checked: active }} style={[styles.card, active && styles.selected]} onPress={() => toggle(id)}><View style={{ flex: 1 }}><Text style={styles.name}>{service.name}</Text><Text style={styles.meta}>{durationOf(service)} {t('min')}</Text></View><Text style={styles.price}>{formatCurrency(Number(service.price || 0))}</Text><Ionicons name={active ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={active ? COLORS.success : COLORS.textMuted} /></TouchableOpacity>;
      })}
      {selected.length > 0 && !qrPayment ? <View style={styles.summary}><Text style={styles.summaryText}>{t('{{count}} service(s) - {{minutes}} min', { count: selected.length, minutes: totalMinutes })}</Text><Text style={styles.summaryPrice}>{formatCurrency(totalAmount)}</Text><Text style={styles.remaining}>{t('{{minutes}} min remaining in this booking', { minutes: remaining })}</Text></View> : null}
      {insufficient ? <Text style={styles.warning}>{t('Selected services need more time than this booking has left. Extend the booking or choose a shorter service.')}</Text> : null}
      {qrPayment && qrValue ? <View style={styles.qr}><QRCodeDisplay value={qrValue} size={180} /><Text style={styles.meta}>{qrStatus || t('Scan to pay, then check payment.')}</Text></View> : null}
      {!qrPayment && selected.length ? <View style={styles.methods}><Text style={styles.section}>{t('Choose payment method')}</Text><View style={{ flexDirection: 'row', gap: SPACING.sm }}><TouchableOpacity accessibilityRole="radio" accessibilityState={{ selected: method === 'wallet' }} style={[styles.method, method === 'wallet' && styles.methodActive]} onPress={() => setMethod('wallet')}><Text style={styles.methodText}>{t('Wallet balance')}</Text></TouchableOpacity><TouchableOpacity accessibilityRole="radio" accessibilityState={{ selected: method === 'qr' }} style={[styles.method, method === 'qr' && styles.methodActive]} onPress={() => setMethod('qr')}><Text style={styles.methodText}>{t('QR payment')}</Text></TouchableOpacity></View></View> : null}
    </AppSheet>
  );
};
const styles = { card: { alignItems: 'center', backgroundColor: COLORS.surfaceElevated, borderColor: COLORS.border, borderRadius: RADIUS.md, borderWidth: 1, flexDirection: 'row' as const, gap: SPACING.sm, marginBottom: SPACING.sm, padding: SPACING.md }, selected: { borderColor: COLORS.success, backgroundColor: 'rgba(76,175,80,0.1)' }, name: { color: COLORS.textPrimary, fontSize: FONT_SIZES.md, fontWeight: '700' as const, flex: 1 }, meta: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, marginTop: 3 }, price: { color: COLORS.gold, fontSize: FONT_SIZES.sm, fontWeight: '800' as const }, summary: { backgroundColor: COLORS.surfaceElevated, borderColor: COLORS.border, borderRadius: RADIUS.md, borderWidth: 1, marginTop: SPACING.sm, padding: SPACING.md }, summaryText: { color: COLORS.textPrimary, fontSize: FONT_SIZES.sm, fontWeight: '700' as const }, summaryPrice: { color: COLORS.gold, fontSize: FONT_SIZES.lg, fontWeight: '800' as const, marginTop: 4 }, remaining: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, marginTop: 4 }, warning: { color: COLORS.warning, fontSize: FONT_SIZES.sm, lineHeight: 20, marginVertical: SPACING.sm }, empty: { color: COLORS.textMuted, fontSize: FONT_SIZES.sm, padding: SPACING.lg, textAlign: 'center' as const }, methods: { marginTop: SPACING.md }, section: { color: COLORS.textPrimary, fontSize: FONT_SIZES.md, fontWeight: '700' as const, marginBottom: SPACING.sm }, method: { borderColor: COLORS.border, borderRadius: RADIUS.md, borderWidth: 1, flex: 1, padding: SPACING.md }, methodActive: { borderColor: COLORS.gold, backgroundColor: 'rgba(212,175,55,0.1)' }, methodText: { color: COLORS.textPrimary, fontSize: FONT_SIZES.sm, fontWeight: '700' as const, textAlign: 'center' as const }, primary: { alignItems: 'center' as const, backgroundColor: COLORS.gold, borderRadius: RADIUS.md, justifyContent: 'center' as const, minHeight: 50, paddingHorizontal: SPACING.md }, disabled: { opacity: 0.5 }, primaryText: { color: COLORS.textInverse, fontSize: FONT_SIZES.md, fontWeight: '800' as const }, qr: { alignItems: 'center' as const, marginTop: SPACING.md } };
