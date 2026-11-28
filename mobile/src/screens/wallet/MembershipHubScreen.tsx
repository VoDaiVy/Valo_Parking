import { useLanguage } from '@/contexts/LanguageContext';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppSheet } from '@/components/common/AppSheet';
import { ErrorState, EmptyState } from '@/components/common';
import { WorkflowButton, WorkflowChip } from '@/components/common/WorkflowUI';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import { useAuth } from '@/hooks/useAuth';
import type { WalletStackParamList } from '@/navigation/types';
import { subscriptionsService } from '@/services/api/subscriptions';
import type {
  MembershipEntitlementTransfer,
  MembershipStatus,
  ReservedSlot,
} from '@/types/subscription.types';
import { shareTransferDocument } from '@/services/transferDocument';
import { formatCurrency, formatDate } from '@/utils/formatters';

type Props = NativeStackScreenProps<WalletStackParamList, 'MembershipHub'>;
type TransferFilter = 'all' | 'incoming' | 'outgoing';
type ActionType = 'accept' | 'reject' | 'cancel' | 'settle';

const TRANSFER_STATUS: Record<string, { label: string; color: string }> = {
  PENDING_RECIPIENT: { label: 'AWAITING RECIPIENT', color: COLORS.warning },
  PENDING_ADMIN: { label: 'AWAITING APPROVAL', color: COLORS.staffBlue },
  LISTED: { label: 'LISTED', color: COLORS.staffBlue },
  AWAITING_PAYMENT: { label: 'AWAITING PAYMENT', color: COLORS.warning },
  COMPLETED: { label: 'COMPLETED', color: COLORS.success },
  REJECTED: { label: 'REJECTED', color: COLORS.error },
  CANCELLED: { label: 'CANCELLED', color: COLORS.textMuted },
  EXPIRED: { label: 'EXPIRED', color: COLORS.textMuted },
};

const idOf = (value: unknown) =>
  typeof value === 'object' && value !== null
    ? String((value as { _id?: string })._id || '')
    : String(value || '');
const emailOf = (value: unknown) =>
  typeof value === 'object' && value !== null
    ? String(
        (value as { email?: string; username?: string }).email ||
          (value as { username?: string }).username ||
          '—',
      )
    : String(value || '—');
const entitlementOf = (value: MembershipEntitlementTransfer['entitlementId']) =>
  typeof value === 'object' ? value : null;

function StatusPill({ status }: { status: string }) {
  const { t: translateUi } = useLanguage();
  const config = TRANSFER_STATUS[status] || { label: status, color: COLORS.textMuted };
  return (
    <View
      style={[
        styles.statusPill,
        { borderColor: `${config.color}55`, backgroundColor: `${config.color}18` },
      ]}
    >
      <View style={[styles.statusDot, { backgroundColor: config.color }]} />
      <Text style={[styles.statusText, { color: config.color }]}>{translateUi(config.label)}</Text>
    </View>
  );
}

function OwnershipPanel({
  membership,
  onInitTransfer,
}: {
  membership: MembershipStatus | null;
  onInitTransfer: (id: string) => void;
}) {
  const { t: translateUi } = useLanguage();
  const slots = membership?.reservedSlots || [];
  return (
    <View style={styles.panel}>
      <Text style={styles.sectionTitle}>{translateUi('My membership')}</Text>
      {membership?.package ? (
        <View style={styles.packageRow}>
          <View style={styles.packageIcon}>
            <Ionicons name="ribbon-outline" size={23} color={COLORS.gold} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.packageName}>{membership.package.name}</Text>
            <Text style={styles.muted}>
              {membership.package.name} {translateUi('· expires')}{' '}
              {membership.expireAt ? formatDate(membership.expireAt) : '—'}
            </Text>
          </View>
        </View>
      ) : (
        <Text style={styles.muted}>{translateUi('No active membership found.')}</Text>
      )}
      <Text style={styles.subheading}>{translateUi('Reserved spaces')}</Text>
      {slots.length ? (
        slots.map((slot) => (
          <SlotRow
            key={`${slot.entitlementId || slot.slotCode}`}
            slot={slot}
            onTransfer={onInitTransfer}
          />
        ))
      ) : (
        <Text style={styles.muted}>{translateUi('No transferable spaces.')}</Text>
      )}
    </View>
  );
}

