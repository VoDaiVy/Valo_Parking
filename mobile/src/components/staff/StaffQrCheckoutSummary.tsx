import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';
import type { PackageParkingQuote } from '@/services/api/staff';
export function StaffQrCheckoutSummary({
  quote,
  method,
  onMethod,
  cashConfirmed,
  onCashConfirmed,
  disabled,
}: {
  quote: PackageParkingQuote;
  method: 'wallet' | 'cash';
  onMethod: (method: 'wallet' | 'cash') => void;
  cashConfirmed: boolean;
  onCashConfirmed: (confirmed: boolean) => void;
  disabled: boolean;
}) {
  const { t } = useLanguage();
  const money = (amount: number) => `${amount.toLocaleString('vi-VN')} VND`;
  const row = (label: string, value: string) => (
    <View style={s.row}>
      <Text style={s.body}>{t(label)}</Text>
      <Text style={s.value}>{value}</Text>
    </View>
  );
  return (
    <View style={s.card}>
      <View style={s.heading}>
        <Ionicons name="shield-checkmark-outline" size={21} color={COLORS.gold} />
        <Text style={s.title}>{t('Checkout summary')}</Text>
      </View>
      <Text style={s.package}>
        {quote.packageName && quote.packageName !== 'Legacy parking package'
          ? quote.packageName
          : t('Purchased parking package')}
      </Text>
      <Text style={s.body}>
        {t(
          quote.packageService === 'RESERVED_PAID'
            ? 'Reserved space with standard parking fees'
            : 'Parking included during package coverage',
        )}
      </Text>
      {!!quote.coveredInterval && (
        <Text style={s.small}>
          {t('Covered until')}: {new Date(quote.coveredInterval.end).toLocaleString()}
        </Text>
      )}
      {!!quote.uncoveredInterval && (
        <Text style={s.small}>
          {t('Chargeable from')}: {new Date(quote.uncoveredInterval.start).toLocaleString()}
        </Text>
      )}
      {row('Parking fee', money(quote.parkingAmountToPay ?? quote.amountToPay))}
      {row('Violation charges', money(quote.violationAmount ?? 0))}
      {quote.violationCharges?.map((item) => (
        <Text key={item.violationId} style={s.small}>
          {item.title} · {money(item.amount)}
        </Text>
      ))}
      <View style={s.total}>
        <Text style={s.title}>{t('Total due')}</Text>
        <Text style={s.amount}>{money(quote.amountToPay)}</Text>
      </View>
      {quote.amountToPay === 0 ? (
        <View style={s.notice}>
          <Ionicons name="checkmark-circle-outline" size={18} color={COLORS.success} />
          <Text style={s.body}>{t('No payment is due for this checkout.')}</Text>
        </View>
      ) : (
        <>
          <Text style={s.title}>{t('Payment method')}</Text>
          {(['wallet', 'cash'] as const).map((value) => {
            const unavailable = value === 'wallet' && quote.canUseWallet === false;
            return (
              <Pressable
                key={value}
                accessibilityRole="radio"
                accessibilityState={{
                  checked: method === value,
                  disabled: disabled || unavailable,
                }}
                disabled={disabled || unavailable}
                onPress={() => onMethod(value)}
                style={[
                  s.option,
                  method === value && !unavailable && s.selected,
                  unavailable && { opacity: 0.55 },
                ]}
              >
                <Ionicons
                  name={method === value && !unavailable ? 'radio-button-on' : 'radio-button-off'}
                  size={22}
                  color={method === value && !unavailable ? COLORS.gold : COLORS.textSecondary}
                />
                <View style={{ flex: 1 }}>
                  <Text style={s.value}>
                    {t(value === 'wallet' ? 'Customer wallet' : 'Cash received by staff')}
                  </Text>
                  {unavailable && (
                    <Text style={s.small}>
                      {t(
                        'Wallet unavailable or balance insufficient. Choose another payment method.',
                      )}
                    </Text>
                  )}
                </View>
              </Pressable>
            );
          })}
          {method === 'cash' && (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: cashConfirmed, disabled }}
              disabled={disabled}
              onPress={() => onCashConfirmed(!cashConfirmed)}
              style={s.option}
            >
              <Ionicons
                name={cashConfirmed ? 'checkbox' : 'square-outline'}
                size={23}
                color={COLORS.gold}
              />
              <Text style={[s.body, { flex: 1 }]}>
                {t('I confirm the total cash amount has been collected.')}
              </Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: COLORS.textPrimary, fontSize: 15, fontWeight: '700' },
  package: { color: COLORS.goldLight, fontSize: 17, fontWeight: '700' },
  body: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 21 },
  small: { color: COLORS.textSecondary, fontSize: 13, lineHeight: 20 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  value: { color: COLORS.textPrimary, fontSize: 14, fontWeight: '600', lineHeight: 21 },
  total: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 14,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  amount: { color: COLORS.goldLight, fontSize: 23, fontWeight: '800' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    gap: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
  },
  selected: { borderColor: COLORS.gold, backgroundColor: COLORS.goldTint },
});
