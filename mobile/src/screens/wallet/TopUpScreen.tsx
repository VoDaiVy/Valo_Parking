import { useLanguage } from '@/contexts/LanguageContext';
import { Ionicons } from '@expo/vector-icons';
import type { NavigationProp } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  Linking,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';

import { ErrorState, ScreenHeader, SectionTitle } from '@/components/common';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import type { CustomerTabParamList } from '@/navigation/CustomerNavigator';
import type { WalletStackParamList } from '@/navigation/types';
import { walletService } from '@/services/api/wallet';
import { formatCurrency } from '@/utils/formatters';
import { isPolicyAcceptanceRequired } from '@/utils/policyErrors';
import { isValidTopUpAmount, TOP_UP_MIN_AMOUNT } from '@/utils/walletSubscription';

type Props = NativeStackScreenProps<WalletStackParamList, 'TopUp'>;

const QUICK_AMOUNTS = [50000, 100000, 200000, 500000];

export const TopUpScreen = ({ navigation }: Props) => {
  const { t: translateUi } = useLanguage();
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [policyRequired, setPolicyRequired] = useState(false);
  const [loading, setLoading] = useState(false);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [payment, setPayment] = useState<{
    orderCode: string | number;
    checkoutUrl: string;
    qrCode?: string;
    amount?: number;
  } | null>(null);
  const [status, setStatus] = useState('');
  const [successCountdown, setSuccessCountdown] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [pollingPaused, setPollingPaused] = useState(false);
  const { width } = useWindowDimensions();
  const paymentRef = useRef(payment);
  const requestLock = useRef(false);
  const mounted = useRef(true);
  const requestVersion = useRef(0);
  const completed = status === 'COMPLETED' || status === 'SUCCESS';
  const terminal =
    completed || status === 'FAILED' || status === 'CANCELLED' || status === 'EXPIRED';
  const qrSize = Math.max(128, Math.min(220, width - 112));

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestVersion.current += 1;
    };
  }, []);

  // Only this effect schedules success navigation. Polls and button presses can
  // discover success concurrently without starting duplicate countdown timers.
  useEffect(() => {
    if (!completed) return;
    setSuccessCountdown(3);
    const countdown = setInterval(
      () => setSuccessCountdown((value) => Math.max(0, (value ?? 3) - 1)),
      1000,
    );
    const redirect = setTimeout(() => navigation.navigate('Wallet'), 3000);
    return () => {
      clearInterval(countdown);
      clearTimeout(redirect);
    };
  }, [completed, navigation]);

  const handleSubmit = async () => {
    if (requestLock.current || paymentRef.current) return;
    const numericAmount = Number(amount);
    if (!isValidTopUpAmount(numericAmount)) {
      setError(
        translateUi('Minimum top-up: {amount}', { amount: formatCurrency(TOP_UP_MIN_AMOUNT) }),
      );
      return;
    }
    Keyboard.dismiss();
    requestLock.current = true;
    const version = ++requestVersion.current;
    setLoading(true);
    setError('');
    setPolicyRequired(false);
    try {
      const response = await walletService.createTopUp({
        amount: numericAmount,
        paymentMethod: 'payos',
      });
      if (!mounted.current || version !== requestVersion.current) return;
      const nextPayment = { ...response.data, amount: response.data.amount ?? numericAmount };
      paymentRef.current = nextPayment;
      setPayment(nextPayment);
      setPollingPaused(false);
      setStatus('PENDING');
    } catch (submitError) {
      if (!mounted.current || version !== requestVersion.current) return;
      if (isPolicyAcceptanceRequired(submitError)) {
        setPolicyRequired(true);
        setError('You must accept the latest policy before adding funds.');
      } else {
        setError(submitError instanceof Error ? submitError.message : 'Top-up failed.');
      }
    } finally {
      requestLock.current = false;
      if (mounted.current) setLoading(false);
    }
  };

  // Serialize polling, manual refresh and cancellation so a late PENDING
  // response cannot overwrite the cancellation/success of the same order.
  const updatePaymentStatus = useCallback(
    async (cancel = false) => {
      const currentPayment = paymentRef.current;
      if (!currentPayment || requestLock.current || terminal) return;
      requestLock.current = true;
      const version = requestVersion.current;
      setChecking(!cancel);
      setCancelLoading(cancel);
      setError('');
      try {
        const response = await walletService.getTopUpStatus(currentPayment.orderCode, cancel);
        if (!mounted.current || version !== requestVersion.current) return;
        const nextStatus = response.data?.status;
        if (!nextStatus) throw new Error('Unable to check payment status.');
        setStatus(String(nextStatus).toUpperCase());
      } catch (statusError) {
        if (mounted.current && version === requestVersion.current) {
          setError(
            statusError instanceof Error ? statusError.message : 'Unable to check payment status.',
          );
        }
      } finally {
        requestLock.current = false;
        if (mounted.current) {
          setChecking(false);
          setCancelLoading(false);
        }
      }
    },
    [terminal],
  );

  useEffect(() => {
    if (!payment || terminal) return;
    const startedAt = Date.now();
    const interval = setInterval(() => {
      if (Date.now() - startedAt > 300000) {
        setPollingPaused(true);
        clearInterval(interval);
        return;
      }
      void updatePaymentStatus();
    }, 3000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void updatePaymentStatus();
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [payment, terminal, updatePaymentStatus]);

  const resetPayment = () => {
    if (requestLock.current || !terminal || completed) return;
    requestVersion.current += 1;
    paymentRef.current = null;
    setPayment(null);
    setStatus('');
    setError('');
    setPollingPaused(false);
  };

  const openPayment = async () => {
    if (!payment || terminal || cancelLoading) return;
    try {
      await Linking.openURL(payment.checkoutUrl);
    } catch {
      if (mounted.current) setError('Unable to open the payment page.');
    }
  };
  const statusLabel = completed
    ? 'Top-up successful'
    : status === 'FAILED'
      ? 'Failed'
      : status === 'CANCELLED'
        ? 'Cancelled'
        : status === 'EXPIRED'
          ? 'Payment expired'
          : 'Waiting for payment';

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <ScreenHeader title={translateUi('Top up wallet')} onBack={() => navigation.goBack()} />

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.intro}>
          <View style={styles.introIcon}>
            <Ionicons
              name={payment ? 'qr-code-outline' : 'wallet-outline'}
              size={26}
              color={COLORS.gold}
            />
          </View>
          <Text style={styles.introTitle}>
            {translateUi(payment ? 'Payment' : 'Add funds for your next journey')}
          </Text>
          <Text style={styles.helpText}>
            {translateUi(
              payment
                ? 'Scan the QR code with your banking app or open the PayOS checkout page. Payment status updates automatically.'
                : 'Choose an amount, then pay securely with your banking app.',
            )}
          </Text>
        </View>
        {!payment ? (
          <>
            <View style={styles.amountCard}>
              <SectionTitle>{translateUi('Amount')}</SectionTitle>
              <View style={styles.inputWrap}>
                <TextInput
                  keyboardType="numeric"
                  accessibilityLabel={translateUi('Amount')}
                  placeholder={translateUi('Enter amount')}
                  placeholderTextColor={COLORS.textMuted}
                  style={styles.input}
                  value={amount.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                  onChangeText={(value) => {
                    setAmount(value.replace(/[^\d]/g, '').replace(/^0+(?=\d)/, ''));
                    setError('');
                  }}
                />
                <Text style={styles.currency}>VND</Text>
              </View>
              <Text style={styles.helpText}>
                {translateUi('Minimum top-up: {amount}', {
                  amount: formatCurrency(TOP_UP_MIN_AMOUNT),
                })}
              </Text>
              <View style={styles.quickRow}>
                {QUICK_AMOUNTS.map((value) => (
                  <TouchableOpacity
                    key={value}
                    accessibilityRole="button"
                    accessibilityState={{ selected: Number(amount) === value }}
                    activeOpacity={0.75}
                    style={[styles.quickChip, Number(amount) === value && styles.quickChipActive]}
                    onPress={() => {
                      setAmount(String(value));
                      setError('');
                    }}
                  >
                    <Text
                      style={[styles.quickText, Number(amount) === value && styles.quickTextActive]}
                    >
                      {formatCurrency(value)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {error && !payment ? <ErrorState message={translateUi(error)} /> : null}

            {policyRequired && !payment ? (
              <TouchableOpacity
                activeOpacity={0.8}
                style={styles.outlineButton}
                onPress={() =>
                  navigation
                    .getParent<NavigationProp<CustomerTabParamList>>()
                    ?.navigate('ProfileTab', { screen: 'Policies' })
                }
              >
                <Text style={styles.outlineButtonText}>
                  {translateUi('Review and accept policy')}
                </Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              accessibilityRole="button"
              activeOpacity={0.85}
              disabled={loading}
              style={[styles.primaryButton, loading && styles.disabled]}
              onPress={handleSubmit}
            >
              {loading ? (
                <ActivityIndicator color={COLORS.textInverse} size="small" />
              ) : (
                <>
                  <Ionicons name="card-outline" size={20} color={COLORS.textInverse} />
                  <Text style={styles.primaryButtonText}>{translateUi('Continue to payment')}</Text>
                </>
              )}
            </TouchableOpacity>
          </>
        ) : null}

        {payment ? (
          <View style={styles.paymentCard}>
            <View style={styles.paymentHeader}>
              <View>
                <Text style={styles.paymentTitle}>PayOS</Text>
                <Text style={styles.paymentMeta}>
                  {translateUi('Order ID:')} {payment.orderCode}
                </Text>
              </View>
              <Text style={styles.paymentAmount}>{formatCurrency(payment.amount ?? 0)}</Text>
            </View>
            <View style={styles.statusRow}>
              <Ionicons
                name={
                  completed
                    ? 'checkmark-circle'
                    : terminal
                      ? 'alert-circle-outline'
                      : 'time-outline'
                }
                size={20}
                color={completed ? COLORS.success : terminal ? COLORS.error : COLORS.gold}
              />
              <Text
                accessibilityLiveRegion="polite"
                style={[styles.statusText, completed && styles.successTitle]}
              >
                {translateUi(statusLabel)}
              </Text>
            </View>
            {payment.qrCode && !terminal ? (
              <View style={styles.qrWrapper}>
                <QRCode
                  value={payment.qrCode}
                  size={qrSize}
                  backgroundColor="white"
                  color="black"
                />
                <Text style={styles.qrHint}>
                  {translateUi('Scan with your banking app to pay')}
                </Text>
              </View>
            ) : null}
            {pollingPaused && !terminal ? (
              <Text style={styles.helpText}>
                {translateUi('Payment not confirmed yet. Check the status before trying again.')}
              </Text>
            ) : null}
            {error ? <Text style={styles.inlineError}>{translateUi(error)}</Text> : null}

            {/* Success banner */}
            {completed ? (
              <View style={styles.successBanner}>
                <Ionicons name="checkmark-circle" size={28} color={COLORS.success} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.successTitle}>{translateUi('Top-up successful')}</Text>
                  <Text style={styles.successSub}>
                    {translateUi('Returning to your wallet in')} {successCountdown ?? 3}s...
                  </Text>
                </View>
              </View>
            ) : terminal ? (
              <TouchableOpacity
                accessibilityRole="button"
                activeOpacity={0.8}
                style={styles.primaryButton}
                onPress={resetPayment}
              >
                <Text style={styles.primaryButtonText}>{translateUi('Create a new payment')}</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.actions}>
                <TouchableOpacity
                  accessibilityRole="button"
                  activeOpacity={0.8}
                  disabled={cancelLoading}
                  style={[styles.primaryButton, cancelLoading && styles.disabled]}
                  onPress={openPayment}
                >
                  <Ionicons name="open-outline" size={20} color={COLORS.textInverse} />
                  <Text style={styles.primaryButtonText}>{translateUi('Open PayOS')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  disabled={checking || cancelLoading}
                  activeOpacity={0.8}
                  style={[styles.outlineButton, (checking || cancelLoading) && styles.disabled]}
                  onPress={() => void updatePaymentStatus()}
                >
                  {checking ? (
                    <ActivityIndicator color={COLORS.gold} />
                  ) : (
                    <Text style={styles.outlineButtonText}>{translateUi('Check status')}</Text>
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  disabled={checking || cancelLoading}
                  style={[styles.cancelButton, cancelLoading && styles.disabled]}
                  onPress={() => void updatePaymentStatus(true)}
                >
                  {cancelLoading ? (
                    <ActivityIndicator color={COLORS.error} size="small" />
                  ) : (
                    <Text style={styles.cancelButtonText}>{translateUi('Cancel')}</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: {
    backgroundColor: COLORS.background,
    flex: 1,
  },
  scroll: {
    gap: SPACING.lg,
    padding: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xxl,
  },
  intro: { gap: SPACING.sm, paddingVertical: SPACING.sm },
  introIcon: {
    width: 52,
    height: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.goldTint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.sm,
  },
  introTitle: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xxl,
    lineHeight: 32,
    fontWeight: '800',
  },
  amountCard: {
    backgroundColor: COLORS.surface,
    borderColor: 'rgba(212,175,55,0.2)',
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: SPACING.md,
    padding: SPACING.md,
  },
  inputWrap: {
    alignItems: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    minHeight: 56,
    paddingHorizontal: SPACING.md,
  },
  input: {
    color: COLORS.textPrimary,
    flex: 1,
    fontSize: FONT_SIZES.xxl,
    fontWeight: '800',
  },
  currency: {
    color: COLORS.gold,
    fontSize: FONT_SIZES.sm,
    fontWeight: '800',
  },
  quickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  quickChip: {
    backgroundColor: COLORS.background,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    minWidth: '45%',
    flexGrow: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
    paddingVertical: 12,
  },
  quickChipActive: {
    backgroundColor: 'rgba(212,175,55,0.12)',
    borderColor: COLORS.gold,
  },
  quickText: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.sm,
    fontWeight: '700',
  },
  quickTextActive: {
    color: COLORS.gold,
  },
  primaryButton: {
    alignItems: 'center',
    backgroundColor: COLORS.gold,
    borderRadius: RADIUS.md,
    flexDirection: 'row',
    gap: SPACING.sm,
    minHeight: 54,
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.65,
  },
  primaryButtonText: {
    color: COLORS.textInverse,
    fontSize: FONT_SIZES.md,
    fontWeight: '800',
  },
  paymentCard: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: SPACING.md,
    padding: SPACING.md,
  },
  paymentHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  paymentTitle: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.lg,
    fontWeight: '800',
  },
  paymentMeta: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.xs,
    marginTop: 2,
  },
  paymentAmount: {
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
    color: COLORS.gold,
    fontSize: FONT_SIZES.md,
    fontWeight: '900',
  },
  statusRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: SPACING.sm,
    backgroundColor: COLORS.surfaceElevated,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  statusText: {
    color: COLORS.textSecondary,
    fontSize: FONT_SIZES.sm,
    flexShrink: 1,
    fontWeight: '600',
  },
  qrWrapper: {
    alignSelf: 'center',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: 'white',
    borderRadius: RADIUS.md,
    padding: SPACING.md,
  },
  qrHint: {
    color: '#555',
    fontSize: FONT_SIZES.xs,
    textAlign: 'center',
    marginTop: 4,
  },
  helpText: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.sm,
    lineHeight: 20,
  },
  inlineError: {
    color: COLORS.error,
    fontSize: FONT_SIZES.sm,
  },
  actions: {
    gap: SPACING.sm,
  },
  outlineButton: {
    alignItems: 'center',
    borderColor: 'rgba(212,175,55,0.32)',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    minHeight: 48,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    justifyContent: 'center',
  },
  outlineButtonText: {
    color: COLORS.gold,
    fontSize: FONT_SIZES.sm,
    fontWeight: '800',
  },
  cancelButton: {
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  cancelButtonText: {
    color: COLORS.error,
    fontSize: FONT_SIZES.sm,
    fontWeight: '800',
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    backgroundColor: COLORS.successTint,
    borderColor: 'rgba(126,232,162,0.35)',
    borderWidth: 1,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
  },
  successTitle: {
    lineHeight: 24,
    color: COLORS.success,
    fontSize: FONT_SIZES.md,
    fontWeight: '800',
  },
  successSub: {
    color: COLORS.textSecondary,
    fontSize: FONT_SIZES.xs,
    marginTop: 2,
  },
});