function SlotRow({ slot, onTransfer }: { slot: ReservedSlot; onTransfer: (id: string) => void }) {
  const { t: translateUi } = useLanguage();
  const entitlementId = slot.entitlementId || '';
  return (
    <View style={styles.slotRow}>
      <View style={styles.slotIcon}>
        <Ionicons name="car-sport-outline" size={20} color={COLORS.gold} />
      </View>
      <View style={styles.flex}>
        <Text style={styles.slotCode}>{slot.slotCode}</Text>
        <Text style={styles.muted}>
          {slot.floorName || 'Parking floor'} · {slot.status || translateUi('Reserved')}
        </Text>
        <Text style={styles.muted}>
          {translateUi('Valid until')} {slot.expireAt ? formatDate(slot.expireAt) : '—'}
        </Text>
      </View>
      {slot.canTransfer && entitlementId ? (
        <Pressable style={styles.outlineButton} onPress={() => onTransfer(entitlementId)}>
          <Text style={styles.outlineButtonText}>{translateUi('Transfer')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function TransferCard({
  transfer,
  currentUserId,
  onAction,
  onPdf,
  actionLoading,
}: {
  transfer: MembershipEntitlementTransfer;
  currentUserId: string;
  onAction: (type: ActionType, id: string) => void;
  onPdf: (id: string) => void;
  actionLoading: string | null;
}) {
  const { t: translateUi } = useLanguage();
  const sender = idOf(transfer.fromUserId) === currentUserId;
  const recipient = idOf(transfer.toUserId) === currentUserId;
  const entitlement = entitlementOf(transfer.entitlementId);
  const busy = Boolean(actionLoading);
  const active = ['PENDING_RECIPIENT', 'PENDING_ADMIN', 'LISTED'].includes(transfer.status);
  return (
    <View style={styles.transferCard}>
      <View style={styles.transferHeader}>
        <View style={styles.flex}>
          <Text style={styles.slotCode}>{entitlement?.slotCode || 'Membership space'}</Text>
          <Text style={styles.muted}>
            {sender ? `To: ${emailOf(transfer.toUserId)}` : `From: ${emailOf(transfer.fromUserId)}`}
          </Text>
        </View>
        <StatusPill status={transfer.status} />
      </View>
      <View style={styles.financialRow}>
        <View>
          <Text style={styles.label}>{translateUi('Asking price')}</Text>
          <Text style={styles.money}>{formatCurrency(transfer.askingPrice)}</Text>
        </View>
        <View>
          <Text style={styles.label}>{translateUi('Transfer fee')}</Text>
          <Text style={styles.money}>{formatCurrency(transfer.transferFee)}</Text>
        </View>
      </View>
      {transfer.status === 'AWAITING_PAYMENT' ? (
        <Text style={styles.totalDue}>
          {translateUi('Total due:')}{' '}
          {formatCurrency(transfer.totalDue || transfer.askingPrice + transfer.transferFee)}
        </Text>
      ) : null}
      <View style={styles.actionRow}>
        {transfer.status === 'PENDING_RECIPIENT' && recipient ? (
          <>
            <ActionButton
              title={translateUi('Accept')}
              disabled={busy}
              loading={actionLoading === transfer._id}
              onPress={() => onAction('accept', transfer._id)}
            />
            <ActionButton
              title={translateUi('Reject')}
              disabled={busy}
              onPress={() => onAction('reject', transfer._id)}
              danger
            />
          </>
        ) : null}
        {active && sender ? (
          <ActionButton
            title={translateUi('Cancel request')}
            disabled={busy}
            loading={actionLoading === transfer._id}
            onPress={() => onAction('cancel', transfer._id)}
            danger
          />
        ) : null}
        {transfer.status === 'AWAITING_PAYMENT' && recipient ? (
          <ActionButton
            title={translateUi('Pay with wallet')}
            disabled={busy}
            loading={actionLoading === transfer._id}
            onPress={() => onAction('settle', transfer._id)}
          />
        ) : null}
        {transfer.status === 'COMPLETED' ? (
          <ActionButton
            title={translateUi('Download PDF')}
            disabled={busy}
            loading={actionLoading === transfer._id}
            onPress={() => onPdf(transfer._id)}
          />
        ) : null}
      </View>
    </View>
  );
}

function ActionButton({
  title,
  onPress,
  disabled,
  loading,
  danger,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.actionButton,
        danger && styles.dangerButton,
        disabled && styles.disabledButton,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={danger ? COLORS.error : COLORS.textInverse} size="small" />
      ) : (
        <Text style={[styles.actionButtonText, danger && { color: COLORS.error }]}>{title}</Text>
      )}
    </Pressable>
  );
}

function TransferList({
  transfers,
  currentUserId,
  onAction,
  onPdf,
  actionLoading,
}: {
  transfers: MembershipEntitlementTransfer[];
  currentUserId: string;
  onAction: (type: ActionType, id: string) => void;
  onPdf: (id: string) => void;
  actionLoading: string | null;
}) {
  const { t: translateUi } = useLanguage();
  const [filter, setFilter] = useState<TransferFilter>('all');
  const visible = useMemo(
    () =>
      transfers.filter(
        (item) =>
          filter === 'all' ||
          (filter === 'incoming'
            ? idOf(item.toUserId) === currentUserId
            : idOf(item.fromUserId) === currentUserId),
      ),
    [currentUserId, filter, transfers],
  );
  return (
    <View style={styles.panel}>
      <View style={styles.listHeader}>
        <Text style={styles.sectionTitle}>{translateUi('Transfer activity')}</Text>
        <View style={styles.filterRow}>
          {(
            [
              ['all', 'All'],
              ['incoming', 'Incoming'],
              ['outgoing', 'Outgoing'],
            ] as const
          ).map(([value, label]) => (
            <WorkflowChip key={value} selected={filter === value} onPress={() => setFilter(value)}>
              {translateUi(label)}
            </WorkflowChip>
          ))}
        </View>
      </View>
      {visible.length ? (
        visible.map((transfer) => (
          <TransferCard
            key={transfer._id}
            transfer={transfer}
            currentUserId={currentUserId}
            onAction={onAction}
            onPdf={onPdf}
            actionLoading={actionLoading}
          />
        ))
      ) : (
        <Text style={styles.muted}>{translateUi('No transfer requests in this filter.')}</Text>
      )}
    </View>
  );
}

function TransferForm({
  entitlementId,
  onClose,
  onCreated,
}: {
  entitlementId: string | null;
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const { t: translateUi } = useLanguage();
  const [mode, setMode] = useState<'DIRECT' | 'PUBLIC'>('DIRECT');
  const [email, setEmail] = useState('');
  const [askingPrice, setAskingPrice] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const invalid = mode === 'DIRECT' && !/^\S+@\S+\.\S+$/.test(email.trim());
  const submitLock = useRef(false);
  useEffect(() => {
    setMode('DIRECT');
    setEmail('');
    setAskingPrice('');
    setReason('');
    setError('');
  }, [entitlementId]);
  const submit = async () => {
    if (submitLock.current || !entitlementId) return;
    const price = askingPrice.trim() === '' ? 0 : Number(askingPrice);
    if (invalid || !reason.trim()) {
      setError(invalid ? 'Enter a valid recipient email.' : 'Enter a transfer reason.');
      return;
    }
    if (!Number.isSafeInteger(price) || price < 0) {
      setError('Enter a valid non-negative price in VND.');
      return;
    }
    submitLock.current = true;
    setSubmitting(true);
    setError('');
    try {
      await subscriptionsService.createEntitlementTransfer(entitlementId, {
        mode,
        ...(mode === 'DIRECT' ? { toUserEmail: email.trim() } : {}),
        askingPrice: price,
        reason: reason.trim(),
      });
      await onCreated();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  };
  return (
    <AppSheet
      visible={Boolean(entitlementId)}
      title="Transfer membership"
      busy={submitting}
      onClose={onClose}
      footer={
        <WorkflowButton
          title="Confirm transfer"
          loading={submitting}
          disabled={invalid || !reason.trim()}
          onPress={() => void submit()}
        />
      }
    >
      <View style={styles.modeRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: mode === 'DIRECT' }}
          disabled={submitting}
          onPress={() => setMode('DIRECT')}
          style={[styles.modeButton, mode === 'DIRECT' && styles.modeButtonActive]}
        >
          <Text style={[styles.modeText, mode === 'DIRECT' && styles.modeTextActive]}>
            {translateUi('Direct')}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: mode === 'PUBLIC' }}
          disabled={submitting}
          onPress={() => setMode('PUBLIC')}
          style={[styles.modeButton, mode === 'PUBLIC' && styles.modeButtonActive]}
        >
          <Text style={[styles.modeText, mode === 'PUBLIC' && styles.modeTextActive]}>
            {translateUi('Marketplace')}
          </Text>
        </Pressable>
      </View>
      {mode === 'DIRECT' ? (
        <TextInput
          editable={!submitting}
          accessibilityLabel={translateUi('Recipient email')}
          value={email}
          onChangeText={setEmail}
          placeholder={translateUi('Recipient email')}
          placeholderTextColor={COLORS.textMuted}
          keyboardType="email-address"
          autoCapitalize="none"
          style={styles.input}
        />
      ) : null}
      <TextInput
        editable={!submitting}
        accessibilityLabel={translateUi('Asking price')}
        value={askingPrice}
        onChangeText={setAskingPrice}
        placeholder={translateUi('Asking price (VND)')}
        placeholderTextColor={COLORS.textMuted}
        keyboardType="numeric"
        style={styles.input}
      />
      <TextInput
        editable={!submitting}
        accessibilityLabel={translateUi('Transfer reason')}
        value={reason}
        onChangeText={setReason}
        placeholder={translateUi('Reason')}
        placeholderTextColor={COLORS.textMuted}
        multiline
        style={[styles.input, styles.textArea]}
      />
      {error ? <Text style={styles.errorText}>{translateUi(error)}</Text> : null}{' '}
    </AppSheet>
  );
}

export function MembershipHubScreen({ navigation }: Props) {
  const { t: translateUi } = useLanguage();
  const { user } = useAuth();
  const currentUserId = String(user?.id || user?._id || '');
  const [activeTab, setActiveTab] = useState<'my' | 'marketplace'>('my');
  const [membership, setMembership] = useState<MembershipStatus | null>(null);
  const [transfers, setTransfers] = useState<MembershipEntitlementTransfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [transferEntitlementId, setTransferEntitlementId] = useState<string | null>(null);
  const mutationLock = useRef(false);
  const version = useRef({ membership: 0, transfers: 0 });
  const [transfersError, setTransfersError] = useState('');
  const [transfersLoading, setTransfersLoading] = useState(true);
  const loadMembership = useCallback(async () => {
    const request = ++version.current.membership;
    setError('');
    try {
      const response = await subscriptionsService.getMembership();
      if (request === version.current.membership) setMembership(response.data || null);
    } catch (e) {
      if (request === version.current.membership)
        setError(e instanceof Error ? e.message : 'Unable to load membership.');
    } finally {
      if (request === version.current.membership) setLoading(false);
    }
  }, []);
  const loadTransfers = useCallback(async () => {
    const request = ++version.current.transfers;
    setTransfersLoading(true);
    setTransfersError('');
    try {
      const response = await subscriptionsService.getEntitlementTransfers();
      if (request === version.current.transfers) setTransfers(response.data || []);
    } catch {
      if (request === version.current.transfers)
        setTransfersError('Unable to load transfer activity.');
    } finally {
      if (request === version.current.transfers) setTransfersLoading(false);
    }
  }, []);
  const load = useCallback(async () => {
    await Promise.all([loadMembership(), loadTransfers()]);
  }, [loadMembership, loadTransfers]);
  useEffect(() => {
    void load();
    return () => {
      version.current.membership += 1;
      version.current.transfers += 1;
    };
  }, [load]);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);
  const handleAction = async (type: ActionType, id: string) => {
    if (mutationLock.current) return;
    mutationLock.current = true;
    setActionLoading(id);
    try {
      if (type === 'accept') await subscriptionsService.acceptEntitlementTransfer(id);
      if (type === 'reject') await subscriptionsService.rejectEntitlementTransfer(id);
      if (type === 'cancel') await subscriptionsService.cancelEntitlementTransfer(id);
      if (type === 'settle') await subscriptionsService.settleEntitlementTransfer(id);
      await load();
    } catch (e) {
      Alert.alert(
        translateUi('Action failed'),
        translateUi(e instanceof Error ? e.message : 'Please try again.'),
      );
    } finally {
      mutationLock.current = false;
      setActionLoading(null);
    }
  };
  const openPdf = async (id: string) => {
    if (mutationLock.current) return;
    mutationLock.current = true;
    setActionLoading(id);
    try {
      await shareTransferDocument(id);
    } catch {
      Alert.alert(translateUi('Unable to open PDF'));
    } finally {
      mutationLock.current = false;
      setActionLoading(null);
    }
  };
  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={translateUi('Go back')}
          onPress={() => navigation.goBack()}
          style={styles.backButton}
        >
          <Ionicons name="chevron-back" size={22} color={COLORS.textPrimary} />
        </Pressable>
        <View style={styles.flex}>
          <Text style={styles.title}>{translateUi('Membership Hub')}</Text>
          <Text style={styles.muted}>{translateUi('Manage your reserved spaces')}</Text>
        </View>
      </View>
      <View style={styles.tabs}>
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'my' }}
          onPress={() => setActiveTab('my')}
          style={[styles.tab, activeTab === 'my' && styles.tabActive]}
        >
          <Text style={[styles.tabText, activeTab === 'my' && styles.tabTextActive]}>
            {translateUi('My Membership')}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'marketplace' }}
          onPress={() => {
            setActiveTab('marketplace');
            navigation.navigate('MembershipMarketplace');
          }}
          style={[styles.tab, activeTab === 'marketplace' && styles.tabActive]}
        >
          <Text style={[styles.tabText, activeTab === 'marketplace' && styles.tabTextActive]}>
            {translateUi('Marketplace')}
          </Text>
        </Pressable>
      </View>
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={COLORS.gold} size="large" />
        </View>
      ) : error ? (
        <ErrorState message={translateUi(error)} onRetry={load} />
      ) : (
        <ScrollView
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={COLORS.gold}
              colors={[COLORS.gold]}
            />
          }
          contentContainerStyle={styles.content}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => navigation.navigate('MembershipServices')}
            style={{ padding: 16, borderWidth: 1, borderColor: COLORS.gold, borderRadius: 12 }}
          >
            <Text style={{ color: COLORS.gold, fontWeight: '700' }}>
              {translateUi('Membership services')}
            </Text>
          </Pressable>
          {activeTab === 'my' ? (
            <>
              <OwnershipPanel membership={membership} onInitTransfer={setTransferEntitlementId} />
              <View>
                {transfersLoading ? (
                  <ActivityIndicator color={COLORS.gold} />
                ) : transfersError ? (
                  <ErrorState message={translateUi(transfersError)} onRetry={loadTransfers} />
                ) : (
                  <TransferList
                    transfers={transfers}
                    currentUserId={currentUserId}
                    onAction={handleAction}
                    onPdf={openPdf}
                    actionLoading={actionLoading}
                  />
                )}
              </View>
            </>
          ) : (
            <View style={styles.panel}>
              <EmptyState
                icon="storefront-outline"
                title={translateUi('Marketplace')}
                message={translateUi('Browse admin-approved membership spaces.')}
              />
              <WorkflowButton
                title={translateUi('Open Marketplace')}
                onPress={() => navigation.navigate('MembershipMarketplace')}
              />
            </View>
          )}
        </ScrollView>
      )}
      <TransferForm
        entitlementId={transferEntitlementId}
        onClose={() => setTransferEntitlementId(null)}
        onCreated={load}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: COLORS.background, flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: SPACING.md, padding: SPACING.lg },
  backButton: {
    alignItems: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.round,
    height: 42,
    justifyContent: 'center',
    width: 42,
  },
  title: { color: COLORS.textPrimary, fontSize: 25, fontWeight: '700' },
  muted: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, lineHeight: 18 },
  flex: { flex: 1 },
  tabs: {
    flexDirection: 'row',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.md,
  },
  tab: {
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.round,
    flex: 1,
    minHeight: 46,
    justifyContent: 'center',
  },
  tabActive: { backgroundColor: COLORS.gold },
  tabText: { color: COLORS.textMuted, fontSize: FONT_SIZES.sm, fontWeight: '800' },
  tabTextActive: { color: COLORS.textInverse },
  content: { gap: SPACING.md, padding: SPACING.lg, paddingBottom: SPACING.xxl },
  center: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  panel: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    gap: SPACING.md,
    padding: SPACING.lg,
  },
  sectionTitle: { color: COLORS.textPrimary, fontSize: FONT_SIZES.lg, fontWeight: '700' },
  packageRow: { alignItems: 'center', flexDirection: 'row', gap: SPACING.md },
  packageIcon: {
    alignItems: 'center',
    backgroundColor: 'rgba(226,186,75,0.12)',
    borderRadius: RADIUS.md,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  packageName: { color: COLORS.textPrimary, fontSize: FONT_SIZES.md, fontWeight: '800' },
  subheading: {
    color: COLORS.textSecondary,
    fontSize: FONT_SIZES.sm,
    fontWeight: '800',
    marginTop: SPACING.sm,
  },
  slotRow: {
    alignItems: 'center',
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: SPACING.sm,
    padding: SPACING.sm,
  },
  slotIcon: {
    alignItems: 'center',
    backgroundColor: 'rgba(226,186,75,0.1)',
    borderRadius: RADIUS.sm,
    height: 38,
    justifyContent: 'center',
    width: 38,
  },
  slotCode: { color: COLORS.textPrimary, fontSize: FONT_SIZES.md, fontWeight: '700' },
  outlineButton: {
    borderColor: COLORS.gold,
    borderRadius: RADIUS.round,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  outlineButtonText: { color: COLORS.gold, fontSize: FONT_SIZES.xs, fontWeight: '800' },
  listHeader: { gap: SPACING.sm },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  transferCard: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: SPACING.sm,
    padding: SPACING.md,
  },
  transferHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  statusPill: {
    alignItems: 'center',
    borderRadius: RADIUS.round,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  statusDot: { borderRadius: 4, height: 7, width: 7 },
  statusText: { fontSize: FONT_SIZES.xs, fontWeight: '700' },
  financialRow: {
    borderTopColor: COLORS.border,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: SPACING.xl,
    paddingTop: SPACING.sm,
  },
  label: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs },
  money: { color: COLORS.gold, fontSize: FONT_SIZES.sm, fontWeight: '800', marginTop: 2 },
  totalDue: { color: COLORS.warning, fontSize: FONT_SIZES.sm, fontWeight: '800' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  actionButton: {
    alignItems: 'center',
    backgroundColor: COLORS.gold,
    borderRadius: RADIUS.sm,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 12,
  },
  dangerButton: {
    backgroundColor: 'rgba(255,77,77,0.12)',
    borderColor: `${COLORS.error}55`,
    borderWidth: 1,
  },
  disabledButton: { opacity: 0.45 },
  actionButtonText: { color: COLORS.textInverse, fontSize: FONT_SIZES.xs, fontWeight: '800' },
  modalBackdrop: { backgroundColor: 'rgba(0,0,0,0.7)', flex: 1, justifyContent: 'flex-end' },
  formModal: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    gap: SPACING.md,
    padding: SPACING.lg,
  },
  formHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  modeRow: { flexDirection: 'row', gap: SPACING.sm },
  modeButton: {
    borderColor: COLORS.border,
    borderRadius: RADIUS.round,
    borderWidth: 1,
    flex: 1,
    paddingVertical: 11,
    alignItems: 'center',
  },
  modeButtonActive: { backgroundColor: COLORS.gold, borderColor: COLORS.gold },
  modeText: { color: COLORS.textMuted, fontWeight: '800' },
  modeTextActive: { color: COLORS.textInverse },
  input: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    color: COLORS.textPrimary,
    minHeight: 48,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  textArea: { minHeight: 92, textAlignVertical: 'top' },
  errorText: { color: COLORS.error, fontSize: FONT_SIZES.xs },
});
