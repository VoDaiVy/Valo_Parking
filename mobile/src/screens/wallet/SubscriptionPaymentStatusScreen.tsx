import { useLanguage } from '@/contexts/LanguageContext';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';

import { Button, ScreenHeader } from '@/components/common';
import { COLORS, RADIUS, SPACING } from '@/constants/theme';
import type { WalletStackParamList } from '@/navigation/types';
import { subscriptionsService } from '@/services/api/subscriptions';
import { formatCurrency } from '@/utils/formatters';

type Props = NativeStackScreenProps<WalletStackParamList, 'SubscriptionPaymentStatus'>;
const WAITING = 'Waiting for PayOS confirmation.';
const PAUSED = 'Automatic checks paused. Check the status before paying again.';

export const SubscriptionPaymentStatusScreen = ({ navigation, route }: Props) => {
  const { t } = useLanguage();
  const { width } = useWindowDimensions();
  const { orderCode, renewal, entitlementRenewal } = route.params;
  const [paid, setPaid] = useState(false);
  const [checking, setChecking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [message, setMessage] = useState(WAITING);
  const [error, setError] = useState('');
  const checkRef = useRef<() => Promise<void>>(async () => {});
  const openVersion = useRef(0);

  useEffect(() => {
    let stopped = false;
    let inFlight = false;
    let confirmed = false;
    const startedAt = Date.now();
    openVersion.current += 1;
    setPaid(false);
    setChecking(false);
    setPaused(false);
    setMessage(WAITING);
    setError('');

    const check = async () => {
      if (stopped || inFlight || confirmed) return;
      inFlight = true;
      setChecking(true);
      setError('');
      try {
        let verified = false;
        if (entitlementRenewal) {
          const response = await subscriptionsService.verifyEntitlementRenewalPayment(orderCode);
          verified = response.data?.status === 'paid';
        } else if (renewal) {
          const response = await subscriptionsService.verifyRenewalPayment(orderCode);
          verified = response.data?.status === 'paid';
        } else {
          const response = await subscriptionsService.verifyPayment({ orderCode });
          verified = response.success === true;
        }
        if (stopped) return;
        if (verified) {
          confirmed = true;
          setPaid(true);
          setMessage(
            renewal || entitlementRenewal
              ? 'Membership renewed successfully.'
              : 'Subscription activated successfully.',
          );
        } else {
          setMessage(Date.now() - startedAt >= 300000 ? PAUSED : WAITING);
        }
      } catch (checkError) {
        if (!stopped)
          setError(
            checkError instanceof Error ? checkError.message : 'Unable to check payment status.',
          );
      } finally {
        inFlight = false;
        if (!stopped) setChecking(false);
      }
    };
    checkRef.current = check;
    const interval = setInterval(() => {
      if (confirmed || Date.now() - startedAt >= 300000) {
        clearInterval(interval);
        if (!confirmed && !stopped) {
          setPaused(true);
          setMessage(PAUSED);
        }
        return;
      }
      void check();
    }, 3000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    void check();
    return () => {
      stopped = true;
      openVersion.current += 1;
      clearInterval(interval);
      subscription.remove();
    };
  }, [orderCode, renewal, entitlementRenewal]);

  const openCheckout = async () => {
    const version = openVersion.current;
    if (paid || !route.params.checkoutUrl) return;
    try {
      await Linking.openURL(route.params.checkoutUrl);
    } catch {
      if (version === openVersion.current) setError('Unable to open checkout. Please try again.');
    }
  };

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <ScreenHeader
        title={t('Payment Status')}
        subtitle={t('Membership payment')}
        onBack={() => navigation.goBack()}
        headerIcon="shield-checkmark-outline"
      />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.card, paid && styles.paidCard]}>
          <View
            style={[styles.icon, { backgroundColor: paid ? COLORS.successTint : COLORS.goldTint }]}
          >
            <Ionicons
              name={paid ? 'checkmark-circle-outline' : 'time-outline'}
              size={34}
              color={paid ? COLORS.success : COLORS.gold}
            />
          </View>
          <Text
            accessibilityRole="header"
            style={[styles.title, { color: paid ? COLORS.success : COLORS.textPrimary }]}
          >
            {t(paid ? 'Payment confirmed' : 'Waiting for payment')}
          </Text>
          <Text style={styles.body}>{t(message)}</Text>
          <View style={styles.orderRow}>
            <Text style={styles.body}>{t('Order:')}</Text>
            <Text selectable style={styles.order}>
              {orderCode}
            </Text>
          </View>
          {route.params.amount !== undefined ? (
            <Text style={styles.amount}>{formatCurrency(route.params.amount)}</Text>
          ) : null}
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {t(error)}
            </Text>
          ) : null}
          {!paid ? (
            <>
              {route.params.qrCode ? (
                <View style={styles.qr}>
                  <QRCode
                    value={route.params.qrCode}
                    size={Math.max(128, Math.min(220, width - 112))}
                  />
                  <Text style={styles.qrHint}>{t('Scan with your banking app to pay')}</Text>
                </View>
              ) : null}
              {route.params.checkoutUrl ? (
                <Button title={t('Open PayOS Checkout')} onPress={() => void openCheckout()} />
              ) : null}
              <Button
                title={t('Check status')}
                variant="outline"
                loading={checking}
                onPress={() => void checkRef.current()}
              />
              {checking ? (
                <View accessibilityRole="progressbar" style={styles.checking}>
                  <ActivityIndicator color={COLORS.gold} size="small" />
                  <Text style={styles.body}>{t('Checking payment status...')}</Text>
                </View>
              ) : null}
              {paused ? (
                <Text style={styles.notice}>
                  {t(
                    'Your order is still available. A delayed confirmation does not mean payment failed.',
                  )}
                </Text>
              ) : null}
            </>
          ) : (
            <Text style={styles.body}>
              {t('Your membership is ready. View your pass and reserved spaces below.')}
            </Text>
          )}
        </View>
        <Button
          title={t(paid ? 'View membership' : 'Check Membership')}
          variant={paid ? 'primary' : 'ghost'}
          onPress={() => navigation.navigate('Membership')}
        />
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  content: {
    padding: SPACING.lg,
    paddingTop: SPACING.sm,
    gap: SPACING.md,
    paddingBottom: SPACING.xxl,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: RADIUS.xl,
    padding: SPACING.md,
    gap: SPACING.md,
  },
  paidCard: { borderColor: COLORS.success },
  icon: {
    alignSelf: 'flex-start',
    width: 60,
    height: 60,
    borderRadius: RADIUS.lg,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: { fontSize: 24, lineHeight: 32, fontWeight: '700' },
  body: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 22, flexShrink: 1 },
  orderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
    justifyContent: 'space-between',
    paddingTop: SPACING.md,
    borderTopWidth: 1,
    borderColor: COLORS.border,
  },
  order: { color: COLORS.textPrimary, fontSize: 14, lineHeight: 22, fontVariant: ['tabular-nums'] },
  amount: {
    color: COLORS.gold,
    fontSize: 28,
    lineHeight: 38,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  qr: {
    alignSelf: 'center',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: SPACING.md,
    gap: SPACING.sm,
    borderRadius: RADIUS.lg,
    maxWidth: '100%',
  },
  qrHint: { color: '#374151', fontSize: 12, lineHeight: 18, textAlign: 'center', flexShrink: 1 },
  checking: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  error: { color: COLORS.error, fontSize: 14, lineHeight: 22 },
  notice: { color: COLORS.warning, fontSize: 14, lineHeight: 22 },
});
