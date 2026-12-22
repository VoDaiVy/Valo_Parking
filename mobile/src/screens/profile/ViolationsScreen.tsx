import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLanguage } from '@/contexts/LanguageContext';
import { COLORS } from '@/constants/theme';
import { violationIncidents, type ParkingIncident } from '@/services/api/violationIncidents';
import { ScreenHeader } from '@/components/common/ScreenHeader';
import type { ProfileStackParamList } from '@/navigation/types';

type Props = NativeStackScreenProps<ProfileStackParamList, 'Violations'>;
export function ViolationsScreen({ navigation, route }: Props) {
  const { language } = useLanguage();
  const vi = language === 'vi';
  const [items, setItems] = useState<ParkingIncident[]>([]);
  const [selected, setSelected] = useState<ParkingIncident | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const generation = useRef(0);
  const writing = useRef(false);
  const load = useCallback(
    async (nextPage = 1, incidentId?: string) => {
      const request = ++generation.current;
      setLoading(true);
      setError('');
      try {
        if (incidentId) {
          const result = await violationIncidents.get(incidentId);
          if (!result.success || !result.data)
            throw new Error(
              result.message || (vi ? 'Không tìm thấy hồ sơ.' : 'Incident unavailable.'),
            );
          if (request === generation.current) setSelected(result.data);
        } else {
          const result = await violationIncidents.list(nextPage);
          if (!result.success || !Array.isArray(result.data))
            throw new Error(
              result.message || (vi ? 'Không tải được danh sách.' : 'Unable to load incidents.'),
            );
          if (request === generation.current) {
            setItems((previous) =>
              nextPage === 1 ? result.data! : [...previous, ...result.data!],
            );
            setPage(nextPage);
            setHasMore(
              result.pagination?.totalPages
                ? nextPage < result.pagination.totalPages
                : result.data.length === 20,
            );
          }
        }
      } catch (cause) {
        if (request === generation.current)
          setError(cause instanceof Error ? cause.message : 'Unable to load');
      } finally {
        if (request === generation.current) setLoading(false);
      }
    },
    [vi],
  );
  useEffect(() => {
    void load(1, route.params?.incidentId);
    return () => {
      generation.current++;
    };
  }, [load, route.params?.incidentId]);
  const charge =
    selected?.violation ||
    (typeof selected?.violationId === 'object' ? selected.violationId : null);
  const chargeId =
    charge?._id || (typeof selected?.violationId === 'string' ? selected.violationId : '');
  const financialStatus = charge?.status || selected?.financialStatus;
  const actions = selected?.allowedActions || [];
  const mutate = async (action: 'pay' | 'disputes') => {
    if (!selected || writing.current) return;
    const request = generation.current;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      const result =
        action === 'pay'
          ? await violationIncidents.pay(chargeId)
          : await violationIncidents.act(selected._id, 'disputes', { message: message.trim() });
      if (!result.success)
        throw new Error(result.message || (vi ? 'Thao tác thất bại.' : 'Action failed.'));
      if (request === generation.current) {
        setMessage('');
        await load(1, selected._id);
      }
    } catch (cause) {
      if (request === generation.current)
        setError(cause instanceof Error ? cause.message : 'Action failed.');
    } finally {
      writing.current = false;
      if (request === generation.current) setBusy(false);
    }
  };
  const amount = charge?.fineAmount ?? selected?.fineAmount;
  const money = (value: number | null | undefined) => value == null ? (vi ? "Ch\u1edd t\u00ednh khi checkout" : "Calculated at checkout") :
    `${new Intl.NumberFormat(vi ? 'vi-VN' : 'en-US').format(value)} VND`;
  const button = (label: string, onPress: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, disabled && { opacity: 0.45 }]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <ScreenHeader
        title={vi ? 'Vi phạm đỗ xe' : 'Parking violations'}
        onBack={() => {
          if (selected && !route.params?.incidentId) {
            generation.current++;
            setLoading(false);
            setSelected(null);
            setError('');
            void load();
          } else navigation.goBack();
        }}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={() => void load(1, selected?._id)}
            tintColor={COLORS.gold}
          />
        }
      >
        {!!error && (
          <View style={styles.card}>
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
            {button(
              vi ? 'Thử lại' : 'Retry',
              () => void load(1, selected?._id || route.params?.incidentId),
            )}
          </View>
        )}
        {selected ? (
          <>
            <View style={styles.card}>
              <Text style={styles.plate}>{selected.normalizedPlate}</Text>
              <Text style={styles.text}>
                {vi ? 'Xử lý đỗ xe' : 'Parking status'}: {selected.status}
              </Text>
              <Text style={styles.text}>
                {vi ? 'Loại' : 'Type'}: {selected.type || '—'}
              </Text>
              <Text style={styles.text}>
                {vi ? 'Ô đúng' : 'Assigned space'}: {selected.expectedSlot || '—'}
              </Text>
              <Text style={styles.text}>
                {vi ? 'Ô thực tế' : 'Actual space'}: {selected.actualSlot || '—'}
              </Text>
              {selected.correctionDeadline && (
                <Text style={styles.text}>
                  {vi ? 'Hạn di chuyển' : 'Move by'}:{' '}
                  {new Date(selected.correctionDeadline).toLocaleString()}
                </Text>
              )}
              <Text style={styles.caption}>
                {vi
                  ? 'Khắc phục đỗ sai và thanh toán được theo dõi riêng.'
                  : 'Parking correction and payment are tracked separately.'}
              </Text>
            </View>
            <View style={styles.card}>
              <Text style={styles.title}>{vi ? 'Khoản áp dụng' : 'Charge'}</Text>
              <Text style={styles.plate}>
                {charge?.assessmentStatus === 'pending_checkout' ? (vi ? "Ch\u1edd t\u00ednh khi checkout" : "Calculated at checkout") : typeof amount === 'number'
                  ? money(amount)
                  : vi
                    ? 'Chưa lập khoản thu'
                    : 'No charge issued'}
              </Text>
              {charge?.rateBasisPoints && <Text style={styles.text}>{charge.rateBasisPoints / 100}%{charge.calculationSnapshot ? ` ? ${money(charge.calculationSnapshot.parkingFeeBase.amount)} = ${money(amount)}` : ''}</Text>}
              {charge?.percentageBase === 'NORMAL_TARIFF_PRE_PACKAGE' && <Text style={styles.text}>{vi ? 'Cơ sở: bảng giá trước quyền lợi gói' : 'Basis: normal tariff before package coverage'}</Text>}
              {charge?.percentageBase !== 'NORMAL_TARIFF_PRE_PACKAGE' && charge?.calculationSnapshot?.parkingFeeBase.amount === 0 && <Text style={styles.text}>{vi ? "Phí gửi xe thuần bằng 0 nên khoản phạt theo phần trăm bằng 0." : "The net parking fee is zero, so the percentage charge is zero."}</Text>}
              {financialStatus && (
                <Text style={styles.text}>
                  {vi ? 'Thanh toán' : 'Payment'}: {financialStatus}
                </Text>
              )}
              {selected.refund && (
                <Text style={styles.text}>
                  {vi ? 'Đã hoàn vào ví' : 'Refunded to wallet'}: {money(selected.refund.amount)} ·{' '}
                  {selected.refund.reason}
                </Text>
              )}
              {(charge?.paymentDueAt || selected.paymentDueAt) && (
                <Text style={styles.text}>
                  {vi ? 'Hạn thanh toán' : 'Due'}:{' '}
                  {new Date((charge?.paymentDueAt || selected.paymentDueAt)!).toLocaleString()}
                </Text>
              )}
              {selected.policySnapshot && (
                <Text style={styles.caption}>
                  {vi ? 'Chính sách áp dụng' : 'Applied policy'}:{' '}
                  {selected.policySnapshot.title || selected.policySnapshot.policyId || '—'} · v
                  {selected.policySnapshot.versionNumber ?? '—'}
                </Text>
              )}
              {chargeId &&
                financialStatus === 'PENDING' &&
                actions.includes('pay') &&
                button(
                  vi ? 'Thanh toán bằng ví' : 'Pay with wallet',
                  () =>
                    Alert.alert(
                      vi ? 'Xác nhận thanh toán' : 'Confirm payment',
                      typeof amount === 'number' ? money(amount) : '',
                      [
                        { text: vi ? 'Hủy' : 'Cancel', style: 'cancel' },
                        { text: vi ? 'Thanh toán' : 'Pay', onPress: () => void mutate('pay') },
                      ],
                    ),
                  busy,
                )}
            </View>
            {(
              selected.evidenceImages ||
              charge?.evidenceImages ||
              (selected.evidenceSnapshot ? [selected.evidenceSnapshot] : [])
            ).map((uri, index) => (
              <Image
                key={`${uri}-${index}`}
                source={{ uri }}
                style={styles.image}
                resizeMode="contain"
                accessibilityLabel={vi ? 'Bằng chứng vi phạm' : 'Violation evidence'}
              />
            ))}
            {selected.dispute && (
              <View style={styles.card}>
                <Text style={styles.title}>
                  {vi ? 'Giải trình' : 'Dispute'} · {selected.dispute.status}
                </Text>
                <Text style={styles.text}>{selected.dispute.message}</Text>
              </View>
            )}
            {actions.includes('disputes') && (
              <View style={styles.card}>
                <Text style={styles.title}>{vi ? 'Gửi giải trình' : 'Submit a dispute'}</Text>
                <TextInput
                  value={message}
                  onChangeText={setMessage}
                  multiline
                  maxLength={1000}
                  editable={!busy}
                  accessibilityLabel={vi ? 'Nội dung giải trình' : 'Dispute reason'}
                  placeholder={
                    vi
                      ? 'Mô tả lý do và thông tin cần kiểm tra'
                      : 'Explain why this incident should be reviewed'
                  }
                  placeholderTextColor={COLORS.textMuted}
                  style={styles.input}
                />
                {button(
                  vi ? 'Gửi để xem xét' : 'Send for review',
                  () => void mutate('disputes'),
                  busy || message.trim().length < 5,
                )}
              </View>
            )}
          </>
        ) : (
          <>
            {!loading && !error && items.length === 0 && (
              <Text style={styles.caption}>
                {vi ? 'Bạn chưa có hồ sơ vi phạm.' : 'You have no parking incidents.'}
              </Text>
            )}
            {items.map((item) => (
              <Pressable
                key={item._id}
                style={styles.card}
                accessibilityRole="button"
                onPress={() => {
                  setMessage('');
                  void load(1, item._id);
                }}
              >
                <Text style={styles.title}>
                  {item.normalizedPlate} · {item.type || '—'}
                </Text>
                <Text style={styles.text}>{item.status}</Text>
                <Text style={styles.caption}>
                  {item.actualSlot || '—'} ·{' '}
                  {item.createdAt ? new Date(item.createdAt).toLocaleString() : ''}
                </Text>
                <Text style={styles.link}>{vi ? 'Xem chi tiết →' : 'View details →'}</Text>
              </Pressable>
            ))}
            {hasMore && button(vi ? 'Tải thêm' : 'Load more', () => void load(page + 1), loading)}
          </>
        )}
        {(busy || loading) && <ActivityIndicator color={COLORS.gold} />}
      </ScrollView>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: 16, paddingBottom: 40, gap: 14 },
  card: {
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 14,
    backgroundColor: COLORS.surface,
    gap: 9,
  },
  title: { color: COLORS.textPrimary, fontSize: 16, fontWeight: '700' },
  plate: { color: COLORS.gold, fontSize: 22, fontWeight: '700' },
  text: { color: COLORS.textPrimary, fontSize: 14, lineHeight: 22 },
  caption: { color: COLORS.textMuted, fontSize: 13, lineHeight: 21 },
  link: { color: COLORS.gold, fontSize: 14 },
  error: { color: '#fca5a5', lineHeight: 21 },
  button: {
    minHeight: 44,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.gold,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { color: COLORS.gold, fontWeight: '700' },
  image: { width: '100%', height: 220, borderRadius: 12, backgroundColor: COLORS.surface },
  input: {
    color: COLORS.textPrimary,
    minHeight: 100,
    padding: 12,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 8,
    textAlignVertical: 'top',
  },
});
